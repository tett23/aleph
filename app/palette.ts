// The ⌘P box and the commands (docs/adr/0022, docs/adr/0023): one input with a
// list; a leading ">" lists commands, anything else the sheets (when a sheet
// finder is plugged in). Also the built-in commands and the window's keys.
import { addCommand, pushRecent, rankCommands, splitQuery, type Command } from "./commands.ts";
import type { Ctx } from "./ctx.ts";
import { esc } from "./esc.ts";
import { fuzzy } from "./fuzzy.ts";
import { icon } from "./icons.ts";
import { hintOf } from "./keybind.ts";
import { formatNow } from "./lsp/mount.ts";
import { saveFromCanvas } from "./editor/canvas-trial/save-handlers.ts";
import { openWindow } from "./preview/mount.ts";
import { plotReason } from "./plot/availability.ts";
import { focused, pagesAvailable, previewAvailable, shownDoc, type SidebarPanelId, type RightSidebarPanelId, type PreviewMode, type State } from "./store.ts";
import { verticalOn, canVertical } from "./toolbar.ts";
import { openSettingsDialog } from "./ui/settings.ts";
import { runTreeAct } from "./ui/tree.ts";
import { uiState } from "./uistate.ts";

/** One row of the box. */
export type PaletteItem = { label: string; detail?: string; detailMarks?: number[]; hint?: string; icon?: string; marks?: number[]; run: (alt: boolean) => void };

const RECENT_KEY = "recentCommands";

/** Runs a command and remembers it for the palette. */
export const runCommand = (ctx: Ctx, c: Command) => {
  uiState().set(RECENT_KEY, pushRecent(uiState().get<string[]>(RECENT_KEY, []), c.id));
  return c.run(ctx);
};

const marked = (text: string, marks: number[] = []) => {
  const set = new Set(marks);
  let out = "";
  for (let i = 0; i < text.length; ) {
    const ch = String.fromCodePoint(text.codePointAt(i)!);
    out += set.has(i) ? `<b>${esc(ch)}</b>` : esc(ch);
    i += ch.length;
  }
  return out;
};

const commandItems = (ctx: Ctx, q: string): PaletteItem[] =>
  rankCommands(ctx.commands, ctx.store.get(), q, uiState().get<string[]>(RECENT_KEY, [])).map((c) => ({
    label: c.label,
    detail: c.id,
    icon: c.icon,
    hint: hintOf(ctx, c),
    marks: q ? fuzzy(q, c.label)?.positions : undefined,
    run: () => void runCommand(ctx, c),
  }));

/** Opens the box with some text in its input (">" for commands); with `alt`, a pick acts as with ⌘↩. */
export const openCommandPalette = (ctx: Ctx, initial = "", opts: { alt?: boolean } = {}) => {
  // not over a modal dialog (docs/adr/0088)
  if (ctx.store.get().modal) return;
  document.querySelector(".command-palette")?.remove();
  const back = document.activeElement as HTMLElement | null;
  const box = document.createElement("div");
  box.className = "command-palette";
  box.innerHTML = `<input class="field" spellcheck="false" autocomplete="off"><ul></ul>`;
  const input = box.querySelector("input")!;
  const ul = box.querySelector("ul")!;
  input.value = initial;
  let items: PaletteItem[] = [];
  let sel = 0;
  const close = (restore: boolean) => {
    box.remove();
    document.removeEventListener("mousedown", outside, true);
    if (restore) back?.focus?.();
  };
  const draw = () => {
    const { mode, q } = splitQuery(input.value);
    items = mode === "commands" ? commandItems(ctx, q) : (ctx.findSheets?.(q) ?? []);
    sel = Math.min(sel, Math.max(0, items.length - 1));
    ul.innerHTML = items.length
      ? items
          .map(
            (it, k) =>
              `<li data-k="${k}" ${k === sel ? "aria-selected" : ""}>${it.icon ? icon(it.icon, 14) : ""}<span class="pl">${marked(it.label, it.marks)}</span>${
                it.detail ? `<small>${marked(it.detail, it.detailMarks)}</small>` : ""
              }${it.hint ? `<kbd>${esc(it.hint)}</kbd>` : ""}</li>`,
          )
          .join("")
      : `<li class="empty">${mode === "commands" ? "一致するコマンドはありません" : ctx.findSheets ? (q ? "一致するシートはありません" : "最近開いたシートはありません。名前を打つと探します") : "先頭に > を打つと、コマンドを探します"}</li>`;
    ul.querySelector("[aria-selected]")?.scrollIntoView({ block: "nearest" });
  };
  const pick = (k: number, alt: boolean) => {
    const it = items[k];
    if (!it) return;
    close(true);
    it.run(alt || !!opts.alt);
  };
  input.addEventListener("input", () => ((sel = 0), draw()));
  input.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (items.length) sel = (sel + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
      draw();
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(sel, e.metaKey);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close(true);
    }
    e.stopPropagation();
  });
  // taken at mousedown with the default prevented, so the input keeps the focus until the pick
  ul.addEventListener("mousedown", (e) => {
    const k = (e.target as HTMLElement).closest<HTMLElement>("li[data-k]")?.dataset.k;
    if (k === undefined) return;
    e.preventDefault();
    pick(Number(k), e.metaKey);
  });
  // under the overlay title bar the press that ran a menu item can arrive after its mouseup (see onPress
  // in ui/dom.ts), so a press just after opening is that one, not one outside the box
  const opened = performance.now();
  const outside = (e: MouseEvent) => {
    // the late press would also take the focus from the input
    if (performance.now() - opened < 400) return e.preventDefault();
    if (!box.contains(e.target as Node)) close(false);
  };
  document.addEventListener("mousedown", outside, true);
  document.body.append(box);
  draw();
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
};

