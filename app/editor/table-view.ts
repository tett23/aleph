// The table of a csv or tsv sheet (docs/adr/0236 7a): every row of the text as a row of the
// table, the first one too, with the cells written in place; a change writes the text again
// with writeDelimited. No row or column is removed, added beside or moved.
import { DELIMITED_UNAVAILABLE, delimitedCodecReady, parseDelimited, writeDelimited } from "../csv.ts";
import type { Ctx } from "../ctx.ts";
import { esc } from "../esc.ts";
import { editorPath } from "../sheet-checks.ts";
import type { Doc } from "../store.ts";
import { stubEditor } from "./stub.ts";
import type { Editor } from "./types.ts";
import { oneEdit } from "./canvas-trial/apply-changes.ts";

type Sep = "," | "\t";

export const separatorOf = (kind: string): Sep => (kind === "tsv" ? "\t" : ",");

/** The rows of the text, each with the cells it has. */
export const tableRows = (text: string, sep: Sep): string[][] => parseDelimited(text, sep);

/** The rows as shown: the shorter ones filled with empty cells up to the widest. */
export const shownRows = (rows: readonly string[][]): string[][] => {
  const width = Math.max(0, ...rows.map((row) => row.length));
  return rows.map((row) => [...row, ...Array<string>(width - row.length).fill("")]);
};

/** The rows with one cell written; a cell past the end of its row fills the row up to it. */
export const editCell = (rows: readonly string[][], r: number, c: number, value: string): string[][] =>
  rows.map((row, i) => (i !== r ? row : [...row, ...Array<string>(Math.max(0, c + 1 - row.length)).fill("")].map((cell, k) => (k === c ? value : cell))));

/** The rows with an empty row at the end, as wide as the widest. */
export const addRow = (rows: readonly string[][]): string[][] => [...rows, Array<string>(Math.max(1, ...rows.map((row) => row.length))).fill("")];

/** A table in `parent` that shows `text` and gives its changes to `onChange`. */
export const createTableView = (parent: HTMLElement, kind: string, initial: string, onChange: (text: string) => void): Editor => {
  const sep = separatorOf(kind);
  const root = document.createElement("div");
  root.className = "table-view";
  parent.append(root);
  if (!delimitedCodecReady()) {
    root.textContent = DELIMITED_UNAVAILABLE;
    let text = initial;
    const setText = (value: string) => { text = value; };
    return { ...stubEditor(() => root.remove()), text: () => text, setText, fromOutside: setText };
  }
  let text = initial;
  let rows = tableRows(text, sep);
  let revision = 0;

  const draw = () => {
    const body = shownRows(rows).map((row, r) => `<tr>${row.map((cell, c) =>
      `<td contenteditable="plaintext-only" data-r="${r}" data-c="${c}">${esc(cell)}</td>`).join("")}</tr>`).join("");
    root.innerHTML = `<table><tbody>${body}</tbody></table><button type="button" class="btn table-add">行を足す</button>`;
  };
  const write = (next: string[][]) => {
    rows = next;
    const written = writeDelimited(rows, sep);
    if (written === text) return;
    text = written;
    revision++;
    onChange(text);
  };
  const setText = (next: string) => {
    if (next === text) return;
    text = next;
    revision++;
    rows = tableRows(text, sep);
    draw();
  };
  root.addEventListener("input", (event) => {
    const cell = (event.target as HTMLElement).closest<HTMLElement>("td[data-r]");
    if (cell) write(editCell(rows, Number(cell.dataset.r), Number(cell.dataset.c), cell.textContent ?? ""));
  });
  root.addEventListener("click", (event) => {
    if (!(event.target as HTMLElement).closest(".table-add")) return;
    write(addRow(rows));
    draw();
  });
  draw();

  return {
    ...stubEditor(() => root.remove()),
    text: () => text,
    setText,
    fromOutside: setText,
    apply: (changes) => {
      const edit = oneEdit(text, changes);
      if (!edit) return;
      setText(text.slice(0, edit.from) + edit.insert + text.slice(edit.to));
      onChange(text);
    },
    revision: () => revision,
    contains: (node) => !!node && root.contains(node),
    focus: () => root.querySelector<HTMLElement>("td")?.focus(),
  };
};

/** The table views of the main window, for ctx.kindViews. */
export const kindViewsOf = (): Record<string, (el: HTMLElement, doc: Doc, ctx: Ctx) => Editor> => {
  const view = (el: HTMLElement, doc: Doc, ctx: Ctx): Editor => {
    let self: Editor | null = null;
    self = createTableView(el, doc.kind, doc.text, (text) =>
      ctx.store.dispatch({ type: "edit", path: editorPath(ctx.editors, self, doc.path), text }));
    return self;
  };
  return { csv: view, tsv: view };
};
