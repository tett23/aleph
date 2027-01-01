// Emet REPL in the bottom panel (docs/adr/0068).
// Kept mounted across tab switches and panel close/reopen; closed when the window closes.
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { api, type EmetReplLspStartInfo, type EmetReplRequest, type EmetReplResponse, type EmetReplStartStatus } from "./api.ts";
import type { Ctx } from "./ctx.ts";
import { placePopup } from "./ed/panels.ts";
import {
  classifyReplKey,
  completionPrefixAt,
  createReplLspSession,
  formatHoverHtml,
  renderReplHighlightWithDiagnostics,
  REPL_HOVER_DELAY,
  shouldAutoTriggerCompletion,
  type ReplCompletionItem,
  type ReplDiagnostic,
  type ReplLspBridge,
} from "./emet-repl-lsp.ts";
import { esc } from "./esc.ts";
import { highlightTextLines, renderSpans } from "./lsp/symbol-hover.ts";
import { dismissOnOutside } from "./ui/dismiss.ts";

export type { EmetReplLspStartInfo, EmetReplRequest, EmetReplResponse, EmetReplStartStatus };

export type EmetReplHistoryEntry = {
  input: string;
  result: { kind: "Value" | "Diagnostic"; text: string };
};

export type EmetReplBridge = {
  start: (session: string) => Promise<EmetReplStartStatus>;
  reset: (session: string) => Promise<EmetReplStartStatus>;
  eval: (req: EmetReplRequest) => Promise<EmetReplResponse>;
  close: (session: string) => Promise<void>;
};

export const EMET_REPL_HISTORY_MAX_ENTRIES = 20_000;

export type EmetReplState = {
  session: string;
  status: "loading" | "ready" | "unavailable";
  golemVersion: string;
  preludeVersion: string;
  unavailableReason: string | null;
  continuing: boolean;
  busy: boolean;
  input: string;
  history: EmetReplHistoryEntry[];
  inputHistory: string[];
  declarations: string[];
};

export const isComposingKeyEvent = (
  e: { isComposing?: boolean; keyCode?: number },
  composingState: boolean,
): boolean => composingState || !!e.isComposing || e.keyCode === 229;

const isOnFirstLine = (value: string, selectionStart: number): boolean =>
  !value.slice(0, selectionStart).includes("\n");

const isOnLastLine = (value: string, selectionEnd: number): boolean =>
  !value.slice(selectionEnd).includes("\n");

export const shouldNavigateHistory = (
  key: "ArrowUp" | "ArrowDown",
  value: string,
  selectionStart: number,
  selectionEnd: number,
): boolean => {
  if (selectionStart !== selectionEnd) return false;
  return key === "ArrowUp"
    ? isOnFirstLine(value, selectionStart)
    : isOnLastLine(value, selectionEnd);
};

