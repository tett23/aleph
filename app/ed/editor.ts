import type { At } from "../ctx.ts";
import type { Change } from "../lsp/protocol.ts";
import type { MenuItem } from "../ui/dom.ts";
import type { ContextEdit } from "../lsp/context-actions.ts";
import { contextSelection, isContextMenuKey } from "../ui/context-menu-model.ts";
import { showContextMenu, textMenu } from "../ui/context-menu.ts";
// The editor of a sheet (docs/adr/0019), in horizontal or vertical writing:
// the core and the view, with the change marks and line numbers,
// key bindings, search, diagnostics, and what plugins (the LSP) add.
import { carryLineKeys } from "../carry.ts";
import { compareLines, markAtLine, type LineMark } from "../diff.ts";
import type { GutterSnapshot } from "../difftab/snapshot.ts";
import { attachDiffHover, isChangeMarker } from "./diff-hover.ts";
import { createDiffSource } from "./diff-source.ts";
import { diffText } from "./ime.ts";
import { caretAfter } from "../watch.ts";
import type { Grid } from "../store.ts";
import { filterItems, indent } from "./commands.ts";
import { createCore, type Core, type Tx } from "./core.ts";
import { matchKey } from "./keys.ts";
import { createHighlighter, languageOf } from "./lang.ts";
import { createCompletionList, createSearchPanel, panelHost, placePopup, popup, type SearchUi } from "./panels.ts";
import { fillHover, withDeps, type DepsCall, type DepsFound } from "../panini-deps.ts";
import { findAll, nearest, replacementOf, selectionMatches, type Match } from "./search.ts";
import type { Range } from "./spans.ts";
import { allSources, clampDiagnostics, diagLines, lineDiagnostics, RANK, withSource, type Diag, type Severity } from "./diag.ts";
import { createView, type View } from "./view.ts";
import { announce, byWeight, deletedAtEnd, isA11yCommand, NO_HOVER_HERE, runA11yCommand, type A11yEnv, type Problem } from "./a11y.ts";
import { combinedHoverLabel, HOVER_LABEL, keyboardHover, labelHover, returnTo } from "./hover-focus.ts";

export type { Diag };
export type CompletionItem = { label: string; detail?: string; apply: string; filterText?: string };

/** What a plugin (the LSP) adds to an editor. */
export type EditorPlugin = {
  /** Keys tried before the editor's own. */
  keys?: { id?: string; key: string; run: () => boolean }[];
  hover?: (pos: number) => Promise<string | null>;
  /** Completion at a position; `explicit` when asked for with Ctrl-Space. */
  complete?: (pos: number, explicit: boolean) => Promise<{ from: number; items: CompletionItem[] } | null>;
  /** Called with the editor once made; returns a cleanup. */
  attach?: (t: TextEditor) => (() => void) | void;
};

/** The parts of a text editor that features outside it use. */
export type TextEditor = {
  core: Core;
  view: View;
  /** Applies replacements as one undoable step and shows the caret. */
  apply: (rs: { from: number; to?: number; insert: string }[], kind: string) => void;
  setLayer: (name: string, ranges: Range[]) => void;
  /** Sets one source's diagnostics (the LSP's by default); other sources' stay (docs/adr/0030). */
  setDiagnostics: (list: Diag[], source?: string) => void;
  /** The tokenizer's colours, turned off once the server's semantic tokens arrive. */
  setFallbackColors: (on: boolean) => void;
  /** Every source's diagnostics, with 1-based lines and columns, for the bottom panel (docs/adr/0055). */
  diagnostics: () => { line: number; col: number; severity: Severity; message: string; source?: string }[];
  /** Runs one of the editor's commands by id (docs/adr/0023); false when it has none by that id. */
  command: (id: string) => boolean;
  /** Whether the editor has a command by that id. */
  hasCommand: (id: string) => boolean;
  completionVisible: () => boolean;
};

/** The editing commands of an editor, by id, that the palette and the keys run (docs/adr/0182). */
export type EditorCommands = Pick<TextEditor, "hasCommand" | "command">;

export type EditorSelection = { from: number; to: number; text: string; replace: (insert: string) => boolean };

