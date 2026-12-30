// The check of ADR 0189 I1: the texts that reach the screen, in the code of each reviewed kind,
// against the list in docs/specifications.md, "エラーと警告の文".
import { INTERNAL_REPORT } from "./messages.ts";

export type Kind = { name: string; files: string[]; texts: string[] };

const JAPANESE = /[ぁ-んァ-ン一-龥]/;
/** The mark both a code's insertion (`{}`, `{name}`, `${…}`) and a list's `<名前>` become. */
const SLOT = "<>";

/** The list's text with each `<名前>` made the same mark. */
export const normalizeListed = (text: string) => text.replace(/(?<!<)<[^<>]+>(?!>)/g, SLOT);

/** The code's text with each insertion made the same mark. */
export const normalizeCode = (text: string, lang: "rust" | "ts") =>
  lang === "ts" ? text.replace(/\$\{[^}]*\}/g, SLOT) : text.replace(/\{[^{}]*\}/g, SLOT);

/** The kinds of the specification's section: a `###` heading, its files, its table of texts. */
export const parseKinds = (spec: string): Kind[] => {
  const start = spec.indexOf("\n## エラーと警告の文\n");
  if (start < 0) return [];
  const rest = spec.slice(start + 1);
  const end = rest.slice(3).search(/\n## /);
  const section = end < 0 ? rest : rest.slice(0, end + 3);
  return section.split(/\n### /).slice(1).map((part) => {
    const [heading, ...lines] = part.split("\n");
    const files = [...(lines.find((l) => l.startsWith("対象のファイル："))?.matchAll(/`([^`]+)`/g) ?? [])].map((m) => m[1]);
    const texts = lines.filter((l) => l.startsWith("| `")).map((l) => /^\| `([^`]+)`/.exec(l)![1]);
    return { name: heading.trim(), files, texts };
  });
};

/** Where the item that starts at `from` ends: after its `;`, or after the `}` that closes its first `{`. */
const itemEnd = (code: string, from: number) => {
  let depth = 0;
  for (let i = from; i < code.length; i++) {
    const c = code[i];
    const raw = /^r(#*)"/.exec(code.slice(i, i + 12));
    if (raw && !/\w/.test(code[i - 1] ?? "")) {
      const close = code.indexOf(`"${raw[1]}`, i + raw[0].length);
      i = close < 0 ? code.length : close + raw[1].length;
    } else if (c === '"') {
      for (i++; i < code.length && code[i] !== '"'; i++) if (code[i] === "\\") i++;
    } else if (c === "'" && /^'(?:\\.|[^\\'])'/.test(code.slice(i, i + 4))) {
      i = code.indexOf("'", i + 2);
    } else if (c === ";" && depth === 0) return i + 1;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i + 1;
  }
  return code.length;
};

/** A Rust file without the items under `#[cfg(test)]` (test modules and test functions). */
const withoutTests = (source: string): string => {
  const at = source.search(/#\[cfg\(test\)\]/);
  return at < 0 ? source : source.slice(0, at) + withoutTests(source.slice(itemEnd(source, at + "#[cfg(test)]".length)));
};

/** The comment that marks a Rust literal as not an error text (a prompt, a heading, a note). */
export const NOT_AN_ERROR = "// ADR 0189: not an error text";

/** Whether the literal at `at` is marked: its line has the mark, or the line before it is the mark alone. */
const marked = (code: string, at: number) => {
  const lineStart = code.lastIndexOf("\n", at - 1) + 1;
  const lineEnd = code.indexOf("\n", at);
  const previous = lineStart === 0 ? "" : code.slice(code.lastIndexOf("\n", lineStart - 2) + 1, lineStart - 1);
  return code.slice(lineStart, lineEnd < 0 ? code.length : lineEnd).includes(NOT_AN_ERROR) || previous.trim() === NOT_AN_ERROR;
};

/** What a literal shows, given the helper it is passed to (src-tauri/src/messages.rs, app/messages.ts). */
const shown = (before: string, text: string) =>
  /\binternal_with_cause\(\s*(?:&?format!\(\s*)?$/.test(before) ? `${text}。${INTERNAL_REPORT}（${SLOT}）` :
  /(?:\binternal|internalError)\(\s*(?:&?format!\(\s*)?$/.test(before) ? `${text}。${INTERNAL_REPORT}` :
  /(?:with_cause|withCause)\(\s*(?:&?format!\(\s*)?$/.test(before) ? `${text}（${SLOT}）` :
  text;

/** The text of the object literal whose `message:` spans `at` to `end`: from its `{` to the next `}` after the text. */
const objectAround = (source: string, at: number, end: number) => {
  const open = source.lastIndexOf("{", at);
  const close = source.indexOf("}", end);
  return source.slice(open < 0 ? 0 : open, close < 0 ? source.length : close);
};

/**
 * Whether the object's message reaches the screen as an error or a warning: its `level` is one of
 * them or is worked out when it runs, or it is an error thrown as `{ kind, message }`.
 */
const notInfo = (object: string) => /\blevel\b(?!\s*:\s*["'`]info)/.test(object) || /\bkind\b/.test(object);

/**
 * The texts of a file that reach the screen, normalized.
 * Rust: every Japanese string literal outside the tests that is not marked with `NOT_AN_ERROR`. TypeScript: the Japanese literals
 * given to `notifyError`, to a `notify` of a text that is not given the level info, to `new Error`, to the helpers of app/messages.ts,
 * as a refusal's `reason:`, or as the `message:` of an object that is not an info notification.
 */
export const screenTexts = (path: string, source: string): string[] => {
  if (path.endsWith(".rs")) {
    const code = withoutTests(source);
    return [...code.matchAll(/"((?:[^"\\]|\\.)*)"/g)]
      .filter((m) => JAPANESE.test(m[1]) && !marked(code, m.index))
      .map((m) => shown(code.slice(Math.max(0, m.index - 80), m.index), normalizeCode(m[1], "rust")));
  }
  return [...source.matchAll(/(message:\s*|reason:\s*|(?:internalError|withCause|notifyError|\.notify|new Error)\(\s*)(?:"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`)/g)]
    .map((m) => ({ before: m[1], text: m[2] ?? m[3], at: m.index, end: m.index + m[0].length }))
    .filter(({ before, end }) => !/notify\($/.test(before.trimEnd()) || !/^\s*,\s*["']info["']/.test(source.slice(end)))
    .filter(({ text }) => JAPANESE.test(text))
    .filter(({ before, at, end }) => !before.startsWith("message:") || notInfo(objectAround(source, at, end)))
    .map(({ before, text }) => shown(before, normalizeCode(text, "ts")));
};
