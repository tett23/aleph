import assert from "node:assert/strict";
import test from "node:test";
import { writeDelimited } from "../csv.ts";
import { addRow, editCell, shownRows, tableRows } from "./table-view.ts";
import { loadTestDelimitedCodec } from "../test-delimited-codec.ts";

await loadTestDelimitedCodec();

test("ADR 0236 I13: a row with fewer cells is shown with empty cells, and the rows not edited keep their cells when written", () => {
  const rows = tableRows("a,b,c\nd\ne,f\n", ",");
  assert.deepEqual(shownRows(rows), [["a", "b", "c"], ["d", "", ""], ["e", "f", ""]]);
  const edited = editCell(rows, 0, 1, "B");
  assert.equal(writeDelimited(edited, ","), "a,B,c\nd\ne,f\n");
});

test("ADR 0236 I13: writing a cell past the end of its row fills the row up to it", () => {
  const edited = editCell(tableRows("a,b\nc\n", ","), 1, 1, "x");
  assert.equal(writeDelimited(edited, ","), "a,b\nc,x\n");
});

test("ADR 0236 I13: in tsv a comma is written without quotes", () => {
  const edited = editCell(tableRows("a\tb\n", "\t"), 0, 0, "x,y");
  assert.equal(writeDelimited(edited, "\t"), "x,y\tb\n");
});

test("ADR 0236 I13: a comma, a quote and a newline in a csv cell are quoted", () => {
  const edited = editCell(tableRows("a,b\n", ","), 0, 1, "1,\"2\"\n3");
  assert.equal(writeDelimited(edited, ","), "a,\"1,\"\"2\"\"\n3\"\n");
  assert.deepEqual(tableRows(writeDelimited(edited, ","), ","), edited);
});

test("ADR 0236 I13: 行を足す adds an empty row as wide as the widest", () => {
  assert.deepEqual(addRow(tableRows("a,b\nc\n", ",")), [["a", "b"], ["c"], ["", ""]]);
  assert.deepEqual(addRow(tableRows("", ",")), [[""]]);
});
