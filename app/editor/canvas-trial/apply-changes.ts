// The Canvas editor's `apply` (docs/adr/0236): the changes go to the engine as one edit, so that
// one undo takes all of them back (I2), and the selection moves along them as in the regular editor.
import { applyChanges } from "../../lsp/protocol.ts";
import type { TextChange } from "../types.ts";

/** What `applyOnce` needs of a mounted Canvas editor. */
export type ApplyTarget = {
  text: () => string;
  revision: () => number;
  composing: () => boolean;
  selection: () => { anchor: number; head: number };
  select: (anchor: number, head: number) => void;
  applyEdit: (edit: { from: number; to: number; insert: string }, revision: number) => void;
};

/** The changes, in any order and not overlapping, as one replacement of the text from the first to the last. */
export const oneEdit = (text: string, changes: readonly TextChange[]) => {
  const sorted = changes.map((change) => ({ from: change.from, to: change.to ?? change.from, insert: change.insert }))
    .sort((a, b) => a.from - b.from);
  if (!sorted.length) return null;
  const from = sorted[0].from;
  const to = Math.max(...sorted.map((change) => change.to));
  const insert = applyChanges(text.slice(from, to), sorted.map((change) => ({ ...change, from: change.from - from, to: change.to - from })));
  return { from, to, insert };
};

/** Where an offset goes after `edit`: before it stays, after it moves by the change, inside goes to its end. */
export const movedBy = (edit: { from: number; to: number; insert: string }, at: number) => {
  const { from, to, insert } = edit;
  if (at < from) return at;
  if (at > to || (at === to && from < to)) return at - to + from + insert.length;
  if (at === from && from < to) return at;
  return from + insert.length;
};

/** Applies the changes as one edit of the engine; nothing while an IME composes. */
export const applyOnce = (view: ApplyTarget, changes: readonly TextChange[]) => {
  if (view.composing()) return;
  const edit = oneEdit(view.text(), changes);
  if (!edit) return;
  const before = view.selection();
  view.applyEdit(edit, view.revision());
  view.select(movedBy(edit, before.anchor), movedBy(edit, before.head));
};

/** Where an offset goes after changes that do not overlap: an insert at it goes before it, a removal around it takes it to its start. */
export const mapThrough = (changes: readonly { from: number; to: number; insert: string }[], at: number) =>
  changes.reduce((moved, change) => {
    if (at < change.from) return moved;
    if (at <= change.to && change.from < change.to) return moved - (at - change.from);
    return moved + change.insert.length - (change.to - change.from);
  }, at);