export const createEmetReplController = (
  bridge: EmetReplBridge,
  session = "default",
  onChange?: () => void,
) => {
  let status: EmetReplState["status"] = "loading";
  let golemVersion = "";
  let preludeVersion = "";
  let unavailableReason: string | null = null;
  let continuing = false;
  let busy = false;
  let input = "";
  let sequence = 0;
  let history: EmetReplHistoryEntry[] = [];
  let inputHistory: string[] = [];
  let declarations: string[] = [];
  let historyIndex: number | null = null;
  let draftBeforeHistory = "";

  const notify = () => onChange?.();

  const pushInputHistory = (entry: string) => {
    if (!entry.trim()) return;
    const next = [...inputHistory, entry];
    inputHistory =
      next.length > EMET_REPL_HISTORY_MAX_ENTRIES
        ? next.slice(next.length - EMET_REPL_HISTORY_MAX_ENTRIES)
        : next;
  };

  const applyStartStatus = (res: EmetReplStartStatus, initializeHistory = false) => {
    if ((initializeHistory || inputHistory.length === 0) && Array.isArray(res.history)) {
      inputHistory = res.history
        .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        .slice(-EMET_REPL_HISTORY_MAX_ENTRIES);
    }
    if (res.ok) {
      status = "ready";
      golemVersion = res.golem_version;
      preludeVersion = res.prelude_version;
      unavailableReason = null;
    } else {
      status = "unavailable";
      golemVersion = res.golem_version;
      preludeVersion = res.prelude_version;
      unavailableReason = res.error ?? "error[A19046]: Emet REPL を始められませんでした。「再試行」を押してください";
    }
    notify();
  };

  const start = async () => {
    declarations = [];
    status = "loading";
    unavailableReason = null;
    notify();
    try {
      const res = await bridge.start(session);
      applyStartStatus(res, true);
    } catch (e) {
      applyStartStatus(
        {
          ok: false,
          golem_version: "",
          prelude_version: "",
          error: e instanceof Error ? e.message : String(e),
        },
        false,
      );
    }
  };

  const reset = async () => {
    history = [];
    declarations = [];
    input = "";
    continuing = false;
    historyIndex = null;
    draftBeforeHistory = "";
    status = "loading";
    unavailableReason = null;
    notify();
    try {
      const res = await bridge.reset(session);
      applyStartStatus(res);
    } catch (e) {
      applyStartStatus({
        ok: false,
        golem_version: "",
        prelude_version: "",
        error: e instanceof Error ? e.message : String(e),
      });
    }
  };

  const setInput = (next: string) => {
    input = next;
    historyIndex = null;
  };

  const submit = async (overrideInput?: string) => {
    if (status !== "ready" || busy) return;
    const current = overrideInput ?? input;
    // I1: blank / whitespace-only input does not change history or evaluator state
    if (!current.trim()) {
      input = "";
      continuing = false;
      notify();
      return;
    }
    busy = true;
    notify();
    try {
      const res = await bridge.eval({
        session,
        sequence: ++sequence,
        input: current,
      });
      if (Array.isArray(res.declarations)) {
        declarations = res.declarations.filter((d): d is string => typeof d === "string");
      }
      if (res.kind === "Continue") {
        continuing = true;
        input = current.endsWith("\n") ? current : `${current}\n`;
      } else if (res.kind === "Value" || res.kind === "Diagnostic") {
        continuing = false;
        history = [...history, { input: current, result: { kind: res.kind, text: res.text } }];
        pushInputHistory(current);
        input = "";
        historyIndex = null;
        draftBeforeHistory = "";
      } else if (res.kind === "Unavailable") {
        status = "unavailable";
        unavailableReason = res.text;
        continuing = false;
      }
    } catch (e) {
      continuing = false;
      history = [
        ...history,
        {
          input: current,
          result: {
            kind: "Diagnostic",
            text: e instanceof Error ? e.message : String(e),
          },
        },
      ];
      input = "";
      historyIndex = null;
    } finally {
      busy = false;
      notify();
    }
  };

  const cancel = () => {
    // I5: discard current input and return to ready prompt without changing committed history/definitions
    input = "";
    continuing = false;
    historyIndex = null;
    draftBeforeHistory = "";
    notify();
  };

  const navigateHistory = (direction: "up" | "down"): boolean => {
    if (inputHistory.length === 0) return false;
    if (direction === "up") {
      if (historyIndex === null) {
        draftBeforeHistory = input;
        historyIndex = inputHistory.length - 1;
      } else if (historyIndex > 0) {
        historyIndex -= 1;
      }
      input = inputHistory[historyIndex];
      notify();
      return true;
    }
    if (historyIndex === null) return false;
    if (historyIndex < inputHistory.length - 1) {
      historyIndex += 1;
      input = inputHistory[historyIndex];
    } else {
      historyIndex = null;
      input = draftBeforeHistory;
    }
    notify();
    return true;
  };

  const close = () => bridge.close(session).catch(() => {});

  const state = (): EmetReplState => ({
    session,
    status,
    golemVersion,
    preludeVersion,
    unavailableReason,
    continuing,
    busy,
    input,
    history,
    inputHistory,
    declarations,
  });

  return {
    state,
    start,
    reset,
    setInput,
    submit,
    cancel,
    navigateHistory,
    close,
  };
};

const defaultBridge: EmetReplBridge = {
  start: (session) => api.emetReplStart(session),
  reset: (session) => api.emetReplReset(session),
  eval: (req) => api.emetReplEval(req),
  close: (session) => api.emetReplClose(session),
};

let rootEl: HTMLElement | null = null;

/** Highlights Emet source text into HTML spans while escaping all characters (docs/adr/0307 I1). */
export const highlightEmetHtml = (text: string): string => {
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  return highlightTextLines(normalized, "emet", 0, lines.length).map(renderSpans).join("\n");
};

export const formatInputLines = (text: string): string => {
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  return highlightTextLines(normalized, "emet", 0, lines.length)
    .map(
      (spans, idx) =>
        `<div class="er-line"><span class="er-gutter">${idx === 0 ? "emet&gt;" : "....&gt;"}</span><span class="er-code">${renderSpans(spans)}</span></div>`,
    )
    .join("");
};

export const formatHistoryEntry = (entry: EmetReplHistoryEntry): string => {
  const out =
    entry.result.kind === "Value"
      ? `<div class="er-val">=&gt; ${highlightEmetHtml(entry.result.text)}</div>`
      : `<div class="er-diag">${esc(entry.result.text)}</div>`;
  return `<div class="er-entry">${formatInputLines(entry.input)}${out}</div>`;
};

