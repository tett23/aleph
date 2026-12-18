// Display-only parser for the golem-regex dialect (docs/adr/0244, Golem docs/golem-regex/specifications.md).
// Produces a syntax tree with UTF-16 half-open ranges [from, to) for bidirectional selection.

export type ClassItem =
  | { type: "char"; text: string }
  | { type: "range"; from: string; to: string }
  | { type: "escape"; text: string; meaning: string }
  | { type: "posix"; name: string; meaning: string };

export type Kind =
  | { type: "Sequence" }
  | { type: "Choice" }
  | { type: "Group" }
  | { type: "Literal"; text: string }
  | { type: "Escape"; text: string; meaning: string }
  | { type: "Class"; text: string; negated: boolean; items: ClassItem[] }
  | { type: "Repeat"; min: number; max: number | null; greedy: boolean }
  | { type: "Boundary"; text: string; meaning: string }
  | { type: "Assertion"; direction: "ahead" | "behind"; positive: boolean }
  | { type: "ResetStart" }
  | { type: "IgnoreCase" };

export type Node = {
  id: string;
  from: number;
  to: number;
  kind: Kind;
  children: Node[];
};

export type ParseResult =
  | { ok: true; root: Node }
  | { ok: false; offset: number; message: string };

const ESCAPE_MEANINGS: Record<string, string> = {
  t: "タブ",
  n: "行の区切り",
  d: "数字 (Nd)",
  D: "数字以外",
  w: "語の文字 (L, M, Nd, Pc)",
  W: "語の文字以外",
  s: "空白 (White_Space)",
  S: "空白以外",
  l: "小文字 (Ll)",
  u: "大文字 (Lu)",
};

const POSIX_MEANINGS: Record<string, string> = {
  alpha: "英字・文字 (L)",
  digit: "数字 (Nd)",
  alnum: "文字と数字 (L, Nd)",
  upper: "大文字 (Lu)",
  lower: "小文字 (Ll)",
  space: "空白 (White_Space)",
  punct: "句読点・記号 (P)",
};

const UNICODE_CATEGORIES = new Set([
  "L", "Lu", "Ll", "Lt", "Lm", "Lo",
  "M", "Mn", "Mc", "Me",
  "N", "Nd", "Nl", "No",
  "P", "Pc", "Pd", "Ps", "Pe", "Pi", "Pf", "Po",
  "S", "Sm", "Sc", "Sk", "So",
  "Z", "Zs", "Zl", "Zp",
  "C", "Cc", "Cf", "Cs", "Co", "Cn",
  "Letter", "Mark", "Number", "Punctuation", "Symbol", "Separator", "Other",
]);

const BOUNDARY_MEANINGS: Record<string, string> = {
  "^": "段落の先頭",
  "$": "段落の末尾",
  "\\b": "語の境界",
  "\\B": "語の境界以外",
};

const isAsciiAlphaNum = (ch: string): boolean => /^[A-Za-z0-9]$/.test(ch);
const isHexDigit = (ch: string): boolean => /^[0-9A-Fa-f]$/.test(ch);

type ParseFail = { readonly parseFail: true; readonly offset: number; readonly message: string };
const isParseFail = (e: unknown): e is ParseFail =>
  typeof e === "object" && e !== null && (e as ParseFail).parseFail === true;

/** Fixed character length of a node, or null if variable-length (for lookbehind validation). */
const fixedLength = (node: Node): number | null => {
  switch (node.kind.type) {
    case "Literal":
    case "Escape":
    case "Class":
      return 1;
    case "Boundary":
    case "Assertion":
    case "ResetStart":
    case "IgnoreCase":
      return 0;
    case "Group":
      return node.children.length === 1 ? fixedLength(node.children[0]) : 0;
    case "Sequence": {
      let sum = 0;
      for (const c of node.children) {
        const len = fixedLength(c);
        if (len === null) return null;
        sum += len;
      }
      return sum;
    }
    case "Choice": {
      if (node.children.length === 0) return 0;
      const first = fixedLength(node.children[0]);
      if (first === null) return null;
      for (let i = 1; i < node.children.length; i++) {
        if (fixedLength(node.children[i]) !== first) return null;
      }
      return first;
    }
    case "Repeat": {
      if (node.kind.max === null || node.kind.min !== node.kind.max) return null;
      const inner = node.children.length === 1 ? fixedLength(node.children[0]) : 0;
      return inner === null ? null : inner * node.kind.min;
    }
  }
};

