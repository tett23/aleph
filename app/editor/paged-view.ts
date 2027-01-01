// Pure model and single-buffer editing session for paged/column editing (docs/adr/0242).
// Keeps one manuscript buffer, selection, and undo history across all regions (I6).
import { manuscriptSha256, type ColumnFirst } from "../preview/layout-map.ts";
import type { PageLayout } from "../preview/page-link.ts";
import { breaksOf, regionsOf, type Boundary, type Region } from "./page-breaks.ts";

export type ViewMode = "continuous" | "paged";
export type CaretAffinity = "previous" | "next";
export type PagedLayoutState = "current" | "pending" | "failed";
export type PagedWritingMode = "horizontal" | "vertical";

export type PagedRegion = Region & {
  writingMode: PagedWritingMode;
  columns: number;
};

export type TextSelection = { anchor: number; head: number };
export type TextEdit = { from: number; to: number; insert: string };

export type PagedView = {
  mode: ViewMode;
  regions: PagedRegion[];
  boundaries: Boundary[];
  affinity: CaretAffinity;
  state: PagedLayoutState;
  reason: string | null;
  deferredLayout: boolean;
};

const graphemeSegmenter = new Intl.Segmenter("und", { granularity: "grapheme" });

/** Returns the start UTF-16 offset of the grapheme cluster immediately before `offset`. */
export const prevGraphemeStart = (text: string, offset: number): number => {
  if (offset <= 0) return 0;
  let prev = 0;
  for (const seg of graphemeSegmenter.segment(text)) {
    if (seg.index >= offset) break;
    prev = seg.index;
  }
  return prev;
};

/** Returns the end UTF-16 offset of the grapheme cluster starting at or containing `offset`. */
export const nextGraphemeEnd = (text: string, offset: number): number => {
  if (offset >= text.length) return text.length;
  for (const seg of graphemeSegmenter.segment(text)) {
    const end = seg.index + seg.segment.length;
    if (end > offset) return end;
  }
  return text.length;
};

/** Builds paged regions and break boundaries from a layout result, and what its columns hold of the file, for the current manuscript text. */
export const buildPagedRegions = (
  layout: PageLayout | undefined,
  columns: readonly ColumnFirst[] | null,
  file: string,
  text: string,
  textSha256: string,
  expectedMode?: "galley" | "final",
): { ok: true; regions: PagedRegion[]; boundaries: Boundary[] } | { ok: false; reason: string } => {
  if (!layout) return { ok: false, reason: "error[A03232]: 組版の対応表がないため、ページ・段組で編集できません。シートを保存してページを組みなおすと、編集できます" };
  if (!layout.map) {
    return layout.pagesJson.length > 0
      ? { ok: false, reason: "error[A03233]: pages.json だけでは段数が分からないため、ページ・段組で編集できません。設定の「Golem・shem・ktav・Sofel」で、対応表を出す版の Golem を選んでください" }
      : { ok: false, reason: "error[A03232]: 組版の対応表がないため、ページ・段組で編集できません。シートを保存してページを組みなおすと、編集できます" };
  }
  if (expectedMode && layout.map.mode !== expectedMode) {
    return { ok: false, reason: "error[A03234]: 選んでいる表示の組版の結果がないため、ページ・段組で編集できません。シートを保存してページを組みなおすと、編集できます" };
  }
  if (manuscriptSha256(layout.map, file) !== textSha256) {
    return { ok: false, reason: "error[A03235]: 組版の結果が今の原稿と合わないため、ページ・段組で編集できません。シートを保存してページを組みなおすと、編集できます" };
  }
  if (!columns) return { ok: false, reason: "error[A03232]: 組版の対応表がないため、ページ・段組で編集できません。シートを保存してページを組みなおすと、編集できます" };
  const res = regionsOf(layout.map, columns, file, text);
  if ("reason" in res) return { ok: false, reason: res.reason };
  const regions: PagedRegion[] = res.regions.map((r) => {
    const page = layout.map!.pages[r.page - 1];
    return {
      ...r,
      writingMode: page?.writingMode ?? "horizontal",
      columns: page?.columnRects.length ?? 1,
    };
  });
  const boundaries = breaksOf(layout.map, file, text, textSha256);
  return { ok: true, regions, boundaries };
};

