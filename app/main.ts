import { mountVisualRegression } from "./visual-regression-mount.ts";
// Entry of the main window: the settings, the store and the frame drawn from it.
import "./style.css";
import { api } from "./api.ts";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { mountFullscreenMark } from "./window-buttons.ts";
import { normalize, type Config } from "./config.ts";
import { installContextMenus } from "./ui/context-menu.ts";
import { applyTheme, mountAppearance } from "./theme.ts";
import { chooseTheme, THEME_EVENT, themeChoicesHtml } from "./appearance.ts";
import { createUiState, setUiState, uiState } from "./uistate.ts";
import { mountPreview } from "./preview/mount.ts";
import { startPreviewWindow } from "./preview/window.ts";
import { mountPlotFeature, startPlotWindow } from "./plot/mount.ts";
import { mountVariants } from "./variants-panel.ts";
import { mountDictionary } from "./dictionary-panel.ts";
import { emit, listen } from "@tauri-apps/api/event";
import type { Ctx } from "./ctx.ts";
import { allDocs, templateWorkspacePath, workspaceSettings, createStore, initialState, readPreviewMode, type State } from "./store.ts";
import { confirmDialog, toast } from "./ui/dom.ts";
import { notify, notifyError } from "./ui/notices.ts";
import { withCause } from "./messages.ts";
import { finishWrite, mayWrite, mountWatch } from "./watchmount.ts";
import { guardLinks } from "./links.ts";
import { item } from "./ui/settings.ts";
import { debugBuild } from "./build.ts";
import { mountShell, renderRibbon, renderRightSidebarHead, renderStatus, renderToolbar, renderWorkspaceBar, type Shell } from "./ui/shell.ts";
import { openPaths, saveSheets } from "./docs.ts";
import { mountTree, reloadTree, treeReloaded } from "./ui/tree.ts";
import { openBeforeTree } from "./tree-load.ts";
import { readTitleOnSave } from "./savedtitles.ts";
import { mountTools } from "./tools.ts";
import { gitFailure, gitOperation } from "./git-ipc.ts";
import { mountAssistantSettings } from "./assistant/models.ts";
import { mountEditors } from "./editor/host.ts";
import { mountJson } from "./jsonfeature.ts";
import { kindViewsOf } from "./editor/table-view.ts";
import { DELIMITED_UNAVAILABLE, initializeDelimitedCodec } from "./csv.ts";
import { canvasEngineBytes } from "./editor/canvas-trial/engine-binary.ts";
import { mountCommands } from "./palette.ts";
import { cleanKeyBindings, mountKeybind } from "./keybind.ts";
import { mountToolbarSettings } from "./toolbar-settings.ts";
import { mountBookmarks } from "./bookmarkpanel.ts";
import { mountQuickOpen } from "./quickopenmount.ts";
import { mountWikilinks } from "./wikilinkmount.ts";
import { mountKeywords } from "./keywordpanel.ts";
import { mountProofread } from "./proofreadmount.ts";
import { mountPanini } from "./paninimount.ts";
import { mountComposition } from "./compositionmount.ts";
import { mountTrash } from "./trashpanel.ts";
import { mountRecent, reopenLast } from "./recentpanel.ts";
import { keepTabs, restoreTabs } from "./tabsui.ts";
import { mountLsp, mountLspMetaPointer } from "./lsp/mount.ts";
import { mountAttach } from "./attach.ts";
import { mountLibrary } from "./libpanel.ts";
import { mountStylePanel } from "./stylepanel.ts";
import { mountRegexPanel } from "./regex/inspector-panel.ts";
import { mountLibraryWindow, startLibraryWindow } from "./library-window.ts";
import { mountTabWindows } from "./tab-window.ts";
import { mountSheetWindows, startSheetWindow } from "./sheet-window.ts";
import { startTabStateWindow } from "./tab-window-views.ts";
import { mountFontPanel } from "./fontpanel.ts";
import { mountDragOut } from "./dragout.ts";
import { mountDiagnostics } from "./diag/mount.ts";
import { mountRedlines } from "./redlinepanel.ts";
import { mountSearch } from "./searchpanel.ts";
import { redrawsBottomPanel } from "./problems.ts";
import { redrawsPreviewTab } from "./preview/tab.ts";
import { mountBottomPanel } from "./problemsmount.ts";
import { mountAssistant } from "./assistant/mount.ts";
import { mountProjectBuild } from "./projectbuildmount.ts";
import { mountExportStates } from "./exportstatesmount.ts";
import { mountMigrate } from "./migratemount.ts";
import { mountCover } from "./covermount.ts";
import { mountMdConvert } from "./mdconvert.ts";
import { mountEmetWasm } from "./emet-wasm-mount.ts";
import { mountPlugins } from "./plugins/mount.ts";
import { currentBranch, mountGit } from "./gitpanel.ts";
import { mountDiffTab } from "./difftab/mount.ts";
import { rel } from "./path.ts";
import { announceCrashRecovery } from "./crash-notice.ts";
import { startHeartbeat } from "./heartbeat.ts";
import { reloadMain } from "./reload-main.ts";
import { modalDialog } from "./difftab/modal.ts";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

