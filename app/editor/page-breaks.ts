// Where pages and columns break in a manuscript, by Golem's layout map (Golem root ADR 0663), and the
// parts of it each page or column holds (docs/adr/0242). Only a table of the text being edited is read;
// a break that names no grapheme boundary of the text, or a run of another file, is left out (I3).
import { toolFiles } from "../path.ts";
import { manuscriptSha256, type LayoutMap, type MapPage, type Rect } from "../preview/layout-map.ts";
import { positions } from "../preview/page-jump.ts";

export type Boundary = { path: string; offset: number; page: number; column: number; kind: "page" | "column" };
export type Region = {
  page: number;
  column: number;
  rect: Rect;
  range: { path: string; start: number; end: number } | null;
  /** First other file whose body appears in this empty-for-this-file column. */
  otherFile?: string;
};

const segmenter = new Intl.Segmenter("und", { granularity: "grapheme" });

/** The offsets before each grapheme cluster of the text. */
const clusterStarts = (text: string): Set<number> => new Set([...segmenter.segment(text)].map((s) => s.index));

type Places = ReturnType<typeof positions>;

/** The offset of a column's start in the file: a character's start whose first run is of the same file. */
const startOf = (map: LayoutMap, page: MapPage, c: number, file: string, places: Places, clusters: Set<number>): number | null => {
  const start = page.starts[c];
  const id = page.firstRunByColumn[c];
  if (!start || id === null || start.file !== file || map.runs[id]?.sources[0]?.file !== file) return null;
  const offset = places.offsetOf(start.position);
  return offset !== null && clusters.has(offset) ? offset : null;
};

/**
 * The breaks of a file confirmed by a table of its text (`textSha256` is the SHA-256 of the text's UTF-8):
 * a page break before the first character of the body of every page after the first, a column break
 * before that of every later column of a page; one mark for a place, the page's first (I1, I2, I3).
 */
export const breaksOf = (map: LayoutMap, file: string, text: string, textSha256: string): Boundary[] => {
  if (manuscriptSha256(map, file) !== textSha256) return [];
  const places = positions(text);
  const clusters = clusterStarts(text);
  const marks = new Map<number, Boundary>();
  map.pages.forEach((page, n) => {
    const first = page.firstRunByColumn.findIndex((id) => id !== null);
    page.columnRects.forEach((_, c) => {
      const kind = c === first ? "page" : "column";
      if (c < first || (kind === "page" && n === 0)) return;
      const offset = startOf(map, page, c, file, places, clusters);
      if (offset === null || offset >= text.length) return;
      const had = marks.get(offset);
      if (!had || (had.kind === "column" && kind === "page")) marks.set(offset, { path: file, offset, page: n + 1, column: c + 1, kind });
    });
  });
  return [...marks.values()].sort((a, b) => a.offset - b.offset);
};

export type PageStartEntry = { page: number; file: string; line: number; character: number };

/** The page breaks from pages.json alone (Golem root ADR 0195), which knows no columns. */
export const breaksOfPagesJson = (entries: readonly PageStartEntry[], file: string, text: string): Boundary[] => {
  const places = positions(text);
  const clusters = clusterStarts(text);
  const marks = new Map<number, Boundary>();
  for (const entry of entries) {
    if (entry.page <= 1 || entry.file !== file) continue;
    const offset = places.offsetAt(entry.line, entry.character);
    if (offset === null || offset >= text.length || !clusters.has(offset) || marks.has(offset)) continue;
    marks.set(offset, { path: file, offset, page: entry.page, column: 1, kind: "page" });
  }
  return [...marks.values()].sort((a, b) => a.offset - b.offset);
};

/** The entries of a pages.json, or [] when it is not one. */
export const parsePagesJson = (json: string, root = ""): PageStartEntry[] => {
  try {
    const v: unknown = JSON.parse(json, toolFiles(root));
    if (!Array.isArray(v)) return [];
    return v.filter((e): e is PageStartEntry => typeof e === "object" && e !== null
      && Number.isSafeInteger(e.page) && typeof e.file === "string" && Number.isSafeInteger(e.line) && Number.isSafeInteger(e.character));
  } catch {
    return [];
  }
};

/**
 * The regions of the pages and columns that a file's body runs through, from its first page to its last:
 * each column where the file shows holds its text from that column's first character of the file up to
 * the next one's, the first from the file's beginning and the last to its end; other columns hold none.
 * Joined in reading order, the ranges are the whole text, once (I5); a table that cannot be split so
 * gives the reason instead.
 */
export const regionsOf = (map: LayoutMap, file: string, text: string): { regions: Region[] } | { reason: string } => {
  const places = positions(text);
  const clusters = clusterStarts(text);
  // the first run of the file's body in each column, in reading order
  const firsts = new Map<string, number>();
  const firstOther = new Map<string, string>();
  for (const run of map.runs) {
    if (run.role !== "body") continue;
    const key = `${run.page}/${run.column}`;
    const source = run.sources.find((s) => s.file === file);
    if (source && !firsts.has(key)) firsts.set(key, places.offsetOf(source.start) ?? -1);
    const other = run.sources.find((s) => s.file !== file);
    if (other && !firstOther.has(key)) firstOther.set(key, other.file);
  }
  const cells = map.pages.flatMap((page, n) => page.columnRects.map((rect, c) => {
    const ownStart = page.starts[c]?.file === file && map.runs[page.firstRunByColumn[c] ?? -1]?.sources[0]?.file === file;
    const start = ownStart ? startOf(map, page, c, file, places, clusters) ?? -1 : firsts.get(`${n + 1}/${c + 1}`) ?? null;
    return { page: n + 1, column: c + 1, rect, start };
  }));
  const used = cells.filter((cell) => cell.start !== null);
  if (!used.length) return { reason: "対応表にこのファイルの本文がありません" };
  if (used.some((cell) => cell.start === -1 || !clusters.has(cell.start!))) return { reason: "区画の先頭が原稿の文字の位置と合いません" };
  if (used.some((cell, i) => i > 0 && cell.start! <= used[i - 1].start!)) return { reason: "組版の順と原稿の順が合いません" };
  const from = used[0].page;
  const to = used[used.length - 1].page;
  const regions = cells.filter((cell) => cell.page >= from && cell.page <= to).map((cell): Region => {
    const i = used.indexOf(cell);
    const range = i < 0 ? null : { path: file, start: i === 0 ? 0 : cell.start!, end: i + 1 < used.length ? used[i + 1].start! : text.length };
    const other = range === null ? firstOther.get(`${cell.page}/${cell.column}`) : undefined;
    return other ? { page: cell.page, column: cell.column, rect: cell.rect, range, otherFile: other }
      : { page: cell.page, column: cell.column, rect: cell.rect, range };
  });
  return { regions };
};
