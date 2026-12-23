// The smallest text edits of style.toml for the style panel (docs/adr/0254 I1): a key's value
// replaced, a key added after the last key of its table, a table added at the end, a key or a
// table removed. Everything else (comments, keys Aleph does not know, other tables) keeps its
// bytes. A table written inline or by dotted keys, and a text that does not read as TOML, are
// not edited, so a table is never written twice.

/** A replacement of the UTF-16 range [from, to) of the text. */
export type Edit = { from: number; to: number; insert: string };
/** A table's path: ["frame-links", "lead"] for `[frame-links.lead]`. */
export type Path = string[];

type Entry = { path: Path; key: string; dotted: boolean; lineFrom: number; lineTo: number; valueFrom: number; valueTo: number };
type Table = { path: Path; array: boolean; headerFrom: number; headerTo: number; entries: Entry[] };
type Scan = { tables: Table[]; root: Entry[] };

/** One change the panel makes, kept so it can be made again on a text that changed outside. */
export type Op =
  | { kind: "set"; table: Path; key: string; value: string }
  | { kind: "remove"; table: Path; key: string }
  | { kind: "drop"; table: Path };

const same = (a: Path, b: Path) => a.length === b.length && a.every((x, i) => x === b[i]);
const prefix = (p: Path, of: Path) => p.length <= of.length && p.every((x, i) => x === of[i]);
const BARE = /^[A-Za-z0-9_-]+$/;

export const tomlString = (s: string): string =>
  `"${s.replace(/[\\"]/g, (c) => `\\${c}`).replace(/\n/g, "\\n").replace(/\t/g, "\\t").replace(/[\u0000-\u001f\u007f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)}"`;
const NUMBER = /^-?\d+(\.\d+)?$/;
const STRING = /^(?:"(?:[^"\\\u0000-\u001f\u007f]|\\["\\bfnrt])*"|'[^'\u0000-\u001f\u007f]*')$/;
/** A field's text as TOML source: a number or a string literal as it is, any other text as a string (docs/adr/0345). */
export const fieldValue = (raw: string): string => {
  const text = raw.trim();
  return NUMBER.test(text) || STRING.test(text) ? text : tomlString(text);
};
export const tomlArray = (xs: string[]): string => `[${xs.map(tomlString).join(", ")}]`;
const keyText = (k: string) => (BARE.test(k) ? k : tomlString(k));
const pathText = (p: Path) => p.map(keyText).join(".");

/** Thrown inside the scan when the text does not read as TOML. */
const BAD = Symbol("not TOML");