/** What the formatting toolbar edits (docs/adr/0191): the text, the selection, one undoable replacement. */
export type FormatTarget = {
  text: () => string;
  selection: () => { from: number; to: number };
  /** Replaces a range as one undoable step and sets the selection; false when nothing changed. */
  replace: (edit: { from: number; to: number; insert: string }, select: { anchor: number; head: number }) => boolean;
  undo: () => void;
  focus: () => void;
};

export type Editor = {
  /** The text editor, or null for views that are not text (PDF, images, the plot) and for the Canvas editor. */
  edit: TextEditor | null;
  /** The editing commands: the text editor's, or the Canvas editor's own (docs/adr/0182); none for views that are not text. */
  commands?: EditorCommands;
  /** For an editor whose `edit` is null but whose text can be formatted (the Canvas editor, docs/adr/0191). */
  format?: FormatTarget;
  text: () => string;
  setText: (text: string) => void;
  applySymbolChanges?: (changes: Change[]) => boolean;
  /** Canvas's document revision, for rejecting asynchronous edits after any intervening change. */
  revision?: () => number | undefined;
  /** The disk's text put in as one edit (⌘Z undoes it), the caret kept at its line and column (docs/adr/0063). */
  fromOutside?: (text: string) => void;
  /** Draws a view of a file again after it changed outside (PDF, images). */
  reload?: () => void;
  caret?: () => At;
  /** The selection, and a replacement of it that applies only while the text and the selection stay as they were (docs/adr/0192). */
  selection?: () => EditorSelection | null;
  composing?: () => boolean;
  goto: (line: number, col?: number, focus?: boolean) => void;
  focus: () => void;
  setWidth: (chars: number) => void;
  setInvisibles: (on: boolean) => void;
  /** Refreshes the gutter comparison; forget it immediately when the sheet path changes. */
  refreshMarks: (reset?: boolean, forget?: boolean) => void;
  closeDiffHover?: () => void;
  /** After the screen reader setting changed (the Canvas editor's textarea, docs/adr/0197). */
  setScreenReader?: (on: boolean) => void;
  setVertical: (on: boolean) => void;
  /** Every source's diagnostics, with 1-based lines and columns, for the bottom panel and the status bar (docs/adr/0227). */
  diagnostics?: () => { line: number; col: number; severity: Severity; message: string; source?: string }[];
  destroy: () => void;
};

export type EditorOptions = {
  parent: HTMLElement;
  kind: string;
  text: string;
  grid: Grid;
  chars: number;
  invisibles: boolean;
  vertical: boolean;
  /** "prose" (body font) or "code". */
  style: "prose" | "code";
  /** The element that scrolls, when several sheets share one pane. */
  scroller?: HTMLElement;
  /** The text to mark changes against: null when not in HEAD, false when there is nothing to compare with. */
  base: () => Promise<string | null | false>;
  contextActions?: (text: string, from: number, to: number) => Promise<ContextEdit[]>;
  contextSymbols?: (text: string, at: number, current: () => boolean) => Promise<MenuItem[]>;
  onOpenDiff?: (snapshot: GutterSnapshot) => void;
  onChange: (text: string) => void;
  onSave: () => void;
  onFocus?: () => void;
  /** After the caret moves (for the status bar). */
  onCaret?: () => void;
  onCompletionChange?: () => void;
  plugins?: EditorPlugin[];
  /**
   * The app's key bindings (docs/adr/0034), asked before the editor's own
   * table; when given, the table is matched only for Escape (the editor's
   * commands are reached by id through `command`).
   */
  keys?: (e: KeyboardEvent) => boolean;
  /** After the diagnostics change (the bottom panel, docs/adr/0055). */
  onDiagnostics?: () => void;
  /** Items added to the context menu (docs/adr/0192). */
  menuItems?: () => MenuItem[];
  /** Rust's panini_deps, for the 係り受け section of P02005's hovers (docs/adr/0235). */
  paniniDeps?: (text: string, kind: string, from: number, to: number) => Promise<DepsFound | null>;
};

const HOVER_DELAY = 350;

