// Checks ADR 0124 I1 and I2: run `scripts/check-fixtures-webkit.sh` for a macOS WKWebView. The page
// draws the assistant's answers with the tab's own HTML and buttons; the probe of
// scripts/check-assistant-select-webkit.sh drags the mouse, clicks and copies with ⌘C natively, and
// hands the pasteboard back. The result goes to the report handler and to #result.
import type { Answered } from "../api.ts";
import { entryHtml, listenActions, type Entry } from "../assistant/view.ts";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
const results: string[] = [];
const failures: string[] = [];
/** Runs every test, also after one fails, so that the report counts them all. */
const run = async (name: string, test: () => Promise<void>) => {
  try {
    await test();
    results.push(name);
  } catch (error) {
    failures.push(`${name}: ${String(error)}`);
  }
};

type Probe = { postMessage(s: string): void };
const handler = (name: string) => (window as unknown as { webkit?: { messageHandlers: Record<string, Probe> } }).webkit?.messageHandlers[name];
/** Sends `body` to the native probe and waits for window.resumeProbe. */
const native = (name: string, body: object) =>
  new Promise<string>((resolve) => {
    (window as unknown as { resumeProbe: (s?: string) => void }).resumeProbe = (s) => resolve(s ?? "");
    handler(name)!.postMessage(JSON.stringify(body));
  });

const history = document.querySelector<HTMLElement>(".as-history")!;
const pressed: Record<"apply" | "discard" | "copy", number> = { apply: 0, discard: 0, copy: 0 };
listenActions(document.querySelector<HTMLElement>(".assistant")!, {
  copy: () => void pressed.copy++,
  send: () => {},
  apply: () => void pressed.apply++,
  discard: () => void pressed.discard++,
});

const answered: Answered = { answer: "", connector: "claude", model: "test-model-7", ms: 2345, fallbackReason: null };
const entry = (over: Partial<Entry>): Entry => ({
  id: 1, request: "直して", path: "/w/a.gm", file: "a.gm", target: "選択範囲", scope: { kind: "sheet" },
  sheet: "古い行\n", connector: "claude", state: "answered", error: "", note: "",
  outcome: { answered, answer: { explanation: "説明の文をここに書きます。", edits: [] }, after: "新しい行\n", reason: null, check: null },
  ...over,
});
const draw = async (e: Entry) => {
  history.innerHTML = entryHtml(e, (id) => (id === "claude" ? "Claude Code" : id));
  getSelection()?.removeAllRanges();
  await new Promise((r) => setTimeout(r, 30));
};

/** The text node under `el` holding `text`, and the offset of `text` in it. */
const find = (el: Element, text: string) => {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const at = n.textContent!.indexOf(text);
    if (at >= 0) return { node: n, at };
  }
  throw new Error(`no text ${text}`);
};
/** A point inside the `index`th character of `text`: its left edge when `side` is "start", its right edge otherwise. */
const point = (selector: string, text: string, index: number, side: "start" | "end") => {
  const el = document.querySelector(selector)!;
  const { node, at } = find(el, text);
  const r = document.createRange();
  r.setStart(node, at + index);
  r.setEnd(node, at + index + 1);
  const box = r.getBoundingClientRect();
  return { x: side === "start" ? box.left + 1 : box.right - 1, y: box.top + box.height / 2 };
};
const drag = (from: { x: number; y: number }, to: { x: number; y: number }) => native("drag", { x1: from.x, y1: from.y, x2: to.x, y2: to.y });
const copy = () => native("copy", {});
/** Drags from the first character of `a` to the last of `b`, presses ⌘C and returns the pasteboard. */
const selectAndCopy = async (a: [string, string], b: [string, string]) => {
  await drag(point(a[0], a[1], 0, "start"), point(b[0], b[1], b[1].length - 1, "end"));
  return copy();
};

