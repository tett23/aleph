// ADR 0137: the library has one presentation, with a private handoff.
import "./library-window.css";
import { emitTo, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow, WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { api } from "./api.ts";
import { addCommands } from "./commands.ts";
import { adopt, normalize } from "./config.ts";
import type { Ctx, LibraryFontRequest } from "./ctx.ts";
import { createFirstLibraryPrompt } from "./library-first-open.ts";
import { createLibraryHandoff } from "./library-window-state.ts";
import { initialLibraryViewState, mountLibraryView, type LibraryViewState } from "./library-view.ts";
import { withCause } from "./messages.ts";
import { findLibraryTab, workspaceSettings } from "./store.ts";
import { applyTheme, mountAppearance } from "./theme.ts";
import { reloadTree } from "./ui/tree.ts";

const LABEL = "library";
const eventName = (token: string, direction: "main" | "library") => `aleph:library:${token}:${direction}`;
const send = <Payload,>(to: "main" | typeof LABEL, token: string, content: Payload) =>
  emitTo({ kind: "WebviewWindow", label: to }, eventName(token, to), content);
const describe = (error: unknown) => error instanceof Error ? error.message : String(error);
type ToMain =
  | { kind: "ready" | "mounted" | "pluginReload" | "assetsChanged" | "openTemplateWorkspace" }
  | { kind: "state" | "return"; state: LibraryViewState }
  | { kind: "open"; path: string }
  | { kind: "font" | "sample"; font: LibraryFontRequest }
  | { kind: "openSheets"; request: number }
  | { kind: "failed"; message: string };
type ToLibrary = { kind: "init"; state: LibraryViewState }
  | { kind: "filter"; scope?: string; assetKind?: LibraryViewState["kind"] }
  | { kind: "openSheets"; request: number; paths: string[] }
  | { kind: "failed"; message: string };
type Mount = ReturnType<typeof mountLibraryView>;

export const mountLibraryWindow = (ctx: Ctx) => {
  const main = getCurrentWebviewWindow();
  const promptOnFirstOpen = createFirstLibraryPrompt(api.libraryNeedsSharedFolder);
  const info = (message: string) => void ctx.notify({ message, level: "error", sticky: true });
  let tab: Mount | null = null;
  let tabRoot: HTMLElement | null = null;
  let busy = false;
  let saved = initialLibraryViewState();
  let win: WebviewWindow | null = null;
  let position: ReturnType<typeof findLibraryTab> = null;
  const fromLibrary = createLibraryHandoff<LibraryViewState>({
    didDetach: () => {
      position = findLibraryTab(ctx.store.get()) ?? position;
      ctx.store.dispatch({ type: "hideLibrary" });
    },
    didReturn: (state) => {
      saved = state;
      ctx.store.dispatch({ type: "showLibrary", location: position ?? undefined });
    },
  });

  const assetsChanged = () => {
    void api.configLoad().then((written) => {
      const libraryDir = ctx.config.libraryDir;
      adopt(ctx.config, written);
      if (ctx.config.libraryDir !== libraryDir) {
        ctx.store.dispatch(workspaceSettings(ctx.config));
      }
      return reloadTree(ctx);
    }).then(() => ctx.refresh(["sidebar", "rightSidebar"])).catch((error) => info(describe(error)));
  };
  /** The sheets open in this window's tabs, which a template must not hold when it is trashed (ADR 0173). */
  const openSheets = () => ctx.store.get().panes.flatMap((pane) => pane.tabs.flatMap((t) => t.open.map((doc) => doc.path)));
  const pluginReload = async () => {
    ctx.config.disabledPlugins = normalize(JSON.parse(await api.configLoad())).disabledPlugins;
    ctx.view.reloadPlugins?.();
  };
  const openFile = async (path: string) => {
    await ctx.open([path], undefined, { newTab: true });
    await main.setFocus();
  };
  ctx.view.openTemplateWorkspace = () => {
    void (async () => {
      const path = await api.prepareTemplateWorkspace();
      if (ctx.store.get().templateWorkspace !== path) {
        adopt(ctx.config, await api.configLoad());
        ctx.store.dispatch(workspaceSettings(ctx.config));
      }
      if (ctx.store.get().templateWorkspace !== path) return;
      if (ctx.store.get().workspace === path) ctx.store.dispatch({ type: "hideLibrary" });
      else ctx.store.dispatch({ type: "openTemplateWorkspace", path });
      const state = ctx.store.get();
      if (state.sidebarPanel !== "files" || !state.showSidebar) ctx.store.dispatch({ type: "sidebarPanel", panel: "files" });
      await main.setFocus();
    })().catch((error) => info(describe(error)));
  };
  const openFont = (font: LibraryFontRequest) => {
    ctx.view.openLibraryFont?.(font);
    void main.setFocus().catch((error) => info(describe(error)));
  };
  const detach = async () => {
    if (!tab || busy || fromLibrary.active) return;
    const token = Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) => part.toString(16).padStart(8, "0")).join("");
    const initial = tab.snapshot();
    if (!fromLibrary.begin(token, initial)) return;
    position = findLibraryTab(ctx.store.get());
    if (tabRoot) tabRoot.inert = true;
    let child: WebviewWindow | null = null;
    let cleanup: UnlistenFn | null = null;
    let returning = false;
    const release = () => {
      clearTimeout(timeout);
      cleanup?.();
      cleanup = null;
      if (win === child) win = null;
    };
    const fail = async (error: unknown) => {
      if (!fromLibrary.abort(token)) return;
      release();
      if (tabRoot) tabRoot.inert = false;
      await child?.destroy().catch(() => {});
      info(withCause("error[A07181]: ライブラリを別ウィンドウで開けませんでした。もう一度「別ウィンドウで開く」を押してください", describe(error)));
    };
    const timeout = window.setTimeout(() => void fail("error[A07182]: ウィンドウからの応答がありません。"), 6000);
    const returned = (state: LibraryViewState) => {
      if (!fromLibrary.update(token, state) || returning) return;
      returning = true;
      void (async () => {
        try {
          await child?.destroy();
          release();
          fromLibrary.closed(token);
          void main.setFocus().catch((error) => info(describe(error)));
        } catch (error) {
          returning = false;
          await send(LABEL, token, { kind: "failed", message: describe(error) } satisfies ToLibrary).catch(() => {});
        }
      })();
    };
    try {
      cleanup = await main.listen<ToMain>(eventName(token, "main"), ({ payload: message }) => {
        if (fromLibrary.active !== token || typeof message !== "object" || !message) return;
        if (message.kind === "ready") {
          void send(LABEL, token, { kind: "init", state: initial } satisfies ToLibrary).catch(fail);
        } else if (message.kind === "mounted" && !fromLibrary.detached) {
          void child?.show().then(() => {
            if (!fromLibrary.mounted(token)) return;
            clearTimeout(timeout);
            void child?.setFocus().catch((error) => info(describe(error)));
          }, fail);
        } else if (message.kind === "failed") {
          void fail(message.message);
        } else if (fromLibrary.detached) {
          if (message.kind === "state") fromLibrary.update(token, message.state);
          else if (message.kind === "return") returned(message.state);
          else if (message.kind === "open" && typeof message.path === "string") void openFile(message.path).catch((error) => info(describe(error)));
          else if (message.kind === "font") openFont(message.font);
          else if (message.kind === "sample") ctx.view.updateLibraryFont?.(message.font);
          else if (message.kind === "assetsChanged") assetsChanged();
          else if (message.kind === "openTemplateWorkspace") ctx.view.openTemplateWorkspace?.();
          else if (message.kind === "pluginReload") void pluginReload().catch((error) => info(describe(error)));
          else if (message.kind === "openSheets") void send(LABEL, token, { kind: "openSheets", request: message.request, paths: openSheets() } satisfies ToLibrary).catch((error) => info(describe(error)));
        }
      });
      if (fromLibrary.active !== token) return void release();
      child = new WebviewWindow(LABEL, {
        url: `index.html?view=library&session=${encodeURIComponent(token)}`,
        title: "ライブラリ — Aleph",
        width: 1120,
        height: 810,
        minWidth: 720,
        minHeight: 560,
        visible: false,
      });
      win = child;
      void child.once("tauri://error", ({ payload }) => void fail(payload));
      void child.once("tauri://destroyed", () => {
        if (returning) return;
        if (fromLibrary.detached) {
          release();
          fromLibrary.closed(token);
        } else void fail("error[A07183]: ウィンドウが閉じられました。");
      });
    } catch (error) {
      await fail(error);
    }
  };

  ctx.view.libraryTab = (root) => {
    const mounted = mountLibraryView(root, {
      initial: saved,
      onDetach: () => void detach(),
      promptOnFirstOpen,
      onOpenTemplateWorkspace: ctx.view.openTemplateWorkspace,
      onOpenFile: (path) => void openFile(path).catch((error) => info(describe(error))),
      onFontSpecimen: openFont,
      onSampleChange: (font) => ctx.view.updateLibraryFont?.(font),
      onBusy: (state) => { busy = state; },
      onPluginReload: () => void pluginReload().catch((error) => info(describe(error))),
      onAssetsChanged: assetsChanged,
      openSheets: async () => openSheets(),
    });
    tab = mounted;
    tabRoot = root;
    return () => {
      if (tab === mounted) {
        saved = mounted.snapshot();
        tab = null;
        tabRoot = null;
        busy = false;
      }
      mounted.destroy();
    };
  };
  ctx.view.canCloseLibrary = () => !busy && !fromLibrary.active;
  ctx.view.detachLibrary = () => void detach();
  ctx.view.openLibrary = (scope, assetKind) => {
    if (fromLibrary.active) {
      if (fromLibrary.detached && win) {
        if (scope || assetKind) void send(LABEL, fromLibrary.active, { kind: "filter", scope, assetKind } satisfies ToLibrary).catch((error) => info(describe(error)));
        const library = win;
        void library.unminimize().then(() => library.setFocus()).catch((error) => info(describe(error)));
      }
      return;
    }
    if ((scope || assetKind) && !busy) {
      const previous = tab?.snapshot() ?? saved;
      const state = { ...previous, scope: scope ?? previous.scope, kind: assetKind ?? previous.kind };
      saved = state;
      tab?.restore(state);
    }
    ctx.store.dispatch({ type: "showLibrary" });
  };
  addCommands(ctx.commands, {
    id: "view.library",
    label: "ライブラリを開く",
    icon: "library-big",
    menu: true,
    when: () => true,
    run: () => ctx.view.openLibrary?.(),
  });
  void main.listen("aleph:library-open", () => ctx.view.openLibrary?.()).catch((error) => info(describe(error)));
};

