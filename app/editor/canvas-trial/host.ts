import type { At, Ctx } from "../../ctx.ts";
import { golemResults, runDiag, subscribeGolemResults } from "../../diag/mount.ts";
import type { Diagnostic } from "../../diag/parse.ts";
import { carryLineKeys, carryRanges } from "../../carry.ts";
import { compareLines, markAtLine, type LineMark } from "../../diff.ts";
import { attachDiffHover } from "../../ed/diff-hover.ts";
import type { GutterSnapshot } from "../../difftab/snapshot.ts";
import { attachDiagnosticHover } from "./diagnostic-hover.ts";
import { createDiffSource } from "../../ed/diff-source.ts";
import type { Editor } from "../../ed/editor.ts";
import { createHighlighter, languageOf } from "../../ed/lang.ts";
import { textOf } from "../../ed/text.ts";
import { contextActionsAt, contextSymbolsAt, semanticTokensFor, subscribeSemanticTokens, symbolHoverAt } from "../../lsp/mount.ts";
import { applyChanges, type Change, type TokenRange } from "../../lsp/protocol.ts";
import { bindingsOf, dispatchKey, keyContextChanged } from "../../keybind.ts";
import { isMac } from "../../ed/keys.ts";
import { createSearchPanel, panelHost, type SearchUi } from "../../ed/panels.ts";
import { nearest } from "../../ed/search.ts";
import { strokeOf } from "../../keymap.ts";
import { CANVAS_COMMANDS, extendingMotion } from "./editing-keys.ts";
import { replaceAllEdit, searchMarks, type SearchMarks } from "./search.ts";
import { resolve } from "../../path.ts";
import type { Doc } from "../../store.ts";
import { canVertical } from "../../toolbar.ts";
import { textMenu } from "../../ui/context-menu.ts";
import { menu } from "../../ui/dom.ts";
import { checkArrowKeys, checkGutter } from "./interaction-probe.ts";
import { checkTypography } from "./typography-probe.ts";
import { drawDecorations } from "./decorations.ts";
import { canvasEditorMarkup, loadCore, mountCanvasEditor, type ContextSelection, type Typography } from "./view.ts";
const [engineUrl] = Object.values(import.meta.glob<string>("./engine.wasm", { eager: true, query: "?url", import: "default" }));
import "./trial.css";

const probeTrial = import.meta.env.DEV && import.meta.env.VITE_ALEPH_CANVAS_TRIAL === "1";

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

