import { test } from "node:test";
import assert from "node:assert/strict";
import { assess, assessFocusTransition, candidateFixAssessment } from "./observe-wcag-manual.mjs";

const base = { screen: "test", scenario: "opened", observations: {}, exercised: [] };

test("ADR 0359 I2: absent operation stays unverified", () => {
  const rows = assess({ ...base, observations: { fields: 0, passwordFields: 0 } });
  assert.equal(rows.length, 7);
  assert.equal(rows.find((row) => row.criterion === "3.3.7").candidate, "要確認");
  assert.equal(rows.find((row) => row.criterion === "3.3.8").candidate, "要確認");
  assert.ok(rows.every((row) => row.unverified.length > 0 && row.screen === "test" && row.scenario === "opened"));
  assert.ok(rows.every((row) => row.candidate !== "合格"));
});

test("ADR 0359 I1: observed cross-screen help order and drag alternative have evidence", () => {
  const rows = assess({ ...base, exercised: ["help-order", "author-drag"], observations: {
    help: [{ screen: "first", order: ["contact", "faq"] }, { screen: "second", order: ["faq", "contact"] }],
    drag: [{ operation: "move", dragResult: "moved", pointerAlternativeResult: "moved" }],
  } });
  assert.equal(rows.find((row) => row.criterion === "3.2.6").candidate, "違反候補");
  assert.deepEqual(rows.find((row) => row.criterion === "2.5.7").observed.drag[0],
    { operation: "move", dragResult: "moved", pointerAlternativeResult: "moved" });
});

test("ADR 0359 I1: image and visible text retain semantic uncertainty", () => {
  const rows = assess({ ...base, exercised: ["pdf-content"], observations: { content: { images: [{ alt: "" }], visibleText: "sample" } } });
  assert.equal(rows.find((row) => row.criterion === "1.1.1").candidate, "違反候補");
  assert.match(rows.find((row) => row.criterion === "1.1.1").unverified.join(" "), /意味/);
});

test("ADR 0359 I2: missing screen or scenario is rejected", () => {
  assert.throws(() => assess({ ...base, screen: "" }), /screen/);
  assert.throws(() => assess({ ...base, scenario: "" }), /scenario/);
});

test("ADR 0359 I2: a single help screen does not establish absence across screens", () => {
  const rows = assess({ ...base, exercised: ["help-order"], observations: { help: [{ screen: "first", order: [] }] } });
  assert.equal(rows.find((row) => row.criterion === "3.2.6").candidate, "要確認");
});

const switchStep = (overrides = {}) => ({
  kind: "key", key: "Space", expectedOperationId: "book-mode:single", actualOperationId: "book-mode:single",
  before: { dom: "book-mode:single", accessibility: "未確認" }, after: { dom: "BODY", accessibility: "未確認" },
  beforeDisplay: "facing", afterDisplay: "single", expectedDisplay: "single", waited: ["native key", "two animation frames"],
  ...overrides,
});

test("ADR 0360 I1, A1: BODY and another button before a key are review only", () => {
  for (const actual of ["BODY", "book-mode:facing"]) {
    const result = assessFocusTransition(switchStep({ actualOperationId: actual, before: { dom: actual, accessibility: "未確認" }, after: { dom: "BODY", accessibility: "未確認" } }));
    assert.equal(result.status, "要確認");
    assert.equal(result.lost, false);
    assert.ok(result.reason);
  }
  assert.equal(assessFocusTransition(switchStep()).lost, true);
});

test("ADR 0360 I2: unchanged display is review only", () => {
  const result = assessFocusTransition(switchStep({ afterDisplay: "facing" }));
  assert.equal(result.status, "要確認");
  assert.equal(result.lost, false);
});

test("ADR 0360 I1, A4: incomplete replacement is review only", () => {
  const result = assessFocusTransition(switchStep({ kind: "replacement", key: null, before: { dom: "未確認", accessibility: "未確認" }, actualOperationId: "未確認", replacementCompleted: true }));
  assert.equal(result.status, "要確認");
  assert.equal(result.lost, false);
});

test("ADR 0360 I4: unknown Tab destination cannot become a candidate from BODY alone", () => {
  const result = assessFocusTransition(switchStep({ key: "Tab", expectedDisplay: null, afterDisplay: "facing", predictedDestination: "未確認" }));
  assert.equal(result.status, "要確認");
  assert.equal(result.lost, false);
});

test("ADR 0360 I4: a different non-BODY Tab destination and missing after-focus need review", () => {
  const step = switchStep({ key: "Tab", expectedDisplay: null, afterDisplay: "facing", predictedDestination: "book-mode:facing" });
  assert.equal(assessFocusTransition({ ...step, after: { dom: "pdf-action:text", accessibility: "未確認" } }).status, "要確認");
  assert.equal(assessFocusTransition({ ...step, after: { accessibility: "未確認" } }).status, "要確認");
});

test("ADR 0360 I1, I2: only established loss makes the 2.4.3 candidate", () => {
  const raw = { ...base, exercised: ["keyboard-focus"], observations: { focus: [
    switchStep({ actualOperationId: "BODY", before: { dom: "BODY", accessibility: "未確認" } }),
    switchStep({ afterDisplay: "facing" }),
  ] } };
  assert.equal(assess(raw).find((row) => row.criterion === "2.4.3").candidate, "要確認");
  raw.observations.focus.push(switchStep());
  assert.equal(assess(raw).find((row) => row.criterion === "2.4.3").candidate, "違反候補");
});

test("ADR 0360 I3: unidentified installed binary does not assess a source fix", () => {
  assert.equal(candidateFixAssessment({ appKind: "installed-product", sourceCommit: "未確認", executableSha256: "abc", packageSourceConfirmed: false }), "未確認");
  assert.equal(candidateFixAssessment({ appKind: "installed-product", sourceCommit: "abc", executableSha256: "def", packageSourceConfirmed: true }), "比較可能");
});
