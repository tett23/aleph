// Builds layout-map.json tables in the form Golem's main branch writes (Golem root ADR 0663),
// for the tests of docs/adr/0238 and docs/adr/0242. Positions are computed here independently of
// the code under test: UTF-8 bytes by TextEncoder, lines split at CRLF, LF and CR, UTF-16 columns.
import type { LayoutMap, MapPage, Position, Rect, Role, Run, Start } from "./layout-map.ts";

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
  role?: Role; column?: number; rect: Rect;
};
export type PageSpec = {
  vertical?: boolean;
  columns?: Rect[];
  runs: RunSpec[];
  /** replaces the computed starts of the columns (for broken tables) */
  starts?: (Start | null)[];
};

export const A5: Rect = rectPt(0, 0, 420, 595);

export const buildMap = (texts: Record<string, string>, pages: PageSpec[], pdfSha256 = "a".repeat(64), inputs?: Record<string, string>): LayoutMap => {
  const runs: Run[] = [];
  const out: MapPage[] = pages.map((page, n) => {
    const columns = page.columns ?? [A5];
    const mine = page.runs.map((spec): Run => {
      const sources = [
        ...(spec.file !== undefined ? [{ file: spec.file, from: spec.from!, to: spec.to! }] : []),
        ...(spec.more ?? []),
      ].map(({ file, from, to }) => ({ file, start: positionAt(texts[file], from), end: positionAt(texts[file], to) }));
      return { id: runs.length + 0, page: n + 1, column: spec.column ?? 1, lineId: null, rect: spec.rect, sources, role: spec.role ?? "body" };
    });
    mine.forEach((r, i) => { r.id = runs.length + i; });
    runs.push(...mine);
    const firsts = columns.map((_, c) => mine.find((r) => r.column === c + 1 && r.role === "body" && r.sources.length) ?? null);
    const starts = page.starts ?? firsts.map((r) => r ? { file: r.sources[0].file, position: r.sources[0].start } : null);
    return {
      mediaBox: A5, trimBox: A5, writingMode: page.vertical ? "vertical" : "horizontal", columnRects: columns,
      firstRunByColumn: firsts.map((r) => r?.id ?? null), starts,
      pageStart: starts.find((s, c) => s !== null && firsts[c] !== null) ?? null,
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
