// The check of ADR 0189 I1: the texts that reach the screen, in the code of each reviewed kind,
// against the list in docs/specifications.md, "エラーと警告の文".
import { INTERNAL_REPORT } from "./messages.ts";

export type Kind = { name: string; files: string[]; texts: string[] };

const JAPANESE = /[ぁ-んァ-ン一-龥]/;
/** The mark both a code's insertion (`{}`, `{name}`, `${…}`) and a list's `<名前>` become. */
const SLOT = "<>";

/** The list's text with each `<名前>` made the same mark. */
export const normalizeListed = (text: string) => text.replace(/<[^<>]+>/g, SLOT);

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

/** A Rust file without its test module. */
const withoutTests = (source: string) => source.split(/#\[cfg\(test\)\]\s*mod /)[0];

/** What a literal shows, given the helper it is passed to (src-tauri/src/messages.rs, app/messages.ts). */
const shown = (before: string, text: string) =>
  /\binternal_with_cause\(\s*(?:&?format!\(\s*)?$/.test(before) ? `${text}。${INTERNAL_REPORT}（${SLOT}）` :
  /(?:\binternal|internalError)\(\s*(?:&?format!\(\s*)?$/.test(before) ? `${text}。${INTERNAL_REPORT}` :
  /(?:with_cause|withCause)\(\s*(?:&?format!\(\s*)?$/.test(before) ? `${text}（${SLOT}）` :
  text;

/**
 * The texts of a file that reach the screen, normalized.
 * Rust: every Japanese string literal outside the tests. TypeScript: the Japanese literals
 * given as a `message:` or to the helpers of app/messages.ts.
 */
export const screenTexts = (path: string, source: string): string[] => {
  if (path.endsWith(".rs")) {
    const code = withoutTests(source);
    return [...code.matchAll(/"((?:[^"\\]|\\.)*)"/g)]
      .filter((m) => JAPANESE.test(m[1]))
      .map((m) => shown(code.slice(Math.max(0, m.index - 40), m.index), normalizeCode(m[1], "rust")));
  }
  return [...source.matchAll(/(message:\s*|(?:internalError|withCause)\(\s*)(?:"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`)/g)]
    .map((m) => ({ before: m[1], text: m[2] ?? m[3] }))
    .filter(({ text }) => JAPANESE.test(text))
    .map(({ before, text }) => shown(before, normalizeCode(text, "ts")));
};
