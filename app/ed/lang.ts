// Reading each kind of sheet into coloured tokens, one line at a time
// (docs/adr/0019). A language takes a line and the state at its start, and
// gives the line's tokens and the state at its end. The highlighter keeps the
// states and reads again only from a changed line until the states agree.
import { startState as gmStart, tokenizeLine as gmLine, type LineState } from "../gm.ts";
import { bareUrls, markdownUrls, type UrlRange } from "./url-ranges.ts";
import type { Text } from "./text.ts";

export type Token = { from: number; to: number; cls: string };
type LineReading<S> = { tokens: Token[]; state: S; urls?: UrlRange[] };
export type Language<S> = { start: () => S; line: (text: string, state: S) => LineReading<S> };

/** A small scanner over one line. */
const scan = (text: string) => {
  let pos = 0;
  const out: Token[] = [];
  const s = {
    get pos() {
      return pos;
    },
    eol: () => pos >= text.length,
    sol: () => pos === 0,
    /** Matches `re` at the position; on success moves past it and, with a class, adds a token. */
    match: (re: RegExp, cls?: string): RegExpExecArray | null => {
      const r = new RegExp(re.source, re.flags.includes("y") ? re.flags : re.flags + "y");
      r.lastIndex = pos;
      const m = r.exec(text);
      if (!m || !m[0].length) return null;
      if (cls) s.push(pos, pos + m[0].length, cls);
      pos += m[0].length;
      return m;
    },
    push: (from: number, to: number, cls: string) => {
      const last = out[out.length - 1];
      if (last && last.cls === cls && last.to === from) last.to = to;
      else if (to > from) out.push({ from, to, cls });
    },
    skip: (n = 1) => void (pos = Math.min(text.length, pos + n)),
    rest: (cls: string) => {
      s.push(pos, text.length, cls);
      pos = text.length;
    },
    tokens: () => out,
  };
  return s;
};

// ---- .gm, from gm.ts ----

const GM_CLASS: Record<string, string> = {
  command: "t-cmd",
  expression: "t-expr",
  comment: "t-comment",
  heading: "t-heading",
  headingMark: "t-mark",
  escape: "t-escape",
  fence: "t-meta",
  code: "t-code-block",
};

const gm: Language<LineState> = {
  start: gmStart,
  line: (text, state) => {
    const r = gmLine(text, state);
    return { tokens: r.tokens.map((t) => ({ from: t.from, to: t.to, cls: GM_CLASS[t.type] })), state: r.state, urls: r.urls };
  },
};

// ---- .emet (Haskell-like, docs/adr/0290, docs/adr/0292) ----

export const EMET_KEYWORD_LIST = [
  "pub", "inline", "block", "filter", "fn", "import", "as", "where", "case", "of",
  "let", "in", "if", "then", "else", "for", "while", "data", "type", "otherwise",
  "newtype", "deriving", "via", "with", "forall", "class", "instance", "default",
  "effect", "perform", "handle", "resume", "assume", "lazy",
] as const;

export const EMET_KEYWORDS = new RegExp(`(${EMET_KEYWORD_LIST.join("|")})(?![A-Za-z0-9_'])`);

