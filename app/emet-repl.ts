// Emet REPL in the bottom panel (docs/adr/0068).
// Kept mounted across tab switches and panel close/reopen; closed when the window closes.
import { api, type EmetReplRequest, type EmetReplResponse, type EmetReplStartStatus } from "./api.ts";
import type { Ctx } from "./ctx.ts";
import { esc } from "./esc.ts";
import { highlightTextLines, renderSpans } from "./lsp/symbol-hover.ts";

export type { EmetReplRequest, EmetReplResponse, EmetReplStartStatus };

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
      unavailableReason = res.error ?? "Emet REPL を開始できませんでした";
    }
    notify();
  };

  const start = async () => {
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
      if (res.kind === "Continue") {
        continuing = true;
        input = current.endsWith("\n") ? current : `${current}\n`;
      } else if (res.kind === "Value" || res.kind === "Diagnostic") {
        continuing = false;
        history = [...history, { input: current, result: res }];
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
): void => {
  const html = highlightEmetHtml(input.value);
  backdrop.innerHTML = input.value.endsWith("\n") ? `${html} ` : html;
  syncReplScroll(input, backdrop);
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
      <div class="er-input-wrap">
        <pre class="er-highlight" data-er-highlight aria-hidden="true"></pre>
        <textarea class="er-input" data-er-input rows="1" spellcheck="false" autocomplete="off" placeholder="Emet の式や定義を入力して Enter（改行は Shift+Enter、取消は Ctrl+C）"></textarea>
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
  const highlightEl = el.querySelector<HTMLElement>("[data-er-highlight]")!;
  const inputEl = el.querySelector<HTMLTextAreaElement>("[data-er-input]")!;

  let composing = false;
  let renderedHistoryCount = 0;

  const render = () => {
    const s = ctrl.state();
    if (s.status === "loading") {
      versionsEl.textContent = "GolemPrelude を読み込んでいます…";
      retryBtn.hidden = true;
      unavailableEl.hidden = true;
      inputEl.disabled = true;
    } else if (s.status === "unavailable") {
      versionsEl.textContent = s.golemVersion
        ? `${s.golemVersion}（利用不可）`
        : "Emet REPL を利用できません";
      retryBtn.hidden = false;
      unavailableEl.hidden = false;
      unavailableEl.textContent = s.unavailableReason ?? "評価器を利用できません";
      inputEl.disabled = true;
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
    }
    inputEl.rows = Math.max(1, inputEl.value.split("\n").length);
    promptEl.textContent = promptGutterText(inputEl.value, s.continuing);
    syncReplOverlay(inputEl, highlightEl);
    if (s.status === "ready" && !s.busy && document.activeElement !== inputEl && el.isConnected) {
      inputEl.focus({ preventScroll: true });
    }
  };

  const ctrl = createEmetReplController(defaultBridge, "default", render);

  inputEl.addEventListener("compositionstart", () => {
    composing = true;
  });
  inputEl.addEventListener("compositionend", () => {
    composing = false;
    syncReplOverlay(inputEl, highlightEl);
  });
  inputEl.addEventListener("input", () => {
    ctrl.setInput(inputEl.value);
    inputEl.rows = Math.max(1, inputEl.value.split("\n").length);
    promptEl.textContent = promptGutterText(inputEl.value, ctrl.state().continuing);
    syncReplOverlay(inputEl, highlightEl);
  });
  inputEl.addEventListener("scroll", () => {
    syncReplScroll(inputEl, highlightEl);
  });
  inputEl.addEventListener("keydown", (e) => {
    if (isComposingKeyEvent(e, composing)) return;
    if (e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "c" || e.key === "C")) {
      e.preventDefault();
      ctrl.cancel();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      void ctrl.submit(inputEl.value);
      return;
    }
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const start = inputEl.selectionStart ?? 0;
      const end = inputEl.selectionEnd ?? 0;
      if (shouldNavigateHistory(e.key, inputEl.value, start, end)) {
        if (ctrl.navigateHistory(e.key === "ArrowUp" ? "up" : "down")) {
          e.preventDefault();
        }
      }
    }
  });

  retryBtn.addEventListener("click", () => void ctrl.start());
  resetBtn.addEventListener("click", () => void ctrl.reset());

  void ctrl.start();
  return el;
};
