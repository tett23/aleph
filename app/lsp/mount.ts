// golem lsp in the app (docs/adr/0009, docs/adr/0019): one server per project,
// kept in step with the store, and the editor's diagnostics, semantic colours,
// hover, completion and formatting, in horizontal and vertical writing alike.
import { api } from "../api.ts";
import { withBuildDir } from "../buildlock.ts";
import { withPreviewInputFormatting } from "../preview/project-inputs.ts";
import type { Ctx } from "../ctx.ts";
import { textOf, type Text } from "../ed/text.ts";
import type { Diag, EditorPlugin, TextEditor } from "../ed/editor.ts";
import { argPath, basename, dirname, rel } from "../path.ts";
import { editingWorkspaces, allDocs, type Doc, type State, shownDoc } from "../store.ts";
import { golem, TOOL_SETTINGS_LABEL } from "../tools.ts";
import { contextActionParams, contextEdits } from "./context-actions.ts";
import { ask } from "../ui/dom.ts";
import { notifyError } from "../ui/notices.ts";
import { item, toggle } from "../ui/settings.ts";
import { movedPath, withinMove } from "../tree-move.ts";
import { treeEntries, treeReloaded } from "../ui/tree.ts";
import { sheetsOf } from "../quickopen.ts";
import { IMAGE_KINDS, kindOf, projectOf, TEXT_KINDS, workspaceOf } from "../workspace.ts";
import { chooseSymbolLocation } from "./symbol-locations.ts";
import { lspLocations, preparedRenameName, renameEdits, symbolMenuItems, type SymbolLocation } from "./symbol-menu-model.ts";
import { startClient, type Client, type LspDiagnostic } from "./client.ts";
import { passToCanvas, type Exchange } from "./canvas-diagnostics.ts";
import type { CheckPort } from "../sheet-checks.ts";
import { applyFileRenamePlans, openRenameWikiBuffers, pathOfFileUri, planFileRename, validPosition, type Snapshot, type WorkspaceEdit } from "./file-rename.ts";
import { completionStart, decodeSemanticTokens, editsToChanges, offsetOf, tokenRanges, tomlCompletionStart, uriOf, type Position, type TextEdit, type TokenRange } from "./protocol.ts";
import { withCause } from "../messages.ts";

export const LSP_KINDS = ["gm", "emet"];
const CHANGE_DELAY = 250;
const IDLE_STOP = 10 * 60 * 1000;
const RETRY_AFTER = 60 * 1000;

type Synced = { project: string; version: number; text: string; timer: number };

const clients = new Map<string, Client>();
const wikiReady = new Map<string, boolean>();
const wikiSignature = new Map<string, string>();
const failedAt = new Map<string, number>();
const idle = new Map<string, number>();
const synced = new Map<string, Synced>();
const diagnostics = new Map<string, LspDiagnostic[]>();
const tokens = new Map<string, { version: number; ranges: TokenRange[] }>();
const views = new Map<string, TextEditor>();

const canvasTokens = new Set<(path: string) => void>();

// ---- the diagnostics in the Canvas editor (docs/adr/0230) ----

// what was last sent of each sheet and when its diagnostics came back, by one clock
let tick = 0;
const exchanges = new Map<string, Exchange>();
const canvasDiagnostics = new Set<(path: string) => void>();

const sent = (path: string, text: string) => {
  exchanges.set(path, { ...exchanges.get(path), sent: { text, at: ++tick } });
};
const received = (path: string) => {
  exchanges.set(path, { ...exchanges.get(path), receivedAt: ++tick });
  canvasDiagnostics.forEach((listener) => listener(path));
};
const forgotten = (path: string) => {
  exchanges.delete(path);
  canvasDiagnostics.forEach((listener) => listener(path));
};

/**
 * Gives the Canvas editor of the port's sheet the server's diagnostics through its check
 * port, with the source `default` as in the text editor (docs/adr/0230 I1): only those that
 * arrived after the last didOpen or didChange, whose text is the one the editor shows.
 * Returns what stops it.
 */
export const attachCanvasLspDiagnostics = (port: Pick<CheckPort, "path" | "text" | "setDiagnostics">) => {
  const update = (changed: string) => {
    // the sheet's path now, after a rename too (docs/adr/0231)
    const path = port.path();
    if (changed !== path) return;
    const exchange = exchanges.get(path);
    // the sheet left the server: its diagnostics go
    if (!exchange) return port.setDiagnostics([], "default");
    const text = port.text();
    if (passToCanvas(exchange, text)) port.setDiagnostics(toDiagnostics(text, diagnostics.get(path) ?? []), "default");
  };
  canvasDiagnostics.add(update);
  queueMicrotask(() => canvasDiagnostics.has(update) && update(port.path()));
  return () => void canvasDiagnostics.delete(update);
};

export const subscribeSemanticTokens = (listener: (path: string) => void) => {
  canvasTokens.add(listener);
  return () => { canvasTokens.delete(listener); };
};