/** The parts of the state kept between launches, in config.json's `ui` (docs/adr/0004). */
const KEPT = ["sidebarPanel", "showSidebar", "rightSidebarPanel", "showRightSidebar", "previewMode", "vertical", "expanded", "workspace"] as const;
const keep = (s: State) => uiState().merge(Object.fromEntries(KEPT.map((k) => [k, s[k]])));
// previewMode other than "plain" and "pages" ("none" included) is read as "plain" (docs/adr/0087)
const kept = (ui: Record<string, unknown>): Partial<State> => ({ ...Object.fromEntries(KEPT.filter((k) => k in ui).map((k) => [k, ui[k]])), previewMode: readPreviewMode(ui.previewMode) });

const start = async () => {
  const config = normalize(JSON.parse(await api.configLoad().catch(() => "{}")));
  applyTheme(config);
  // a drawing coloured by the theme (a Mermaid figure) is drawn again; the frame is drawn later
  let redrawThemed = () => {};
  const look = mountAppearance(config, () => redrawThemed());
  // the kept state is written a moment after it changes, and only when it changed
  let uiTimer = 0;
  let uiLast = JSON.stringify(config.ui);
  setUiState(
    createUiState(config.ui, (ui) => {
      config.ui = ui;
      clearTimeout(uiTimer);
      uiTimer = window.setTimeout(() => {
        const now = JSON.stringify(ui);
        if (now === uiLast) return;
        uiLast = now;
        void api.configSave(JSON.stringify(config, null, 2));
      }, 500);
    }),
  );
  // the preview and plot windows send their part (their zooms)
  void listen<Record<string, unknown>>("aleph:ui", (e) => uiState().merge(e.payload));
  const restored = kept(config.ui);
  if (restored.workspace && restored.workspace === templateWorkspacePath(config.libraryDir)
      && await api.prepareTemplateWorkspace().catch(() => null) !== restored.workspace) restored.workspace = null;
  const store = createStore({ ...initialState(), ...restored });
  store.dispatch(workspaceSettings(config));

  const titles = new Map<string, string>();
  // the tree reads titles into ctx.titles; the toolbar shares the same map
  let shell: Shell;
  const ctx: Ctx = {
    store,
    config,
    saveConfig: async () => {
      Object.assign(config, normalize(config));
      await api.configSave(JSON.stringify(config, null, 2));
      applyTheme(config);
      const next = workspaceSettings(config);
      const cur = store.get();
      if (
        cur.templateWorkspace !== next.templateWorkspace ||
        cur.workspaces.length !== next.workspaces.length ||
        cur.workspaces.some((w, i) => w !== next.workspaces[i])
      ) {
        store.dispatch(next);
      }
    },
    toast,
    notify,
    sidebar: {},
    rightSidebar: {},
    status: [],
    statusActions: {},
    gitChanged: [],
    settings: [],
    commands: [],
    findSheets: null,
    view: {},
    open: (paths, at, opts) => openPaths(ctx, paths, at, opts),
    openers: [],
    pendingAt: null,
    decor: [],
    titles,
    debug: await debugBuild(),
    projects: [],
    beforeRename: [],
    onRename: [],
    onNewProject: [],
    editors: new Map(),
    editorPlugins: [],
    sheetChecks: [],
    canvasMetaPointer: [],
    kindViews: kindViewsOf(),
    save: (paths, opts) => saveSheets(ctx, paths, opts, async (doc, text) => {
      if (ctx.moveLocked?.(doc.path) || !(await mayWrite(ctx, doc, !!opts?.explicit)) || ctx.moveLocked?.(doc.path)) return false;
      await api.writeText(doc.path, text);
      finishWrite(doc.path);
      return true;
    }),
    baseText: async (d) => {
      if (!d.workspace) return false;
      const path = d.workspace === "/" ? d.path.slice(1) : rel(d.workspace, d.path);
      try {
        const result = await gitOperation(d.workspace, "head", { path });
        if (result.kind === "notRepository") return false;
        return result.kind === "text" ? result.text : null;
      } catch (error) {
        const reason = gitFailure(error).message;
        notify({ level: "warning", key: `git-head:${d.path}:${reason}`, message: withCause(`warning[A17007]: ${path} の比較元を Git から読めないため、変わった行を示せません。Git パネルでリポジトリの状態を確かめてください`, reason) });
        return false;
      }
    },
    // before the frame is drawn there is nothing to redraw (the daily commit may finish first)
    refresh: (what = ["sidebar", "rightSidebar", "status", "previewTab"]) => void (shell && draw(store.get(), store.get(), what)),
  };

  ctx.settings.push({
    id: "general",
    label: "一般",
    group: "オプション",
    render: (c) =>
      item(
        "外観",
        "OS に合わせるか、固定するか",
        themeChoicesHtml(c.config.theme),
      ),
    onClick: async (el, c) => {
      const t = el.closest<HTMLElement>("[data-theme]")?.dataset.theme;
      if (!t) return false;
      // every window is told only after the save; a failed save keeps the theme saved before (docs/adr/0099)
      const r = await chooseTheme(c.config, t as Config["theme"], () => c.saveConfig(), async (theme) => {
        look.receive({ theme });
        await emit(THEME_EVENT, { theme });
      });
      if (!r.ok) notifyError(withCause("error[A17006]: 外観を保存できませんでした。~/Library/Application Support に書けるかと空き容量を確かめてから、もう一度外観を選んでください", r.error));
      return true;
    },
  });

  redrawThemed = () => ctx.refresh(["previewTab"]);

  let cleanupEditorArea: (() => void) | void;
  const draw = (s: State, prev: State | null, what: string[] = []) => {
    const changed = (k: keyof State) => !prev || prev[k] !== s[k];
    renderRibbon(document.body, s, ctx);
    shell.sidebarEl.classList.toggle("hidden", !s.showSidebar);
    if (changed("workspace")) renderWorkspaceBar(document.body, s, currentBranch());
    renderToolbar(document.body, s, ctx, titles);
    renderRightSidebarHead(shell, s);
    if (what.includes("sidebar") || changed("sidebarPanel") || changed("workspace") || changed("showSidebar") || changed("expanded") || changed("selected") || changed("open") && !prev)
      void ctx.sidebar[s.sidebarPanel]?.render(shell.sidebarBody, ctx);
    if (what.includes("rightSidebar") || changed("rightSidebarPanel") || changed("focus") || changed("open") || changed("followed") || changed("showRightSidebar"))
      if (s.showRightSidebar) void ctx.rightSidebar[s.rightSidebarPanel]?.render(shell.rightSidebarBody, ctx);
    // the panes and tabs follow the store themselves (docs/adr/0024); made again only when asked
    if (what.includes("editorArea") || !prev) {
      cleanupEditorArea?.();
      shell.editorAreaBody.innerHTML = "";
      cleanupEditorArea = ctx.view.editorArea?.(shell.editorAreaBody, ctx);
    }
    // the preview tab, drawn only while it is shown in its pane (docs/adr/0087); the panes draw it when it is selected
    if (redrawsPreviewTab(prev, s, what)) {
      const tab = document.querySelector<HTMLElement>(".tabview.preview-tab:not([hidden])");
      if (tab) ctx.view.previewTab?.(tab.querySelector<HTMLElement>(".phead")!, tab.querySelector<HTMLElement>(".pbody")!, ctx);
    }
    if (redrawsBottomPanel(prev, s, what)) ctx.view.bottomPanel?.(shell.bottomPanelEl, ctx);
    renderStatus(shell, s, ctx);
    keep(s);
  };

  mountTree(ctx);
  mountTools(ctx);
  mountAssistantSettings(ctx);
  mountEditors(ctx);
  mountBottomPanel(ctx); // before the LSP: the counts sit left of its state in the status bar
  mountAssistant(ctx);
  mountLsp(ctx);
  mountJson(ctx);
  mountDiagnostics(ctx);
  mountRedlines(ctx); // lint and preflight sit beside the LSP in the status bar
  mountExportStates(ctx);
  mountProjectBuild(ctx); // after lint and preflight: its status item sits right of them (docs/adr/0058)
  mountMigrate(ctx);
  mountPreview(ctx);
  treeReloaded.push((c) => c.view.previewProjectsRead?.());
  mountGit(ctx);
  // the Window menu's 画面を再読み込み: save, write the kept tabs, then reload this page once (docs/adr/0135)
  const reload = reloadMain({
    dirty: () => allDocs(store.get()).some((d) => (ctx.editors.get(d.path)?.text() ?? d.text) !== d.saved),
    ask: () => modalDialog(store, {
      title: "画面を再読み込み",
      message: ["保存していない変更があります。保存してから画面を再読み込みしますか。"],
      buttons: [{ label: "キャンセル", value: false }, { label: "保存して再読み込み", value: true, primary: true }],
      cancel: false,
    }),
    save: async () => void (await ctx.save()),
    writeUi: async () => {
      clearTimeout(uiTimer);
      uiLast = JSON.stringify(config.ui);
      await api.configSave(JSON.stringify(config, null, 2));
    },
    reload: () => location.reload(),
  });
  void getCurrentWebviewWindow().listen("aleph:reload", () => void reload());
  mountDiffTab(ctx);
  mountWatch(ctx);
  void mountFullscreenMark(getCurrentWindow(), document.documentElement).catch(() => {});
  mountPlotFeature(ctx);
  mountVariants(ctx);
  mountDictionary();
  mountAttach(ctx);
  mountLibraryWindow(ctx);
  mountTabWindows(ctx);
  const sheetWindowsStarted = mountSheetWindows(ctx);
  mountLibrary(ctx);
  mountStylePanel(ctx);
  mountRegexPanel(ctx);
  mountFontPanel(ctx);
  mountDragOut(ctx);
  mountSearch(ctx);
  mountMdConvert(ctx);
  mountEmetWasm(ctx);
  mountCover(ctx);
  mountBookmarks(ctx);
  mountRecent(ctx);
  mountQuickOpen(ctx);
  mountWikilinks(ctx);
  // the LSP's ⌘-press after the Wiki links' (docs/adr/0277)
  mountLspMetaPointer(ctx);
  mountKeywords(ctx);
  mountProofread(ctx);
  mountPanini(ctx);
  mountComposition(ctx);
  mountTrash(ctx);
  // last: the built-in commands, the settings sections as commands, and the window's keys (docs/adr/0023)
  mountKeybind(ctx);
  mountToolbarSettings(ctx);
  mountVisualRegression(ctx);
  mountCommands(ctx);
  cleanKeyBindings(ctx);
  // a file to open, sent by another window (the plot window)
  void listen<{ path: string }>("aleph:open", (e) => void ctx.open([e.payload.path]));
  // a workspace opened drops the tree shown and reads its own (docs/adr/0186)
  store.subscribe((s, prev) => {
    if (s.workspace !== prev.workspace) void reloadTree(ctx, { opening: true }).then(() => ctx.refresh(["sidebar"]));
  });
  // a saved sheet's title is read again from what was saved; drawn again only when it changed (docs/adr/0079)
  store.subscribe((s, prev, a) =>
    void readTitleOnSave(s, prev, a, ctx.titles, {
      redraw: () => ctx.refresh(["sidebar"]),
      reloaded: async () => {
        for (const f of treeReloaded) await f(ctx);
      },
    }),
  );

  // the frame is drawn without waiting for the tree, which shows a loading mark while it is slow (docs/adr/0186)
  await openBeforeTree(() => reloadTree(ctx, { opening: true }), () => {
    // the ribbon's plot runs view.plot, which checks plot.csv again first (docs/adr/0098)
    shell = mountShell(document.getElementById("app")!, ctx);
    store.subscribe((s, prev) => draw(s, prev));
    draw(store.get(), null);
  });
  // the tabs of the last launch, or else the newest recent sheet
  // the sheet windows still open (the main window was reloaded) are heard and register again (docs/adr/0196)
  void restoreTabs(ctx).then((done) => (done ? undefined : reopenLast(ctx))).then(() => sheetWindowsStarted()).then(() => {
  });
  keepTabs(ctx);
  // plugins load last: a slow or failing one does not hold up the window
  void mountPlugins(ctx);
};

