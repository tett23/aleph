// Three-layer anchor algorithm, UTF-8/UTF-16/grapheme conversions, and line/col calculation (docs/adr/0246).
import { computeFingerprint } from "./events.ts";
import type { Anchor, AnchorState, CstSegment, RedlineStatus } from "./types.ts";

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });
const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export type ByteEdit = {
  start: number;
  end: number;
  insert: string;
};

export type AnchorCandidate = {
  byte_range: [number, number];
  score: number;
};

export type RelocateResult = {
  anchor: Anchor;
  candidates: AnchorCandidate[];
};

export const splitGraphemes = (text: string): string[] =>
  Array.from(graphemeSegmenter.segment(text), (s) => s.segment);

/** Converts UTF-16 code unit offsets `[from, to)` to UTF-8 byte offsets `[start, end)`. */
export const utf16ToUtf8Range = (text: string, from: number, to: number): [number, number] => {
  const start = utf8Encoder.encode(text.slice(0, from)).length;
  const end = start + utf8Encoder.encode(text.slice(from, to)).length;
  return [start, end];
};

/** Converts UTF-8 byte offsets `[start, end)` to UTF-16 code unit offsets `[from, to)`. */
export const utf8ToUtf16Range = (text: string, start: number, end: number): [number, number] => {
  const bytes = utf8Encoder.encode(text);
  const clampedStart = Math.max(0, Math.min(start, bytes.length));
  const clampedEnd = Math.max(clampedStart, Math.min(end, bytes.length));
  const prefixText = utf8Decoder.decode(bytes.slice(0, clampedStart));
  const exactText = utf8Decoder.decode(bytes.slice(clampedStart, clampedEnd));
  return [prefixText.length, prefixText.length + exactText.length];
};

/**
 * Computes 0-based line and UTF-16 column from a UTF-8 byte offset,
 * treating CRLF as one newline (Golem root ADR 0663 / Aleph ADR 0246).
 */
export const byteToLineCol = (text: string, byteOffset: number): { line: number; column: number } => {
  const bytes = utf8Encoder.encode(text);
  const clamped = Math.max(0, Math.min(byteOffset, bytes.length));
  const before = utf8Decoder.decode(bytes.slice(0, clamped));
  let line = 0;
  let lastLineStart = 0;
  for (let i = 0; i < before.length; i++) {
    const ch = before.charCodeAt(i);
    if (ch === 0x0d /* \r */) {
      if (before.charCodeAt(i + 1) === 0x0a /* \n */) i++;
      line++;
      lastLineStart = i + 1;
    } else if (ch === 0x0a /* \n */) {
      line++;
      lastLineStart = i + 1;
    }
  }
  return { line, column: before.length - lastLineStart };
};

const extractContext = (text: string, byteRange: [number, number]): { prefix: string; exact: string; suffix: string; valid: boolean } => {
  const bytes = utf8Encoder.encode(text);
  const [s, e] = byteRange;
  if (s < 0 || e < s || e > bytes.length) {
    return { prefix: "", exact: "", suffix: "", valid: false };
  }
  try {
    const before = utf8Decoder.decode(bytes.slice(0, s));
    const exact = utf8Decoder.decode(bytes.slice(s, e));
    const after = utf8Decoder.decode(bytes.slice(e));
    const beforeG = splitGraphemes(before);
    const afterG = splitGraphemes(after);
    const prefix = beforeG.slice(Math.max(0, beforeG.length - 16)).join("");
    const suffix = afterG.slice(0, 16).join("");
    return { prefix, exact, suffix, valid: true };
  } catch {
    return { prefix: "", exact: "", suffix: "", valid: false };
  }
};

export const createAnchor = (
  text: string,
  sha256: string,
  byteRange: [number, number],
  cstPath: CstSegment[],
  relative: [number, number],
  state: AnchorState = "confirmed",
): Anchor => {
  const { prefix, exact, suffix } = extractContext(text, byteRange);
  return {
    sha256,
    byte_range: [byteRange[0], byteRange[1]],
    cst_path: cstPath,
    relative: [relative[0], relative[1]],
    prefix,
    exact,
    suffix,
    fingerprint: computeFingerprint(prefix, exact, suffix),
    state,
  };
};