export const semanticTokensFor = (path: string, text: string) => {
  const tk = tokens.get(path);
  const state = synced.get(path);
  return tk && state && tk.version === state.version && text === state.text ? tk.ranges : undefined;
};

const lspDoc = (d: Doc) => !!d.project && LSP_KINDS.includes(d.kind);
const renameDoc = (d: Doc) => !!d.project && ["toml", "md", "csv"].includes(d.kind);
const settingsFile = (path: string) => ["style.toml", "manifest.toml"].includes(basename(path));
const projectSettings = (path: string, project: string | null) => !!project && dirname(path) === project && settingsFile(path);
const symbolDocument = (path: string, project: string) => LSP_KINDS.includes(kindOf(path)) || projectSettings(path, project);
const languageId = (path: string) => path.endsWith(".emet") ? "emet" : path.endsWith(".toml") ? "toml" : "golem";

// ---- semantic colours and diagnostics in the editor ----

const severity = (n?: number): Diag["severity"] => (n === 1 ? "error" : n === 2 ? "warning" : n === 4 ? "hint" : "info");

const toDiagnostics = (text: string, list: LspDiagnostic[]): Diag[] =>
  list.map((d) => {
    const from = offsetOf(text, d.range.start);
    return { from, to: Math.max(from, offsetOf(text, d.range.end)), severity: severity(d.severity), message: d.message, source: d.source };
  });

/** Draws what the server last sent for a sheet into its editor, if it has one. */
const paint = (path: string) => {
  const v = views.get(path);
  if (!v) return;
  const text = v.core.text();
  const tk = tokens.get(path);
  // tokens of an older text would be misplaced; a newer request follows
  if (tk && tk.version === synced.get(path)?.version && text === synced.get(path)?.text) {
    v.setLayer("st", tk.ranges.filter((r) => r.to <= text.length).map((r) => ({ from: r.from, to: r.to, cls: `st st-${r.cls}` })));
    v.setFallbackColors(false);
  }
  // diagnostics of an older text are moved along with the edits by the editor
  if (text === synced.get(path)?.text) v.setDiagnostics(toDiagnostics(text, diagnostics.get(path) ?? []));
};

// ---- servers ----

const clientFor = (ctx: Ctx, project: string): Client | null => {
  const c = clients.get(project);
  if (c && c.state() !== "failed" && c.state() !== "stopped") return c;
  if (Date.now() - (failedAt.get(project) ?? 0) < RETRY_AFTER) return null;
  const ws = workspaceOf(project, editingWorkspaces(ctx.store.get()));
  const wikiSheets = ws && treeEntries().length
    ? sheetsOf(treeEntries(), ws, ctx.titles)
        .filter((sheet) => TEXT_KINDS.includes(kindOf(sheet.path)) || IMAGE_KINDS.includes(kindOf(sheet.path)))
        .map((sheet) => ({ uri: uriOf(sheet.path), title: sheet.title ?? null }))
    : undefined;
  const n = startClient(project, {
    onDiagnostics: (uri, list) => {
      if (clients.get(project) !== n) return;
      const path = [...synced].find(([p, doc]) => doc.project === project && uriOf(p) === uri)?.[0];
      if (!path) return;
      diagnostics.set(path, list);
      paint(path);
      received(path);
      // a sheet moved to a sheet window gets them there (docs/adr/0196 LSP)
      ctx.view?.diagnosticsChanged?.(path);
      ctx.refresh(["status"]);
    },
    onExit: (dead) => {
      if (clients.get(project) !== dead) return;
      clients.delete(project);
      failedAt.set(project, Date.now());
      ctx.refresh(["status"]);
    },
  }, { plotCsv: uriOf(`${project}/plot.csv`), workspaceUri: ws ? uriOf(ws) : undefined, wikiSheets });
  wikiReady.set(project, wikiSheets !== undefined);
  wikiSignature.set(project, JSON.stringify(wikiSheets));
  clients.set(project, n);
  void n.ready.then((ok) => {
    if (clients.get(project) !== n) return;
    if (!ok) failedAt.set(project, Date.now());
    else for (const [path, s] of synced) if (s.project === project) openOn(n, path, s);
    ctx.refresh(["status"]);
  });
  return n;
};

const openOn = (c: Client, path: string, s: Synced) => {
  c.notify("textDocument/didOpen", { textDocument: { uri: uriOf(path), languageId: languageId(path), version: s.version, text: s.text } });
  sent(path, s.text);
  if (LSP_KINDS.some((kind) => path.endsWith(`.${kind}`))) void requestTokens(c, path);
};

const requestTokens = async (c: Client, path: string) => {
  const legend = c.legend();
  const s = synced.get(path);
  if (!legend || !s) return;
  const version = s.version;
  const r = await c.request<{ data: number[] } | null>("textDocument/semanticTokens/full", { textDocument: { uri: uriOf(path) } }).catch(() => null);
  if (!r || synced.get(path) !== s || s.version !== version || clients.get(s.project) !== c) return;
  tokens.set(path, { version, ranges: tokenRanges(s.text, decodeSemanticTokens(r.data, legend), path.endsWith(".emet") ? "emet" : "gm") });
  paint(path);
  canvasTokens.forEach(listener => listener(path));
};

