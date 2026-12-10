import { contextActionsAt, contextSymbolsAt } from "../lsp/mount.ts";
import { api } from "../api.ts";
// The editors of the open sheets (docs/adr/0006, docs/adr/0019): how each is made,
// the status bar's grid and caret, and the editor settings. The panes and tabs
// that hold them are in panes.ts (docs/adr/0024).
import { addCommands } from "../commands.ts";
import type { Ctx } from "../ctx.ts";
import { createEditor } from "../ed/editor.ts";
import type { Editor } from "./types.ts";
import { applyTo, targetOf } from "../composition.ts";
import { watchComposition } from "../compositionmount.ts";
import { attachPasteImage } from "../pasteimagemount.ts";
import { dispatchKey, keyContextChanged } from "../keybind.ts";
import { markdownHook } from "../preview/render.ts";
import { allDocs, type Doc, shownDoc } from "../store.ts";
import { canVertical, PROSE } from "../toolbar.ts";
import { canvasEnabled, rendererItem, useCanvasTrial } from "./canvas-trial/availability.ts";
import { mountPanes, refreshFormatToolbars } from "./panes.ts";
import { item, toggle } from "../ui/settings.ts";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { charsOf } from "./sizing.ts";
import { editorPath, startSheetChecks } from "../sheet-checks.ts";
import { variantsMenuItem } from "../variants-panel.ts";
import { placeItems } from "../ui/place-menus.ts";
import { withUserSection } from "../ui/user-menus.ts";

/** The characters per line for a sheet: the setting, or style.toml's; code is wide. */
export { charsOf } from "./sizing.ts";

let canvasTrial: Factory | undefined;
type Factory = typeof import("./canvas-trial/host.ts").createCanvasTrial;
let trialLauncher = false;
export const enableCanvasTrial = (factory: Factory, canvasDefault: boolean) => {
  canvasTrial = factory;
  trialLauncher = canvasDefault;
};

let benchmarkPath: string | undefined;
let benchmarkMode: "legacy" | "canvas" = "canvas";
export function setCanvasBenchmarkEditor(path: string | undefined, mode: "legacy" | "canvas" = "canvas") {
  benchmarkPath = path;
  benchmarkMode = mode;
}