export const createEditor = (o: EditorOptions): Editor => {
  const core = createCore(o.text);
  const plugins = o.plugins ?? [];
  const diffSource = createDiffSource(o.base);
  let comparison: { base: string | null; text: string; result: ReturnType<typeof compareLines> } | undefined;
  // The marks on screen and the text they belong to; kept, shifted, until a new comparison (docs/adr/0183).
  let shown: { text: string; marks: Map<number, LineMark> } = { text: o.text, marks: new Map() };
  const showMarks = (text: string, marks: Map<number, LineMark>) => {
    shown = { text, marks };
    view.setMarks(marks);
  };
  let marksTimer = 0;
  let search: { ui: SearchUi; matches: Match[] } | null = null;
  let completion: { list: ReturnType<typeof createCompletionList>; from: number } | null = null;
  let completeTimer = 0;
  let completeSeq = 0;
  let diagSources = new Map<string, Diag[]>();
  let lastSelMatch: { doc: ReturnType<Core["doc"]>; from: number; to: number } | undefined;
  // the hover the "show hover" command opened, which holds the focus (docs/adr/0197)
  let keyHover: { el: HTMLElement; life: AbortController } | null = null;
  const closeKeyHover = () => {
    keyHover?.life.abort();
    keyHover?.el.remove();
    keyHover = null;
  };

  const view: View = createView({
    parent: o.parent,
    core,
    highlighter: createHighlighter(languageOf(o.kind)),
    style: o.style,
    kind: o.kind,
    chars: o.chars,
    vertical: o.vertical,
    invisibles: o.invisibles,
    scroller: o.scroller,
    onKey: (e) => onKey(e),
    onFocus: o.onFocus,
    onBlur: () => closeCompletion(),
    onUpdate: (tx) => onUpdate(tx),
  });

  // ---- after each change ----

  const onUpdate = (tx: Tx | null) => {
    if (tx) {
      diffHover?.close();
      closeKeyHover();
      comparison = undefined;
      const now = core.text();
      showMarks(now, carryLineKeys(shown.marks, shown.text, now));
      o.onChange(now);
      clearTimeout(marksTimer);
      marksTimer = window.setTimeout(() => editor.refreshMarks(), 400);
      if (search) findMatches(false);
      if (tx.kind === "input.type" || (completion && tx.kind === "input.delete")) scheduleComplete(false);
      else closeCompletion();
      updateDiagLines();
    } else if (completion && (core.sel().head < completion.from || core.sel().anchor !== core.sel().head)) closeCompletion();
    // the gutter mark's popup stays while only the selection moves (docs/adr/0054)
    if (tx || hoverMark === null) hideHover();
    updateSelMatches();
    o.onCaret?.();
  };

  /** Refresh the derived layer for the current document and selection (docs/adr/0091). */
  const updateSelMatches = () => {
    const doc = core.doc();
    const range = core.range();
    if (lastSelMatch?.doc === doc && lastSelMatch.from === range.from && lastSelMatch.to === range.to) return;
    lastSelMatch = { doc, ...range };
    const ranges = selectionMatches(doc.toString(), range).map((m) => ({ ...m, cls: "ed-selmatch" }));
    if (!ranges.length && !core.layer("selmatch").length) return;
    core.setLayer("selmatch", ranges);
    view.selectionMatchesChanged();
  };

  // ---- keys ----

  const selectAll = () => {
    core.select({ anchor: 0, head: core.doc().length });
    updateSelMatches();
    view.syncSelection();
    o.onCaret?.();
  };

  const moveToLineEnd = () => {
    if (view.composing()) return false;
    const pos = core.doc().lineAt(core.sel().head).to;
    core.select({ anchor: pos, head: pos }, true);
    updateSelMatches();
    view.syncSelection();
    view.revealCaret();
    o.onCaret?.();
    return true;
  };

  const KEYS: { id?: string; key: string; run: () => boolean }[] = [
    { id: "file.save", key: "Mod-s", run: () => (o.onSave(), true) },
    { id: "editor.undo", key: "Mod-z", run: () => (core.undo() && view.revealCaret(), true) },
    { id: "editor.redo", key: "Mod-Shift-z", run: () => (core.redo() && view.revealCaret(), true) },
    { key: "Mod-y", run: () => (core.redo() && view.revealCaret(), true) },
    { id: "editor.selectAll", key: "Mod-a", run: () => (selectAll(), true) },
    { id: "editor.find", key: "Mod-f", run: () => (openSearch(), true) },
    { id: "editor.complete", key: "Ctrl-Space", run: () => (scheduleComplete(true), true) },
    { id: "editor.dismissCompletion", key: "Escape", run: () => {
      if (!completion || view.composing()) return false;
      closeCompletion();
      return true;
    } },
    { id: "editor.moveToLineEnd", key: "Ctrl-e", run: moveToLineEnd },
    { id: "editor.indent", key: "Tab", run: () => (doIndent(1), true) },
    { id: "editor.outdent", key: "Shift-Tab", run: () => (doIndent(-1), true) },
    {
      key: "Escape",
      run: () => {
        if (hoverEl) return hideHover(), true;
        if (search) return closeSearch(), true;
        return false;
      },
    },
  ];

  const onKey = (e: KeyboardEvent): boolean => {
    if (completion && completion.list.key(e)) return true;
    if (o.keys) {
      if (o.keys(e)) return true;
      return KEYS.some((k) => !k.id && k.key === "Escape" && matchKey(k.key, e) && k.run());
    }
    for (const p of plugins) for (const k of p.keys ?? []) if (matchKey(k.key, e) && k.run()) return true;
    for (const k of KEYS) if (matchKey(k.key, e) && k.run()) return true;
    return false;
  };

  const doIndent = (dir: 1 | -1) => {
    const rs = indent(core.doc(), core.range(), dir);
    if (!rs.length) return;
    // the selection maps through the change, so it keeps covering the same lines
    core.apply(rs, "indent");
    view.syncSelection();
    view.revealCaret();
  };

  // ---- completion ----

  const closeCompletion = () => {
    const wasVisible = completion !== null;
    completion?.list.close();
    completion = null;
    clearTimeout(completeTimer);
    completeSeq++;
    if (wasVisible) o.onCompletionChange?.();
  };

  const scheduleComplete = (explicit: boolean) => {
    const p = plugins.find((x) => x.complete);
    if (!p) return;
    clearTimeout(completeTimer);
    const seq = ++completeSeq;
    completeTimer = window.setTimeout(async () => {
      const selection = core.sel();
      const pos = selection.head;
      const r = await p.complete!(pos, explicit).catch(() => null);
      if (seq !== completeSeq || core.sel() !== selection || view.composing()) return;
      closeCompletion();
      if (!r) return;
      const items = filterItems(r.items, core.doc().slice(r.from, pos));
      const at = view.coordsAt(pos);
      if (!items.length || !at) return;
      completion = {
        from: r.from,
        list: createCompletionList(at, view.isVertical(), items, (i) => {
          const to = core.sel().head;
          closeCompletion();
          core.apply([{ from: r.from, to, insert: i.apply }], "input.complete", { anchor: r.from + i.apply.length, head: r.from + i.apply.length });
          view.revealCaret();
        }),
      };
      o.onCompletionChange?.();
    }, explicit ? 0 : 120);
  };

  // ---- hover ----

  let hoverEl: HTMLElement | null = null;
  // the 係り受け of P02005 in the three hovers, read from the text at the time (docs/adr/0235)
  const depsCall: DepsCall | undefined = o.paniniDeps && ((text, from, to) => o.paniniDeps!(text, o.kind, from, to));
  const docText = () => core.doc().toString();
  let hoverTimer = 0;
  let hoverSeq = 0;
  // the gutter mark whose line the popup shows (docs/adr/0054)
  let hoverMark: number | null = null;
  const hideHover = () => {
    clearTimeout(hoverTimer);
    hoverSeq++;
    hoverEl?.remove();
    hoverEl = null;
    hoverMark = null;
  };
  const onMouseMove = (e: MouseEvent) => {
    if (diffHover && isChangeMarker(e.target)) return hideHover();
    if (hoverMark !== null && hoverMark === markLine(markAt(e.target))) return;
    if (e.buttons) return hideHover();
    if (hoverEl && hoverEl.contains(e.target as Node)) return;
    hideHover();
    const mark = markAt(e.target);
    if (mark) return void (hoverTimer = window.setTimeout(() => showLineDiags(mark), HOVER_DELAY));
    const { clientX: x, clientY: y } = e;
    hoverTimer = window.setTimeout(async () => {
      const seq = hoverSeq;
      const pos = view.posAtCoords(x, y);
      if (pos === null) return;
      // only over the text itself: the character at the position must be near the pointer
      const at = view.coordsAt(pos);
      if (!at || Math.hypot(at.left - x, (at.top + at.bottom) / 2 - y) > 40) return;
      const here = currentDiags().filter((d) => d.from <= pos && pos <= d.to);
      const plugin = plugins.find((p) => p.hover);
      const text = plugin ? await plugin.hover!(pos).catch(() => null) : null;
      if (seq !== hoverSeq || (!here.length && !text)) return;
      const html = withDeps(here, diagHtml) + (text ? `<div class="hover">${escape(text)}</div>` : "");
      const vertical = view.isVertical();
      const el = popup("ed-hover", at, vertical, html);
      hoverEl = el;
      fillHover(el, here, depsCall, docText, () => placePopup(el, at, vertical));
      // a dialog for the screen reader, named by what it holds; the focus stays in the text (docs/adr/0197 I13)
      labelHover(hoverEl, here.length && text ? combinedHoverLabel(true) : here.length ? HOVER_LABEL.problem : HOVER_LABEL.lsp);
      hoverEl.addEventListener("mouseleave", hideHover);
    }, HOVER_DELAY);
  };
  const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  // the gutter mark: its line's diagnostics, whatever their range (docs/adr/0054)
  // the slot the mark sits in (the line's height, 14 px wide) is the target, not only the 9 px dot
  const markAt = (t: EventTarget | null) => {
    const slot = t instanceof Element ? t.closest(".ed-gut .dg-slot") : null;
    return slot?.querySelector(".dg") ? slot : null;
  };
  const markLine = (mark: Element | null) => Number(mark?.closest<HTMLElement>(".ed-line")?.dataset.line) || null;
  const diagHtml = (d: Diag) => `<div class="hover-diag sev-${d.severity}">${escape(d.message)}</div>`;
  const showLineDiags = (mark: Element) => {
    const n = markLine(mark);
    const list = n ? lineDiagnostics(core.doc(), currentDiags(), n) : [];
    if (!list.length) return;
    hideHover();
    const r = mark.getBoundingClientRect();
    // below the mark in vertical writing (the gutter is above the line), to its lower right in horizontal
    const at = view.isVertical() ? r : new DOMRect(r.right, r.top, 0, r.height);
    const el = popup("ed-hover", at, false, withDeps(list, diagHtml));
    hoverEl = el;
    fillHover(el, list, depsCall, docText, () => placePopup(el, at, false));
    labelHover(hoverEl, HOVER_LABEL.problem);
    hoverMark = n;
    hoverEl.addEventListener("mouseleave", (e) => {
      if (markLine(markAt(e.relatedTarget)) !== hoverMark) hideHover();
    });
  };
  // a press on the mark shows them at once and leaves the caret where it is
  view.content.addEventListener(
    "mousedown",
    (e) => {
      const mark = markAt(e.target);
      if (!mark || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      showLineDiags(mark);
    },
    true,
  );
  const openEditorMenu = (event: MouseEvent | KeyboardEvent, at: number, point?: { x: number; y: number }) => {
    const selection = contextSelection(core.sel(), at);
    core.select(selection, true);
    view.syncSelection();
    onUpdate(null);
    const document = core.doc();
    const { from, to } = core.range();
    const current = () => view.root.isConnected && !view.root.closest("[hidden]") && !view.composing()
      && core.doc() === document && core.sel().anchor === selection.anchor && core.sel().head === selection.head;
    const actions = textMenu({
      selected: document.slice(from, to), current,
      replace: (insert, action) => {
        const text = insert.replace(/\r\n?/g, "\n");
        const caret = from + text.length;
        view.focus();
        core.apply([{ from, to, insert: text }], "input." + action, { anchor: caret, head: caret });
        view.revealCaret();
      },
      selectAll: () => { view.focus(); selectAll(); },
    });
    const extra = o.menuItems?.() ?? [];
    if (extra.length) actions.push("-", ...extra);
    const here = currentDiags().filter(d => d.from <= at && at <= d.to);
    if (here.length) actions.unshift({ label: "診断の詳細を表示", run: () => {
      if (!current()) return;
      hideHover();
      const rect = view.coordsAt(at);
      if (rect) {
        hoverEl = popup("ed-hover", rect, view.isVertical(), here.map(diagHtml).join(""));
        labelHover(hoverEl, HOVER_LABEL.problem);
      }
    } }, "-");
    hideHover();
    const append = showContextMenu(event, view.content, actions, point);
    void o.contextSymbols?.(document.toString(), at, current).then(items => {
      if (items.length && current()) append?.(["-", ...items]);
    });
    void o.contextActions?.(document.toString(), from, to).then(results => {
      if (!current() || !results.length) return;
      append?.(["-", ...results.map(({ label, changes }) => ({
        label, run: () => {
          if (!current()) return;
          view.focus();
          core.apply(changes, "input.codeAction");
          view.revealCaret();
        },
      }))]);
    });
  };
  view.content.addEventListener("contextmenu", event => {
    if (view.composing() || isChangeMarker(event.target)) return;
    const mark = markAt(event.target);
    if (mark) {
      showContextMenu(event, view.content, [{ label: "診断の詳細を表示", run: () => showLineDiags(mark) }]);
      return;
    }
    const at = view.posAtCoords(event.clientX, event.clientY);
    if (at !== null) openEditorMenu(event, at);
  });
  view.content.addEventListener("keydown", event => {
    if (view.composing() || event.isComposing || event.keyCode === 229 || !isContextMenuKey(event)) return;
    const at = core.sel().head;
    view.revealCaret();
    const rect = view.coordsAt(at);
    openEditorMenu(event, at, rect ? { x: rect.left, y: rect.bottom } : undefined);
  }, true);
  view.content.addEventListener("mousemove", onMouseMove);
  view.content.addEventListener("mouseleave", (e) => {
    if (!hoverEl?.contains(e.relatedTarget as Node)) hideHover();
  });

  const diffHover = o.onOpenDiff && attachDiffHover(view.content, (line) => {
    if (!comparison) return null;
    const { base, text, result } = comparison;
    const selected = markAtLine(result, line);
    return selected.length ? { base, text, runs: result.runs, selected, line } : null;
  }, o.onOpenDiff, hideHover);

  // ---- the gutter's marks and the hovers from the keyboard (docs/adr/0197) ----

  /** The diagnostics as problems, weighed by RANK. */
  const problems = (): Problem[] => {
    const doc = core.doc();
    return currentDiags().map((d) => {
      const line = doc.lineAt(d.from);
      return {
        from: d.from, to: d.to, line: line.number, column: d.from - line.from + 1, severity: d.severity, message: d.message, rank: -RANK[d.severity],
        ...(d.rule === undefined ? {} : { rule: d.rule }),
      };
    });
  };
  // where a hover opened from the keyboard gives the focus back, with the caret it had
  const textFocus = {
    focus: () => view.focus(),
    selection: () => ({ anchor: core.sel().anchor, head: core.sel().head }),
    select: (selection: { anchor: number; head: number }) => {
      core.select(selection, true);
      view.syncSelection();
    },
  };
  const showHoverAtCaret = async () => {
    const pos = core.sel().head;
    const doc = core.doc();
    const n = doc.lineAt(pos).number;
    const here = problems().filter((p) => p.line === n).sort(byWeight);
    const plugin = plugins.find((p) => p.hover);
    const text = plugin ? await plugin.hover!(pos).catch(() => null) : null;
    if (core.doc() !== doc || core.sel().head !== pos || view.composing()) return;
    if (!text && !here.length) return announce(NO_HOVER_HERE);
    view.revealCaret();
    const at = view.coordsAt(pos);
    if (!at) return;
    hideHover();
    closeKeyHover();
    diffHover?.close();
    const html = withDeps(here, (p) => `<div class="hover-diag sev-${p.severity}">${escape(p.message)}</div>`)
      + (text ? `<div class="hover">${escape(text)}</div>` : "");
    const vertical = view.isVertical();
    const el = popup("ed-hover", at, vertical, html);
    fillHover(el, here, depsCall, docText, () => placePopup(el, at, vertical));
    const life = new AbortController();
    keyHover = { el, life };
    // a press outside closes it
    document.addEventListener("mousedown", (e) => {
      if (!(e.target instanceof Node && el.contains(e.target))) closeKeyHover();
    }, { capture: true, signal: life.signal });
    keyboardHover(el, combinedHoverLabel(here.length > 0), { close: closeKeyHover, back: textFocus });
  };
  const a11y: A11yEnv = {
    caret: () => core.sel().head,
    lineOf: (offset) => core.doc().lineAt(offset).number - 1,
    lineStart: (line) => core.doc().line(Math.max(1, Math.min(core.doc().lines, line + 1))).from,
    problems,
    marks: () => shown.marks,
    deletedAtEnd: (line) => deletedAtEnd(comparison?.result, line),
    goTo: (pos) => {
      core.select({ anchor: pos, head: pos }, true);
      updateSelMatches();
      view.syncSelection();
      view.revealCaret();
      o.onCaret?.();
    },
    announce,
    showHover: () => void showHoverAtCaret(),
    showChange: (line) => !!diffHover && diffHover.showFocused(line, returnTo(textFocus)),
    openChange: (line) => !!diffHover && diffHover.openAt(line),
  };

  // ---- search ----

  const findMatches = (move: boolean) => {
    if (!search) return;
    const q = search.ui.query();
    search.matches = findAll(core.text(), q);
    const cur = search.matches.findIndex((m) => m.from === core.range().from && m.to === core.range().to);
    core.setLayer(
      "search",
      search.matches.map((m, i) => ({ ...m, cls: i === cur ? "ed-match ed-match-cur" : "ed-match" })),
    );
    view.layersChanged();
    search.ui.setCount(cur + 1, search.matches.length);
    if (move && cur < 0) gotoMatch(1, core.range().from);
  };

  const gotoMatch = (dir: 1 | -1, from = dir > 0 ? core.range().to : core.range().from) => {
    if (!search) return;
    const m = nearest(search.matches, from, dir);
    if (!m) return findMatches(false);
    core.select({ anchor: m.from, head: m.to }, true);
    updateSelMatches();
    view.scrollToPos(m.from, true);
    view.syncSelection();
    findMatches(false);
  };

  const openSearch = () => {
    const sel = core.selectedText();
    if (!search) {
      const ui = createSearchPanel(panelHost(view.root), {
        change: () => findMatches(true),
        next: (dir) => gotoMatch(dir),
        replace: () => {
          if (!search) return;
          const q = search.ui.query();
          const { from, to } = core.range();
          const m = search.matches.find((x) => x.from === from && x.to === to);
          if (m) {
            const insert = replacementOf(core.doc().slice(m.from, m.to), q, q.replace);
            core.apply([{ from: m.from, to: m.to, insert }], "replace", { anchor: m.from + insert.length, head: m.from + insert.length });
          }
          findMatches(false);
          gotoMatch(1);
        },
        replaceAll: () => {
          if (!search || !search.matches.length) return;
          const q = search.ui.query();
          const text = core.text();
          core.apply(
            search.matches.map((m) => ({ from: m.from, to: m.to, insert: replacementOf(text.slice(m.from, m.to), q, q.replace) })),
            "replace",
          );
          findMatches(false);
        },
        close: () => closeSearch(),
      });
      search = { ui, matches: [] };
    }
    search.ui.focus(sel && !sel.includes("\n") ? sel : undefined);
    findMatches(false);
  };

  const closeSearch = () => {
    search?.ui.close();
    search = null;
    core.setLayer("search", []);
    view.layersChanged();
    view.focus();
  };

  // ---- diagnostics ----

  const currentDiags = (): Diag[] => core.layer("diag").map((r) => ({ ...(r as Range & Diag), from: r.from, to: r.to }));

  const updateDiagLines = () => view.setDiagLines(diagLines(core.doc(), currentDiags()));

  const text: TextEditor = {
    core,
    view,
    apply: (rs, kind) => {
      core.apply(
        rs.map((r) => ({ from: r.from, to: r.to ?? r.from, insert: r.insert })),
        kind,
      );
      view.revealCaret();
    },
    setLayer: (name, ranges) => {
      core.setLayer(name, ranges);
      view.whenIdle(() => view.layersChanged());
    },
    setDiagnostics: (list, source = "default") => {
      diagSources = withSource(diagSources, source, list);
      core.setLayer("diag", clampDiagnostics(core.doc(), allSources(diagSources)));
      view.whenIdle(() => {
        updateDiagLines();
        view.layersChanged();
        o.onDiagnostics?.();
      });
    },
    setFallbackColors: (on) => view.toggleClass("no-fallback", !on),
    command: (id) => {
      // a plugin's command first (the LSP's ⌘S formats before saving), then the editor's own
      for (const p of plugins) for (const k of p.keys ?? []) if (k.id === id && k.run()) return true;
      if (isA11yCommand(id)) return runA11yCommand(id, a11y);
      const k = KEYS.find((x) => x.id === id);
      return k ? k.run() : false;
    },
    hasCommand: (id) => plugins.some((p) => p.keys?.some((k) => k.id === id)) || KEYS.some((x) => x.id === id) || isA11yCommand(id),
    completionVisible: () => completion !== null,
    diagnostics: () =>
      currentDiags().map((d) => {
        const l = core.doc().lineAt(d.from);
        return { line: l.number, col: d.from - l.from + 1, severity: d.severity, message: d.message, source: d.source };
      }),
  };

  const editor: Editor = {
    edit: text,
    commands: { hasCommand: text.hasCommand, command: text.command },
    diagnostics: () => text.diagnostics(),
    text: () => core.text(),
    setText: (t) => view.whenIdle(() => t !== core.text() && core.setText(t)),
    fromOutside: (t) =>
      view.whenIdle(() => {
        const before = core.text();
        const d = diffText(before, t);
        if (!d) return;
        const caret = caretAfter(before, core.sel().head, t);
        // its own step in the history
        core.select(core.sel(), true);
        core.apply([d], "external", { anchor: caret, head: caret });
        core.select(core.sel(), true);
        view.syncSelection();
      }),
    caret: () => {
      const offset = core.sel().head;
      const line = core.doc().lineAt(offset);
      return { line: line.number, col: offset - line.from };
    },
    selection: () => {
      const document = core.doc();
      const selection = core.sel();
      const { from, to } = core.range();
      return {
        from, to, text: document.slice(from, to),
        replace: (insert) => {
          if (view.composing() || core.doc() !== document || core.sel().anchor !== selection.anchor || core.sel().head !== selection.head) return false;
          const caret = from + insert.length;
          view.focus();
          core.apply([{ from, to, insert }], "input.variant", { anchor: caret, head: caret });
          view.revealCaret();
          return true;
        },
      };
    },
    composing: view.composing,
    goto: (line, col = 0, focus = true) => {
      const l = core.doc().line(Math.max(1, Math.min(core.doc().lines, line)));
      const pos = Math.min(l.to, l.from + col);
      core.select({ anchor: pos, head: pos }, true);
      updateSelMatches();
      view.scrollToPos(pos, true);
      if (focus) view.focus();
      o.onCaret?.();
    },
    focus: () => view.focus(),
    setWidth: (chars) => view.setChars(chars),
    setInvisibles: (on) => view.setInvisibles(on),
    refreshMarks: async (reset = false, forget = false) => {
      if (forget) {
        diffHover?.close();
        comparison = undefined;
        showMarks(core.text(), new Map());
      }
      const base = await diffSource.get(reset)();
      if (base === undefined) return;
      const t = core.text();
      if (base === false) {
        if (comparison) diffHover?.close();
        comparison = undefined;
      } else if (!comparison || comparison.base !== base || comparison.text !== t) {
        diffHover?.close();
        comparison = { base, text: t, result: compareLines(base, t) };
      }
      showMarks(t, comparison?.result.marks ?? new Map());
    },
    closeDiffHover: diffHover ? diffHover.close : undefined,
    setVertical: (on) => view.setVertical(on),
    destroy: () => {
      clearTimeout(marksTimer);
      diffHover?.destroy();
      diffSource.invalidate();
      closeCompletion();
      hideHover();
      closeKeyHover();
      search?.ui.close();
      cleanups.forEach((f) => f());
      view.destroy();
    },
  };
  const cleanups = plugins.flatMap((p) => {
    const c = p.attach?.(text);
    return c ? [c] : [];
  });
  void editor.refreshMarks();
  return editor;
};