/**
 * Shifts provisional region ranges and boundaries after a single manuscript edit:
 * - Boundaries after `edit.to` shift by the UTF-16 length delta.
 * - Insertions right at a boundary belong to the side indicated by `affinity`.
 * - Boundaries spanned by a replacement are temporarily merged.
 */
export const shiftPagedViewOnEdit = (
  regions: readonly PagedRegion[],
  boundaries: readonly Boundary[],
  edit: TextEdit,
  affinity: CaretAffinity,
  nextTextLength: number,
): { regions: PagedRegion[]; boundaries: Boundary[] } => {
  const delta = edit.insert.length - (edit.to - edit.from);
  const editableIndices: number[] = [];
  regions.forEach((r, idx) => { if (r.range) editableIndices.push(idx); });
  if (!editableIndices.length) return { regions: [...regions], boundaries: [...boundaries] };

  const path = regions[editableIndices[0]].range!.path;
  const splits: (number | null)[] = [];
  for (let i = 1; i < editableIndices.length; i++) {
    const b = regions[editableIndices[i]].range!.start;
    if (edit.from === edit.to) {
      if (b < edit.from) splits.push(b);
      else if (b > edit.from) splits.push(b + delta);
      else splits.push(affinity === "previous" ? b + edit.insert.length : b);
    } else {
      if (b < edit.from) splits.push(b);
      else if (b > edit.to) splits.push(b + delta);
      else if (edit.from < b && b < edit.to) splits.push(null);
      else if (b === edit.from) splits.push(edit.from);
      else splits.push(edit.from + edit.insert.length);
    }
  }

  const surviving: { editablePos: number; start: number }[] = [{ editablePos: 0, start: 0 }];
  for (let i = 1; i < editableIndices.length; i++) {
    const s = splits[i - 1];
    if (s === null) continue;
    if (s <= surviving[surviving.length - 1].start) continue;
    surviving.push({ editablePos: i, start: s });
  }
  while (surviving.length > 1 && surviving[surviving.length - 1].start >= nextTextLength) {
    surviving.pop();
  }

  const ownerRange = new Map<number, { path: string; start: number; end: number }>();
  surviving.forEach((entry, j) => {
    const end = j + 1 < surviving.length ? surviving[j + 1].start : nextTextLength;
    ownerRange.set(editableIndices[entry.editablePos], { path, start: entry.start, end });
  });

  const nextRegions = regions.map((r, idx): PagedRegion => {
    if (!r.range) return r;
    return { ...r, range: ownerRange.get(idx) ?? null };
  });

  const activeStarts = new Set(surviving.slice(1).map((s) => s.start));
  const nextBoundaries = boundaries.flatMap((b): Boundary[] => {
    let offset = b.offset;
    if (edit.from === edit.to) {
      if (offset > edit.from) offset += delta;
      else if (offset === edit.from && affinity === "previous") offset += edit.insert.length;
    } else {
      if (offset > edit.to) offset += delta;
      else if (edit.from < offset && offset < edit.to) return [];
      else if (offset === edit.to) offset = edit.from + edit.insert.length;
    }
    return activeStarts.has(offset) ? [{ ...b, offset }] : [];
  });

  return { regions: nextRegions, boundaries: nextBoundaries };
};

/** Returns the index in `regions` of the editable region that owns `offset` under `affinity`. */
export const regionIndexAtOffset = (
  regions: readonly PagedRegion[],
  offset: number,
  affinity: CaretAffinity,
): number => {
  const editable = regions
    .map((r, index) => ({ r, index }))
    .filter((x): x is { r: PagedRegion & { range: NonNullable<PagedRegion["range"]> }; index: number } => x.r.range !== null);
  if (!editable.length) return -1;
  for (let i = 0; i < editable.length; i++) {
    const { start, end } = editable[i].r.range;
    if (offset > start && offset < end) return editable[i].index;
    if (offset === start && (i === 0 || affinity === "next")) return editable[i].index;
    if (offset === end && (i === editable.length - 1 || affinity === "previous")) return editable[i].index;
  }
  return editable[editable.length - 1].index;
};

type HistoryEntry = {
  before: string;
  after: string;
  selectionBefore: TextSelection;
  selectionAfter: TextSelection;
  edit: TextEdit;
};

