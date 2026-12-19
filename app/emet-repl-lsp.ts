// Pure LSP virtual document sync, UTF-16 offset mapping, stale-response gating,
// completion filtering, fallback keywords, and key routing for Emet REPL (docs/adr/0316).
import { EMET_KEYWORD_LIST } from "./ed/lang.ts";
import { esc } from "./esc.ts";

export const REPL_INTERNAL_BINDING = "__aleph_repl_input__";
export const REPL_INTERNAL_SIGNATURE = "__aleph_repl_input__ :: _";
export const REPL_INTERNAL_PREFIX = "__aleph_repl_input__ = ";
export const REPL_COMPLETE_DELAY = 120;
export const REPL_LSP_DEBOUNCE = 120;
export const REPL_LSP_SYNC_SETTLE = 160;
export const REPL_HOVER_DELAY = 350;

export type ReplVirtualDoc = {
  /** Virtual document text (accepted declarations + blank separator + input). */
  text: string;
  /** 0-based line where input line 0 begins inside the virtual document. */
  inputStartLine: number;
  /** UTF-16 length of the prefix added to input line 0 (0 when unwrapped). */
  firstLinePrefixLen: number;
  /** Internal binding name to hide from completion items, if wrapped. */
  internalName: string | null;
};

export type Utf16Pos = { line: number; character: number };
export type Utf16Range = { start: Utf16Pos; end: Utf16Pos };

export type ReplCompletionItem = {
  label: string;
  kind?: number;
  detail?: string;
  source: "lsp" | "keyword" | "local";
};

export type ReplDiagnostic = {
  range: Utf16Range;
  severity: number;
  message: string;
  code?: string;
};

export type ReplRequestStamp = {
  sessionEpoch: number;
  revision: number;
  selectionSeq: number;
  requestSeq: number;
};

export type ReplLspBridge = {
  start: (sessionId: string) => Promise<{ uri: string; ready: boolean }>;
  sync: (uri: string, version: number, text: string) => void;
  complete: (uri: string, pos: Utf16Pos) => Promise<ReplCompletionItem[]>;
  hover: (uri: string, pos: Utf16Pos) => Promise<string | null>;
  close: (uri: string) => Promise<void>;
  onDiagnostics: (handler: (uri: string, diagnostics: ReplDiagnostic[]) => void) => () => void;
};

export type ReplKeyInput = {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
};

export type ReplKeyAction =
  | "ignore"
  | "popup-up"
  | "popup-down"
  | "popup-accept"
  | "popup-close-newline"
  | "popup-close"
  | "popup-trigger"
  | "hover-trigger"
  | "cancel"
  | "submit"
  | "history-up"
  | "history-down";

const normalizeLf = (text: string): string => text.replace(/\r\n/g, "\n");

const DECL_START_RE =
  /^(?:pub|inline|block|filter|fn|import|data|newtype|type|class|instance|default|effect|module|where)\b/;

const IDENT_CHAR_RE = /[A-Za-z0-9_']/;

const KEYWORD_SET = new Set<string>(EMET_KEYWORD_LIST);

const hasTopLevelDeclSyntax = (line: string): boolean => {
  let depth = 0;
  let quote: string | null = null;
  let hasLet = false;
  let hasIn = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const next = line[i + 1] ?? "";
    if (quote) {
      if (ch === "\\") {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "-" && next === "-") break;
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") {
      depth += 1;
      continue;
    }
    if (ch === ")" || ch === "]" || ch === "}") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth !== 0) continue;
    if (ch === ":" && next === ":") return true;
    if (ch === "=") {
      const prev = line[i - 1] ?? "";
      const isOperator =
        next === "=" ||
        next === ">" ||
        prev === "=" ||
        prev === "/" ||
        prev === "<" ||
        prev === ">" ||
        prev === ":" ||
        prev === "!";
      if (!isOperator) {
        // Track `let ... = ... in ...` expressions so they still wrap cleanly.
        const before = line.slice(0, i);
        const after = line.slice(i + 1);
        hasLet = /\blet\b/.test(before);
        hasIn = /\bin\b/.test(after);
        if (!(hasLet && hasIn)) return true;
      } else {
        i += next === "=" || next === ">" ? 1 : 0;
      }
    }
  }
  return false;
};

