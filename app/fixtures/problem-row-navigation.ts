// sh scripts/check-diff-hover-webkit.sh app/fixtures/problem-row-navigation.html
import { api } from "../api.ts";
import type { At, Ctx } from "../ctx.ts";
import { runDiag } from "../diag/mount.ts";
import { openPaths } from "../docs.ts";
import { normalize } from "../config.ts";
import { mountBottomPanel } from "../problemsmount.ts";
import { createStore, focused, type Doc } from "../store.ts";
import { createUiState, setUiState } from "../uistate.ts";

const panel = document.querySelector<HTMLElement>("#panel")!;
const cases: string[] = [];
const check = (name: string, condition: boolean) => {
  if (!condition) throw new Error(name);
  cases.push(name);
};
const waitOutClick = () => new Promise<void>(resolve => setTimeout(resolve, 760));
const clicked = (name: string) => [...panel.querySelectorAll(".pr")]
  .find(row => row.querySelector(".msg")?.textContent === name)!.querySelector<HTMLElement>(".msg")!;
const press = (target: EventTarget, type = "pointerdown", offset = 0) =>
  target.dispatchEvent(new PointerEvent(type, { button: 0, buttons: 1, pointerId: 42, clientX: offset, bubbles: true, cancelable: true }));
const click = (target: Element, detail = 1) => target.dispatchEvent(new MouseEvent("click", { button: 0, detail, bubbles: true, cancelable: true }));
const mouseClick = (target: Element, detail = 1) => {
  press(target);
  const down = new MouseEvent("mousedown", { button: 0, detail, bubbles: true, cancelable: true });
  target.dispatchEvent(down);
  click(target, detail);
  return !down.defaultPrevented && target.isConnected;
};
function report(result: unknown) {
  const payload = JSON.stringify(result);
  document.querySelector("#result")!.textContent = payload;
  const bridge = (window as typeof window & { webkit?: { messageHandlers: { report: { postMessage(text: string): void } } } }).webkit;
  bridge?.messageHandlers.report.postMessage(payload);
}

try {
  const project = "/w/book", first = project + "/one.gm", second = project + "/two.gm";
  const sheet = (path: string): Doc => ({ path, kind: "gm", text: "one\ntwo\nthree\n", saved: "one\ntwo\nthree\n", project, workspace: "/w", grid: { chars: 40, lines: 16, vertical: false } });
  const store = createStore();
  store.dispatch({ type: "workspaces", workspaces: ["/w"] });
  store.dispatch({ type: "open", docs: [sheet(first), sheet(second)] });
  const calls: { path: string; at?: At }[] = [];
  let focusedEditor = "";
  const editors = new Map([
    [first, { diagnostics: () => [], focus: () => { focusedEditor = first; } }],
    [second, { diagnostics: () => [{ line: 2, col: 3, severity: "warning", message: "Panini second chapter", source: "panini" }],
      focus: () => { focusedEditor = second; } }],
  ]);
  const ctx = {
    store, editors, projects: [project], view: {}, status: [], statusActions: {}, commands: [], openers: [], config: normalize({ workspaces: ["/w"] }),
    open: async (paths: string[], at?: At) => {
      calls.push({ path: paths[0], at });
      await openPaths(ctx, paths, at);
    },
    refresh: (parts: string[]) => { if (parts.includes("bottomPanel")) ctx.view.bottomPanel?.(panel, ctx); },
  } as unknown as Ctx;
  setUiState(createUiState({ showBottomPanel: true }, () => {}));
  api.readText = async path => path.endsWith("style.toml") ? "" : sheet(path).text;
  api.parseMarkdown = async text => [{ t: "para", lines: [{ c: [{ t: "text", v: text }], hard: false }] }];
  api.toolInfo = async () => ({ path: "/golem", version: "test", bundled: "/golem" });
  api.tool = async (_name, _dir, args) => args[0] === "explain" ? { code: 0, stdout: "Read this explanation.", stderr: "" }
    : { code: 0, stdout: "", stderr: JSON.stringify([
        { code: "G01234", severity: "warning", message: "Only a line", span: { file: "one.gm", line: 2 } },
        { code: "", severity: "warning", message: "Only a file", span: { file: "two.gm" } },
        { code: "", severity: "warning", message: "No file" },
      ]) };
  mountBottomPanel(ctx);
  await runDiag(ctx, project, "lint");
  const message = clicked("Panini second chapter");
  check("ADR 0239 I1: pressing a message does not redraw or prevent text selection", mouseClick(message));
  check("ADR 0239 I1: a click waits to see whether another click follows", calls.length === 0);
  await waitOutClick();
  check("ADR 0239 I1: the second chapter in its existing tab receives the one-based row and zero-based column",
    calls.length === 1 && focused(store.get())?.path === second && store.get().open.length === 2
    && JSON.stringify(calls[0]) === JSON.stringify({ path: second, at: { line: 2, col: 2 } }));
  const open = message.closest(".pr")!.querySelector<HTMLButtonElement>("[data-problem-open]")!;
  open.focus();
  open.click();
  check("ADR 0239 I1, A2: the focusable button uses the same destination without the pointer delay",
    calls.length === 2 && JSON.stringify(calls[0]) === JSON.stringify(calls[1]) && open.type === "button");

  mouseClick(message);
  mouseClick(message, 2);
  window.getSelection()!.selectAllChildren(message);
  await waitOutClick();
  check("ADR 0239 I2: a double-click cancels row navigation and keeps selected text",
    calls.length === 2 && window.getSelection()!.toString() === message.textContent);
  window.getSelection()!.removeAllRanges();
  press(message);
  press(message, "pointermove", 20);
  click(message);
  await waitOutClick();
  check("ADR 0239 I2: dragging does not navigate even if no selection remains", calls.length === 2);

  mouseClick(clicked("Only a line").closest(".pr")!.querySelector("[data-toggle]")!);
  await waitOutClick();
  const explanation = panel.querySelector<HTMLElement>("[data-explain]")!;
  mouseClick(explanation);
  window.getSelection()!.selectAllChildren(explanation);
  await waitOutClick();
  check("ADR 0239 I2: toggling and choosing text in the explanation leave the editor in place",
    calls.length === 2 && window.getSelection()!.toString().includes("Read this explanation."));
  window.getSelection()!.removeAllRanges();
  mouseClick(clicked("No file"));
  await waitOutClick();
  check("ADR 0239 I2: a diagnostic with no file leaves the editor in place", calls.length === 2);

  mouseClick(clicked("Only a line"));
  await waitOutClick();
  check("ADR 0239 I3: the diagnostic with just a line goes to its start",
    calls.length === 3 && JSON.stringify(calls.at(-1)) === JSON.stringify({ path: first, at: { line: 2, col: 0 } }));
  mouseClick(clicked("Only a file"));
  await waitOutClick();
  check("ADR 0239 I3: the diagnostic with just a file opens and focuses it without an explicit position",
    calls.length === 4 && focusedEditor === second && JSON.stringify(calls.at(-1)) === JSON.stringify({ path: second }));
  report({ ok: true, cases });
} catch (error) {
  report({ ok: false, error: String(error), cases });
}
