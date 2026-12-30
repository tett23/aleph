import assert from "node:assert/strict";
import test from "node:test";
import { bookView, gutterBand, pagePlacement, readGutterWidth } from "./book.ts";
import { pdfPreviewInput, renderArgs } from "./pages.ts";

test("ADR 0271 I1: left and right binding mirror the slots without reordering physical pages", () => {
  const positions = (count: number, binding: "left" | "right") =>
    Array.from({ length: count }, (_, index) => pagePlacement(index, binding));
  assert.deepEqual(positions(1, "left"), [{ row: 1, side: "right" }]);
  assert.deepEqual(positions(4, "left"), [
    { row: 1, side: "right" }, { row: 2, side: "left" },
    { row: 2, side: "right" }, { row: 3, side: "left" },
  ]);
  assert.deepEqual(positions(4, "right"), [
    { row: 1, side: "left" }, { row: 2, side: "right" },
    { row: 2, side: "left" }, { row: 3, side: "right" },
  ]);
});

test("ADR 0271 I1: project binding comes from the page table and may be overridden in the preview", () => {
  const project = (page: string) => pdfPreviewInput("/book", [], page);
  assert.equal(project('[page]\nbinding = "right" # named direction\n').binding, "right");
  assert.equal(project("[page]\n").binding, "left");
  assert.equal(project("[page] # trim and binding\nbinding = 'right'\n").binding, "right");
  assert.equal(project("[ 'page' ]\n'binding' = 'right'\n").binding, "right");
  assert.equal(project("[page]\nbinding = 'unknown'\n").binding, null);
  assert.equal(project('[page]\nlayout = "single"\n').binding, null);
  assert.equal(project('[chapter]\nbinding = "right"\n').binding, null);
  assert.equal(bookView({ mode: "facing", binding: null, gutter: false, gutterWidth: null }, null).facing, false);
  assert.equal(bookView({ mode: "facing", binding: "left", gutter: false, gutterWidth: null }, "right").facing, true);
});

test("ADR 0271 I2: the visual gutter band uses trim millimetres and the inside of the physical page", () => {
  assert.deepEqual(gutterBand(0, "left", 12, 120), { edge: "left", percent: 10 });
  assert.deepEqual(gutterBand(1, "left", 12, 120), { edge: "right", percent: 10 });
  assert.deepEqual(gutterBand(0, "right", 12, 120), { edge: "right", percent: 10 });
  assert.deepEqual(gutterBand(0, "left", 200, 120), { edge: "left", percent: 100 });
  assert.equal(gutterBand(0, "left", null, 120), null);
  assert.equal(gutterBand(0, "left", 12, 0), null);
  for (const value of ["", "0", "-12", "Infinity", "0x12", "3mm"]) assert.equal(readGutterWidth(value), null);
  assert.equal(readGutterWidth("7.25"), 7.25);
});

test("ADR 0271 I3: an unavailable gutter check does not imply zero warnings", () => {
  const guide = { mode: "single" as const, binding: "right" as const, gutter: true, gutterWidth: 8 };
  const requested = bookView(guide, null);
  assert.equal(requested.facing, false);
  assert.equal(requested.trim, true);
  assert.match(requested.status, /^未検査/);
  assert.equal(bookView({ ...guide, gutter: false }, null).status, "");
  assert.match(bookView({ ...guide, gutterWidth: null }, null).status, /幅/);
});

test("ADR 0271 I4: trim is selected only for the book view and does not change the PDF path", () => {
  assert.deepEqual(renderArgs("doc.pdf", "out", 72, "trim"), ["render", "--dpi", "72", "--box", "trim", "./doc.pdf", "./out"]);
  assert.deepEqual(renderArgs("doc.pdf", "out", 72), ["render", "--dpi", "72", "./doc.pdf", "./out"]);
});

test("ADR 0361 I4: a sheet that begins on an even page has it on the side of an even page", () => {
  const sides = (binding: "left" | "right") => [0, 1, 2].map((index) => pagePlacement(index, binding, true));
  assert.deepEqual(sides("left"), [{ row: 1, side: "left" }, { row: 1, side: "right" }, { row: 2, side: "left" }]);
  assert.deepEqual(sides("right"), [{ row: 1, side: "right" }, { row: 1, side: "left" }, { row: 2, side: "right" }]);
  assert.deepEqual(gutterBand(0, "left", 12, 120, true), { edge: "right", percent: 10 });
});