export type BufferDriver = {
  text: () => string;
  selection: () => TextSelection;
  dirty: () => boolean;
  canUndo: () => boolean;
  canRedo: () => boolean;
  select: (anchor: number, head: number) => void;
  replace: (edit: TextEdit, nextSelection: TextSelection) => void;
  undo: () => HistoryEntry | null;
  redo: () => HistoryEntry | null;
  markSaved: () => void;
};

/** Creates a single manuscript buffer with selection and undo/redo history. */
export const createBufferDriver = (initialText: string): BufferDriver => {
  let text = initialText;
  let savedText = initialText;
  let selection: TextSelection = { anchor: 0, head: 0 };
  const undoStack: HistoryEntry[] = [];
  const redoStack: HistoryEntry[] = [];

  const clamp = (n: number) => Math.max(0, Math.min(text.length, n));

  return {
    text: () => text,
    selection: () => ({ ...selection }),
    dirty: () => text !== savedText,
    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    select(anchor, head) {
      selection = { anchor: clamp(anchor), head: clamp(head) };
    },
    replace(edit, nextSelection) {
      const from = Math.max(0, Math.min(edit.from, edit.to, text.length));
      const to = Math.max(from, Math.min(Math.max(edit.from, edit.to), text.length));
      const next = text.slice(0, from) + edit.insert + text.slice(to);
      const entry: HistoryEntry = {
        before: text,
        after: next,
        selectionBefore: { ...selection },
        selectionAfter: {
          anchor: Math.max(0, Math.min(next.length, nextSelection.anchor)),
          head: Math.max(0, Math.min(next.length, nextSelection.head)),
        },
        edit: { from, to, insert: edit.insert },
      };
      text = next;
      selection = { ...entry.selectionAfter };
      undoStack.push(entry);
      redoStack.length = 0;
    },
    undo() {
      const entry = undoStack.pop();
      if (!entry) return null;
      text = entry.before;
      selection = { ...entry.selectionBefore };
      redoStack.push(entry);
      return entry;
    },
    redo() {
      const entry = redoStack.pop();
      if (!entry) return null;
      text = entry.after;
      selection = { ...entry.selectionAfter };
      undoStack.push(entry);
      return entry;
    },
    markSaved() {
      savedText = text;
    },
  };
};

/**
 * Creates a single-buffer editing session supporting both continuous and paged modes.
 * Switching modes preserves text, selection direction, caret, undo history, and dirty state.
 */
