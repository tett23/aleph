// A client of one `golem lsp`, over the Rust bridge (docs/adr/0009).
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { api } from "../api.ts";
import { uriOf, type Legend } from "./protocol.ts";

export type LspDiagnostic = {
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
  severity?: number;
  code?: string | number;
  message: string;
  source?: string;
};

export type ClientState = "starting" | "ready" | "failed" | "stopped";

export type SymbolCapabilities = { definition: boolean; typeDefinition: boolean; references: boolean; rename: boolean; prepareRename: boolean; hover: boolean };

export type Client = {
  root: string;
  ready: Promise<boolean>;
  state: () => ClientState;
  legend: () => Legend | null;
  supportsCodeActions?: () => boolean;
  symbolCapabilities?: () => SymbolCapabilities;
  /** Whether the server answers textDocument/inlayHint (docs/adr/0277 I9). */
  supportsInlayHints?: () => boolean;
  /** The server announced the contract version of golem/planFileMove that the client asked for: 1 for moves (docs/adr/0100), 2 for renames (docs/adr/0265). */
  supportsFileMove: () => boolean;
  /** Golem root ADR 0426: the reference edits after a move made outside (docs/adr/0108). */
  supportsMovedReferences: () => boolean;
  /** Golem root ADR 0830: golem/sheetPdf, the pages of one sheet (docs/adr/0361). */
  supportsSheetPdf?: () => boolean;
  /** Rejects when no answer came in 10 s; with `signal` it waits until the signal gives it up (docs/adr/0361). */
  request: <T>(method: string, params: unknown, signal?: AbortSignal) => Promise<T>;
  notify: (method: string, params: unknown) => void;
  notifyAndWait: (method: string, params: unknown) => Promise<void>;
  stop: () => Promise<void>;
};

export type Handlers = {
  onDiagnostics: (uri: string, d: LspDiagnostic[]) => void;
  onExit: (c: Client) => void;
  /** The server's workspace/inlayHint/refresh: the hints of the open documents are asked for again (docs/adr/0277). */
  onInlayHintRefresh?: () => void;
  /** golem/sheetPdfRefresh (Golem root ADR 0872): the numbers of the whole book are known (docs/adr/0372). */
  onSheetRefresh?: () => void;
};

const TOKEN_TYPES = ["namespace", "type", "class", "enum", "interface", "struct", "typeParameter", "parameter", "variable", "property", "enumMember", "event", "function", "method", "macro", "keyword", "modifier", "comment", "string", "number", "regexp", "operator", "decorator"];
const TOKEN_MODIFIERS = ["declaration", "definition", "readonly", "static", "deprecated", "abstract", "async", "modification", "documentation", "defaultLibrary"];

const stoppingEditors = new Map<string, Promise<void>>();

