// The Canvas editor's search and replace (docs/adr/0182): the same matches as the
// regular editor's panel (findAll), and すべて置換 as one edit of the engine.
import { findAll, replacementOf, type Match, type Query } from "../../ed/search.ts";

export type SearchMarks = { matches: Match[]; current: number };

/** The matches to mark, and which of them is the selection (-1 for none). */
export function searchMarks(text: string, query: Query, selection: { anchor: number; head: number }): SearchMarks {
  const matches = findAll(text, query);
  const from = Math.min(selection.anchor, selection.head);
  const to = Math.max(selection.anchor, selection.head);
  return { matches, current: matches.findIndex((m) => m.from === from && m.to === to) };
}

/** Every match replaced, as one edit from the first match to the last; null when there is none. */
export function replaceAllEdit(text: string, matches: readonly Match[], query: Query & { replace: string }) {
  if (!matches.length) return null;
  const from = matches[0].from;
  const to = matches[matches.length - 1].to;
  let insert = "";
  let at = from;
  for (const m of matches) {
    insert += text.slice(at, m.from) + replacementOf(text.slice(m.from, m.to), query, query.replace);
    at = m.to;
  }
  return { from, to, insert };
}
