// A tab in a window of its own (docs/adr/0175). The main window opens the window, waits until it says
// it is ready, and only then takes the tab out (I2). "タブに戻す", or closing the window while the
// main window is open, gives the tab back at its place, or in the current pane when that pane is gone
// (I4). The library keeps its own move (docs/adr/0137). The windows get the same permissions as the
// preview and plot windows they reuse, no more (I5). The diff and the font specimens move the same way; their
// windows ask the main window for their state, the main window's sample texts and the snapshots' sources
// (docs/adr/0196 差分とフォント見本のタブ).
import { emitTo, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow, WebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { Ctx } from "./ctx.ts";
import { esc } from "./esc.ts";
import { withCause } from "./messages.ts";
import { readWorkspaceDiff } from "./difftab/workspace-read.ts";
import { basename } from "./path.ts";
import { allDocs, shownDoc, type Tab } from "./store.ts";
import { createTabMoves, detachKind, tabWindowLocation } from "./tab-window-model.ts";
import { createTabHost, returnActions, returnOf, tabEvent, tabStateOf, type TabReturn, type TabState, type TabToMain } from "./tab-window-state.ts";

export type { TabReturn } from "./tab-window-state.ts";
type ToMain = TabToMain;

const eventName = (token: string, to: "main") => tabEvent(token, to);
const labelOf = (token: string) => `tab-${token}`;
const describe = (error: unknown) => error instanceof Error ? error.message : String(error);
const newToken = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) => part.toString(16).padStart(8, "0")).join("");

/** The window's page for the tab: the preview or the plot window, joined to the move by its token. */
const windowFor = (ctx: Ctx, t: Tab, token: string, st: TabState | null) => {
  const s = ctx.store.get();
  const session = `&session=${encodeURIComponent(token)}`;
  if (st?.kind === "diff") {
    const name = st.snapshot ? basename(st.snapshot.path) : st.workspace ? basename(st.workspace) : "";
    return { url: `index.html?view=diff${session}`, title: `差分 — ${name}`, width: 900, height: 820 };
  }
  if (st?.kind === "font") {
    return { url: `index.html?view=font${session}`, title: `フォント見本 — ${st.font.path ?? basename(st.font.project)}`, width: 900, height: 700 };
  }
  if (t.plot) {
    return { url: `index.html?view=plot&project=${encodeURIComponent(t.plot)}${session}`, title: `プロット — ${basename(t.plot)}`, width: 1300, height: 800 };
  }
  const doc = shownDoc(s);
  const project = (s.previewMode === "pages" && ctx.view.previewedProject?.()) || (doc?.project ?? "");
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
    for (const a of returnActions(ctx.store.get(), back, at)) ctx.store.dispatch(a);
  };

  /** What a diff or font specimen window asks of the main window (docs/adr/0196). */
  const hostFor = (token: string, st: TabState | null) => st && createTabHost({
    state: st,
    send: (m) => void emitTo({ kind: "WebviewWindow", label: labelOf(token) }, tabEvent(token, "tab"), m).catch(() => {}),
    watch: (project, f) => ctx.view.watchFontSample?.(project, f) ?? (() => {}),
    source: async (path) => {
      const doc = allDocs(ctx.store.get()).find((d) => d.path === path);
      if (!doc) return { base: false, text: null };
      const base = await ctx.baseText(doc).catch(() => false as const);
      const now = allDocs(ctx.store.get()).find((d) => d.path === path);
      return { base, text: now ? (ctx.editors.get(path)?.text() ?? now.text) : null };
    },
    open: (path) => void ctx.open([path]),
    // the window may not call Git: the main window reads the moved diff (docs/adr/0276)
    diff: (workspace) => readWorkspaceDiff(workspace),
  });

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
    const st = tabStateOf(t, ctx.store.get().workspace);
    const host = hostFor(token, st);
    // what comes back when the window closes without saying (it crashed)
    let last: TabReturn = st ? returnOf(st) : kind === "plot" ? { kind, project: t.plot! } : { kind: "preview", mode: ctx.store.get().previewMode };
    let child: WebviewWindow | null = null;
    let off: UnlistenFn | null = null;
    let timer = 0;
    const end = () => {
      clearTimeout(timer);
      off?.();
      off = null;
      host?.stop();
    };
    const abort = async (why: unknown) => {
      if (moves.abort(token) === null) return;
      end();
      await child?.destroy().catch(() => {});
      fail(withCause("error[A16004]: タブを別ウィンドウで開けませんでした。タブはそのまま残しています。もう一度「別ウィンドウで開く」を選んでください", describe(why)));
    };
    const back = (tab: TabReturn) => {
      if (moves.closed(token) === null) return;
      end();
      giveBack(tab, place);
      void child?.destroy().catch(() => {});
      void main.setFocus().catch(() => {});
    };
    timer = window.setTimeout(() => void abort("error[A16010]: ウィンドウからの応答がありません。"), 6000);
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
        } else void host?.receive(m);
      });
      const spec = windowFor(ctx, t, token, st);
      child = new WebviewWindow(labelOf(token), spec);
      void child.once("tauri://error", ({ payload }) => void abort(payload));
      void child.once("tauri://destroyed", () => {
        if (moves.isMounted(token)) back(last);
        else void abort("error[A16011]: ウィンドウが閉じられました。");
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
