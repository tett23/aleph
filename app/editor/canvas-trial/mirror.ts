// What the Canvas editor's hidden textarea holds for a screen reader (docs/adr/0197).
// Without the setting it is the caret's display row (docs/adr/0146); with it, the
// caret's logical line and up to ten logical lines on each side, within 4,000 UTF-16
// units. Pure, so that it is tested with node --test; the view writes the result.
import { lineContext } from "./composition-context.ts";

/** Logical lines mirrored on each side of the caret's. */
export const MIRROR_LINES = 10;
/** The most UTF-16 units mirrored. */
export const MIRROR_LIMIT = 4000;
/** A caret this many logical lines from an edge of the range rebuilds it. */
export const MIRROR_EDGE = 2;

type Point = { x: number; y: number; offset: number };
type Line = { x: number; y: number; stops: Point[] };
type Selection = { anchor: number; head: number };
type Direction = "forward" | "backward";
export type Range = { from: number; to: number };
/** The range last written and the text it was cut from. */
export type MirrorState = Range & { text: string };
export type Mirror<L extends Line = Line> = Range & {
  /** The caret's display row, where the textarea is placed; null when it is not drawn. */
  line: L | null;
  value: string;
  start: number;
  end: number;
  direction: Direction;
  /** Whether the range is the screen reader's (logical lines) rather than the display row. */
  screen: boolean;
};

const lineStartOf = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;
const lineEndOf = (text: string, at: number) => {
  const end = text.indexOf("\n", at);
  return end < 0 ? text.length : end;
};
const high = (code: number) => code >= 0xd800 && code <= 0xdbff;
const low = (code: number) => code >= 0xdc00 && code <= 0xdfff;
const splitsPair = (text: string, at: number) => at > 0 && at < text.length && high(text.charCodeAt(at - 1)) && low(text.charCodeAt(at));
const newlines = (text: string) => {
  let count = 0;
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) count++;
  return count;
};

/**
 * The range to mirror around `head`: its logical line, then the nearer lines on either
 * side (the one before first at the same distance) while the whole stays within the
 * limit; a longer caret line gives the limit's units centred on the caret.
 */
export function mirrorRange(text: string, head: number): Range {
  const at = Math.max(0, Math.min(text.length, head));
  const start = lineStartOf(text, at);
  const end = lineEndOf(text, at);
  if (end - start > MIRROR_LIMIT) {
    let from = Math.max(start, Math.min(at - MIRROR_LIMIT / 2, end - MIRROR_LIMIT));
    let to = from + MIRROR_LIMIT;
    if (splitsPair(text, from)) from++;
    if (splitsPair(text, to)) to--;
    return { from, to };
  }
  let from = start;
  let to = end;
  for (let distance = 1; distance <= MIRROR_LINES; distance++) {
    const before = from > 0 ? lineStartOf(text, from - 1) : null;
    if (before !== null) {
      if (to - before > MIRROR_LIMIT) break;
      from = before;
    }
    const after = to < text.length ? lineEndOf(text, to + 1) : null;
    if (after !== null) {
      if (after - from > MIRROR_LIMIT) break;
      to = after;
    }
    if (before === null && after === null) break;
  }
  return { from, to };
}

/** Whether the range must be cut again: the text changed, the caret left it or came near an edge inside the document. */
export function needsRebuild(previous: MirrorState | null, text: string, head: number): boolean {
  if (!previous || previous.text !== text) return true;
  const { from, to } = previous;
  if (head < from || head > to) return true;
  if (from > 0 && newlines(text.slice(from, head)) <= MIRROR_EDGE) return true;
  if (to < text.length && newlines(text.slice(head, to)) <= MIRROR_EDGE) return true;
  return false;
}

/** The selection cut to a range, in the range's offsets. */
export function clipSelection({ from, to }: Range, selection: Selection) {
  const limit = (offset: number) => Math.max(0, Math.min(to - from, offset - from));
  const anchor = limit(selection.anchor);
  const head = limit(selection.head);
  return { start: Math.min(anchor, head), end: Math.max(anchor, head), direction: anchor > head ? "backward" as const : "forward" as const };
}

/** The screen reader's mirror: the range kept while the caret moves inside it (docs/adr/0197 I5), cut again otherwise. */
export function screenMirror(text: string, selection: Selection, previous: MirrorState | null) {
  const range = needsRebuild(previous, text, selection.head) ? mirrorRange(text, selection.head) : { from: previous!.from, to: previous!.to };
  return { ...range, value: text.slice(range.from, range.to), ...clipSelection(range, selection) };
}

/**
 * What the textarea should hold now: undefined while the text is composed (leave it,
 * docs/adr/0197 I4), the display row without the setting (I1), the logical lines with it.
 */
export function mirrorFor<L extends Line>(o: {
  screenReader: boolean; composing: boolean; text: string; selection: Selection;
  lines: readonly L[]; caret: Point | null; vertical: boolean; previous: MirrorState | null;
}): Mirror<L> | null | undefined {
  if (o.composing) return undefined;
  const row = lineContext(o.text, o.selection, o.lines, o.caret, o.vertical);
  if (!o.screenReader) return row && { ...row, line: row.line as L, screen: false };
  return { ...screenMirror(o.text, o.selection, o.previous), line: (row?.line as L | undefined) ?? null, screen: true };
}