/** Sends a pending change now (before formatting, completion and hover). */
const flush = (path: string) => {
  const s = synced.get(path);
  const c = s && clients.get(s.project);
  if (!s || !s.timer || !c) return;
  clearTimeout(s.timer);
  s.timer = 0;
  c.notify("textDocument/didChange", { textDocument: { uri: uriOf(path), version: s.version }, contentChanges: [{ text: s.text }] });
  sent(path, s.text);
};

/** Capture the editor's current text even when its store update has not run. */
const flushLatest = (ctx: Ctx, path: string, current = ctx.editors.get(path)?.text()) => {
  const state = synced.get(path);
  if (current !== undefined && state && current !== state.text) {
    clearTimeout(state.timer);
    state.timer = 0;
    state.text = current;
    state.version++;
    const c = clients.get(state.project);
    c?.notify("textDocument/didChange", { textDocument: { uri: uriOf(path), version: state.version }, contentChanges: [{ text: current }] });
    if (c) sent(path, current);
  } else flush(path);
};

/** Keeps the servers in step with the open sheets: open, change, save, close. */
const sync = (ctx: Ctx, s: State, prev: State | null) => {
  const now = new Map(allDocs(s).filter((d) => lspDoc(d) || renameDoc(d)).map((d) => [d.path, d]));
  for (const [path, st] of synced) {
    if (now.get(path)?.project === st.project) continue;
    clearTimeout(st.timer);
    synced.delete(path);
    diagnostics.delete(path);
    forgotten(path);
    tokens.delete(path);
    canvasTokens.forEach(listener => listener(path));
    const view = views.get(path);
    view?.setLayer("st", []);
    view?.setFallbackColors(true);
    view?.setDiagnostics([]);
    clients.get(st.project)?.notify("textDocument/didClose", { textDocument: { uri: uriOf(path) } });
    if (![...synced.values()].some((x) => x.project === st.project))
      idle.set(st.project, window.setTimeout(() => (clients.get(st.project)?.stop(), clients.delete(st.project)), IDLE_STOP));
  }
  for (const [path, d] of now) {
    const project = d.project!;
    clearTimeout(idle.get(project));
    idle.delete(project);
    const st = synced.get(path);
    if (!st) {
      const n: Synced = { project, version: 1, text: d.text, timer: 0 };
      synced.set(path, n);
      const c = clientFor(ctx, project);
      if (c?.state() === "ready") openOn(c, path, n);
      continue;
    }
    if (d.text !== st.text) {
      st.text = d.text;
      st.version++;
      clearTimeout(st.timer);
      st.timer = window.setTimeout(() => {
        st.timer = 0;
        const c = clientFor(ctx, project);
        if (c?.state() !== "ready") return;
        c.notify("textDocument/didChange", { textDocument: { uri: uriOf(path), version: st.version }, contentChanges: [{ text: st.text }] });
        sent(path, st.text);
        if (lspDoc(d)) void requestTokens(c, path);
      }, CHANGE_DELAY);
    }
    const before = prev ? allDocs(prev).find((x) => x.path === path) : undefined;
    if (before && before.saved !== d.saved) {
      flush(path);
      clients.get(project)?.notify("textDocument/didSave", { textDocument: { uri: uriOf(path) }, text: d.saved });
    }
  }
};

const readyClient = (path: string) => {
  const s = synced.get(path);
  const c = s && clients.get(s.project);
  return c?.state() === "ready" ? c : null;
};

// ---- formatting ----

