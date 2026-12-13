/** UTF-16 offsets of a destination in the original line. */
export type UrlRange = { from: number; to: number };

const bare = /(?:https?:\/\/|www\.)([\p{L}\p{N}\p{M}\-._~:/?#@!$&'*+,;=%()[\]]+)/iuy;

function bareAt(text: string, from: number, markdown = false): UrlRange | undefined {
  if (from > 0 && /[A-Za-z0-9_]/.test(text[from - 1])) return;
  bare.lastIndex = from;
  const match = bare.exec(text);
  if (!match || !/[\p{L}\p{N}]/u.test(match[1])) return;
  let parentheses = 0;
  let brackets = 0;
  let length = 0;
  for (const char of match[1]) {
    if (char === "(") parentheses++;
    else if (char === "[") brackets++;
    else if (char === ")" && parentheses-- === 0) break;
    else if (char === "]" && brackets-- === 0) break;
    length++;
  }
  const suffix = match[1].slice(0, length).replace(/[.,;:!?']+$/, "");
  // Closing emphasis markers are part of the surrounding Markdown.
  const value = markdown ? suffix.replace(/[~*]+$/, "").replace(/[.,;:!?']+$/, "") : suffix;
  if (!value) return;
  return { from, to: from + match[0].length - match[1].length + value.length };
}

export function bareUrls(text: string): UrlRange[] {
  const ranges: UrlRange[] = [];
  for (const match of text.matchAll(/https?:\/\/|www\./gi)) {
    if (match.index < (ranges.at(-1)?.to ?? 0)) continue;
    const range = bareAt(text, match.index);
    if (range) ranges.push(range);
  }
  return ranges;
}

/** Find an unescaped closing mark and allow nested pairs inside it. */
function closeMark(text: string, from: number, open: string, close: string, allowSpace: boolean): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const char = text[i];
    if (!allowSpace && /\s/.test(char)) return i;
    if (char === "\\") i++;
    else if (char === open) depth++;
    else if (char === close && depth-- === 0) return i;
  }
  return text.length;
}

const title = String.raw`(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^)\\])*\))`;
const inlineTail = new RegExp(String.raw`^\s*(?:${title}\s*)?\)`);
const referenceTail = new RegExp(String.raw`^(?:\s+${title})?\s*$`);

function markdownDestination(text: string, afterLabel: number, reference: boolean) {
  const start = afterLabel + (/^\s*/.exec(text.slice(afterLabel))?.[0].length ?? 0);
  const angle = /^<((?:\\.|[^<>\\])*)>/.exec(text.slice(start));
  const from = angle ? start + 1 : start;
  const to = angle ? from + angle[1].length : closeMark(text, from, "(", ")", false);
  const afterValue = to + Number(!!angle);
  const tail = (reference ? referenceTail : inlineTail).exec(text.slice(afterValue));
  if (tail) return { from, to, end: afterValue + tail[0].length };
}

export function markdownUrls(text: string): UrlRange[] {
  const ranges: UrlRange[] = [];
  let consumed = 0;
  for (const match of text.matchAll(/\\.|`+|\[|<|https?:\/\/|www\./gi)) {
    const start = match.index;
    if (start < consumed) continue;
    const mark = match[0];
    if (mark.startsWith("\\")) continue;
    if (mark.startsWith("`")) {
      const delimiter = /`+/g;
      delimiter.lastIndex = start + mark.length;
      for (let end = delimiter.exec(text); end; end = delimiter.exec(text)) {
        if (end[0].length !== mark.length) continue;
        consumed = end.index + mark.length;
        break;
      }
      continue;
    }
    if (mark === "[") {
      const labelEnd = closeMark(text, start + 1, "[", "]", true);
      const reference = text.startsWith("]:", labelEnd) && /^ {0,3}$/.test(text.slice(0, start));
      const destination = reference || text.startsWith("](", labelEnd)
        ? markdownDestination(text, labelEnd + 2, reference) : undefined;
      if (destination) {
        const { from, to, end } = destination;
        if (from < to) ranges.push({ from, to });
        consumed = end;
      }
      continue;
    }
    if (mark === "<") {
      const auto = /^<([a-z][a-z0-9+.-]{1,31}:[^\s<>]+)>/i.exec(text.slice(start));
      if (auto) {
        ranges.push({ from: start + 1, to: start + auto[0].length - 1 });
        consumed = start + auto[0].length;
      }
      continue;
    }
    const range = bareAt(text, start, true);
    if (range) {
      ranges.push(range);
      consumed = range.to;
    }
  }
  return ranges;
}