/** Returns true when `input` looks like a bare expression that benefits from wrapping. */
export const shouldWrapExpression = (input: string): boolean => {
  const normalized = normalizeLf(input);
  if (!normalized.trim()) return false;
  const lines = normalized.split("\n");
  let sawCode = false;
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("--")) continue;
    sawCode = true;
    const isTopLevel = !/^\s/.test(raw);
    if (isTopLevel && DECL_START_RE.test(trimmed)) return false;
    if (isTopLevel && hasTopLevelDeclSyntax(raw)) return false;
  }
  return sawCode;
};

export const buildReplVirtualDoc = (
  declarations: readonly string[],
  input: string,
): ReplVirtualDoc => {
  const normalizedInput = normalizeLf(input);
  const nonEmptyDecls = declarations
    .map(normalizeLf)
    .filter((d) => d.trim().length > 0);
  const wrap = shouldWrapExpression(normalizedInput);
  const sigHeader = wrap ? `${REPL_INTERNAL_SIGNATURE}\n` : "";
  const prefix = wrap ? REPL_INTERNAL_PREFIX : "";
  const lineOffset = wrap ? 1 : 0;
  if (nonEmptyDecls.length === 0) {
    return {
      text: `${sigHeader}${prefix}${normalizedInput}`,
      inputStartLine: lineOffset,
      firstLinePrefixLen: prefix.length,
      internalName: wrap ? REPL_INTERNAL_BINDING : null,
    };
  }
  const prelude = nonEmptyDecls.join("\n\n");
  const inputStartLine = prelude.split("\n").length + 1 + lineOffset;
  return {
    text: `${prelude}\n\n${sigHeader}${prefix}${normalizedInput}`,
    inputStartLine,
    firstLinePrefixLen: prefix.length,
    internalName: wrap ? REPL_INTERNAL_BINDING : null,
  };
};

/** Converts a UTF-16 offset in `text` to a 0-based `{ line, character }` position. */
export const offsetToPos = (text: string, offset: number): Utf16Pos => {
  const normalized = normalizeLf(text);
  const clamped = Math.max(0, Math.min(offset, normalized.length));
  let line = 0;
  let lineStart = 0;
  for (let i = 0; i < clamped; i++) {
    if (normalized.charCodeAt(i) === 10) {
      line += 1;
      lineStart = i + 1;
    }
  }
  return { line, character: clamped - lineStart };
};

/** Converts a 0-based UTF-16 `{ line, character }` position back to an offset, or null if out of bounds. */
export const posToOffset = (text: string, pos: Utf16Pos): number | null => {
  if (!Number.isInteger(pos.line) || !Number.isInteger(pos.character)) return null;
  if (pos.line < 0 || pos.character < 0) return null;
  const lines = normalizeLf(text).split("\n");
  if (pos.line >= lines.length) return null;
  const lineLen = lines[pos.line].length;
  if (pos.character > lineLen) return null;
  let offset = 0;
  for (let i = 0; i < pos.line; i++) {
    offset += lines[i].length + 1;
  }
  return offset + pos.character;
};

export const inputToVirtualPos = (
  doc: ReplVirtualDoc,
  input: string,
  pos: Utf16Pos,
): Utf16Pos | null => {
  if (!Number.isInteger(pos.line) || !Number.isInteger(pos.character)) return null;
  if (pos.line < 0 || pos.character < 0) return null;
  const lines = normalizeLf(input).split("\n");
  if (pos.line >= lines.length) return null;
  if (pos.character > lines[pos.line].length) return null;
  return {
    line: doc.inputStartLine + pos.line,
    character: pos.line === 0 ? doc.firstLinePrefixLen + pos.character : pos.character,
  };
};

