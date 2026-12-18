// The definitions in a symbol's hover and the move to a definition (docs/adr/0277): which of
// the server's places the hover lists, the excerpt of the first one, whether a ⌘-press is on a
// name, and what a move does with the places found. Pure, so that it is tested with node --test.
import type { DefinitionExcerpt, HighlightSpan, HoverDefinition } from "../editor/types.ts";
import { esc } from "../esc.ts";
import { rel } from "../path.ts";
import { createHighlighter, languageOf, type Token } from "../ed/lang.ts";
import { textOf } from "../ed/text.ts";
import type { Position } from "./protocol.ts";
import { lspTargets } from "./symbol-menu-model.ts";

/** The letters of a name, as the right-click menu finds it (docs/adr/0132). */
const NAME = /[\p{L}_][\p{L}\p{M}\p{N}_-]*/gu;

/** The most lines of an excerpt. */
const EXCERPT_LINES = 8;

const before = (a: Position, b: Position) => a.line < b.line || (a.line === b.line && a.character <= b.character);

/**
 * The definition rows of a hover at `here` (I1, I2): the places in the project's text files, without
 * those in the same file whose name's range holds the pointer, both ends included.
 */
export const hoverDefinitions = (root: string, response: unknown, here: { path: string; position: Position }): HoverDefinition[] =>
  lspTargets(root, response)
    .filter(({ path, range }) => !(path === here.path && before(range.start, here.position) && before(here.position, range.end)))
    .map(({ path, range: { start } }) => ({ path, line: start.line, character: start.character, label: `${rel(root, path)}:${start.line + 1}` }));

const lineSpans = (lineText: string, tokens: readonly Token[]): HighlightSpan[] => {
  if (!tokens.length) return [{ text: lineText }];
  const sorted = [...tokens].sort((a, b) => a.from - b.from || a.to - b.to);
  const spans: HighlightSpan[] = [];
  let cursor = 0;
  for (const token of sorted) {
    const from = Math.max(cursor, token.from);
    const to = Math.min(lineText.length, token.to);
    if (to <= from) continue;
    if (from > cursor) spans.push({ text: lineText.slice(cursor, from) });
    spans.push(token.cls ? { text: lineText.slice(from, to), className: token.cls } : { text: lineText.slice(from, to) });
    cursor = to;
  }
  if (cursor < lineText.length) spans.push({ text: lineText.slice(cursor) });
  return spans.length ? spans : [{ text: lineText }];
};

/** Renders a line's highlight spans as HTML, escaping all text and class names. */
export const renderSpans = (spans: readonly HighlightSpan[]): string =>
  spans.map((span) => (span.className ? `<span class="${esc(span.className)}">${esc(span.text)}</span>` : esc(span.text))).join("");

/**
 * Highlights lines from `fromLine` (0-based) for `lineCount` lines using the lexical
 * highlighter of `kind`, advancing state from line 1 (docs/adr/0282 I1-I3, I5).
 */
export const highlightTextLines = (text: string, kind: string, fromLine = 0, lineCount?: number): HighlightSpan[][] => {
  const normalized = text.replace(/\r\n/g, "\n");
  const doc = textOf(normalized);
  const start = Math.max(0, fromLine);
  const count = lineCount === undefined ? Math.max(0, doc.lines - start) : Math.max(0, Math.min(lineCount, doc.lines - start));
  const highlighter = createHighlighter(languageOf(kind));
  const out: HighlightSpan[][] = [];
  for (let i = 0; i < count; i++) {
    const lineNum = start + i + 1;
    const lineText = doc.line(lineNum).text;
    out.push(lineSpans(lineText, highlighter.tokens(doc, lineNum)));
  }
  return out;
};

/**
 * The excerpt of a definition at `line` (0-based) of `text` (I3): from that line to the one before the
 * next empty line, or the end of the file, at most eight lines; null when the text has no such line.
 */
export const definitionExcerpt = (text: string, line: number, kind?: string): DefinitionExcerpt | null => {
  const rows = text.split("\n").map((row) => row.replace(/\r$/, ""));
  if (!Number.isInteger(line) || line < 0 || line >= rows.length) return null;
  const end = rows.findIndex((row, i) => i > line && !row.trim());
  const block = rows.slice(line, end < 0 ? rows.length : end);
  const lines = block.slice(0, EXCERPT_LINES);
  const truncated = block.length > EXCERPT_LINES;
  if (kind === undefined) return { lines, truncated };
  return { lines, highlightedLines: highlightTextLines(text, kind, line, lines.length), truncated };
};

/** Whether a ⌘-press at `pos` is on a name: inside its letters or at either end (I4). */
export const takesMetaPress = (text: string, pos: number): boolean => {
  if (pos < 0 || pos > text.length) return false;
  const row = textOf(text).lineAt(pos);
  const local = pos - row.from;
  return [...row.text.matchAll(NAME)].some((match) => match.index <= local && local <= match.index + match[0].length);
};

/** What a move to a definition does with the places in the project (I5): nothing, open the one, or ask with a list. */
export const definitionChoice = <T>(targets: readonly T[]):
  { kind: "none" } | { kind: "open"; target: T } | { kind: "list"; targets: T[] } =>
  !targets.length ? { kind: "none" } : targets.length === 1 ? { kind: "open", target: targets[0] } : { kind: "list", targets: [...targets] };
