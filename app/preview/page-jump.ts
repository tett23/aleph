// Moving between a manuscript and its pages by Golem's layout map (docs/adr/0238): the first line of a
// file, the run at a caret, the source under a click, and the link that keeps one user's operation
// from bouncing between the two sides (docs/adr/0238 I5).
import type { LayoutMap, Position, Run, Source } from "./layout-map.ts";
import { type PageGeometry, toImage, toPdf } from "./page-geometry.ts";

const utf8 = (cp: number) => cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
const bytesOf = (text: string, from: number, to: number) => {
  let n = 0;
  for (let i = from; i < to;) {
    const cp = text.codePointAt(i)!;
    const units = cp > 0xffff && i + 1 < to ? 2 : 1;
    n += units === 2 ? 4 : utf8(cp);
    i += units;
  }
  return n;
};

/**
 * The places of a text: the UTF-16 offset of a table's position, when its byte, line and UTF-16 column
 * (CRLF, LF and CR each one line break) all name it and it does not split a surrogate pair; and the byte of an offset.
 */
export const positions = (text: string) => {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 0x0d && text.charCodeAt(i + 1) === 0x0a) i++;
    if (ch === 0x0a || ch === 0x0d) starts.push(i + 1);
  }
  const bytes = [0];
  for (let n = 1; n < starts.length; n++) bytes.push(bytes[n - 1] + bytesOf(text, starts[n - 1], starts[n]));
  /** The offset of a 0-based line and UTF-16 column, or null outside the line or inside a surrogate pair. */
  const offsetAt = (line: number, column: number): number | null => {
    if (!Number.isSafeInteger(line) || !Number.isSafeInteger(column) || line < 0 || column < 0 || line >= starts.length) return null;
    const offset = starts[line] + column;
    const end = line + 1 < starts.length ? starts[line + 1] : text.length;
    if (offset > end || offset > text.length) return null;
    const split = offset > 0 && offset < text.length && /[\ud800-\udbff]/.test(text[offset - 1]) && /[\udc00-\udfff]/.test(text[offset]);
    return split ? null : offset;
  };
  const offsetOf = (p: Position): number | null => {
    const offset = offsetAt(p.line, p.column);
    return offset !== null && bytes[p.line] + bytesOf(text, starts[p.line], offset) === p.byte ? offset : null;
  };
  return { offsetOf, offsetAt, byteAt: (offset: number) => bytesOf(text, 0, offset) };
};

export const offsetOf = (text: string, p: Position) => positions(text).offsetOf(p);
export const byteAt = (text: string, offset: number) => bytesOf(text, 0, offset);

const ofFile = (run: Run, file: string) => run.sources.some((s) => s.file === file);

/** The first run of the body drawn from a file, in the reading order of the book; null when none is. */
export const firstRunOf = (map: LayoutMap, file: string): Run | null =>
  map.runs.find((run) => run.role === "body" && ofFile(run, file)) ?? null;

const RANK = { body: 0, ruby: 1, copy: 2, generated: 3 } as const;

/**
 * The run of the caret's byte: a source of the file whose half-open range has it (at the file's end,
 * also one that ends there); the body before the ruby and a repeated copy, then the page shown, then the id.
 */
export const runAtCaret = (map: LayoutMap, file: string, byte: number, { shownPage, fileEnd }: { shownPage: number | null; fileEnd: boolean }): Run | null => {
  const has = (s: Source) => s.file === file && ((s.start.byte <= byte && byte < s.end.byte) || (fileEnd && s.end.byte === byte));
  const found = map.runs.filter((run) => run.role !== "generated" && run.sources.some(has));
  found.sort((a, b) => RANK[a.role] - RANK[b.role] || Number(b.page === shownPage) - Number(a.page === shownPage) || a.id - b.id);
  return found[0] ?? null;
};

type Css = { width: number };

/** Where a run is on the page frame shown: the image's pixels scaled once by the frame's width. */
export const pagePlace = (run: Run, g: PageGeometry, css: Css) => {
  const ratio = css.width / g.width;
  const at = toImage(g, run.rect);
  return { page: run.page, left: at.left * ratio, top: at.top * ratio, right: at.right * ratio, bottom: at.bottom * ratio };
};

/**
 * The sources under a click on a page frame (from the image's corner, in CSS pixels): the smallest run
 * whose rectangle has the place, left and bottom in and right and top out, then the lowest id. Several
 * sources are offered to choose from; none for a margin or a run with no source.
 */
export const clickSources = (map: LayoutMap, g: PageGeometry, css: Css, page: number, click: { x: number; y: number }): Source[] => {
  if (g.page !== page) return [];
  const ratio = css.width / g.width;
  const at = toPdf(g, click.x / ratio, click.y / ratio);
  if (!at) return [];
  const [x, y] = at;
  const area = (r: Run) => (r.rect[2] - r.rect[0]) * (r.rect[3] - r.rect[1]);
  const hits = map.runs.filter((r) => r.page === page && r.sources.length > 0
    && r.rect[0] <= x && x < r.rect[2] && r.rect[1] <= y && y < r.rect[3]);
  hits.sort((a, b) => area(a) - area(b) || a.id - b.id);
  return hits[0]?.sources ?? [];
};

export type Origin = "editor" | "preview";
export type Target =
  | { kind: "source"; file: string; from: number; to: number }
  | { kind: "page"; page: number; x: number; y: number };
export type Jump = { tab: string; generation: number; origin: Origin; sequence: number; target: Target };

const same = (a: Target, b: Target) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The jumps of one tab. Each carries a sequence number; only the latest, for the generation drawn,
 * moves the other side, and the selection or place that move makes is not sent back (docs/adr/0238 I5).
 */
export const createJumpLink = (tab: string) => {
  let sequence = 0;
  const echoes = new Map<Origin, Target>();
  return {
    /** A jump for a user's caret move or click; null when it is the place the last jump made. */
    issue: (origin: Origin, generation: number, target: Target): Jump | null => {
      const echo = echoes.get(origin);
      echoes.delete(origin);
      if (echo && same(echo, target)) return null;
      return { tab, generation, origin, sequence: ++sequence, target };
    },
    /** Moves the other side to `landed` when the jump is still the latest for the generation drawn. */
    apply: (jump: Jump, generation: number, landed: Target, move: () => void): boolean => {
      if (jump.tab !== tab || jump.generation !== generation || jump.sequence !== sequence) return false;
      echoes.set(jump.origin === "editor" ? "preview" : "editor", landed);
      move();
      return true;
    },
  };
};