/** Formats a sheet in its editor as one change (undone by one ⌘Z); returns whether anything changed. */
export const format = async (ctx: Ctx, doc: Doc, duringSave = false): Promise<boolean | null | "skipped"> => {
  const editor = ctx.editors.get(doc.path);
  const view = editor?.edit;
  const c = readyClient(doc.path);
  if (editor && c && (view || editor.applySymbolChanges)) {
    if (editor.composing?.()) return false;
    flushLatest(ctx, doc.path);
    const before = editor.text();
    const revision = editor.revision?.();
    const state = synced.get(doc.path);
    const version = state?.version;
    const edits = await c.request<TextEdit[] | null>("textDocument/formatting", { textDocument: { uri: uriOf(doc.path) }, options: { tabSize: 2, insertSpaces: true } }).catch(() => null);
    if (edits === null) return null;
    if (ctx.editors.get(doc.path) !== editor || editor.text() !== before || editor.composing?.()
      || editor.revision?.() !== revision || synced.get(doc.path) !== state || state?.version !== version
      || readyClient(doc.path) !== c) return false;
    const changes = editsToChanges(before, edits);
    if (changes.length && view) view.apply(changes, "format");
    else if (changes.length && !editor.applySymbolChanges?.(changes)) return false;
    return changes.length > 0;
  }
  // without the server: golem fmt on the saved file, read back into the editor
  if (!doc.project) return null;
  const project = doc.project;
  const beforeEditor = ctx.editors.get(doc.path);
  if (beforeEditor?.composing?.()) return false;
  const beforeText = beforeEditor?.text();
  const beforeRevision = beforeEditor?.revision?.();
  const unchanged = () => ctx.editors.get(doc.path) === beforeEditor && !beforeEditor?.composing?.()
    && beforeEditor?.text() === beforeText && beforeEditor?.revision?.() === beforeRevision;
  return withPreviewInputFormatting(doc.path, async () => {
    const written = await ctx.save([doc.path], { explicit: true, pageSave: "intermediate" });
    if (!written.has(doc.path)) return "skipped";
    if (!unchanged()) return false;
    // not while a build reads the project (docs/adr/0062)
    const out = await withBuildDir(project, () => golem(ctx, project, ["fmt", argPath(rel(project, doc.path))])).catch((e) => ({ code: -1, stdout: "", stderr: String(e) }));
    if (out.code !== 0) {
      if (!duringSave) {
        const saved = allDocs(ctx.store.get()).find((d) => d.path === doc.path)?.saved;
        if (saved !== undefined) ctx.store.dispatch({ type: "saved", path: doc.path, text: saved, beforeFormat: doc.saved });
      }
      ctx.notify({ message: withCause(`${basename(doc.path)} を golem fmt で整形できませんでした。Golem の出力を確かめて直してから、もう一度保存してください`, out.stderr || out.stdout), level: "error", sticky: true });
      return null;
    }
    const text = await api.readText(doc.path);
    if (!unchanged()) return false;
    const ed = ctx.editors.get(doc.path);
    const current = ed?.text() ?? doc.text;
    if (text !== current) (ed?.fromOutside ?? ed?.setText)?.(text);
    ctx.store.dispatch({ type: "saved", path: doc.path, text, beforeFormat: doc.saved, pageSave: duringSave ? "intermediate" : undefined });
    return text !== current;
  });
};

export const formatNow = async (ctx: Ctx, doc: Doc, duringSave = false) => {
  const r = await format(ctx, doc, duringSave);
  if (r === "skipped") return false;
  if (r !== null) ctx.toast(r ? "整形しました" : "変更はありません");
  return true;
};

/** ⌘S: format first (when the setting is on, with the same notices as ⌥⇧F), then save. */
const formatAndSave = async (ctx: Ctx, doc: Doc) => {
  if (ctx.config.formatOnSave && !(await formatNow(ctx, doc, true))) return;
  await ctx.save([doc.path], { explicit: true, beforeFormat: doc.saved });
};

// ---- hover and completion ----

const hoverText = (contents: unknown): string => {
  if (!contents) return "";
  if (typeof contents === "string") return contents;
  if (Array.isArray(contents)) return contents.map(hoverText).filter(Boolean).join("\n\n");
  const c = contents as { value?: string };
  return c.value ?? "";
};

export const contextActionsAt = async (ctx: Ctx, path: string, text: string, from: number, to: number) => {
  if (!LSP_KINDS.includes(kindOf(path))) return [];
  const client = readyClient(path);
  if (!client?.supportsCodeActions?.()) return [];
  flushLatest(ctx, path);
  const state = synced.get(path);
  if (!state || state.text !== text) return [];
  const version = state.version;
  const params = contextActionParams(path, text, from, to, diagnostics.get(path) ?? []);
  const response = await client.request<unknown>("textDocument/codeAction", params).catch(() => null);
  if (synced.get(path) !== state || state.version !== version || readyClient(path) !== client) return [];
  return contextEdits(response, path, text, version);
};

export const symbolHoverAt = async (ctx: Ctx, path: string, text: string, position: Position) => {
  const client = readyClient(path);
  const state = synced.get(path);
  if (!client || !state || client.symbolCapabilities?.().hover === false || !symbolDocument(path, state.project)) return null;
  flushLatest(ctx, path);
  if (state.text !== text) return null;
  const version = state.version;
  const result = await client.request<{ contents: unknown } | null>("textDocument/hover", {
    textDocument: { uri: uriOf(path) }, position,
  }).catch(() => null);
  if (synced.get(path) !== state || state.version !== version || readyClient(path) !== client) return null;
  const live = ctx.editors.get(path)?.text();
  if (live !== undefined && live !== text) return null;
  return hoverText(result?.contents).trim() || null;
};

const showSymbolError = (error: unknown) =>
  notifyError(withCause("Golem LSP の定義、参照、名前の変更を終えられませんでした。シートを保存してから、もう一度操作してください", typeof error === "object" && error && "message" in error ? String(error.message) : error));

