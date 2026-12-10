// Sheet tabs in windows of their own (docs/adr/0196): the Tauri and DOM sides of both windows. The main window
// keeps the moved tab in its store and owns the text, the saves and the LSP (sheet-host.ts); the sheet window
// shows editors that send the writer's input and take the main window's changes in (sheet-client.ts).
import { emit, emitTo, type UnlistenFn } from "@tauri-apps/api/event";
import { getAllWebviewWindows, getCurrentWebviewWindow, WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { api } from "./api.ts";
import { normalize } from "./config.ts";
import type { At, Ctx } from "./ctx.ts";
import { loadDoc } from "./docs.ts";
import { createEditor, type Editor, type EditorPlugin } from "./ed/editor.ts";
import { charsOf } from "./editor/sizing.ts";
import { esc } from "./esc.ts";
import { withCause } from "./messages.ts";
import { basename, dirname, stem } from "./path.ts";
import { drawPdf } from "./preview/pdf.ts";
import { renderImage } from "./preview/render.ts";
import { createSheetClient } from "./sheet-client.ts";
import { createSheetHost } from "./sheet-host.ts";
import { MAIN_STARTED, sheetEvent, sheetLabel, validToken, type ToMain, type ToWindow, type WindowDoc } from "./sheet-messages.ts";
import type { Change } from "./sheet-sync.ts";
import { windowOfPath, type Doc } from "./store.ts";
import { applyTheme, mountAppearance } from "./theme.ts";
import { canVertical, PROSE } from "./toolbar.ts";
import { confirmDialog } from "./ui/dom.ts";
import { IMAGE_KINDS } from "./workspace.ts";
import { sheetOpenWith } from "./editor/open-with.ts";
import { sheetWindowCtx } from "./editor/sheet-ctx.ts";
import { createTableView } from "./editor/table-view.ts";

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));
const newToken = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) => part.toString(16).padStart(8, "0")).join("");

// ---- the main window ----

/**
 * The main window's side: the menu's move, the messages of every sheet window, and what the main window does
 * for them when it opens a moved sheet, reads one for a dialog, closes, quits or was reloaded.
 * Returns what to run once the kept tabs are restored at launch.
 */
