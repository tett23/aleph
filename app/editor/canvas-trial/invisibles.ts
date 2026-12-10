// The invisible characters of the Canvas editor (docs/adr/0236 I8): where the marks of the
// regular editor go — a dot for a space, a box for a full-width space, → for a tab and ↵ for a
// newline — read from the stops of the drawn lines. Pure, so that node --test checks it.

export type InvisibleKind = "space" | "wide" | "tab" | "newline";
export type InvisibleMark = { kind: InvisibleKind; offset: number; x: number; y: number; width: number };

type Stop = { x: number; y: number; offset: number };

const KINDS: Record<string, InvisibleKind> = { " ": "space", "　": "wide", "\t": "tab", "\n": "newline" };

/** One mark for each invisible character a line draws; a newline at the last stop of its line, with no width. */
export const invisibleMarks = (text: string, lines: readonly { stops: readonly Stop[] }[]): InvisibleMark[] => {
  const marks: InvisibleMark[] = [];
  const seen = new Set<number>();
  for (const { stops } of lines) {
    stops.forEach((stop, i) => {
      const kind = KINDS[text[stop.offset] ?? ""];
      if (!kind || seen.has(stop.offset)) return;
      const next = stops[i + 1];
      // a character the line draws has a stop after it on the line; a newline ends the line
      if (kind === "newline" ? next : !next || next.offset !== stop.offset + 1) return;
      seen.add(stop.offset);
      const width = next ? Math.hypot(next.x - stop.x, next.y - stop.y) : 0;
      marks.push({ kind, offset: stop.offset, x: stop.x, y: stop.y, width });
    });
  }
  return marks;
};
