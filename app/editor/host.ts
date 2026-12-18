// The editors of the open sheets (docs/adr/0006, docs/adr/0236): how each is made, the status
// bar's grid and caret, and the editor settings. The panes and tabs that hold them are in
// panes.ts (docs/adr/0024).
import type { Ctx } from "../ctx.ts";
import type { Editor } from "./types.ts";
import { api } from "../api.ts";
import { readGalleyStyle } from "../preview/galley-mode.ts";
import { markdownHook } from "../preview/render.ts";
import { allDocs, type Doc, shownDoc } from "../store.ts";
import { canvasEngineAvailable, createCanvasTrial, ENGINE_MISSING } from "./canvas-trial/host.ts";
import { mountPanes, refreshFormatToolbars } from "./panes.ts";
import { item, toggle } from "../ui/settings.ts";
import { charsOf } from "./sizing.ts";
import { stubEditor } from "./stub.ts";

/** The characters per line for a sheet: the setting, or style.toml's; code is wide. */
export { charsOf } from "./sizing.ts";


/** A sheet's editor: a kind's own view (pdf, images, the table of csv and tsv), or the Canvas editor (docs/adr/0236). */
const editorFor = (el: HTMLElement, doc: Doc, ctx: Ctx, scroller: HTMLElement | undefined): Editor => {
  const kindView = ctx.kindViews[doc.kind];
  if (kindView) return kindView(el, doc, ctx);
  if (!canvasEngineAvailable) {
    const note = document.createElement("div");
    note.className = "canvas-engine-missing";
    note.textContent = ENGINE_MISSING;
    el.append(note);
    return stubEditor(() => note.remove(), () => doc.text);
  }
  return createCanvasTrial(el, doc, ctx, charsOf(doc, ctx.config.charsOverride), { outer: scroller });
};

export const mountEditors = (ctx: Ctx) => {
  mountPanes(ctx, (el, doc, _index, scroller) => editorFor(el, doc, ctx, scroller));

  const applyGalleyStyles = async (projectFilter?: string) => {
    const s = ctx.store.get();
    const isGalley = s.composeMode === "galley";
    const docs = allDocs(s).filter((d) => d.kind === "gm" && (!projectFilter || d.project === projectFilter));
    if (!isGalley) {
      for (const d of docs) ctx.editors.get(d.path)?.setGalleyStyle?.(null);
      return;
    }
    const styles = new Map<string, string>();
    for (const d of docs) {
      const ed = ctx.editors.get(d.path);
      if (!ed?.setGalleyStyle) continue;
      let toml = "";
      if (d.project) {
        if (!styles.has(d.project)) styles.set(d.project, await api.readText(`${d.project}/style.toml`).catch(() => ""));
        toml = styles.get(d.project) ?? "";
      }
      ed.setGalleyStyle(readGalleyStyle(toml, {
        vertical: d.grid.vertical,
        fontSize: ctx.config.fontSize,
        lineHeight: ctx.config.lineHeight,
      }));
    }
  };
  ctx.store.subscribe((s, prev, action) => {
    if (s.composeMode !== prev.composeMode || (s.composeMode === "galley" && action.type === "open")) {
      void applyGalleyStyles();
    } else if (s.composeMode === "galley" && action.type === "saved" && action.path.endsWith("/style.toml")) {
      const project = allDocs(s).find((d) => d.path === action.path)?.project ?? undefined;
      void applyGalleyStyles(project);
    }
  });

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

  ctx.settings.push({
    id: "editor",
    label: "エディタ",
    group: "オプション",
    render: (c) => {
      // the screen reader setting of the Canvas editor, always shown (docs/adr/0197, docs/adr/0236)
      const reader = item("読み上げに合わせる", "Canvas のエディタで、キャレットの前後の行を読み上げに渡し、行の変更と問題を説明する",
        toggle("screenReader", c.config.screenReader));
      return reader + item("1 行の字数", "空なら style.toml の [page.grid] characters", `<input class="field num" type="number" min="5" max="200" data-num="charsOverride" value="${c.config.charsOverride ?? ""}" placeholder="—">`) +
      item("本文の文字サイズ", "gm、md、txt のエディタ（縦書きも）と、本文のプレビュー（既定 16 px）", `<input class="field num" type="number" min="10" max="32" data-num="fontSize" value="${c.config.fontSize}"> px`) +
      item("コードの文字サイズ", "toml、emet などのエディタ（既定 13 px）", `<input class="field num" type="number" min="9" max="28" data-num="codeFontSize" value="${c.config.codeFontSize}"> px`) +
      item("行間", "文字の大きさに対する行の高さ（既定 1.75）", `<input class="field num" type="number" step="0.05" min="1" max="3" data-num="lineHeight" value="${c.config.lineHeight}">`) +
      item("不可視文字を表示", "半角スペース ·、全角スペース □、タブ →、改行 ↵。ゼロ幅の文字などはいつも表示する", toggle("showInvisibles", c.config.showInvisibles)) +
      // docs/adr/0277
      item("Emet の型のヒントを表示", "Golem LSP が推論した型を、.emet のコードの字の間に小さく薄い字で出す。型は文書のテキストに入らない", toggle("emetInlayHints", c.config.emetInlayHints)) +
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
      if (k === "emetInlayHints") {
        c.config.emetInlayHints = !c.config.emetInlayHints;
        await c.saveConfig();
        ctx.refreshInlayHints?.();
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
