// The runner builds engine.wasm before opening this fixture.
import { api } from "../api.ts";
import { normalize } from "../config.ts";
import type { At, Ctx } from "../ctx.ts";
import { openPaths } from "../docs.ts";
import { mountEditors } from "../editor/host.ts";
import { mountBottomPanel } from "../problemsmount.ts";
import type { CheckPort } from "../sheet-checks.ts";
import { createStore, type Doc } from "../store.ts";
import { renderStatus, type Shell } from "../ui/shell.ts";
import { createUiState, setUiState } from "../uistate.ts";

const out = document.querySelector<HTMLElement>("#result")!;
const panel = document.querySelector<HTMLElement>("#panel")!;
const frame = document.querySelector<HTMLElement>("#editor")!;
const status = document.querySelector<HTMLElement>("#status")!;
const shell = { statusBarEl: status } as Shell;
const path = "/w/chapter.txt";
const text = "第一行\n第二行\n第三行\n第四行\n修飾距離の診断がある行\n";
const from = text.indexOf("修飾");
const doc: Doc = { path, text, saved: text, kind: "txt", project: null, workspace: "/w", grid: { chars: 40, lines: 16, vertical: false } };
const store = createStore();
store.dispatch({ type: "workspaces", workspaces: ["/w"] });
store.dispatch({ type: "open", docs: [doc] });
const cases: string[] = [];
let port: CheckPort | undefined;
let opened: Promise<void> | undefined;
const ctx = {
  store, editors: new Map(), editorPlugins: [], titles: new Map(), view: {}, status: [], statusActions: {},
  commands: [], openers: [], pendingAt: null, kindViews: {}, settings: [], projects: [], canvasMetaPointer: [],
  config: normalize({ workspaces: ["/w"] }),
  sheetChecks: [() => (check: CheckPort) => { port = check; return () => {}; }],
  refresh: (parts: string[]) => {
    renderStatus(shell, store.get(), ctx);
    if (parts.includes("bottomPanel")) ctx.view.bottomPanel?.(panel, ctx);
  },
  baseText: async () => false,
  open: (paths: string[], at?: At) => (opened = openPaths(ctx, paths, at)),
} as unknown as Ctx;

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const observe = async (read: () => boolean) => {
  for (let i = 0; i < 40 && !read(); i++) await wait(25);
  return read();
};
try {
  setUiState(createUiState({ showBottomPanel: true }, () => {}));
  api.readText = async () => text;
  mountEditors(ctx);
  mountBottomPanel(ctx);
  // The main window installs its status subscriber before first drawing the panes.
  store.subscribe(state => renderStatus(shell, state, ctx));
  const dispose = ctx.view.editorArea!(frame, ctx);
  const canvas = frame.querySelector<HTMLElement>(".canvas-trial")!;
  if (!(await observe(() => canvas.dataset.canvasReady === "true"))) throw new Error(canvas.textContent ?? "Canvas did not load");
  port!.setDiagnostics([{ from, to: from + 2, severity: "info", message: "修飾距離 (P02005)" }], "panini");
  const editor = ctx.editors.get(path)!;
  for (const vertical of [false, true]) {
    store.dispatch({ type: "vertical", on: vertical });
    if (canvas.classList.contains("vertical") !== vertical) throw new Error("The Canvas writing direction did not change");
    for (const by of ["button", "row"]) {
      editor.goto(1, 1);
      renderStatus(shell, store.get(), ctx);
      opened = undefined;
      const label = `ADR 0262 I1: ${vertical ? "vertical" : "horizontal"} ${by}`;
      if (by === "button") panel.querySelector<HTMLButtonElement>("[data-problem-open]")!.click();
      else {
        const message = panel.querySelector<HTMLElement>(".pr .msg")!;
        message.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
        message.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, detail: 1 }));
      }
      if (!(await observe(() => opened !== undefined))) throw new Error(`${label} did not open the active file`);
      await opened;
      const caret = editor.caret!();
      if (caret.line !== 5 || caret.col !== 0 || canvas.dataset.caret !== "5:1")
        throw new Error(`${label} caret ${JSON.stringify(caret)}`);
      if (!status.textContent?.includes("行 5, 列 1"))
        throw new Error(`${label} status ${status.textContent}; Canvas caret ${canvas.dataset.caret}`);
      cases.push(label);
    }
  }
  dispose?.();
  out.textContent = JSON.stringify({ ok: true, cases });
} catch (error) {
  out.textContent = JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error), cases });
}

const bridge = (window as typeof window & { webkit?: { messageHandlers: { report: { postMessage(message: string): void } } } }).webkit;
bridge?.messageHandlers.report.postMessage(out.textContent);
