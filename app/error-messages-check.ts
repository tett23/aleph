// The check of ADR 0189 I1 and ADR 0376: the texts that reach the screen, in the code of each
// reviewed kind, against the list in docs/specifications.md, "エラーと警告の文", and their codes.
import { INTERNAL_REPORT } from "./messages.ts";

/** A row of a kind's tables; `code` is null in a kind without codes, and `NO_CODE` for a text that takes none. */
export type Listed = { code: string | null; text: string };
/** A text of the code without the head `error[A03017]: `; the severity `<>` is worked out when it runs. */
export type Coded = { severity: "error" | "warning" | "<>" | null; code: string | null; text: string };
export type Kind = {
  name: string;
  files: string[];
  texts: Listed[];
  /** The kind's two digits, the number the next new text takes, and the codes no text has any more; null without codes. */
  codes: { kind: string; next: number; retired: string[] } | null;
};

/** The code, in a list, of a text that is not the head of an error: a part joined after another text, or a note of a state (ADR 0376). */
export const NO_CODE = "—";

const JAPANESE = /[ぁ-んァ-ン一-龥]/;
/** The mark both a code's insertion (`{}`, `{name}`, `${…}`) and a list's `<名前>` become. */
const SLOT = "<>";

/** The list's text with each `<名前>` made the same mark. */
export const normalizeListed = (text: string) => text.replace(/(?<!<)<[^<>]+>(?!>)/g, SLOT);

/** The code's text with each insertion made the same mark. */
export const normalizeCode = (text: string, lang: "rust" | "ts") =>
  lang === "ts" ? text.replace(/\$\{[^}]*\}/g, SLOT) : text.replace(/\{[^{}]*\}/g, SLOT);

/** The line of a kind with codes, before its tables (ADR 0376). */
const CODES = /^コードの種類：(\d{2})。次の番号：(\d+)。廃止したコード：(.+)$/m;

const parseCodes = (part: string): Kind["codes"] => {
  const m = CODES.exec(part);
  return m && { kind: m[1], next: Number(m[2]), retired: m[3] === "なし" ? [] : m[3].split("、") };
};

/** The kinds of the specification's section: a `###` heading, its files, its tables of texts, its codes. */
export const parseKinds = (spec: string): Kind[] => {
  const start = spec.indexOf("\n## エラーと警告の文\n");
  if (start < 0) return [];
  const rest = spec.slice(start + 1);
  const end = rest.slice(3).search(/\n## /);
  const section = end < 0 ? rest : rest.slice(0, end + 3);
  return section.split(/\n### /).slice(1).map((part) => {
    const [heading, ...lines] = part.split("\n");
    const files = [...(lines.find((l) => l.startsWith("対象のファイル："))?.matchAll(/`([^`]+)`/g) ?? [])].map((m) => m[1]);
    const codes = parseCodes(part);
    const row = codes ? /^\| ([^|`]*) \| `([^`]+)`/ : /^\| ()`([^`]+)`/;
    const texts = lines.flatMap((l) => {
      const m = row.exec(l);
      return m ? [{ code: m[1].trim() || null, text: m[2] }] : [];
    });
    return { name: heading.trim(), files, texts, codes };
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
    else if ("{[(".includes(c)) depth++;
    else if ("}])".includes(c) && --depth === 0 && c === "}") return i + 1;
  }
  return code.length;
};

