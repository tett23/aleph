// The formatting toolbar's edits (docs/adr/0191), without the DOM: each item
// turns the text and the selection into one replacement and the selection after
// it. Golem's notation: inline commands `[name: word]`, paragraph alignment by a
// fenced `@style <paragraph style> align="…"`, character styles of style.toml.

export type Sel = { from: number; to: number };
export type FormatEdit = { from: number; to: number; insert: string; select: { anchor: number; head: number } };
export type Align = "left" | "center" | "right";

/** A word written in a command's prose slot: `[`, `]`, `|` and `\` escaped with `\`. */
export const escapeProse = (s: string) => s.replace(/[\\[\]|]/g, (c) => "\\" + c);

const ordered = (s: Sel): Sel => ({ from: Math.min(s.from, s.to), to: Math.max(s.from, s.to) });

/**
 * Wraps the selected word in `[head: word]` (`head` is "kenten", "style deleted", …).
 * With nothing selected, inserts `[head: ]` with the caret after ": ";
 * otherwise the caret goes after the closing bracket.
 */
export const wrapInline = (text: string, s: Sel, head: string): FormatEdit => {
  const { from, to } = ordered(s);
  const open = `[${head}: `;
  const insert = `${open}${escapeProse(text.slice(from, to))}]`;
  const caret = from === to ? from + open.length : from + insert.length;
  return { from, to, insert, select: { anchor: caret, head: caret } };
};

export const RUBY_PLACEHOLDER = "読み";

/** Wraps the selected word in `[ruby reading: word]`; without a reading the placeholder 読み is put and selected. */
export const rubyEdit = (text: string, s: Sel, reading?: string): FormatEdit => {
  const given = reading?.trim();
  const e = wrapInline(text, s, `ruby ${given ? escapeProse(given) : RUBY_PLACEHOLDER}`);
  if (given) return e;
  const at = e.from + "[ruby ".length;
  return { ...e, select: { anchor: at, head: at + RUBY_PLACEHOLDER.length } };
};

/** The labels of the three alignments: by the line's ends horizontally, 天付き and 地付き vertically. */
export const alignLabels = (vertical: boolean): Record<Align, string> =>
  vertical ? { left: "天付き", center: "中央", right: "地付き" } : { left: "左揃え", center: "中央揃え", right: "右揃え" };

// ---- lines and paragraphs

type Line = { text: string; from: number; to: number };

const linesOf = (text: string): Line[] => {
  let at = 0;
  return text.split("\n").map((t) => {
    const l = { text: t, from: at, to: at + t.length };
    at += t.length + 1;
    return l;
  });
};

const lineIndex = (lines: Line[], offset: number) => {
  const i = lines.findIndex((l) => offset <= l.to);
  return i < 0 ? lines.length - 1 : i;
};

