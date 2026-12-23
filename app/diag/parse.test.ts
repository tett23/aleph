import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseDiagnostics, preflightStatus, sortDiagnostics, statusOf, type Diagnostic } from "./parse.ts";

const fixture = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");

test("golem's recorded output: check, lint, preflight", () => {
  const c = parseDiagnostics(fixture("check-unknown-command.json"));
  assert.equal(c.raw, null);
  assert.equal(c.items.length, 1);
  assert.equal(c.items[0].code, "G02022");
  assert.equal(c.items[0].span?.line, 74);
  assert.deepEqual(parseDiagnostics(fixture("lint-clean.json")), { items: [], raw: null });
  const p = parseDiagnostics(fixture("preflight-no-intent.json"));
  assert.equal(p.items[0].severity, "error");
  assert.deepEqual(p.items[0].facts, { requirement: "出力インテント" });
});

test("output that is not a JSON array is kept as text", () => {
  assert.deepEqual(parseDiagnostics("golem: not found\n"), { items: [], raw: "golem: not found" });
  assert.deepEqual(parseDiagnostics('{"a":1}'), { items: [], raw: '{"a":1}' });
  assert.deepEqual(parseDiagnostics('[{"code":'), { items: [], raw: '[{"code":' });
  assert.deepEqual(parseDiagnostics(""), { items: [], raw: "" });
});

const d = (severity: Diagnostic["severity"], file?: string, line = 1): Diagnostic => ({ code: "G0", severity, message: "", span: file ? { file, line, column: 1 } : undefined });

test("sorted by severity, file, line", () => {
  const xs = [d("info", "b.gm", 1), d("warning", "b.gm", 9), d("error", "b.gm", 3), d("warning", "a.gm", 5), d("error", "b.gm", 2), d("notice")];
  assert.deepEqual(
    sortDiagnostics(xs).map((x) => [x.severity, x.span?.file ?? "", x.span?.line ?? 0]),
    [["error", "b.gm", 2], ["error", "b.gm", 3], ["warning", "a.gm", 5], ["warning", "b.gm", 9], ["notice", "", 0], ["info", "b.gm", 1]],
  );
});

test("the status bar's colour and count: info is not counted", () => {
  assert.deepEqual(statusOf({ items: [d("error"), d("warning"), d("info")], raw: null }), { cls: "ng", count: 2 });
  assert.deepEqual(statusOf({ items: [d("warning"), d("notice")], raw: null }), { cls: "warn", count: 2 });
  assert.deepEqual(statusOf({ items: [d("notice")], raw: null }), { cls: "notice", count: 1 });
  assert.deepEqual(statusOf({ items: [d("info")], raw: null }), { cls: "ok", count: 0 });
  assert.deepEqual(statusOf({ items: [], raw: null }), { cls: "ok", count: 0 });
  assert.deepEqual(statusOf({ items: [], raw: "golem: not found" }), { cls: "ng", count: 0 });
  assert.deepEqual(statusOf(null), { cls: "", count: 0 });
});

const one = (x: unknown) => parseDiagnostics(JSON.stringify([x])).items;
const base = { code: "G0", severity: "error", message: "m", span: { file: "a.gm", line: 3, column: 4 } };

test("ADR 0208 I1: an empty array gives no diagnostics", () => {
  assert.deepEqual(parseDiagnostics("[]"), { items: [], raw: null });
});

test("ADR 0208 I1: a severity that is not one of the four becomes info", () => {
  assert.equal(one({ ...base, severity: 'x" onmouseover="y' })[0].severity, "info");
  assert.equal(one({ ...base, severity: 3 })[0].severity, "info");
  for (const s of ["error", "warning", "notice", "info"]) assert.equal(one({ ...base, severity: s })[0].severity, s);
});

test("ADR 0208 I1: a span without non-negative integer line and column, or a string file, is removed", () => {
  assert.equal(one({ ...base, span: { file: "a.gm", line: "<b>1</b>", column: 1 } })[0].span, undefined);
  assert.equal(one({ ...base, span: { file: "a.gm", line: -1, column: 1 } })[0].span, undefined);
  assert.equal(one({ ...base, span: { file: "a.gm", line: 1.5, column: 1 } })[0].span, undefined);
  assert.equal(one({ ...base, span: { file: 1, line: 1, column: 1 } })[0].span, undefined);
  assert.equal(one({ ...base, span: "a.gm" })[0].span, undefined);
  assert.deepEqual(one({ ...base, span: { file: "a.gm", line: 0, column: 0, start: 2, end: 5 } })[0].span, { file: "a.gm", line: 0, column: 0, start: 2, end: 5 });
  assert.deepEqual(one({ ...base, related: [{ message: "r", span: { file: "b.gm", line: "x", column: 1 } }] })[0].related, [{ message: "r" }]);
});

test("ADR 0208 I1: facts keep only string values, related messages only strings, code and message become strings", () => {
  const [d] = one({ ...base, code: 7, message: null, facts: { a: 3, b: "ok", c: null }, related: [{ message: null, span: { file: "b.gm", line: 2, column: 1 } }, "x"] });
  assert.equal(d.code, "7");
  assert.equal(d.message, "null");
  assert.deepEqual(d.facts, { b: "ok" });
  assert.deepEqual(d.related, [{ span: { file: "b.gm", line: 2, column: 1 } }]);
});

test("ADR 0208 I1: elements that are not objects are dropped", () => {
  assert.deepEqual(parseDiagnostics(JSON.stringify([1, "x", null, [base], base])).items.map((x) => x.code), ["G0"]);
});

test("ADR 0293 I1: parseDiagnostics preserves emet/E0xxxx codes in JSON diagnostics", () => {
  const [diag] = one({
    code: "emet/E01001",
    severity: "error",
    message: "型が合いません",
    span: { file: "lib/helper.emet", line: 4, column: 2 },
  });
  assert.deepEqual(diag, {
    code: "emet/E01001",
    severity: "error",
    message: "型が合いません",
    span: { file: "lib/helper.emet", line: 4, column: 2 },
  });
});

test("ADR 0350 I5: the four states of preflight have their own text, and the colour of the table", () => {
  const clean = { items: [], raw: null };
  const failed = { items: [], raw: "golem: broken" };
  const at = (result: typeof clean | typeof failed | null, stale = false, running = false) => {
    const s = preflightStatus(result, stale, running);
    return [s.text, s.cls];
  };
  assert.deepEqual(at(null), ["○ preflight 未実行", ""]);
  assert.deepEqual(at(clean), ["● preflight", "ok"]);
  assert.deepEqual(at(clean, true), ["● preflight（古い）", ""]);
  assert.deepEqual(at(failed), ["● preflight 実行できません", "ng"]);
  assert.deepEqual(at(failed, true), ["● preflight 実行できません", "ng"]);
  for (const r of [null, clean, failed]) assert.deepEqual(at(r, false, true), ["● preflight…", "running"]);
  const texts = [at(null), at(clean), at(clean, true), at(failed)].map(([text]) => text);
  assert.equal(new Set(texts).size, 4);
});

test("ADR 0350 I5: the count is kept in a stale result, and its colour is not", () => {
  const items = parseDiagnostics(JSON.stringify([base, { ...base, severity: "warning" }, { ...base, severity: "info" }])).items;
  assert.deepEqual(preflightStatus({ items, raw: null }, false, false), { text: "● preflight 2", cls: "ng" });
  assert.deepEqual(preflightStatus({ items, raw: null }, true, false), { text: "● preflight 2（古い）", cls: "" });
});
