import assert from "node:assert/strict";
import test from "node:test";
import type { Diagnostic } from "../../diag/parse.ts";
import type { Diag } from "../../ed/diag.ts";
import { textOf } from "../../ed/text.ts";
import { createCheckDiagnostics, editorDiagnostics, lineDiagnostics } from "./check-diagnostics.ts";
import { gutterMarks } from "./gutter-marks.ts";

const TEXT = "彼はは走った。\n二行目\n三行目";
const doc = textOf(TEXT);
const diag = (from: number, severity: Diag["severity"], message: string): Diag => ({ from, to: from + 1, severity, message });
const lint = (line: number, severity: Diagnostic["severity"], message: string): Diagnostic =>
  ({ code: "L1", severity, message, span: { file: "a.gm", line, column: 1 } });
const color = (name: string) => "var(" + name + ")";

/** The store with a count of the times it said its diagnostics changed. */
const store = () => {
  const n = { changed: 0 };
  return { n, checks: createCheckDiagnostics(() => n.changed++) };
};
const sources = (s: ReturnType<typeof store>["checks"]) =>
  Object.fromEntries([...s.all()].map(([source, list]) => [source, list.map((d) => d.message)]));

test("ADR 0227 I2: setDiagnostics of one source keeps the other sources' diagnostics", () => {
  const { checks } = store();
  checks.set([diag(0, "error", "p1"), diag(9, "warning", "p2")], "panini");
  checks.set([diag(1, "info", "o1")], "other");
  assert.deepEqual(sources(checks), { panini: ["p1", "p2"], other: ["o1"] });
  assert.equal(editorDiagnostics(doc, checks.all()).length, 3);
});

test("ADR 0227 I2: an empty list for panini leaves no panini diagnostics and keeps the others", () => {
  const { checks } = store();
  checks.set([diag(0, "error", "p1"), diag(9, "warning", "p2")], "panini");
  checks.set([diag(1, "info", "o1")], "other");
  checks.set([], "panini");
  assert.deepEqual(sources(checks), { panini: [], other: ["o1"] });
  assert.deepEqual(editorDiagnostics(doc, checks.all()).map((d) => d.source), ["other"]);
});

test("ADR 0227 I3: a change of the text drops every source's diagnostics and their marks", () => {
  const { n, checks } = store();
  checks.set([diag(0, "error", "p1")], "panini");
  checks.set([diag(9, "info", "o1")], "other");
  const before = n.changed;
  checks.textChanged();
  assert.equal(n.changed, before + 1);
  assert.equal(editorDiagnostics(doc, checks.all()).length, 0);
  assert.equal(lineDiagnostics(doc, new Map(), checks.all()).size, 0);
});

test("ADR 0227 I3: a diagnostic received after the change is the only one", () => {
  const { checks } = store();
  checks.set([diag(0, "error", "old")], "panini");
  checks.set([diag(9, "info", "o1")], "other");
  checks.textChanged();
  checks.set([diag(1, "warning", "new")], "panini");
  assert.deepEqual(editorDiagnostics(doc, checks.all()).map((d) => [d.source, d.message]), [["panini", "new"]]);
});

test("ADR 0227 I4: lint's warning and panini's error on one line make one mark, error first", () => {
  const { checks } = store();
  checks.set([diag(1, "error", "panini")], "panini");
  const lines = lineDiagnostics(doc, new Map([[1, [lint(1, "warning", "lint")]]]), checks.all());
  const line = lines.get(1)!;
  assert.deepEqual(line.map((d) => [d.severity, d.message]), [["error", "panini"], ["warning", "lint"]]);
  const marks = gutterMarks(1, undefined, line, color).filter((m) => m.key.startsWith("diagnostic:"));
  assert.equal(marks.length, 1);
  assert.equal(marks[0].color, "var(--del)");
});

test("ADR 0227 I4: lint's notice comes before panini's hint", () => {
  const { checks } = store();
  checks.set([diag(0, "hint", "panini")], "panini");
  const line = lineDiagnostics(doc, new Map([[1, [lint(1, "notice", "lint")]]]), checks.all()).get(1)!;
  assert.deepEqual(line.map((d) => d.severity), ["notice", "hint"]);
});

test("ADR 0227 I4: of the same severity, lint comes before panini", () => {
  const { checks } = store();
  checks.set([diag(0, "warning", "panini")], "panini");
  const line = lineDiagnostics(doc, new Map([[1, [lint(1, "warning", "lint")]]]), checks.all()).get(1)!;
  assert.deepEqual(line.map((d) => d.message), ["lint", "panini"]);
});

test("a check's diagnostic is placed at its line and 1-based character column, with its source", () => {
  const { checks } = store();
  checks.set([diag(10, "error", "p")], "panini");
  const line = lineDiagnostics(doc, new Map(), checks.all()).get(2)!;
  assert.deepEqual(line.map((d) => [d.span?.line, d.span?.column, d.source]), [[2, 3, "panini"]]);
  assert.deepEqual(editorDiagnostics(doc, checks.all()), [{ line: 2, col: 3, severity: "error", message: "p", source: "panini" }]);
});

test("ADR 0319 I2, I3: editorDiagnostics preserves diagnostic source and code while lineDiagnostics keeps the bucket key", () => {
  const { checks } = store();
  checks.set([
    { from: 0, to: 1, severity: "error", message: "golem err", source: "golem", code: "G05004" },
    { from: 2, to: 3, severity: "warning", message: "emet warn", source: "emet", code: "emet/E02102" },
    { from: 4, to: 5, severity: "info", message: "no source with code", code: "G01001" },
    { from: 6, to: 7, severity: "info", message: "bare lsp" },
  ], "default");
  checks.set([{ from: 8, to: 9, severity: "info", message: "panini msg (P02005)", rule: "P02005" }], "panini");
  checks.set([{ from: 10, to: 11, severity: "warning", message: "punct", source: "punctuation" }], "proofread");

  // lineDiagnostics must keep the bucket key ("default") so Canvas LSP code actions keep working.
  const lines = lineDiagnostics(doc, new Map(), checks.all());
  assert.deepEqual(lines.get(1)!.map((d) => [d.source, d.code, d.message]), [
    ["default", "", "golem err"],
    ["default", "", "emet warn"],
    ["default", "", "no source with code"],
    ["default", "", "bare lsp"],
  ]);

  assert.deepEqual(editorDiagnostics(doc, checks.all()), [
    { line: 1, col: 1, severity: "error", message: "golem err", source: "golem", code: "G05004" },
    { line: 1, col: 3, severity: "warning", message: "emet warn", source: "emet", code: "emet/E02102" },
    { line: 1, col: 5, severity: "info", message: "no source with code", code: "G01001" },
    { line: 1, col: 7, severity: "info", message: "bare lsp" },
    { line: 2, col: 1, severity: "info", message: "panini msg (P02005)", source: "panini" },
    { line: 2, col: 3, severity: "warning", message: "punct", source: "punctuation" },
  ]);

  // Bucket replacement still isolates "default" from the other buckets.
  checks.set([], "default");
  assert.deepEqual(editorDiagnostics(doc, checks.all()).map((d) => d.source), ["panini", "punctuation"]);
});