export const mountSheetWindows = (ctx: Ctx) => {
  const main = getCurrentWebviewWindow();
  const listening = new Map<string, UnlistenFn>();
  const destroy = (token: string) => void WebviewWindow.getByLabel(sheetLabel(token)).then((w) => w?.destroy()).catch(() => {});
  const unlisten = (token: string) => {
    listening.get(token)?.();
    listening.delete(token);
  };
  const host = createSheetHost({
    store: ctx.store,
    send: (token, msg) => void emitTo({ kind: "WebviewWindow", label: sheetLabel(token) }, sheetEvent(token, "sheet"), msg).catch(() => {}),
    load: (path) => loadDoc(path, ctx),
    save: async (path) => (await ctx.save([path], { explicit: true })).has(path),
    timers: { set: (f, ms) => window.setTimeout(f, ms), clear: (id) => clearTimeout(id as number) },
    // the caret goes to the sheet in front once its tab is drawn again
    caret: (at) => void (at && (ctx.pendingAt = at)),
    release: (token) => {
      unlisten(token);
      destroy(token);
      void main.setFocus().catch(() => {});
    },
    dpi: () => ctx.config.dpi,
    // the one LSP client of the main window answers for the sheet windows (docs/adr/0196 LSP)
    lsp: (q) => ctx.view.sheetLsp?.answer(q) ?? Promise.resolve(null),
    diagnostics: (path, text) => ctx.view.sheetLsp?.diagnostics(path, text) ?? null,
  });
  ctx.view.diagnosticsChanged = (path) => host.diagnosticsChanged(path);
  const listen = async (token: string) => {
    if (listening.has(token)) return;
    const off = await main.listen<ToMain>(sheetEvent(token, "main"), ({ payload }) => {
      if (payload && typeof payload === "object") void host.receive(token, payload);
    });
    if (listening.has(token)) off();
    else listening.set(token, off);
  };

  const move = async (id: number) => {
    const t = ctx.store.get().panes.flatMap((p) => p.tabs).find((x) => x.id === id);
    if (!t || t.window || !t.open.length) return;
    const token = newToken();
    const marked = () => ctx.store.get().panes.some((p) => p.tabs.some((x) => x.window === token));
    const fail = async (why: unknown) => {
      if (marked()) return;
      host.abort(token);
      unlisten(token);
      destroy(token);
      ctx.notify({ level: "error", sticky: true, message: withCause("タブを別ウィンドウで開けませんでした。タブはそのまま残しています。もう一度「別ウィンドウで開く」を選んでください", describe(why)) });
    };
    host.begin(token, id);
    try {
      await listen(token);
      const name = ctx.titles.get(t.open[0].path) ?? stem(t.open[0].path);
      const child = new WebviewWindow(sheetLabel(token), {
        url: `index.html?view=sheet&session=${token}`,
        title: t.open.length > 1 ? `${name} ほか ${t.open.length - 1} 章` : name,
        width: 760,
        height: 900,
      });
      const timer = window.setTimeout(() => void fail("ウィンドウからの応答がありません。"), 6000);
      void child.once("tauri://error", ({ payload }) => void fail(payload));
      void child.once("tauri://destroyed", () => {
        clearTimeout(timer);
        unlisten(token);
        // gone without giving the tab back: the tab is shown again with the store's text
        if (marked()) host.gone(token);
        else host.abort(token);
      });
    } catch (error) {
      await fail(error);
    }
  };

  ctx.view.moveSheetToWindow = (id) => void move(id);
  ctx.view.showSheetWindow = (path) => {
    const token = windowOfPath(ctx.store.get(), path);
    if (!token) return false;
    host.front(token, path);
    void WebviewWindow.getByLabel(sheetLabel(token)).then((w) => w?.setFocus()).catch(() => {});
    return true;
  };
  ctx.view.readSheet = (path) => host.read(path);
  ctx.view.redrawSheet = (path) => host.redraw(path);
  ctx.view.collectSheets = () => host.collect();
  ctx.view.closeSheetWindows = async () => {
    for (const token of host.windows()) {
      host.gone(token);
      unlisten(token);
      destroy(token);
    }
  };

  /** At launch (and after a reload): the open sheet windows are heard, told, and waited for a second (docs/adr/0196). */
  return async () => {
    const tokens = (await getAllWebviewWindows().catch(() => []))
      .map((w) => w.label)
      .filter((label) => label.startsWith("sheet-"))
      .map((label) => label.slice("sheet-".length))
      .filter(validToken);
    // the restored tabs whose windows are gone are shown at once
    for (const t of ctx.store.get().panes.flatMap((p) => p.tabs))
      if (t.window && !tokens.includes(t.window)) ctx.store.dispatch({ type: "unmarkWindow", token: t.window });
    await Promise.all(tokens.map(listen));
    host.started();
    await emit(MAIN_STARTED).catch(() => {});
  };
};

// ---- the sheet window ----

/** A sheet shown; a PDF keeps the folder it is drawn in and the dpi setting. */
type Shown = { path: string; kind: string; section: HTMLElement; editor: Editor | null; project?: string | null; dpi?: number };

/** The kinds the main window's LSP client completes and hovers in (its server decides which TOML files). */
const LSP_ASSISTED = ["gm", "emet", "toml"];