/** The tables and keys of the text; null when it does not read as TOML. */
const scan = (text: string): Scan | null => {
  let i = 0;
  const n = text.length;
  const ws = () => { while (i < n && (text[i] === " " || text[i] === "\t")) i++; };
  const comment = () => { if (text[i] === "#") while (i < n && text[i] !== "\n") i++; };
  const eol = () => {
    ws(); comment();
    if (i < n && text[i] === "\r") i++;
    if (i < n && text[i] !== "\n") throw BAD;
    if (i < n) i++;
  };
  const basic = () => { // after the opening quote
    while (i < n && text[i] !== '"') { if (text[i] === "\n") throw BAD; i += text[i] === "\\" ? 2 : 1; }
    if (i >= n) throw BAD;
    i++;
  };
  const literal = () => {
    while (i < n && text[i] !== "'") { if (text[i] === "\n") throw BAD; i++; }
    if (i >= n) throw BAD;
    i++;
  };
  const keyPart = (): string => {
    if (text[i] === '"') {
      const from = i; i++; basic();
      return JSON.parse(text.slice(from, i)) as string;
    }
    if (text[i] === "'") { const from = i + 1; i++; literal(); return text.slice(from, i - 1); }
    const from = i;
    while (i < n && /[A-Za-z0-9_-]/.test(text[i])) i++;
    if (i === from) throw BAD;
    return text.slice(from, i);
  };
  const dottedKey = (): Path => {
    const parts: string[] = [];
    for (;;) { ws(); parts.push(keyPart()); ws(); if (text[i] !== ".") return parts; i++; }
  };
  const gap = () => { // spaces, newlines and comments inside an array
    for (;;) { ws(); comment(); if (text[i] === "\n" || text[i] === "\r") { i++; continue; } return; }
  };
  const value = (): void => {
    if (text.startsWith('"""', i)) {
      i += 3;
      while (i < n && !text.startsWith('"""', i)) i += text[i] === "\\" ? 2 : 1;
      if (i >= n) throw BAD;
      i += 3; while (text[i] === '"') i++;
      return;
    }
    if (text.startsWith("'''", i)) {
      const end = text.indexOf("'''", i + 3);
      if (end < 0) throw BAD;
      i = end + 3; while (text[i] === "'") i++;
      return;
    }
    if (text[i] === '"') { i++; basic(); return; }
    if (text[i] === "'") { i++; literal(); return; }
    if (text[i] === "[") {
      i++;
      for (;;) {
        gap();
        if (text[i] === "]") { i++; return; }
        value(); gap();
        if (text[i] === ",") { i++; continue; }
        if (text[i] === "]") { i++; return; }
        throw BAD;
      }
    }
    if (text[i] === "{") {
      i++; ws();
      if (text[i] === "}") { i++; return; }
      for (;;) {
        dottedKey();
        if (text[i] !== "=") throw BAD;
        i++; ws(); value(); ws();
        if (text[i] === ",") { i++; ws(); continue; }
        if (text[i] === "}") { i++; return; }
        throw BAD;
      }
    }
    const from = i;
    while (i < n && !/[\s,\]}#]/.test(text[i])) i++;
    if (i === from) throw BAD;
  };

  const tables: Table[] = [];
  const root: Entry[] = [];
  let current: Table | null = null;
  try {
    while (i < n) {
      const lineFrom = i;
      ws();
      if (i >= n) break;
      if (text[i] === "#" || text[i] === "\n" || text[i] === "\r") { eol(); continue; }
      if (text[i] === "[") {
        const array = text[i + 1] === "[";
        i += array ? 2 : 1;
        const path = dottedKey();
        if (text[i] !== "]" || (array && text[i + 1] !== "]")) throw BAD;
        i += array ? 2 : 1;
        eol();
        current = { path, array, headerFrom: lineFrom, headerTo: i, entries: [] };
        tables.push(current);
        continue;
      }
      const key = dottedKey();
      if (text[i] !== "=") throw BAD;
      i++; ws();
      const valueFrom = i;
      value();
      const valueTo = i;
      eol();
      const base = current ? current.path : [];
      const entry: Entry = { path: [...base, ...key.slice(0, -1)], key: key[key.length - 1], dotted: key.length > 1, lineFrom, lineTo: i, valueFrom, valueTo };
      (current ? current.entries : root).push(entry);
    }
  } catch (e) {
    if (e === BAD || e instanceof SyntaxError) return null;
    throw e;
  }
  return { tables, root };
};

/** The table written as a header `[path]`; null when the table is written another way, or the text is not TOML. */
const headerOf = (text: string, table: Path): { scan: Scan; table: Table | null } | null => {
  const s = scan(text);
  if (!s) return null;
  const all = [...s.root, ...s.tables.flatMap((t) => t.entries)];
  // a value that is the table or holds it, or a dotted key that writes into it, defines it without its header
  const elsewhere = all.some((e) => prefix([...e.path, e.key], table) || (e.dotted && prefix(table, e.path)));
  if (elsewhere) return null;
  const headers = s.tables.filter((t) => same(t.path, table));
  if (headers.some((t) => t.array) || headers.length > 1) return null;
  return { scan: s, table: headers[0] ?? null };
};

/** Sets a key of a table to a value written in TOML; null when the table cannot be edited as text. */
export const setKey = (text: string, table: Path, key: string, value: string): Edit[] | null => {
  const h = headerOf(text, table);
  if (!h) return null;
  if (!h.table) {
    const lead = text === "" ? "" : text.endsWith("\n") ? "\n" : "\n\n";
    return [{ from: text.length, to: text.length, insert: `${lead}[${pathText(table)}]\n${keyText(key)} = ${value}\n` }];
  }
  const own = h.table.entries.filter((e) => same(e.path, table));
  const e = own.find((x) => x.key === key);
  if (e) return [{ from: e.valueFrom, to: e.valueTo, insert: value }];
  const last = h.table.entries[h.table.entries.length - 1];
  const at = last ? last.lineTo : h.table.headerTo;
  const lead = at === text.length && !text.endsWith("\n") ? "\n" : "";
  return [{ from: at, to: at, insert: `${lead}${keyText(key)} = ${value}\n` }];
};

/** Removes a key of a table; no edit when it is not there. */
export const removeKey = (text: string, table: Path, key: string): Edit[] => {
  const h = headerOf(text, table);
  const e = h?.table?.entries.find((x) => same(x.path, table) && x.key === key);
  return e ? [{ from: e.lineFrom, to: e.lineTo, insert: "" }] : [];
};

