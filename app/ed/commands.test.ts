import { test } from "node:test";
import assert from "node:assert/strict";
import { filterItems, indent } from "./commands.ts";
import { textOf } from "./text.ts";

const doc = textOf("a\n  b\nc");

test("Tab indents every line the selection touches by two spaces", () => {
  assert.deepEqual(indent(doc, { from: 0, to: 0 }, 1), [{ from: 0, to: 0, insert: "  " }]);
  assert.deepEqual(indent(doc, { from: 1, to: 7 }, 1), [
    { from: 0, to: 0, insert: "  " },
    { from: 2, to: 2, insert: "  " },
    { from: 6, to: 6, insert: "  " },
  ]);
});

test("a selection ending at the start of a line leaves that line alone", () => {
  assert.deepEqual(indent(doc, { from: 0, to: 2 }, 1), [{ from: 0, to: 0, insert: "  " }]);
});

test("Shift-Tab takes up to two spaces (or a tab) off each line", () => {
  assert.deepEqual(indent(doc, { from: 0, to: 7 }, -1), [{ from: 2, to: 4, insert: "" }]);
  assert.deepEqual(indent(textOf(" x\n\ty"), { from: 0, to: 5 }, -1), [
    { from: 0, to: 1, insert: "" },
    { from: 3, to: 4, insert: "" },
  ]);
});

test("completion items are those starting with the typed word, case ignored, in the server's order", () => {
  const items = [{ label: "figure" }, { label: "Footnote" }, { label: "ruby" }];
  assert.deepEqual(filterItems(items, "f").map((i) => i.label), ["figure", "Footnote"]);
  assert.deepEqual(filterItems(items, "").map((i) => i.label), ["figure", "Footnote", "ruby"]);
  assert.deepEqual(filterItems(items, "x"), []);
});

test("ADR 0236 I7: editor.outdent on an empty line changes nothing", () => {
  assert.deepEqual(indent(textOf("a\n\nb"), { from: 2, to: 2 }, -1), []);
});

test("ADR 0236 I7: with two lines selected up to the head of the third, only the two are indented", () => {
  const text = textOf("one\ntwo\nthree");
  assert.deepEqual(indent(text, { from: 0, to: 8 }, 1), [{ from: 0, to: 0, insert: "  " }, { from: 4, to: 4, insert: "  " }]);
});

test("ADR 0236 I7: editor.outdent removes a tab, or one or two spaces, from the head of each line", () => {
  assert.deepEqual(indent(textOf("\tx\n y\n   z"), { from: 0, to: 9 }, -1),
    [{ from: 0, to: 1, insert: "" }, { from: 3, to: 4, insert: "" }, { from: 6, to: 8, insert: "" }]);
});
