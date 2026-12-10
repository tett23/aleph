import assert from "node:assert/strict";
import test from "node:test";
import { overlap } from "./scroll-port.ts";

test("ADR 0236 I9: a chapter shows only the part of it inside the frame's visible box", () => {
  assert.deepEqual(overlap(100, 500, 0, 300), { at: 0, size: 200 });
  assert.deepEqual(overlap(-200, 500, 0, 300), { at: 200, size: 300 });
  assert.deepEqual(overlap(-400, 500, 0, 300), { at: 400, size: 100 });
  assert.deepEqual(overlap(400, 500, 0, 300), { at: 0, size: 0 });
  assert.deepEqual(overlap(-600, 500, 0, 300), { at: 500, size: 0 });
});