/** Parses a golem-regex pattern into a syntax tree with UTF-16 ranges. */
export const parseGolemRegex = (pattern: string): ParseResult => {
  if (pattern.length === 0) {
    return { ok: false, offset: 0, message: "空の正規表現は書けません" };
  }

  let pos = 0;
  let nextId = 0;
  let lookaroundDepth = 0;

  const makeNode = (from: number, to: number, kind: Kind, children: Node[] = []): Node => ({
    id: `n${nextId++}`,
    from,
    to,
    kind,
    children,
  });

  const fail = (offset: number, message: string): never => {
    throw { parseFail: true, offset, message } satisfies ParseFail;
  };

  const readCodePoint = (): string => {
    const cp = pattern.codePointAt(pos);
    if (cp === undefined) return fail(pos, "式が途中で終わっています");
    const ch = String.fromCodePoint(cp);
    pos += ch.length;
    return ch;
  };

  const parseHexEscape = (start: number): { text: string; meaning: string } => {
    // pos is right after \x
    if (pattern[pos] === "{") {
      pos++;
      const hexStart = pos;
      while (pos < pattern.length && pattern[pos] !== "}") {
        if (!isHexDigit(pattern[pos])) fail(pos, "\\x{...} は 16 進数で書きます");
        pos++;
      }
      if (pos >= pattern.length) fail(start, "\\x{...} が閉じていません");
      const hex = pattern.slice(hexStart, pos);
      pos++; // '}'
      if (hex.length < 1 || hex.length > 8) fail(start, "\\x{...} は 1〜8 桁で書きます");
      const cp = Number.parseInt(hex, 16);
      if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
        fail(start, "サロゲートまたは U+10FFFF を超える符号位置は使えません");
      }
      return { text: pattern.slice(start, pos), meaning: `U+${hex.toUpperCase()}` };
    }
    const h1 = pattern[pos];
    const h2 = pattern[pos + 1];
    if (!h1 || !h2 || !isHexDigit(h1) || !isHexDigit(h2)) {
      fail(start, "\\xHH は 16 進数 2 桁で書きます");
    }
    pos += 2;
    const hex = pattern.slice(start + 2, pos).toUpperCase();
    return { text: pattern.slice(start, pos), meaning: `U+${hex}` };
  };

  const parseUnicodeCategory = (start: number, negated: boolean): { text: string; meaning: string } => {
    if (pattern[pos] !== "{") fail(start, "\\p{名前} / \\P{名前} の形で書きます");
    pos++;
    const nameStart = pos;
    while (pos < pattern.length && pattern[pos] !== "}") pos++;
    if (pos >= pattern.length) fail(start, "\\p{...} が閉じていません");
    const name = pattern.slice(nameStart, pos);
    pos++;
    if (!UNICODE_CATEGORIES.has(name)) {
      fail(start, `未知の Unicode カテゴリーです: ${name}`);
    }
    return {
      text: pattern.slice(start, pos),
      meaning: negated ? `カテゴリー ${name} 以外` : `カテゴリー ${name}`,
    };
  };

  const parseClassEscape = (start: number): { item: ClassItem; charVal: number | null } => {
    // pos is right after '\'
    if (pos >= pattern.length) fail(start, "エスケープが途中で終わっています");
    const ch = readCodePoint();
    if (ch === "b") fail(start, "文字クラスの中で \\b は使えません");
    if (ch === "x") {
      const hex = parseHexEscape(start);
      return { item: { type: "escape", text: hex.text, meaning: hex.meaning }, charVal: Number.parseInt(hex.meaning.slice(2), 16) };
    }
    if (ch === "p" || ch === "P") {
      const cat = parseUnicodeCategory(start, ch === "P");
      return { item: { type: "escape", text: cat.text, meaning: cat.meaning }, charVal: null };
    }
    if (ch in ESCAPE_MEANINGS) {
      const charVal = ch === "t" ? 0x09 : ch === "n" ? 0x0a : null;
      return { item: { type: "escape", text: `\\${ch}`, meaning: ESCAPE_MEANINGS[ch] }, charVal };
    }
    if (!isAsciiAlphaNum(ch)) {
      return { item: { type: "escape", text: `\\${ch}`, meaning: `文字 ${ch}` }, charVal: ch.codePointAt(0)! };
    }
    return fail(start, `対応していないエスケープです: \\${ch}`);
  };

  const parseCharClass = (): Node => {
    const start = pos;
    pos++; // '['
    let negated = false;
    if (pattern[pos] === "^") {
      negated = true;
      pos++;
    }
    const items: ClassItem[] = [];
    let first = true;
    while (pos < pattern.length) {
      const ch = pattern[pos];
      if (ch === "]" && !first) {
        pos++;
        return makeNode(start, pos, { type: "Class", text: pattern.slice(start, pos), negated, items });
      }
      first = false;

      if (ch === "~") fail(pos, "文字クラスの中でエスケープしない ~ は使えません");

      // POSIX [:name:]
      if (ch === "[" && pattern[pos + 1] === ":") {
        const posixStart = pos;
        const close = pattern.indexOf(":]", pos + 2);
        if (close >= 0) {
          const name = pattern.slice(pos + 2, close);
          if (name in POSIX_MEANINGS) {
            pos = close + 2;
            items.push({ type: "posix", name, meaning: POSIX_MEANINGS[name] });
            continue;
          }
        }
        fail(posixStart, "未知の POSIX 文字クラスです");
      }

      let leftText: string;
      let leftCode: number | null;
      let leftItem: ClassItem;
      if (ch === "\\") {
        const escStart = pos;
        pos++;
        const parsed = parseClassEscape(escStart);
        leftItem = parsed.item;
        leftCode = parsed.charVal;
        leftText = pattern.slice(escStart, pos);
      } else {
        const c = readCodePoint();
        leftText = c;
        leftCode = c.codePointAt(0)!;
        leftItem = { type: "char", text: c };
      }

      // Check range a-z (only when next is '-' and not followed by ']')
      if (pattern[pos] === "-" && pattern[pos + 1] !== undefined && pattern[pos + 1] !== "]") {
        if (leftCode === null) fail(pos, "範囲の端に文字クラスは使えません");
        const dashPos = pos;
        pos++; // '-'
        let rightText: string;
        let rightCode: number | null;
        if (pattern[pos] === "\\") {
          const escStart = pos;
          pos++;
          const parsed = parseClassEscape(escStart);
          rightCode = parsed.charVal;
          rightText = pattern.slice(escStart, pos);
        } else {
          if (pattern[pos] === "~") fail(pos, "文字クラスの中でエスケープしない ~ は使えません");
          const c = readCodePoint();
          rightText = c;
          rightCode = c.codePointAt(0)!;
        }
        if (rightCode === null) return fail(dashPos, "範囲の端に文字クラスは使えません");
        if (leftCode! > rightCode) return fail(dashPos, `範囲の前後が逆転しています: ${leftText}-${rightText}`);
        items.push({ type: "range", from: leftText, to: rightText });
      } else {
        items.push(leftItem);
      }
    }
    return fail(start, "文字クラス [ が閉じていません");
  };

  const tryParseQuantifier = (): { min: number; max: number | null; greedy: boolean; end: number } | null => {
    if (pos >= pattern.length) return null;
    const ch = pattern[pos];
    let min: number;
    let max: number | null;
    let qEnd = pos;

    if (ch === "*") {
      min = 0; max = null; qEnd = pos + 1;
    } else if (ch === "+") {
      min = 1; max = null; qEnd = pos + 1;
    } else if (ch === "?") {
      min = 0; max = 1; qEnd = pos + 1;
    } else if (ch === "{") {
      const m = /^\{(\d+)(?:,(\d*))?\}/.exec(pattern.slice(pos));
      if (!m) return null; // Literal '{' like {x} or {,3}
      min = Number(m[1]);
      max = m[2] === undefined ? min : m[2] === "" ? null : Number(m[2]);
      if (min > 65535 || (max !== null && max > 65535)) {
        fail(pos, "繰り返しの回数は 65535 までです");
      }
      if (max !== null && min > max) {
        fail(pos, `最小回数 ${min} が最大回数 ${max} より大きいです`);
      }
      qEnd = pos + m[0].length;
    } else {
      return null;
    }

    pos = qEnd;
    let greedy = true;
    if (pattern[pos] === "+") fail(pos, "所有的な量指定子は使えません");
    if (pattern[pos] === "?") {
      greedy = false;
      pos++;
    }
    return { min, max, greedy, end: pos };
  };

  const parseAtom = (): Node => {
    const start = pos;
    const ch = pattern[pos];

    if (ch === "*" || ch === "+" || ch === "?") {
      fail(start, "量指定子の前に対象がありません");
    }
    if (ch === "{") {
      const m = /^\{(\d+)(?:,(\d*))?\}/.exec(pattern.slice(pos));
      if (m) fail(start, "量指定子の前に対象がありません");
    }
    if (ch === "~") fail(start, "エスケープしない ~ は使えません");
    if (ch === ")") fail(start, "対応する ( のない ) です");

    if (ch === "[") return parseCharClass();

    if (ch === "(") {
      pos++;
      if (pattern[pos] === "?") {
        pos++;
        const next = pattern[pos];
        if (next === ":") {
          pos++;
          const body = parseChoice();
          if (pattern[pos] !== ")") fail(start, "閉じていない群 (?:...) です");
          pos++;
          return makeNode(start, pos, { type: "Group" }, [body]);
        }
        if (next === "i" && pattern[pos + 1] === ")") {
          pos += 2;
          if (start !== 0) fail(start, "(?i) は正規表現の先頭にだけ書けます");
          return makeNode(start, pos, { type: "IgnoreCase" });
        }
        if (next === "=" || next === "!") {
          const positive = next === "=";
          pos++;
          lookaroundDepth++;
          const body = parseChoice();
          lookaroundDepth--;
          if (pattern[pos] !== ")") fail(start, "閉じていない先読みです");
          pos++;
          return makeNode(start, pos, { type: "Assertion", direction: "ahead", positive }, [body]);
        }
        if (next === "<" && (pattern[pos + 1] === "=" || pattern[pos + 1] === "!")) {
          const positive = pattern[pos + 1] === "=";
          pos += 2;
          lookaroundDepth++;
          const body = parseChoice();
          lookaroundDepth--;
          if (pattern[pos] !== ")") fail(start, "閉じていない後読みです");
          pos++;
          if (fixedLength(body) === null) {
            fail(start, "後読みの中身は固定の長さでなければなりません");
          }
          return makeNode(start, pos, { type: "Assertion", direction: "behind", positive }, [body]);
        }
        fail(start, "対応していない群の構文です");
      }
      const body = parseChoice();
      if (pattern[pos] !== ")") fail(start, "閉じていない括弧 ( です");
      pos++;
      return makeNode(start, pos, { type: "Group" }, [body]);
    }

    if (ch === "^" || ch === "$") {
      pos++;
      return makeNode(start, pos, { type: "Boundary", text: ch, meaning: BOUNDARY_MEANINGS[ch] });
    }

    if (ch === ".") {
      pos++;
      return makeNode(start, pos, { type: "Escape", text: ".", meaning: "\\n を除く任意の一字" });
    }

    if (ch === "\\") {
      pos++;
      if (pos >= pattern.length) fail(start, "エスケープが途中で終わっています");
      const esc = readCodePoint();
      if (esc === "K") {
        if (lookaroundDepth > 0) fail(start, "\\K は先読みと後読みの中には書けません");
        return makeNode(start, pos, { type: "ResetStart" });
      }
      if (esc === "b" || esc === "B") {
        const text = `\\${esc}`;
        return makeNode(start, pos, { type: "Boundary", text, meaning: BOUNDARY_MEANINGS[text] });
      }
      if (esc === "x") {
        const hex = parseHexEscape(start);
        return makeNode(start, pos, { type: "Escape", text: hex.text, meaning: hex.meaning });
      }
      if (esc === "p" || esc === "P") {
        const cat = parseUnicodeCategory(start, esc === "P");
        return makeNode(start, pos, { type: "Escape", text: cat.text, meaning: cat.meaning });
      }
      if (esc in ESCAPE_MEANINGS) {
        return makeNode(start, pos, { type: "Escape", text: `\\${esc}`, meaning: ESCAPE_MEANINGS[esc] });
      }
      if (!isAsciiAlphaNum(esc)) {
        return makeNode(start, pos, { type: "Escape", text: `\\${esc}`, meaning: `文字 ${esc}` });
      }
      fail(start, `対応していないエスケープです: \\${esc}`);
    }

    const literal = readCodePoint();
    return makeNode(start, pos, { type: "Literal", text: literal });
  };

  const parsePiece = (): Node => {
    const atom = parseAtom();
    const q = tryParseQuantifier();
    if (!q) return atom;
    // Check stacked quantifier like a** or a{2}{3}
    const afterQ = pos;
    if (tryParseQuantifier() !== null) {
      fail(afterQ, "量指定子を連続して書くことはできません");
    }
    return makeNode(atom.from, q.end, { type: "Repeat", min: q.min, max: q.max, greedy: q.greedy }, [atom]);
  };

  const parseSequence = (): Node => {
    const start = pos;
    const children: Node[] = [];
    while (pos < pattern.length && pattern[pos] !== "|" && pattern[pos] !== ")") {
      children.push(parsePiece());
    }
    if (children.length === 1) return children[0];
    return makeNode(start, pos, { type: "Sequence" }, children);
  };

  const parseChoice = (): Node => {
    const start = pos;
    const branches: Node[] = [parseSequence()];
    while (pos < pattern.length && pattern[pos] === "|") {
      pos++;
      branches.push(parseSequence());
    }
    if (branches.length === 1) return branches[0];
    return makeNode(start, pos, { type: "Choice" }, branches);
  };

  try {
    const root = parseChoice();
    if (pos < pattern.length) {
      return { ok: false, offset: pos, message: `余分な文字があります: ${pattern[pos]}` };
    }
    return { ok: true, root };
  } catch (e) {
    if (isParseFail(e)) {
      return { ok: false, offset: e.offset, message: e.message };
    }
    throw e;
  }
};

