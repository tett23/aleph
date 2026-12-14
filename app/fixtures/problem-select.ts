// Checks ADR 0114 I1 and A1 in a macOS WKWebView: run `scripts/check-fixtures-webkit.sh`, which
// runs scripts/check-problem-select-webkit.sh. The page draws the problems tab with its own HTML
// and handlers; the probe drags the mouse, clicks and copies with ⌘C natively, and hands the
// pasteboard back. The result goes to the report handler and to #result.
import { api } from "../api.ts";
import type { At, Ctx } from "../ctx.ts";
import { normalize } from "../config.ts";
import { mountBottomPanel } from "../problemsmount.ts";
import { createStore, focused, type Doc } from "../store.ts";
import { createUiState, setUiState } from "../uistate.ts";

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
/** Longer than the delay with which a single click on a row navigates (docs/adr/0239). */
const waitOutClick = () => new Promise<void>((resolve) => setTimeout(resolve, 760));

const panel = document.querySelector<HTMLElement>("#panel")!;
const project = "/w/book", first = project + "/one.gm", second = project + "/two.gm";
const sheet = (path: string): Doc => ({ path, kind: "gm", text: "one\ntwo\nthree\n", saved: "one\ntwo\nthree\n", project, workspace: "/w", grid: { chars: 40, lines: 16, vertical: false } });
const store = createStore();
store.dispatch({ type: "workspaces", workspaces: ["/w"] });
store.dispatch({ type: "open", docs: [sheet(first), sheet(second)] });
store.dispatch({ type: "focus", index: 0 });
const opened: { path: string; at?: At }[] = [];
const editorCalls: string[] = [];
const editor = (path: string, diagnostics: object[]) => ({
  diagnostics: () => diagnostics,
  focus: () => void editorCalls.push(`focus ${path}`),
  goto: () => void editorCalls.push(`goto ${path}`),
});
const editors = new Map([
  [first, editor(first, [])],
  [second, editor(second, [
    { line: 2, col: 3, severity: "warning", message: "The second chapter has a stray mark", source: "panini" },
    { line: 3, col: 1, severity: "error", message: "A ruby without its base", source: "panini" },
  ])],
]);
const ctx = {
  store, editors, projects: [project], view: {}, status: [], statusActions: {}, commands: [], openers: [], config: normalize({ workspaces: ["/w"] }),
  open: async (paths: string[], at?: At) => void opened.push({ path: paths[0], at }),
  refresh: (parts: string[]) => { if (parts.includes("bottomPanel")) ctx.view.bottomPanel?.(panel, ctx); },
} as unknown as Ctx;
setUiState(createUiState({ showBottomPanel: true }, () => {}));
const written: string[] = [];
api.copyText = async (text) => void written.push(text);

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
const point = (text: string, index: number, side: "start" | "end") => {
  const { node, at } = find(panel, text);
  const r = document.createRange();
  r.setStart(node, at + index);
  r.setEnd(node, at + index + 1);
  const box = r.getBoundingClientRect();
  return { x: side === "start" ? box.left + 1 : box.right - 1, y: box.top + box.height / 2 };
};
const center = (el: Element) => {
  const box = el.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
};
const drag = (from: { x: number; y: number }, to: { x: number; y: number }) => native("drag", { x1: from.x, y1: from.y, x2: to.x, y2: to.y });
const copy = () => native("copy", {});
const unmoved = () => opened.length === 0 && editorCalls.length === 0 && focused(store.get())?.path === first;
const where = () => JSON.stringify({ opened, editorCalls, focused: focused(store.get())?.path });

const main = async () => {
  mountBottomPanel(ctx);
  ctx.refresh(["bottomPanel"]);
  await run("ADR 0114 I1: a drag from the middle of a diagnostic copies its text and leaves the editor in place", async () => {
    await drag(point("second chapter", 0, "start"), point("stray mark", "stray mark".length - 1, "end"));
    const copied = await copy();
    check(copied === "second chapter has a stray mark", `copied: ${JSON.stringify(copied)}`);
    await waitOutClick();
    check(unmoved(), `the editor moved: ${where()}`);
  });
  await run("ADR 0114 I1: a drag over two diagnostics copies both and leaves the editor in place", async () => {
    getSelection()?.removeAllRanges();
    await drag(point("The second", 0, "start"), point("its base", "its base".length - 1, "end"));
    const copied = await copy();
    check(copied.includes("The second chapter has a stray mark") && copied.includes("A ruby without its base"), `copied: ${JSON.stringify(copied)}`);
    await waitOutClick();
    check(unmoved(), `the editor moved: ${where()}`);
  });
  await run("ADR 0114 A1: 「問題をコピー」 writes the filtered list once", async () => {
    getSelection()?.removeAllRanges();
    panel.querySelector<HTMLElement>("[data-sev=warning]")!.dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true, cancelable: true }));
    const button = panel.querySelector<HTMLButtonElement>("button[data-copy-problems]")!;
    check(!button.disabled, "「問題をコピー」 is disabled");
    await native("click", center(button));
    check(written.length === 1, `writes: ${JSON.stringify(written)}`);
    check(written[0] === "book/two.gm\n警告 panini [2, 3] The second chapter has a stray mark", `text: ${JSON.stringify(written[0])}`);
    check(unmoved(), `the editor moved: ${where()}`);
  });
  await run("ADR 0114 A1: 「診断の位置へ移動」 opens the diagnostic's position", async () => {
    const button = panel.querySelector<HTMLButtonElement>("button[data-problem-open]")!;
    check(button.getAttribute("aria-label") === "診断の位置へ移動", `label: ${button.getAttribute("aria-label")}`);
    const before = opened.length;
    await native("click", center(button));
    check(JSON.stringify(opened.slice(before)) === JSON.stringify([{ path: second, at: { line: 2, col: 2 } }]), `opened: ${JSON.stringify(opened)}`);
  });
};

const report = (ok: boolean, error?: unknown) => {
  const result = { ok: ok && failures.length === 0, results, failures, ...(error ? { error: String(error) } : {}) };
  document.querySelector("#result")!.textContent = JSON.stringify(result, null, 1);
  handler("report")?.postMessage(JSON.stringify(result));
};
void main().then(() => report(true), (error) => report(false, error));
