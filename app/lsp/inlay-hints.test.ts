import assert from "node:assert/strict";
import test from "node:test";
import { editBetween, inlayHints, shiftHints, type InlayHint } from "./inlay-hints.ts";

const hint = (offset: number, label = ": Int"): InlayHint => ({ offset, label, paddingLeft: false, paddingRight: false });

// ADR 0277
test("a reply's hints become offsets of the text, their parts joined, the invalid ones left out", () => {
  const text = "let x = 1\n😀y = 2";
  assert.deepEqual(inlayHints(text, [
    { position: { line: 0, character: 5 }, label: ": Int", paddingLeft: true },
    { position: { line: 1, character: 3 }, label: [{ value: ": " }, { value: "Int", location: {} }], paddingRight: true },
    // inside a surrogate pair, past the line, and with no label
    { position: { line: 1, character: 1 }, label: "x" },
    { position: { line: 0, character: 99 }, label: "x" },
    { position: { line: 0, character: 1 } },
  ]), [
    { offset: 5, label: ": Int", paddingLeft: true, paddingRight: false },
    { offset: 13, label: ": Int", paddingLeft: false, paddingRight: true },
  ]);
  assert.deepEqual(inlayHints(text, null), []);
});

test("ADR 0277 I8: deleting a character before a hint moves it back by one", () => {
  assert.deepEqual(shiftHints([hint(5), hint(9)], { from: 2, to: 3, inserted: 0 }), [hint(4), hint(8)]);
  // the character just before the hint
  assert.deepEqual(shiftHints([hint(5)], { from: 4, to: 5, inserted: 0 }), [hint(4)]);
});

test("ADR 0277 I8: deleting the character at a hint's position drops the hint until the reply", () => {
  assert.deepEqual(shiftHints([hint(2), hint(5), hint(9)], { from: 5, to: 6, inserted: 0 }), [hint(2), hint(8)]);
});

test("ADR 0277 I8: typing a character exactly at a hint's position drops the hint until the reply", () => {
  assert.deepEqual(shiftHints([hint(2), hint(5), hint(9)], { from: 5, to: 5, inserted: 1 }), [hint(2), hint(10)]);
});

test("ADR 0277 I8: hints before the edit stay, those after it move by the change of length", () => {
  assert.deepEqual(shiftHints([hint(1), hint(8)], { from: 3, to: 6, inserted: 5 }), [hint(1), hint(10)]);
  assert.deepEqual(shiftHints([hint(1), hint(4), hint(8)], { from: 3, to: 6, inserted: 5 }), [hint(1), hint(10)]);
});

test("ADR 0277 I8: the edit between two texts is found from their common ends", () => {
  assert.deepEqual(editBetween("let x = 1", "let xy = 1"), { from: 5, to: 5, inserted: 1 });
  assert.deepEqual(editBetween("let x = 1", "let  = 1"), { from: 4, to: 5, inserted: 0 });
  assert.deepEqual(editBetween("abc", "abc"), null);
  assert.deepEqual(editBetween("abc", "xyz"), { from: 0, to: 3, inserted: 3 });
});
