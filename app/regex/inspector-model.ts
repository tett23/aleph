// Pure model for the Regex Style Inspector (docs/adr/0244).
// Handles rule discovery (style.toml vs @style-def regex), eval queue & response gating,
// golem aleph regex-matches JSON parsing, UTF-8 <-> UTF-16 mapping, highlights, and style.toml patching.

import { parseDiagnostics, type Diagnostic } from "../diag/parse.ts";
import { fromTool } from "../path.ts";
import { tomlString } from "../style-toml-patch.ts";

export type RuleSource =
  | { kind: "style.toml"; paragraphStyle: string; index: number; line: number }
  | { kind: "manuscript"; file: string; line: number };

export type RegexRule = {
  id: string;
  paragraphStyle: string;
  pattern: string;
  style: string;
  box: "" | "fit" | "tcy";
  boxWidth: string;
  source: RuleSource;
};

export type RegexDraft = {
  pattern: string;
  style: string;
  box: "" | "fit" | "tcy";
  boxWidth: string;
};

export type Request = {
  tab: string;
  inputSha256: string;
  sequence: number;
  pattern: string;
};

export type MatchSpan = {
  file: string;
  start: number; // UTF-8 byte offset
  end: number;   // UTF-8 byte offset
};

export type MatchCandidate = {
  rule: number;
  paragraph: string;
  spans: MatchSpan[];
  styled: boolean;
  boxed: boolean;
  widthEm: number | null;
  reason: string;
  conflict: number | null;
};

export type RegexMatchesResult =
  | { kind: "ok"; inputSha256: string; diagnostics: Diagnostic[]; candidates: MatchCandidate[] }
  | { kind: "unsupported"; reason: string }
  | { kind: "failed"; message: string };

export type HighlightRange = {
  from: number;
  to: number;
  cls: "boxed" | "excluded" | "styled-only";
};

export const REGEX_MATCHES_UNSUPPORTED =
  "error[A03226]: この Golem は golem aleph regex-matches に対応していないため、正規表現の一致を調べられません。設定の「Golem・shem・ktav・Sofel」で、Golem root ADR 0736 を含む Golem を選んでください";

export const REGEX_MATCHES_ARGS = (project: string): string[] => ["aleph", "regex-matches", project, "--snapshot-stdin"];

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Unescapes a TOML basic ("...") or literal ('...') string literal to its raw string value. */
export const decodeTomlString = (raw: string): string | null => {
  const s = raw.trim();
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1);
  }
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    try {
      return JSON.parse(s) as string;
    } catch {
      return null;
    }
  }
  return null;
};

const parseInlineTableFields = (body: string): Record<string, string> => {
  const fields: Record<string, string> = {};
  let i = 0;
  const n = body.length;
  while (i < n) {
    while (i < n && /[\s,]/.test(body[i])) i++;
    if (i >= n) break;
    const keyStart = i;
    while (i < n && /[A-Za-z0-9_-]/.test(body[i])) i++;
    const key = body.slice(keyStart, i);
    while (i < n && /\s/.test(body[i])) i++;
    if (body[i] !== "=") break;
    i++;
    while (i < n && /\s/.test(body[i])) i++;
    const valStart = i;
    if (body[i] === '"') {
      i++;
      while (i < n && body[i] !== '"') i += body[i] === "\\" ? 2 : 1;
      if (i < n) i++;
    } else if (body[i] === "'") {
      i++;
      while (i < n && body[i] !== "'") i++;
      if (i < n) i++;
    } else {
      while (i < n && !/[\s,}]/.test(body[i])) i++;
    }
    if (key) fields[key] = body.slice(valStart, i).trim();
  }
  return fields;
};

const toBox = (raw: string | undefined): "" | "fit" | "tcy" => {
  const v = raw ? (decodeTomlString(raw) ?? raw.trim()) : "";
  return v === "fit" || v === "tcy" ? v : "";
};

const lineAtOffset = (text: string, offset: number): number =>
  text.slice(0, Math.max(0, offset)).split("\n").length;

