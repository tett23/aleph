import assert from "node:assert/strict";
import test from "node:test";
import { hintGaps, hintPlaces } from "./inlay-draw.ts";

const measure = (text: string) => text.length * 6;
const hint = (offset: number, label: string, paddingLeft = false, paddingRight = false) => ({ offset, label, paddingLeft, paddingRight });

// ADR 0277
test("the gaps are the hints' widths with their paddings, added up at one offset", () => {
  assert.deepEqual(hintGaps([hint(9, ": Int", true), hint(3, "x"), hint(3, "yz", false, true)], measure), [[3, 6 + 12 + 6], [9, 30 + 6]]);
  assert.deepEqual(hintGaps([hint(1, "")], measure), []);
});

// ADR 0277
test("a hint is drawn from the stop of its offset, on the last line that has it", () => {
  const line = (y: number, offsets: number[]) => ({ stops: offsets.map((offset, i) => ({ x: i * 10, y, offset })) });
  const lines = [line(0, [0, 1, 2, 3]), line(20, [3, 4, 5])];
  assert.deepEqual(hintPlaces([hint(3, "a"), hint(3, "bc"), hint(5, "d"), hint(8, "e")], lines, measure).map(({ hint, x, y }) => [hint.label, x, y]),
    [["a", 0, 20], ["bc", 6, 20], ["d", 20, 20]]);
});