/** A Rust file without the items under `#[cfg(test)]` (test modules and test functions). */
const withoutTests = (source: string): string => {
  const at = source.search(/#\[cfg\(test\)\]/);
  return at < 0 ? source : source.slice(0, at) + withoutTests(source.slice(itemEnd(source, at + "#[cfg(test)]".length)));
};

/** The comment that marks a literal as not an error text (a prompt, a heading, a note, a state). */
export const NOT_AN_ERROR = "// ADR 0189: not an error text";

/** The comment before a Rust item (a function, a constant) whose Japanese literals are not error texts or never reach the screen. */
export const NO_ERRORS = "// ADR 0189: no error texts of the screen in this item";

/** A Rust file without the items under `NO_ERRORS`. */
const withoutNoErrors = (source: string): string => {
  const at = source.indexOf(NO_ERRORS);
  return at < 0 ? source : source.slice(0, at) + withoutNoErrors(source.slice(itemEnd(source, at + NO_ERRORS.length)));
};

/** The comment that marks a literal as a text of the list with `NO_CODE`. */
export const WITHOUT_CODE = "// ADR 0376: no code";

/** Whether the literal at `at` has the mark: its line has it, or the line before it is the mark alone. */
const marked = (code: string, at: number, mark = NOT_AN_ERROR) => {
  const lineStart = code.lastIndexOf("\n", at - 1) + 1;
  const lineEnd = code.indexOf("\n", at);
  const previous = lineStart === 0 ? "" : code.slice(code.lastIndexOf("\n", lineStart - 2) + 1, lineStart - 1);
  return code.slice(lineStart, lineEnd < 0 ? code.length : lineEnd).includes(mark) || previous.trim() === mark;
};

/** What a literal shows, given the helper it is passed to (src-tauri/src/messages.rs, app/messages.ts). */
const shown = (before: string, text: string) =>
  /\binternal_with_cause\(\s*(?:&?format!\(\s*)?$/.test(before) ? `${text}。${INTERNAL_REPORT}（${SLOT}）` :
  /(?:\binternal|internalError)\(\s*(?:&?format!\(\s*)?$/.test(before) ? `${text}。${INTERNAL_REPORT}` :
  /(?:with_cause|withCause)\(\s*(?:&?format!\(\s*)?$/.test(before) ? `${text}（${SLOT}）` :
  text;

const HEAD = /^(error|warning|<>)\[(A\d{5})\]: /;

/** A shown text, apart from the head that gives its severity and its code (ADR 0376); `without` is whether it is marked with `WITHOUT_CODE`. */
const coded = (text: string, without = false): Coded => {
  const head = HEAD.exec(text);
  return head
    ? { severity: head[1] as Coded["severity"], code: head[2], text: text.slice(head[0].length) }
    : { severity: null, code: without ? NO_CODE : null, text };
};

/** Where the braces around `at` open (`step` -1) or close (`step` 1); those of the text between are in pairs. */
const brace = (source: string, at: number, step: 1 | -1) => {
  const [out, into] = step < 0 ? ["{", "}"] : ["}", "{"];
  let depth = 0;
  for (let i = at; i >= 0 && i < source.length; i += step) {
    if (source[i] === into) depth++;
    else if (source[i] === out && --depth < 0) return i;
  }
  return step < 0 ? 0 : source.length;
};

/** The own properties of the object whose `message:` spans `at` to `end`, without that text and the objects and insertions in them. */
const ownProperties = (source: string, at: number, end: number) => {
  let own = source.slice(brace(source, at, -1) + 1, at) + source.slice(end, brace(source, end, 1));
  while (/\{[^{}]*\}/.test(own)) own = own.replace(/\{[^{}]*\}/g, "");
  return own;
};

/**
 * Whether the object's message reaches the screen as an error or a warning: its `level` is one of
 * them or is worked out when it runs, or it is an error thrown as `{ kind, message }`.
 */
const notInfo = (object: string) => /\blevel\b(?!\s*:\s*["'`]info)/.test(object) || /\bkind\b/.test(object);

/** What stands before a literal that reaches the screen as an error or a warning (ADR 0189). */
const GIVEN = String.raw`message:\s*|reason:\s*|(?:internalError|withCause|notifyError|\.notify|new Error)\(\s*`;
/**
 * More of it (ADR 0376), for a literal that says a failure: a text used when there is no other, a result's `error:` and `log:`, a failure,
 * an issue of the head, a constant, what a function gives or a panel shows, and the branches of a condition that gives one of them.
 */
const ALSO = String.raw`(?:\|\||\?\?)\s*|\b(?:error|log):\s*|\bnew RangeError\(\s*|\b(?:fail|failed|say|show|push)\(\s*|OnFailure\([^"()]*|\b(?:issue|\w+Issue|textContent)\s*=\s*|\bconst \w+\s*=\s*|\breturn\s+|=>\s*|(?<=(?:\b(?:reason|error|message|textContent)\s*[:=]|\breturn\b)[^;\n]*[?:]\s*)(?=["\x60])`;
/** The words of a failure; 「〜はありません」 and 「〜がありません」 are mostly a list with nothing in it. */
const FAILS = /(?<!(?<!で)はあり|(?:が|まだ|>)あり)ません|でした|失敗|不正|できない|壊れ|誤りが/;
/** A literal with a head is one wherever it stands, as in what a panel shows. */
const HEADED = String.raw`(?=["\x60](?:error|warning|\$\{\w+\})\[A\d{5}\]: )`;
/** A file whose literals are all texts of errors, save the marked ones. */
const TEXT_FILES = ["app/preview/proof/messages.ts"];

const before = (path: string) =>
  TEXT_FILES.includes(path) ? "" : `${GIVEN}|${ALSO}|${HEADED}`;

/**
 * The texts of a file that reach the screen, normalized.
 * Rust: every Japanese string literal outside the tests that is not marked with `NOT_AN_ERROR`. TypeScript: the Japanese literals
 * given to `notifyError`, to a `notify` of a text that is not given the level info, to `new Error`, to the helpers of app/messages.ts,
 * as a refusal's `reason:`, or as the `message:` of an object that is not an info notification, those of `ALSO` and `TEXT_FILES`,
 * and every one with a head; one marked with `NOT_AN_ERROR` is left out.
 */
export const screenTexts = (path: string, source: string): Coded[] => {
  if (path.endsWith(".rs")) {
    const code = withoutNoErrors(withoutTests(source));
    return [...code.matchAll(/"((?:[^"\\]|\\.)*)"/g)]
      .filter((m) => JAPANESE.test(m[1]) && !marked(code, m.index))
      .map((m) => coded(shown(code.slice(Math.max(0, m.index - 80), m.index), normalizeCode(m[1], "rust")), marked(code, m.index, WITHOUT_CODE)));
  }
  const texts = (within: string, literal: string, from: number) =>
    [...within.matchAll(new RegExp(String.raw`(${before(path)})(?:${literal})`, "g"))]
      .map((m) => ({ before: m[1], text: m[2] ?? m[3], template: m[3] !== undefined, at: from + m.index, end: from + m.index + m[0].length }));
  const quoted = String.raw`"((?:[^"\\]|\\.)*)"`;
  return texts(source, `${quoted}|${String.raw`\`((?:[^\`\\]|\\.)*)\``}`, 0)
    // a text handed to a helper in an insertion, as `<p>${esc(withCause("…", error))}</p>`, stands inside the template
    .flatMap((m) => m.template ? [m, ...texts(m.text, quoted, m.at + m.before.length + 1)] : [m])
    .filter(({ before, at }) => !marked(source, at + before.length))
    .filter(({ before, end }) => !/notify\($/.test(before.trimEnd()) || !/^\s*,\s*["']info["']/.test(source.slice(end)))
    .map((m) => ({ ...m, shown: normalizeCode(m.text, "ts") }))
    .filter(({ shown }) => JAPANESE.test(shown))
    .filter(({ before, shown }) => TEXT_FILES.includes(path) || new RegExp(`^(?:${GIVEN})$`).test(before) || HEAD.test(shown) || FAILS.test(shown))
    .filter(({ before, shown, at, end }) => HEAD.test(shown) || !before.startsWith("message:") || notInfo(ownProperties(source, at, end)))
    .map((m) => coded(shown(m.before, m.shown), marked(source, m.at + m.before.length, WITHOUT_CODE)));
};

/** Objects of a TypeScript file whose `message:` has a code of another severity than their literal `level:` (ADR 0376 I4). */
export const wrongLevels = (source: string): string[] =>
  [...source.matchAll(/\bmessage:\s*(?:(?:withCause|internalError)\(\s*)?(?:"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`)/g)].flatMap((m) => {
    const { severity, text } = coded(normalizeCode(m[1] ?? m[2], "ts"));
    if (severity === null) return [];
    const level = /\blevel:\s*["'`](\w+)["'`]/.exec(ownProperties(source, m.index, m.index + m[0].length))?.[1];
    return level === undefined || level === severity ? [] : [`level ${level}, severity ${severity}: ${text}`];
  });

/** How the texts of a kind's files and their codes differ from its list (ADR 0189 I1, ADR 0376 I1). */
export const listProblems = (kind: Kind, inCode: readonly Coded[]): string[] => {
  const key = ({ code, text }: Listed) => `${code ?? "no code"}: ${text}`;
  const list = new Set(kind.texts.map(({ code, text }) => key({ code, text: normalizeListed(text) })));
  const code = new Set(inCode.map(key));
  return [
    ...[...code].filter((t) => !list.has(t)).map((t) => `in the code, not in the list: ${t}`),
    ...[...list].filter((t) => !code.has(t)).map((t) => `in the list, not in the code: ${t}`),
    ...(kind.codes ? inCode.filter((t) => t.code === null).map((t) => `without a code: ${t.text}`) : []),
  ];
};

/** The codes of a kind's rows, save those of the texts that take none. */
const codesOf = ({ texts }: Kind) => texts.flatMap(({ code }) => code === NO_CODE ? [] : [code ?? ""]);

/** The codes that are not `A`, their kind's two digits and three digits, or that two rows of the lists have (ADR 0376 I2). */
export const codeProblems = (kinds: readonly Kind[]): string[] => {
  const all = kinds.flatMap((k) => k.codes ? codesOf(k).map((code) => ({ kind: k.codes!.kind, code })) : []);
  return [
    ...all.filter(({ kind, code }) => !/^A\d{5}$/.test(code) || code.slice(1, 3) !== kind).map(({ kind, code }) => `not a code of the kind ${kind}: ${code}`),
    ...all.filter(({ code }, i) => all.findIndex((other) => other.code === code) !== i).map(({ code }) => `two texts have ${code}`),
  ];
};

/** The numbers below the next one that are not exactly once in the list or among the retired ones, and those not below it (ADR 0376 I3). */
export const numberProblems = (kind: Kind): string[] => {
  const { codes } = kind;
  if (!codes) return [];
  const used = [...codesOf(kind).filter((code) => code), ...codes.retired];
  const below = Array.from({ length: codes.next - 1 }, (_, i) => `A${codes.kind}${String(i + 1).padStart(3, "0")}`);
  return [
    ...below.map((code) => [code, used.filter((u) => u === code).length] as const).filter(([, n]) => n !== 1).map(([code, n]) => `${code} is there ${n} times`),
    ...used.filter((code) => !below.includes(code)).map((code) => `${code} is not below the next number`),
  ];
};
