import assert from "node:assert/strict";
import test from "node:test";
import { applyOnce, mapThrough, type ApplyTarget } from "./apply-changes.ts";

/** An engine that keeps one undo step per edit, as canvas-engine's replace does. */
const engine = (initial: string, selection = { anchor: 0, head: 0 }) => {
  let text = initial;
  let revision = 0;
  let current = { ...selection };
  const undo: { text: string; selection: typeof current }[] = [];
  const target: ApplyTarget & { undo: () => void; edits: number } = {
    edits: 0,
    text: () => text,
    revision: () => revision,
    composing: () => false,
    selection: () => ({ ...current }),
    select: (anchor, head) => { current = { anchor, head }; },
    applyEdit: (edit, at) => {
      if (at !== revision) return;
      undo.push({ text, selection: current });
      text = text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
      current = { anchor: edit.from + edit.insert.length, head: edit.from + edit.insert.length };
      revision++;
      target.edits++;
    },
    undo: () => {
      const step = undo.pop();
      if (!step) return;
      text = step.text;
      current = step.selection;
      revision++;
    },
  };
  return target;
};

test("ADR 0236 I2: apply gives the engine its changes as one edit, so that one undo takes all of them back", () => {
  const view = engine("abc def ghi", { anchor: 9, head: 9 });
  applyOnce(view, [{ from: 8, to: 11, insert: "GHI" }, { from: 0, to: 3, insert: "ABC" }]);
  assert.equal(view.text(), "ABC def GHI");
  assert.equal(view.edits, 1);
  view.undo();
  assert.equal(view.text(), "abc def ghi");
  assert.deepEqual(view.selection(), { anchor: 9, head: 9 });
});

test("ADR 0236 I2: an apply on an empty text is taken back by one undo", () => {
  const view = engine("");
  applyOnce(view, [{ from: 0, insert: "a" }]);
  assert.equal(view.text(), "a");
  view.undo();
  assert.equal(view.text(), "");
});

test("the selection moves along an applied change", () => {
  const view = engine("0123456789", { anchor: 2, head: 8 });
  applyOnce(view, [{ from: 4, to: 6, insert: "" }]);
  assert.deepEqual(view.selection(), { anchor: 2, head: 6 });
  const caret = engine("0123", { anchor: 2, head: 2 });
  applyOnce(caret, [{ from: 2, insert: "xy" }]);
  assert.deepEqual(caret.selection(), { anchor: 4, head: 4 });
});

test("no change and a composition leave the text as it is", () => {
  const view = engine("abc");
  applyOnce(view, []);
  applyOnce({ ...view, composing: () => true }, [{ from: 0, insert: "x" }]);
  assert.equal(view.text(), "abc");
  assert.equal(view.edits, 0);
});

test("an offset maps through indents and unindents of the lines before and at it", () => {
  const indents = [{ from: 0, to: 0, insert: "  " }, { from: 4, to: 4, insert: "  " }];
  assert.equal(mapThrough(indents, 0), 2);
  assert.equal(mapThrough(indents, 5), 9);
  const outdents = [{ from: 0, to: 2, insert: "" }, { from: 6, to: 7, insert: "" }];
  assert.equal(mapThrough(outdents, 1), 0);
  assert.equal(mapThrough(outdents, 9), 6);
});