// links never move a window; http(s) opens in the browser after asking (docs/adr/0044)
installContextMenus();
guardLinks((url) => api.openUrl(url).catch((e) => void notifyError(String(e))), confirmDialog);
// every window: one notice when it was reloaded after its webview crashed (docs/adr/0187)
void announceCrashRecovery(api.webviewCrashed, (message) => notifyError(message));
// every window: a heartbeat at once, every five seconds, and when it becomes visible (docs/adr/0226)
startHeartbeat(api.webviewHeartbeat, {
  every: (beat, ms) => void setInterval(beat, ms),
  onVisibilityChange: (changed) => document.addEventListener("visibilitychange", changed),
  visibility: () => document.visibilityState,
});
const view = new URLSearchParams(location.search).get("view");
const session = new URLSearchParams(location.search).get("session") ?? "";
const startWithDelimitedCodec = async (open: () => Promise<void>) => {
  await initializeDelimitedCodec(canvasEngineBytes).catch(() => notifyError(DELIMITED_UNAVAILABLE));
  await open();
};
if (view === "plot") void startWithDelimitedCodec(() => startPlotWindow(new URLSearchParams(location.search).get("project") ?? "", session));
else if (view === "pages" || view === "plain") void startPreviewWindow(view, new URLSearchParams(location.search).get("project") ?? "", new URLSearchParams(location.search).get("workspace") ?? "", session);
else if (view === "library") void startLibraryWindow(session);
else if (view === "sheet") void startWithDelimitedCodec(() => startSheetWindow(session));
else if (view === "diff" || view === "font") void startTabStateWindow(view, session);
else void startWithDelimitedCodec(start);
