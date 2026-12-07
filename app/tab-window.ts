// A tab in a window of its own (docs/adr/0175). The main window opens the window, waits until it says
// it is ready, and only then takes the tab out (I2). "タブに戻す", or closing the window while the
// main window is open, gives the tab back at its place, or in the current pane when that pane is gone
// (I4). The library keeps its own move (docs/adr/0137). The windows get the same permissions as the
// preview and plot windows they reuse, no more (I5).
import { emitTo, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow, WebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { Ctx } from "./ctx.ts";
import { esc } from "./esc.ts";
import { withCause } from "./messages.ts";
import { basename } from "./path.ts";
import { shownDoc, type PreviewMode, type Tab } from "./store.ts";
import { createTabMoves, detachKind, tabWindowLocation } from "./tab-window-model.ts";

/** What a window gives back with its tab. */
export type TabReturn = { kind: "preview"; mode: PreviewMode } | { kind: "plot"; project: string };
type ToMain = { kind: "mounted" } | { kind: "return"; tab: TabReturn } | { kind: "failed"; message: string };

const eventName = (token: string, to: "main") => `aleph:tab:${token}:${to}`;
const labelOf = (token: string) => `tab-${token}`;
const describe = (error: unknown) => error instanceof Error ? error.message : String(error);
const newToken = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) => part.toString(16).padStart(8, "0")).join("");

/** The window's page for the tab: the preview or the plot window, joined to the move by its token. */
const windowFor = (ctx: Ctx, t: Tab, token: string) => {
  const s = ctx.store.get();
  const session = `&session=${encodeURIComponent(token)}`;
  if (t.plot) {
    return { url: `index.html?view=plot&project=${encodeURIComponent(t.plot)}${session}`, title: `プロット — ${basename(t.plot)}`, width: 1300, height: 800 };
  }
  const doc = shownDoc(s);
  const project = doc?.project ?? "";
  const workspace = doc?.workspace || s.workspace || "";
  // the pages are a project's; a sheet outside a project is shown as text
  const view = s.previewMode === "pages" && project ? "pages" : "plain";
  return {
    url: `index.html?view=${view}&project=${encodeURIComponent(project)}&workspace=${encodeURIComponent(workspace)}${session}`,
    title: `${view === "pages" ? "ページ" : "本文"} — ${project ? basename(project) : "プレビュー"}`,
    width: 620,
    height: 820,
  };
};