/** Extracts regex-styles rules from style.toml (inline array or [[paragraph-styles.<name>.regex-styles]]). */
export const parseStyleTomlRegexRules = (text: string): RegexRule[] => {
  const rules: RegexRule[] = [];
  const counts: Record<string, number> = {};

  // 1. Inline array: [paragraph-styles.<name>] ... regex-styles = [ { ... }, ... ]
  const lines = text.split("\n");
  let currentPara: string | null = null;
  let offset = 0;
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const trimmed = line.trim();
    const hdr = /^\[paragraph-styles\.([A-Za-z0-9_-]+)\]$/.exec(trimmed);
    if (hdr) {
      currentPara = hdr[1];
    } else if (/^\[\[paragraph-styles\.([A-Za-z0-9_-]+)\.regex-styles\]\]$/.test(trimmed)) {
      currentPara = null; // handled below
    } else if (/^\[/.test(trimmed)) {
      currentPara = null;
    }

    if (currentPara && /^regex-styles\s*=/.test(trimmed)) {
      const bracketStart = text.indexOf("[", offset);
      if (bracketStart >= 0) {
        let i = bracketStart + 1;
        let depth = 1;
        let inBasic = false;
        let inLit = false;
        while (i < text.length && depth > 0) {
          const ch = text[i];
          if (inBasic) {
            if (ch === "\\") { i += 2; continue; }
            if (ch === '"') inBasic = false;
          } else if (inLit) {
            if (ch === "'") inLit = false;
          } else {
            if (ch === '"') inBasic = true;
            else if (ch === "'") inLit = true;
            else if (ch === "[") depth++;
            else if (ch === "]") depth--;
          }
          i++;
        }
        const arrayBody = text.slice(bracketStart + 1, i - 1);
        // Extract each { ... }
        let j = 0;
        while (j < arrayBody.length) {
          if (arrayBody[j] === "{") {
            const objStart = j;
            j++;
            let objDepth = 1;
            let b = false;
            let l = false;
            while (j < arrayBody.length && objDepth > 0) {
              const ch = arrayBody[j];
              if (b) { if (ch === "\\") { j += 2; continue; } if (ch === '"') b = false; }
              else if (l) { if (ch === "'") l = false; }
              else { if (ch === '"') b = true; else if (ch === "'") l = true; else if (ch === "{") objDepth++; else if (ch === "}") objDepth--; }
              j++;
            }
            const fields = parseInlineTableFields(arrayBody.slice(objStart + 1, j - 1));
            const idx = counts[currentPara] ?? 0;
            counts[currentPara] = idx + 1;
            const pattern = fields.pattern ? (decodeTomlString(fields.pattern) ?? "") : "";
            const style = fields.style ? (decodeTomlString(fields.style) ?? fields.style) : "";
            const box = toBox(fields.box);
            const boxWidth = fields["box-width"] ?? "";
            const lineNum = lineAtOffset(text, bracketStart + 1 + objStart);
            rules.push({
              id: `style.toml:${currentPara}:${idx}`,
              paragraphStyle: currentPara,
              pattern,
              style,
              box,
              boxWidth,
              source: { kind: "style.toml", paragraphStyle: currentPara, index: idx, line: lineNum },
            });
          } else {
            j++;
          }
        }
      }
    }
    offset += line.length + 1;
  }

  // 2. Array-of-tables: [[paragraph-styles.<name>.regex-styles]]
  const aotRe = /^\[\[paragraph-styles\.([A-Za-z0-9_-]+)\.regex-styles\]\]\s*$/gm;
  let m: RegExpExecArray | null;
  while ((m = aotRe.exec(text)) !== null) {
    const para = m[1];
    const startLine = lineAtOffset(text, m.index);
    const afterHeader = m.index + m[0].length;
    const nextTable = text.slice(afterHeader).search(/^\s*\[/m);
    const section = nextTable >= 0 ? text.slice(afterHeader, afterHeader + nextTable) : text.slice(afterHeader);
    const fields: Record<string, string> = {};
    for (const sline of section.split("\n")) {
      const kv = /^\s*([A-Za-z0-9_-]+)\s*=\s*(.+?)\s*(?:#.*)?$/.exec(sline);
      if (kv) fields[kv[1]] = kv[2];
    }
    const idx = counts[para] ?? 0;
    counts[para] = idx + 1;
    rules.push({
      id: `style.toml:${para}:${idx}`,
      paragraphStyle: para,
      pattern: fields.pattern ? (decodeTomlString(fields.pattern) ?? "") : "",
      style: fields.style ? (decodeTomlString(fields.style) ?? fields.style) : "",
      box: toBox(fields.box),
      boxWidth: fields["box-width"] ?? "",
      source: { kind: "style.toml", paragraphStyle: para, index: idx, line: startLine },
    });
  }

  return rules;
};

/** Extracts `@style-def regex <paragraphStyle> ...` rules from a .gm manuscript. */
export const parseManuscriptRegexRules = (file: string, text: string): RegexRule[] => {
  const rules: RegexRule[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed === "" || trimmed.startsWith("//") || trimmed.startsWith("#")) continue;
    if (!trimmed.startsWith("@manifest") && !trimmed.startsWith("@style-def") && !trimmed.startsWith("@hyphenation-exceptions")) {
      break;
    }
    const m = /^@style-def\s+regex\s+("([^"]+)"|(\S+))\s+(.*)$/.exec(trimmed);
    if (!m) continue;
    const para = m[2] ?? m[3];
    const rest = m[4];
    const fields = parseInlineTableFields(rest.replace(/\s+(?=[A-Za-z0-9_-]+\s*=)/g, ", "));
    const pattern = fields.pattern ? (decodeTomlString(fields.pattern) ?? fields.pattern) : "";
    const style = fields.style ? (decodeTomlString(fields.style) ?? fields.style) : "";
    const box = toBox(fields.box);
    const boxWidth = fields["box-width"] ?? "";
    rules.push({
      id: `manuscript:${file}:${i + 1}`,
      paragraphStyle: para,
      pattern,
      style,
      box,
      boxWidth,
      source: { kind: "manuscript", file, line: i + 1 },
    });
  }
  return rules;
};