export const virtualToInputPos = (
  doc: ReplVirtualDoc,
  input: string,
  pos: Utf16Pos,
): Utf16Pos | null => {
  if (!Number.isInteger(pos.line) || !Number.isInteger(pos.character)) return null;
  if (pos.line < doc.inputStartLine) return null;
  const inputLine = pos.line - doc.inputStartLine;
  const lines = normalizeLf(input).split("\n");
  if (inputLine >= lines.length) return null;
  let character = pos.character;
  if (inputLine === 0) {
    if (character < doc.firstLinePrefixLen) return null;
    character -= doc.firstLinePrefixLen;
  }
  if (character < 0 || character > lines[inputLine].length) return null;
  return { line: inputLine, character };
};

export const virtualToInputRange = (
  doc: ReplVirtualDoc,
  input: string,
  range: Utf16Range,
): Utf16Range | null => {
  const start = virtualToInputPos(doc, input, range.start);
  const end = virtualToInputPos(doc, input, range.end);
  if (!start || !end) return null;
  if (end.line < start.line || (end.line === start.line && end.character < start.character)) {
    return null;
  }
  return { start, end };
};

export const isStampCurrent = (
  stamp: ReplRequestStamp,
  current: ReplRequestStamp,
  composing: boolean,
): boolean =>
  !composing &&
  stamp.sessionEpoch === current.sessionEpoch &&
  stamp.revision === current.revision &&
  stamp.selectionSeq === current.selectionSeq &&
  stamp.requestSeq === current.requestSeq;

export const completionPrefixAt = (
  input: string,
  offset: number,
): { from: number; prefix: string } => {
  const clamped = Math.max(0, Math.min(offset, input.length));
  let from = clamped;
  while (from > 0 && IDENT_CHAR_RE.test(input[from - 1])) {
    from -= 1;
  }
  return { from, prefix: input.slice(from, clamped) };
};

export const shouldAutoTriggerCompletion = (input: string, offset: number): boolean => {
  const clamped = Math.max(0, Math.min(offset, input.length));
  if (clamped === 0) return false;
  const prev = input[clamped - 1];
  if (IDENT_CHAR_RE.test(prev) || prev === ".") return true;
  if (prev === ":" && clamped >= 2 && input[clamped - 2] === ":") return true;
  return false;
};

/** Filters completion items, always excluding the internal wrapper binding (I4). */
export const filterReplCompletions = (
  items: readonly ReplCompletionItem[],
  prefix: string,
  internalNames?: readonly (string | null | undefined)[],
): ReplCompletionItem[] => {
  const blocked = new Set<string>([REPL_INTERNAL_BINDING]);
  if (internalNames) {
    for (const name of internalNames) {
      if (name) blocked.add(name);
    }
  }
  const seen = new Set<string>();
  const out: ReplCompletionItem[] = [];
  for (const item of items) {
    const label = item.label;
    if (!label || blocked.has(label) || seen.has(label)) continue;
    if (prefix && !label.startsWith(prefix)) continue;
    seen.add(label);
    out.push(item);
  }
  return out;
};

