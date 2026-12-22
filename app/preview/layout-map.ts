// Golem's layout-map.json (Golem root ADR 0663): the runs of a PDF and the starts of its pages
// and columns, read for the page preview's jumps (docs/adr/0238) and the editor's breaks (docs/adr/0242).
// A Golem without the table writes none, and Aleph then has nothing to read.
import { toolFiles } from "../path.ts";

/** [left, bottom, right, top] in the PDF's default user space, each times 65536. */
export type Rect = [number, number, number, number];
/** A place in a manuscript: its UTF-8 byte, and its 0-based line and UTF-16 column (CRLF is one line break). */
export type Position = { byte: number; line: number; column: number };
export type Source = { file: string; start: Position; end: Position };
export type Role = "body" | "ruby" | "copy" | "generated";
export type Run = {
  id: number; page: number; column: number | null; lineId: number | null;
  rect: Rect; sources: Source[]; role: Role;
};
export type Start = { file: string; position: Position };
export type MapPage = {
  mediaBox: Rect; trimBox: Rect; writingMode: "horizontal" | "vertical";
  columnRects: Rect[]; firstRunByColumn: (number | null)[]; starts: (Start | null)[]; pageStart: Start | null;
};
export type LayoutMap = {
  version: 1; pdfSha256: string; mode: "galley" | "final";
  inputs: { name: string; sha256: string }[]; pages: MapPage[]; runs: Run[];
};

/** The file Golem writes next to the PDF with --source-map. */
export const LAYOUT_MAP = "layout-map.json";

const HEX64 = /^[0-9a-f]{64}$/;
const object = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const nat = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const int = (v: unknown): v is number => Number.isSafeInteger(v);
const text = (v: unknown): v is string => typeof v === "string";
const rect = (v: unknown): v is Rect => Array.isArray(v) && v.length === 4 && v.every(int) && v[0] <= v[2] && v[1] <= v[3];
const position = (v: unknown): v is Position => object(v) && nat(v.byte) && nat(v.line) && nat(v.column);
const source = (v: unknown): v is Source =>
  object(v) && text(v.file) && position(v.start) && position(v.end) && v.start.byte <= v.end.byte;
const start = (v: unknown): v is Start => object(v) && text(v.file) && position(v.position);
const ROLES: readonly string[] = ["body", "ruby", "copy", "generated"];

const run = (v: unknown, index: number, pages: number): v is Run =>
  object(v) && v.id === index && nat(v.page) && v.page >= 1 && v.page <= pages
  && (v.column === null || (nat(v.column) && v.column >= 1)) && (v.lineId === null || nat(v.lineId))
  && rect(v.rect) && Array.isArray(v.sources) && v.sources.every(source) && text(v.role) && ROLES.includes(v.role);

// the three arrays of a page have the same length, one element for each column (Golem root ADR 0663 I3)
const page = (v: unknown): v is MapPage =>
  object(v) && rect(v.mediaBox) && rect(v.trimBox) && (v.writingMode === "horizontal" || v.writingMode === "vertical")
  && Array.isArray(v.columnRects) && v.columnRects.every(rect)
  && Array.isArray(v.firstRunByColumn) && v.firstRunByColumn.length === v.columnRects.length
  && v.firstRunByColumn.every((id) => id === null || nat(id))
  && Array.isArray(v.starts) && v.starts.length === v.columnRects.length && v.starts.every((s) => s === null || start(s))
  && (v.pageStart === null || start(v.pageStart));

/** The table of a layout-map.json, or null when it is not one of version 1. */
export const parseLayoutMap = (json: string, root = ""): LayoutMap | null => {
  let v: unknown;
  try {
    v = JSON.parse(json, toolFiles(root));
  } catch {
    return null;
  }
  if (!object(v) || v.version !== 1 || !text(v.pdfSha256) || !HEX64.test(v.pdfSha256)) return null;
  if (v.mode !== "galley" && v.mode !== "final") return null;
  if (!Array.isArray(v.inputs) || !v.inputs.every((i) => object(i) && text(i.name) && text(i.sha256) && HEX64.test(i.sha256))) return null;
  if (!Array.isArray(v.pages) || !v.pages.every(page)) return null;
  const pages = v.pages.length;
  if (!Array.isArray(v.runs) || !v.runs.every((r, i) => run(r, i, pages))) return null;
  // a column's first run is a run of that page and column
  const runs = v.runs as Run[];
  const firsts = (v.pages as MapPage[]).every((p, n) => p.firstRunByColumn.every((id, c) =>
    id === null || (id < runs.length && runs[id].page === n + 1 && runs[id].column === c + 1)));
  return firsts ? (v as LayoutMap) : null;
};

/** The table, when it was written for this PDF (docs/adr/0238 I4); null for another build's. */
export const mapForPdf = (map: LayoutMap | null, pdfSha256: string): LayoutMap | null =>
  map && map.pdfSha256 === pdfSha256 ? map : null;

/** The SHA-256 of bytes, as lowercase hex. */
export const sha256Hex = async (bytes: ArrayBuffer | Uint8Array): Promise<string> => {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const digest = await crypto.subtle.digest("SHA-256", data as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
};

/** The SHA-256 the table records for a manuscript (its project-relative path), or null when it has none. */
export const manuscriptSha256 = (map: LayoutMap, file: string): string | null =>
  map.inputs.find((input) => input.name === "manuscript:" + file)?.sha256 ?? null;

/** A path under the project as the table names it: relative, with slashes; null outside the project. */
export const mapFileOf = (project: string, path: string): string | null => {
  const root = project.replace(/\/+$/, "") + "/";
  return path.startsWith(root) ? path.slice(root.length) : null;
};