/**
 * Layer 1: tracks continuous edits against an anchor.
 * Non-overlapping edits against the same version are applied in descending start order.
 */
export const applyEditsToAnchor = (
  anchor: Anchor,
  edits: readonly ByteEdit[],
  newSha256: string,
  newText: string,
): Anchor => {
  let [s, e] = anchor.byte_range;
  let state: AnchorState = anchor.state;
  const sorted = [...edits].sort((a, b) => b.start - a.start);

  for (const edit of sorted) {
    const p = edit.start;
    const q = edit.end;
    const n = utf8Encoder.encode(edit.insert).length;
    const d = n - (q - p);

    if (s === e && p === q && p === s) {
      // Empty range insertion at same position: prefer shifting both ends (former rule)
      s += d;
      e += d;
    } else if (q <= s) {
      s += d;
      e += d;
    } else if (p >= e) {
      // After anchor end: unchanged
    } else if (p <= s && q >= e) {
      if (n === 0) {
        // Complete deletion of non-empty range -> orphaned pin at [p, p]
        s = p;
        e = p;
        state = "orphaned";
      } else {
        // Complete replacement -> pending
        s = p;
        e = p + n;
        state = "pending";
      }
    } else if (s <= p && q <= e) {
      // Strictly inside -> extend/shrink end only
      e += d;
    } else {
      // Straddles one boundary -> provisional remaining range, pending
      if (p < s && q > s && q < e) {
        s = p + n;
        e = e + d;
      } else if (p > s && p < e && q > e) {
        e = p;
      }
      state = "pending";
    }
  }

  const ctx = extractContext(newText, [s, e]);
  if (!ctx.valid) {
    return relocateAnchor(anchor, "open", newText, newSha256).anchor;
  }

  return {
    ...anchor,
    sha256: newSha256,
    byte_range: [s, e],
    prefix: ctx.prefix,
    exact: ctx.exact,
    suffix: ctx.suffix,
    fingerprint: computeFingerprint(ctx.prefix, ctx.exact, ctx.suffix),
    state,
  };
};

const graphemeLevenshtein = (a: string[], b: string[]): number => {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
};

const normalizedDistance = (a: string[], b: string[]): number => {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 0;
  return graphemeLevenshtein(a, b) / maxLen;
};

const findAllExactByteRanges = (text: string, exact: string): [number, number][] => {
  if (exact.length === 0) return [];
  const results: [number, number][] = [];
  let idx = 0;
  while (true) {
    const found = text.indexOf(exact, idx);
    if (found === -1) break;
    results.push(utf16ToUtf8Range(text, found, found + exact.length));
    idx = found + Math.max(1, exact.length);
  }
  return results;
};

export type CstLookup = (
  text: string,
  cstPath: CstSegment[],
) => { nodeByteRange: [number, number]; relativeMatches: boolean } | null;

/**
 * Layer 2 & 3: relocates an anchor on reload or external edit.
 */
