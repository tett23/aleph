// Where the Canvas editor draws Emet's inlay hints (docs/adr/0277): the gaps it asks of the engine,
// and the place of each hint at the stop before its gap. Apart from the view so that it is tested with node --test.
import type { InlayHint } from "../../lsp/inlay-hints.ts";

type Stop = { x: number; y: number; offset: number };

/** The width a hint takes: its label, and a half-width space on each side it pads. */
export const hintWidth = (hint: InlayHint, measure: (text: string) => number) =>
  measure(hint.label) + (hint.paddingLeft ? measure(" ") : 0) + (hint.paddingRight ? measure(" ") : 0);

/** The gaps of the hints, by offset, the widths of the hints at one offset added up. */
export const hintGaps = (hints: readonly InlayHint[], measure: (text: string) => number): [number, number][] => {
  const gaps = new Map<number, number>();
  for (const hint of hints) gaps.set(hint.offset, (gaps.get(hint.offset) ?? 0) + hintWidth(hint, measure));
  return [...gaps].filter(([, width]) => width > 0).sort((a, b) => a[0] - b[0]);
};

/**
 * The left end of each hint on the lines drawn: the stop of its offset, which the engine puts before the gap,
 * on the last line that has that stop (a wrapped line's last stop is the next line's first); a second hint
 * at the same offset after the first. Hints whose offset is on no line drawn are left out.
 */
export const hintPlaces = (hints: readonly InlayHint[], lines: readonly { stops: readonly Stop[] }[], measure: (text: string) => number) => {
  const stops = new Map<number, Stop>();
  for (const line of lines) for (const stop of line.stops) stops.set(stop.offset, stop);
  const used = new Map<number, number>();
  return hints.flatMap((hint) => {
    const stop = stops.get(hint.offset);
    if (!stop) return [];
    const along = used.get(hint.offset) ?? 0;
    used.set(hint.offset, along + hintWidth(hint, measure));
    return [{ hint, x: stop.x + along, y: stop.y }];
  });
};
