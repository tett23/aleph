import assert from "node:assert/strict";
import test from "node:test";
import { parseDiagnostics } from "./diag/parse.ts";
import { problemLocation } from "./problem-navigation.ts";
import { gotoLocation } from "./editor/location.ts";
import { fromGolem } from "./problems.ts";

test("ADR 0239 I1, I3: Golem locations preserve their file and available coordinates", () => {
  const base = { code: "G01234", message: "test", severity: "warning" };
  const items = parseDiagnostics(JSON.stringify([
    { ...base, span: { file: "two.gm", line: 5, column: 3 } },
    { ...base, span: { file: "two.gm", line: 5 } },
    { ...base, span: { file: "two.gm" } },
    { ...base, span: { file: "two.gm", line: 0, column: 0 } },
    { ...base, span: { file: "two.gm", line: "not a line" } },
    { ...base },
  ])).items;
  const locations = fromGolem("/w/book", "lint", items).map(problemLocation);
  assert.deepEqual(locations, [
    { file: "/w/book/two.gm", at: { line: 5, col: 2, columnUnits: "codePoint" } },
    { file: "/w/book/two.gm", at: { line: 5, col: 0 } },
    { file: "/w/book/two.gm", at: undefined },
    { file: "/w/book/two.gm", at: undefined },
    null,
    null,
  ]);
});

test("ADR 0239 I1: Golem scalar columns and panini UTF-16 columns reach the same character", () => {
  const calls: [number, number | undefined][] = [];
  const editor = { text: () => "before\n😀界a\nafter", goto: (line: number, col?: number) => { calls.push([line, col]); } };
  gotoLocation(editor, { line: 2, col: 1, columnUnits: "codePoint" });
  gotoLocation(editor, { line: 2, col: 2 });
  gotoLocation(editor, { line: 2, col: 0 });
  assert.deepEqual(calls, [[2, 2], [2, 2], [2, 0]]);
});
