import type { Doc } from "../store.ts";

/** The configured line length of prose; Emet uses halfwidth cells. */
export const charsOf = (doc: Doc, override: number | null): number =>
  ["gm", "md", "txt"].includes(doc.kind) ? (override ?? doc.grid.chars) : doc.kind === "emet" ? 100 : 110;

/** The content's maximum inline size, measured in the current font's character cells. */
export const inlineLimit = (chars: number, cellWidth: number, available: number): number =>
  Math.min(chars * cellWidth, Math.max(24, available));

/** The CSS px a horizontal line keeps clear of the text: the gutter (64) and the right padding (24). */
export const LINE_CLEARANCE = 88;

/**
 * The inline size the Canvas editor wraps at, for a view `size` CSS px across. In horizontal
 * writing the left margin, half the width over `referenceWidth`, comes off first; then the
 * gutter and the right padding. The configured line length caps it, and 24 CSS px is the least
 * (docs/adr/0142 I3).
 */
export const wrapWidth = (chars: number, cellWidth: number, size: number, referenceWidth: number | null, vertical: boolean): number => {
  const inset = !vertical && referenceWidth !== null ? Math.max(0, (size - referenceWidth) / 2) : 0;
  return inlineLimit(chars, cellWidth, size - LINE_CLEARANCE - inset);
};