let renamingSymbol = false;
const renameSymbol = async (ctx: Ctx, client: Client, project: string, params: object, initial: string, current: () => boolean) => {
  if (renamingSymbol) return;
  renamingSymbol = true;
  try {
    const newName = await ask("名前の変更", initial);
    if (!newName || newName === initial || !current()) return;

    const opened = new Map<string, Snapshot>();
    for (const doc of allDocs(ctx.store.get())) {
      if (doc.project !== project) continue;
      flushLatest(ctx, doc.path);
      opened.set(doc.path, { text: ctx.editors.get(doc.path)?.text() ?? doc.text, version: synced.get(doc.path)?.version ?? null });
    }
    const response = await client.request<unknown>("textDocument/rename", { ...params, newName });
    if (!current()) return;

    const items = renameEdits(project, response);
    if (!items.length) { ctx.toast("この位置の名前は変更できません"); return; }
    const read = async (path: string) => ctx.editors.get(path)?.text()
      ?? allDocs(ctx.store.get()).find(doc => doc.path === path)?.text
      ?? await api.readText(path);
    const snapshots = new Map<string, Snapshot>();
    for (const item of items) {
      const path = pathOfFileUri(item.textDocument.uri);
      const before = opened.get(path);
      if (before && (before.text !== await read(path) || before.version !== (synced.get(path)?.version ?? null)))
        throw new Error(`改名の応答を待つ間にファイルが変わりました: ${rel(project, path)}`);
      const snapshot = before ?? { text: await read(path), version: null };
      snapshots.set(path, snapshot);
      item.textDocument = { ...item.textDocument, version: item.textDocument.version ?? snapshot.version };
    }
    const plans = planFileRename(project, { documentChanges: items }, snapshots);
    if (!current()) return;
    await applyFileRenamePlans(plans, {
      read,
      write: async (path, text, plan) => {
        const editor = ctx.editors.get(path);
        if (!editor) {
          if (allDocs(ctx.store.get()).some(doc => doc.path === path))
            throw new Error(`開いているファイルを編集できません: ${rel(project, path)}`);
          return api.writeText(path, text);
        }
        const changes = text === plan.after ? plan.changes : [{ from: 0, to: plan.after.length, insert: plan.before }];
        if (editor.applySymbolChanges?.(changes)) return;
        if (!editor.edit || editor.edit.view.composing()) throw new Error(`開いているファイルを編集できません: ${rel(project, path)}`);
        editor.edit.apply(changes, "input.renameSymbol");
      },
    });
    for (const plan of plans) flushLatest(ctx, plan.path);
    ctx.toast("名前を変更しました");
  } finally { renamingSymbol = false; }
};

export const contextSymbolsAt = async (ctx: Ctx, path: string, text: string, at: number, valid: () => boolean) => {
  const client = readyClient(path);
  const capabilities = client?.symbolCapabilities?.();
  const state = synced.get(path);
  if (!client || !capabilities || !state || !symbolDocument(path, state.project) || !valid() || at < 0 || at > text.length) return [];
  const row = textOf(text).lineAt(at);
  const local = at - row.from;
  const fallbackName = capabilities.rename && !capabilities.prepareRename
    ? [...row.text.matchAll(/[\p{L}_][\p{L}\p{M}\p{N}_-]*/gu)]
      .find(match => match.index <= local && local <= match.index + match[0].length)?.[0]
    : undefined;

  flushLatest(ctx, path);
  if (state.text !== text) return [];
  const { project, version } = state;
  const workspace = ctx.store.get().workspace;
  const current = () => valid() && readyClient(path) === client && synced.get(path) === state
    && state.version === version && ctx.store.get().workspace === workspace;
  const params = { textDocument: { uri: uriOf(path) }, position: { line: row.number - 1, character: local } };
  const [definitions, references, types, prepared] = await Promise.all([
    capabilities.definition ? client.request<unknown>("textDocument/definition", params).catch(() => null) : null,
    capabilities.references ? client.request<unknown>("textDocument/references", { ...params, context: { includeDeclaration: true } }).catch(() => null) : null,
    capabilities.typeDefinition ? client.request<unknown>("textDocument/typeDefinition", params).catch(() => null) : null,
    capabilities.rename && capabilities.prepareRename ? client.request<unknown>("textDocument/prepareRename", params).catch(() => null) : null,
  ]);
  if (!current()) return [];
  const name = capabilities.prepareRename ? preparedRenameName(text, prepared) : fallbackName;
  const readText = async (file: string) => ctx.editors.get(file)?.text() ?? await api.readText(file).catch(() => null);
  const typeLocations = lspLocations(project, types);
  const typeTexts = new Map(await Promise.all([...new Set(typeLocations.map(location => location.path))]
    .map(async file => [file, await readText(file)] as const)));
  const typeDefinitions = typeLocations.filter(({ path, position }) => {
    const target = typeTexts.get(path);
    return target != null && validPosition(target, position);
  });
  const openLocation = async (title: string, locations: SymbolLocation[], list: boolean, validateType = false) => {
    const target = list || locations.length !== 1 ? await chooseSymbolLocation(title, project, locations) : locations[0];
    if (!target || !current()) return;
    if (validateType && await readText(target.path) !== typeTexts.get(target.path)) return;
    if (current()) await ctx.open([target.path], { line: target.position.line + 1, col: target.position.character });
  };
  return symbolMenuItems({
    rename: !!name, definitions: lspLocations(project, definitions), references: lspLocations(project, references), typeDefinitions,
  }, current, {
    definition: locations => { void openLocation("定義", locations, false).catch(showSymbolError); },
    typeDefinition: locations => { void openLocation("型の定義", locations, false, true).catch(showSymbolError); },
    references: locations => { void openLocation("参照", locations, true).catch(showSymbolError); },
    rename: () => { if (name) void renameSymbol(ctx, client, project, params, name, current).catch(showSymbolError); },
  });
};

