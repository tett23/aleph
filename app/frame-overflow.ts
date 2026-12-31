// The text left over at the end of a chain of text frames: Golem's G07139 (Golem root ADR 0674),
// its row in the problems tab and its marks on the page preview (docs/adr/0239).
// An action is offered only when its facts are all there and agree (docs/adr/0262 I2).
import type { At } from "./ctx.ts";
import type { Problem } from "./problems.ts";

/** A frame the text passed through, its page (1-based) and its rectangle in sp, [left, bottom, right, top] from the trimmed paper's lower left. */
export type Visit = { frame: string; page: number; rect: [number, number, number, number] };
/** UTF-8 byte offsets of the source, start and end. */
export type ByteRange = [number, number];
export type Overflow = {
  origin: string;
  visits: Visit[];
  remaining: number;
  /** The first and the last unplaced text, when the source holds them. */
  first?: ByteRange;
  last?: ByteRange;
  /** The pages where a master page's chain overflowed. */
  occurrences?: number[];
  /** Where the first unplaced character is, 1-based line and character, as Aleph read the source after the build. */
  firstAt?: { line: number; char: number };
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const integer = (v: unknown): v is number => Number.isSafeInteger(v);
const count = (v: unknown): v is number => integer(v) && v >= 0;
const page = (v: unknown): v is number => integer(v) && v >= 1;
const listOf = <T>(v: unknown, item: (x: unknown) => x is T): T[] | null => (Array.isArray(v) && v.every(item) ? v : null);
const text = (v: unknown): v is string => typeof v === "string" && v !== "";
const byteRange = (v: unknown): ByteRange | undefined => {
  const xs = listOf(v, count);
  return xs && xs.length === 2 && xs[0] <= xs[1] ? [xs[0], xs[1]] : undefined;
};

/** The overflow G07139's facts describe, or null when a fact the frames need is missing or does not agree with the others. */
export const overflowOf = (code: string, facts: unknown): Overflow | null => {
  if (code !== "G07139" || !isObject(facts) || !text(facts.origin) || !count(facts.remaining)) return null;
  const frames = listOf(facts.frames, text);
  const pages = listOf(facts.pages, page);
  const rects = listOf(facts.rects, integer);
  if (!frames || frames.length === 0 || !pages || pages.length !== frames.length || !rects || rects.length !== 4 * frames.length) return null;
  const visits = frames.map((frame, i): Visit => ({ frame, page: pages[i], rect: [rects[4 * i], rects[4 * i + 1], rects[4 * i + 2], rects[4 * i + 3]] }));
  const first = byteRange(facts.first);
  const last = byteRange(facts.last);
  const occurrences = listOf(facts.occurrences, page);
  return {
    origin: facts.origin, visits, remaining: facts.remaining,
    ...(first ? { first } : {}),
    ...(last ? { last } : {}),
    ...(occurrences && occurrences.length ? { occurrences } : {}),
  };
};

/** The order of the frames from the origin to the last, their pages and what is left. */
export const overflowSummary = (o: Overflow): string =>
  `${o.visits.map((v) => `${v.frame}（${v.page} ページ）`).join("→")}、残り ${o.remaining} 書記素`;

/** The buttons a problem row has besides opening its place. */
export const problemActions = (p: Problem): { frames: boolean; rest: boolean } => ({
  frames: !!p.overflow,
  rest: !!p.overflow?.first && !!p.file,
});

/** The chain a row asked to see: its source file as Golem names it, relative to the project, and its first frame. */
export type FrameFocus = { file: string; origin: string };
/** A G07139 of one typesetting, with its file. */
export type GenerationOverflow = { file: string; overflow: Overflow };
type Size = { inches: number; height: number };
/** The page images' paper: the PDF's media box, the trim size, and whether the images are cut to the trim. */
export type Paper = { media: Size; trim: Size; trimmed: boolean };
/** A frame's outline in percent of its page image, from the top left; the chain's last frame has the overflow mark. */
export type Mark = { order: number; frame: string; page: number; left: number; top: number; width: number; height: number; overflow: boolean };

const SP_PER_INCH = 65536 * 72;

/**
 * The marks of the focused chain in one typesetting: from that typesetting's own G07139 only,
 * so a chain that now fits, or a result of another typesetting, puts nothing on the pages (docs/adr/0239 I5).
 */
export const frameMarks = (generation: GenerationOverflow[], focus: FrameFocus | null, paper: Paper): Mark[] => {
  const hit = focus && generation.find((g) => g.file === focus.file && g.overflow.origin === focus.origin)?.overflow;
  if (!hit) return [];
  const sheet = paper.trimmed ? paper.trim : paper.media;
  const bleedX = paper.trimmed ? 0 : (paper.media.inches - paper.trim.inches) / 2;
  const bleedY = paper.trimmed ? 0 : (paper.media.height - paper.trim.height) / 2;
  const marksOn = (shift: (p: number) => number) => hit.visits.map((v, i): Mark => {
    const [l, b, r, t] = v.rect.map((x) => x / SP_PER_INCH);
    return {
      order: i + 1, frame: v.frame, page: shift(v.page),
      left: (bleedX + l) / sheet.inches * 100,
      top: (bleedY + paper.trim.height - t) / sheet.height * 100,
      width: (r - l) / sheet.inches * 100,
      height: (t - b) / sheet.height * 100,
      overflow: i === hit.visits.length - 1,
    };
  });
  // a master page repeats its chain on one page each time
  return hit.occurrences ? hit.occurrences.flatMap((p) => marksOn(() => p)) : marksOn((p) => p);
};

const utf8Length = (codePoint: number) => (codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4);

/** The UTF-16 offset of a UTF-8 byte offset, or null when it is past the end or inside a character. */
export const utf16At = (source: string, byte: number): number | null => {
  let bytes = 0;
  let units = 0;
  for (const char of source) {
    if (bytes === byte) return units;
    if (bytes > byte) return null;
    bytes += utf8Length(char.codePointAt(0)!);
    units += char.length;
  }
  return bytes === byte ? units : null;
};

/** Where "open the rest" goes: the first unplaced character, a whole grapheme, selected; null when the source no longer has it. */
export const restLocation = (source: string, o: Pick<Overflow, "first">): (At & { select: { from: number; to: number } }) | null => {
  if (!o.first) return null;
  const from = utf16At(source, o.first[0]);
  if (from === null || from >= source.length) return null;
  const grapheme = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(source.slice(from))[Symbol.iterator]().next().value;
  if (!grapheme) return null;
  const lineStart = source.lastIndexOf("\n", from - 1) + 1;
  const line = source.slice(0, lineStart).split("\n").length;
  return { line, col: from - lineStart, select: { from, to: from + grapheme.segment.length } };
};

/** The overflow with the line and the character (counted in code points) of its first unplaced character in `source`, when it has one. */
export const withFirstAt = (source: string, o: Overflow): Overflow => {
  const at = restLocation(source, o);
  if (!at) return o;
  const lineStart = at.select.from - (at.col ?? 0);
  return { ...o, firstAt: { line: at.line, char: [...source.slice(lineStart, at.select.from)].length + 1 } };
};