// ---- the built-in commands ----

const focusedEdit = (ctx: Ctx) => {
  const d = focused(ctx.store.get());
  return (d && ctx.editors.get(d.path)?.edit) || null;
};

/** The focused sheet's editor with its editing commands: the text editor's or the Canvas editor's (docs/adr/0182). */
const focusedCommands = (ctx: Ctx) => {
  const d = focused(ctx.store.get());
  const editor = d && ctx.editors.get(d.path);
  return editor && editor.commands ? { editor, commands: editor.commands } : null;
};

/** An editor command: run in the focused sheet's editor, which takes the focus back first. */
const editorCommand = (id: string, label: string, icon: string, keys?: Command["keys"], menu = false): Command => ({
  id,
  label,
  icon,
  keys,
  menu,
  scope: "editor",
  when: () => true,
  run: (ctx) => {
    const t = focusedCommands(ctx);
    if (!t) return;
    t.editor.focus();
    t.commands.command(id);
  },
});

const SIDEBAR: [SidebarPanelId, string, string][] = [
  ["files", "ファイル", "files"],
  ["git", "Git", "git-branch"],
  ["diagnostics", "診断", "triangle-alert"],
  ["library", "共有ライブラリ", "library-big"],
];
const RIGHT_SIDEBAR: [RightSidebarPanelId, string, string][] = [
  ["attach", "添付", "paperclip"],
  ["outline", "アウトライン", "list"],
  ["links", "リンク", "link"],
  ["library", "このプロジェクトの共有ライブラリ", "library-big"],
];
/** preview.plain and preview.pages: set previewMode and show the preview tab (docs/adr/0087). */
const PREVIEW: [PreviewMode, string, (s: State) => boolean][] = [
  ["plain", "本文", previewAvailable],
  ["pages", "ページ", pagesAvailable],
];

