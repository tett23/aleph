// The page preview's resolution: the page's width from style.toml, and the dpi
// that fills the pane on this screen at this zoom (docs/adr/0010).
import { argPath } from "../path.ts";
import { readGrid } from "../workspace.ts";
import type { Binding } from "./book.ts";
import type { ComposeMode } from "./galley-mode.ts";

const UNIT: Record<string, number> = { mm: 1 / 25.4, pt: 1 / 72, Q: 0.25 / 25.4, H: 0.25 / 25.4, in: 1 };

/** A length in Golem's units (mm, pt, Q, H, in) as inches; null when it is not one. */
export const lengthInches = (s: string): number | null => {
  const m = /^\s*([\d.]+)\s*(mm|pt|Q|H|in)\s*$/.exec(s);
  return m ? Number(m[1]) * UNIT[m[2]] : null;
};

// the sizes Golem names, width and height in inches (Golem's specification, [page] size)
const NAMED: Record<string, [number, number]> = {
  A4: [210 / 25.4, 297 / 25.4],
  A5: [148 / 25.4, 210 / 25.4],
  A6: [105 / 25.4, 148 / 25.4],
  B5: [182 / 25.4, 257 / 25.4],
  B6: [128 / 25.4, 182 / 25.4],
  四六判: [127 / 25.4, 188 / 25.4],
  菊判: [150 / 25.4, 220 / 25.4],
  新書判: [103 / 25.4, 182 / 25.4],
  "mass-market": [4.25, 6.875],
};

const PAGE_TABLE = /^\s*\[\s*(?:page|"page"|'page')\s*\]\s*(?:#.*)?$/;

/** The lines of the page table, up to the next header, or null when it is absent. */
const pageTable = (toml: string): string[] | null => {
  const lines = toml.split("\n");
  const start = lines.findIndex((line) => PAGE_TABLE.test(line));
  if (start < 0) return null;
  const end = lines.findIndex((l, i) => i > start && /^\s*\[/.test(l));
  return lines.slice(start + 1, end < 0 ? undefined : end);
};

const value = (lines: string[], key: string) => {
  const keys = [key, '"' + key + '"', "'" + key + "'"].join("|");
  const pattern = new RegExp("^\\s*(?:" + keys + ")\\s*=\\s*(.+?)\\s*(#.*)?$");
  return lines.map((line) => pattern.exec(line)?.[1]).find(Boolean);
};

const stringValue = (raw: string | undefined) => /^("|')([^"']+)\1$/.exec(raw ?? "")?.[2];

const pageBinding = (page: string[] | null): Binding | null => {
  if (page === null) return null;
  const mode = value(page, "layout");
  if (mode !== undefined && stringValue(mode) !== "facing") return null;
  const direction = value(page, "binding");
  if (direction === undefined) return "left";
  const read = stringValue(direction);
  return read === "left" || read === "right" ? read : null;
};

/** The physical trim size and the default PDF page size, including the bleed, in inches. */
const pageSize = (styleToml: string) => {
  const page = pageTable(styleToml);
  const size = value(page ?? [], "size") ?? "";
  const named = stringValue(size);
  const written = (key: string) => lengthInches(new RegExp(key + "\\s*=\\s*([\"\x27])([^\x22\x27]+)\\1").exec(size)?.[2] ?? "");
  const [width, height] = named ? NAMED[named] ?? [null, null] : [written("width"), written("height")];
  const bleed = lengthInches(stringValue(value(page ?? [], "bleed")) ?? "") ?? 0;
  const trim = { inches: width ?? NAMED.A5[0], height: height ?? NAMED.A5[1] };
  const binding = pageBinding(page);
  return { inches: trim.inches + 2 * bleed, height: trim.height + 2 * bleed, trim, binding };
};

/** The width of the PDF's page in inches: the trim size and the bleed on both sides; A5 when not written. */
export const pageInches = (styleToml: string): number => pageSize(styleToml).inches;

/** The height of the PDF's page in inches, as pageInches; the page frames take their size from it (docs/adr/0187). */
export const pageHeightInches = (styleToml: string): number => pageSize(styleToml).height;

/** The PDF preview's input: the chapters Rust read from the manifest (docs/adr/0116), and the direction and page size of the style. */
export const pdfPreviewInput = (project: string, chapters: string[], style: string) => ({
  paths: chapters.map((path) => project + "/" + path),
  vertical: readGrid(style).vertical,
  ...pageSize(style),
});

export type DpiInput = {
  /** The pane's width in CSS pixels. */
  width: number;
  /** devicePixelRatio. */
  ratio: number;
  zoom: number;
  inches: number;
  /** The dpi fixed in the settings; 0 or absent for automatic. */
  fixed?: number;
  /** The pane's padding, left and right together. */
  padding?: number;
};

export const MIN_DPI = 72;
export const MAX_DPI = 1200;

/** The dpi whose pixels fill the page's width exactly; zooming out keeps the pane's. */
export const autoDpi = ({ width, ratio, zoom, inches, fixed = 0, padding = 36 }: DpiInput): number =>
  fixed > 0 ? fixed : Math.min(MAX_DPI, Math.max(MIN_DPI, Math.ceil(((width - padding) * ratio * Math.max(1, zoom)) / inches)));

export type PdfPreviewTarget = "pdf" | `pdf:${string}`;

/** Where Golem writes the PDF, layout-map.json and pages.json for `target` and `mode` (docs/adr/0287, docs/adr/0245). */
export const pdfOutputDir = (project: string, target: PdfPreviewTarget = "pdf", mode: ComposeMode = "final"): string =>
  mode === "galley"
    ? `${project}/build/galley`
    : target === "pdf" ? `${project}/build/pdf` : `${project}/build/pdf-outputs/${target.slice(4)}`;

/** `golem build` arguments for the pages preview's PDF target (docs/adr/0287, docs/adr/0245). */
export const pdfBuildArgs = (target: PdfPreviewTarget = "pdf", mode: ComposeMode = "final"): string[] =>
  mode === "galley"
    ? ["build", "--galley", "--format", "json"]
    : ["build", "--target", target, "--format", "json"];

/** `shem render`'s arguments: Rust takes only a whole dpi (docs/adr/0203), and paths never read as options (docs/adr/0048). */
export const renderArgs = (pdf: string, dir: string, dpi: number, box: "media" | "trim" = "media"): string[] =>
  ["render", "--dpi", String(Math.round(dpi)), ...(box === "trim" ? ["--box", box] : []), argPath(pdf), argPath(dir)];
