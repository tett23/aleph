// ADR 0189: the error texts of the kind ライブラリ, apart from the comparison with the list that
// app/error-messages.test.ts makes for every reviewed kind.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { screenTexts } from "./error-messages-check.ts";
import { libraryImportFeedback } from "./library-view-model.ts";
import { copyTreeAsset } from "./ui/tree-library-copy.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (p: string) => readFileSync(root + p, "utf8");
const HEADING = "取り込めなかったファイルがあります。";
const CODE = "error[A07151]: ";

test("ADR 0189 I1: the library import toast says what to do next before the files it lists", () => {
  const lines = ["a.ttf：読めません", "b.zip：壊れています"];
  const message = libraryImportFeedback({ imported: 0, errors: lines }).toast?.message ?? "";
  const [first, ...rest] = message.split("\n");
  assert.ok(first.startsWith(CODE + HEADING), first);
  assert.match(first.slice((CODE + HEADING).length), /ください$/);
  assert.deepEqual(rest, lines);
});

test("ADR 0189 I1: the library import toast heading is among the texts the check compares", () => {
  const texts = screenTexts("app/library-view-model.ts", read("app/library-view-model.ts")).map(({ text }) => text);
  assert.equal(texts.filter((t) => t.startsWith(HEADING)).length, 1, texts.join("\n"));
});

test("ADR 0189 I1: the error texts of a copy from the file tree are among the texts the check compares", () => {
  const texts = screenTexts("app/ui/tree-library-copy.ts", read("app/ui/tree-library-copy.ts"));
  assert.equal(texts.length, 3, texts.join("\n"));
});

test("ADR 0189 I1: a copy from the file tree without a shared library says how to choose one", async () => {
  const notices: { message: string; level: string }[] = [];
  await copyTreeAsset("/w/book/a.emet", "", async () => undefined, (n) => notices.push(n));
  assert.equal(notices[0].level, "error");
  assert.match(notices[0].message, /「フォルダを選ぶ…」/);
});

test("ADR 0189 I2: a copy from the file tree that fails puts the lower text after Aleph's", async () => {
  const notices: { message: string; level: string }[] = [];
  const fail = async () => { throw new Error("boom"); };
  await copyTreeAsset("/w/book/a.emet", "/shared", fail, (n) => notices.push(n));
  assert.equal(notices[0].level, "error");
  assert.match(notices[0].message, /^error\[A07165\]: a\.emet を共有ライブラリにコピーできませんでした。.+ください（boom）$/);
});
