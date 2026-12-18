// DOM surface for paged/column editing (docs/adr/0242): renders page/column regions backed by a
// single Editor buffer so text, selection, and undo history stay unified across all regions (I6).
import type { Ctx } from "../ctx.ts";
import { esc } from "../esc.ts";
import type { Doc } from "../store.ts";
import type { Editor } from "./types.ts";
import {
  nextGraphemeEnd, prevGraphemeStart, regionIndexAtOffset, shiftPagedViewOnEdit,
  type CaretAffinity, type PagedLayoutState, type PagedRegion,
} from "./paged-view.ts";

export type PagedSurface = {
  update: (next: { regions: PagedRegion[]; state: PagedLayoutState; reason: string | null }) => void;
  composing: () => boolean;
  onCompositionEnd: (cb: () => void) => void;
  destroy: () => void;
};

const minimalDiff = (before: string, after: string): { from: number; to: number; insert: string } => {
  let start = 0;
  const minLen = Math.min(before.length, after.length);
  while (start < minLen && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before.charCodeAt(endBefore - 1) === after.charCodeAt(endAfter - 1)) {
    endBefore--;
    endAfter--;
  }
  return { from: start, to: endBefore, insert: after.slice(start, endAfter) };
};

export const mountPagedEditor = (
  editor: Editor,
  ctx: Ctx,
  docOf: () => Doc | undefined,
  onExit: () => void,
): PagedSurface | null => {
  const host = editor.container?.parentElement;
  if (!editor.container || !host) return null;

  const root = document.createElement("div");
  root.className = "paged-editor";
  const bar = document.createElement("div");
  bar.className = "paged-bar";
  const statusEl = document.createElement("span");
  statusEl.className = "paged-status";
  const exitBtn = document.createElement("button");
  exitBtn.type = "button";
  exitBtn.className = "btn small";
  exitBtn.textContent = "通常表示に戻す";
  exitBtn.addEventListener("click", onExit);
  bar.append(statusEl, exitBtn);

  const pagesEl = document.createElement("div");
  pagesEl.className = "paged-pages";
  root.append(bar, pagesEl);

  editor.container.hidden = true;
  host.append(root);

  let regions: PagedRegion[] = [];
  let state: PagedLayoutState = "current";
  let reason: string | null = null;
  let affinity: CaretAffinity = "next";
  let isComposing = false;
  let afterComposition: (() => void) | null = null;
  let internalEdit = false;
  const inputs = new Map<number, HTMLTextAreaElement>();

  const selection = () => editor.selectionOffsets?.() ?? (() => {
    const r = editor.range();
    return { anchor: r.from, head: r.to };
  })();

  const applySingleEdit = (edit: { from: number; to: number; insert: string }, anchor: number, head: number) => {
    internalEdit = true;
    try {
      if (editor.format) {
        editor.format.replace(edit, { anchor, head });
      } else {
        editor.apply([edit], "paged");
        editor.select?.(anchor, head);
      }
      const shifted = shiftPagedViewOnEdit(regions, [], edit, affinity, editor.text().length);
      regions = shifted.regions;
      state = "pending";
      render();
      syncFocusAndSelection(anchor, head);
    } finally {
      internalEdit = false;
    }
  };

  const syncFocusAndSelection = (anchor: number, head: number) => {
    const idx = regionIndexAtOffset(regions, head, affinity);
    const ta = inputs.get(idx);
    const range = regions[idx]?.range;
    if (!ta || !range) return;
    if (document.activeElement !== ta) ta.focus();
    const localAnchor = Math.max(0, Math.min(ta.value.length, anchor - range.start));
    const localHead = Math.max(0, Math.min(ta.value.length, head - range.start));
    ta.setSelectionRange(Math.min(localAnchor, localHead), Math.max(localAnchor, localHead), localAnchor > localHead ? "backward" : "forward");
  };

  const renderStatus = () => {
    if (state === "failed" && reason) {
      statusEl.textContent = reason;
      statusEl.dataset.state = "failed";
    } else if (state === "pending") {
      statusEl.textContent = "再組版待ち";
      statusEl.dataset.state = "pending";
    } else {
      statusEl.textContent = "ページ・段組で編集";
      statusEl.dataset.state = "current";
    }
  };

  const render = () => {
    renderStatus();
    inputs.clear();
    pagesEl.innerHTML = "";
    if (state === "failed" && !regions.length) return;

    const text = editor.text();
    const byPage = new Map<number, { region: PagedRegion; index: number }[]>();
    regions.forEach((region, index) => {
      const list = byPage.get(region.page) ?? [];
      list.push({ region, index });
      byPage.set(region.page, list);
    });

    for (const [pageNum, cols] of byPage) {
      const pageEl = document.createElement("section");
      pageEl.className = "paged-page";
      const wm = cols[0]?.region.writingMode ?? "horizontal";
      const colsEl = document.createElement("div");
      colsEl.className = `paged-cols ${wm}`;

      for (const { region, index } of cols) {
        const colEl = document.createElement("div");
        colEl.className = "paged-col";
        const headEl = document.createElement("div");
        headEl.className = "paged-col-head";
        headEl.textContent = region.columns > 1
          ? `${pageNum} ページ · 第 ${region.column} 段／全 ${region.columns} 段`
          : `${pageNum} ページ`;
        colEl.append(headEl);

        if (region.range) {
          const range = region.range;
          const ta = document.createElement("textarea");
          ta.className = `paged-col-input ${wm}`;
          ta.spellcheck = false;
          ta.value = text.slice(range.start, range.end);
          ta.setAttribute("aria-label", headEl.textContent);
          inputs.set(index, ta);

          ta.addEventListener("focus", () => {
            if (ta.selectionStart === 0 && ta.selectionEnd === 0) affinity = "next";
            else if (ta.selectionStart === ta.value.length && ta.selectionEnd === ta.value.length) affinity = "previous";
          });

          ta.addEventListener("select", () => {
            if (isComposing) return;
            const start = range.start + (ta.selectionStart ?? 0);
            const end = range.start + (ta.selectionEnd ?? 0);
            if (ta.selectionStart === ta.selectionEnd) {
              affinity = (ta.selectionStart ?? 0) === 0 ? "next" : (ta.selectionStart ?? 0) === ta.value.length ? "previous" : affinity;
            }
            const dir = ta.selectionDirection === "backward";
            editor.select?.(dir ? end : start, dir ? start : end);
          });

          ta.addEventListener("compositionstart", () => { isComposing = true; });
          ta.addEventListener("compositionend", () => {
            isComposing = false;
            const cb = afterComposition;
            afterComposition = null;
            cb?.();
          });

          ta.addEventListener("input", () => {
            if (isComposing) return;
            const prevSlice = editor.text().slice(range.start, range.end);
            const diff = minimalDiff(prevSlice, ta.value);
            if (diff.from === diff.to && !diff.insert) return;
            const caret = range.start + (ta.selectionEnd ?? diff.from + diff.insert.length);
            applySingleEdit({ from: range.start + diff.from, to: range.start + diff.to, insert: diff.insert }, caret, caret);
          });

          ta.addEventListener("keydown", (e) => {
            if (isComposing) return;
            const mod = e.metaKey || e.ctrlKey;
            if (mod && e.key.toLowerCase() === "z") {
              e.preventDefault();
              editor.commands.command(e.shiftKey ? "editor.redo" : "editor.undo");
              const sel = selection();
              render();
              syncFocusAndSelection(sel.anchor, sel.head);
              return;
            }
            if (e.key === "Backspace" && ta.selectionStart === 0 && ta.selectionEnd === 0 && range.start > 0) {
              e.preventDefault();
              const prev = prevGraphemeStart(editor.text(), range.start);
              affinity = "previous";
              applySingleEdit({ from: prev, to: range.start, insert: "" }, prev, prev);
              return;
            }
            if (e.key === "Delete" && ta.selectionStart === ta.value.length && ta.selectionEnd === ta.value.length && range.end < editor.text().length) {
              e.preventDefault();
              const next = nextGraphemeEnd(editor.text(), range.end);
              affinity = "next";
              applySingleEdit({ from: range.end, to: next, insert: "" }, range.end, range.end);
              return;
            }
            if (e.key === "ArrowLeft" && !e.shiftKey && ta.selectionStart === 0 && ta.selectionEnd === 0 && range.start > 0) {
              e.preventDefault();
              affinity = "previous";
              editor.select?.(range.start, range.start);
              syncFocusAndSelection(range.start, range.start);
              return;
            }
            if (e.key === "ArrowRight" && !e.shiftKey && ta.selectionStart === ta.value.length && ta.selectionEnd === ta.value.length && range.end < editor.text().length) {
              e.preventDefault();
              affinity = "next";
              editor.select?.(range.end, range.end);
              syncFocusAndSelection(range.end, range.end);
            }
          });

          colEl.append(ta);
        } else if (region.otherFile) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "btn small paged-other-btn";
          btn.innerHTML = `別ファイル: ${esc(region.otherFile)}`;
          const other = region.otherFile;
          btn.addEventListener("click", () => {
            const project = docOf()?.project;
            if (!project) return;
            void ctx.open([`${project.replace(/\/+$/, "")}/${other}`]);
          });
          colEl.append(btn);
        } else {
          const empty = document.createElement("div");
          empty.className = "paged-empty";
          empty.textContent = "空き";
          colEl.append(empty);
        }
        colsEl.append(colEl);
      }
      pageEl.append(colsEl);
      pagesEl.append(pageEl);
    }
  };

  const offText = editor.onTextChange?.(() => {
    if (internalEdit) return;
    state = "pending";
    render();
  });

  return {
    update(next) {
      regions = next.regions;
      state = next.state;
      reason = next.reason;
      const sel = selection();
      render();
      syncFocusAndSelection(sel.anchor, sel.head);
    },
    composing: () => isComposing || editor.composing(),
    onCompositionEnd(cb) {
      if (!isComposing) cb();
      else afterComposition = cb;
    },
    destroy() {
      offText?.();
      const sel = selection();
      root.remove();
      editor.container!.hidden = false;
      editor.select?.(sel.anchor, sel.head);
      editor.focus();
    },
  };
};