/** The sheet window: its bar, its editors, and its messages with the main window (docs/adr/0196). */
export const startSheetWindow = async (token: string) => {
  const me = getCurrentWebviewWindow();
  if (me.label !== sheetLabel(token) || !validToken(token)) return;
  const config = normalize(JSON.parse(await api.configLoad().catch(() => "{}")));
  applyTheme(config);
  mountAppearance(config);
  const app = document.getElementById("app")!;
  app.innerHTML = `<div class="pwin sheet-window"><div class="tab-window-bar" data-tauri-drag-region><span class="sheet-window-note muted" data-tauri-drag-region></span><span class="sp" data-tauri-drag-region></span><button type="button" class="btn small" data-sheet-vertical>${esc("縦書き")}</button><button type="button" class="btn small" data-tab-attach>${esc("タブに戻す")}</button></div><div class="tabview sheet-window-body"></div></div>`;
  const body = app.querySelector<HTMLElement>(".sheet-window-body")!;
  const note = app.querySelector<HTMLElement>(".sheet-window-note")!;
  const say = (text: string) => void (note.textContent = text);
  const send = (m: ToMain) => emitTo({ kind: "WebviewWindow", label: "main" }, sheetEvent(token, "main"), m).catch(() => {});
  let shown: Shown[] = [];
  let vertical = false;
  const sheetCtx = sheetWindowCtx(config, () => vertical);
  const { canvasEngineAvailable, createCanvasTrial } = await import("./editor/canvas-trial/host.ts");
  const canvas = { available: canvasEngineAvailable, create: createCanvasTrial };
  let frontPath = "";
  /** Asked to give the tab back, waiting for the main window. */
  let giving = false;

  const shownOf = (path: string) => shown.find((x) => x.path === path);
  const docOf = (d: WindowDoc): Doc => ({ ...d, saved: d.text });

  /** Completion and hover, asked of the main window's LSP client: this window starts none (docs/adr/0196 I1). */
  const lspPlugin = (entry: Shown): EditorPlugin => ({
    complete: async (pos, explicit) => {
      const a = await client.request(entry.path, "complete", pos, explicit);
      return a && typeof a === "object" ? a : null;
    },
    hover: async (pos) => {
      const a = await client.request(entry.path, "hover", pos, false);
      return typeof a === "string" ? a : null;
    },
  });

  const client = createSheetClient((m) => void send(m), {
    show: (docs, focus, caret, isVertical, dpi) => {
      shown.forEach((x) => x.editor?.destroy());
      body.innerHTML = "";
      vertical = isVertical;
      const many = docs.length > 1;
      const host = document.createElement("div");
      host.className = many ? "multi" : "single";
      body.append(host);
      shown = docs.map((d) => {
        const section = document.createElement(many ? "section" : "div");
        section.className = many ? "msec" : "mhost single-host";
        section.innerHTML = many ? `<div class="mhead">${esc(stem(d.path))}<small>${esc(d.path)}</small></div><div class="mhost"></div>` : "";
        host.append(section);
        const at = section.querySelector<HTMLElement>(".mhost") ?? section;
        if (IMAGE_KINDS.includes(d.kind)) {
          const pane = document.createElement("div");
          pane.className = "pbody file-preview";
          at.append(pane);
          void renderImage(pane, d.path);
          return { path: d.path, kind: d.kind, section, editor: null };
        }
        if (d.kind === "pdf") {
          // drawn with the project folder and the dpi setting the main window sent
          const pane = document.createElement("div");
          pane.className = "pbody file-preview";
          at.append(pane);
          const entry: Shown = { path: d.path, kind: d.kind, section, editor: null, project: d.project, dpi };
          drawPdf(pane, entry.path, d.project ?? dirname(entry.path), dpi, (error) => say(String(error)));
          return entry;
        }
        const doc = docOf(d);
        const entry: Shown = { path: d.path, kind: d.kind, section, editor: null };
        const onChange = (text: string) => client.input(entry.path, text);
        const onFocus = () => {
          frontPath = entry.path;
          client.focus(entry.path);
        };
        // csv and tsv in the table, every other text kind in the Canvas editor (docs/adr/0236 9)
        if (sheetOpenWith(d.kind) === "table") {
          entry.editor = createTableView(at, d.kind, d.text, onChange);
          return entry;
        }
        if (canvas.available) {
          entry.editor = canvas.create(at, doc, sheetCtx, charsOf(doc, config.charsOverride), {
            plugins: LSP_ASSISTED.includes(d.kind) ? [lspPlugin(entry)] : [],
            outer: many ? host : undefined,
            sheet: { onChange, onSave: () => client.save(entry.path), onFocus, vertical: vertical && canVertical(d.kind) },
          });
          return entry;
        }
        entry.editor = createEditor({
          parent: at,
          kind: d.kind,
          text: d.text,
          grid: d.grid,
          chars: charsOf(doc, config.charsOverride),
          invisibles: config.showInvisibles,
          vertical: vertical && canVertical(d.kind),
          style: PROSE.includes(d.kind) ? "prose" : "code",
          scroller: many ? host : undefined,
          base: () => Promise.resolve(false),
          plugins: LSP_ASSISTED.includes(d.kind) ? [lspPlugin(entry)] : [],
          // the change made by a change from the main window is no input: the client already has its text
          onChange: (text) => client.input(entry.path, text),
          onSave: () => client.save(entry.path),
          onFocus: () => {
            frontPath = entry.path;
            client.focus(entry.path);
          },
        });
        return entry;
      });
      host.classList.toggle("vertical", vertical && docs.every((d) => canVertical(d.kind)));
      frontPath = docs[focus]?.path ?? docs[0]?.path ?? "";
      const front = shownOf(frontPath);
      front?.section.scrollIntoView({ block: "start" });
      if (caret) front?.editor?.goto(caret.line, caret.col);
      else front?.editor?.focus();
      say("");
    },
    apply: (path, change) => applyTo(shownOf(path)?.editor ?? null, change),
    renamed: (from, to) => {
      const x = shownOf(from);
      if (!x) return;
      x.path = to;
      x.section.querySelector(".mhead")?.replaceChildren(document.createTextNode(stem(to)), Object.assign(document.createElement("small"), { textContent: to }));
      if (frontPath === from) frontPath = to;
    },
    redraw: (path) => {
      const x = shownOf(path);
      const pane = x?.section.querySelector<HTMLElement>(".file-preview");
      if (!x || !pane) return;
      if (x.kind === "pdf") drawPdf(pane, path, x.project ?? dirname(path), x.dpi ?? 0, (error) => say(String(error)));
      else void renderImage(pane, path);
    },
    diagnostics: (path, list) => shownOf(path)?.editor?.setDiagnostics(list),
    front: (path) => {
      const x = shownOf(path);
      if (!x) return;
      frontPath = path;
      x.section.scrollIntoView({ block: "start" });
      x.editor?.focus();
      void me.setFocus().catch(() => {});
    },
    closed: (path) => {
      const x = shownOf(path);
      x?.editor?.destroy();
      x?.section.remove();
      shown = shown.filter((y) => y !== x);
    },
    saved: (path, ok) => say(ok ? `${basename(path)} を保存しました` : `${basename(path)} を保存できませんでした。メインウィンドウの知らせを見てください`),
    frozen: (on) => {
      body.inert = on;
      say(on ? "メインウィンドウが閉じるのを待っています" : "");
    },
    empty: () => void me.destroy(),
  });

  /** A change from the main window put in an editor as one step of its own, the caret moved along. */
  const applyTo = (editor: Editor | null, change: Change) => {
    if (!editor || !change.length) return;
    editor.apply(change, "external");
  };

  // a change from the main window waits while the writer composes text with the IME
  const queue: ToWindow[] = [];
  const pump = () => {
    if (shown.some((x) => x.editor?.composing?.())) return void window.setTimeout(pump, 50);
    while (queue.length) client.receive(queue.shift()!);
    if (giving && !client.settled()) say("メインウィンドウの答えを待っています");
  };
  await me.listen<ToWindow>(sheetEvent(token, "sheet"), ({ payload }) => {
    if (!payload || typeof payload !== "object") return;
    queue.push(payload);
    pump();
  });
  await me.listen(MAIN_STARTED, () => client.mainStarted());

  // "タブに戻す" and the close button: back to the main window once every change is accepted
  const caret = (): At | null => shownOf(frontPath)?.editor?.caret?.() ?? null;
  const giveBack = async () => {
    const main = await WebviewWindow.getByLabel("main").catch(() => null);
    if (!main) {
      // no main window: what it did not accept is lost; the writer chooses
      if (client.settled() || (await confirmDialog("メインウィンドウがないため、まだ受け取られていない入力は失われます。ウィンドウを閉じますか。", "閉じる"))) void me.destroy();
      return;
    }
    giving = true;
    if (!client.settled()) say("メインウィンドウの答えを待っています");
    client.giveBack(caret());
  };
  app.querySelector("[data-tab-attach]")!.addEventListener("click", () => void giveBack());
  app.querySelector("[data-sheet-vertical]")!.addEventListener("click", () => {
    // the writing mode is this window's own; the main window is not told
    vertical = !vertical;
    const host = body.firstElementChild as HTMLElement | null;
    const all = shown.every((x) => canVertical(x.kind));
    host?.classList.toggle("vertical", vertical && all);
    shown.forEach((x) => x.editor?.setVertical(vertical && canVertical(x.kind)));
  });
  await me.onCloseRequested((e) => {
    e.preventDefault();
    void giveBack();
  });
  client.start();
};
