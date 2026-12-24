// Builds layout-map.json tables in the form Golem's main branch writes (Golem root ADR 0663),
// for the tests of docs/adr/0238 and docs/adr/0242, and answers for them as src-tauri/src/layout_map.rs
// does (docs/adr/0352), from the whole table and in the plainest way. Positions are computed here independently of
// the code under test: UTF-8 bytes by TextEncoder, lines split at CRLF, LF and CR, UTF-16 columns.
import type { ColumnFirst, Folds, LayoutIndex, MapPage, Position, Rect, Role, Run, Start } from "./layout-map.ts";

/** A page as Golem writes it: `folds` only with panels or folds in style.toml (Golem root ADR 0797). */
export type TablePage = Omit<MapPage, "folds"> & { folds?: Folds };
/** A whole layout-map.json. */
export type LayoutMap = {
  version: 1; pdfSha256: string; mode: "galley" | "final";
  inputs: { name: string; sha256: string }[]; pages: TablePage[]; runs: (Run & { lineId: number | null })[];
};

export const SP = 65536;
export const sp = (pt: number) => Math.round(pt * SP);
export const rectPt = (l: number, b: number, r: number, t: number): Rect => [sp(l), sp(b), sp(r), sp(t)];

/** The place before UTF-16 offset `at` of the text. */
export const positionAt = (text: string, at: number): Position => {
  const before = text.slice(0, at);
  const breaks = before.match(/\r\n|\n|\r/g) ?? [];
  const last = Math.max(before.lastIndexOf("\n"), before.lastIndexOf("\r"));
  return { byte: new TextEncoder().encode(before).length, line: breaks.length, column: before.length - (last + 1) };
};

export type RunSpec = {
  /** the manuscript and the UTF-16 range drawn; none for generated runs */
  file?: string; from?: number; to?: number;
  /** more sources, such as the two characters of a ligature that came from two files */
  more?: { file: string; from: number; to: number }[];
  role?: Role; column?: number | null; rect: Rect;
};
export type PageSpec = {
  vertical?: boolean;
  columns?: Rect[];
  runs: RunSpec[];
  /** replaces the computed starts of the columns (for broken tables) */
  starts?: (Start | null)[];
  folds?: Folds;
};

export const A5: Rect = rectPt(0, 0, 420, 595);

export const buildMap = (texts: Record<string, string>, pages: PageSpec[], pdfSha256 = "a".repeat(64), inputs?: Record<string, string>): LayoutMap => {
  const runs: LayoutMap["runs"] = [];
  const out: TablePage[] = pages.map((page, n) => {
    const columns = page.columns ?? [A5];
    const mine = page.runs.map((spec): LayoutMap["runs"][number] => {
      const sources = [
        ...(spec.file !== undefined ? [{ file: spec.file, from: spec.from!, to: spec.to! }] : []),
        ...(spec.more ?? []),
      ].map(({ file, from, to }) => ({ file, start: positionAt(texts[file], from), end: positionAt(texts[file], to) }));
      return { id: runs.length + 0, page: n + 1, column: spec.column === undefined ? 1 : spec.column, lineId: null, rect: spec.rect, sources, role: spec.role ?? "body" };
    });
    mine.forEach((r, i) => { r.id = runs.length + i; });
    runs.push(...mine);
    const firsts = columns.map((_, c) => mine.find((r) => r.column === c + 1 && r.role === "body" && r.sources.length) ?? null);
    const starts = page.starts ?? firsts.map((r) => r ? { file: r.sources[0].file, position: r.sources[0].start } : null);
    return {
      mediaBox: A5, trimBox: A5, writingMode: page.vertical ? "vertical" : "horizontal", columnRects: columns,
      firstRunByColumn: firsts.map((r) => r?.id ?? null), starts,
      pageStart: starts.find((s, c) => s !== null && firsts[c] !== null) ?? null,
      ...(page.folds ? { folds: page.folds } : {}),
    };
  });
  let line = 0;
  for (const r of runs) if (r.role === "body") r.lineId = line++;
  return {
    version: 1, pdfSha256, mode: "final",
    inputs: Object.entries(inputs ?? {}).map(([name, sha256]) => ({ name, sha256 })).sort((a, b) => a.name < b.name ? -1 : 1),
    pages: out, runs,
  };
};

const asked = ({ lineId: _, ...run }: LayoutMap["runs"][number]): Run => run;