export const createPagedSession = (initialText: string) => {
  const buffer = createBufferDriver(initialText);
  let mode: ViewMode = "continuous";
  let regions: PagedRegion[] = [];
  let boundaries: Boundary[] = [];
  let affinity: CaretAffinity = "next";
  let state: PagedLayoutState = "current";
  let reason: string | null = null;
  let composing = false;
  let deferredLayout: { layout: PageLayout | undefined; columns: readonly ColumnFirst[] | null; file: string; sha256: string; expectedMode?: "galley" | "final" } | null = null;

  const applyLayoutNow = (
    layout: PageLayout | undefined,
    columns: readonly ColumnFirst[] | null,
    file: string,
    sha256: string,
    expectedMode?: "galley" | "final",
  ) => {
    const built = buildPagedRegions(layout, columns, file, buffer.text(), sha256, expectedMode);
    if (built.ok) {
      regions = built.regions;
      boundaries = built.boundaries;
      state = "current";
      reason = null;
    } else {
      state = "failed";
      reason = built.reason;
    }
  };

  const applyEdit = (edit: TextEdit, nextSel: TextSelection) => {
    buffer.replace(edit, nextSel);
    if (regions.length) {
      const shifted = shiftPagedViewOnEdit(regions, boundaries, edit, affinity, buffer.text().length);
      regions = shifted.regions;
      boundaries = shifted.boundaries;
      state = "pending";
    }
  };

  return {
    view: (): PagedView => ({
      mode,
      regions: [...regions],
      boundaries: [...boundaries],
      affinity,
      state,
      reason,
      deferredLayout: deferredLayout !== null,
    }),
    text: () => buffer.text(),
    selection: () => buffer.selection(),
    dirty: () => buffer.dirty(),
    activeRegionIndex: () => regionIndexAtOffset(regions, buffer.selection().head, affinity),
    setMode(nextMode: ViewMode) {
      mode = nextMode;
    },
    clickBoundary(offset: number, side: CaretAffinity) {
      affinity = side;
      buffer.select(offset, offset);
    },
    select(anchor: number, head: number, nextAffinity?: CaretAffinity) {
      if (nextAffinity) affinity = nextAffinity;
      buffer.select(anchor, head);
    },
    insert(str: string) {
      const sel = buffer.selection();
      const from = Math.min(sel.anchor, sel.head);
      const to = Math.max(sel.anchor, sel.head);
      const caret = from + str.length;
      applyEdit({ from, to, insert: str }, { anchor: caret, head: caret });
    },
    backspace() {
      const sel = buffer.selection();
      const text = buffer.text();
      if (sel.anchor !== sel.head) {
        const from = Math.min(sel.anchor, sel.head);
        const to = Math.max(sel.anchor, sel.head);
        applyEdit({ from, to, insert: "" }, { anchor: from, head: from });
        return;
      }
      if (sel.head <= 0) return;
      const from = prevGraphemeStart(text, sel.head);
      affinity = "previous";
      applyEdit({ from, to: sel.head, insert: "" }, { anchor: from, head: from });
    },
    deleteForward() {
      const sel = buffer.selection();
      const text = buffer.text();
      if (sel.anchor !== sel.head) {
        const from = Math.min(sel.anchor, sel.head);
        const to = Math.max(sel.anchor, sel.head);
        applyEdit({ from, to, insert: "" }, { anchor: from, head: from });
        return;
      }
      if (sel.head >= text.length) return;
      const to = nextGraphemeEnd(text, sel.head);
      affinity = "next";
      applyEdit({ from: sel.head, to, insert: "" }, { anchor: sel.head, head: sel.head });
    },
    move(dir: "left" | "right", extend: boolean) {
      const sel = buffer.selection();
      const text = buffer.text();
      if (!extend && sel.anchor !== sel.head) {
        const target = dir === "left" ? Math.min(sel.anchor, sel.head) : Math.max(sel.anchor, sel.head);
        buffer.select(target, target);
        return;
      }
      const nextHead = dir === "left" ? prevGraphemeStart(text, sel.head) : nextGraphemeEnd(text, sel.head);
      const nextAnchor = extend ? sel.anchor : nextHead;
      affinity = dir === "left" ? "previous" : "next";
      buffer.select(nextAnchor, nextHead);
    },
    copy() {
      const sel = buffer.selection();
      return buffer.text().slice(Math.min(sel.anchor, sel.head), Math.max(sel.anchor, sel.head));
    },
    cut() {
      const copied = this.copy();
      if (!copied) return "";
      const sel = buffer.selection();
      const from = Math.min(sel.anchor, sel.head);
      const to = Math.max(sel.anchor, sel.head);
      applyEdit({ from, to, insert: "" }, { anchor: from, head: from });
      return copied;
    },
    paste(str: string) {
      this.insert(str);
    },
    undo() {
      const entry = buffer.undo();
      if (!entry) return false;
      if (regions.length) {
        const inverse: TextEdit = {
          from: entry.edit.from,
          to: entry.edit.from + entry.edit.insert.length,
          insert: entry.before.slice(entry.edit.from, entry.edit.to),
        };
        const shifted = shiftPagedViewOnEdit(regions, boundaries, inverse, affinity, buffer.text().length);
        regions = shifted.regions;
        boundaries = shifted.boundaries;
        state = "pending";
      }
      return true;
    },
    redo() {
      const entry = buffer.redo();
      if (!entry) return false;
      if (regions.length) {
        const shifted = shiftPagedViewOnEdit(regions, boundaries, entry.edit, affinity, buffer.text().length);
        regions = shifted.regions;
        boundaries = shifted.boundaries;
        state = "pending";
      }
      return true;
    },
    setComposing(on: boolean) {
      composing = on;
      if (!on && deferredLayout) {
        const pending = deferredLayout;
        deferredLayout = null;
        applyLayoutNow(pending.layout, pending.columns, pending.file, pending.sha256, pending.expectedMode);
      }
    },
    applyLayout(layout: PageLayout | undefined, columns: readonly ColumnFirst[] | null, file: string, sha256: string, expectedMode?: "galley" | "final") {
      if (composing) {
        deferredLayout = { layout, columns, file, sha256, expectedMode };
        return;
      }
      deferredLayout = null;
      applyLayoutNow(layout, columns, file, sha256, expectedMode);
    },
    markLayoutFailed(msg: string) {
      state = "failed";
      reason = msg;
    },
  };
};
