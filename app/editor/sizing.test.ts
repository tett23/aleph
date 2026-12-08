import assert from "node:assert/strict";
import test from "node:test";
import { charsOf, inlineLimit, LINE_CLEARANCE, wrapWidth } from "./sizing.ts";
import type { Doc } from "../store.ts";
import { readGrid } from "../workspace.ts";

const doc = (kind: string, chars: number, lines: number) => ({ kind, grid: {chars, lines, vertical: false} }) as Doc;

test("ADR 0165 I1: prose uses the Aleph override, then project characters, then 40 regardless of page lines", () => {
  for (const kind of ["gm", "md", "txt"]) {
    assert.equal(charsOf({kind, grid: readGrid("")} as Doc, null), 40);
    assert.equal(charsOf({kind, grid: readGrid("[page.grid]\nlines = 70\n")} as Doc, null), 40);
    assert.equal(charsOf(doc(kind, 36, 16), null), 36);
    assert.equal(charsOf(doc(kind, 36, 70), 48), 48);
  }
});

test("ADR 0165 I3: Emet is limited by 100 halfwidth cells or the usable pane", () => {
  assert.equal(charsOf(doc("emet", 36, 70), 48), 100);
  assert.equal(inlineLimit(100, 8, 900), 800);
  assert.equal(inlineLimit(100, 8, 620), 620);
  assert.equal(inlineLimit(40, 16, 900), 640);
});

test("ADR 0142 I3: the horizontal wrap width fits the view less the left margin, and the line length", () => {
  const reference = 760;
  // [view size, line length in cells, cell width]
  const cases = [
    [reference, 40, 18], // no left margin
    [reference + 1, 40, 18],
    [1600, 40, 18], // wide: the margin takes half the width over the reference
    [1600, 80, 18],
    [600, 80, 18], // narrow: the view, not the line length
    [LINE_CLEARANCE + 24, 40, 18], // the least line width
  ] as const;
  for (const [size, chars, cell] of cases) {
    const inset = Math.max(0, (size - reference) / 2);
    const width = wrapWidth(chars, cell, size, reference, false);
    assert.ok(width <= chars * cell, `${size}: within the line length`);
    assert.ok(width <= size - inset - LINE_CLEARANCE, `${size}: within the view less the margin`);
    assert.equal(width, Math.min(chars * cell, size - inset - LINE_CLEARANCE), `${size}`);
  }
  assert.equal(wrapWidth(40, 18, 1600, reference, false), 18 * 40);
  assert.equal(wrapWidth(80, 18, 1600, reference, false), 1600 - 420 - 88);
  // narrower than the clearance: the former least width of 24 CSS px
  assert.equal(wrapWidth(40, 18, 50, reference, false), 24);
  // vertical writing and no reference width take no left margin
  assert.equal(wrapWidth(80, 18, 1600, reference, true), 1440);
  assert.equal(wrapWidth(80, 18, 1600, null, false), 1440);
});