/** Removes a table: its header and its keys, with the blank line before it. */
export const removeTable = (text: string, table: Path): Edit[] => {
  const t = headerOf(text, table)?.table;
  if (!t) return [];
  const last = t.entries[t.entries.length - 1];
  const to = last ? last.lineTo : t.headerTo;
  const from = t.headerFrom >= 2 && text[t.headerFrom - 1] === "\n" && text[t.headerFrom - 2] === "\n" ? t.headerFrom - 1 : t.headerFrom;
  return [{ from, to, insert: "" }];
};

/** The text with the edits, which do not overlap, made. */
export const applyEdits = (text: string, edits: Edit[]): string =>
  [...edits].sort((a, b) => b.from - a.from).reduce((t, e) => t.slice(0, e.from) + e.insert + t.slice(e.to), text);

const editsOf = (text: string, op: Op): Edit[] | null =>
  op.kind === "set" ? setKey(text, op.table, op.key, op.value) : op.kind === "remove" ? removeKey(text, op.table, op.key) : removeTable(text, op.table);

const high = (c: number) => c >= 0xd800 && c <= 0xdbff;

/** The one edit from `a` to `b`: what lies between their common start and their common end, never splitting a surrogate pair. */
const between = (a: string, b: string): Edit[] => {
  if (a === b) return [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  if (start > 0 && high(a.charCodeAt(start - 1))) start--;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  if (end > 0 && high(a.charCodeAt(a.length - end - 1))) end--;
  return [{ from: start, to: a.length - end, insert: b.slice(start, b.length - end) }];
};

/**
 * The panel's changes made again on a base text (the editor's buffer, or the file read again
 * after an outside change): the resulting text, the edit from the base to it, and the changes
 * that could not be made.
 */
export const replay = (base: string, ops: Op[]): { text: string; edits: Edit[]; failed: Op[] } => {
  const r = ops.reduce<{ text: string; failed: Op[] }>((acc, op) => {
    const edits = editsOf(acc.text, op);
    return edits ? { text: applyEdits(acc.text, edits), failed: acc.failed } : { text: acc.text, failed: [...acc.failed, op] };
  }, { text: base, failed: [] });
  return { text: r.text, edits: between(base, r.text), failed: r.failed };
};

const entryOf = (text: string, table: Path, key: string): { text: string; e: Entry } | null => {
  const s = scan(text);
  const e = s && [...s.root, ...s.tables.flatMap((t) => t.entries)].find((x) => same(x.path, table) && x.key === key);
  return e ? { text, e } : null;
};

/** The value of a key as TOML source, or null. */
export const readRaw = (text: string, table: Path, key: string): string | null => {
  const r = entryOf(text, table, key);
  return r ? text.slice(r.e.valueFrom, r.e.valueTo) : null;
};

const parseValue = (raw: string): unknown => {
  try {
    // basic strings, arrays of them, numbers and booleans read as JSON once the comments and the final comma are gone
    return JSON.parse(raw.replace(/#[^\n"]*$/gm, "").replace(/,\s*]/g, "]").replace(/'([^'\n]*)'/g, (_, s: string) => JSON.stringify(s)));
  } catch {
    return undefined;
  }
};

/** A string value, or null when it is not there or not a string. */
export const readString = (text: string, table: Path, key: string): string | null => {
  const raw = readRaw(text, table, key);
  const v = raw === null ? undefined : parseValue(raw);
  return typeof v === "string" ? v : null;
};

/** An array of strings, or null when it is not there or not such an array. */
export const readStrings = (text: string, table: Path, key: string): string[] | null => {
  const raw = readRaw(text, table, key);
  const v = raw === null ? undefined : parseValue(raw);
  return Array.isArray(v) && v.every((x) => typeof x === "string") ? v : null;
};

/** The names of the tables `[<group>.<name>]`, in the order written. */
export const tableNames = (text: string, group: string): string[] =>
  [...new Set((scan(text)?.tables ?? []).filter((t) => t.path.length === 2 && t.path[0] === group && !t.array).map((t) => t.path[1]))];

/** The 1-based line of a table's header, or null. */
export const headerLine = (text: string, table: Path): number | null => {
  const t = scan(text)?.tables.find((x) => same(x.path, table));
  return t ? text.slice(0, t.headerFrom).split("\n").length : null;
};
