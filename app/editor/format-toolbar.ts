// The formatting toolbar (docs/adr/0191): a row above each pane that shows a
// Golem sheet, whose items put Golem's notation into the sheet. Every item is a
// command (format.*), so keys (docs/adr/0034) and the palette reach it too. The
// edits themselves are made in ../format.ts without the DOM.
import { api } from "../api.ts";
import { addCommands, type Command } from "../commands.ts";
import type { Ctx } from "../ctx.ts";
import type { Editor, FormatTarget } from "../ed/editor.ts";
import { esc } from "../esc.ts";
import { addCharacterStyle, alignEdit, alignLabels, characterStyles, rubyEdit, unalignEdit, wrapInline, type Align, type FormatEdit } from "../format.ts";
import type { State, Tab } from "../store.ts";
import { ask, choiceDialog, menu, type MenuItem } from "../ui/dom.ts";

/** Whether a pane's shown tab gets the toolbar: the setting is on and the tab holds Golem sheets only. */
export const showsFormatToolbar = (on: boolean, t: Tab | undefined) =>
  on && !!t && !t.preview && !t.diff && !t.plot && !t.library && !t.fontSpecimen && t.open.length > 0 && t.open.every((d) => d.kind === "gm");

/** The items, in the ADR's order. */
const INLINE: { key: string; label: string; head: string }[] = [
  { key: "kenten", label: "圏点", head: "kenten" },
  { key: "strong", label: "強調", head: "strong" },
  { key: "bold", label: "太字", head: "bold" },
  { key: "tcy", label: "縦中横", head: "tcy" },
];

/** The toolbar's buttons: ルビ, 圏点, 強調, 太字, 縦中横, 揃え, 文字スタイル. */
export const formatToolbarHtml = (vertical: boolean) => {
  const button = (key: string, label: string, more = false) =>
    `<span class="btn format-item" data-format="${key}" title="${esc(label)}">${esc(label)}${more ? " ▾" : ""}</span>`;
  return [button("ruby", "ルビ"), ...INLINE.map((i) => button(i.key, i.label)), button("align", "揃え", true), button("style", "文字スタイル", true)].join("") +
    `<span class="format-mode" data-format-vertical="${vertical}"></span>`;
};

/** The formatting target of an editor: the Canvas editor's, or one made from the text editor's core. */
const targetOf = (ed: Editor | undefined): FormatTarget | null => {
  if (!ed) return null;
  if (ed.format) return ed.format;
  const t = ed.edit;
  if (!t) return null;
  return {
    text: () => t.core.text(),
    selection: () => t.core.range(),
    replace: (e, select) => {
      const done = t.core.apply([{ from: e.from, to: e.to, insert: e.insert }], "format", select);
      if (done) t.view.revealCaret();
      return done;
    },
    undo: () => void t.core.undo(),
    focus: () => ed.focus(),
  };
};

const focusedDoc = (s: State) => s.open[s.focus];
const onGm = (s: State) => focusedDoc(s)?.kind === "gm";
const target = (ctx: Ctx) => {
  const d = focusedDoc(ctx.store.get());
  return d && d.kind === "gm" ? targetOf(ctx.editors.get(d.path)) : null;
};

const applyTo = (t: FormatTarget, e: FormatEdit | null) => {
  if (e) t.replace(e, e.select);
  t.focus();
};

/** Ruby: wraps with the placeholder 読み, asks the reading, and makes the whole a single step (I3). */
const ruby = async (ctx: Ctx) => {
  const t = target(ctx);
  if (!t) return;
  const text = t.text();
  const sel = t.selection();
  const placeholder = rubyEdit(text, sel);
  if (!t.replace(placeholder, placeholder.select)) return;
  const reading = await ask("ルビの読み");
  t.focus();
  const wrapped = text.slice(0, placeholder.from) + placeholder.insert + text.slice(placeholder.to);
  if (!reading || t.text() !== wrapped) return;
  t.undo();
  const e = rubyEdit(text, sel, reading);
  t.replace(e, e.select);
};

const align = (ctx: Ctx, a: Align) => {
  const t = target(ctx);
  if (t) applyTo(t, alignEdit(t.text(), t.selection(), a));
};

const unalign = (ctx: Ctx) => {
  const t = target(ctx);
  if (t) applyTo(t, unalignEdit(t.text(), t.selection()));
};

const styleTomlOf = (ctx: Ctx) => {
  const project = focusedDoc(ctx.store.get())?.project;
  return project ? `${project}/style.toml` : null;
};

/** style.toml's text: the open editor's when it is open, the disk's otherwise. */
const readStyle = async (ctx: Ctx, path: string) => ctx.editors.get(path)?.text() ?? (await api.readText(path).catch(() => ""));

/** Writes style.toml: through its open editor (then saved), or to the disk. Not in the sheet's undo (ADR 0191). */
const writeStyle = async (ctx: Ctx, path: string, next: string) => {
  const ed = ctx.editors.get(path);
  if (!ed) return api.writeText(path, next);
  if (ed.fromOutside) ed.fromOutside(next);
  else if (ed.edit) ed.edit.apply([{ from: 0, to: ed.text().length, insert: next }], "format");
  else ed.setText(next);
  await ctx.save([path]);
};

