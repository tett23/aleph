// The definitions in a symbol's hover and the move to a definition (docs/adr/0277): which of
// the server's places the hover lists, the excerpt of the first one, whether a ⌘-press is on a
// name, and what a move does with the places found. Pure, so that it is tested with node --test.
import type { DefinitionExcerpt, HoverDefinition } from "../editor/types.ts";
import { rel } from "../path.ts";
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

/**
 * The excerpt of a definition at `line` (0-based) of `text` (I3): from that line to the one before the
 * next empty line, or the end of the file, at most eight lines; null when the text has no such line.
 */
export const definitionExcerpt = (text: string, line: number): DefinitionExcerpt | null => {
  const rows = text.split("\n").map((row) => row.replace(/\r$/, ""));
  if (!Number.isInteger(line) || line < 0 || line >= rows.length) return null;
  const end = rows.findIndex((row, i) => i > line && !row.trim());
  const block = rows.slice(line, end < 0 ? rows.length : end);
  return { lines: block.slice(0, EXCERPT_LINES), truncated: block.length > EXCERPT_LINES };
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