const main = async () => {
  await draw(entry({}));
  await run("ADR 0124 I1: a drag from the middle of the explanation to the model name copies both", async () => {
    const copied = await selectAndCopy([".as-expl", "文をここに"], [".as-meta", "test-model-7"]);
    check(copied.includes("文をここに書きます。"), `explanation: ${JSON.stringify(copied)}`);
    check(copied.includes("Claude Code · test-model-7"), `connector and model: ${JSON.stringify(copied)}`);
    check(!copied.includes("説明の"), `the start is where the drag began: ${JSON.stringify(copied)}`);
  });
  await run("ADR 0124 I1: the connector, the model and the time copy on their own", async () => {
    const copied = await selectAndCopy([".as-meta", "Claude"], [".as-meta", "2.3 秒"]);
    check(copied.trim() === "Claude Code · test-model-7 · 2.3 秒", `meta: ${JSON.stringify(copied)}`);
  });
  await run("ADR 0124 I1, I2: a drag over 「適用」 selects its text and does not press it", async () => {
    pressed.apply = 0;
    const copied = await selectAndCopy(["[data-apply]", "適用"], ["[data-discard]", "捨てる"]);
    check(copied.includes("適用") && copied.includes("捨てる"), `buttons: ${JSON.stringify(copied)}`);
    const inside = await selectAndCopy(["[data-apply]", "適用"], ["[data-apply]", "適用"]);
    check(inside.trim() === "適用", `inside 「適用」: ${JSON.stringify(inside)}`);
    await drag(point("[data-apply]", "適用", 0, "start"), point(".as-meta", "test-model-7", 3, "end"));
    check(pressed.apply === 0, `「適用」 was pressed ${pressed.apply} times by drags`);
    pressed.copy = 0;
    const copyButton = await selectAndCopy(["[data-copy-answer]", "応答"], ["[data-copy-answer]", "コピー"]);
    check(copyButton.trim() === "応答をコピー", `inside 「応答をコピー」: ${JSON.stringify(copyButton)}`);
    check(pressed.copy === 0, `「応答をコピー」 was pressed ${pressed.copy} times by a drag`);
  });
  await run("ADR 0124 I1: the failure's reason copies", async () => {
    await draw(entry({ state: "failed", error: "接続できませんでした。", outcome: null }));
    const copied = await selectAndCopy([".as-note", "接続"], [".as-note", "でした。"]);
    check(copied.includes("接続できませんでした。"), `reason: ${JSON.stringify(copied)}`);
  });
  await run("ADR 0124 I1: the progress copies", async () => {
    await draw(entry({ state: "asking", outcome: null }));
    const copied = await selectAndCopy(["[role=status]", "答え"], ["[role=status]", "います…"]);
    check(copied.includes("答えを待っています…"), `progress: ${JSON.stringify(copied)}`);
  });
  await run("ADR 0124 I1: the applied result and the meta copy", async () => {
    await draw(entry({ state: "applied" }));
    const copied = await selectAndCopy([".as-note", "適用しました"], [".as-meta", "2.3 秒"]);
    check(copied.includes("適用しました。"), `result: ${JSON.stringify(copied)}`);
    check(copied.includes("2.3 秒"), `time: ${JSON.stringify(copied)}`);
  });
  await run("ADR 0124 I2: a click, Return and Space press the buttons", async () => {
    await draw(entry({}));
    pressed.apply = 0;
    pressed.discard = 0;
    const at = point("[data-apply]", "適用", 0, "end");
    await native("click", at);
    check(pressed.apply === 1, `a click pressed 「適用」 ${pressed.apply} times`);
    const discard = document.querySelector<HTMLElement>("[data-discard]")!;
    discard.focus();
    check(document.activeElement === discard, "「捨てる」 takes the focus");
    discard.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    check(pressed.discard === 1, `Return pressed 「捨てる」 ${pressed.discard} times`);
    const apply = document.querySelector<HTMLElement>("[data-apply]")!;
    apply.focus();
    apply.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
    check(pressed.apply as number === 2, `Space pressed 「適用」 ${pressed.apply - 1} times`);
    pressed.copy = 0;
    const copyButton = document.querySelector<HTMLElement>("[data-copy-answer]")!;
    await native("click", point("[data-copy-answer]", "応答", 0, "end"));
    copyButton.focus();
    copyButton.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    check(pressed.copy === 2, `a click and Return pressed 「応答をコピー」 ${pressed.copy} times`);
  });
};

const report = (ok: boolean, error?: unknown) => {
  const result = { ok: ok && failures.length === 0, results, failures, ...(error ? { error: String(error) } : {}) };
  document.querySelector("#result")!.textContent = JSON.stringify(result, null, 1);
  handler("report")?.postMessage(JSON.stringify(result));
};
void main().then(() => report(true), (error) => report(false, error));