/** Applies a character style to the selection, when the sheet is still as it was when the list opened. */
const applyStyle = (t: FormatTarget, text: string, sel: { from: number; to: number }, name: string) => {
  if (t.text() !== text) return t.focus();
  applyTo(t, wrapInline(text, sel, `style ${name}`));
};

/** The character styles of the project's style.toml, and the items that make a strikethrough or underline style. */
const styleItems = async (ctx: Ctx): Promise<MenuItem[]> => {
  const t = target(ctx);
  const path = styleTomlOf(ctx);
  if (!t) return [];
  if (!path) return [{ label: "プロジェクトの style.toml がありません", disabled: true, run: () => {} }];
  const text = t.text();
  const sel = t.selection();
  const styles = characterStyles(await readStyle(ctx, path));
  const make = (line: "strikethrough" | "underline", label: string): MenuItem => ({
    label,
    run: async () => {
      const name = await addCharacterStyle(
        {
          read: () => readStyle(ctx, path),
          write: (next) => writeStyle(ctx, path, next),
          confirm: async (added) => (await choiceDialog("style.toml に文字スタイルを足します", added, ["足す"])) === 0,
        },
        line,
      ).catch((err) => (ctx.toast(String(err)), null));
      if (name) applyStyle(t, text, sel, name);
      else t.focus();
    },
  });
  const items: MenuItem[] = styles.map((s) => ({
    label: s.name,
    hint: [s.strikethrough ? "打ち消し線" : "", s.underline ? "下線" : ""].filter(Boolean).join("・") || undefined,
    run: () => applyStyle(t, text, sel, s.name),
  }));
  const creates = [
    ...(styles.some((s) => s.strikethrough) ? [] : [make("strikethrough", "打ち消し線のスタイルを作る")]),
    ...(styles.some((s) => s.underline) ? [] : [make("underline", "下線のスタイルを作る")]),
  ];
  if (!items.length && !creates.length) return [{ label: "文字スタイルがありません", disabled: true, run: () => {} }];
  return [...items, ...(items.length && creates.length ? ["-" as const] : []), ...creates];
};

/** The toolbar button of an item in the focused pane, to put its menu under; the editor area otherwise. */
const anchorOf = (key: string) =>
  document.querySelector<HTMLElement>(`.pane.on [data-format="${key}"]`) ??
  document.querySelector<HTMLElement>(`.pane:not([hidden]) .format-toolbar:not([hidden]) [data-format="${key}"]`) ??
  document.querySelector<HTMLElement>(".panes") ??
  document.body;

const openStyleMenu = async (ctx: Ctx, anchor: HTMLElement) => {
  const items = await styleItems(ctx);
  if (items.length) menu(anchor, items);
};

const openAlignMenu = (ctx: Ctx, anchor: HTMLElement, vertical: boolean) => {
  const labels = alignLabels(vertical);
  menu(anchor, [
    ...(["left", "center", "right"] as const).map((a) => ({ label: labels[a], run: () => align(ctx, a) })),
    "-",
    { label: "揃えを外す", run: () => unalign(ctx) },
  ]);
};

/** The commands of the items (docs/adr/0034 binds keys to them; the palette lists them). */
const commands = (): Command[] => [
  { id: "format.ruby", label: "書式: ルビ", icon: "type", when: onGm, run: (c) => ruby(c) },
  ...INLINE.map((i): Command => ({
    id: `format.${i.key}`,
    label: `書式: ${i.label}`,
    icon: "type",
    when: onGm,
    run: (c) => {
      const t = target(c);
      if (t) applyTo(t, wrapInline(t.text(), t.selection(), i.head));
    },
  })),
  ...(["left", "center", "right"] as const).map((a): Command => ({
    id: `format.align${a[0].toUpperCase()}${a.slice(1)}`,
    label: `書式: ${alignLabels(false)[a]}（縦書きでは${alignLabels(true)[a]}）`,
    icon: "type",
    when: onGm,
    run: (c) => align(c, a),
  })),
  { id: "format.alignRemove", label: "書式: 揃えを外す", icon: "type", when: onGm, run: (c) => unalign(c) },
  { id: "format.characterStyle", label: "書式: 文字スタイル", icon: "type", when: onGm, run: (c) => openStyleMenu(c, anchorOf("style")) },
];

/** Registers the commands and returns what a pane's toolbar does when pressed. */
export const mountFormatToolbar = (ctx: Ctx) => {
  addCommands(ctx.commands, ...commands());
  return {
    /** Wires one pane's toolbar: presses keep the editor's focus and selection, and run the items. */
    wire: (bar: HTMLElement) => {
      bar.addEventListener("mousedown", (e) => e.preventDefault());
      bar.addEventListener("click", (e) => {
        const el = (e.target as HTMLElement).closest<HTMLElement>("[data-format]");
        const key = el?.dataset.format;
        if (!el || !key || e.button !== 0) return;
        const vertical = bar.querySelector<HTMLElement>("[data-format-vertical]")?.dataset.formatVertical === "true";
        if (key === "align") return openAlignMenu(ctx, el, vertical);
        if (key === "style") return void openStyleMenu(ctx, el);
        const c = ctx.commands.find((x) => x.id === `format.${key}`);
        if (c && c.when(ctx.store.get())) void c.run(ctx);
      });
    },
  };
};
