import type { At, Ctx } from "../../ctx.ts";
import { golemResults, runDiag, subscribeGolemResults } from "../../diag/mount.ts";
import type { Diagnostic } from "../../diag/parse.ts";
import { announce, deletedAtEnd, describeLine, isA11yCommand, NO_HOVER_HERE, runA11yCommand, type A11yEnv, type Problem } from "../../ed/a11y.ts";
import { combinedHoverLabel, keyboardHover, returnTo } from "../../ed/hover-focus.ts";
import { esc } from "../../esc.ts";
import { carryLineKeys, carryRanges } from "../../carry.ts";
import { compareLines, type LineMark } from "../../diff.ts";
import { attachGutterDiffHover } from "../../ed/diff-hover.ts";
import type { GutterSnapshot } from "../../difftab/snapshot.ts";
import { attachDiagnosticHover } from "./diagnostic-hover.ts";
import { CANVAS_ORDER, checkProblems, createCheckDiagnostics, editorDiagnostics, lineDiagnostics, type LineDiagnostic } from "./check-diagnostics.ts";
import { api } from "../../api.ts";
import { fillHover, withDeps, type DepsCall } from "../../panini-deps.ts";
import { editorPath, startSheetChecks } from "../../sheet-checks.ts";
import { watchComposition } from "../../compositionmount.ts";
import type { Composition } from "../../composition.ts";
import { createDiffSource } from "../../ed/diff-source.ts";
import type { Editor, EditorPlugin, TextChange } from "../types.ts";
import { canvasCommands, joinHovers } from "./plugins.ts";
import { createHighlighter, languageOf } from "../../ed/lang.ts";
import { textOf } from "../../ed/text.ts";
import { attachCanvasLspDiagnostics, contextActionsAt, contextSymbolsAt, semanticTokensFor, subscribeSemanticTokens } from "../../lsp/mount.ts";
import { applyChanges, type Change, type TokenRange } from "../../lsp/protocol.ts";
import { applyOnce, oneEdit } from "./apply-changes.ts";
import { bindingsOf, dispatchKey, keyContextChanged } from "../../keybind.ts";
import { isMac, matchKey } from "../../ed/keys.ts";
import { EDITOR_COMMANDS } from "../editor-commands.ts";
import { createCompletionList, createSearchPanel, panelHost, placePopup, popup, type SearchUi } from "../../ed/panels.ts";
import { createCompletion } from "./completion.ts";
import { nearest } from "../../ed/search.ts";
import { strokeOf } from "../../keymap.ts";
import { CANVAS_COMMANDS, extendingMotion } from "./editing-keys.ts";
import { replaceAllEdit, searchMarks, type SearchMarks } from "./search.ts";
import { resolve } from "../../path.ts";
import type { Doc } from "../../store.ts";
import { canVertical, PROSE } from "../../toolbar.ts";
import { textMenu } from "../../ui/context-menu.ts";
import { variantsMenuItem } from "../../variants-panel.ts";
import { menu } from "../../ui/dom.ts";
import { withUserSection } from "../../ui/user-menus.ts";
import { checkArrowKeys, checkGutter } from "./interaction-probe.ts";
import { checkTypography } from "./typography-probe.ts";
import { drawDecorations } from "./decorations.ts";
import { attachGutter } from "../canvas-gutter/gutter.ts";
import { changeKey, changeSnapshot, diagnosticKey, readKey } from "./gutter-marks.ts";
import { glyphFont } from "./glyph-font.ts";
import { canvasSaveHandlers } from "./save-handlers.ts";
import { pasteImage } from "../../pasteimagemount.ts";
import { compositionWaits, insertOnce, type PasteTarget } from "./paste-image.ts";
import { canvasEditorMarkup, loadCore, mountCanvasEditor, type ContextSelection, type Typography } from "./view.ts";
const [engineUrl] = Object.values(import.meta.glob<string>("./engine.wasm", { eager: true, query: "?url", import: "default" }));
import "./trial.css";

/** The completion's commands, which the Canvas editor runs itself (docs/adr/0236). */
const COMPLETION_COMMANDS = ["editor.complete", "editor.dismissCompletion"];

const probeTrial = import.meta.env.DEV && import.meta.env.VITE_ALEPH_CANVAS_TRIAL === "1";
let codeBlockFontLoad: Promise<boolean> | null = null;

export const canvasEngineAvailable = Boolean(engineUrl);

const bytes = () => {
  if (!engineUrl) return Promise.reject(new Error("Run sh scripts/build-canvas.sh to build the Wasm engine"));
  return fetch(engineUrl).then(response => {
    if (!response.ok) throw new Error("Wasm HTTP " + response.status);
    return response.arrayBuffer();
  });
};
let wasmBytes: Promise<ArrayBuffer> | undefined;

const rubyExamples = new Map([
  ["雨", "[ruby あめ: 雨]"],
  ["五月雨", "[ruby さみだれ: 五月雨]"],
]);
function tokenAt(tokens: TokenRange[], offset: number) {
  let lo = 0;
  let hi = tokens.length;
  while (lo < hi) {
    const mid = lo + ((hi - lo) >>> 1);
    if (tokens[mid].from <= offset) lo = mid + 1;
    else hi = mid;
  }
  const token = tokens[lo - 1];
  return token && offset < token.to ? token : undefined;
}

