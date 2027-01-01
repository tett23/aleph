// Checks ADR 0115 I1 and I2 with native presses: run `scripts/check-fixtures-webkit.sh` for a macOS WKWebView.
// The page has an editor, a tab strip handled as the editor area handles it (press.ts), a preview error in its
// isolated frame and a diff in its isolated frame. The probe of scripts/check-tab-release-webkit.sh presses,
// drags and releases the mouse natively. The result goes to the report handler and to #result.
import { mountDiffFrame, revokeDiffFrame, validDiffOpen } from "../difftab/frame.ts";
import { cancelPresses, presses, tabStripAction } from "../press.ts";
import { mountIsolatedError } from "../preview/error-frame.ts";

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
type Point = { x: number; y: number };
/** Sends `body` to the native probe and waits for window.resumeProbe. */
const native = (name: string, body: object) =>
  new Promise<void>((resolve) => {
    (window as unknown as { resumeProbe: () => void }).resumeProbe = () => resolve();
    handler(name)!.postMessage(JSON.stringify(body));
  });
const drag = (from: Point, to: Point) => native("drag", { x1: from.x, y1: from.y, x2: to.x, y2: to.y });
const click = (at: Point) => native("click", at);
const down = (at: Point) => native("down", at);
const up = (at: Point) => native("up", at);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// the editor area's tab strip, as app/editor/panes.ts handles it
const counts = { close: 0, add: 0, open: 0 };
const press = presses();
document.querySelector<HTMLElement>("#panes")!.addEventListener("click", (e) => {
  const action = tabStripAction(press, e);
  if (action) counts[action.kind]++;
});

// the preview's error and the diff, each in its isolated frame
mountIsolatedError(document.querySelector<HTMLElement>("#error")!, "組版に失敗しました", "2 行目の見出しが閉じていません。\n詳しくはログを見てください。");
const diffBody = document.querySelector<HTMLElement>(".dbody")!;
const tabview = document.querySelector<HTMLElement>(".tabview")!;
const DIFF = `<div class="dfile"><div class="dfhead"><span class="dname link" data-open="chapter-one.gm">chapter-one-long-name.gm</span></div><pre>+ 追加した行\n- 消した行</pre></div>`;
const mountDiff = async () => {
  mountDiffFrame(diffBody, DIFF, (message) => {
    if (validDiffOpen(message, "/w", new Set(["chapter-one.gm"]))) counts.open++;
  });
  await new Promise((r) => diffBody.querySelector("iframe")!.addEventListener("load", r, { once: true }));
  await wait(50);
};

const center = (el: Element): Point => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};
const closeAt = () => center(document.querySelector("[data-tab-x]")!);
const addAt = () => center(document.querySelector("[data-tab-add]")!);
const errorText = (): Point => {
  const r = document.querySelector("#error")!.getBoundingClientRect();
  return { x: r.left + 40, y: r.top + 24 };
};
/** The diff's file name: the frame's body padding (8px 12px), the head's padding (5px 10px), a 12px line. */
const fileName = (): Point => {
  const r = diffBody.getBoundingClientRect();
  return { x: r.left + 12 + 10 + 40, y: r.top + 8 + 5 + 8 };
};

const editor = document.querySelector<HTMLElement>("#editor")!;
const editorText = editor.textContent;
/** Puts the caret in the editor after its third character. */
const caret = () => {
  editor.focus();
  const range = document.createRange();
  range.setStart(editor.firstChild!, 3);
  range.collapse(true);
  getSelection()!.removeAllRanges();
  getSelection()!.addRange(range);
};
const editorUnchanged = (what: string) => {
  const s = getSelection()!;
  check(editor.textContent === editorText, `${what}: the editor's text changed`);
  check(!s.rangeCount || !editor.contains(s.anchorNode) || (s.isCollapsed && s.anchorOffset === 3),
    `${what}: the editor's selection moved to ${s.anchorOffset}–${s.focusOffset}, "${s.toString()}"`);
};
const reset = () => Object.assign(counts, { close: 0, add: 0, open: 0 });

const main = async () => {
  await mountDiff();
  await run("ADR 0115 I1, I2: a drag from the preview's error to ×, to ＋ or into the editor runs nothing and leaves the editor", async () => {
    reset();
    caret();
    await drag(errorText(), closeAt());
    editorUnchanged("to ×");
    await drag(errorText(), addAt());
    editorUnchanged("to ＋");
    await drag(errorText(), { x: 150, y: 60 });
    editorUnchanged("into the editor");
    check(counts.close === 0 && counts.add === 0, `× ran ${counts.close} times, ＋ ${counts.add} times`);
  });
  await run("ADR 0115 I2: a drag from the preview's error to the diff's file name opens nothing", async () => {
    reset();
    await drag(errorText(), fileName());
    check(counts.open === 0, `the file opened ${counts.open} times`);
  });
  await run("ADR 0115 I2: a drag from the editor or from the diff to × or ＋ runs nothing", async () => {
    reset();
    await drag({ x: 60, y: 30 }, closeAt());
    await drag({ x: 60, y: 30 }, addAt());
    await drag(fileName(), closeAt());
    await drag(fileName(), addAt());
    check(counts.close === 0 && counts.add === 0 && counts.open === 0, `× ${counts.close}, ＋ ${counts.add}, open ${counts.open}`);
  });
  await run("ADR 0115 I2: a press from × to ＋ and from ＋ to × runs neither", async () => {
    reset();
    await drag(closeAt(), addAt());
    await drag(addAt(), closeAt());
    check(counts.close === 0 && counts.add === 0, `× ${counts.close}, ＋ ${counts.add}`);
  });
  await run("ADR 0115 I2: a press on × that outlives the hiding of its tab closes nothing on release", async () => {
    reset();
    await down(closeAt());
    // what the editor area does when the tab it shows is hidden
    cancelPresses();
    await up(closeAt());
    check(counts.close === 0, `× ran ${counts.close} times`);
  });
  await run("ADR 0115 I2: a press on the file name, its diff tab hidden and shown again, then the release opens nothing", async () => {
    reset();
    await down(fileName());
    // the editor area pauses a hidden diff tab (pauseDiffTab) and draws it again when shown
    tabview.hidden = true;
    revokeDiffFrame(diffBody);
    cancelPresses();
    tabview.hidden = false;
    await mountDiff();
    await up(fileName());
    check(counts.open === 0, `the file opened ${counts.open} times`);
  });
  await run("ADR 0115 I2: separate clicks on ×, on ＋ and on the file name act once each", async () => {
    reset();
    await click(closeAt());
    await click(addAt());
    await click(fileName());
    check(counts.close === 1, `× ran ${counts.close} times`);
    check(counts.add === 1, `＋ ran ${counts.add} times`);
    check(counts.open === 1, `the file opened ${counts.open} times`);
  });
};

const report = (ok: boolean, error?: unknown) => {
  const result = { ok: ok && failures.length === 0, results, failures, ...(error ? { error: String(error) } : {}) };
  document.querySelector("#result")!.textContent = JSON.stringify(result, null, 1);
  handler("report")?.postMessage(JSON.stringify(result));
};
void main().then(() => report(true), (error) => report(false, error));
