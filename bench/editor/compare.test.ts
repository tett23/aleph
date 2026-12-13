import assert from "node:assert/strict";
import test from "node:test";
import { compare, type Conditions, type Side } from "./compare.ts";

const conditions: Conditions = {
  commit: "same", runner: "macos-15", platform: "darwin-arm64", webkit: "1",
  language: "markdown", size: "large", vertical: false, inputHash: "sha256", characters: 344000, bytes: 1048576,
  viewport: { width: 800, height: 600, scale: 2 },
  font: { family: "Hiragino Mincho ProN", size: 18, lineHeight: 1.8, samples: [18, 9] },
};
const canvas: Side = { conditions, metrics: {
  openMs: 50, inputMedianMs: 18, inputP95Ms: 20, pageMs: 34, memoryBytes: 1024,
}, reasons: [] };
const prototype: Side = { ...canvas, metrics: { ...canvas.metrics, openMs: 45, inputP95Ms: 19 } };

test("ADR 0260 I1: only measurements from the same conditions inform timing checks", () => {
  const result = compare(conditions, canvas, prototype);
  assert.equal(result.status, "measured");
  assert.deepEqual(result.timingChecks, { inputP95: true, open: true });
});

test("ADR 0260 I2: one measured side cannot be used for a decision", () => {
  const result = compare(conditions, undefined, prototype);
  assert.equal(result.status, "unjudged");
  assert.deepEqual(result.reasons, ["canvas: no measurement"]);
  assert.equal(result.timingChecks, undefined);
});

test("ADR 0260 I1, I2: distinct fonts or source commits prevent a decision", () => {
  const result = compare(conditions, canvas, {
    ...prototype, conditions: { ...conditions, commit: "old-main", font: { ...conditions.font, family: "other" } },
  });
  assert.equal(result.status, "unjudged");
  assert.deepEqual(result.reasons, ["prototype: commit mismatch", "prototype: font mismatch"]);
});

test("ADR 0260 I2: a broken page key is reported even when the other measurements are present", () => {
  const result = compare(conditions, { ...canvas, metrics: { ...canvas.metrics, pageMs: undefined }, reasons: ["PageDown did not move viewport"] }, prototype);
  assert.equal(result.status, "unjudged");
  assert.deepEqual(result.reasons, ["canvas: PageDown did not move viewport", "canvas: no valid pageMs"]);
});