export const startClient = (root: string, h: Handlers, aleph?: { plotCsv: string; workspaceUri?: string; wikiSheets?: { uri: string; title: string | null }[] }, fileMoveWorkspace?: string, fileMoveVersion: 1 | 2 = 1): Client => {
  // Keep old bridge events separate even when the webview reloads.
  const id = Array.from(crypto.getRandomValues(new Uint32Array(4)), part => part.toString(16).padStart(8, "0")).join("");
  const temporary = fileMoveWorkspace !== undefined;
  const precedingStop = temporary ? undefined : stoppingEditors.get(root);
  let starting: Promise<void> | undefined;
  let stopping: Promise<void> | undefined;
  let seq = 0;
  let state: ClientState = "starting";
  let legend: Legend | null = null;
  let supportsCodeActions = false;
  let symbols: SymbolCapabilities = { definition: false, typeDefinition: false, references: false, rename: false, prepareRename: false, hover: false };
  let supportsInlayHints = false;
  let supportsFileMove = false;
  let supportsMovedReferences = false;
  let supportsSheetPdf = false;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
  const unlisten: UnlistenFn[] = [];
  const inactive = () => state === "failed" || state === "stopped";
  let sent = Promise.resolve();
  const send = (msg: object) => {
    const task = sent.then(() => api.lspSend(id, JSON.stringify({ jsonrpc: "2.0", ...msg })));
    sent = task.catch(() => {});
    return task;
  };
  const request = <T>(method: string, params: unknown, signal?: AbortSignal) =>
    new Promise<T>((resolve, reject) => {
      if (inactive()) return reject(new Error("LSP is not running"));
      if (signal?.aborted) return reject(signal.reason);
      const n = ++seq;
      pending.set(n, { resolve: resolve as (v: unknown) => void, reject });
      void send({ id: n, method, params }).catch((error) => { pending.delete(n); reject(error); });
      if (!signal) return void setTimeout(() => pending.has(n) && (pending.delete(n), reject(new Error(`${method}: timeout`))), 10000);
      signal.addEventListener("abort", () => {
        if (!pending.delete(n)) return;
        void send({ method: "$/cancelRequest", params: { id: n } }).catch(() => {});
        reject(signal.reason);
      }, { once: true });
    });
  const notify = (method: string, params: unknown) => {
    if (state === "ready") void send({ method, params }).catch(() => {});
  };
  const notifyAndWait = (method: string, params: unknown) => state === "ready" ? send({ method, params }) : Promise.reject(new Error("LSP is not running"));
  const end = (s: ClientState) => {
    state = s;
    pending.forEach((p) => p.reject(new Error("LSP ended")));
    pending.clear();
    unlisten.splice(0).forEach(f => void Promise.resolve(f()).catch(() => {}));
  };

  const stopNative = () => {
    if (stopping) return stopping;
    // Stop only after spawn has settled. Otherwise Rust could get the stop
    // before it has registered the child.
    const spawned = starting;
    const stopped = spawned ? spawned.then(() => api.lspStop(id), () => {}) : precedingStop ?? Promise.resolve();
    stopping = stopped.catch(error => { console.warn("lsp", root, error); });
    if (!temporary) {
      const pendingStop = stopping;
      stoppingEditors.set(root, pendingStop);
      void pendingStop.then(() => {
        if (stoppingEditors.get(root) === pendingStop) stoppingEditors.delete(root);
      });
    }
    return stopping;
  };

  const keepListener = (dispose: UnlistenFn) => {
    if (inactive()) {
      void Promise.resolve(dispose()).catch(() => {});
      return false;
    }
    unlisten.push(dispose);
    return true;
  };

  const client: Client = {
    root,
    ready: Promise.resolve(false),
    state: () => state,
    legend: () => legend,
    supportsCodeActions: () => supportsCodeActions,
    symbolCapabilities: () => symbols,
    supportsInlayHints: () => supportsInlayHints,
    supportsFileMove: () => supportsFileMove,
    supportsMovedReferences: () => supportsMovedReferences,
    supportsSheetPdf: () => supportsSheetPdf,
    request,
    notify,
    notifyAndWait,
    stop: () => {
      if (state !== "stopped") end("stopped");
      return stopNative();
    },
  };

  client.ready = (async () => {
    if (precedingStop) await precedingStop;
    if (inactive()) return false;
    if (!keepListener(await listen<string>(`lsp-${id}`, (e) => {
        if (inactive()) return;
        const msg = JSON.parse(e.payload);
        if (msg.id !== undefined && !msg.method) {
          const p = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) p?.reject(msg.error);
          else p?.resolve(msg.result);
        } else if (msg.method === "textDocument/publishDiagnostics") h.onDiagnostics(msg.params.uri, msg.params.diagnostics ?? []);
        else if (msg.method === "golem/sheetPdfRefresh") h.onSheetRefresh?.();
        else if (msg.id !== undefined && msg.method) {
          void send({ id: msg.id, result: null }).catch(() => {}); // server requests get an empty answer
          if (msg.method === "workspace/inlayHint/refresh") h.onInlayHintRefresh?.();
        }
      }))) return false;
    if (!keepListener(await listen(`lsp-${id}-exit`, () => {
        if (inactive()) return;
        end("failed");
        h.onExit(client);
    }))) return false;
    starting = api.lspStart(id, root, temporary);
    await starting;
    if (inactive()) return false;
    const init = await request<{ capabilities: { experimental?: { golem?: { planFileMove?: number; planMovedReferences?: number; sheetPdf?: number } }; semanticTokensProvider?: { legend: Legend }; codeActionProvider?: boolean | object; definitionProvider?: boolean | object; typeDefinitionProvider?: boolean | object; referencesProvider?: boolean | object; renameProvider?: boolean | { prepareProvider?: boolean }; hoverProvider?: boolean | object; inlayHintProvider?: boolean | object; workspace?: { fileOperations?: { willRename?: unknown; didRename?: unknown } } } }>("initialize", {
      processId: null,
      rootUri: uriOf(root),
      workspaceFolders: [{ uri: uriOf(root), name: root.split("/").pop() }],
      initializationOptions: aleph || fileMoveWorkspace ? {
        ...(aleph ? { aleph } : {}),
        ...(fileMoveWorkspace ? { golem: { fileMove: { version: fileMoveVersion, workspaceUri: uriOf(fileMoveWorkspace) } } } : {}),
      } : undefined,
      capabilities: {
        general: { positionEncodings: ["utf-16"] },
        workspace: { fileOperations: { willRename: true, didRename: true }, workspaceEdit: { documentChanges: true }, didChangeWatchedFiles: { dynamicRegistration: true, relativePatternSupport: true }, inlayHint: { refreshSupport: true } },
        textDocument: {
          synchronization: { didSave: true, dynamicRegistration: false },
          publishDiagnostics: {},
          hover: { contentFormat: ["plaintext", "markdown"] },
          definition: { linkSupport: true },
          typeDefinition: { linkSupport: true },
          references: {},
          rename: { prepareSupport: true },
          completion: { completionItem: { snippetSupport: false } },
          formatting: {},
          codeAction: { codeActionLiteralSupport: { codeActionKind: { valueSet: ["", "quickfix", "refactor", "refactor.rewrite"] } } },
          semanticTokens: { requests: { full: true }, tokenTypes: TOKEN_TYPES, tokenModifiers: TOKEN_MODIFIERS, formats: ["relative"] },
          // Emet's types between the characters (docs/adr/0277); no resolve, no edits, no label locations
          inlayHint: { dynamicRegistration: false },
        },
        // the preview says when the numbers of a sheet are provisional, and asks again on golem/sheetPdfRefresh (docs/adr/0372)
        experimental: { golem: { provisionalNumbers: true } },
      },
    });
    if (inactive()) return false;
    legend = init.capabilities.semanticTokensProvider?.legend ?? null;
    supportsCodeActions = !!init.capabilities.codeActionProvider;
    symbols = {
      definition: !!init.capabilities.definitionProvider,
      typeDefinition: !!init.capabilities.typeDefinitionProvider,
      references: !!init.capabilities.referencesProvider,
      rename: !!init.capabilities.renameProvider,
      prepareRename: typeof init.capabilities.renameProvider === "object" && init.capabilities.renameProvider?.prepareProvider === true,
      hover: !!init.capabilities.hoverProvider,
    };
    supportsInlayHints = !!init.capabilities.inlayHintProvider;
    supportsFileMove = init.capabilities.experimental?.golem?.planFileMove === fileMoveVersion;
    supportsMovedReferences = init.capabilities.experimental?.golem?.planMovedReferences === 1;
    supportsSheetPdf = init.capabilities.experimental?.golem?.sheetPdf === 1;
    state = "ready";
    void send({ method: "initialized", params: {} }).catch(() => {});
    return true;
  })().catch(async e => {
    if (!inactive()) {
      console.warn("lsp", root, e);
      end("failed");
    }
    await stopNative();
    return false;
  });
  return client;
};
