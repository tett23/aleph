// A text with a selection and one undo step per apply, as the Canvas engine keeps them
// (docs/adr/0236): what the tests of the features that edit through `Editor.apply` run on.
import { applyChanges } from "../lsp/protocol.ts";
import type { TextChange } from "./types.ts";

type Selection = { anchor: number; head: number };
type Step = { before: string; after: string; selBefore: Selection; selAfter: Selection };

export const createUndoText = (initial: string) => {
  let text = initial;
  let selection: Selection = { anchor: 0, head: 0 };
  let revision = 0;
  const done: Step[] = [];
  const undone: Step[] = [];
  const to = (next: string, sel: Selection) => { text = next; selection = sel; revision++; };
  return {
    text: () => text,
    sel: () => ({ ...selection }),
    range: () => ({ from: Math.min(selection.anchor, selection.head), to: Math.max(selection.anchor, selection.head) }),
    revision: () => revision,
    select: (sel: Selection) => { selection = { ...sel }; },
    /** The changes as one step; the selection goes to `select`, or to the end of the last change. */
    apply: (changes: readonly TextChange[], _kind: string, select?: Selection): boolean => {
      if (!changes.length) return false;
      const sorted = changes.map((c) => ({ from: c.from, to: c.to ?? c.from, insert: c.insert })).sort((a, b) => a.from - b.from);
      const next = applyChanges(text, sorted);
      if (next === text) return false;
      const shift = sorted.slice(0, -1).reduce((sum, c) => sum + c.insert.length - (c.to - c.from), 0);
      const last = sorted[sorted.length - 1];
      const end = last.from + shift + last.insert.length;
      const step = { before: text, after: next, selBefore: { ...selection }, selAfter: select ?? { anchor: end, head: end } };
      done.push(step);
      undone.length = 0;
      to(next, step.selAfter);
      return true;
    },
    undo: () => {
      const step = done.pop();
      if (!step) return false;
      undone.push(step);
      to(step.before, step.selBefore);
      return true;
    },
    redo: () => {
      const step = undone.pop();
      if (!step) return false;
      done.push(step);
      to(step.after, step.selAfter);
      return true;
    },
  };
};
