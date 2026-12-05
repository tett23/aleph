import { diffText } from "../../ed/ime.ts";

type Point = { x: number; y: number; offset: number };
type Line = { x: number; y: number; stops: Point[] };
type Selection = { anchor: number; head: number };

/** The visible row under the caret, in UTF-16 offsets used by the native textarea. */
export function lineContext(text: string, selection: Selection, lines: readonly Line[], caret: Point | null, vertical: boolean) {
  const block = vertical ? "x" : "y";
  const candidates = lines.filter(line => line.stops.length &&
    line.stops[0].offset <= selection.head && selection.head <= line.stops.at(-1)!.offset);
  const line = caret
    ? candidates.reduce<Line | null>((best, candidate) =>
      !best || Math.abs(candidate[block] - caret[block]) < Math.abs(best[block] - caret[block]) ? candidate : best, null)
    : candidates[0];
  if (!line) return null;
  const from = line.stops[0].offset;
  const to = line.stops.at(-1)!.offset;
  const limit = (offset: number) => Math.max(0, Math.min(to - from, offset - from));
  const anchor = limit(selection.anchor);
  const head = limit(selection.head);
  return { line, from, to, value: text.slice(from, to), start: Math.min(anchor, head), end: Math.max(anchor, head),
    direction: anchor > head ? "backward" as const : "forward" as const };
}

export function isPostCompositionInput(event: Pick<InputEvent, "inputType" | "data" | "isComposing">, committed: string | null) {
  if (committed === null) return false;
  return event.isComposing || event.inputType === "insertFromComposition" || event.inputType === "insertCompositionText"
    || event.inputType === "deleteCompositionText" || (committed !== "" && event.inputType === "insertText" && event.data === committed);
}

/** Use the native selection when it explains the edit, then compare the whole row as a fallback. */
export function nativeLineEdit(context: { from: number; value: string; start: number; end: number },
  value: string, selectionStart: number, selectionEnd: number) {
  const removed = context.value.length - value.length;
  if (removed > 0 && selectionStart === selectionEnd && selectionStart <= context.start) {
    const to = selectionStart + removed;
    if (context.value.slice(0, selectionStart) + context.value.slice(to) === value) {
      return { from: context.from + selectionStart, to: context.from + to, insert: "" };
    }
  }
  const before = context.value.slice(0, context.start);
  const after = context.value.slice(context.end);
  if (value.length >= before.length + after.length && value.startsWith(before) && value.endsWith(after)) {
    const insert = value.slice(before.length, value.length - after.length);
    if (selectionStart === context.start + insert.length && selectionEnd === selectionStart) {
      return { from: context.from + context.start, to: context.from + context.end, insert };
    }
  }
  const difference = diffText(context.value, value);
  return difference && { from: context.from + difference.from, to: context.from + difference.to, insert: difference.insert };
}