export const syncReplScroll = (
  input: { scrollTop: number; scrollLeft: number },
  backdrop: { scrollTop: number; scrollLeft: number },
): void => {
  backdrop.scrollTop = input.scrollTop;
  backdrop.scrollLeft = input.scrollLeft;
};

export const syncReplOverlay = (
  input: { value: string; scrollTop: number; scrollLeft: number },
  backdrop: { innerHTML: string; scrollTop: number; scrollLeft: number },
  diagnostics: readonly ReplDiagnostic[] = [],
): void => {
  const html = renderReplHighlightWithDiagnostics(input.value, diagnostics, highlightEmetHtml);
  backdrop.innerHTML = input.value.endsWith("\n") ? `${html} ` : html;
  syncReplScroll(input, backdrop);
};

const makeReplLspSessionId = (): string =>
  Array.from(crypto.getRandomValues(new Uint32Array(2)), (n) => n.toString(16).padStart(8, "0")).join("");

const extractHoverText = (result: unknown): string | null => {
  if (!result || typeof result !== "object") return null;
  const contents = (result as { contents?: unknown }).contents;
  if (typeof contents === "string") return contents;
  if (Array.isArray(contents)) {
    const parts = contents
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && "value" in item) {
          const v = (item as { value?: unknown }).value;
          return typeof v === "string" ? v : "";
        }
        return "";
      })
      .filter((p) => p.length > 0);
    return parts.length > 0 ? parts.join("\n") : null;
  }
  if (contents && typeof contents === "object" && "value" in contents) {
    const v = (contents as { value?: unknown }).value;
    return typeof v === "string" ? v : null;
  }
  return null;
};

