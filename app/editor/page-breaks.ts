// Where pages and columns break in a manuscript, by Golem's layout map (Golem root ADR 0663), and the
// parts of it each page or column holds (docs/adr/0242). Only a table of the text being edited is read;
// a break that names no grapheme boundary of the text, or a run of another file, is left out (I3).
import { toolFiles } from "../path.ts";
import { manuscriptSha256, type ColumnFirst, type LayoutIndex, type Rect } from "../preview/layout-map.ts";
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
const startOf = (page: LayoutIndex["pages"][number], c: number, file: string, places: Places, clusters: Set<number>): number | null => {
  const start = page.starts[c];
  if (!start || start.file !== file || page.firstFileByColumn[c] !== file) return null;
  const offset = places.offsetOf(start.position);
  return offset !== null && clusters.has(offset) ? offset : null;
};

/**
 * The breaks of a file confirmed by a table of its text (`textSha256` is the SHA-256 of the text's UTF-8):
 * a page break before the first character of the body of every page after the first, a column break
 * before that of every later column of a page; one mark for a place, the page's first (I1, I2, I3).
 */
export const breaksOf = (map: LayoutIndex, file: string, text: string, textSha256: string): Boundary[] => {
  if (manuscriptSha256(map, file) !== textSha256) return [];
  const places = positions(text);
  const clusters = clusterStarts(text);
  const marks = new Map<number, Boundary>();
  map.pages.forEach((page, n) => {
    const first = page.firstRunByColumn.findIndex((id) => id !== null);
    page.columnRects.forEach((_, c) => {
      const kind = c === first ? "page" : "column";
      if (c < first || (kind === "page" && n === 0)) return;
      const offset = startOf(page, c, file, places, clusters);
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
 * gives the reason instead. `columns` is what the columns hold of the file's body and of other files'.
 */
export const regionsOf = (map: LayoutIndex, columns: readonly ColumnFirst[], file: string, text: string): { regions: Region[] } | { reason: string } => {
  const places = positions(text);
  const clusters = clusterStarts(text);
  const firsts = new Map(columns.map((column) => [`${column.page}/${column.column}`, column]));
  const cells = map.pages.flatMap((page, n) => page.columnRects.map((rect, c) => {
    const ownStart = page.starts[c]?.file === file && page.firstFileByColumn[c] === file;
    // the first run of the file's body in the column
    const first = firsts.get(`${n + 1}/${c + 1}`)?.start;
    const start = ownStart ? startOf(page, c, file, places, clusters) ?? -1 : first ? places.offsetOf(first) ?? -1 : null;
    return { page: n + 1, column: c + 1, rect, start };
  }));
  const used = cells.filter((cell) => cell.start !== null);
  if (!used.length) return { reason: "error[A03236]: 組版の対応表にこのファイルの本文がないため、ページ・段組で編集できません。シートを保存してページを組みなおすと、編集できます" };
  if (used.some((cell) => cell.start === -1 || !clusters.has(cell.start!))) return { reason: "error[A03237]: 組版の対応表の位置が原稿の字の境と合わないため、ページ・段組で編集できません。シートを保存してページを組みなおすと、編集できます" };
  if (used.some((cell, i) => i > 0 && cell.start! <= used[i - 1].start!)) return { reason: "error[A03238]: 段の並びが原稿の順と合わないため、ページ・段組で編集できません。段の並びを変える要素がある原稿は、「ページ・段組で編集」を使わずに直してください" };
  const from = used[0].page;
  const to = used[used.length - 1].page;
  const regions = cells.filter((cell) => cell.page >= from && cell.page <= to).map((cell): Region => {
    const i = used.indexOf(cell);
    const range = i < 0 ? null : { path: file, start: i === 0 ? 0 : cell.start!, end: i + 1 < used.length ? used[i + 1].start! : text.length };
    const other = range === null ? firsts.get(`${cell.page}/${cell.column}`)?.otherFile : undefined;
    return other ? { page: cell.page, column: cell.column, rect: cell.rect, range, otherFile: other }
      : { page: cell.page, column: cell.column, rect: cell.rect, range };
  });
  return { regions };
};
