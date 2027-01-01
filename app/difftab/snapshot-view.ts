import type { Ctx } from "../ctx.ts";
import { esc } from "../esc.ts";
import { icon } from "../icons.ts";
import { rel } from "../path.ts";
import { allDocs, type State } from "../store.ts";
import { reloadedSnapshot, snapshotDiff, type SheetSnapshot } from "./snapshot.ts";
import { diffLineHtml } from "./text.ts";
import { mountDiffFrame } from "./frame.ts";

export const activeSnapshot = (s: State) => s.panes.flatMap((p) => p.tabs).find((t) => t.diff)?.snapshot;

export const SNAPSHOT_CLOSED = "error[A02066]: 対象のシートが開いていないため、差分を再読み込みできません。シートを開いてから、もう一度「再読み込み」を押してください";
export const SNAPSHOT_NO_BASE = "error[A02067]: 比較元を Git から読めないため、差分を再読み込みできませんでした。もう一度「再読み込み」を押してください";

/** What the snapshot's head does, given by the window that draws it (the main window, or a tab window of docs/adr/0196). */
export type SnapshotActions = {
  /** Why the snapshot cannot be read again now, before anything is read; null when it can. */
  closed?: () => string | null;
  /** The sheet's text and its base read again, or why they cannot be. */
  source: () => Promise<{ base: string | null; text: string } | string>;
  /** Whether the snapshot drawn is still the one shown. */
  current: () => boolean;
  replace: (next: SheetSnapshot) => void;
  /** "ワークスペース全体の差分". */
  workspace: () => void;
};

/** Draws a snapshot's diff and its head, whose buttons act through `actions`. */
export const drawSnapshotView = (head: HTMLElement, body: HTMLElement, snapshot: SheetSnapshot, actions: SnapshotActions, onRequest: (message: unknown) => void = () => {}) => {
  const { path, workspace } = snapshot;
  const name = workspace ? rel(workspace, path) : path;
  const timing = snapshot.reloaded ? "再読み込み時点" : "クリック時点";
  head.classList.add("snapshot-head");
  head.innerHTML = `<span class="dws" title="${esc(path)}">${esc(name)}</span><span>${timing}の差分（未保存の編集を含む）</span><span class="sp"></span>
    <button class="btn small" type="button" data-snapshot-workspace>ワークスペース全体の差分</button>
    <button class="btn small" type="button" data-snapshot-reload>${icon("refresh-cw", 12)} 再読み込み</button>`;
  const note = document.createElement("div");
  note.className = "muted dline";
  note.setAttribute("role", "status");
  note.hidden = true;
  const { lines, omittedBefore, omittedAfter, target } = snapshotDiff(snapshot.base, snapshot.text, snapshot.runs, snapshot.selected);
  const omitted = (n: number, direction: "前" | "後") => n ? `<div class="muted dmore">${direction}に ${n} 行を省略</div>` : "";
  const html = lines.map((line, i) => {
    const text = diffLineHtml(line);
    return i === target ? `<span data-snapshot-target>${text}</span>` : text;
  }).join("\n");
  const content = lines.length
    ? `<section class="dfile snapshot-diff">${omitted(omittedBefore, "前")}<pre>${html}</pre>${omitted(omittedAfter, "後")}</section>`
    : '<div class="muted dline">HEAD との差分はありません</div>';
  mountDiffFrame(body, content, onRequest);
  head.append(note);
  head.onclick = null;
  let request = 0;
  const showNote = (message: string) => {
    note.textContent = message;
    note.hidden = !message;
  };
  head.querySelector<HTMLButtonElement>("[data-snapshot-workspace]")!.onclick = () => actions.workspace();
  head.querySelector<HTMLButtonElement>("[data-snapshot-reload]")!.onclick = async () => {
    const mine = ++request;
    const closed = actions.closed?.();
    if (closed) return showNote(closed);
    showNote("比較元を読み込み中…");
    const read = await actions.source().catch(() => SNAPSHOT_NO_BASE);
    if (!note.isConnected || head.closest<HTMLElement>(".tabview")?.hidden || mine !== request || !actions.current()) return;
    if (typeof read === "string") return showNote(read);
    actions.replace(reloadedSnapshot(snapshot, read.base, read.text));
  };
};

/** The snapshot in the main window's diff tab: read again from the sheet's editor, replaced in the store. */
export const drawSnapshot = (ctx: Pick<Ctx, "store" | "editors" | "baseText">, head: HTMLElement, body: HTMLElement, snapshot: SheetSnapshot, onRequest: (message: unknown) => void = () => {}) => {
  const { path } = snapshot;
  drawSnapshotView(head, body, snapshot, {
    closed: () => (ctx.editors.get(path) && allDocs(ctx.store.get()).some((d) => d.path === path) ? null : SNAPSHOT_CLOSED),
    source: async () => {
      const editor = ctx.editors.get(path);
      const doc = allDocs(ctx.store.get()).find((d) => d.path === path);
      if (!editor || !doc) return SNAPSHOT_CLOSED;
      const base = await ctx.baseText(doc).catch(() => false as const);
      if (ctx.editors.get(path) !== editor) return SNAPSHOT_CLOSED;
      if (base === false) return SNAPSHOT_NO_BASE;
      return { base, text: editor.text() };
    },
    current: () => activeSnapshot(ctx.store.get()) === snapshot,
    replace: (next) => ctx.store.dispatch({ type: "replaceDiffSnapshot", previous: snapshot, snapshot: next }),
    workspace: () => ctx.store.dispatch({ type: "showDiff" }),
  }, onRequest);
};