const createTauriReplLspBridge = (): ReplLspBridge => {
  let serverId = "";
  let ready = false;
  let seq = 0;
  let sent = Promise.resolve();
  const openedUris = new Set<string>();
  const pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: unknown) => void; timer: ReturnType<typeof setTimeout> }
  >();
  const unlisten: UnlistenFn[] = [];
  const diagHandlers = new Set<(uri: string, diagnostics: ReplDiagnostic[]) => void>();

  const send = (msg: object) => {
    if (!serverId) return Promise.reject(new Error("REPL LSP is not running"));
    const id = serverId;
    const task = sent.then(() => api.lspSend(id, JSON.stringify({ jsonrpc: "2.0", ...msg })));
    sent = task.catch(() => {});
    return task;
  };

  const request = <T>(method: string, params: unknown, timeoutMs = 3000): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      if (!serverId) return reject(new Error("REPL LSP is not running"));
      const id = ++seq;
      const timer = setTimeout(() => {
        if (!pending.has(id)) return;
        pending.delete(id);
        reject(new Error(`${method}: timeout`));
      }, timeoutMs);
      pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });
      void send({ id, method, params }).catch((err) => {
        const entry = pending.get(id);
        if (!entry) return;
        clearTimeout(entry.timer);
        pending.delete(id);
        reject(err);
      });
    });

  const cleanupListeners = () => {
    ready = false;
    openedUris.clear();
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error("REPL LSP closed"));
    }
    pending.clear();
    for (const dispose of unlisten.splice(0)) {
      void Promise.resolve(dispose()).catch(() => {});
    }
  };

  const start = async (sessionId: string): Promise<{ uri: string; ready: boolean }> => {
    const info = await api.emetReplLspStart(sessionId);
    if (!info.ok || !info.server_id || !info.doc_uri) {
      return { uri: info.doc_uri ?? "", ready: false };
    }
    serverId = info.server_id;
    const activeServerId = serverId;
    const unMsg = await listen<string>(`lsp-${activeServerId}`, (ev) => {
      if (serverId !== activeServerId) return;
      let msg: {
        id?: number;
        method?: string;
        result?: unknown;
        error?: unknown;
        params?: { uri?: string; diagnostics?: ReplDiagnostic[] };
      };
      try {
        msg = JSON.parse(ev.payload);
      } catch {
        return;
      }
      if (msg.id !== undefined && !msg.method) {
        const entry = pending.get(msg.id);
        if (!entry) return;
        clearTimeout(entry.timer);
        pending.delete(msg.id);
        if (msg.error) entry.reject(msg.error);
        else entry.resolve(msg.result);
      } else if (msg.method === "textDocument/publishDiagnostics" && msg.params?.uri) {
        const incomingUri = msg.params.uri;
        const diags = Array.isArray(msg.params.diagnostics) ? msg.params.diagnostics : [];
        for (const h of diagHandlers) h(incomingUri, diags);
      } else if (msg.id !== undefined && msg.method) {
        void send({ id: msg.id, result: null }).catch(() => {});
      }
    });
    const unExit = await listen(`lsp-${activeServerId}-exit`, () => {
      if (serverId !== activeServerId) return;
      cleanupListeners();
      serverId = "";
    });
    unlisten.push(unMsg, unExit);
    try {
      await request(
        "initialize",
        {
          processId: null,
          rootUri: info.root_uri,
          workspaceFolders: [{ uri: info.root_uri, name: "emet-repl-lsp" }],
          capabilities: {
            general: { positionEncodings: ["utf-16"] },
            textDocument: {
              synchronization: { didSave: false, dynamicRegistration: false },
              publishDiagnostics: {},
              hover: { contentFormat: ["plaintext", "markdown"] },
              completion: { completionItem: { snippetSupport: false } },
            },
          },
        },
        5000,
      );
      if (serverId !== activeServerId) {
        return { uri: info.doc_uri, ready: false };
      }
      await send({ method: "initialized", params: {} });
      ready = true;
      return { uri: info.doc_uri, ready: true };
    } catch {
      cleanupListeners();
      const toStop = serverId;
      serverId = "";
      if (toStop) await api.lspStop(toStop).catch(() => {});
      return { uri: info.doc_uri, ready: false };
    }
  };

  const sync = (uri: string, version: number, text: string) => {
    if (!ready || !serverId || !uri) return;
    if (!openedUris.has(uri)) {
      openedUris.add(uri);
      void send({
        method: "textDocument/didOpen",
        params: {
          textDocument: { uri, languageId: "emet", version, text },
        },
      }).catch(() => {});
    } else {
      void send({
        method: "textDocument/didChange",
        params: {
          textDocument: { uri, version },
          contentChanges: [{ text }],
        },
      }).catch(() => {});
    }
  };

  const complete = async (uri: string, pos: { line: number; character: number }): Promise<ReplCompletionItem[]> => {
    if (!ready || !serverId) return [];
    const res = await request<unknown>("textDocument/completion", {
      textDocument: { uri },
      position: pos,
    });
    const list = Array.isArray(res)
      ? res
      : res && typeof res === "object" && Array.isArray((res as { items?: unknown }).items)
        ? (res as { items: unknown[] }).items
        : [];
    const out: ReplCompletionItem[] = [];
    for (const raw of list) {
      if (!raw || typeof raw !== "object") continue;
      const item = raw as { label?: unknown; kind?: unknown; detail?: unknown };
      if (typeof item.label !== "string" || !item.label) continue;
      out.push({
        label: item.label,
        ...(typeof item.kind === "number" ? { kind: item.kind } : {}),
        ...(typeof item.detail === "string" && item.detail ? { detail: item.detail } : {}),
        source: "lsp",
      });
    }
    return out;
  };

  const hover = async (uri: string, pos: { line: number; character: number }): Promise<string | null> => {
    if (!ready || !serverId) return null;
    const res = await request<unknown>("textDocument/hover", {
      textDocument: { uri },
      position: pos,
    });
    return extractHoverText(res);
  };

  const close = async (uri: string) => {
    const activeServerId = serverId;
    if (ready && activeServerId && uri && openedUris.has(uri)) {
      openedUris.delete(uri);
      await send({
        method: "textDocument/didClose",
        params: { textDocument: { uri } },
      }).catch(() => {});
    }
    cleanupListeners();
    serverId = "";
    if (activeServerId) {
      await api.lspStop(activeServerId).catch(() => {});
    }
  };

  const onDiagnostics = (handler: (uri: string, diagnostics: ReplDiagnostic[]) => void) => {
    diagHandlers.add(handler);
    return () => {
      diagHandlers.delete(handler);
    };
  };

  return { start, sync, complete, hover, close, onDiagnostics };
};

const syncMirrorBoxStyle = (inputEl: HTMLTextAreaElement, mirrorEl: HTMLElement) => {
  const cs = getComputedStyle(inputEl);
  Object.assign(mirrorEl.style, {
    width: `${inputEl.clientWidth}px`,
    font: cs.font,
    lineHeight: cs.lineHeight,
    letterSpacing: cs.letterSpacing,
    paddingTop: cs.paddingTop,
    paddingRight: cs.paddingRight,
    paddingBottom: cs.paddingBottom,
    paddingLeft: cs.paddingLeft,
    borderTopWidth: cs.borderTopWidth,
    borderRightWidth: cs.borderRightWidth,
    borderBottomWidth: cs.borderBottomWidth,
    borderLeftWidth: cs.borderLeftWidth,
    tabSize: cs.tabSize,
  });
};

