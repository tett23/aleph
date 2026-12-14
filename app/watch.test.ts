// Files changed outside (docs/adr/0063): what to do with a change, a save, and the caret.
import { test } from "node:test";
import assert from "node:assert/strict";
import { caretAfter, classifyChange, mergeVersion, saveCheck } from "./watch.ts";
import { api, type Merge } from "./api.ts";

test("a change from outside: nothing when the disk has what was saved; reload without edits; merge with edits; gone without the file", () => {
  assert.equal(classifyChange({ saved: "a", text: "a", disk: "a" }), "none");
  assert.equal(classifyChange({ saved: "a", text: "ab", disk: "a" }), "none");
  assert.equal(classifyChange({ saved: "a", text: "a", disk: "b" }), "reload");
  assert.equal(classifyChange({ saved: "a", text: "ab", disk: "b" }), "merge");
  assert.equal(classifyChange({ saved: "a", text: "a", disk: null }), "gone");
  assert.equal(classifyChange({ saved: "a", text: "ab", disk: null }), "gone");
});

test("before a save: write when the disk has what was saved; otherwise not", () => {
  assert.equal(saveCheck({ saved: "a", disk: "a" }), "write");
  assert.equal(saveCheck({ saved: "a", disk: "b" }), "changed");
  assert.equal(saveCheck({ saved: "a", disk: null }), "gone");
});

test("the caret after a reload: the same line and column; the last line when lines went; the line's end when it is shorter", () => {
  const before = "一行目\n二行目です\n三行目";
  // line 2, column 3
  const pos = before.indexOf("です");
  assert.equal(caretAfter(before, pos, "一行目\n二行目を直しました\n三行目"), "一行目\n二行".length + 1);
  assert.equal(caretAfter(before, before.length, "一行目"), "一行目".length);
  assert.equal(caretAfter(before, pos, "一行目\nに\n三行目"), "一行目\nに".length);
  assert.equal(caretAfter("", 0, "abc"), 0);
});

test("ADR 0116 I4: merges answered in reverse order are used only for the sheet's current version", async () => {
  const pending = new Map<string, (m: Merge) => void>();
  const sent: string[] = [];
  api.mergeThreeWay = (base, ours, theirs) => {
    sent.push(`${base}|${ours}|${theirs}`);
    return new Promise((done) => pending.set(ours, done));
  };
  let sheet = { saved: "a", text: "a1" };
  const first = mergeVersion({ saved: "a", text: "a1" }, "b", () => sheet);
  sheet = { saved: "a", text: "a12" };
  const second = mergeVersion({ saved: "a", text: "a12" }, "b", () => sheet);
  const answer = (text: string): Merge => ({ chunks: [{ t: "ok", lines: [text] }], conflicts: 0, text });
  pending.get("a12")!(answer("for a12"));
  pending.get("a1")!(answer("for a1"));
  assert.deepEqual(sent, ["a|a1|b", "a|a12|b"]);
  assert.deepEqual(await second, answer("for a12"));
  assert.equal(await first, null);
});

test("ADR 0116 I4: a merge is dropped when the text last saved changed or the sheet closed while Rust merged", async () => {
  const answer: Merge = { chunks: [{ t: "ok", lines: ["x"] }], conflicts: 0, text: "x" };
  api.mergeThreeWay = async () => answer;
  let sheet: { saved: string; text: string } | null = { saved: "a", text: "a1" };
  const saved = mergeVersion({ saved: "a", text: "a1" }, "b", () => sheet);
  sheet = { saved: "a1", text: "a1" };
  assert.equal(await saved, null);
  sheet = { saved: "a", text: "a1" };
  const closed = mergeVersion({ saved: "a", text: "a1" }, "b", () => sheet);
  sheet = null;
  assert.equal(await closed, null);
  sheet = { saved: "a", text: "a1" };
  assert.deepEqual(await mergeVersion({ saved: "a", text: "a1" }, "b", () => sheet), answer);
});