/** Checks whether a Golem response matches the current tab, input SHA-256, and sequence (I1). */
export const shouldAcceptResponse = (
  active: Request,
  response: { tab: string; inputSha256: string; sequence: number },
): boolean =>
  active.tab === response.tab &&
  active.inputSha256 === response.inputSha256 &&
  active.sequence === response.sequence;

/** Single in-flight evaluation queue keeping only the latest pending item. */
export const createEvalQueue = <T>() => {
  let busy = false;
  let hasPending = false;
  let pending: T | undefined;

  return {
    enqueue: (item: T): "run" | "queued" => {
      if (!busy) {
        busy = true;
        return "run";
      }
      hasPending = true;
      pending = item;
      return "queued";
    },
    complete: (): T | null => {
      if (hasPending) {
        const next = pending as T;
        hasPending = false;
        pending = undefined;
        return next;
      }
      busy = false;
      return null;
    },
    isBusy: () => busy,
  };
};

/** Parses `golem aleph regex-matches` JSON stdout/stderr. */
export const parseRegexMatchesJson = (stdout: string, stderr: string, code: number, root = ""): RegexMatchesResult => {
  if (code === 2 && /(未知の引数|未知のオプション|Invalid option|aleph)/i.test(stderr)) {
    return { kind: "unsupported", reason: REGEX_MATCHES_UNSUPPORTED };
  }
  if (code !== 0) {
    const parsedErr = parseDiagnostics(stderr, root);
    if (parsedErr.raw === null && parsedErr.items.length > 0) {
      return { kind: "ok", inputSha256: "", diagnostics: parsedErr.items, candidates: [] };
    }
    return { kind: "failed", message: stderr.trim() || `error[A03227]: Golem が理由を出さずに終わったため、正規表現の一致を調べられませんでした（golem aleph regex-matches、終了コード ${code}）。設定の「Golem・shem・ktav・Sofel」で Golem を確かめてください` };
  }
  try {
    const j: unknown = JSON.parse(stdout);
    if (!isObject(j) || j.version !== 1 || typeof j.input_sha256 !== "string") {
      return { kind: "failed", message: "error[A03228]: Golem の答え（regex-matches-v1）の形が違うため、正規表現の一致を調べられませんでした。設定の「Golem・shem・ktav・Sofel」で Golem の版を確かめてください" };
    }
    const rawDiags = Array.isArray(j.diagnostics) ? j.diagnostics : [];
    const diagParsed = parseDiagnostics(JSON.stringify(rawDiags), root);
    const rawCands = Array.isArray(j.candidates) ? j.candidates : [];
    const candidates: MatchCandidate[] = rawCands.flatMap((c): MatchCandidate[] => {
      if (!isObject(c)) return [];
      const spans: MatchSpan[] = Array.isArray(c.spans)
        ? c.spans.flatMap((s) =>
            isObject(s) && typeof s.file === "string" && typeof s.start === "number" && typeof s.end === "number"
              ? [{ file: fromTool(root, s.file), start: s.start, end: s.end }]
              : [],
          )
        : [];
      return [{
        rule: typeof c.rule === "number" ? c.rule : 0,
        paragraph: typeof c.paragraph === "string" ? c.paragraph : "",
        spans,
        styled: c.styled === true,
        boxed: c.boxed === true,
        widthEm: typeof c.width_em === "number" ? c.width_em : null,
        reason: typeof c.reason === "string" ? c.reason : "",
        conflict: typeof c.conflict === "number" ? c.conflict : null,
      }];
    });
    return {
      kind: "ok",
      inputSha256: j.input_sha256,
      diagnostics: diagParsed.items,
      candidates,
    };
  } catch {
    return { kind: "failed", message: "error[A03229]: Golem の答え（regex-matches-v1）を JSON として読めないため、正規表現の一致を調べられませんでした。設定の「Golem・shem・ktav・Sofel」で Golem の版を確かめてください" };
  }
};