export const extractPatternSlice = (pattern: string, node: Node): string => pattern.slice(node.from, node.to);

export const findSmallestNodeForRange = (root: Node, from: number, to: number): Node | null => {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  if (lo < root.from || hi > root.to) return null;
  for (const child of root.children) {
    const found = findSmallestNodeForRange(child, lo, hi);
    if (found) return found;
  }
  return root;
};

export const findNodeById = (root: Node, id: string): Node | null => {
  if (root.id === id) return root;
  for (const child of root.children) {
    const found = findNodeById(child, id);
    if (found) return found;
  }
  return null;
};

export const parentOf = (root: Node, id: string): Node | null => {
  for (const child of root.children) {
    if (child.id === id) return root;
    const found = parentOf(child, id);
    if (found) return found;
  }
  return null;
};

export const firstChildOf = (root: Node, id: string): Node | null => {
  const node = findNodeById(root, id);
  return node && node.children.length > 0 ? node.children[0] : null;
};

export const prevSiblingOf = (root: Node, id: string): Node | null => {
  const parent = parentOf(root, id);
  if (!parent) return null;
  const idx = parent.children.findIndex((c) => c.id === id);
  return idx > 0 ? parent.children[idx - 1] : null;
};

export const nextSiblingOf = (root: Node, id: string): Node | null => {
  const parent = parentOf(root, id);
  if (!parent) return null;
  const idx = parent.children.findIndex((c) => c.id === id);
  return idx >= 0 && idx + 1 < parent.children.length ? parent.children[idx + 1] : null;
};
