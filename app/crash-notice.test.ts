import assert from "node:assert/strict";
import test from "node:test";
import { CRASH_MESSAGE, announceCrashRecovery } from "./crash-notice.ts";

// The Rust side's state, replaced: the labels of the webviews that crashed, cleared when asked.
const rustState = (crashed: string[]) => {
  const left = new Set(crashed);
  return (label: string) => async () => left.delete(label);
};

test("ADR 0187 I4: the window whose webview crashed shows exactly one error notice; the others none", async () => {
  const ask = rustState(["pages-1"]);
  const shown: { window: string; message: string }[] = [];
  const start = (label: string) => announceCrashRecovery(ask(label), (message) => shown.push({ window: label, message }));
  await start("main");
  await start("pages-1");
  await start("plot-1");
  // a second start of the same window (an ordinary reload afterwards) does not repeat it
  await start("pages-1");
  assert.deepEqual(shown, [{ window: "pages-1", message: CRASH_MESSAGE }]);
});

test("ADR 0187 I4: the notice's text", () => {
  assert.equal(CRASH_MESSAGE, "画面の処理が止まったので、読み込みなおしました。ページの多いプレビューを開いていた場合は、プレビューを閉じてから開きなおしてください。保存していない変更は、自動保存の時点まで戻っている可能性があります。");
});

test("ADR 0187 I4: when the question fails, no notice is shown and the start goes on", async () => {
  const shown: string[] = [];
  await announceCrashRecovery(async () => { throw new Error("no such command"); }, (message) => shown.push(message));
  assert.deepEqual(shown, []);
});