const isBlank = (t: string) => /^\s*$/.test(t);
const isFence = (t: string) => /^\s*:::\s*$/.test(t);
const isCommand = (t: string) => /^\s*@/.test(t);
/** A line of a paragraph's text: not blank, not a fence, not a block command. */
const isBody = (t: string) => !isBlank(t) && !isFence(t) && !isCommand(t);
const indentOf = (t: string) => /^\s*/.exec(t)![0];
const styleName = (t: string) => /^\s*@style\s+([^\s"=]+)/.exec(t)?.[1];
/** The form the alignment items insert: `@style <name> align="…"` and nothing else. */
const OWN = /^(\s*@style\s+[^\s"=]+\s+align=")([^"]*)("\s*)$/;

type Fence = { header: number; open: number; close: number };

/** The fenced bodies (`@command` then `:::` … `:::`) of the text, by their lines. */
const fences = (lines: Line[]): Fence[] => {
  const stack: { header: number; open: number }[] = [];
  const out: Fence[] = [];
  lines.forEach((l, i) => {
    if (!isFence(l.text)) return;
    if (i > 0 && isCommand(lines[i - 1].text)) stack.push({ header: i - 1, open: i });
    else {
      const f = stack.pop();
      if (f) out.push({ ...f, close: i });
    }
  });
  return out;
};

/** The fences around a line, innermost first. */
const around = (lines: Line[], i: number) =>
  fences(lines)
    .filter((f) => f.open < i && i < f.close)
    .sort((a, b) => b.open - a.open);

/** The paragraph style a line of a paragraph is in: the innermost @style body around it, or body. */
const paragraphStyle = (lines: Line[], first: number): string => {
  const candidates: { at: number; name: string }[] = [];
  // the one block directly after @style
  const before = lines[first - 1]?.text;
  const direct = before !== undefined && styleName(before);
  if (direct) candidates.push({ at: first - 1, name: direct });
  // a fenced body
  const fenced = around(lines, first).find((f) => styleName(lines[f.header].text));
  if (fenced) candidates.push({ at: fenced.header, name: styleName(lines[fenced.header].text)! });
  // an indented body: the nearest line above with less indent
  const depth = indentOf(lines[first].text).length;
  if (depth > 0) {
    for (let i = first - 1; i >= 0; i--) {
      const t = lines[i].text;
      if (isBlank(t) || indentOf(t).length >= depth) continue;
      const name = styleName(t);
      if (name) candidates.push({ at: i, name });
      break;
    }
  }
  return candidates.sort((a, b) => b.at - a.at)[0]?.name ?? "body";
};

/** The lines of the paragraphs a selection touches: the first and the last, or null when it touches none. */
const paragraphs = (lines: Line[], s: Sel): { first: number; last: number } | null => {
  const { from, to } = ordered(s);
  let first = lineIndex(lines, from);
  let last = lineIndex(lines, to);
  if (last > first && lines[last].from === to) last--;
  while (first <= last && !isBody(lines[first].text)) first++;
  while (last >= first && !isBody(lines[last].text)) last--;
  if (first > last) return null;
  while (first > 0 && isBody(lines[first - 1].text)) first--;
  while (last < lines.length - 1 && isBody(lines[last + 1].text)) last++;
  return { first, last };
};

/**
 * Aligns the selected paragraphs (or the caret's): wraps them in a fenced
 * `@style <paragraph style> align="…"`, their characters unchanged. Paragraphs
 * already in that form, and only them, have the value changed instead.
 */
export const alignEdit = (text: string, s: Sel, align: Align): FormatEdit | null => {
  const lines = linesOf(text);
  const p = paragraphs(lines, s);
  if (!p) return null;
  const sel = { anchor: s.from, head: s.to };
  const own = around(lines, p.first).find((f) => OWN.test(lines[f.header].text) && f.open < p.first && p.last < f.close);
  if (own && own.open === own.header + 1) {
    const header = lines[own.header];
    const insert = header.text.replace(OWN, `$1${align}$3`);
    const shift = insert.length - header.text.length;
    return { from: header.from, to: header.to, insert, select: { anchor: sel.anchor + shift, head: sel.head + shift } };
  }
  const indent = indentOf(lines[p.first].text);
  const head = `${indent}@style ${paragraphStyle(lines, p.first)} align="${align}"\n${indent}:::\n`;
  const from = lines[p.first].from;
  const to = lines[p.last].to;
  return { from, to, insert: head + text.slice(from, to) + `\n${indent}:::`, select: { anchor: sel.anchor + head.length, head: sel.head + head.length } };
};

/** Takes off the inserted form of alignment around the caret's paragraph; null when it is in none. */
export const unalignEdit = (text: string, s: Sel): FormatEdit | null => {
  const lines = linesOf(text);
  const i = lineIndex(lines, s.to);
  const f = around(lines, i).find((x) => OWN.test(lines[x.header].text));
  if (!f) return null;
  const from = lines[f.header].from;
  const bodyFrom = lines[f.open].to + 1;
  const bodyTo = f.close > f.open + 1 ? lines[f.close - 1].to : bodyFrom;
  const insert = text.slice(bodyFrom, bodyTo);
  const shift = bodyFrom - from;
  const map = (x: number) => Math.max(from, Math.min(x - shift, from + insert.length));
  return { from, to: lines[f.close].to, insert, select: { anchor: map(s.from), head: map(s.to) } };
};

// ---- the character styles of style.toml

export type CharStyle = { name: string; underline: boolean; strikethrough: boolean };
export type Decoration = "underline" | "strikethrough";

const tableName = (raw: string) => raw.trim().replace(/^"(.*)"$/, "$1");

/** The character styles of style.toml (`[character-styles.<name>]`), with whether each draws an underline or a strikethrough. */
export const characterStyles = (toml: string): CharStyle[] => {
  const out: CharStyle[] = [];
  let current: CharStyle | null = null;
  const styleOf = (name: string) => {
    const found = out.find((x) => x.name === name);
    if (found) return found;
    const made = { name, underline: false, strikethrough: false };
    out.push(made);
    return made;
  };
  for (const raw of toml.split("\n")) {
    const line = raw.replace(/#.*$/, "").trim();
    const header = /^\[\s*character-styles\s*\.\s*("[^"]*"|[A-Za-z0-9_-]+)\s*(?:\.\s*(underline|strikethrough)\s*)?\]$/.exec(line);
    if (header) {
      current = styleOf(tableName(header[1]));
      if (header[2]) {
        current[header[2] as Decoration] = true;
        current = null;
      }
      continue;
    }
    if (line.startsWith("[")) {
      current = null;
      continue;
    }
    const key = /^(underline|strikethrough)\s*=\s*(.*)$/.exec(line);
    if (current && key) current[key[1] as Decoration] = key[2].trim() !== "false";
  }
  return out;
};

/** The definition to add for a line, under a name not yet used, and style.toml with it. */
export const styleAddition = (toml: string, line: Decoration): { name: string; added: string; text: string } => {
  const used = new Set(characterStyles(toml).map((x) => x.name));
  let name: string = line;
  for (let n = 2; used.has(name); n++) name = `${line}-${n}`;
  const added = `[character-styles.${name}]\n${line} = true\n`;
  const base = toml.trim() === "" ? "" : toml.replace(/\n*$/, "\n") + "\n";
  return { name, added, text: base + added };
};

/**
 * Adds a character style drawing the line to style.toml, after showing the
 * definition and only when the writer confirms (I5); the style's name, or null.
 */
export const addCharacterStyle = async (
  deps: { read: () => Promise<string>; write: (text: string) => Promise<void>; confirm: (added: string) => Promise<boolean> },
  line: Decoration,
): Promise<string | null> => {
  const a = styleAddition(await deps.read(), line);
  if (!(await deps.confirm(a.added))) return null;
  await deps.write(a.text);
  return a.name;
};
