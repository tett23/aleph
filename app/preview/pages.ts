// The page preview's resolution: the page's width from style.toml, and the dpi whose
// image fits the pane on this screen at this zoom, pixel for pixel (docs/adr/0349).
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

/** The table written for `size`, without comments; the panels in it may take several lines. */
const sizeTable = (lines: string[]): string => {
  const start = lines.findIndex((line) => /^\s*(?:size|"size"|'size')\s*=\s*\{/.test(line));
  if (start < 0) return "";
  const bare = lines.slice(start).map((line) => line.replace(/#.*$/, ""));
  return bare.slice(0, bare.findIndex((line) => line.includes("}")) + 1).join(" ");
};

/** The sum of the panels of a size in inches (Golem root ADR 0797); null when they are not all lengths. */
const panelsInches = (size: string): number | null => {
  const panels = /\bpanels["']?\s*=\s*\[([^\]]*)\]/.exec(size)?.[1].split(",").map((panel) => panel.trim());
  if (panels?.at(-1) === "") panels.pop();
  const widths = panels?.map((panel) => lengthInches(stringValue(panel) ?? "")) ?? [];
  return widths.length ? widths.reduce((sum, width) => (sum === null || width === null ? null : sum + width), 0) : null;
};

/** The physical trim size and the default PDF page size, including the bleed, in inches. */
const pageSize = (styleToml: string) => {
  const page = pageTable(styleToml);
  const named = stringValue(value(page ?? [], "size"));
  const size = sizeTable(page ?? []);
  const written = (key: string) => lengthInches(new RegExp(key + "\\s*=\\s*([\"\x27])([^\x22\x27]+)\\1").exec(size)?.[2] ?? "");
  const [width, height] = named ? NAMED[named] ?? [null, null] : [panelsInches(size) ?? written("width"), written("height")];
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
  /** The pane's width in CSS pixels; 0 when it is not known. */
  width: number;
  /** devicePixelRatio. */
  ratio: number;
  zoom: number;
  inches: number;
  /** The dpi fixed in the settings; 0 or absent for automatic. */
  fixed?: number;
  /** The pane's padding, left and right together. */
  padding?: number;
  /** Two pages side by side: a page has half the room. */
  facing?: boolean;
};

export const MIN_DPI = 36;
export const MAX_DPI = 1200;
/** The pane's width when it cannot be measured (docs/adr/0087). */
const UNKNOWN_WIDTH = 500;
/** The space between two pages side by side, as style.css's `.pages-facing`. */
export const GAP = 4;

/** The device pixels one page has across (docs/adr/0349). */
export const pageRoom = ({ width, ratio, zoom, padding = 36, facing = false }: DpiInput): number => {
  const across = ((width || UNKNOWN_WIDTH) - padding) * zoom;
  return Math.floor((facing ? (across - GAP) / 2 : across) * ratio);
};

/** The largest whole dpi whose image fits the room; not kept between the limits. */
const fittingDpi = (input: DpiInput): number => Math.floor(pageRoom(input) / input.inches);

/** The dpi to draw at: the fixed one, or the one that fits, so that an image's pixel can take a screen's (docs/adr/0349). */
export const autoDpi = (input: DpiInput): number =>
  input.fixed ? input.fixed : Math.min(MAX_DPI, Math.max(MIN_DPI, fittingDpi(input)));

/** Whether an image drawn at `dpi` is shown pixel for pixel; not at a limit, where it is scaled to the room. */
export const pixelExact = (input: DpiInput, dpi: number): boolean => !input.fixed && fittingDpi(input) === dpi;

/** The dpi for what draws the PDF itself (分版, the 3D book): the pages', or a single page's at 100 % when that is finer. */
export const detailDpi = (input: DpiInput, dpi: number): number =>
  Math.max(dpi, autoDpi({ ...input, zoom: 1, facing: false }));

export type PixelSize = { width: number; height: number };

/** The widest of the images, whose page the resolution is for. */
export const widestOf = (sizes: PixelSize[]): PixelSize => sizes.reduce((a, b) => (b.width > a.width ? b : a));

/** The page's width as the images show it: `assumed`, or the widest image's when that is two pixels or more away. */
export const drawnInches = (assumed: number, sizes: PixelSize[] | null, dpi: number): number => {
  if (!sizes?.length) return assumed;
  const { width } = widestOf(sizes);
  return Math.abs(width - Math.ceil(assumed * dpi)) < 2 ? assumed : width / dpi;
};

export type PdfPreviewTarget = "pdf" | `pdf:${string}`;

/** Where Golem writes the PDF, layout-map.json and pages.json for `target` and `mode` (docs/adr/0287, docs/adr/0245). */
export const pdfOutputDir = (project: string, target: PdfPreviewTarget = "pdf", mode: ComposeMode = "final"): string =>
  mode === "galley"
    ? `${project}/build/galley`
    : target === "pdf" ? `${project}/build/pdf` : `${project}/build/pdf-outputs/${target.slice(4)}`;

/** Whose page images a folder holds: `slot`, 0 or 1, takes turns so that the images shown stay (docs/adr/0353). */
export type PagesPlace = { mode: ComposeMode; target: PdfPreviewTarget; slot: number };

const hash = (value: string, by = 31) => Math.abs([...value].reduce((h, c) => (Math.imul(h, by) + c.charCodeAt(0)) | 0, 7));

/** The name of the folder that a project's page images are drawn into; short output names never share one. */
export const pagesFolder = (project: string, { mode, target, slot }: PagesPlace): string =>
  `pages-${hash(project)}-${mode}-${hash(target)}-${hash(target, 131)}-${slot}`;

/** The slot of the last pages drawn, for each project, kind and PDF output apart (docs/adr/0353). */
export const createPagesSlots = () => {
  const last = new Map<string, number>();
  const key = (project: string, mode: ComposeMode, target: PdfPreviewTarget) => [project, mode, target].join("\0");
  return {
    next: (project: string, mode: ComposeMode, target: PdfPreviewTarget) => (last.get(key(project, mode, target)) === 0 ? 1 : 0),
    keep: (project: string, { mode, target, slot }: PagesPlace) => void last.set(key(project, mode, target), slot),
  };
};

/** `golem build` arguments for the pages preview's PDF target (docs/adr/0287, docs/adr/0245). */
export const pdfBuildArgs = (target: PdfPreviewTarget = "pdf", mode: ComposeMode = "final"): string[] =>
  mode === "galley"
    ? ["build", "--galley", "--format", "json"]
    : ["build", "--target", target, "--format", "json"];

/** `shem render`'s arguments: Rust takes only a whole dpi (docs/adr/0203), and paths never read as options (docs/adr/0048). */
export const renderArgs = (pdf: string, dir: string, dpi: number, box: "media" | "trim" = "media", firstPages?: number): string[] =>
  ["render", "--dpi", String(Math.round(dpi)), ...(box === "trim" ? ["--box", box] : []), ...(firstPages ? ["--pages", `1-${firstPages}`] : []), argPath(pdf), argPath(dir)];