const editorFor = (el: HTMLElement, doc: Doc, ctx: Ctx, _index: number, scroller: HTMLElement | undefined): Editor => {
  const kindView = ctx.kindViews[doc.kind];
  if (kindView) return kindView(el, doc, ctx);
  const canvas = benchmarkPath === doc.path ? benchmarkMode === "canvas" : canvasEnabled(!!canvasTrial, trialLauncher, ctx.config.editorRenderer);
  if (canvasTrial && useCanvasTrial(canvas, doc.kind, !!scroller)) {
    return canvasTrial(el, doc, ctx, charsOf(doc, ctx.config.charsOverride), { outer: scroller });
  }
  let self: Editor | null = null;
  const made = createEditor({
    parent: el,
    kind: doc.kind,
    text: doc.text,
    grid: doc.grid,
    chars: charsOf(doc, ctx.config.charsOverride),
    invisibles: ctx.config.showInvisibles,
    vertical: ctx.store.get().vertical && canVertical(doc.kind),
    style: PROSE.includes(doc.kind) ? "prose" : "code",
    scroller,
    base: () => ctx.baseText(doc),
    // the 係り受け of panini's P02005 in the hovers (docs/adr/0235)
    paniniDeps: api.paniniDeps,
    onOpenDiff: (snapshot) => {
      const { path, workspace } = doc;
      ctx.store.dispatch({ type: "showDiff", snapshot: { ...snapshot, path, workspace } });
    },
    onChange: (text) => ctx.store.dispatch({ type: "edit", path: doc.path, text }),
    onSave: () => void ctx.save([doc.path], { explicit: true }),
    // an editor in another tab or pane takes the selection there
    onFocus: () => {
      // by the editor itself: a rename changes the sheet's path
      const path = [...ctx.editors.entries()].find(([, e]) => e === self)?.[0];
      if (path) ctx.store.dispatch({ type: "focusDoc", path });
    },
    onCaret: () => ctx.refresh(["status"]),
    onCompletionChange: () => keyContextChanged(ctx),
    onDiagnostics: () => ctx.refresh(["bottomPanel", "status"]),
    contextActions: (text, from, to) => contextActionsAt(ctx, doc.path, text, from, to),
    contextSymbols: (text, at, current) => contextSymbolsAt(ctx, doc.path, text, at, current),
    menuItems: () => {
      // plugin items for the sheet this editor shows now; refused once it shows another (docs/adr/0119)
      const path = [...ctx.editors.entries()].find(([, e]) => e === self)?.[0];
      // then the writer's section (docs/adr/0199)
      return withUserSection(ctx, "editor", [variantsMenuItem(ctx), ...(path ? placeItems("editor", path, () => !!self && ctx.editors.get(path) === self) : [])]);
    },
    plugins: ctx.editorPlugins.flatMap((f) => f(doc, ctx) ?? []),
    keys: (e) => dispatchKey(ctx, e, true),
  });
  // the sheet checks (docs/adr/0227 I1): started once now, stopped once in destroy()
  const t = made.textEditor;
  const stopChecks = startSheetChecks(ctx.sheetChecks, doc, {
    path: () => editorPath(ctx.editors, self, doc.path),
    text: () => t.core.text(),
    listen: (f) => t.core.listen(f),
    setDiagnostics: (list, source) => t.setDiagnostics(list, source),
  });
  // the sheet's kinsoku and hanging (docs/adr/0090, docs/adr/0229)
  const stopComposition = targetOf(doc.kind, doc.project) ? watchComposition(ctx, doc, (c) => applyTo(t, c)) : () => {};
  const stopPaste = attachPasteImage(ctx, doc.kind, t, () => editorPath(ctx.editors, self, doc.path));
  // the plugins found this same object in ctx.editors (docs/adr/0236)
  const destroyMade = made.destroy;
  self = Object.assign(made, {
    destroy: () => {
      stopChecks();
      stopComposition();
      stopPaste();
      destroyMade();
    },
  });
  return self;
};