/** Extracts user-declared identifiers from accepted REPL declarations for fallback completion. */
export const extractDeclaredNames = (declarations: readonly string[]): string[] => {
  const names = new Set<string>();
  for (const decl of declarations) {
    for (const rawLine of normalizeLf(decl).split("\n")) {
      if (/^\s/.test(rawLine)) continue;
      const line = rawLine.trim();
      if (!line || line.startsWith("--") || line.startsWith("import ")) continue;

      const typeLike = line.match(/^(?:pub\s+)?(?:data|newtype|type|class|effect)\s+([A-Z][A-Za-z0-9_']*)/);
      if (typeLike) {
        names.add(typeLike[1]);
        const eqIdx = line.indexOf("=");
        if (eqIdx >= 0 && /^(?:pub\s+)?(?:data|newtype)\b/.test(line)) {
          for (const branch of line.slice(eqIdx + 1).split("|")) {
            const ctor = branch.trim().match(/^([A-Z][A-Za-z0-9_']*)/);
            if (ctor) names.add(ctor[1]);
          }
        }
        continue;
      }

      const binding = line.match(/^(?:(?:pub|inline|lazy|fn)\s+)*([a-z_][A-Za-z0-9_']*)\b/);
      if (binding) {
        const name = binding[1];
        if (!KEYWORD_SET.has(name) && name !== REPL_INTERNAL_BINDING) {
          names.add(name);
        }
      }
    }
  }
  return [...names];
};

export const fallbackCompletions = (
  declarations: readonly string[],
  prefix: string,
): ReplCompletionItem[] => {
  const locals: ReplCompletionItem[] = extractDeclaredNames(declarations).map((label) => ({
    label,
    source: "local",
  }));
  const keywords: ReplCompletionItem[] = EMET_KEYWORD_LIST.map((label) => ({
    label,
    source: "keyword",
  }));
  return filterReplCompletions([...locals, ...keywords], prefix);
};

export const filterReplDiagnostics = (
  expectedUri: string,
  incomingUri: string,
  diagnostics: readonly ReplDiagnostic[],
  doc: ReplVirtualDoc,
  input: string,
): ReplDiagnostic[] => {
  if (!expectedUri || incomingUri !== expectedUri) return [];
  const out: ReplDiagnostic[] = [];
  for (const diag of diagnostics) {
    const mapped = virtualToInputRange(doc, input, diag.range);
    if (!mapped) continue;
    out.push({
      range: mapped,
      severity: diag.severity,
      message: diag.message,
      ...(diag.code !== undefined ? { code: diag.code } : {}),
    });
  }
  return out;
};

/** Renders hover MarkupContent safely with HTML escaping and Emet highlighting for code spans (I8). */
export const formatHoverHtml = (raw: string, highlightFn: (code: string) => string): string => {
  const text = normalizeLf(raw).trim();
  if (!text) return "";
  const fenced = text.match(/^```[A-Za-z0-9_-]*\n([\s\S]*?)\n?```$/);
  if (fenced) {
    return `<pre class="hover-excerpt">${highlightFn(fenced[1])}</pre>`;
  }
  const inlineCode = text.match(/^`([^`]+)`$/);
  if (inlineCode) {
    return `<pre class="hover-excerpt">${highlightFn(inlineCode[1])}</pre>`;
  }
  const parts: string[] = [];
  let cursor = 0;
  const codeRe = /```[A-Za-z0-9_-]*\n([\s\S]*?)\n?```|`([^`\n]+)`/g;
  for (const match of text.matchAll(codeRe)) {
    const idx = match.index ?? 0;
    if (idx > cursor) {
      parts.push(esc(text.slice(cursor, idx)));
    }
    if (match[1] !== undefined) {
      parts.push(`<pre class="hover-excerpt">${highlightFn(match[1])}</pre>`);
    } else if (match[2] !== undefined) {
      parts.push(`<code class="er-hover-code">${highlightFn(match[2])}</code>`);
    }
    cursor = idx + match[0].length;
  }
  if (cursor < text.length) {
    parts.push(esc(text.slice(cursor)));
  }
  return parts.join("");
};

/** Renders highlighted input HTML with inline wavy-underline diagnostic spans, fully escaped (I8). */
export const renderReplHighlightWithDiagnostics = (
  input: string,
  diagnostics: readonly ReplDiagnostic[],
  highlightFn: (text: string) => string,
): string => {
  const normalized = normalizeLf(input);
  if (diagnostics.length === 0) return highlightFn(normalized);
  const ranges = diagnostics
    .map((d) => {
      const from = posToOffset(normalized, d.range.start);
      const to = posToOffset(normalized, d.range.end);
      if (from === null || to === null) return null;
      const start = Math.max(0, Math.min(from, normalized.length));
      const end = Math.max(start, Math.min(to, normalized.length));
      return { start, end, severity: d.severity, message: d.message };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  if (ranges.length === 0) return highlightFn(normalized);

  const chunks: string[] = [];
  let cursor = 0;
  for (const r of ranges) {
    const start = Math.max(cursor, r.start);
    const end = Math.max(start, r.end);
    if (end <= start && r.start < normalized.length) {
      // Zero-width diagnostic: underline at least one code unit if available.
      const fallbackEnd = Math.min(normalized.length, start + 1);
      if (start > cursor) chunks.push(highlightFn(normalized.slice(cursor, start)));
      chunks.push(
        `<span class="er-diag-mark er-diag-sev-${r.severity}" title="${esc(r.message)}">${highlightFn(normalized.slice(start, fallbackEnd))}</span>`,
      );
      cursor = fallbackEnd;
      continue;
    }
    if (end <= start) continue;
    if (start > cursor) chunks.push(highlightFn(normalized.slice(cursor, start)));
    chunks.push(
      `<span class="er-diag-mark er-diag-sev-${r.severity}" title="${esc(r.message)}">${highlightFn(normalized.slice(start, end))}</span>`,
    );
    cursor = end;
  }
  if (cursor < normalized.length) {
    chunks.push(highlightFn(normalized.slice(cursor)));
  }
  return chunks.join("");
};

export const classifyReplKey = (
  e: ReplKeyInput,
  composing: boolean,
  popupOpen: boolean,
  canNavigateHistory: (dir: "ArrowUp" | "ArrowDown") => boolean,
): ReplKeyAction => {
  if (composing || e.isComposing || e.keyCode === 229) return "ignore";
  if (e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "c" || e.key === "C")) {
    return "cancel";
  }
  if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (e.key === " " || e.key === "Space")) {
    return "popup-trigger";
  }
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === "h" || e.key === "H")) {
    return "hover-trigger";
  }
  if (popupOpen) {
    if (e.key === "ArrowUp") return "popup-up";
    if (e.key === "ArrowDown") return "popup-down";
    if (e.key === "Enter" && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
      return "popup-close-newline";
    }
    if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
      return "popup-accept";
    }
    if (e.key === "Tab" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
      return "popup-accept";
    }
    if (e.key === "Escape") return "popup-close";
    return "ignore";
  }
  if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
    return "submit";
  }
  if (e.key === "ArrowUp" && canNavigateHistory("ArrowUp")) return "history-up";
  if (e.key === "ArrowDown" && canNavigateHistory("ArrowDown")) return "history-down";
  return "ignore";
};

export type ReplLspSessionOptions = {
  wait?: (ms: number, run: () => void) => () => void;
  isComposing?: () => boolean;
  debounceMs?: number;
  completeDelayMs?: number;
  syncSettleMs?: number;
  now?: () => number;
  onDiagnostics?: (diagnostics: ReplDiagnostic[]) => void;
};

const defaultWait = (ms: number, run: () => void): (() => void) => {
  const id = setTimeout(run, ms);
  return () => clearTimeout(id);
};

/** Manages one REPL LSP lifecycle with stale-response gating and fallback completion (I1, I3, I4, I8, I9). */
export const createReplLspSession = (
  bridge: ReplLspBridge,
  opts: ReplLspSessionOptions = {},
) => {
  const wait = opts.wait ?? defaultWait;
  const isComposing = opts.isComposing ?? (() => false);
  const debounceMs = opts.debounceMs ?? REPL_LSP_DEBOUNCE;
  const completeDelayMs = opts.completeDelayMs ?? REPL_COMPLETE_DELAY;
  const syncSettleMs = opts.syncSettleMs ?? REPL_LSP_SYNC_SETTLE;
  const now = opts.now ?? (() => Date.now());

  let sessionEpoch = 0;
  let revision = 0;
  let selectionSeq = 0;
  let requestSeq = 0;
  let docVersion = 0;
  let uri = "";
  let ready = false;
  let unlistenDiag: (() => void) | null = null;

  let latestInput = "";
  let latestDoc: ReplVirtualDoc = buildReplVirtualDoc([], "");
  let syncedEpoch = -1;
  let syncedRevision = -1;
  let syncedText: string | null = null;
  let lastSyncAt = 0;

  let cancelSync: (() => void) | null = null;
  let cancelComplete: (() => void) | null = null;
  let cancelHover: (() => void) | null = null;

  const currentStamp = (): ReplRequestStamp => ({
    sessionEpoch,
    revision,
    selectionSeq,
    requestSeq,
  });

  const cancelTimers = () => {
    cancelSync?.();
    cancelSync = null;
    cancelComplete?.();
    cancelComplete = null;
    cancelHover?.();
    cancelHover = null;
  };

  const flushSync = (): number => {
    cancelSync?.();
    cancelSync = null;
    if (!ready || !uri) return 0;
    if (
      syncedEpoch === sessionEpoch &&
      syncedRevision === revision &&
      syncedText === latestDoc.text
    ) {
      const elapsed = lastSyncAt > 0 ? now() - lastSyncAt : syncSettleMs;
      return Math.max(0, syncSettleMs - elapsed);
    }
    docVersion += 1;
    syncedEpoch = sessionEpoch;
    syncedRevision = revision;
    syncedText = latestDoc.text;
    lastSyncAt = now();
    bridge.sync(uri, docVersion, latestDoc.text);
    return syncSettleMs;
  };

  const start = async (sessionId: string): Promise<boolean> => {
    const startEpoch = sessionEpoch;
    try {
      const info = await bridge.start(sessionId);
      if (startEpoch !== sessionEpoch) {
        if (info.uri) await bridge.close(info.uri).catch(() => {});
        return false;
      }
      uri = info.uri;
      ready = info.ready && Boolean(info.uri);
      unlistenDiag?.();
      unlistenDiag = bridge.onDiagnostics((incomingUri, rawDiagnostics) => {
        if (isComposing()) return;
        if (startEpoch !== sessionEpoch) return;
        if (syncedEpoch !== sessionEpoch || syncedRevision !== revision) return;
        const filtered = filterReplDiagnostics(
          uri,
          incomingUri,
          rawDiagnostics,
          latestDoc,
          latestInput,
        );
        if (incomingUri === uri) {
          opts.onDiagnostics?.(filtered);
        }
      });
      if (ready && latestInput.length > 0) {
        flushSync();
      }
      return ready;
    } catch {
      if (startEpoch === sessionEpoch) {
        ready = false;
        uri = "";
      }
      return false;
    }
  };

  const sync = (declarations: readonly string[], input: string) => {
    revision += 1;
    latestInput = input;
    latestDoc = buildReplVirtualDoc(declarations, input);
    cancelSync?.();
    if (!ready || !uri) return;
    const targetEpoch = sessionEpoch;
    const targetRevision = revision;
    cancelSync = wait(debounceMs, () => {
      cancelSync = null;
      if (targetEpoch !== sessionEpoch || targetRevision !== revision) return;
      flushSync();
    });
  };

  const setSelection = () => {
    selectionSeq += 1;
  };

  const requestCompletion = (
    declarations: readonly string[],
    input: string,
    caretOffset: number,
    explicit: boolean,
    onResult: (items: ReplCompletionItem[], from: number) => void,
  ) => {
    if (isComposing()) return;
    cancelComplete?.();
    latestInput = input;
    latestDoc = buildReplVirtualDoc(declarations, input);
    const stamp: ReplRequestStamp = {
      sessionEpoch,
      revision,
      selectionSeq,
      requestSeq: ++requestSeq,
    };
    const { from, prefix } = completionPrefixAt(input, caretOffset);
    const pos = offsetToPos(input, caretOffset);
    const doc = latestDoc;

    cancelComplete = wait(explicit ? 0 : completeDelayMs, () => {
      cancelComplete = null;
      if (!isStampCurrent(stamp, currentStamp(), isComposing())) return;
      if (!ready || !uri) {
        onResult(fallbackCompletions(declarations, prefix), from);
        return;
      }
      const settleMs = flushSync();
      const vpos = inputToVirtualPos(doc, input, pos);
      if (!vpos) {
        onResult(fallbackCompletions(declarations, prefix), from);
        return;
      }
      const runComplete = () => {
        if (!isStampCurrent(stamp, currentStamp(), isComposing())) return;
        void bridge
          .complete(uri, vpos)
          .then((raw) => {
            if (!isStampCurrent(stamp, currentStamp(), isComposing())) return;
            const filtered = filterReplCompletions(raw, prefix, [doc.internalName]);
            onResult(filtered, from);
          })
          .catch(() => {
            if (!isStampCurrent(stamp, currentStamp(), isComposing())) return;
            onResult(fallbackCompletions(declarations, prefix), from);
          });
      };
      if (settleMs > 0) {
        cancelComplete = wait(settleMs, () => {
          cancelComplete = null;
          runComplete();
        });
      } else {
        runComplete();
      }
    });
  };

  const requestHover = (
    declarations: readonly string[],
    input: string,
    caretOffset: number,
    delayMs: number,
    onResult: (content: string | null) => void,
  ) => {
    if (isComposing()) return;
    cancelHover?.();
    latestInput = input;
    latestDoc = buildReplVirtualDoc(declarations, input);
    const stamp: ReplRequestStamp = {
      sessionEpoch,
      revision,
      selectionSeq,
      requestSeq: ++requestSeq,
    };
    const pos = offsetToPos(input, caretOffset);
    const doc = latestDoc;

    cancelHover = wait(delayMs, () => {
      cancelHover = null;
      if (!isStampCurrent(stamp, currentStamp(), isComposing())) return;
      if (!ready || !uri) return;
      const settleMs = flushSync();
      const vpos = inputToVirtualPos(doc, input, pos);
      if (!vpos) return;
      const runHover = () => {
        if (!isStampCurrent(stamp, currentStamp(), isComposing())) return;
        void bridge
          .hover(uri, vpos)
          .then((content) => {
            if (!isStampCurrent(stamp, currentStamp(), isComposing())) return;
            onResult(content);
          })
          .catch(() => {
            if (!isStampCurrent(stamp, currentStamp(), isComposing())) return;
            onResult(null);
          });
      };
      if (settleMs > 0) {
        cancelHover = wait(settleMs, () => {
          cancelHover = null;
          runHover();
        });
      } else {
        runHover();
      }
    });
  };

  const close = async () => {
    cancelTimers();
    sessionEpoch += 1;
    unlistenDiag?.();
    unlistenDiag = null;
    const closingUri = uri;
    uri = "";
    ready = false;
    syncedEpoch = -1;
    syncedRevision = -1;
    syncedText = null;
    lastSyncAt = 0;
    docVersion = 0;
    latestInput = "";
    latestDoc = buildReplVirtualDoc([], "");
    if (closingUri) {
      await bridge.close(closingUri).catch(() => {});
    }
  };

  const reset = async (nextSessionId: string): Promise<boolean> => {
    await close();
    return start(nextSessionId);
  };

  return {
    start,
    sync,
    setSelection,
    requestCompletion,
    requestHover,
    close,
    reset,
    currentStamp,
    isReady: () => ready,
    currentUri: () => uri,
    currentDoc: () => latestDoc,
  };
};