const colorFor: Record<string, string> = Object.fromEntries([
  ...["t-mark", "t-comment", "t-escape", "t-meta", "t-punct"].map(token => [token, "--faint"]),
  ...["t-cmd", "t-keyword", "t-operator", "t-attr", "t-tag"].map(token => [token, "--cmd"]),
  ...["t-expr", "t-string", "t-type", "t-number"].map(token => [token, "--expr"]),
  ["t-quote", "--text-2"], ["t-link", "--text-2"], ["t-wikilink", "--accent"],
]);

/** What a sheet window gives its editors in place of the main window's store and keys (docs/adr/0236 9). */
export type SheetHooks = { onChange(text: string): void; onSave(): void; onFocus(): void; vertical: boolean };

export type CanvasOptions = {
  plugins?: readonly EditorPlugin[];
  /** The frame of a tab of many chapters, which scrolls this editor (docs/adr/0236 8). */
  outer?: HTMLElement;
  /** In a sheet window: no store, no palette, no pasted images, and the plain text menu, as the editor there had. */
  sheet?: SheetHooks;
};

export function createCanvasTrial(parent: HTMLElement, doc: Doc, ctx: Ctx, initialWidth: number, options: CanvasOptions = {}): Editor {
  const { outer, sheet } = options;
  const plugins = options.plugins ?? ctx.editorPlugins.flatMap(make => make(doc, ctx) ?? []);
  const root = document.createElement("div");
  // every kind but the prose ones is set in the code font and size (docs/adr/0236)
  const code = !PROSE.includes(doc.kind);
  root.className = "ed canvas-trial" + (code ? " code" : "") + (doc.kind === "emet" ? " emet" : "");
  root.innerHTML = canvasEditorMarkup;
  parent.append(root);
  const layer = root.querySelector<HTMLElement>(".canvas-decorations")!;
  const canvas = root.querySelector("canvas")!;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const source = createDiffSource(() => sheet ? Promise.resolve(false) : ctx.baseText(doc));
  const highlighter = createHighlighter(languageOf(doc.kind));
  let mounted: ReturnType<typeof mountCanvasEditor> | null = null;
  let codeBlockFontRequested = false;
  let codeBlockFontReady = false;
  const requestCodeBlockFont = () => {
    if (codeBlockFontRequested) return;
    codeBlockFontRequested = true;
    codeBlockFontLoad ??= document.fonts.load('400 16px "Aleph IBM Plex Mono"', "Aa")
      .then(faces => faces.length > 0, () => false);
    void codeBlockFontLoad.then(ready => {
      if (!ready || signal.aborted) return;
      codeBlockFontReady = true;
      mounted?.refreshStyledFont();
    });
  };
  let text = doc.text;
  let documentText = textOf(text);
  let width = initialWidth;
  let vertical = (sheet ? sheet.vertical : ctx.store.get().vertical) && canVertical(doc.kind);
  let deferredFocus = false;
  let invisibles = ctx.config.showInvisibles;
  let pendingCaret: number | undefined;
  let timer = 0;
  // the text's version, one more at each change (docs/adr/0236)
  let revision = 0;
  let semantic: TokenRange[] | undefined;
  const updateSemantic = () => {
    // Keep the carried tokens until the server's tokens for this text arrive (docs/adr/0183).
    semantic = semanticTokensFor(doc.path, text) ?? semantic;
    root.dataset.semanticTokens = String(semantic?.length ?? 0);
    mounted?.repaintText();
  };
  const offSemantic = subscribeSemanticTokens(path => {
    if (path === doc.path) updateSemantic();
  });
  let lint = new Map<number, Diagnostic[]>();
  // the Wiki links' missing targets, dotted (docs/adr/0236)
  let links: readonly { from: number; to: number }[] = [];
  // the sheet checks' diagnostics by source, and every line's diagnostics with lint's (docs/adr/0227)
  const textListeners = new Set<() => void>();
  let lines = new Map<number, LineDiagnostic[]>();
  function remerge() { lines = lineDiagnostics(documentText, lint, checks.all()); }
  const checks = createCheckDiagnostics(() => {
    remerge();
    mounted?.repaint();
    ctx.refresh(["bottomPanel", "status"]);
  });
  let comparison: { base: string | null; text: string; result: ReturnType<typeof compareLines> } | undefined;
  // The gutter marks drawn, shifted along with edits until a new comparison replaces them (docs/adr/0183).
  let marks = new Map<number, LineMark>();

  const typography = (): Typography => {
    const fontSize = code ? ctx.config.codeFontSize : ctx.config.fontSize;
    const family = getComputedStyle(root).getPropertyValue(code ? "--mono" : "--body").trim();
    return { fontSize, lineStep: fontSize * (code ? 1.65 : ctx.config.lineHeight), family, chars: width, halfwidth: code };
  };

  const scroller = root.querySelector<HTMLElement>(".scroller")!;
  const spacer = root.querySelector<HTMLElement>(".spacer")!;
  // The gutter is drawn in the canvas and tells which mark it hit (docs/adr/0195).
  // the 係り受け of panini's P02005 in both hovers, read from the text at the time (docs/adr/0235)
  const depsCall: DepsCall = (text, from, to) => api.paniniDeps(text, doc.kind, from, to);
  const depsText = () => documentText.toString();
  const diagnosticPopup = attachDiagnosticHover(scroller, line => lines.get(line) ?? [],
    line => gutter.find(diagnosticKey(line))?.visual ?? null,
    (x, y) => { const hit = readKey(gutter.keyAt(x, y) ?? ""); return hit?.kind === "diagnostic" ? hit.line : null; },
    () => vertical,
    (el, list, place) => fillHover(el, list, depsCall, depsText, place));
  // The diff hover counts lines from 0 and the gutter from 1.
  const diffPopup = attachGutterDiffHover(line => changeSnapshot(comparison, line), (snapshot: GutterSnapshot) => {
    ctx.store.dispatch({ type: "showDiff", snapshot: { ...snapshot, path: doc.path, workspace: doc.workspace } });
  }, () => diagnosticPopup.close(), line => {
    const found = gutter.find(changeKey(line + 1));
    return found ? { anchor: found.hit, mark: found.visual } : null;
  });
  const gutter = attachGutter(root, canvas, {
    enter({ key, event }) {
      const hit = readKey(key);
      if (hit?.kind === "change") { canvas.style.cursor = "pointer"; diffPopup.enter(hit.line - 1); }
      if (hit?.kind === "diagnostic") diagnosticPopup.enter(hit.line, event.buttons);
    },
    leave({ key, event }) {
      const hit = readKey(key);
      canvas.style.cursor = "";
      if (hit?.kind === "change") diffPopup.leave(hit.line - 1);
      if (hit?.kind === "diagnostic") diagnosticPopup.leave(hit.line, event);
    },
    press({ key }) {
      const hit = readKey(key);
      if (hit?.kind === "change") diffPopup.press(hit.line - 1);
      if (hit?.kind === "diagnostic") diagnosticPopup.press(hit.line);
    },
    menu({ key, event }) {
      const hit = readKey(key);
      if (hit?.kind === "change") diffPopup.menu(event, canvas, hit.line - 1);
      if (hit?.kind === "diagnostic") diagnosticPopup.menu(event, canvas, hit.line);
    },
  });
  (outer ?? scroller).addEventListener("scroll", diffPopup.close, { signal });
  // The gutter reads its colours from the theme each time it is drawn.
  let dark = document.body.classList.contains("theme-dark");
  const themeWatch = new MutationObserver(() => {
    if (dark === document.body.classList.contains("theme-dark")) return;
    dark = !dark;
    mounted?.repaint();
  });
  themeWatch.observe(document.body, { attributes: true, attributeFilter: ["class"] });
  signal.addEventListener("abort", () => themeWatch.disconnect(), { once: true });

  // ---- pasting an image (docs/adr/0232) ----

  // what waits for the composition to end: a paste the engine refused during it (I3); ended as not inserted in destroy() (docs/adr/0233 I3)
  const afterComposition = compositionWaits();
  const pasteTarget = (view: NonNullable<typeof mounted>): PasteTarget => ({
    text: () => view.text(),
    revision: () => view.revision(),
    composing: () => view.composing(),
    applyEdit: (edit, revision) => view.applyEdit(edit, revision),
    afterComposition: afterComposition.register,
  });
  root.querySelector("textarea")!.addEventListener("paste", event => {
    const view = mounted;
    if (!view || sheet) return;
    pasteImage(ctx, event, doc.path, doc.kind, () => documentText.lineAt(view.selection().head).number,
      placed => mounted === view ? insertOnce(pasteTarget(view), placed) : false);
  }, { signal, capture: true });

  function openLint() { ctx.statusActions["diag-lint"]?.(ctx); }

  function applySymbolChanges(changes: Change[]) {
    if (!mounted || mounted.composing() || !changes.length) return false;
    const from = changes[0].from, to = changes[changes.length - 1].to;
    const insert = applyChanges(mounted.text().slice(from, to), changes.map(edit => ({
      ...edit, from: edit.from - from, to: edit.to - from,
    })));
    mounted.applyEdit({ from, to, insert }, mounted.revision());
    return true;
  }

  function showMenu(snapshot: ContextSelection) {
    const from = Math.min(snapshot.selection.anchor, snapshot.selection.head);
    const to = Math.max(snapshot.selection.anchor, snapshot.selection.head);
    const picked = snapshot.text.slice(from, to);
    const current = () => {
      const selection = mounted?.selection();
      return root.isConnected && !root.closest("[hidden]") && mounted?.revision() === snapshot.revision
        && selection?.anchor === snapshot.selection.anchor && selection.head === snapshot.selection.head;
    };
    const items = textMenu({
      selected: picked, current,
      replace: (insert) => {
        mounted?.focus();
        mounted?.applyEdit({ from, to, insert: insert.replace(/\r\n?/g, "\n") }, snapshot.revision, true);
      },
      selectAll: () => { mounted?.focus(); mounted?.select(0, snapshot.text.length); },
    });
    // a sheet window has the plain text menu only, as its editor had (docs/adr/0236 9)
    if (sheet) return void menu(canvas, items, { x: snapshot.x, y: snapshot.y });
    items.push("-", variantsMenuItem(ctx));
    const ruby = doc.kind === "gm" ? rubyExamples.get(picked) : undefined;
    if (ruby) items.push({ label: picked === "五月雨" ? "グループルビを適用（試験用）" : "ルビ記法を適用（試験用）", run: () => {
      if (current()) mounted?.applyEdit({ from, to, insert: ruby }, snapshot.revision);
    } });
    if (doc.project) {
      const project = doc.project;
      items.push({ label: "lint を実行", run: () => { openLint(); void runDiag(ctx, project, "lint"); } });
    }
    // the writer's section before the LSP's items that come later (docs/adr/0199)
    const append = menu(canvas, withUserSection(ctx, "editor", items), { x: snapshot.x, y: snapshot.y });
    void contextSymbolsAt(ctx, doc.path, snapshot.text, snapshot.at, current).then(items => {
      if (items.length && current()) append(["-", ...items]);
    });
    void contextActionsAt(ctx, doc.path, snapshot.text, from, to).then(results => {
      if (!current() || !results.length) return;
      append(["-", ...results.map(({ label, changes }) => ({
        label, run: () => {
          if (!current()) return;
          mounted?.focus();
          applySymbolChanges(changes);
        },
      }))]);
    });
  }

  /** Whether the saved text is the text shown: only then are the diagnostics the text's (docs/adr/0197). */
  function savedIsShown() {
    const latest = ctx.store.get().panes.flatMap(pane => pane.tabs)
      .flatMap(tab => tab.open).find(sheet => sheet.path === doc.path);
    return (latest?.saved ?? doc.saved) === text;
  }

  function updateLint() {
    const found = doc.project && savedIsShown()
      ? golemResults(doc.project).find(result => result.kind === "lint")?.items ?? [] : [];
    lint = new Map();
    const documentPath = resolve("/", doc.path);
    for (const diag of found) {
      if (!diag.span || !doc.project || resolve(doc.project, diag.span.file) !== documentPath) continue;
      const group = lint.get(diag.span.line) ?? [];
      group.push(diag);
      lint.set(diag.span.line, group);
    }
    remerge();
    mounted?.repaint();
  }

  const offLint = subscribeGolemResults((project, kind) => {
    if (project === doc.project && kind === "lint") updateLint();
  });

  // ---- the gutter's marks and the hovers from the keyboard (docs/adr/0197) ----

  /** The lint results on the text's lines, only while the diagnostics are shown, then the sheet checks' (docs/adr/0227). */
  function problems(): Problem[] {
    return [...lintProblems(), ...checkProblems(documentText, checks.all())];
  }

  function lintProblems(): Problem[] {
    if (!doc.project || !savedIsShown()) return [];
    return [...lint].flatMap(([line, list]) => {
      if (line < 1 || line > documentText.lines) return [];
      const row = documentText.line(line);
      return list.map(diag => {
        const column = Math.min(row.to - row.from, Math.max(0, (diag.span?.column ?? 1) - 1));
        return { from: row.from + column, line, column: column + 1, severity: diag.severity, message: diag.message, rank: CANVAS_ORDER[diag.severity] ?? 9 };
      });
    });
  }

  /** The description of a line's marks for the textarea (docs/adr/0197 I8). */
  function lineMarks(offset: number) {
    const line = documentText.lineAt(offset).number;
    const here = problems().filter(problem => problem.line === line);
    return { line, text: describeLine(marks.get(line - 1), deletedAtEnd(comparison?.result, line - 1), here) };
  }

  // where a hover opened from the keyboard gives the focus back, with the caret it had
  const textFocus = {
    focus: () => mounted?.focus(),
    selection: () => mounted?.selection() ?? { anchor: 0, head: 0 },
    select: (selection: { anchor: number; head: number }) => mounted?.select(selection.anchor, selection.head),
  };

  let keyHover: HTMLElement | null = null;
  const closeKeyHover = () => {
    keyHover?.remove();
    keyHover = null;
  };
  document.addEventListener("mousedown", event => {
    if (keyHover && !(event.target instanceof Node && keyHover.contains(event.target))) closeKeyHover();
  }, { signal, capture: true });
  (outer ?? scroller).addEventListener("scroll", closeKeyHover, { signal });

  /** The LSP hover at the caret and the problems of its line in one hover, focused (docs/adr/0197). */
  async function showHoverAtCaret() {
    const view = mounted;
    if (!view) return;
    const at = view.selection().head;
    const revision = view.revision();
    const line = documentText.lineAt(at);
    // heaviest first, lint's before the checks' among equals (docs/adr/0227)
    const here = problems().filter(problem => problem.line === line.number).sort((a, b) => a.rank - b.rank);
    // the plugins' hovers, the LSP's among them (docs/adr/0236)
    const description = root.closest("[hidden]") ? null : await joinHovers(plugins, at);
    if (mounted !== view || view.revision() !== revision || view.selection().head !== at || view.composing()) return;
    if (!description && !here.length) return announce(NO_HOVER_HERE);
    const rect = view.caretRect();
    if (!rect) return;
    closeKeyHover();
    diagnosticPopup.close();
    diffPopup.close();
    const html = withDeps(here, problem => `<div class="hover-diag sev-${esc(problem.severity)}">${esc(problem.message)}</div>`)
      + (description ? `<div class="hover">${esc(description)}</div>` : "");
    const shownVertical = vertical;
    const el = popup("ed-hover", rect, shownVertical, html);
    fillHover(el, here, depsCall, depsText, () => placePopup(el, rect, shownVertical));
    keyHover = el;
    keyboardHover(el, combinedHoverLabel(here.length > 0), { close: closeKeyHover, back: textFocus });
  }

  const a11y: A11yEnv = {
    caret: () => mounted?.selection().head ?? 0,
    lineOf: (offset) => documentText.lineAt(offset).number - 1,
    lineStart: (line) => documentText.line(Math.max(1, Math.min(documentText.lines, line + 1))).from,
    problems,
    marks: () => marks,
    deletedAtEnd: (line) => deletedAtEnd(comparison?.result, line),
    goTo: (offset) => mounted?.goTo(offset),
    announce,
    showHover: () => void showHoverAtCaret(),
    showChange: (line) => !!mounted && diffPopup.showFocused(line, returnTo(textFocus)),
    openChange: (line) => diffPopup.openAt(line),
  };

  // ---- the search and replace panel (docs/adr/0182) ----

  let search: { ui: SearchUi; marks: SearchMarks } | null = null;

  function findMatches(move: boolean) {
    if (!search || !mounted) return;
    search.marks = searchMarks(mounted.text(), search.ui.query(), mounted.selection());
    const { matches, current } = search.marks;
    search.ui.setCount(current + 1, matches.length);
    if (move && current < 0) gotoMatch(1, Math.min(mounted.selection().anchor, mounted.selection().head));
    else mounted.repaint();
  }

  function gotoMatch(dir: 1 | -1, from?: number) {
    if (!search || !mounted) return;
    const { anchor, head } = mounted.selection();
    const match = nearest(search.marks.matches, from ?? (dir > 0 ? Math.max(anchor, head) : Math.min(anchor, head)), dir);
    if (match) mounted.reveal(match.from, match.to);
    findMatches(false);
  }

  function openSearch() {
    if (!mounted) return;
    const { anchor, head } = mounted.selection();
    const selected = mounted.text().slice(Math.min(anchor, head), Math.max(anchor, head));
    if (!search) {
      const ui = createSearchPanel(panelHost(root), {
        change: () => findMatches(true),
        next: (dir) => gotoMatch(dir),
        replace: () => {
          if (!search || !mounted) return;
          const { matches, current } = search.marks;
          const match = matches[current];
          if (match) {
            const query = search.ui.query();
            const edit = replaceAllEdit(mounted.text(), [match], query);
            if (edit) mounted.applyEdit(edit, mounted.revision());
          }
          findMatches(false);
          gotoMatch(1);
        },
        replaceAll: () => {
          if (!search || !mounted) return;
          const edit = replaceAllEdit(mounted.text(), search.marks.matches, search.ui.query());
          if (edit) mounted.applyEdit(edit, mounted.revision());
          findMatches(false);
        },
        close: closeSearch,
      });
      search = { ui, marks: { matches: [], current: -1 } };
    }
    search.ui.focus(selected && !selected.includes("\n") ? selected : undefined);
    findMatches(false);
  }

  function closeSearch() {
    search?.ui.close();
    search = null;
    mounted?.repaint();
    mounted?.focus();
  }

  /** A sheet window's keys: the editor commands' default keys, and ⌘S (docs/adr/0236 9). */
  function sheetKey(event: KeyboardEvent) {
    if (event.isComposing || event.keyCode === 229) return false;
    if (matchKey("Mod-s", event)) return sheet!.onSave(), true;
    if (completion.visible() && (matchKey("Escape", event) || matchKey("Ctrl-e", event))) return editor.commands.command("editor.dismissCompletion");
    const found = EDITOR_COMMANDS.find(([, , , keys]) => keys?.some(key => matchKey(key, event)));
    return !!found && editor.commands.command(found[0]);
  }

  /** ⇧ with a move's key extends the selection (docs/adr/0182). */
  function extendMove(event: KeyboardEvent) {
    if (!mounted || sheet || event.isComposing || event.keyCode === 229 || ctx.store.get().modal) return false;
    const id = extendingMotion(strokeOf(event, isMac()), (id) => {
      const command = ctx.commands.find((c) => c.id === id);
      return command ? bindingsOf(ctx, command) : [];
    }, ctx.config.leaderKey);
    return !!id && mounted.command(id, true);
  }

  // ---- the completion of the plugins (docs/adr/0236) ----

  const completing = plugins.find(plugin => plugin.complete);
  const completion = createCompletion({
    text: () => mounted?.text() ?? text,
    selection: () => mounted?.selection() ?? { anchor: 0, head: 0 },
    revision: () => revision,
    composing: () => mounted?.composing() ?? false,
    complete: completing?.complete ? (pos, explicit) => completing.complete!(pos, explicit) : null,
    wait: (ms, run) => {
      const id = window.setTimeout(run, ms);
      return () => clearTimeout(id);
    },
    show: (_at, items, pick) => {
      const rect = mounted?.caretRect() ?? canvas.getBoundingClientRect();
      return createCompletionList(rect, vertical, items, pick);
    },
    replace: (from, to, insert) => {
      if (!mounted || mounted.composing()) return;
      mounted.focus();
      mounted.applyEdit({ from, to, insert }, mounted.revision(), true);
    },
    visibilityChanged: () => { if (!sheet) keyContextChanged(ctx); },
  });

  function changed(next: string) {
    if (next === text) return;
    revision++;
    diagnosticPopup.close();
    diffPopup.close();
    closeKeyHover();
    const previous = text;
    text = next;
    documentText = textOf(next);
    highlighter.reset();
    semantic = semantic && carryRanges(semantic, previous, next);
    comparison = undefined;
    if (search && mounted) search.marks = searchMarks(next, search.ui.query(), mounted.selection());
    marks = carryLineKeys(marks, previous, next);
    lint = carryLineKeys(lint, previous, next, 1);
    // the checks' diagnostics were of the old text; the checks run again (docs/adr/0227 I3)
    checks.textChanged();
    remerge();
    textListeners.forEach(f => f());
    clearTimeout(timer);
    timer = window.setTimeout(() => { void editor.refreshMarks(); updateLint(); }, 400);
  }

  /** The changes as one edit of the engine, so that one undo takes back all of them (docs/adr/0236 I2). */
  // a change from the main window, put in a sheet window's editor: no input of the writer's (docs/adr/0196)
  let external = false;
  function applyChangesOnce(changes: TextChange[], kind?: string) {
    external = kind === "external";
    try {
      if (mounted) return applyOnce(mounted, changes);
      // before the engine is loaded: the text it will open with
      const edit = oneEdit(text, changes);
      if (edit) handlers.onChange(text.slice(0, edit.from) + edit.insert + text.slice(edit.to));
    } finally {
      external = false;
    }
  }

  const handlers = sheet
    ? { onChange: (next: string) => { changed(next); if (!external) sheet.onChange(next); }, onSave: sheet.onSave }
    : canvasSaveHandlers(ctx, doc.path, changed);
  const editor: Editor = {
    range: () => {
      const selection = mounted?.selection() ?? { anchor: pendingCaret ?? 0, head: pendingCaret ?? 0 };
      return { from: Math.min(selection.anchor, selection.head), to: Math.max(selection.anchor, selection.head) };
    },
    apply: (changes, kind) => applyChangesOnce(changes, kind),
    completionVisible: () => completion.visible(),
    contains: (node) => !!node && (root === node || root.contains(node)),
    setLayer: (name, ranges) => {
      if (name !== "link") return;
      links = ranges;
      mounted?.repaint();
    },
    setDiagnostics: (list, source = "default") => { if (!signal.aborted) checks.set(list, source); },
    at(x, y) {
      if (!mounted) return null;
      const bounds = canvas.getBoundingClientRect();
      if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null;
      // the text's origin is the spacer's corner, whether the editor or the tab's frame scrolls it
      const origin = spacer.getBoundingClientRect();
      return mounted.hitTest(x - origin.left, y - origin.top).offset;
    },
    lineEndBar(line) {
      if (!mounted) return null;
      const row = documentText.line(Math.max(1, Math.min(line, documentText.lines)));
      const point = mounted.pointAt(row.to);
      if (!point) return null;
      const bounds = canvas.getBoundingClientRect();
      const step = typography().lineStep;
      const origin = spacer.getBoundingClientRect();
      const x = origin.left + point.x;
      const y = origin.top + point.y;
      return vertical ? { left: x - step / 2 - 1, top: bounds.top, width: 2, height: bounds.height }
        : { left: bounds.left, top: y + step / 2, width: bounds.width, height: 2 };
    },
    // the plugins' commands first (the LSP's ⌘S formats before saving), then the editor's own (docs/adr/0236)
    commands: canvasCommands(plugins, {
      has: (id) => (CANVAS_COMMANDS as readonly string[]).includes(id) || isA11yCommand(id) || COMPLETION_COMMANDS.includes(id),
      run: (id) => {
        if (id === "editor.complete") return !!mounted && !mounted.composing() && (completion.request(true), true);
        if (id === "editor.dismissCompletion") return completion.visible() && !mounted?.composing() && (completion.close(), true);
        return isA11yCommand(id) ? !!mounted && runA11yCommand(id, a11y) : !!mounted?.command(id);
      },
    }),
    text: () => mounted?.text() ?? text,
    setText(next) { changed(next); mounted?.setText(next); },
    applySymbolChanges,
    // the formatting toolbar's edits (docs/adr/0191): one external edit, one step of the engine's undo
    format: {
      text: () => mounted?.text() ?? text,
      selection: () => {
        const s = mounted?.selection() ?? { anchor: 0, head: 0 };
        return { from: Math.min(s.anchor, s.head), to: Math.max(s.anchor, s.head) };
      },
      replace(edit, select) {
        if (!mounted || mounted.composing()) return false;
        mounted.applyEdit(edit, mounted.revision());
        mounted.select(select.anchor, select.head);
        return true;
      },
      undo: () => void mounted?.undo(),
      focus: () => editor.focus(),
    },
    revision: () => revision,
    diagnostics: () => editorDiagnostics(documentText, checks.all()),
    selection() {
      if (!mounted) return null;
      const { anchor, head } = mounted.selection();
      const from = Math.min(anchor, head), to = Math.max(anchor, head);
      const revision = mounted.revision();
      return {
        from, to, text: mounted.text().slice(from, to),
        replace: (insert) => {
          if (!mounted || mounted.composing() || mounted.revision() !== revision) return false;
          const now = mounted.selection();
          if (now.anchor !== anchor || now.head !== head) return false;
          mounted.focus();
          mounted.applyEdit({ from, to, insert }, revision);
          return true;
        },
      };
    },
    fromOutside(next) {
      if (!mounted || mounted.composing() || next === mounted.text()) return;
      mounted.applyEdit({ from: 0, to: mounted.text().length, insert: next }, mounted.revision());
    },
    composing: () => mounted?.composing() ?? false,
    caret(): At {
      const offset = mounted?.selection().head ?? pendingCaret ?? 0;
      const line = documentText.lineAt(offset);
      return { line: line.number, col: offset - line.from };
    },
    goto(line, col = 0, focus = true) {
      const row = documentText.line(Math.max(1, Math.min(line, documentText.lines)));
      const offset = Math.min(row.to, row.from + Math.max(0, col));
      if (mounted) mounted.goTo(offset);
      else pendingCaret = offset;
      if (focus) editor.focus();
    },
    focus() { deferredFocus = true; mounted?.focus(); },
    setWidth(chars) { width = chars; mounted?.setTypography(typography()); },
    setInvisibles: (on) => { invisibles = on; mounted?.setInvisibles(on); },
    refreshMarks: async (reset = false, forget = false) => {
      if (forget) { comparison = undefined; marks = new Map(); source.invalidate(); diffPopup.close(); }
      const base = await source.get(reset)();
      if (base === undefined || signal.aborted) return;
      comparison = base === false ? undefined : { base, text, result: compareLines(base, text) };
      marks = comparison?.result.marks ?? new Map();
      mounted?.repaint();
    },
    closeDiffHover: diffPopup.close,
    setScreenReader: () => void mounted?.refreshScreenReader(),
    setVertical(on) { diagnosticPopup.close(); diffPopup.close(); closeKeyHover(); vertical = on && canVertical(doc.kind); root.classList.toggle("vertical", vertical); mounted?.setVertical(vertical); },
    destroy() {
      completion.close();
      detachPlugins.forEach(detach => detach());
      stopChecks();
      stopLspDiagnostics();
      stopComposition();
      afterComposition.destroy();
      lifetime.abort();
      closeKeyHover();
      search?.ui.close();
      search = null;
      offLint();
      offSemantic();
      diagnosticPopup.destroy();
      diffPopup.destroy();
      gutter.destroy();
      source.invalidate();
      clearTimeout(timer);
      mounted?.destroy();
      mounted = null;
      root.remove();
    },
  };

  // the plugins get the editor once it is made (docs/adr/0236)
  const detachPlugins = plugins.flatMap(plugin => {
    const detach = plugin.attach?.(editor);
    return detach ? [detach] : [];
  });

  // the sheet checks (docs/adr/0227 I1): started once now, stopped once in destroy()
  const stopChecks = startSheetChecks(ctx.sheetChecks, doc, {
    path: () => editorPath(ctx.editors, editor, doc.path),
    text: () => editor.text(),
    listen: f => {
      textListeners.add(f);
      return () => void textListeners.delete(f);
    },
    setDiagnostics: (list, source) => {
      if (!signal.aborted) checks.set(list, source);
    },
  });
  // the LSP's diagnostics through a port like the checks', in the Canvas editor only (docs/adr/0230 I1)
  const stopLspDiagnostics = attachCanvasLspDiagnostics({
    path: () => editorPath(ctx.editors, editor, doc.path),
    text: () => editor.text(),
    setDiagnostics: (list, source) => {
      if (!signal.aborted) checks.set(list, source);
    },
  });

  // the sheet's kinsoku and hanging (docs/adr/0229): the values received before the engine exists are used to create it
  let composition: Composition | undefined;
  const stopComposition = sheet ? () => {} : watchComposition(ctx, doc, c => {
    composition = c;
    mounted?.setComposition(c);
  });

  function styleGlyph(offset: number, theme: CSSStyleDeclaration) {
    const line = documentText.lineAt(offset);
    const lexical = highlighter.tokens(documentText, line.number)
      .find(token => token.from <= offset - line.from && offset - line.from < token.to)?.cls;
    const semanticClass = semantic && tokenAt(semantic, offset)?.cls;
    const className = lexical ?? "";
    const colorClass = semanticClass ? "t-" + semanticClass : semantic ? "" : className;
    const color = colorFor[colorClass] ? theme.getPropertyValue(colorFor[colorClass]).trim() : undefined;
    if (className === "t-code-block") requestCodeBlockFont();
    const font = glyphFont({
      className,
      semanticClass: semanticClass || undefined,
      code,
      fontSize: ctx.config.fontSize,
      codeFontSize: ctx.config.codeFontSize,
      codeBlockReady: codeBlockFontReady,
    }, name => theme.getPropertyValue(name).trim());
    return { color, font };
  }

  wasmBytes ??= bytes();
  void wasmBytes.then(binary => loadCore(new Uint8Array(binary))).then(core => {
    if (signal.aborted) return;
    root.classList.toggle("vertical", vertical);
    mounted = mountCanvasEditor(root, core, text, typography(), { vertical, composition, invisibles, outer }, {
      onContextMenu: showMenu,
      onHover: (_text, at) => root.closest("[hidden]") ? Promise.resolve(null) : joinHovers(plugins, at),
      ...handlers,
      onFocus() {
        if (sheet) return sheet.onFocus();
        ctx.store.dispatch({ type: "focusDoc", path: doc.path });
        keyContextChanged(ctx, true);
      },
      onEdit: kind => completion.afterEdit(kind),
      onBlur: () => completion.close(),
      onCaret(offset) {
        completion.afterSelection();
        const line = documentText.lineAt(offset);
        root.dataset.caret = `${line.number}:${offset - line.from + 1}`;
      },
      onKey: event => {
        // the completion list takes ↑ ↓ Enter Tab first (docs/adr/0236)
        if (completion.key(event)) return true;
        if (sheet ? sheetKey(event) : dispatchKey(ctx, event, true)) return true;
        // a plugin's key without a command id, before the editor's own (docs/adr/0236)
        if (plugins.some(plugin => plugin.keys?.some(key => !key.id && matchKey(key.key, event) && key.run()))) return true;
        if (extendMove(event)) return true;
        if (event.key === "Escape" && search) return closeSearch(), true;
        return false;
      },
      onFind: openSearch,
      // ⌘-press before the selection (docs/adr/0231): the first hook that takes it
      onMetaPointerDown: pos => ctx.canvasMetaPointer.some(take =>
        take({ path: editorPath(ctx.editors, editor, doc.path), kind: doc.kind, text: editor.text(), pos })),
      searchMarks: () => search?.marks ?? null,
      screenReader: () => ctx.config.screenReader,
      describeLine: lineMarks,
      onCompositionEnd: afterComposition.compositionEnd,
      glyphStyle: styleGlyph,
      paintDecorations(frame, port) {
        drawDecorations(layer, canvas, frame, port, documentText, typography(),
          marks, lines, gutter, links);
      },
    });
    if (pendingCaret !== undefined) mounted.goTo(pendingCaret);
    pendingCaret = undefined;
    if (deferredFocus) mounted.focus();
    root.dataset.canvasReady = "true";
    root.dataset.kind = doc.kind;
    root.dataset.fontSize = String(typography().fontSize);
    void editor.refreshMarks();
    updateLint();
    updateSemantic();
    if (probeTrial) void verifyFixture(mounted);
  }).catch(error => {
    if (!signal.aborted) root.textContent = "Canvas エディタの起動に失敗しました。 " + String(error);
    if (probeTrial) void fetch("/__canvas_trial_error?" + new URLSearchParams({ error: String(error) }), { method: "POST" });
  });

  async function verifyFixture(view: ReturnType<typeof mountCanvasEditor>) {
    if (!doc.path.includes("/canvas-fixture/")) return;
    const stop = performance.now() + 5000;
    while (!signal.aborted && performance.now() < stop) {
      const drawn = gutter.layout();
      const marks = drawn.marks.filter(({ mark }) => mark.key.startsWith("change:"));
      const diagnostics = drawn.marks.filter(({ mark }) => mark.key.startsWith("diagnostic:"));
      if (marks.length && (code || diagnostics.length) && canvas.clientWidth && semantic?.length) {
        const priorFocus = document.activeElement;
        const bounds = canvas.getBoundingClientRect();
        const frame = view.ready();
        const first = frame.lines[0]?.stops[0];
        if (!first) return;
        canvas.dispatchEvent(new MouseEvent("contextmenu", { button: 2, bubbles: true,
          clientX: bounds.left + first.x, clientY: bounds.top + first.y }));
        const generic = document.querySelector('[role="menu"]')?.textContent?.includes("すべて選択") ?? false;
        document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        if (priorFocus instanceof HTMLElement) priorFocus.focus({ preventScroll: true });
        try {
          const proof = checkTypography(root, view, styleGlyph, code ? "count" : "import");
          void fetch("/__canvas_trial_typography?" + new URLSearchParams({
            ...proof, kind: doc.kind, vertical: String(frame.vertical), doubleClick: "ok", tripleClick: "ok",
          }), { method: "POST" });
        } catch (error) {
          void fetch("/__canvas_trial_typography_error?" + new URLSearchParams({
            kind: doc.kind, error: String(error),
          }), { method: "POST" });
        }
        if (!code) {
          try {
            checkArrowKeys(root, view);
            const savedOrientation = vertical;
            try {
              for (const direction of [false, true]) {
                editor.setVertical(direction);
                const result = await checkGutter(ctx, root, view, doc.path, gutter);
                void fetch("/__canvas_trial_interaction?" + new URLSearchParams({
                  arrowsHorizontal: "ok", arrowsVertical: "ok", shift: "ok", gutterVertical: String(direction),
                  diagnosticHover: String(result.diagnosticHover), diagnosticClick: String(result.diagnosticClick),
                  gitHover: String(result.gitHover), gitClick: String(result.gitClick),
                }), { method: "POST" });
              }
            } finally {
              editor.setVertical(savedOrientation);
            }
          } catch (error) {
            void fetch("/__canvas_trial_interaction_error?" + new URLSearchParams({ error: String(error) }), { method: "POST" });
          }
        }
        const lineNumbers = drawn.rows.length;
        const color = getComputedStyle(root).getPropertyValue("--cmd").trim();
        const ink = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
        const colors = new Set<number>();
        for (let i = 0; i < ink.length; i += 4) {
          if (ink[i + 3] === 255) colors.add((ink[i] << 16) | (ink[i + 1] << 8) | ink[i + 2]);
        }
        void fetch("/__canvas_trial_visual?" + new URLSearchParams({
          kind: doc.kind, font: String(typography().fontSize), lines: String(lineNumbers),
          git: String(marks.length), lint: String(diagnostics.length),
          genericMenu: String(generic), semantic: String(semantic.length),
          commandThemeColor: color, pixelColors: String(colors.size),
        }), { method: "POST" });
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 75));
    }
  }
  return editor;
}
