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
let hitBox: { width: number; height: number; rowHeight: number } | undefined;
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
type Probe = Window & {
  webkit?: { messageHandlers: { report: { postMessage(text: string): void }; key?: { postMessage(text: string): void } } };
  resumeProbe?: () => void;
};
const probe = window as Probe;
const activate = async (button: HTMLButtonElement, key: "Enter" | "Space") => {
  const handler = probe.webkit?.messageHandlers.key;
  if (!handler) return button.click();
  await new Promise<void>((resume) => {
    probe.resumeProbe = resume;
    handler.postMessage(JSON.stringify({ key }));
  });
};
function report(result: unknown) {
  const payload = JSON.stringify(result);
  document.querySelector("#result")!.textContent = payload;
  probe.webkit?.messageHandlers.report.postMessage(payload);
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
        // Golem root ADR 0674's facts, as Golem main writes them
        { code: "G07139", severity: "warning", message: "Overflow", span: { file: "one.gm", start: 0, end: 13, line: 1, column: 1 },
          facts: { origin: "lead", frames: ["lead", "end"], pages: [1, 2], rects: [0, 0, 65536, 65536, 0, 0, 65536, 65536], remaining: 2, first: [4, 5], last: [5, 6] } },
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

  const problemRow = () => clicked("Only a line").closest<HTMLElement>(".pr")!;
  const toggle = () => problemRow().querySelector<HTMLButtonElement>("[data-toggle]")!;
  const reservedHit = () => {
    const row = problemRow().getBoundingClientRect();
    return document.elementFromPoint(row.left + 2, row.bottom - 2);
  };
  problemRow().scrollIntoView({ block: "nearest" });
  const initial = toggle().getBoundingClientRect();
  hitBox = { width: initial.width, height: initial.height, rowHeight: problemRow().getBoundingClientRect().height };
  const hit = reservedHit();
  check("ADR 0190 I2: WebKit hits the toggle from the edge of its reserved area", hit?.closest("[data-toggle]") === toggle());
  check("ADR 0190 I2: the disclosure is a native keyboard control", toggle() instanceof HTMLButtonElement && toggle().type === "button" && toggle().tabIndex === 0);
  toggle().focus();
  mouseClick(hit!);
  check("ADR 0190 I2: a pointer opens exactly its own explanation", toggle().getAttribute("aria-expanded") === "true"
    && panel.querySelectorAll("[data-explain]").length === 1 && panel.querySelector("[data-explain]")?.previousElementSibling === problemRow());
  await waitOutClick();
  check("ADR 0190 I2: the focused toggle survives loading and closing the explanation", document.activeElement === toggle());
  await activate(toggle(), "Enter");
  check("ADR 0190 I2: activation closes the explanation and preserves control focus", toggle().getAttribute("aria-expanded") === "false"
    && !panel.querySelector("[data-explain]") && document.activeElement === toggle());
  check("ADR 0190 I1: a diagnostic without a code still has no toggle", !clicked("Only a file").closest(".pr")?.querySelector("[data-toggle]"));
  await activate(toggle(), "Space");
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
    calls.length === 3 && JSON.stringify(calls.at(-1)) === JSON.stringify({ path: first, at: { line: 2, col: 0 } })
    && toggle().getAttribute("aria-expanded") === "true");
  mouseClick(clicked("Only a file"));
  await waitOutClick();
  check("ADR 0239 I3: the diagnostic with just a file opens and focuses it without an explicit position",
    calls.length === 4 && focusedEditor === second && JSON.stringify(calls.at(-1)) === JSON.stringify({ path: second }));

  const overflowRow = () => clicked("Overflow").closest<HTMLElement>(".pr")!;
  const frames = overflowRow().querySelector<HTMLButtonElement>("[data-overflow-frames]")!;
  check("ADR 0239 I5: the overflow row names its frames in order, their pages and what is left",
    overflowRow().querySelector(".overflow-chain")?.textContent?.startsWith("lead（1 ページ）→end（2 ページ）、残り 2 書記素") === true
    && frames?.type === "button");
  mouseClick(frames);
  await waitOutClick();
  check("ADR 0239 I5: showing the frames turns to the page preview and never opens the row's place",
    calls.length === 4 && store.get().previewMode === "pages");
  mouseClick(overflowRow().querySelector<HTMLButtonElement>("[data-overflow-rest]")!);
  await waitOutClick();
  check("ADR 0239 I5: opening the rest selects the first unplaced character, once and without the row's navigation",
    calls.length === 5 && JSON.stringify(calls.at(-1)) === JSON.stringify({ path: first, at: { line: 2, col: 0, select: { from: 4, to: 5 } } }));
  report({ ok: true, cases, hitBox, nativeKeys: !!probe.webkit?.messageHandlers.key });
} catch (error) {
  report({ ok: false, error: String(error), cases, hitBox });
}