const positionAt = (t: TextEditor, pos: number) => {
  const line = t.core.doc().lineAt(pos);
  return { line: line.number - 1, character: pos - line.from };
};

type Item = { label: string; detail?: string; insertText?: string };
type CompletionResult = NonNullable<Awaited<ReturnType<NonNullable<EditorPlugin["complete"]>>>>;

/**
 * Completion at `pos` of a sheet's text (`source`), asked of the sheet's server; null once `valid` turns false or the
 * server's text moved on meanwhile. Used by the main window's editors and, for the sheet windows, by the main window
 * on their behalf (docs/adr/0196 LSP).
 */
const completeAt = async (ctx: Ctx, path: string, kind: string, source: Text, pos: number, explicit: boolean, valid: () => boolean): Promise<CompletionResult | null> => {
  const sheet = LSP_KINDS.includes(kind);
  const c = readyClient(path);
  if (!c) return null;
  const line = source.lineAt(pos);
  const before = line.text.slice(0, pos - line.from);
  const start = (sheet ? completionStart : tomlCompletionStart)(before, explicit);
  if (start === null) return null;
  flushLatest(ctx, path, source.toString());
  const state = synced.get(path);
  const version = state?.version;
  const r = await c
    .request<{ items: Item[] } | Item[] | null>("textDocument/completion", { textDocument: { uri: uriOf(path) }, position: { line: line.number - 1, character: pos - line.from } })
    .catch(() => null);
  if (!valid() || synced.get(path) !== state || state?.version !== version || readyClient(path) !== c) return null;
  const items = Array.isArray(r) ? r : (r?.items ?? []);
  if (!items.length) return null;
  // Golem returns only the next key of a project variable path.
  const from = kind === "gm" && before.startsWith("vars.", start) ? before.lastIndexOf(".") + 1 : start;
  return {
    from: line.from + from,
    items: items.map((i) => ({
      label: i.label,
      detail: i.detail,
      apply: i.insertText ?? i.label,
      // Golem quotes labels of value candidates when the input is bare.
      filterText: sheet ? undefined : i.label.replace(/^"(.*)"$/, "$1"),
    })),
  };
};

/** Whether completion and hover apply to a sheet: the Golem sheets, and a project's style.toml and manifest.toml. */
const assisted = (path: string, kind: string, project: string | null) => LSP_KINDS.includes(kind) || (kind === "toml" && projectSettings(path, project));

const pluginFor = (doc: Doc, ctx: Ctx): EditorPlugin | null => {
  // Bind the view for the lifetime of the sheet; the store may give a
  // standalone sheet a project while its editor is still open (ADR 0101).
  const sheet = LSP_KINDS.includes(doc.kind);
  if (!sheet && (doc.kind !== "toml" || !settingsFile(doc.path))) return null;
  let editor: TextEditor | null = null;
  const current = () => allDocs(ctx.store.get()).find((d) => d.path === doc.path) ?? doc;
  const complete: NonNullable<EditorPlugin["complete"]> = async (pos, explicit) => {
    const path = doc.path;
    if (!assisted(path, doc.kind, current().project) || !editor) return null;
    const source = editor.core.doc();
    return completeAt(ctx, path, doc.kind, source, pos, explicit, () => editor?.core.doc() === source);
  };
  const hover = (pos: number) => editor ? symbolHoverAt(ctx, doc.path, editor.core.text(), positionAt(editor, pos)) : Promise.resolve(null);
  if (!sheet) return { attach: (t) => { editor = t; }, complete, hover };
  const forProject = (run: (doc: Doc) => Promise<unknown>) => () => {
    const d = current();
    if (!d.project) return false;
    void run(d);
    return true;
  };
  const keys = [
    { id: "file.save", key: "Mod-s", run: forProject((d) => formatAndSave(ctx, d)) },
    // ⌥⇧F matches by the key's place too: on macOS the option key turns F into "Ï"
    { id: "editor.format", key: "Shift-Alt-f", run: forProject((d) => formatNow(ctx, d)) },
  ];
  return {
    attach: (t) => {
      editor = t;
      views.set(doc.path, t);
      queueMicrotask(() => paint(doc.path));
      return () => {
        if (views.get(doc.path) === t) views.delete(doc.path);
      };
    },
    get keys() { return current().project ? keys : []; },
    hover,
    complete,
  };
};

// ---- the status bar and the settings ----