export function createCanvasTrial(parent: HTMLElement, doc: Doc, ctx: Ctx, initialWidth: number): Editor {
  const root = document.createElement("div");
  const code = doc.kind === "emet";
  root.className = "ed canvas-trial" + (code ? " code emet" : "");
  root.innerHTML = canvasEditorMarkup;
  parent.append(root);
  const layer = root.querySelector<HTMLElement>(".canvas-decorations")!;
  const canvas = root.querySelector("canvas")!;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const source = createDiffSource(() => ctx.baseText(doc));
  const highlighter = createHighlighter(languageOf(doc.kind));
  let mounted: ReturnType<typeof mountCanvasEditor> | null = null;
  let text = doc.text;
  let documentText = textOf(text);
  let width = initialWidth;
  let vertical = ctx.store.get().vertical && canVertical(doc.kind);
  let deferredFocus = false;
  let pendingCaret: number | undefined;
  let timer = 0;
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
  let comparison: { base: string | null; text: string; result: ReturnType<typeof compareLines> } | undefined;
  // The gutter marks drawn, shifted along with edits until a new comparison replaces them (docs/adr/0183).
  let marks = new Map<number, LineMark>();

  const typography = (): Typography => {
    const fontSize = code ? ctx.config.codeFontSize : ctx.config.fontSize;
    const family = getComputedStyle(root).getPropertyValue(code ? "--mono" : "--body").trim();
    return { fontSize, lineStep: fontSize * (code ? 1.65 : ctx.config.lineHeight), family, chars: width, halfwidth: code };
  };

  const scroller = root.querySelector<HTMLElement>(".scroller")!;
  const diagnosticPopup = attachDiagnosticHover(layer, scroller, line => lint.get(line) ?? []);
  const diffPopup = attachDiffHover(layer, line => {
    if (!comparison) return null;
    const { base, text, result } = comparison;
    const selected = markAtLine(result, line);
    return selected.length ? { base, text, runs: result.runs, selected, line } : null;
  }, (snapshot: GutterSnapshot) => {
    ctx.store.dispatch({ type: "showDiff", snapshot: { ...snapshot, path: doc.path, workspace: doc.workspace } });
  }, diagnosticPopup.close, { lineSelector: ".canvas-gutter-row" });
  scroller.addEventListener("scroll", diffPopup.close, { signal });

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
    const ruby = doc.kind === "gm" ? rubyExamples.get(picked) : undefined;
    if (ruby) items.push({ label: picked === "五月雨" ? "グループルビを適用（試験用）" : "ルビ記法を適用（試験用）", run: () => {
      if (current()) mounted?.applyEdit({ from, to, insert: ruby }, snapshot.revision);
    } });
    if (doc.project) {
      const project = doc.project;
      items.push({ label: "lint を実行", run: () => { openLint(); void runDiag(ctx, project, "lint"); } });
    }
    const append = menu(canvas, items, { x: snapshot.x, y: snapshot.y });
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

  function updateLint() {
    const latest = ctx.store.get().panes.flatMap(pane => pane.tabs)
      .flatMap(tab => tab.open).find(sheet => sheet.path === doc.path);
    const found = doc.project && (latest?.saved ?? doc.saved) === text
      ? golemResults(doc.project).find(result => result.kind === "lint")?.items ?? [] : [];
    lint = new Map();
    const documentPath = resolve("/", doc.path);
    for (const diag of found) {
      if (!diag.span || !doc.project || resolve(doc.project, diag.span.file) !== documentPath) continue;
      const group = lint.get(diag.span.line) ?? [];
      group.push(diag);
      lint.set(diag.span.line, group);
    }
    mounted?.repaint();
  }

  const offLint = subscribeGolemResults((project, kind) => {
    if (project === doc.project && kind === "lint") updateLint();
  });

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

  /** ⇧ with a move's key extends the selection (docs/adr/0182). */
  function extendMove(event: KeyboardEvent) {
    if (!mounted || event.isComposing || event.keyCode === 229 || ctx.store.get().modal) return false;
    const id = extendingMotion(strokeOf(event, isMac()), (id) => {
      const command = ctx.commands.find((c) => c.id === id);
      return command ? bindingsOf(ctx, command) : [];
    }, ctx.config.leaderKey);
    return !!id && mounted.command(id, true);
  }

  function changed(next: string) {
    if (next === text) return;
    diagnosticPopup.close();
    diffPopup.close();
    const previous = text;
    text = next;
    documentText = textOf(next);
    highlighter.reset();
    semantic = semantic && carryRanges(semantic, previous, next);
    comparison = undefined;
    if (search && mounted) search.marks = searchMarks(next, search.ui.query(), mounted.selection());
    marks = carryLineKeys(marks, previous, next);
    lint = carryLineKeys(lint, previous, next, 1);
    clearTimeout(timer);
    timer = window.setTimeout(() => { void editor.refreshMarks(); updateLint(); }, 400);
  }

  const editor: Editor = {
    edit: null,
    commands: {
      hasCommand: (id) => (CANVAS_COMMANDS as readonly string[]).includes(id),
      command: (id) => !!mounted?.command(id),
    },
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
    revision: () => mounted?.revision(),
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
    setInvisibles: () => {},
    refreshMarks: async (reset = false, forget = false) => {
      if (forget) { comparison = undefined; marks = new Map(); source.invalidate(); diffPopup.close(); }
      const base = await source.get(reset)();
      if (base === undefined || signal.aborted) return;
      comparison = base === false ? undefined : { base, text, result: compareLines(base, text) };
      marks = comparison?.result.marks ?? new Map();
      mounted?.repaint();
    },
    closeDiffHover: diffPopup.close,
    setVertical(on) { diagnosticPopup.close(); diffPopup.close(); vertical = on && canVertical(doc.kind); root.classList.toggle("vertical", vertical); mounted?.setVertical(vertical); },
    destroy() {
      lifetime.abort();
      search?.ui.close();
      search = null;
      offLint();
      offSemantic();
      diagnosticPopup.destroy();
      diffPopup.destroy();
      source.invalidate();
      clearTimeout(timer);
      mounted?.destroy();
      mounted = null;
      root.remove();
    },
  };

  function styleGlyph(offset: number, theme: CSSStyleDeclaration) {
    const line = documentText.lineAt(offset);
    const lexical = highlighter.tokens(documentText, line.number)
      .find(token => token.from <= offset - line.from && offset - line.from < token.to)?.cls;
    const semanticClass = semantic && tokenAt(semantic, offset)?.cls;
    const className = lexical ?? "";
    const colorClass = semanticClass ? "t-" + semanticClass : semantic ? "" : className;
    const color = colorFor[colorClass] ? theme.getPropertyValue(colorFor[colorClass]).trim() : undefined;
    const monospace = ["t-cmd", "t-expr", "t-keyword", "t-string", "t-code"].includes(className)
      || semanticClass === "cmd" || semanticClass === "expr";
    const size = code ? ctx.config.codeFontSize : ctx.config.fontSize;
    const family = theme.getPropertyValue(monospace || code ? "--mono" : "--body").trim();
    const font = (semanticClass === "heading" || className === "t-heading" || className === "t-strong"
      ? "600 " : className === "t-em" ? "italic " : "")
      + size * (monospace && !code && className !== "t-code" ? .86 : 1) + "px " + family;
    return { color, font };
  }

  wasmBytes ??= bytes();
  void wasmBytes.then(binary => loadCore(new Uint8Array(binary))).then(core => {
    if (signal.aborted) return;
    root.classList.toggle("vertical", vertical);
    mounted = mountCanvasEditor(root, core, text, typography(), { vertical }, {
      onContextMenu: showMenu,
      onHover: (text, at) => {
        if (root.closest("[hidden]")) return Promise.resolve(null);
        const line = documentText.lineAt(at);
        return symbolHoverAt(ctx, doc.path, text, { line: line.number - 1, character: at - line.from });
      },
      onChange(next) { changed(next); ctx.store.dispatch({ type: "edit", path: doc.path, text: next }); },
      onFocus() { ctx.store.dispatch({ type: "focusDoc", path: doc.path }); keyContextChanged(ctx, true); },
      onCaret(offset) {
        const line = documentText.lineAt(offset);
        root.dataset.caret = `${line.number}:${offset - line.from + 1}`;
      },
      onSave() { void ctx.save([doc.path], { explicit: true }); },
      onKey: event => {
        if (dispatchKey(ctx, event, true) || extendMove(event)) return true;
        if (event.key === "Escape" && search) return closeSearch(), true;
        return false;
      },
      onFind: openSearch,
      searchMarks: () => search?.marks ?? null,
      glyphStyle: styleGlyph,
      paintDecorations(frame, port) {
        drawDecorations(layer, canvas, frame, port, documentText, typography(),
          marks, lint);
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
      const marks = layer.querySelectorAll(".chg");
      const diagnostics = layer.querySelectorAll(".dg");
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
                const gutter = await checkGutter(ctx, root, view, doc.path);
                void fetch("/__canvas_trial_interaction?" + new URLSearchParams({
                  arrowsHorizontal: "ok", arrowsVertical: "ok", shift: "ok", gutterVertical: String(direction),
                  diagnosticHover: String(gutter.diagnosticHover), diagnosticClick: String(gutter.diagnosticClick),
                  gitHover: String(gutter.gitHover), gitClick: String(gutter.gitClick),
                }), { method: "POST" });
              }
            } finally {
              editor.setVertical(savedOrientation);
            }
          } catch (error) {
            void fetch("/__canvas_trial_interaction_error?" + new URLSearchParams({ error: String(error) }), { method: "POST" });
          }
        }
        const lineNumbers = layer.querySelectorAll(".ln").length;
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
