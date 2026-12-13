import assert from "node:assert/strict";
import { test } from "node:test";
import { changePage, imageExtent, initialView, matches, regionPosition, type Comparison } from "./visual-regression.ts";

const artifact: Comparison = {
  reportedPageCount: 2, id: 1,
  source: "report",
  beforeName: "基準",
  afterName: "比較先",
  beforeHash: null,
  afterHash: null,
  condition: { shemVersion: null, pageBox: null, dpi: null, comparisonDpi: null, color: null },
  note: null,
  pages: [
    { input: "book", page: 2, verdict: "changed", ciVerdict: "changed", beforeHash: null, afterHash: "a".repeat(64),
      before: { path: "before/2.png", width: 120, height: 100 }, after: { path: "after/2.png", width: 130, height: 92 },
      diff: { path: "diff/2.png", width: 130, height: 100 }, region: [12, 24, 12, 24] },
    { input: "other", page: 1, verdict: "added", ciVerdict: "added", beforeHash: null, afterHash: null,
      before: null, after: null, diff: null, region: null },
  ],
};

test("ADR 0253 I1: adr0253_i1_views changes zoom, presentation and orientation without changing the report", () => {
  const original = structuredClone(artifact);
  const state = { ...initialView(artifact), zoom: 2, mode: "overlay" as const, swapped: true };
  assert.deepEqual(imageExtent(artifact.pages[0], state.zoom), { width: 260, height: 200 });
  assert.deepEqual(regionPosition(artifact.pages[0], state.zoom), [24, 48]);
  assert.deepEqual(artifact, original);
});

test("ADR 0253 A1: adr0253_a1_navigate reaches the changed point without scaling one page to the other", () => {
  assert.equal(initialView(artifact).index, 0);
  const changed = artifact.pages[0];
  assert.deepEqual(imageExtent(changed, 3), { width: 390, height: 300 });
  assert.deepEqual(regionPosition(changed, 3), [36, 72]);
  assert.equal(changePage(artifact, 0, 1, "all"), 1);
  assert.equal(changePage(artifact, 0, 1, "changed"), 0);
});

test("ADR 0261 I2: a changed CI page stays selectable when its matching images are missing", () => {
  const onlyAfter = { ...artifact.pages[0], page: 3, before: null, diff: null, verdict: "uncompared" as const };
  const report = { ...artifact, pages: [artifact.pages[1], onlyAfter] };
  assert.equal(initialView(report).index, 1);
  assert.equal(changePage(report, 0, 1, "changed"), 1);
  assert.equal(changePage(report, 0, 1, "uncompared"), 1);
  const oneSidedAddition = { ...artifact.pages[1], after: artifact.pages[0].after };
  assert.equal(matches(oneSidedAddition, "added"), true);
  assert.equal(matches(oneSidedAddition, "uncompared"), true);
});
