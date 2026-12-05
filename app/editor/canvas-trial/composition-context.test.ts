import assert from "node:assert/strict";
import test from "node:test";
import { isPostCompositionInput, lineContext, nativeLineEdit } from "./composition-context.ts";

const row = (from: number, to: number, x: number, y: number) => ({
  x, y, stops: [{ offset: from, x, y }, { offset: to, x: x + 100, y }],
});

test("ADR 0146 I1, I3: the textarea mirrors only the visible horizontal row at its caret", () => {
  const lines = [row(0, 4, 64, 40), row(4, 8, 64, 74)];
  const middle = lineContext("abcdefgh", { anchor: 2, head: 2 }, lines, { offset: 2, x: 114, y: 40 }, false);
  assert.deepEqual(middle && { from: middle.from, to: middle.to, value: middle.value, start: middle.start, end: middle.end },
    { from: 0, to: 4, value: "abcd", start: 2, end: 2 });
  const wrapped = lineContext("abcdefgh", { anchor: 4, head: 4 }, lines, { offset: 4, x: 64, y: 74 }, false);
  assert.deepEqual(wrapped && { from: wrapped.from, value: wrapped.value, start: wrapped.start },
    { from: 4, value: "efgh", start: 0 });
  const end = lineContext("abcdefgh", { anchor: 8, head: 8 }, lines, { offset: 8, x: 164, y: 74 }, false);
  assert.deepEqual(end && { value: end.value, start: end.start }, { value: "efgh", start: 4 });
});

test("ADR 0146 I1, I3: vertical selection and a cross-row selection stay local", () => {
  const lines = [row(0, 4, 200, 20), row(4, 8, 166, 20)];
  const local = lineContext("abcdefgh", { anchor: 1, head: 6 }, lines, { offset: 6, x: 166, y: 80 }, true);
  assert.deepEqual(local && { from: local.from, to: local.to, value: local.value, start: local.start, end: local.end },
    { from: 4, to: 8, value: "efgh", start: 0, end: 2 });
});

test("ADR 0146 I2: a native input echo after compositionend cannot insert twice", () => {
  assert.equal(isPostCompositionInput({ inputType: "insertFromComposition", data: "海", isComposing: false }, "海"), true);
  assert.equal(isPostCompositionInput({ inputType: "insertText", data: "海", isComposing: false }, "海"), true);
  assert.equal(isPostCompositionInput({ inputType: "insertText", data: "山", isComposing: false }, "海"), false);
  assert.equal(isPostCompositionInput({ inputType: "insertText", data: "海", isComposing: false }, null), false);
});

test("ADR 0146 I2: ordinary input uses the mirrored selection before diffing repeated text", () => {
  assert.deepEqual(nativeLineEdit({ from: 20, value: "aaaa", start: 1, end: 1 }, "aaaaa", 2, 2),
    { from: 21, to: 21, insert: "a" });
  assert.deepEqual(nativeLineEdit({ from: 0, value: "abba", start: 1, end: 3 }, "aba", 2, 2),
    { from: 1, to: 3, insert: "b" });
  assert.deepEqual(nativeLineEdit({ from: 0, value: "aba", start: 1, end: 2 }, "aba", 2, 2),
    { from: 1, to: 2, insert: "b" });
  assert.deepEqual(nativeLineEdit({ from: 0, value: "前🌊後", start: 3, end: 3 }, "前🌊海後", 4, 4),
    { from: 3, to: 3, insert: "海" });
  assert.deepEqual(nativeLineEdit({ from: 0, value: "aaaa", start: 1, end: 1 }, "aaaaa", 5, 5),
    { from: 4, to: 4, insert: "a" });
  assert.deepEqual(nativeLineEdit({ from: 0, value: "abcd", start: 1, end: 1 }, "zabcd", 1, 1),
    { from: 0, to: 0, insert: "z" });
  assert.deepEqual(nativeLineEdit({ from: 20, value: "aaaa", start: 1, end: 1 }, "aaa", 1, 1),
    { from: 21, to: 22, insert: "" });
  assert.deepEqual(nativeLineEdit({ from: 20, value: "aaaa", start: 1, end: 1 }, "aaa", 0, 0),
    { from: 20, to: 21, insert: "" });
});
