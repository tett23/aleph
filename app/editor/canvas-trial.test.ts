import assert from "node:assert/strict";
import test from "node:test";
import { useCanvasTrial } from "./canvas-trial/availability.ts";

test("ADR 0126 A1: the trial is opt-in and limited to single-sheet prose and Emet", () => {
  assert.equal(useCanvasTrial(false, "gm", false), false);
  assert.equal(useCanvasTrial(true, "gm", true), false);
  assert.equal(useCanvasTrial(true, "gm", false), true);
  assert.equal(useCanvasTrial(true, "emet", false), true);
  assert.equal(useCanvasTrial(true, "json", false), false);
});
