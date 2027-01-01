import assert from "node:assert/strict";
import { test } from "node:test";
import { gitFailure } from "./git-ipc.ts";
import { withGitCredentials } from "./git-workflow.ts";
import { INTERNAL_REPORT, internalError, withCause } from "./messages.ts";

test("ADR 0189 I2: the lower layer's text follows Aleph's text in parentheses", () => {
  assert.equal(withCause("Git の操作に失敗しました。もう一度操作してください", "object not found"), "Git の操作に失敗しました。もう一度操作してください（object not found）");
  assert.equal(withCause("A", new Error("disk full")), "A（disk full）");
  // with no lower text, Aleph's text stands alone, without empty parentheses
  assert.equal(withCause("A", " "), "A");
});

test("ADR 0189 I2: a Git failure that carries only the lower layer's text gets Aleph's text first", () => {
  const fail = gitFailure("IPC timed out");
  assert.equal(fail.kind, "read");
  assert.match(fail.message, /^error\[A02001\]: Git の操作に失敗しました。.+してください（IPC timed out）$/);
  // a typed failure from Rust keeps its own text
  assert.equal(gitFailure({ kind: "invalid", message: "X" }).message, "X");
});

test("ADR 0376 I5: Aleph's code comes first, then every code of the reason, in the order given", () => {
  const outer = "error[A03015]: プレビューを更新できませんでした。直してください";
  const codes = (text: string) => [...text.matchAll(/\[([AG]\d{5})\]/g)].map((m) => m[1]);
  assert.equal(withCause(outer, ""), outer);
  assert.equal(withCause(outer, "No such file or directory"), `${outer}（No such file or directory）`);
  const golem = "a.gm:3:1: error[G02022]: 壊れた式\nb.gm:1:1: error[G01017]: 閉じていない";
  assert.equal(withCause(outer, golem), `${outer}（${golem}）`);
  assert.deepEqual(codes(withCause(outer, golem)), ["A03015", "G02022", "G01017"]);
  assert.deepEqual(codes(withCause(outer, new Error("error[A03017]: 本の並びにない"))), ["A03015", "A03017"]);
  assert.ok(internalError("error[A03042]: 作れません").startsWith("error[A03042]: 作れません。"));
});

test("ADR 0189 I3: a text about Aleph's own inconsistency carries the URL to report it", () => {
  assert.equal(INTERNAL_REPORT, "Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。");
  assert.equal(internalError("Git をロックできません"), `Git をロックできません。${INTERNAL_REPORT}`);
  assert.ok(internalError("x").includes("https://github.com/tett23/aleph/issues"));
});

test("ADR 0189 I1: cancelling the Git login says what to do next", async () => {
  const failure = await withGitCredentials(
    () => Promise.reject({ kind: "authRequired", message: "m", authTarget: "t" }),
    async () => null,
  ).catch((error: unknown) => error as { kind: string; message: string });
  assert.equal(failure.kind, "authentication");
  assert.match(failure.message, /キャンセルしたため.+。.+してください$/);
});