const emet: Language<{ comment: boolean }> = {
  start: () => ({ comment: false }),
  line: (text, state) => {
    const s = scan(text);
    let comment = state.comment;
    while (!s.eol()) {
      if (comment) {
        if (s.match(/.*?-\}/, "t-comment")) comment = false;
        else s.rest("t-comment");
        continue;
      }
      if (s.match(/\s+/)) continue;
      if (s.match(/\{-/, "t-comment")) {
        comment = true;
        continue;
      }
      if (s.match(/--.*/, "t-comment")) continue;
      if (s.match(/:"(?:[^"\\]|\\.)*"?/, "t-string")) continue;
      if (s.match(/"(?:[^"\\]|\\.)*"?/, "t-string")) continue;
      if (s.match(/'(?:[^'\\]|\\.)*'?/, "t-string")) continue;
      if (s.match(/:[A-Za-z_][A-Za-z0-9_']*/, "t-constant")) continue;
      if (s.match(/\(\)/, "t-constant")) continue;
      if (s.match(/\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, "t-number")) continue;
      if (s.match(EMET_KEYWORDS, "t-keyword")) continue;
      if (s.match(/[A-Z][A-Za-z0-9_']*/, "t-type")) continue;
      if (s.match(/->|=>|\*\*|\+\+|==|\/=|<=|>=|&&|\|\||:=|[+\-*/%<>=|@?\\.]/, "t-operator")) continue;
      if (s.match(/::|[:()[\]{},;]/, "t-punct")) continue;
      if (s.match(/[a-z_][A-Za-z0-9_']*/, "t-var")) continue;
      s.skip();
    }
    return { tokens: s.tokens(), state: { comment } };
  },
};

// ---- Markdown ----

const md: Language<{ fence: boolean }> = {
  start: () => ({ fence: false }),
  line: (text, state) => {
    const s = scan(text);
    if (/^\s*(```|~~~)/.test(text)) {
      s.rest("t-meta");
      return { tokens: s.tokens(), state: { fence: !state.fence } };
    }
    if (state.fence) {
      s.rest("t-code-block");
      return { tokens: s.tokens(), state };
    }
    const urls = markdownUrls(text);
    if (s.match(/#{1,6}\s.*/, "t-heading")) return { tokens: s.tokens(), state, urls };
    // a task list's mark after the list's (docs/adr/0035)
    if (s.match(/\s*([-*+]|\d+[.)])\s/, "t-keyword")) s.match(/\[[ xX]\](?=\s)/, "t-keyword");
    else s.match(/\s*>/, "t-quote");
    while (!s.eol()) {
      if (s.match(/`[^`]*`/, "t-code")) continue;
      if (s.match(/\\./)) continue;
      // a wikilink (docs/adr/0027): the marks apart from the target, heading and label
      // an embed (docs/adr/0029): its ! is a mark too
      const at = s.pos;
      const bang = s.match(/!(?=\[\[[^[\]]+\]\])/, "t-mark");
      const w = s.match(/\[\[([^[\]]+)\]\]/);
      if (bang && !w) continue;
      if (w) {
        let o = bang ? at + 1 : at;
        s.push(o, o + 2, "t-mark");
        o += 2;
        for (const part of w[1].split(/([#|])/)) {
          s.push(o, o + part.length, part === "#" || part === "|" ? "t-mark" : "t-wikilink");
          o += part.length;
        }
        s.push(o, o + 2, "t-mark");
        continue;
      }
      if (s.match(/~~(?=\S).*?\S~~/, "t-del")) continue;
      if (s.match(/<(?:https?|mailto):[^\s<>]+>/i, "t-link")) continue;
      if ((s.pos === 0 || !/[A-Za-z0-9]/.test(text[s.pos - 1])) && s.match(/(?:https?:\/\/|www\.)[A-Za-z0-9\-._~:/?#@!$&'*+,;=%]*[A-Za-z0-9/]/i, "t-link")) continue;
      if (s.match(/(\*\*|__)(?=\S).*?\S\1/, "t-strong")) continue;
      if (s.match(/(\*|_)(?=\S).*?\S\1/, "t-em")) continue;
      if (s.match(/!?\[[^\]]*\]\([^)]*\)/, "t-link")) continue;
      s.skip();
    }
    return { tokens: s.tokens(), state, urls };
  },
};

// ---- TOML ----

/**
 * `multi` is the close mark of an open multi-line string; `open` is the open
 * brackets, innermost last: `[` an array, `{` an inline table (docs/adr/0219).
 */
type TomlState = { multi: string | null; open: string };

/** An unindented line in the form of a table heading, read as one whatever is open. */
const TOML_HEADING = /^\[\[?[^\],]+\]\]?\s*(#.*)?$/;

const toml: Language<TomlState> = {
  start: () => ({ multi: null, open: "" }),
  line: (text, state) => {
    const s = scan(text);
    let multi = state.multi;
    let open = state.open;
    const inArray = () => open.endsWith("[");
    // Whether the scanner is at a value (true) or at a key (false).
    let afterEq = inArray();
    if (multi) {
      const end = text.indexOf(multi);
      if (end < 0) {
        s.rest("t-string");
        return { tokens: s.tokens(), state };
      }
      s.push(0, end + 3, "t-string");
      s.skip(end + 3);
      multi = null;
      afterEq = true;
    } else if (TOML_HEADING.test(text)) {
      s.match(/\[\[?[^\],]+\]\]?/, "t-heading");
      s.match(/\s*#.*/, "t-comment");
      return { tokens: s.tokens(), state: { multi, open: "" } };
    }
    while (!s.eol()) {
      if (s.match(/\s+/)) continue;
      if (s.match(/#.*/, "t-comment")) continue;
      const m = s.match(/"""|'''/);
      if (m) {
        const close = text.indexOf(m[0], s.pos);
        if (close < 0) {
          s.push(s.pos - 3, text.length, "t-string");
          return { tokens: s.tokens(), state: { multi: m[0], open } };
        }
        s.push(s.pos - 3, close + 3, "t-string");
        s.skip(close + 3 - s.pos);
        continue;
      }
      if (s.match(/"(?:[^"\\]|\\.)*"?|'[^']*'?/, afterEq ? "t-string" : "t-attr")) continue;
      if (s.match(/=/, "t-operator")) {
        afterEq = true;
        continue;
      }
      if (afterEq && s.match(/(true|false)\b/, "t-keyword")) continue;
      if (afterEq && s.match(/[+-]?\d[\d_:.eE+-]*(T[\d:.]+)?Z?/, "t-number")) continue;
      if (!afterEq && s.match(/[\w.-]+/, "t-attr")) continue;
      const p = s.match(/[,{}[\]]/);
      if (p) {
        const c = p[0];
        if (c === ",") afterEq = inArray();
        else if (c === "[" || c === "{") {
          // Only a bracket at a value opens; an array reads values, a table keys.
          if (afterEq) {
            open += c;
            afterEq = c === "[";
          }
        } else if (open.endsWith(c === "]" ? "[" : "{")) {
          open = open.slice(0, -1);
          afterEq = true; // the rest of the closed value, up to the next comma
        }
        continue;
      }
      s.skip();
    }
    return { tokens: s.tokens(), state: { multi, open } };
  },
};

// ---- XML (SVG) ----

const xml: Language<{ comment: boolean; inTag: boolean }> = {
  start: () => ({ comment: false, inTag: false }),
  line: (text, state) => {
    const s = scan(text);
    let { comment, inTag } = state;
    while (!s.eol()) {
      if (comment) {
        if (s.match(/.*?-->/, "t-comment")) comment = false;
        else s.rest("t-comment");
        continue;
      }
      if (inTag) {
        if (s.match(/\s+/)) continue;
        if (s.match(/\/?>|\?>/, "t-tag")) {
          inTag = false;
          continue;
        }
        if (s.match(/[\w:.-]+/, "t-attr")) continue;
        if (s.match(/=/, "t-operator")) continue;
        if (s.match(/"[^"]*"?|'[^']*'?/, "t-string")) continue;
        s.skip();
        continue;
      }
      if (s.match(/<!--/, "t-comment")) {
        comment = true;
        continue;
      }
      if (s.match(/<\/?[\w:.-]+|<\?[\w-]+|<!\w+/, "t-tag")) {
        inTag = true;
        continue;
      }
      s.skip();
    }
    return { tokens: s.tokens(), state: { comment, inTag } };
  },
};

// ---- Mermaid ----

const mermaid: Language<null> = {
  start: () => null,
  line: (text) => {
    const s = scan(text);
    s.match(/\s*(graph|flowchart|sequenceDiagram|classDiagram|stateDiagram(-v2)?|erDiagram|gantt|pie|journey|gitGraph|mindmap|timeline|quadrantChart|requirementDiagram|C4Context)\b/, "t-keyword");
    while (!s.eol()) {
      if (s.match(/%%.*/, "t-comment")) continue;
      if (s.match(/(subgraph|end|participant|actor|section|title|dateFormat|class|state|note|loop|alt|else|opt|par|and|rect|direction)\b/, "t-keyword")) continue;
      if (s.match(/"(?:[^"\\]|\\.)*"/, "t-string")) continue;
      if (s.match(/\|[^|]*\|/, "t-string")) continue;
      if (s.match(/-{2,}>?|={2,}>|-\.+->?|<-+>?|->>|-->>|-x|--o|:::?/, "t-operator")) continue;
      if (s.match(/[[({][^\])}]*[\])}]/, "t-string")) continue;
      s.skip();
    }
    return { tokens: s.tokens(), state: null };
  },
};

// ---- JSON, JSONC, JSON5, JSON Lines (docs/adr/0021) ----

type JsonState = { comment: boolean; str: string | null };
const JSON_NUM = /[+-]?(?:Infinity|NaN|0[xX][0-9a-fA-F]*|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d*)?)/y;
const JSON_WORD = /[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*/uy;

/** A string is a key when a colon follows it on the line (spaces between). */
const keyAhead = (text: string, at: number) => /^\s*:/.test(text.slice(at));

const jsonLanguage = (comments: boolean, json5: boolean): Language<JsonState> => ({
  start: () => ({ comment: false, str: null }),
  line: (text, state) => {
    const s = scan(text);
    let { comment, str } = state;
    // a string carried over from the line before (JSON5's backslash at the end of a line)
    const string = (q: string, from: number) => {
      let i = from;
      for (; i < text.length; i++) {
        if (text[i] === "\\") {
          i++;
          continue;
        }
        if (text[i] === q) break;
      }
      const closed = i < text.length;
      const end = closed ? i + 1 : text.length;
      const cont = !closed && json5 && text.endsWith("\\") ? q : null;
      return { end, cont };
    };
    if (str) {
      const r = string(str, 0);
      s.push(0, r.end, "t-string");
      s.skip(r.end);
      str = r.cont;
    }
    while (!s.eol()) {
      if (comment) {
        if (s.match(/.*?\*\//, "t-comment")) comment = false;
        else s.rest("t-comment");
        continue;
      }
      if (s.match(/\s+/)) continue;
      if (comments && s.match(/\/\/.*/, "t-comment")) continue;
      if (comments && s.match(/\/\*/, "t-comment")) {
        comment = true;
        continue;
      }
      const c = text[s.pos];
      if (c === '"' || (json5 && c === "'")) {
        const from = s.pos;
        const r = string(c, from + 1);
        s.push(from, r.end, r.end < text.length || r.cont === null ? (keyAhead(text, r.end) ? "t-attr" : "t-string") : "t-string");
        s.skip(r.end - from);
        str = r.cont;
        continue;
      }
      if (s.match(/(?:true|false|null)\b/, "t-keyword")) continue;
      if (/[\d.+-]/.test(c) || (json5 && /^(?:Infinity|NaN)\b/.test(text.slice(s.pos)))) {
        JSON_NUM.lastIndex = s.pos;
        const m = JSON_NUM.exec(text);
        if (m && m[0]) {
          s.push(s.pos, s.pos + m[0].length, "t-number");
          s.skip(m[0].length);
          continue;
        }
      }
      if (json5) {
        JSON_WORD.lastIndex = s.pos;
        const w = JSON_WORD.exec(text);
        if (w) {
          const end = s.pos + w[0].length;
          if (keyAhead(text, end)) s.push(s.pos, end, "t-attr");
          s.skip(w[0].length);
          continue;
        }
      }
      if (s.match(/[{}[\]:,]/, "t-punct")) continue;
      s.skip();
    }
    return { tokens: s.tokens(), state: { comment, str } };
  },
});

const json = jsonLanguage(false, false);
const jsonc = jsonLanguage(true, false);
const json5 = jsonLanguage(true, true);

const none: Language<null> = { start: () => null, line: () => ({ tokens: [], state: null }) };

const txt: Language<null> = { start: () => null, line: text => ({ tokens: [], state: null, urls: bareUrls(text) }) };

export const languageOf = (kind: string): Language<any> => ({ gm, emet, md, txt, toml, svg: xml, mmd: mermaid, json, jsonc, json5, jsonl: json })[kind] ?? none;

// ---- the highlighter ----

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Tokens of the lines of a document, read lazily. `changed(line, removed, added)`
 * says which lines a change replaced; reading starts again from the first of them
 * and stops once a line ends in the state it ended in before.
 */
export const createHighlighter = (lang: Language<any>) => {
  // ends[i]: the state at the end of line i+1; toks[i]: its tokens; valid: lines read and still right
  let ends: unknown[] = [];
  let readings: LineReading<unknown>[] = [];
  let valid = 0;
  let dirtyTo = 0; // the last changed line: reading goes at least this far before trusting old states
  let read = 0;
  const readUpTo = (doc: Text, n: number) => {
    const target = Math.min(n, doc.lines);
    while (valid < target) {
      const i = valid;
      const startState = i === 0 ? lang.start() : ends[i - 1];
      const r = lang.line(doc.line(i + 1).text, startState);
      read++;
      const before = ends[i];
      ends[i] = r.state;
      readings[i] = r;
      valid = i + 1;
      // past the changed lines with the same end state: the rest is still right
      if (valid >= dirtyTo && before !== undefined && same(before, r.state) && ends.length > valid) {
        valid = Math.min(ends.length, doc.lines);
        dirtyTo = 0;
      }
    }
  };
  return {
    tokens: (doc: Text, line: number): Token[] => {
      readUpTo(doc, line);
      return readings[line - 1]?.tokens ?? [];
    },
    urls: (doc: Text, line: number): readonly UrlRange[] => {
      readUpTo(doc, line);
      return readings[line - 1]?.urls ?? [];
    },
    /** Lines `line`..`line+removed-1` were replaced by `added` lines (default: one line changed). */
    changed: (line: number, removed = 1, added = removed) => {
      // lines changed in place keep their old end states for the comparison; inserted lines have none
      if (removed !== added) {
        ends.splice(line - 1, removed, ...new Array(added).fill(undefined));
        readings.splice(line - 1, removed, ...new Array(added).fill(undefined));
      }
      // the line after the changed ones keeps its old end state for the comparison
      valid = Math.min(valid, line - 1);
      dirtyTo = Math.max(dirtyTo, line - 1 + added);
    },
    reset: () => {
      ends = [];
      readings = [];
      valid = 0;
      dirtyTo = 0;
    },
    stats: () => ({ read }),
  };
};

export type Highlighter = ReturnType<typeof createHighlighter>;