export const mountTabWindows = (ctx: Ctx) => {
  const main = getCurrentWebviewWindow();
  const moves = createTabMoves();
  const fail = (message: string) => ctx.notify({ level: "error", sticky: true, message });

  /** The tab given back: an equal tab opened meanwhile is selected instead of doubled. */
  const giveBack = (back: TabReturn, at: { pane: number; index: number }) => {
    const s = ctx.store.get();
    if (back.kind === "preview") {
      if (s.previewMode !== back.mode) ctx.store.dispatch({ type: "previewMode", mode: back.mode });
      if (ctx.store.get().panes.some((p) => p.tabs.some((t) => t.preview))) return ctx.store.dispatch({ type: "showPreview" });
      return ctx.store.dispatch({ type: "attachTab", tab: { open: [], focus: 0, plot: null, preview: true, diff: false }, at });
    }
    if (s.panes.some((p) => p.tabs.some((t) => t.plot === back.project))) return ctx.store.dispatch({ type: "plot", project: back.project });
    ctx.store.dispatch({ type: "attachTab", tab: { open: [], focus: 0, plot: back.project, preview: false, diff: false }, at });
  };

  const move = async (id: number) => {
    const at = tabWindowLocation(ctx.store.get(), id);
    if (!at) return;
    const t = ctx.store.get().panes[at.pane].tabs[at.index];
    const kind = detachKind(t);
    if (kind === "library") return ctx.view.detachLibrary?.();
    // a tab of sheets stays in the store, shown in a sheet window (docs/adr/0196)
    if (kind === "sheet") return ctx.view.moveSheetToWindow?.(id);
    if (!kind) return;
    const token = newToken();
    if (!moves.begin(id, token)) return;
    let place = at;
    // what comes back when the window closes without saying (it crashed)
    let last: TabReturn = kind === "plot" ? { kind, project: t.plot! } : { kind, mode: ctx.store.get().previewMode };
    let child: WebviewWindow | null = null;
    let off: UnlistenFn | null = null;
    let timer = 0;
    const end = () => {
      clearTimeout(timer);
      off?.();
      off = null;
    };
    const abort = async (why: unknown) => {
      if (moves.abort(token) === null) return;
      end();
      await child?.destroy().catch(() => {});
      fail(withCause("タブを別ウィンドウで開けませんでした。タブはそのまま残しています。もう一度「別ウィンドウで開く」を選んでください", describe(why)));
    };
    const back = (tab: TabReturn) => {
      if (moves.closed(token) === null) return;
      end();
      giveBack(tab, place);
      void child?.destroy().catch(() => {});
      void main.setFocus().catch(() => {});
    };
    timer = window.setTimeout(() => void abort("ウィンドウからの応答がありません。"), 6000);
    try {
      off = await main.listen<ToMain>(eventName(token, "main"), ({ payload: m }) => {
        if (typeof m !== "object" || !m) return;
        if (m.kind === "mounted") {
          if (moves.mounted(token) === null) return;
          clearTimeout(timer);
          // the tab may have moved between panes while the window opened
          const now = tabWindowLocation(ctx.store.get(), id);
          if (now) place = now;
          ctx.store.dispatch({ type: "detachTab", id });
        } else if (m.kind === "failed") void abort(m.message);
        else if (m.kind === "return" && moves.isMounted(token)) {
          last = m.tab;
          back(m.tab);
        }
      });
      const spec = windowFor(ctx, t, token);
      child = new WebviewWindow(labelOf(token), spec);
      void child.once("tauri://error", ({ payload }) => void abort(payload));
      void child.once("tauri://destroyed", () => {
        if (moves.isMounted(token)) back(last);
        else void abort("ウィンドウが閉じられました。");
      });
    } catch (error) {
      await abort(error);
    }
  };
  ctx.view.moveTabToWindow = (id) => void move(id);
};

/**
 * The window's side: a bar with "タブに戻す", and the window's close turned into giving the tab back.
 * Without an answer from the main window (it is gone), the window just closes.
 */
export const joinTabWindow = async (token: string, current: () => TabReturn | Promise<TabReturn>) => {
  const me = getCurrentWebviewWindow();
  if (me.label !== labelOf(token) || !/^[0-9a-f]{32}$/.test(token)) return;
  const send = (m: ToMain) => emitTo({ kind: "WebviewWindow", label: "main" }, eventName(token, "main"), m);
  const bar = document.createElement("div");
  bar.className = "tab-window-bar";
  bar.dataset.tauriDragRegion = "";
  bar.innerHTML = `<span class="sp" data-tauri-drag-region></span><button type="button" class="btn small" data-tab-attach>${esc("タブに戻す")}</button>`;
  (document.querySelector("#app > .pwin") ?? document.getElementById("app"))?.prepend(bar);
  let giving = false;
  const giveBack = () => {
    if (giving) return;
    giving = true;
    void (async () => {
      const tab = await current();
      // the main window destroys this window once the tab is back; without it, the window just closes
      const timer = window.setTimeout(() => void me.destroy(), 3000);
      await send({ kind: "return", tab }).catch(() => {
        clearTimeout(timer);
        void me.destroy();
      });
    })().catch(() => void me.destroy());
  };
  bar.querySelector("[data-tab-attach]")!.addEventListener("click", giveBack);
  await me.onCloseRequested((e) => {
    e.preventDefault();
    giveBack();
  });
  await send({ kind: "mounted" });
};