export const relocateAnchor = (
  anchor: Anchor,
  status: RedlineStatus,
  currentText: string,
  currentSha256: string,
  cstLookup?: CstLookup,
): RelocateResult => {
  const savedCtx = extractContext(currentText, anchor.byte_range);
  if (anchor.sha256 === currentSha256 && savedCtx.valid && savedCtx.exact === anchor.exact) {
    return { anchor: { ...anchor }, candidates: [] };
  }

  // Orphaned pins must never be auto-confirmed
  if (anchor.state === "orphaned") {
    return { anchor: { ...anchor, sha256: currentSha256, state: "orphaned" }, candidates: [] };
  }

  // Exact match search across the file
  const exactMatches = findAllExactByteRanges(currentText, anchor.exact);
  if (exactMatches.length === 1) {
    const [s, e] = exactMatches[0];
    const ctx = extractContext(currentText, [s, e]);
    const cstInfo = cstLookup ? cstLookup(currentText, anchor.cst_path) : null;
    const cstConfirmed =
      cstInfo !== null &&
      cstInfo.relativeMatches &&
      s >= cstInfo.nodeByteRange[0] &&
      e <= cstInfo.nodeByteRange[1];

    const canAutoConfirm =
      status === "open" &&
      anchor.state !== "pending" &&
      (cstLookup ? cstConfirmed : true) &&
      computeFingerprint(ctx.prefix, ctx.exact, ctx.suffix) === anchor.fingerprint;

    const nextState: AnchorState =
      status === "accepted"
        ? "pending"
        : canAutoConfirm
          ? "confirmed"
          : "pending";

    return {
      anchor: {
        ...anchor,
        sha256: currentSha256,
        byte_range: [s, e],
        prefix: ctx.prefix,
        exact: ctx.exact,
        suffix: ctx.suffix,
        fingerprint: computeFingerprint(ctx.prefix, ctx.exact, ctx.suffix),
        state: nextState,
      },
      candidates: [{ byte_range: [s, e], score: 0 }],
    };
  }

  if (exactMatches.length > 1) {
    // Duplicated exact match -> never auto-confirm, stay pending with candidates
    const candidates: AnchorCandidate[] = exactMatches
      .map((br) => {
        const ctx = extractContext(currentText, br);
        const dP = normalizedDistance(splitGraphemes(anchor.prefix), splitGraphemes(ctx.prefix));
        const dS = normalizedDistance(splitGraphemes(anchor.suffix), splitGraphemes(ctx.suffix));
        return { byte_range: br, score: (dP + dS) / 4 };
      })
      .sort((a, b) => a.score - b.score || a.byte_range[0] - b.byte_range[0] || a.byte_range[1] - b.byte_range[1]);

    return {
      anchor: { ...anchor, sha256: currentSha256, state: "pending" },
      candidates,
    };
  }

  // Layer 3 approximate match: grapheme length diff <= 2, score <= 0.25
  const graphemes = splitGraphemes(currentText);
  const targetExactG = splitGraphemes(anchor.exact);
  const targetPrefixG = splitGraphemes(anchor.prefix);
  const targetSuffixG = splitGraphemes(anchor.suffix);

  const gByteOffsets = new Array<number>(graphemes.length + 1);
  gByteOffsets[0] = 0;
  for (let i = 0; i < graphemes.length; i++) {
    gByteOffsets[i + 1] = gByteOffsets[i] + utf8Encoder.encode(graphemes[i]).length;
  }

  const candidates: AnchorCandidate[] = [];
  const minLen = targetExactG.length === 0 ? 0 : Math.max(1, targetExactG.length - 2);
  const maxLen = targetExactG.length === 0 ? 0 : targetExactG.length + 2;

  for (let i = 0; i <= graphemes.length; i++) {
    for (let len = minLen; len <= maxLen && i + len <= graphemes.length; len++) {
      const candExactG = graphemes.slice(i, i + len);
      const dExact = normalizedDistance(targetExactG, candExactG);
      if (dExact * 2 > 1) continue; // prune early since 2*dExact/4 > 0.25 when dExact > 0.5
      const candPrefixG = graphemes.slice(Math.max(0, i - 16), i);
      const candSuffixG = graphemes.slice(i + len, i + len + 16);
      const dPrefix = normalizedDistance(targetPrefixG, candPrefixG);
      const dSuffix = normalizedDistance(targetSuffixG, candSuffixG);
      const score = (2 * dExact + dPrefix + dSuffix) / 4;
      if (score <= 0.25) {
        candidates.push({ byte_range: [gByteOffsets[i], gByteOffsets[i + len]], score });
      }
    }
  }

  candidates.sort((a, b) => a.score - b.score || a.byte_range[0] - b.byte_range[0] || a.byte_range[1] - b.byte_range[1]);

  if (candidates.length === 0) {
    return { anchor: { ...anchor, sha256: currentSha256, state: "missing" }, candidates: [] };
  }

  const best = candidates[0];
  const isUniqueBest = candidates.length === 1 || candidates[1].score > best.score;
  const ctx = extractContext(currentText, best.byte_range);
  return {
    anchor: {
      ...anchor,
      sha256: currentSha256,
      byte_range: isUniqueBest ? best.byte_range : anchor.byte_range,
      prefix: isUniqueBest ? ctx.prefix : anchor.prefix,
      exact: isUniqueBest ? ctx.exact : anchor.exact,
      suffix: isUniqueBest ? ctx.suffix : anchor.suffix,
      fingerprint: isUniqueBest ? computeFingerprint(ctx.prefix, ctx.exact, ctx.suffix) : anchor.fingerprint,
      state: "pending",
    },
    candidates,
  };
};
