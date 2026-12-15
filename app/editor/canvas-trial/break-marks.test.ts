import assert from "node:assert/strict";
import test from "node:test";
import { breakLabel, breakPlaces } from "./break-marks.ts";

test("ADR 0242 I4: marks are placed on the stops the engine drew, before their character, and change no stop", () => {
  const stops = (y: number, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ x: 10 * i, y, offset: from + i }));
  // a line of four characters wrapped after the second: the stop at 2 ends the first line and begins the second
  const lines = [{ x: 0, y: 0, stops: stops(0, 0, 2) }, { x: 0, y: 20, stops: stops(20, 2, 4) }];
  const before = JSON.stringify(lines);
  const places = breakPlaces([{ offset: 2, kind: "page" }, { offset: 3, kind: "column" }, { offset: 9, kind: "page" }], lines);
  assert.deepEqual(places.map((p) => [p.mark.offset, p.x, p.y]), [[2, 0, 20], [3, 10, 20]]);
  assert.equal(JSON.stringify(lines), before);
  assert.deepEqual(places.map((p) => breakLabel(p.mark)), ["改ページ", "改段"]);
});