export const mountEditors = (ctx: Ctx) => {
  const updateRenderer = mountPanes(ctx, (el, doc, index, scroller) => editorFor(el, doc, ctx, index, scroller));

  // the grid and the caret in the status bar, of the shown sheet (docs/adr/0087)
  ctx.status.push((s) => {
    const d = shownDoc(s);
    if (!d || !d.project) return "";
    const chars = charsOf(d, ctx.config.charsOverride);
    return `<span>${chars} 字 × ${d.grid.lines} 行${ctx.config.charsOverride ? "（上書き）" : ""}${d.grid.vertical ? " · 縦組み" : ""}</span>`;
  });
  ctx.status.push((s) => {
    const d = shownDoc(s);
    const caret = (d && ctx.editors.get(d.path))?.caret?.();
    return caret ? `<span>行 ${caret.line}, 列 ${(caret.col ?? 0) + 1}</span>` : "";
  });

  // the screen that records input events for the editor's tests (docs/adr/0019)
  addCommands(ctx.commands, {
    id: "dev.recordIme",
    menu: true,
    label: "IME のイベントを記録（開発用）",
    icon: "type",
    when: () => true,
    run: () => void new WebviewWindow(`imelog-${Date.now()}`, { url: "index.html?view=imelog", title: "IME の記録", width: 900, height: 760 }),
  });

  ctx.settings.push({
    id: "editor",
    label: "エディタ",
    group: "オプション",
    render: (c) => {
      const canvas = canvasEnabled(!!canvasTrial, trialLauncher, c.config.editorRenderer);
      const renderer = canvasTrial ? rendererItem(canvas) : "";
      // the screen reader setting of the Canvas editor (docs/adr/0197)
      const reader = canvasTrial ? item("読み上げに合わせる", "Canvas のエディタで、キャレットの前後の行を読み上げに渡し、行の変更と問題を説明する",
        toggle("screenReader", c.config.screenReader)) : "";
      return renderer + reader + item("1 行の字数", "空なら style.toml の [page.grid] characters", `<input class="field num" type="number" min="5" max="200" data-num="charsOverride" value="${c.config.charsOverride ?? ""}" placeholder="—">`) +
      item("本文の文字サイズ", "gm、md、txt のエディタ（縦書きも）と、本文のプレビュー（既定 16 px）", `<input class="field num" type="number" min="10" max="32" data-num="fontSize" value="${c.config.fontSize}"> px`) +
      item("コードの文字サイズ", "toml、emet などのエディタ（既定 13 px）", `<input class="field num" type="number" min="9" max="28" data-num="codeFontSize" value="${c.config.codeFontSize}"> px`) +
      item("行間", "文字の大きさに対する行の高さ（既定 1.75）", `<input class="field num" type="number" step="0.05" min="1" max="3" data-num="lineHeight" value="${c.config.lineHeight}">`) +
      item("不可視文字を表示", "半角スペース ·、全角スペース □、タブ →、改行 ↵。ゼロ幅の文字などはいつも表示する", toggle("showInvisibles", c.config.showInvisibles)) +
      item("書式のツールバー", "Golem のシートを映すペインの上に、ルビ、圏点、揃えなどの記法を差し込むボタンの列を出す", toggle("formatToolbar", c.config.formatToolbar)) +
      item(
        "Markdown の改行",
        "プレビューで、段落の中の改行をそのまま改行にするか、空行で段落を分けるか（CommonMark。行末の空白 2 つか \\ で改行）",
        (["newline", "blank-line"] as const)
          .map((v) => `<span class="btn ${c.config.markdownBreaks === v ? "pri" : ""}" data-mdbreaks="${v}">${v === "newline" ? "改行をそのまま改行" : "空行で改行"}</span>`)
          .join(""),
      );
    },
    onClick: async (el, c) => {
      const mb = el.closest<HTMLElement>("[data-mdbreaks]")?.dataset.mdbreaks;
      if (mb === "newline" || mb === "blank-line") {
        c.config.markdownBreaks = mb;
        await c.saveConfig();
        markdownHook.version++;
        c.refresh(["previewTab"]);
        return true;
      }
      const k = el.closest<HTMLElement>("[data-toggle]")?.dataset.toggle;
      if (k === "formatToolbar") {
        c.config.formatToolbar = !c.config.formatToolbar;
        await c.saveConfig();
        refreshFormatToolbars();
        return true;
      }
      if (k === "screenReader") {
        c.config.screenReader = !c.config.screenReader;
        await c.saveConfig();
        ctx.editors.forEach((e) => e.setScreenReader?.(c.config.screenReader));
        return true;
      }
      if (k !== "showInvisibles") return false;
      c.config.showInvisibles = !c.config.showInvisibles;
      await c.saveConfig();
      ctx.editors.forEach((e) => e.setInvisibles(c.config.showInvisibles));
      return true;
    },
    onChange: async (el, c) => {
      if (canvasTrial && el.hasAttribute("data-editor-renderer") && (el.value === "legacy" || el.value === "canvas")) {
        if ([...c.editors.values()].some(editor => editor.composing?.())) {
          c.toast("文字の変換を確定してから切り替えてください");
          return true;
        }
        const previous = c.config.editorRenderer;
        c.config.editorRenderer = el.value;
        try { await c.saveConfig(); }
        catch (error) {
          c.config.editorRenderer = previous;
          c.notify({ message: String(error), level: "error" });
          return true;
        }
        updateRenderer();
        return true;
      }
      const k = el.dataset.num as "charsOverride" | "fontSize" | "codeFontSize" | "lineHeight" | undefined;
      if (!k) return false;
      const v = el.value === "" ? null : Number(el.value);
      if (k === "charsOverride") c.config.charsOverride = v;
      else c.config[k] = v ?? Number.NaN; // normalize puts the default back
      await c.saveConfig();
      allDocs(ctx.store.get()).forEach((d) => ctx.editors.get(d.path)?.setWidth(charsOf(d, c.config.charsOverride)));
      return true;
    },
  });
};
