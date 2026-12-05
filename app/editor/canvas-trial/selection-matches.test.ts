import assert from "node:assert/strict";
import { test } from "node:test";
import { createSelectionMatchCache, visibleMatchRects } from "./selection-matches.ts";

test("ADR 0144 I1: Canvas shares exact-match rules, the cap and the empty selection behavior", () => {
  const matches = createSelectionMatchCache();
  const text = "A.b axb a.b a.b";
  assert.deepEqual(matches(text, 12, 15), [{ from: 8, to: 11 }]);
  assert.deepEqual(matches(text, 12, 12), []);
  const capped = matches("x".repeat(10_002), 0, 1);
  assert.equal(capped.length, 10_000);
  assert.deepEqual(capped.at(-1), { from: 10_000, to: 10_001 });
});

test("ADR 0144 I2: scrolling reuses matches and shows only the visible row of a wrapped match", () => {
  const text = "ab ab\n ab";
  const matches = createSelectionMatchCache();
  const ranges = matches(text, 0, 2);
  const lines = [
    { stops: Array.from({ length: 5 }, (_, offset) => ({ x: 64 + offset * 10, y: 20, offset })) },
    { stops: [{ x: 64, y: 40, offset: 4 }, { x: 74, y: 40, offset: 5 }] },
    { stops: [{ x: 64, y: 60, offset: 6 }, { x: 94, y: 60, offset: 9 }] },
  ];
  const port = { x: 0, y: 10, width: 120, height: 20 };
  assert.deepEqual(visibleMatchRects(ranges, lines, port, false, 16), [{ x: 94, y: 12, width: 10, height: 16 }]);
  assert.deepEqual(visibleMatchRects(ranges, lines, { ...port, y: 30 }, false, 16), [{ x: 64, y: 32, width: 10, height: 16 }]);
  assert.equal(matches(text, 2, 0), ranges);
  assert.notEqual(matches(text + "ab", 0, 2), ranges);
});

test("ADR 0144 I2: a vertical match inside a grapheme uses the outer stops", () => {
  const matches = [{ from: 2, to: 3 }];
  const lines = [
    { stops: [{ x: 90, y: 64, offset: 0 }, { x: 90, y: 84, offset: 1 }, { x: 90, y: 104, offset: 4 }] },
  ];
  const port = { x: 80, y: 60, width: 20, height: 80 };
  assert.deepEqual(visibleMatchRects(matches, lines, port, true, 18), [{ x: 81, y: 84, width: 18, height: 20 }]);
  assert.deepEqual(visibleMatchRects(matches, lines, { ...port, y: 110 }, true, 18), []);
});
