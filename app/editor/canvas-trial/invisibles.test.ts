import assert from "node:assert/strict";
import test from "node:test";
import { invisibleMarks } from "./invisibles.ts";

/** One visual line per logical line, a stop before each character and one after the last. */
const linesOf = (text: string) => {
  let offset = 0;
  return text.split("\n").map((row, n) => {
    const stops = [...Array(row.length + 1)].map((_, i) => ({ x: i * 10, y: n * 20, offset: offset + i }));
    offset += row.length + 1;
    return { stops };
  });
};

test("ADR 0236 I8: each space, full-width space, tab and newline gets one mark of its kind", () => {
  const text = "a b　c\td\ne";
  const marks = invisibleMarks(text, linesOf(text));
  assert.deepEqual(marks.map((mark) => [mark.kind, mark.offset]), [["space", 1], ["wide", 3], ["tab", 5], ["newline", 7]]);
  assert.deepEqual(marks[0], { kind: "space", offset: 1, x: 10, y: 0, width: 10 });
  assert.deepEqual(marks[3], { kind: "newline", offset: 7, x: 70, y: 0, width: 0 });
});

test("ADR 0236 I8: an empty text gets no mark", () => {
  assert.deepEqual(invisibleMarks("", linesOf("")), []);
});

test("ADR 0236 I8: a text that ends with a newline gets ↵ for the last newline too", () => {
  const text = "a\n";
  assert.deepEqual(invisibleMarks(text, linesOf(text)).map((mark) => [mark.kind, mark.offset]), [["newline", 1]]);
});

test("ADR 0236 I8: a character on two visual lines is marked once, on the line that draws it", () => {
  const lines = [{ stops: [{ x: 0, y: 0, offset: 0 }, { x: 10, y: 0, offset: 1 }] }, { stops: [{ x: 0, y: 20, offset: 1 }, { x: 10, y: 20, offset: 2 }] }];
  assert.deepEqual(invisibleMarks("a ", lines).map((mark) => [mark.kind, mark.offset, mark.y]), [["space", 1, 20]]);
});