export const mountCommands = (ctx: Ctx) => {
  const add = (c: Command) => addCommand(ctx.commands, c);
  const hasEdit = () => !!focusedEdit(ctx);
  const withEdit = (id: string, c: Command): Command => ({ ...c, when: () => !!focusedCommands(ctx)?.commands.hasCommand(id) });

  add({ id: "palette.open", label: "コマンドパレット", icon: "search", keys: ["Mod-Shift-p"], when: () => true, run: (c) => openCommandPalette(c, ">") });
  add({ id: "settings.open", label: "設定", icon: "settings", keys: ["Mod-,"], when: () => true, run: (c) => void openSettingsDialog(c) });
  for (const s of ctx.settings) add({ id: `settings.${s.id}`, label: `設定：${s.label}`, icon: "settings", when: () => true, run: (c) => void openSettingsDialog(c, s.id) });

  add({ id: "file.newSheet", label: "新しいシート", icon: "square-pen", when: (s) => !!s.workspace, run: (c) => runTreeAct(c, "new-file") });
  add({ id: "file.newFolder", label: "新しいフォルダ", icon: "folder-plus", when: (s) => !!s.workspace, run: (c) => runTreeAct(c, "new-folder") });
  add({ id: "file.initializeWorkspaceProject", label: "Golem プロジェクトに初期化", icon: "book-plus", when: (s) => !!s.workspace && s.workspace !== s.templateWorkspace && s.workspaces.includes(s.workspace) && !ctx.projects.includes(s.workspace), run: (c) => runTreeAct(c, "init-project") });
  add({ id: "file.newProject", label: "新しいプロジェクト（golem new）", icon: "book-plus", when: (s) => !!s.workspace, run: (c) => runTreeAct(c, "new-project") });
  add({
    id: "file.save",
    label: "保存",
    icon: "file",
    keys: ["Mod-s"],
    scope: "editor",
    when: (s) => !!focused(s),
    run: (c) => {
      const t = focusedCommands(c);
      const d = focused(c.store.get());
      if (t?.commands.command("file.save")) return;
      if (!d) return;
      // the Canvas editor has no ⌘S of its own: a project's gm and emet are formatted as in the text editor (docs/adr/0230)
      const editor = c.editors.get(d.path);
      if (editor && !editor.edit) saveFromCanvas(c, d.path);
      else void c.save([d.path], { explicit: true });
    },
  });

  for (const [panel, label, ic] of SIDEBAR)
    add({
      id: `view.sidebar.${panel}`,
      label: `サイドバー：${label}`,
      icon: ic,
      when: () => true,
      run: (c) => {
        const s = c.store.get();
        if (!(s.showSidebar && s.sidebarPanel === panel)) c.store.dispatch({ type: "sidebarPanel", panel });
      },
    });
  add({ id: "view.toggleSidebar", label: "サイドバーを出し入れ", icon: "panel-left", when: () => true, run: (c) => c.store.dispatch({ type: "sidebarPanel", panel: c.store.get().sidebarPanel }) });
  for (const [panel, label, ic] of RIGHT_SIDEBAR) add({ id: `view.rightSidebar.${panel}`, label: `右サイドバー：${label}`, icon: ic, when: () => true, run: (c) => c.store.dispatch({ type: "rightSidebarPanel", panel }) });
  add({ id: "view.toggleRightSidebar", label: "右サイドバーを出し入れ", icon: "panel-right", when: () => true, run: (c) => c.store.dispatch({ type: "toggleRightSidebar" }) });
  add({
    id: "view.plot",
    label: "プロット",
    icon: "table-2",
    // the target project's plot.csv is there and readable (docs/adr/0098); the project is chosen by
    // plotTarget: while the preview tab is selected, the followed sheet's (docs/adr/0087)
    when: (s) => !!ctx.plotGate?.enabled(s),
    // checked again right before running: it may have gone since the last check
    run: async (c) => {
      const gate = c.plotGate;
      if (!gate) return;
      const p = await gate.confirm();
      if (p) c.store.dispatch({ type: "plot", project: p });
      else c.toast(`プロットを開けません：${plotReason(gate.availability(c.store.get()))}`);
    },
  });
  const prose = (s: ReturnType<typeof ctx.store.get>) => s.open.length > 0 && s.open.every((d) => canVertical(d.kind));
  add({ id: "view.vertical", label: "縦書き", icon: "arrow-up-down", when: (s) => prose(s) && !verticalOn(s), run: (c) => c.store.dispatch({ type: "vertical", on: true }) });
  add({ id: "view.horizontal", label: "横書き", icon: "arrow-right-left", when: (s) => prose(s) && verticalOn(s), run: (c) => c.store.dispatch({ type: "vertical", on: false }) });

  for (const [mode, label, available] of PREVIEW)
    add({
      id: `preview.${mode}`,
      label: `プレビュー：${label}`,
      icon: "eye",
      when: available,
      run: (c) => c.store.dispatch({ type: "showPreview", mode }),
    });
  add({
    id: "preview.window",
    label: "プレビューを別のウィンドウに出す",
    icon: "external-link",
    // the shown sheet: the followed one while the preview tab is selected (docs/adr/0087)
    when: (s) => {
      const d = shownDoc(s);
      return !!d?.project && d.kind === "gm";
    },
    run: (c) => {
      const s = c.store.get();
      const d = shownDoc(s)!;
      void openWindow(c, s.previewMode === "pages" ? "pages" : "plain", d.project!);
    },
  });

  const editorCommands: [string, string, string, string[]?, boolean?][] = [
    ["editor.undo", "取り消す", "refresh-cw", ["Mod-z"]],
    ["editor.redo", "やり直す", "refresh-cw", ["Mod-Shift-z", "Mod-y"]],
    ["editor.selectAll", "すべて選ぶ", "list", ["Mod-a"]],
    ["editor.find", "シートの中を検索と置換", "search", ["Mod-f"]],
    ["editor.indent", "字下げ", "chevron-right", ["Tab"]],
    ["editor.outdent", "字下げを戻す", "chevron-down", ["Shift-Tab"]],
    ["editor.complete", "補完", "sparkles", ["Ctrl-Space"]],
    // the macOS editing keys, which only the Canvas editor has (docs/adr/0182)
    ["editor.moveToLineStart", "行頭に移動", "arrow-right-left", ["Ctrl-a"]],
    ["editor.moveForward", "次の文字へ移動", "arrow-right-left", ["Ctrl-f"]],
    ["editor.moveBackward", "前の文字へ移動", "arrow-right-left", ["Ctrl-b"]],
    ["editor.moveDown", "次の表示行へ移動", "arrow-up-down", ["Ctrl-n"]],
    ["editor.moveUp", "前の表示行へ移動", "arrow-up-down", ["Ctrl-p"]],
    ["editor.deleteForward", "後の一文字を削除", "x", ["Ctrl-d"]],
    ["editor.deleteBackward", "前の一文字を削除", "x", ["Ctrl-h"]],
    ["editor.deleteToLineEnd", "行末まで削除", "x", ["Ctrl-k"]],
    ["editor.deleteWordBackward", "前の一語を削除", "x", ["Alt-Backspace"]],
    ["editor.deleteToDisplayLineStart", "表示行の先頭まで削除", "x", ["Mod-Backspace"]],
    // the gutter's marks and the hovers from the keyboard, in both editors (docs/adr/0197)
    ["editor.nextProblem", "次の問題", "chevron-down", ["Mod-Alt-."]],
    ["editor.previousProblem", "前の問題", "chevron-down", ["Mod-Alt-,"]],
    ["editor.nextChange", "次の変更", "chevron-down", ["Mod-Alt-]"]],
    ["editor.previousChange", "前の変更", "chevron-down", ["Mod-Alt-["]],
    ["editor.showHover", "ホバーを表示", "eye", ["Mod-Shift-i"]],
    ["editor.showChange", "変更内容を表示", "eye"],
    ["editor.openChangeInDiffTab", "差分タブで開く", "external-link"],
  ];
  for (const [id, label, ic, keys, menu] of editorCommands) add(withEdit(id, editorCommand(id, label, ic, keys, menu)));
  add({
    id: "editor.format", label: "整形", icon: "wand-sparkles", keys: ["Shift-Alt-f"], menu: true,
    scope: "editor",
    when: (s) => {
      const doc = focused(s);
      if (!doc) return false;
      const editor = ctx.editors.get(doc.path);
      return !!editor?.edit?.hasCommand("editor.format") || (!!doc.project && ["gm", "emet"].includes(doc.kind) && !!editor && !editor.edit);
    },
    run: (c) => {
      const doc = focused(c.store.get());
      if (!doc) return;
      const editor = c.editors.get(doc.path);
      if (editor?.edit?.hasCommand("editor.format")) {
        editor.edit.view.focus();
        editor.edit.command("editor.format");
      } else if (editor && !editor.edit && doc.project && ["gm", "emet"].includes(doc.kind)) void formatNow(c, doc);
    },
  });
  add({
    ...editorCommand("editor.dismissCompletion", "サジェストを閉じる", "x", ["Escape", "Ctrl-e"]),
    keyContexts: ["completionVisible"],
    when: () => hasEdit() && !!focusedEdit(ctx)?.completionVisible(),
  });
  add({
    ...withEdit("editor.moveToLineEnd", editorCommand("editor.moveToLineEnd", "行末に移動", "arrow-right")),
    keys: [{ key: "Ctrl-e", context: "completionHidden" }],
    keyContexts: ["editor"],
  });
};