/** What `layout_map_open` gives for the table. */
export const indexOf = (map: LayoutMap, id = 1): LayoutIndex => {
  const body = map.runs.filter((run) => run.role === "body");
  const files = [...new Set(body.flatMap((run) => run.sources.map((s) => s.file)))];
  const first = body.find((run) => run.sources.length) ?? map.runs[0];
  return {
    id, pdfSha256: map.pdfSha256, mode: map.mode, inputs: map.inputs,
    pages: map.pages.map((page) => ({ ...page, folds: page.folds ?? { x: [], y: [] }, firstFileByColumn: page.firstRunByColumn.map((n) => (n === null ? null : map.runs[n].sources[0]?.file ?? null)) })),
    firstBodyRuns: files.map((file) => ({ file, run: asked(body.find((run) => run.sources.some((s) => s.file === file))!) })),
    firstRun: first ? asked(first) : null,
  };
};

/** What `layout_map_page` gives. */
export const pageRuns = (map: LayoutMap, page: number): Run[] => map.runs.filter((run) => run.page === page).map(asked);

/** What `layout_map_touching` gives. */
export const touchingRuns = (map: LayoutMap, file: string, start: number, end: number): Run[] =>
  map.runs.filter((run) => run.sources.some((s) => s.file === file && s.start.byte <= end && start <= s.end.byte)).map(asked);

/** What `layout_map_columns` gives. */
export const columnFirsts = (map: LayoutMap, file: string): ColumnFirst[] => {
  if (!map.runs.some((run) => run.sources.some((s) => s.file === file))) return [];
  return map.pages.flatMap((page, n) => page.columnRects.flatMap((_, c): ColumnFirst[] => {
    const runs = map.runs.filter((run) => run.page === n + 1 && run.column === c + 1 && run.role === "body");
    const sources = runs.flatMap((run) => run.sources);
    const start = sources.find((s) => s.file === file)?.start ?? null;
    const otherFile = sources.find((s) => s.file !== file)?.file ?? null;
    return start || otherFile !== null ? [{ page: n + 1, column: c + 1, start, otherFile }] : [];
  }));
};

const COLUMNS = [rectPt(40, 310, 380, 555), rectPt(40, 40, 380, 300)];
const at = (n: number, left = 40): Rect => rectPt(left, 540 - n * 14, left + 12, 552 - n * 14);
export const SHARED_TEXTS = { "a.gm": "甲乙丙\r\n丁戊", "part/b.gm": "#題\n😀己庚", "c.gm": "辛" };
/** The table that both `node --test` and `cargo test` read (docs/adr/0352 I1). */
export const sharedTable = (): LayoutMap => buildMap(SHARED_TEXTS, [
  { columns: COLUMNS, runs: [
    { role: "generated", rect: at(0, 200) },
    { file: "a.gm", from: 0, to: 1, role: "ruby", rect: at(0, 60) },
    { file: "a.gm", from: 0, to: 1, rect: at(1) },
    // a ligature, and a smaller run over it
    { file: "a.gm", from: 1, to: 3, rect: rectPt(52, 526, 76, 538) },
    { file: "a.gm", from: 2, to: 3, role: "ruby", rect: rectPt(60, 526, 66, 538) },
    { file: "a.gm", from: 5, to: 6, column: 2, rect: at(20) },
  ] },
  // a page with nothing on it but its folds, one of them outside the paper
  { columns: COLUMNS, runs: [], folds: { x: [sp(-10), sp(210)], y: [sp(300)] } },
  { columns: COLUMNS, vertical: true, runs: [
    // the running head repeats the first character, outside the columns
    { file: "a.gm", from: 0, to: 1, role: "copy", column: null, rect: at(0) },
    { file: "part/b.gm", from: 0, to: 1, column: null, rect: at(0, 100) },
    // one cluster of two manuscripts
    { file: "a.gm", from: 6, to: 7, more: [{ file: "part/b.gm", from: 3, to: 5 }], rect: at(2) },
    { file: "part/b.gm", from: 5, to: 6, rect: at(3) },
    // a third sheet in the column: the first other one is named
    { file: "c.gm", from: 0, to: 1, rect: at(4) },
    { file: "part/b.gm", from: 6, to: 7, column: 2, rect: at(20) },
  ] },
], "d".repeat(64), { "manuscript:a.gm": "1".repeat(64), "manuscript:part/b.gm": "2".repeat(64), "style.toml": "3".repeat(64) });

/**
 * The text of layout-map-fixture.json: the shared table and the answers for it. Written again with
 *   node -e 'import("./app/preview/layout-map-fixture.ts").then((m) => process.stdout.write(m.sharedFile()))' > app/preview/layout-map-fixture.json
 */
export const sharedFile = (): string => {
  const table = sharedTable();
  const columns = Object.fromEntries(Object.keys(SHARED_TEXTS).map((file) => [file, columnFirsts(table, file)]));
  return JSON.stringify({ table, index: indexOf(table), columns }, null, 1) + "\n";
};
