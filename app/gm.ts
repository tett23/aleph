// Golem source (.gm): fallback tokens before LSP semantic tokens arrive,
// and blocks for counting and document navigation (docs/adr/0006).

import { bareUrls, type UrlRange } from "./ed/url-ranges.ts";

export type TokenType = "command" | "expression" | "comment" | "heading" | "headingMark" | "escape" | "fence" | "code";
export type Token = { from: number; to: number; type: TokenType };

/** The bracket stack: inside [= ...], in a command's head and arguments, or in a prose slot. */
type Ctx = "expr" | "head" | "prose";
export type LineState = { stack: Ctx[]; comment: boolean; fence: boolean; math?: boolean };

export const startState = (): LineState => ({ stack: [], comment: false, fence: false, math: false });

const isEscapedAt = (text: string, pos: number): boolean => {
  let backslashes = 0;
  for (let j = pos - 1; j >= 0 && text[j] === "\\"; j--) backslashes++;
  return backslashes % 2 === 1;
};

const findUnescaped = (text: string, from: number, needle: string): number => {
  let idx = text.indexOf(needle, from);
  while (idx >= 0) {
    if (!isEscapedAt(text, idx)) return idx;
    idx = text.indexOf(needle, idx + 1);
  }
  return -1;
};

/** The tokens of one line, and the state after it. A blank line ends open brackets and comments. */
export const tokenizeLine = (line: string, state: LineState): { tokens: Token[]; state: LineState; urls?: UrlRange[] } => {
  const st: LineState = { stack: [...state.stack], comment: state.comment, fence: state.fence, math: Boolean(state.math) };
  const out: Token[] = [];
  const explicitUrls: UrlRange[] = [];
  const push = (from: number, to: number, type: TokenType) => {
    if (to <= from) return;
    const last = out[out.length - 1];
    if (last && last.type === type && last.to === from) last.to = to;
    else out.push({ from, to, type });
  };
  if (!line.trim()) return { tokens: [], state: { stack: [], comment: false, fence: st.fence, math: false } };
  if (/^```/.test(line)) {
    st.fence = !st.fence;
    push(0, line.length, "fence");
    return { tokens: out, state: st };
  }
  if (st.fence) {
    push(0, line.length, "code");
    return { tokens: out, state: st };
  }
  let i = 0;
  let heading = false;
  let blockLine = false;
  if (!st.stack.length && !st.comment) {
    const h = /^#{1,6}(?= )/.exec(line);
    if (h) {
      push(0, h[0].length, "headingMark");
      i = h[0].length;
      heading = true;
    } else {
      const b = /^\s*@[a-z][\w.-]*/.exec(line);
      if (b) {
        push(0, b[0].length, "command");
        i = b[0].length;
        blockLine = true;
      }
    }
  }
  const prose = (from: number, to: number) => {
    if (heading) push(from, to, "heading");
    else if (blockLine && !st.stack.length) push(from, to, "command");
  };
  while (i < line.length) {
    if (st.comment) {
      const end = line.indexOf("%%", i);
      const to = end < 0 ? line.length : end + 2;
      push(i, to, "comment");
      if (end >= 0) st.comment = false;
      i = to;
      continue;
    }
    if (line.startsWith("%%", i)) {
      const end = line.indexOf("%%", i + 2);
      const to = end < 0 ? line.length : end + 2;
      push(i, to, "comment");
      if (end < 0) st.comment = true;
      i = to;
      continue;
    }
    if (st.math) {
      const end = findUnescaped(line, i, "$$");
      const to = end < 0 ? line.length : end + 2;
      push(i, to, "expression");
      if (end >= 0) st.math = false;
      i = to;
      continue;
    }
    const top = st.stack[st.stack.length - 1];
    const c = line[i];
    if (top === "expr") {
      if (c === "[") st.stack.push("expr");
      if (c === "]") st.stack.pop();
      push(i, i + 1, "expression");
      i++;
      continue;
    }
    if (c === "\\" && i + 1 < line.length && top !== "head") {
      push(i, i + 2, "escape");
      i += 2;
      continue;
    }
    if (c === "$" && top !== "head") {
      if (line.startsWith("$$", i)) {
        const end = findUnescaped(line, i + 2, "$$");
        const to = end < 0 ? line.length : end + 2;
        push(i, to, "expression");
        if (end < 0) st.math = true;
        i = to;
        continue;
      }
      if (i + 1 < line.length && !/\s/.test(line[i + 1])) {
        const end = findUnescaped(line, i + 1, "$");
        if (end > i + 1 && !/\s/.test(line[end - 1])) {
          push(i, end + 1, "expression");
          i = end + 1;
          continue;
        }
      }
    }
    if (c === "[" && line[i + 1] === "=") {
      st.stack.push("expr");
      push(i, i + 2, "expression");
      i += 2;
      continue;
    }
    const cmd = c === "[" ? /^\[[a-z][\w-]*(\.[\w-]+)?/.exec(line.slice(i)) : null;
    if (cmd) {
      const afterName = i + cmd[0].length;
      const argumentsAndProse = line.slice(afterName);
      const destination = cmd[0] === "[link"
        ? /^(\s+")((?:[^"\\]|\\.)+)"(?=\s*:)/.exec(argumentsAndProse)
        : cmd[0] === "[style"
          ? /^(\s+url\s*:\s*)((?:\\.|[^\s[\]|\\])+)(?=\s*(?:[\]|]|$))/.exec(argumentsAndProse)
          : null;
      if (destination) {
        const from = afterName + destination[1].length;
        explicitUrls.push({ from, to: from + destination[2].length });
      }
      st.stack.push("head");
      push(i, i + cmd[0].length, "command");
      i += cmd[0].length;
      continue;
    }
    if (top === "head") {
      if (c === ":") st.stack[st.stack.length - 1] = "prose";
      if (c === "]") st.stack.pop();
      if (c === '"') {
        const m = /^"(?:[^"\\]|\\.)*"?/.exec(line.slice(i))!;
        push(i, i + m[0].length, "command");
        i += m[0].length;
        continue;
      }
      push(i, i + 1, "command");
      i++;
      continue;
    }
    if (st.stack.length && (c === "]" || c === "|")) {
      if (c === "]") st.stack.pop();
      push(i, i + 1, "command");
      i++;
      continue;
    }
    prose(i, i + 1);
    i++;
  }
  const proseUrls = bareUrls(line).filter(({ from, to }) => !explicitUrls.some(url => url.from < to && url.to > from) &&
    !out.some(token => token.from < to && token.to > from && token.type !== "heading"));
  const urls = [...explicitUrls, ...proseUrls].sort((left, right) => left.from - right.from);
  return { tokens: out, state: st, urls };
};

/** The text of an inline run without commands and expressions; a command keeps its first prose slot. */
export const inlinePlain = (s: string): string => {
  let out = "";
  let i = 0;
  const take = (): string => {
    i++; // past '['
    if (s[i] === "=") {
      let d = 1;
      while (i < s.length && d > 0) {
        i++;
        if (s[i] === "[") d++;
        else if (s[i] === "]") d--;
      }
      i++;
      return "";
    }
    let head = true;
    let slot = 0;
    let text = "";
    while (i < s.length) {
      const c = s[i];
      if (c === "\\" && i + 1 < s.length) {
        if (!head && slot === 0) text += s[i + 1];
        i += 2;
        continue;
      }
      if (c === "[") {
        const inner = take();
        if (!head && slot === 0) text += inner;
        continue;
      }
      if (c === "]") {
        i++;
        break;
      }
      if (head && c === ":") {
        head = false;
        i++;
        if (s[i] === " ") i++;
        continue;
      }
      if (!head && c === "|") {
        slot++;
        i++;
        continue;
      }
      if (!head && slot === 0) text += c;
      i++;
    }
    return text.replace(/\//g, "");
  };
  while (i < s.length) {
    if (s.startsWith("%%", i)) {
      const end = s.indexOf("%%", i + 2);
      i = end < 0 ? s.length : end + 2;
      continue;
    }
    if (s[i] === "\\" && i + 1 < s.length) {
      out += s[i + 1];
      i += 2;
      continue;
    }
    if (s[i] === "[") {
      out += take();
      continue;
    }
    out += s[i++];
  }
  return out;
};

export type Block = { kind: "h"; level: number; text: string; line: number } | { kind: "p"; text: string; line: number } | { kind: "break"; line: number };

/** Headings, paragraphs and forced breaks of a .gm source, without commands (0-based lines). */
export const gmBlocks = (src: string, separator: "blank-line" | "line" = "blank-line"): Block[] => {
  const blocks: Block[] = [];
  let para: string[] = [];
  let paraLine = 0;
  let fence = false;
  let comment = false;
  const flush = () => {
    const text = para.join("").trim();
    if (text) blocks.push({ kind: "p", text, line: paraLine });
    para = [];
  };
  src.split("\n").forEach((raw, n) => {
    if (raw.startsWith("```")) {
      flush();
      fence = !fence;
      return;
    }
    if (fence) return;
    if (comment) {
      if (raw.includes("%%")) comment = false;
      return;
    }
    const line = raw.replace(/\\$/, "");
    if ((line.match(/%%/g) ?? []).length % 2 === 1) comment = true;
    if (!line.trim()) return flush();
    const h = /^(#{1,6}) (.*)$/.exec(line);
    if (h) {
      flush();
      blocks.push({ kind: "h", level: h[1].length, text: inlinePlain(h[2]), line: n });
      return;
    }
    if (/^\s*@(page-break|column-break)\b/.test(line)) {
      flush();
      blocks.push({ kind: "break", line: n });
      return;
    }
    if (/^\s*@/.test(line)) return flush();
    if (/^\s{2,}/.test(raw) && para.length === 0) return; // a block command's indented body
    const text = inlinePlain(line.replace(/^\s*[-+]\s+/, ""));
    if (separator === "line") {
      flush();
      paraLine = n;
      para.push(text);
      return flush();
    }
    if (para.length === 0) paraLine = n;
    para.push(text);
  });
  flush();
  return blocks;
};
