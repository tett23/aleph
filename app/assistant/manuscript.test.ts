import assert from "node:assert/strict";
import { test } from "node:test";
import { askInParts, runManuscript, type ManuscriptRange } from "./manuscript.ts";

test("ADR 0117 I3: a sheet's target that does not fit one request is asked in parts, every part in order", async () => {
  const text = "甲".repeat(10) + "\n\n" + "乙丁" + "い".repeat(10);
  const seen: string[] = [];
  const notes: string[] = [];
  const answer = await askInParts("a.gm", text, async (ranges, reconciliation) => {
    if (reconciliation) return { explanation: "照合済み", edits: [] };
    if (ranges[0].text.length > 15) throw Error("コンテキスト上限を超えました（入力 9、上限 8 トークン）");
    seen.push(ranges[0].text);
    return { explanation: `範囲 ${ranges[0].from}`, edits: ranges[0].text.includes("乙") ? [{ file: "a.gm", find: "乙丁", replace: "丙" }] : [] };
  }, (note) => notes.push(note));
  assert.equal(seen.join(""), text);
  assert.deepEqual(answer.edits, [{ find: "乙丁", replace: "丙" }]);
  assert.match(answer.explanation, /分割した理由 .*コンテキスト上限を超えました/);
  assert.match(answer.explanation, /照合済み/);
  assert.ok(notes.some((note) => /原稿を分割します/.test(note)));
});

test("ADR 0117 I3: parts of a sheet's target that fail are named with their range", async () => {
  const text = "甲".repeat(10) + "\n\n" + "乙".repeat(10);
  const answer = await askInParts("a.gm", text, async (ranges, reconciliation) => {
    if (reconciliation) return { explanation: "", edits: [] };
    if (ranges[0].text.length > 15) throw Error("コンテキスト上限を超えました");
    if (ranges[0].text.includes("乙")) throw Error("時間切れ");
    return { explanation: "前半", edits: [] };
  }, () => {});
  assert.match(answer.explanation, /未処理 a\.gm（本文の範囲 13〜22）。 Error: 時間切れ/);
});

test("ADR 0117 I3: visit every chapter in order when a 200,000-character manuscript must split", async () => {
  const chapters = [
    { file: "one.gm", text: "あ".repeat(99_999) + "甲" },
    { file: "two.gm", text: "い".repeat(99_998) + "乙😀" },
  ];
  const ordered: string[] = [];
  const answer = await runManuscript(chapters, async (ranges, reconciliation) => {
    if (reconciliation) {
      assert.equal(reconciliation.length, 2);
      return { explanation: "照合済み", edits: [] };
    }
    if (ranges.length > 1) throw Error("コンテキスト上限を超えました");
    ordered.push(ranges[0].file);
    const find = ranges[0].file === "one.gm" ? "甲" : "乙😀";
    return { explanation: "確認", edits: [{ file: ranges[0].file, find, replace: "訂正" }] };
  }, () => {});
  assert.deepEqual(ordered, ["one.gm", "two.gm"]);
  assert.deepEqual(answer.chapters.map((c) => c.edits[0]?.find), ["甲", "乙😀"]);
  assert.deepEqual(answer.failed, []);
  assert.equal(answer.reconciliation, "照合済み");
});

test("ADR 0117 I3: missing ranges are reported and the source file is never guessed", async () => {
  const visited: ManuscriptRange[] = [];
  const answer = await runManuscript([{ file: "a.gm", text: "😀甲\n\n😀乙" }], async (ranges, reconcile) => {
    if (reconcile) return { explanation: "", edits: [] };
    const range = ranges[0];
    if (range.text.length > 5) throw Error("コンテキスト上限を超えました");
    visited.push(range);
    if (range.text.includes("甲")) throw Error("時間切れ");
    return { explanation: "", edits: [{ file: "b.gm", find: "乙", replace: "丙" }] };
  }, () => {});
  assert.equal(visited.map((r) => r.text).join(""), "😀甲\n\n😀乙");
  assert.equal(answer.failed.length, 1);
  assert.equal(answer.chapters[0].edits.length, 0);
  assert.match(answer.rejected[0], /b\.gm/);
});