/** The editor's selection for a selection the textarea made itself (docs/adr/0197 I6). */
export function selectionFromMirror({ from }: { from: number }, start: number, end: number, direction: string | null) {
  return direction === "backward" ? { anchor: from + end, head: from + start } : { anchor: from + start, head: from + end };
}

/** Where the display row starting at `rowStart` (an offset in `value`) sits in the mirrored lines. */
export function rowPlacement(value: string, rowStart: number) {
  const at = Math.max(0, Math.min(value.length, rowStart));
  const lineStart = lineStartOf(value, at);
  return { linesBefore: newlines(value.slice(0, lineStart)), lineCount: newlines(value) + 1, before: value.slice(lineStart, at) };
}

/**
 * How far down a horizontal textarea one line step high goes so that its text sits on the alphabetic baseline
 * the Canvas draws the row on (docs/adr/0216). `ascent` and `descent` are the font's
 * fontBoundingBoxAscent and fontBoundingBoxDescent measured with textBaseline "alphabetic";
 * `alphabeticBaseline` is measured with textBaseline "middle" and, as TextMetrics gives it,
 * is positive when the baseline is above the middle line.
 */
export function baselineShift(o: { lineStep: number; ascent: number; descent: number; alphabeticBaseline: number }) {
  const canvas = o.lineStep / 2 - o.alphabeticBaseline;
  const textarea = (o.lineStep - (o.ascent + o.descent)) / 2 + o.ascent;
  return canvas - textarea;
}

/**
 * The textarea's box in content coordinates while composing with the setting on
 * (docs/adr/0197 I7): the caret's logical line lies on the caret's display row, and
 * `visible` (relative to the box) is that row alone. `shift` is the width of the
 * logical line's text before the row, `extent` the row's length along the line.
 */
export function compositionBox(o: {
  vertical: boolean; row: { x: number; y: number }; lineStep: number;
  linesBefore: number; lineCount: number; shift: number; extent: number;
}) {
  const block = o.lineCount * o.lineStep;
  if (!o.vertical) {
    return {
      left: o.row.x - o.shift, top: o.row.y - o.lineStep / 2 - o.linesBefore * o.lineStep,
      width: o.shift + o.extent, height: block,
      visible: { x: o.shift, y: o.linesBefore * o.lineStep, width: o.extent, height: o.lineStep },
    };
  }
  // vertical-rl: the first line is at the right edge
  return {
    left: o.row.x + o.lineStep / 2 + o.linesBefore * o.lineStep - block, top: o.row.y - o.shift,
    width: block, height: o.shift + o.extent,
    visible: { x: block - (o.linesBefore + 1) * o.lineStep, y: o.shift, width: o.lineStep, height: o.extent },
  };
}

/** A font and a color resolved for a character, the editor's defaults filled in. */
export type GlyphLook = { font: string; color: string };

/**
 * The look of the unconfirmed text (docs/adr/0218 I1): that of the characters on each
 * side of the caret when both are on the display row and look the same, the editor's
 * default otherwise.
 */
export function compositionLook(glyphs: readonly { offset: number; text: string }[], caret: number,
  lookAt: (offset: number) => GlyphLook, fallback: GlyphLook): GlyphLook {
  const before = glyphs.find(glyph => glyph.offset + glyph.text.length === caret);
  const after = glyphs.find(glyph => glyph.offset === caret);
  if (!before || !after) return fallback;
  const a = lookAt(before.offset);
  const b = lookAt(after.offset);
  return a.font === b.font && a.color === b.color ? a : fallback;
}

/** The unconfirmed text: what the textarea's value grew by at the caret where composition started (docs/adr/0218). */
export function markedText(value: string, start: number, initialLength: number) {
  return value.slice(start, start + Math.max(0, value.length - initialLength));
}

/** Where a character drawn at `x` goes while `marked` wide unconfirmed text sits at `caretX` (docs/adr/0218 I3, I4). */
export function composedX(x: number, caretX: number, marked: number) {
  return x < caretX ? x : x + marked;
}

/**
 * The horizontal composition drawn in place (docs/adr/0218 I4), in content coordinates:
 * the textarea's left edge, so that its text after `before` CSS px starts at the caret;
 * its visible part relative to its box, the unconfirmed text and two pixels for the caret
 * within the editing area's `edge`; and the part of the row from the caret that the Canvas
 * draws `by` further along (`to` is where the part still inside the edge ends).
 */
export function inlineComposition(o: { caretX: number; before: number; marked: number; edge: number; lineStep: number }) {
  return {
    left: o.caretX - o.before,
    visible: { x: o.before, y: 0, width: Math.max(0, Math.min(o.marked + 2, o.edge - o.caretX)), height: o.lineStep },
    shift: { from: o.caretX, to: Math.max(o.caretX, o.edge - o.marked), by: composedX(o.caretX, o.caretX, o.marked) - o.caretX },
  };
}

/** A clip-path showing only `visible`, measured from the box's top left, however the box grows. */
export function clipPathOf(visible: { x: number; y: number; width: number; height: number }) {
  return `inset(${visible.y}px calc(100% - ${visible.x + visible.width}px) calc(100% - ${visible.y + visible.height}px) ${visible.x}px)`;
}
