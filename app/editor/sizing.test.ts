import assert from "node:assert/strict";
import test from "node:test";
import { charsOf, inlineLimit } from "./sizing.ts";
import type { Doc } from "../store.ts";
import { readGrid } from "../workspace.ts";

const doc = (kind: string, chars: number, lines: number) => ({ kind, grid: {chars, lines, vertical: false} }) as Doc;

test("Aleph ADR 0165 I1: prose uses the Aleph override, then project characters, then 40 regardless of page lines", () => {
  for (const kind of ["gm", "md", "txt"]) {
    assert.equal(charsOf({kind, grid: readGrid("")} as Doc, null), 40);
    assert.equal(charsOf({kind, grid: readGrid("[page.grid]\nlines = 70\n")} as Doc, null), 40);
    assert.equal(charsOf(doc(kind, 36, 16), null), 36);
    assert.equal(charsOf(doc(kind, 36, 70), 48), 48);
  }
});

test("Aleph ADR 0165 I3: Emet is limited by 100 halfwidth cells or the usable pane", () => {
  assert.equal(charsOf(doc("emet", 36, 70), 48), 100);
  assert.equal(inlineLimit(100, 8, 900), 800);
  assert.equal(inlineLimit(100, 8, 620), 620);
  assert.equal(inlineLimit(40, 16, 900), 640);
});
