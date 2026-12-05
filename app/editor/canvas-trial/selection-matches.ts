import { selectionMatches, type Match } from "../../ed/search.ts";
import type { Frame, View } from "./view.ts";

type Line = Pick<Frame["lines"][number], "stops">;
type Rect = Pick<View, "x" | "y" | "width" | "height">;

export function createSelectionMatchCache() {
  let cached: { text: string; from: number; to: number; matches: Match[] } | undefined;
  return (text: string, anchor: number, head: number): readonly Match[] => {
    const from = Math.min(anchor, head);
    const to = Math.max(anchor, head);
    if (!cached || cached.text !== text || cached.from !== from || cached.to !== to) {
      cached = { text, from, to, matches: selectionMatches(text, { from, to }) };
    }
    return cached.matches;
  };
}

// The matches and the caret stops are respectively ordered by UTF-16 offsets.
function lowerBound<T>(items: readonly T[], atOrAbove: (item: T) => boolean): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (atOrAbove(items[mid])) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

export function visibleMatchRects(matches: readonly Match[], lines: readonly Line[], port: Rect, vertical: boolean, band: number): Rect[] {
  const rects: Rect[] = [];
  if (!matches.length) return rects;
  const inline = vertical ? "y" : "x";
  const block = vertical ? "x" : "y";
  const blockEnd = port[block] + (vertical ? port.width : port.height);
  const inlineEnd = port[inline] + (vertical ? port.height : port.width);
  for (const { stops } of lines) {
    if (stops.length < 2) continue;
    const first = stops[0];
    const last = stops[stops.length - 1];
    const blockFrom = first[block] - band / 2;
    if (blockFrom >= blockEnd || blockFrom + band <= port[block]) continue;

    const firstMatch = lowerBound(matches, match => match.to > first.offset);
    for (let i = firstMatch; i < matches.length && matches[i].from < last.offset; i++) {
      const match = matches[i];
      // There is no caret inside a grapheme. Use its outer stops when a match cuts through it.
      const a = Math.max(0, lowerBound(stops, p => p.offset > match.from) - 1);
      const b = Math.min(stops.length - 1, lowerBound(stops, p => p.offset >= match.to));
      const start = stops[a][inline];
      const end = stops[b][inline];
      if (start >= end || end <= port[inline] || start >= inlineEnd) continue;
      rects.push(vertical
        ? { x: blockFrom, y: start, width: band, height: end - start }
        : { x: start, y: blockFrom, width: end - start, height: band });
    }
  }
  return rects;
}