const measureCaretRect = (
  inputEl: HTMLTextAreaElement,
  mirrorEl: HTMLElement,
  offset: number,
): DOMRect => {
  syncMirrorBoxStyle(inputEl, mirrorEl);
  const value = inputEl.value;
  const clamped = Math.max(0, Math.min(offset, value.length));
  mirrorEl.textContent = "";
  mirrorEl.append(document.createTextNode(value.slice(0, clamped)));
  const marker = document.createElement("span");
  marker.textContent = "\u200b";
  mirrorEl.append(marker);
  mirrorEl.append(document.createTextNode(value.slice(clamped)));

  const inputRect = inputEl.getBoundingClientRect();
  const mirrorRect = mirrorEl.getBoundingClientRect();
  const markerRect = marker.getBoundingClientRect();
  const lineH = parseFloat(getComputedStyle(inputEl).lineHeight) || 18;
  const left = inputRect.left + (markerRect.left - mirrorRect.left) - inputEl.scrollLeft;
  const top = inputRect.top + (markerRect.top - mirrorRect.top) - inputEl.scrollTop;
  return new DOMRect(left, top, Math.max(1, markerRect.width), Math.max(lineH, markerRect.height));
};

const offsetFromPointer = (
  inputEl: HTMLTextAreaElement,
  mirrorEl: HTMLElement,
  clientX: number,
  clientY: number,
): number | null => {
  const inputRect = inputEl.getBoundingClientRect();
  if (
    clientX < inputRect.left ||
    clientX > inputRect.right ||
    clientY < inputRect.top ||
    clientY > inputRect.bottom
  ) {
    return null;
  }
  const value = inputEl.value;
  if (!value) return null;
  syncMirrorBoxStyle(inputEl, mirrorEl);
  const prevTop = mirrorEl.style.top;
  const prevLeft = mirrorEl.style.left;
  mirrorEl.style.left = `${inputRect.left - inputEl.scrollLeft}px`;
  mirrorEl.style.top = `${inputRect.top - inputEl.scrollTop}px`;
  const textNode = document.createTextNode(value);
  mirrorEl.textContent = "";
  mirrorEl.append(textNode);
  try {
    // Use Range.getClientRects() so hit-testing works even when .er-mirror is
    // visibility: hidden / pointer-events: none in WKWebView.
    const range = document.createRange();
    let bestOffset: number | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < value.length; ) {
      const cp = value.codePointAt(i) ?? 0;
      const step = cp > 0xffff ? 2 : 1;
      const ch = value.slice(i, i + step);
      if (ch !== "\n") {
        range.setStart(textNode, i);
        range.setEnd(textNode, i + step);
        const rects = range.getClientRects();
        for (let r = 0; r < rects.length; r++) {
          const rect = rects[r];
          if (rect.width === 0 && rect.height === 0) continue;
          if (clientY >= rect.top - 2 && clientY <= rect.bottom + 2) {
            if (clientX >= rect.left && clientX <= rect.right) {
              return i;
            }
            const dx = clientX < rect.left ? rect.left - clientX : clientX - rect.right;
            if (dx <= 6 && dx < bestDist) {
              bestDist = dx;
              bestOffset = i;
            }
          }
        }
      }
      i += step;
    }
    return bestOffset;
  } finally {
    mirrorEl.style.top = prevTop;
    mirrorEl.style.left = prevLeft;
  }
};

const promptGutterText = (text: string, continuing: boolean): string => {
  const lines = Math.max(1, text.split("\n").length);
  return Array.from({ length: lines }, (_, i) =>
    i === 0 && !continuing ? "emet>" : "....>",
  ).join("\n");
};

