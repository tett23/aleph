import assert from "node:assert/strict";
import test from "node:test";
import { useCanvasTrial } from "./canvas-trial/availability.ts";

test("ADR 0126 A1: the trial is opt-in and limited to single-sheet prose and Emet", () => {
  assert.equal(useCanvasTrial(false, "gm", false), false);
  assert.equal(useCanvasTrial(true, "gm", true), false);
  assert.equal(useCanvasTrial(true, "gm", false), true);
  assert.equal(useCanvasTrial(true, "emet", false), true);
});

test("ADR 0236 I1: every text kind but csv and tsv opens in the Canvas editor; csv and tsv open in the table", async () => {
  const { TEXT_KINDS } = await import("../workspace.ts");
  for (const kind of TEXT_KINDS) assert.equal(useCanvasTrial(true, kind, false), kind !== "csv" && kind !== "tsv", kind);
  const { kindViewsOf } = await import("./table-view.ts");
  assert.deepEqual(Object.keys(kindViewsOf()).sort(), ["csv", "tsv"]);
});

test("ADR 0236 I14: panini runs on gm, md and txt only", async () => {
  const { PANINI_KINDS } = await import("../panini.ts");
  const { TEXT_KINDS } = await import("../workspace.ts");
  assert.deepEqual(TEXT_KINDS.filter((kind) => PANINI_KINDS.includes(kind)).sort(), ["gm", "md", "txt"]);
});

test("ADR 0133 I1: a saved choice takes precedence over the dev launcher only when Wasm is available", async () => {
  const { canvasEnabled } = await import("./canvas-trial/availability.ts");
  assert.equal(canvasEnabled(true, true, "legacy"), false);
  assert.equal(canvasEnabled(true, false, "canvas"), true);
  assert.equal(canvasEnabled(true, true, null), true);
  assert.equal(canvasEnabled(true, false, null), false);
  assert.equal(canvasEnabled(false, true, "canvas"), false);
});

test("ADR 0139 I2: production starts with the standard editor and respects saved choices", async () => {
  const { canvasEnabled, canvasTrialLaunch } = await import("./canvas-trial/availability.ts");
  const launch = canvasTrialLaunch(false, "1");
  assert.equal(canvasEnabled(true, launch, null), false);
  assert.equal(canvasEnabled(true, launch, "legacy"), false);
  assert.equal(canvasEnabled(true, launch, "canvas"), true);
});

test("ADR 0139 I3: development benchmarks require the trial launcher", async () => {
  const { canvasTrialLaunch } = await import("./canvas-trial/availability.ts");
  assert.equal(canvasTrialLaunch(false, "1"), false);
  assert.equal(canvasTrialLaunch(true, undefined), false);
  assert.equal(canvasTrialLaunch(true, "0"), false);
  assert.equal(canvasTrialLaunch(true, "1"), true);
});