export const startLibraryWindow = async (token: string) => {
  const current = getCurrentWebviewWindow();
  if (current.label !== LABEL || !/^[0-9a-f]{32}$/.test(token)) return;
  const app = document.getElementById("app")!;
  const container = document.createElement("div");
  container.className = "library-window-content";
  app.append(container);
  const config = normalize(JSON.parse(await api.configLoad().catch(() => "{}")));
  applyTheme(config);
  mountAppearance(config);
  const sendMain = (message: ToMain) => send("main", token, message);
  const showError = (message: string) => {
    container.querySelector(".library-window-error")?.remove();
    const line = document.createElement("p");
    line.className = "error library-window-error";
    line.textContent = message;
    container.prepend(line);
  };
  let view: Mount | null = null;
  let pending = false;
  let busy = false;
  let changeTimer = 0;
  const notifyMain = (message: ToMain) => void sendMain(message).catch((error) => showError(describe(error)));
  // The main window holds the tabs; it answers which sheets are open (ADR 0173).
  let sheetRequest = 0;
  const sheetAnswers = new Map<number, (paths: string[]) => void>();
  const openSheets = () => new Promise<string[]>((resolve, reject) => {
    const request = ++sheetRequest;
    const timer = window.setTimeout(() => {
      sheetAnswers.delete(request);
      reject(new Error("error[A07153]: メインウィンドウから開いているタブを確かめられませんでした。メインウィンドウを開いてから、もう一度選んでください。"));
    }, 3000);
    sheetAnswers.set(request, (paths) => { clearTimeout(timer); resolve(paths); });
    void sendMain({ kind: "openSheets", request }).catch((error) => {
      clearTimeout(timer);
      sheetAnswers.delete(request);
      reject(error);
    });
  });
  const attach = () => {
    if (!view || busy || pending) return;
    pending = true;
    clearTimeout(changeTimer);
    container.inert = true;
    const state = view.snapshot();
    void WebviewWindow.getByLabel("main").then((main) => main ? sendMain({ kind: "return", state }) : current.destroy()).catch((error) => {
      container.inert = false;
      pending = false;
      showError(describe(error));
    });
  };
  await current.onCloseRequested((event) => {
    if (!view) return;
    event.preventDefault();
    attach();
  });
  await current.listen<ToLibrary>(eventName(token, "library"), ({ payload: message }) => {
    if (message.kind === "init" && !view) {
      try {
        view = mountLibraryView(container, {
          initial: message.state,
          onAttach: attach,
          onOpenTemplateWorkspace: () => notifyMain({ kind: "openTemplateWorkspace" }),
          onBusy: (state) => { busy = state; },
          onChange: () => {
            clearTimeout(changeTimer);
            changeTimer = window.setTimeout(() => {
              if (view && !pending) notifyMain({ kind: "state", state: view.snapshot() });
            }, 150);
          },
          onOpenFile: (path) => notifyMain({ kind: "open", path }),
          onFontSpecimen: (font) => notifyMain({ kind: "font", font }),
          onSampleChange: (font) => notifyMain({ kind: "sample", font }),
          onPluginReload: () => notifyMain({ kind: "pluginReload" }),
          onAssetsChanged: () => notifyMain({ kind: "assetsChanged" }),
          openSheets,
        });
        notifyMain({ kind: "mounted" });
      } catch (error) {
        notifyMain({ kind: "failed", message: describe(error) });
      }
    } else if (message.kind === "openSheets") {
      const answer = sheetAnswers.get(message.request);
      sheetAnswers.delete(message.request);
      answer?.(Array.isArray(message.paths) ? message.paths.filter((path) => typeof path === "string") : []);
    } else if (message.kind === "filter" && view && !busy && !pending) {
      const previous = view.snapshot();
      view.restore({ ...previous, scope: message.scope ?? previous.scope, kind: message.assetKind ?? previous.kind });
    } else if (message.kind === "failed") {
      container.inert = false;
      pending = false;
      showError(message.message);
    }
  });
  await sendMain({ kind: "ready" });
};
