// What a failed preview says: the reason as it was given, with Golem's codes (docs/adr/0189).
import { test } from "node:test";
import assert from "node:assert/strict";
import { reasonOf, withCause } from "../messages.ts";
import { readPagesBuild } from "./frame-marks.ts";

test("a reason passed on through errors keeps its text alone", () => {
  const once = reasonOf(new Error("シートを組めません"));
  assert.equal(once, "シートを組めません");
  assert.equal(reasonOf(new Error(once)), once);
  assert.equal(reasonOf("  読めません\n"), "読めません");
  assert.equal(reasonOf(new Error("")), "Error");
  assert.equal(reasonOf(null), "null");
});

test("an error of the language server is told by its message, not as [object Object]", () => {
  const answer = { code: -32803, message: "a.gm:3:1: [G02022] 壊れた式", data: ["a.gm:3:1: [G02022] 壊れた式"] };
  assert.equal(reasonOf(answer), "a.gm:3:1: [G02022] 壊れた式");
  assert.equal(withCause("組めませんでした", answer), "組めませんでした（a.gm:3:1: [G02022] 壊れた式）");
});

test("the errors of a failed page build keep their codes", () => {
  const diagnostics = [
    { code: "G02022", severity: "error", message: "壊れた式", span: { file: "a.gm", line: 3, column: 1 } },
    { code: "G07001", severity: "error", message: "フォントがありません" },
    { severity: "error", message: "コードのないエラー" },
    { code: "G07139", severity: "warning", message: "あふれ" },
  ];
  assert.equal(readPagesBuild(1, JSON.stringify(diagnostics), "", "").error,
    "a.gm:3:1: error[G02022]: 壊れた式\nerror[G07001]: フォントがありません\nコードのないエラー");
});