/** Converts a UTF-8 byte offset in `text` to a UTF-16 code unit offset. */
export const utf8ByteToUtf16Offset = (text: string, targetByte: number): number => {
  if (targetByte <= 0) return 0;
  let bytes = 0;
  let i = 0;
  while (i < text.length && bytes < targetByte) {
    const cp = text.codePointAt(i)!;
    const utf8Len = cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
    const utf16Len = cp > 0xffff ? 2 : 1;
    if (bytes + utf8Len > targetByte) break;
    bytes += utf8Len;
    i += utf16Len;
  }
  return i;
};

/** Converts a UTF-8 byte half-open range [startByte, endByte) to UTF-16 [from, to). */
export const utf8SpanToUtf16Range = (
  text: string,
  startByte: number,
  endByte: number,
): { from: number; to: number } => ({
  from: utf8ByteToUtf16Offset(text, startByte),
  to: utf8ByteToUtf16Offset(text, endByte),
});

export const lineOfUtf16Offset = (text: string, offset: number): number =>
  text.slice(0, Math.max(0, offset)).split("\n").length;

export const snippetAround = (
  text: string,
  from: number,
  to: number,
  ctxChars = 10,
): { before: string; match: string; after: string } => {
  const bStart = Math.max(0, from - ctxChars);
  const aEnd = Math.min(text.length, to + ctxChars);
  return {
    before: text.slice(bStart, from).replace(/\n/g, " "),
    match: text.slice(from, to).replace(/\n/g, " "),
    after: text.slice(to, aEnd).replace(/\n/g, " "),
  };
};

/** Builds highlight ranges for the active sheet; returns empty when there are error diagnostics (I1, I2). */
export const highlightsForFile = (
  candidates: readonly MatchCandidate[],
  diagnostics: readonly Diagnostic[],
  activeFile: string,
  fileText: string,
): HighlightRange[] => {
  if (diagnostics.some((d) => d.severity === "error")) return [];
  const out: HighlightRange[] = [];
  for (const c of candidates) {
    const cls: HighlightRange["cls"] = c.boxed ? "boxed" : c.styled && !c.boxed && c.reason ? "excluded" : c.styled ? "styled-only" : "excluded";
    for (const s of c.spans) {
      if (s.file !== activeFile) continue;
      const { from, to } = utf8SpanToUtf16Range(fileText, s.start, s.end);
      if (to > from) out.push({ from, to, cls });
    }
  }
  return out;
};

