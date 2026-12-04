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

test("ADR 0133 I1: a saved choice takes precedence over the dev launcher only when Wasm is available", async () => {
  const { canvasEnabled } = await import("./canvas-trial/availability.ts");
  assert.equal(canvasEnabled(true, true, "legacy"), false);
  assert.equal(canvasEnabled(true, false, "canvas"), true);
  assert.equal(canvasEnabled(true, true, null), true);
  assert.equal(canvasEnabled(true, false, null), false);
  assert.equal(canvasEnabled(false, true, "canvas"), false);
});