export const emetReplView = (_ctx: Ctx): HTMLElement => {
  if (rootEl) return rootEl;

  const el = document.createElement("div");
  el.className = "emet-repl";
  el.innerHTML = `
    <div class="er-head">
      <span class="er-versions" data-er-versions>読み込み中…</span>
      <span class="grow"></span>
      <button type="button" class="btn small" data-er-retry hidden>再試行</button>
      <button type="button" class="btn small" data-er-reset>リセット</button>
    </div>
    <div class="er-log" data-er-log></div>
    <div class="er-unavailable" data-er-unavailable hidden></div>
    <div class="er-input-row">
      <pre class="er-prompt" data-er-prompt>emet&gt;</pre>
      <div class="er-input-wrap" data-er-input-wrap>
        <pre class="er-highlight" data-er-highlight aria-hidden="true"></pre>
        <textarea class="er-input" data-er-input rows="1" spellcheck="false" autocomplete="off" aria-autocomplete="list" aria-controls="er-complete-list" aria-expanded="false" placeholder="Emet の式や定義を入力して Enter（改行は Shift+Enter、補完は Ctrl+Space、取消は Ctrl+C）"></textarea>
      </div>
    </div>
  `;
  rootEl = el;

  const versionsEl = el.querySelector<HTMLElement>("[data-er-versions]")!;
  const retryBtn = el.querySelector<HTMLButtonElement>("[data-er-retry]")!;
  const resetBtn = el.querySelector<HTMLButtonElement>("[data-er-reset]")!;
  const logEl = el.querySelector<HTMLElement>("[data-er-log]")!;
  const unavailableEl = el.querySelector<HTMLElement>("[data-er-unavailable]")!;
  const promptEl = el.querySelector<HTMLElement>("[data-er-prompt]")!;
  const inputWrapEl = el.querySelector<HTMLElement>("[data-er-input-wrap]")!;
  const highlightEl = el.querySelector<HTMLElement>("[data-er-highlight]")!;
  const inputEl = el.querySelector<HTMLTextAreaElement>("[data-er-input]")!;

  const mirrorEl = document.createElement("div");
  mirrorEl.className = "er-mirror";
  mirrorEl.setAttribute("aria-hidden", "true");
  document.body.append(mirrorEl);

  const popupEl = document.createElement("div");
  popupEl.className = "ed-popup er-complete";
  popupEl.id = "er-complete-list";
  popupEl.setAttribute("role", "listbox");
  popupEl.setAttribute("aria-label", "補完候補");
  popupEl.hidden = true;
  document.body.append(popupEl);

  const hoverEl = document.createElement("div");
  hoverEl.className = "ed-popup editor-hover er-hover";
  hoverEl.hidden = true;
  const hoverContentEl = document.createElement("div");
  hoverContentEl.className = "editor-hover-content";
  hoverEl.append(hoverContentEl);
  document.body.append(hoverEl);

  let composing = false;
  let renderedHistoryCount = 0;
  let inlineDiagnostics: ReplDiagnostic[] = [];

  let popupItems: ReplCompletionItem[] = [];
  let popupIndex = 0;
  let popupFrom = 0;
  let disposePopupDismiss: (() => void) | null = null;
  let disposeHoverDismiss: (() => void) | null = null;
  let hoverTimer: ReturnType<typeof setTimeout> | null = null;

  const isPopupOpen = () => !popupEl.hidden && popupItems.length > 0;

  const closePopup = () => {
    disposePopupDismiss?.();
    disposePopupDismiss = null;
    popupItems = [];
    popupIndex = 0;
    popupEl.hidden = true;
    popupEl.innerHTML = "";
    inputEl.setAttribute("aria-expanded", "false");
    inputEl.removeAttribute("aria-activedescendant");
  };

  const closeHover = () => {
    if (hoverTimer !== null) {
      clearTimeout(hoverTimer);
      hoverTimer = null;
    }
    disposeHoverDismiss?.();
    disposeHoverDismiss = null;
    hoverEl.hidden = true;
    hoverContentEl.innerHTML = "";
  };

  const renderPopupSelection = () => {
    const options = popupEl.querySelectorAll<HTMLElement>("[role='option']");
    options.forEach((opt, idx) => {
      const selected = idx === popupIndex;
      opt.setAttribute("aria-selected", selected ? "true" : "false");
      if (selected) {
        inputEl.setAttribute("aria-activedescendant", opt.id);
        opt.scrollIntoView?.({ block: "nearest" });
      }
    });
  };

  const acceptPopupItem = (index: number) => {
    const item = popupItems[index];
    if (!item) return;
    const caret = inputEl.selectionEnd ?? inputEl.value.length;
    const start = Math.max(0, Math.min(popupFrom, caret));
    const nextValue = `${inputEl.value.slice(0, start)}${item.label}${inputEl.value.slice(caret)}`;
    const nextCaret = start + item.label.length;
    closePopup();
    inputEl.value = nextValue;
    inputEl.setSelectionRange(nextCaret, nextCaret);
    ctrl.setInput(nextValue);
    inputEl.rows = Math.max(1, nextValue.split("\n").length);
    promptEl.textContent = promptGutterText(nextValue, ctrl.state().continuing);
    inlineDiagnostics = [];
    syncReplOverlay(inputEl, highlightEl, inlineDiagnostics);
    lsp.sync(ctrl.state().declarations, nextValue);
    lsp.setSelection();
    inputEl.focus({ preventScroll: true });
  };

  const showPopup = (items: ReplCompletionItem[], from: number) => {
    if (composing || items.length === 0) {
      closePopup();
      return;
    }
    popupItems = items;
    popupIndex = 0;
    popupFrom = from;
    popupEl.innerHTML = items
      .map((item, idx) => {
        const meta =
          item.detail ?? (item.source === "keyword" ? "keyword" : item.source === "local" ? "local" : "");
        return `<div class="er-complete-item" role="option" id="er-complete-opt-${idx}" aria-selected="${idx === 0 ? "true" : "false"}" data-idx="${idx}"><span>${esc(item.label)}</span>${meta ? `<small>${esc(meta)}</small>` : ""}</div>`;
      })
      .join("");
    popupEl.hidden = false;
    inputEl.setAttribute("aria-expanded", "true");
    const caretRect = measureCaretRect(inputEl, mirrorEl, inputEl.selectionEnd ?? inputEl.value.length);
    placePopup(popupEl, caretRect, false);
    renderPopupSelection();
    if (!disposePopupDismiss) {
      disposePopupDismiss = dismissOnOutside({
        inside: [popupEl],
        anchor: inputWrapEl,
        onDismiss: () => closePopup(),
      });
    }
  };

  const showHover = (content: string | null, caretOffset: number) => {
    if (composing || !content || !content.trim()) {
      closeHover();
      return;
    }
    hoverContentEl.innerHTML = formatHoverHtml(content, highlightEmetHtml);
    hoverEl.hidden = false;
    const rect = measureCaretRect(inputEl, mirrorEl, caretOffset);
    placePopup(hoverEl, rect, false);
    if (!disposeHoverDismiss) {
      disposeHoverDismiss = dismissOnOutside({
        inside: [hoverEl],
        anchor: inputWrapEl,
        onDismiss: () => closeHover(),
      });
    }
  };

  const lsp = createReplLspSession(createTauriReplLspBridge(), {
    isComposing: () => composing,
    onDiagnostics: (diags) => {
      inlineDiagnostics = diags;
      syncReplOverlay(inputEl, highlightEl, inlineDiagnostics);
    },
  });

  popupEl.addEventListener("mousedown", (e) => {
    e.preventDefault();
    const opt = (e.target as HTMLElement).closest<HTMLElement>("[data-idx]");
    if (!opt) return;
    const idx = Number(opt.dataset.idx);
    if (Number.isInteger(idx)) acceptPopupItem(idx);
  });

  const render = () => {
    const s = ctrl.state();
    if (s.status === "loading") {
      versionsEl.textContent = "GolemPrelude を読み込んでいます…";
      retryBtn.hidden = true;
      unavailableEl.hidden = true;
      inputEl.disabled = true;
      closePopup();
      closeHover();
    } else if (s.status === "unavailable") {
      versionsEl.textContent = s.golemVersion
        ? `${s.golemVersion}（利用不可）`
        : "Emet REPL を利用できません";
      retryBtn.hidden = false;
      unavailableEl.hidden = false;
      unavailableEl.textContent = s.unavailableReason ?? "error[A19046]: Emet REPL を始められませんでした。「再試行」を押してください";
      inputEl.disabled = true;
      closePopup();
      closeHover();
    } else {
      versionsEl.textContent = `${s.golemVersion} / ${s.preludeVersion}`;
      retryBtn.hidden = true;
      unavailableEl.hidden = true;
      inputEl.disabled = s.busy;
    }

    if (s.history.length < renderedHistoryCount) {
      logEl.innerHTML = "";
      renderedHistoryCount = 0;
    }
    if (s.history.length > renderedHistoryCount) {
      const added = s.history
        .slice(renderedHistoryCount)
        .map(formatHistoryEntry)
        .join("");
      logEl.insertAdjacentHTML("beforeend", added);
      renderedHistoryCount = s.history.length;
      logEl.scrollTop = logEl.scrollHeight;
    }

    if (inputEl.value !== s.input) {
      inputEl.value = s.input;
      const end = inputEl.value.length;
      inputEl.setSelectionRange(end, end);
      inlineDiagnostics = [];
      lsp.sync(s.declarations, inputEl.value);
      lsp.setSelection();
    }
    inputEl.rows = Math.max(1, inputEl.value.split("\n").length);
    promptEl.textContent = promptGutterText(inputEl.value, s.continuing);
    syncReplOverlay(inputEl, highlightEl, inlineDiagnostics);
    if (s.status === "ready" && !s.busy && document.activeElement !== inputEl && el.isConnected) {
      inputEl.focus({ preventScroll: true });
    }
  };

  const ctrl = createEmetReplController(defaultBridge, "default", render);

  const requestCompletionAtCaret = (explicit: boolean) => {
    if (composing || ctrl.state().status !== "ready" || ctrl.state().busy) return;
    const caret = inputEl.selectionEnd ?? inputEl.value.length;
    lsp.requestCompletion(ctrl.state().declarations, inputEl.value, caret, explicit, (items, from) => {
      showPopup(items, from);
    });
  };

  const requestHoverAtOffset = (offset: number, delayMs: number) => {
    if (composing || ctrl.state().status !== "ready" || ctrl.state().busy) return;
    const { prefix } = completionPrefixAt(inputEl.value, offset);
    if (!prefix && !/[A-Za-z0-9_']/.test(inputEl.value[offset] ?? "")) {
      closeHover();
      return;
    }
    lsp.requestHover(ctrl.state().declarations, inputEl.value, offset, delayMs, (content) => {
      showHover(content, offset);
    });
  };

  inputEl.addEventListener("compositionstart", () => {
    composing = true;
    closePopup();
    closeHover();
  });
  inputEl.addEventListener("compositionend", () => {
    composing = false;
    inlineDiagnostics = [];
    syncReplOverlay(inputEl, highlightEl, inlineDiagnostics);
    lsp.sync(ctrl.state().declarations, inputEl.value);
    lsp.setSelection();
  });
  inputEl.addEventListener("input", () => {
    ctrl.setInput(inputEl.value);
    inputEl.rows = Math.max(1, inputEl.value.split("\n").length);
    promptEl.textContent = promptGutterText(inputEl.value, ctrl.state().continuing);
    inlineDiagnostics = [];
    syncReplOverlay(inputEl, highlightEl, inlineDiagnostics);
    closeHover();
    lsp.sync(ctrl.state().declarations, inputEl.value);
    lsp.setSelection();
    if (composing) return;
    const caret = inputEl.selectionEnd ?? inputEl.value.length;
    if (shouldAutoTriggerCompletion(inputEl.value, caret)) {
      requestCompletionAtCaret(false);
    } else if (isPopupOpen()) {
      closePopup();
    }
  });
  inputEl.addEventListener("selectionchange", () => {
    lsp.setSelection();
  });
  document.addEventListener("selectionchange", () => {
    if (document.activeElement === inputEl) lsp.setSelection();
  });
  inputEl.addEventListener("click", () => {
    lsp.setSelection();
  });
  inputEl.addEventListener("scroll", () => {
    syncReplScroll(inputEl, highlightEl);
    if (isPopupOpen()) {
      placePopup(popupEl, measureCaretRect(inputEl, mirrorEl, inputEl.selectionEnd ?? inputEl.value.length), false);
    }
  });
  inputEl.addEventListener("mousemove", (e) => {
    if (composing || isPopupOpen()) return;
    if (hoverTimer !== null) clearTimeout(hoverTimer);
    const { clientX, clientY } = e;
    hoverTimer = setTimeout(() => {
      hoverTimer = null;
      const offset = offsetFromPointer(inputEl, mirrorEl, clientX, clientY);
      if (offset === null) return;
      requestHoverAtOffset(offset, 0);
    }, REPL_HOVER_DELAY);
  });
  inputEl.addEventListener("mouseleave", () => {
    if (hoverTimer !== null) {
      clearTimeout(hoverTimer);
      hoverTimer = null;
    }
  });
  inputEl.addEventListener("keydown", (e) => {
    if (isComposingKeyEvent(e, composing)) return;
    const action = classifyReplKey(e, composing, isPopupOpen(), (dir) => {
      const start = inputEl.selectionStart ?? 0;
      const end = inputEl.selectionEnd ?? 0;
      return shouldNavigateHistory(dir, inputEl.value, start, end);
    });
    if (action === "popup-trigger") {
      e.preventDefault();
      closeHover();
      requestCompletionAtCaret(true);
      return;
    }
    if (action === "hover-trigger") {
      e.preventDefault();
      requestHoverAtOffset(inputEl.selectionEnd ?? inputEl.value.length, 0);
      return;
    }
    if (action === "popup-up") {
      e.preventDefault();
      popupIndex = (popupIndex + popupItems.length - 1) % popupItems.length;
      renderPopupSelection();
      return;
    }
    if (action === "popup-down") {
      e.preventDefault();
      popupIndex = (popupIndex + 1) % popupItems.length;
      renderPopupSelection();
      return;
    }
    if (action === "popup-accept") {
      e.preventDefault();
      acceptPopupItem(popupIndex);
      return;
    }
    if (action === "popup-close-newline") {
      closePopup();
      return;
    }
    if (action === "popup-close") {
      e.preventDefault();
      closePopup();
      return;
    }
    if (action === "cancel") {
      e.preventDefault();
      closePopup();
      closeHover();
      ctrl.cancel();
      return;
    }
    if (action === "submit") {
      e.preventDefault();
      closeHover();
      void ctrl.submit(inputEl.value);
      return;
    }
    if (action === "history-up" || action === "history-down") {
      if (ctrl.navigateHistory(action === "history-up" ? "up" : "down")) {
        e.preventDefault();
      }
    }
  });

  retryBtn.addEventListener("click", () => {
    closePopup();
    closeHover();
    void lsp.reset(makeReplLspSessionId());
    void ctrl.start();
  });
  resetBtn.addEventListener("click", () => {
    closePopup();
    closeHover();
    inlineDiagnostics = [];
    void lsp.reset(makeReplLspSessionId());
    void ctrl.reset();
  });
  window.addEventListener("beforeunload", () => {
    closePopup();
    closeHover();
    void lsp.close();
  });

  void lsp.start(makeReplLspSessionId());
  void ctrl.start();
  return el;
};