/** Display and keyboard navigation order for candidates. */
export const orderedCandidateIndices = (candidates: readonly MatchCandidate[]): number[] =>
  candidates.map((_, i) => i);

const formatInlineRegexEntry = (draft: RegexDraft): string => {
  const parts = [`pattern = ${tomlString(draft.pattern)}`, `style = ${tomlString(draft.style)}`];
  if (draft.box) parts.push(`box = ${tomlString(draft.box)}`);
  if (draft.boxWidth.trim() !== "") parts.push(`box-width = ${draft.boxWidth.trim()}`);
  return `{ ${parts.join(", ")} }`;
};

const simpleLineDiff = (before: string, after: string): string => {
  const a = before.split("\n");
  const b = after.split("\n");
  const out: string[] = [];
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i++) {
    if (a[i] === b[i]) continue;
    if (a[i] !== undefined) out.push(`- ${a[i]}`);
    if (b[i] !== undefined) out.push(`+ ${b[i]}`);
  }
  return out.join("\n");
};

export type ApplyPatchResult =
  | { kind: "ok"; nextText: string; diffText: string }
  | { kind: "external-change"; nextText: string; diffText: string }
  | { kind: "error"; message: string };

/** Builds a style.toml-only patch for a style.toml rule, detecting external modifications before saving (I2). */
export const buildApplyPatch = (
  baseStyleToml: string,
  latestStyleToml: string,
  rule: RegexRule,
  draft: RegexDraft,
): ApplyPatchResult => {
  if (rule.source.kind !== "style.toml") {
    return { kind: "error", message: "error[A03230]: 原稿の中の @style-def regex は「適用」で保存できません。「定義へ移動」を押して、原稿を直してください" };
  }
  const externalChanged = baseStyleToml !== latestStyleToml;
  const targetPara = rule.source.paragraphStyle;
  const targetIdx = rule.source.index;

  // Locate the target entry in latestStyleToml
  const lines = latestStyleToml.split("\n");
  let currentPara: string | null = null;
  let offset = 0;
  let seen = 0;
  let replaced: string | null = null;

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const trimmed = line.trim();
    const hdr = /^\[paragraph-styles\.([A-Za-z0-9_-]+)\]$/.exec(trimmed);
    if (hdr) currentPara = hdr[1];
    else if (/^\[/.test(trimmed)) currentPara = null;

    if (currentPara === targetPara && /^regex-styles\s*=/.test(trimmed)) {
      const bracketStart = latestStyleToml.indexOf("[", offset);
      if (bracketStart >= 0) {
        let j = bracketStart + 1;
        while (j < latestStyleToml.length && latestStyleToml[j] !== "]") {
          if (latestStyleToml[j] === "{") {
            const objStart = j;
            j++;
            let objDepth = 1;
            let b = false;
            let l = false;
            while (j < latestStyleToml.length && objDepth > 0) {
              const ch = latestStyleToml[j];
              if (b) { if (ch === "\\") { j += 2; continue; } if (ch === '"') b = false; }
              else if (l) { if (ch === "'") l = false; }
              else { if (ch === '"') b = true; else if (ch === "'") l = true; else if (ch === "{") objDepth++; else if (ch === "}") objDepth--; }
              j++;
            }
            if (seen === targetIdx) {
              replaced = latestStyleToml.slice(0, objStart) + formatInlineRegexEntry(draft) + latestStyleToml.slice(j);
              break;
            }
            seen++;
          } else {
            j++;
          }
        }
      }
      if (replaced !== null) break;
    }
    offset += line.length + 1;
  }

  if (replaced === null) {
    return { kind: "error", message: `error[A03231]: style.toml に規則（${targetPara}[${targetIdx}]）が見つからないため、適用できませんでした。「破棄」を押してから、規則を選びなおしてください` };
  }

  const diffText = simpleLineDiff(latestStyleToml, replaced);
  return externalChanged
    ? { kind: "external-change", nextText: replaced, diffText }
    : { kind: "ok", nextText: replaced, diffText };
};
