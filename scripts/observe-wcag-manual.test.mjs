import { test } from "node:test";
import assert from "node:assert/strict";
import { assess } from "./observe-wcag-manual.mjs";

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