export const mountLsp = (ctx: Ctx) => {
  treeReloaded.push((c) => {
    for (const [project, client] of [...clients]) {
      const ws = workspaceOf(project, editingWorkspaces(c.store.get()));
      const sheets = ws && treeEntries().length
        ? sheetsOf(treeEntries(), ws, c.titles)
            .filter((sheet) => TEXT_KINDS.includes(kindOf(sheet.path)) || IMAGE_KINDS.includes(kindOf(sheet.path)))
            .map((sheet) => ({ uri: uriOf(sheet.path), title: sheet.title ?? null }))
        : undefined;
      if (wikiSignature.get(project) === JSON.stringify(sheets)) continue;
      client.stop();
      clients.delete(project);
      clientFor(c, project);
    }
  });
  ctx.editorPlugins.push(pluginFor);
  // the sheet windows start no client: this one answers for them, about the text the main window has (docs/adr/0196 LSP)
  if (ctx.view) ctx.view.sheetLsp = {
    answer: async (q) => {
      const project = allDocs(ctx.store.get()).find((d) => d.path === q.path)?.project ?? null;
      if (!assisted(q.path, q.kind, project) || q.pos < 0 || q.pos > q.text.length) return null;
      if (q.op === "hover") {
        const line = textOf(q.text).lineAt(q.pos);
        return symbolHoverAt(ctx, q.path, q.text, { line: line.number - 1, character: q.pos - line.from });
      }
      const at = () => allDocs(ctx.store.get()).find((d) => d.path === q.path)?.text;
      return completeAt(ctx, q.path, q.kind, textOf(q.text), q.pos, q.explicit, () => at() === q.text);
    },
    diagnostics: (path, text) => (synced.get(path)?.text === text ? toDiagnostics(text, diagnostics.get(path) ?? []) : null),
  };
  ctx.prepareRename = async (from, to, c) => {
    const project = c.projects.find((p) => from === p || from.startsWith(`${p}/`));
    if (!project) return null;
    if (from === project) {
      return { rollback: async () => {}, renamed: () => { clients.get(project)?.stop(); clients.delete(project); } };
    }
    const client = clientFor(c, project);
    if (!client || !(await client.ready) || !client.supportsFileRename()) throw new Error("Golem LSP の参照更新が利用できません");
    if (!wikiReady.get(project)) c.notify({ message: "シートの一覧を取得できないため、Golem LSP による Wiki リンクの参照更新は利用できません。Wiki リンクの参照は、名前を変えた後に確かめてください", level: "warning" });
    const files = [{ oldUri: uriOf(from), newUri: uriOf(to) }];
    const allowedRoot = wikiReady.get(project) ? workspaceOf(project, editingWorkspaces(c.store.get())) ?? project : project;
    const wikiBuffers = () => allDocs(c.store.get())
      .filter((d) => d.kind === "md" && d.path.startsWith(`${allowedRoot}/`) && synced.get(d.path)?.project !== project)
      .map((d) => ({ path: d.path, text: c.editors.get(d.path)?.text() ?? d.text }));
    const externalWiki = openRenameWikiBuffers((method, params) => client.notify(method, params), wikiReady.get(project) ? wikiBuffers() : []);
    const read = async (path: string) => c.editors.get(path)?.text() ?? await api.readText(path);
    const io = {
      read,
      write: async (path, text, plan) => {
        const editor = c.editors.get(path);
        if (!editor) return api.writeText(path, text);
        if (!editor.edit) throw new Error(`参照元をテキストとして編集できません: ${path}`);
        editor.edit.apply(text === plan.after ? plan.changes : [{ from: 0, to: plan.after.length, insert: plan.before }], "rename-links");
      },
    } satisfies Parameters<typeof applyFileRenamePlans>[1];
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        for (const [path, s] of synced) if (s.project === project) flushLatest(c, path);
        externalWiki.refresh(wikiBuffers());
        const response = await client.request<WorkspaceEdit | null>("workspace/willRenameFiles", { files });
        const wikiSnapshots = externalWiki.refresh(wikiBuffers());
        const snapshots = new Map<string, Snapshot>();
        for (const item of response?.documentChanges ?? []) {
          if (!("textDocument" in item)) continue;
          const path = pathOfFileUri(item.textDocument.uri);
          const doc = allDocs(c.store.get()).find((d) => d.path === path);
          const text = doc ? (c.editors.get(path)?.text() ?? doc.text) : await api.readText(path);
          snapshots.set(path, { text, version: wikiSnapshots.get(path)?.version ?? synced.get(path)?.version ?? null });
        }
        try {
          const plans = planFileRename(allowedRoot, response, snapshots);
          const rollback = await applyFileRenamePlans(plans, io);
          for (const plan of plans) flushLatest(c, plan.path);
          return {
            rollback: async () => { try { await rollback(); } finally { externalWiki.close(); } },
            renamed: async () => {
              c.renameReferencesHandled = wikiReady.get(project) === true;
              try {
                externalWiki.refresh(wikiBuffers());
                await client.notifyAndWait("workspace/didRenameFiles", { files });
              } catch { c.notify({ message: "改名後に Golem LSP との接続が切れました。再接続したときに索引を作りなおすので、参照の候補が古いときは少し待ってから操作してください", level: "warning" }); }
              finally { externalWiki.close(); }
            },
          };
        } catch (error) {
          if (attempt < 2 && error instanceof Error && /^(Stale edit version|The source document changed):/.test(error.message)) continue;
          throw error;
        }
      }
      throw new Error("参照元の変更が続いたため改名できませんでした");
    } catch (error) {
      externalWiki.close();
      throw error;
    }
  };
  // the Golem reload (docs/adr/0112): every connection stopped, then the open documents synced without waiting for the store
  ctx.stopAllLsp = () => ctx.resetLspAfterMove?.([...clients.keys()]);
  ctx.syncLsp = () => sync(ctx, ctx.store.get(), null);
  // ⌘S in the Canvas editor (docs/adr/0230 I2)
  ctx.formatAndSave = (doc) => formatAndSave(ctx, doc);
  ctx.resetLspAfterMove = (projects) => {
    const affected = new Set(projects);
    const closing = new Map<string, Promise<void>[]>();
    for (const [path, doc] of synced) {
      if (!affected.has(doc.project)) continue;
      const client = clients.get(doc.project);
      if (client?.state() === "ready") {
        const sends = closing.get(doc.project) ?? [];
        sends.push(client.notifyAndWait("textDocument/didClose", { textDocument: { uri: uriOf(path) } }));
        closing.set(doc.project, sends);
      }
      clearTimeout(doc.timer);
      synced.delete(path);
      diagnostics.delete(path);
      forgotten(path);
      tokens.delete(path);
      views.get(path)?.setLayer("st", []);
      views.get(path)?.setDiagnostics([]);
      views.get(path)?.setFallbackColors(true);
    }
    for (const project of affected) {
      const client = clients.get(project);
      clients.delete(project);
      if (client) void Promise.allSettled(closing.get(project) ?? []).then(() => client.stop());
      failedAt.delete(project);
      wikiReady.delete(project);
      wikiSignature.delete(project);
      clearTimeout(idle.get(project));
      idle.delete(project);
    }
  };
  // moves made outside Aleph (docs/adr/0108): a move within one project is told to its connection once, one
  // across projects (or of a project) starts both connections again. The sheets were already reopened at their
  // new paths by sync.
  ctx.renamedOutside = async (moves, before, after) => {
    const told = new Map<string, { oldUri: string; newUri: string }[]>();
    const reset = new Set<string>();
    for (const m of moves) {
      const from = projectOf(m.from, before);
      const to = projectOf(m.to, after);
      // a project carried by the move has its connection under the old path
      const carried = before.filter((p) => withinMove(p, m.from));
      carried.forEach((p) => (reset.add(p), reset.add(movedPath(p, m.from, m.to))));
      if (from && to && to === from && !carried.length) told.set(from, [...(told.get(from) ?? []), { oldUri: uriOf(m.from), newUri: uriOf(m.to) }]);
      else [from, to].forEach((p) => p && reset.add(p));
    }
    if (reset.size) ctx.resetLspAfterMove?.([...reset]);
    await Promise.all([...told].map(async ([project, files]) => {
      const client = clients.get(project);
      if (client?.state() !== "ready") return;
      try {
        await client.notifyAndWait("workspace/didRenameFiles", { files });
      } catch {
        ctx.notify({ message: "移動の後に Golem LSP との接続が切れました。再接続したときに索引を作りなおすので、参照の候補が古いときは少し待ってから操作してください", level: "warning" });
      }
    }));
  };
  ctx.onRename.push((from, to) => {
    for (const [path, view] of [...views]) {
      if (path !== from && !path.startsWith(from + "/")) continue;
      views.delete(path);
      views.set(to + path.slice(from.length), view);
    }
  });
  ctx.store.subscribe((s, prev) => sync(ctx, s, prev));
  sync(ctx, ctx.store.get(), null);

  ctx.status.push((s) => {
    const d = shownDoc(s);
    if (!d || !lspDoc(d)) return "";
    const c = clients.get(d.project!);
    const st = c?.state() ?? "failed";
    const label = { starting: "LSP 起動中", ready: "LSP", failed: "LSP 停止", stopped: "LSP 停止" }[st];
    const recovery = st === "failed" || st === "stopped"
      ? ` title="設定 → ${TOOL_SETTINGS_LABEL} → Golem の行の「再読み込み」を押してください。Golem が見つからない場合は「選択」でバイナリを指定してください。"`
      : "";
    return `<span class="${st === "ready" ? "ok" : st === "starting" ? "" : "ng"}"${recovery}>● ${label}</span>`;
  });
  ctx.settings.push({
    id: "lsp",
    label: "LSP と整形",
    group: "Golem",
    render: (c) =>
      item("⌘S で整形する", "保存する前に、golem lsp の形式（.gm、.emet）と JSON の仲間（.json、.jsonc、.json5、.jsonl）を整形する。自動保存では整形しない", toggle("formatOnSave", c.config.formatOnSave)),
    onClick: async (el, c) => {
      if (el.closest<HTMLElement>("[data-toggle]")?.dataset.toggle !== "formatOnSave") return false;
      c.config.formatOnSave = !c.config.formatOnSave;
      await c.saveConfig();
      return true;
    },
  });

  window.addEventListener("beforeunload", () => clients.forEach((c) => c.stop()));
};

