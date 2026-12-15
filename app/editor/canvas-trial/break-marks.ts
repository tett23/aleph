// Where the Canvas editor draws the page and column breaks (docs/adr/0242): over the text, before the
// character that starts the page or column, without a gap; the text, its wrapping and its stops stay
// as they are (docs/adr/0242 I4). Apart from the view so that it is tested with node --test.

export type BreakMark = { offset: number; kind: "page" | "column" };

type Stop = { x: number; y: number; offset: number };
type Line = { x: number; y: number; stops: readonly Stop[] };

/**
 * The place of each mark: the stop of its offset on the line that draws its character (a wrapped
 * line's last stop is the next line's first, and is not that line). Marks of characters not drawn are left out.
 */
export const breakPlaces = (marks: readonly BreakMark[], lines: readonly Line[]) => {
  const at = new Map<number, { stop: Stop; line: Line }>();
  for (const line of lines) line.stops.forEach((stop, i) => { if (i < line.stops.length - 1) at.set(stop.offset, { stop, line }); });
  return marks.flatMap((mark) => {
    const found = at.get(mark.offset);
    return found ? [{ mark, x: found.stop.x, y: found.stop.y, line: found.line }] : [];
  });
};

/** The mark's label. */
export const breakLabel = (mark: BreakMark) => mark.kind === "page" ? "改ページ" : "改段";
