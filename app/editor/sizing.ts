import type { Doc } from "../store.ts";

/** The configured line length of prose; Emet uses halfwidth cells. */
export const charsOf = (doc: Doc, override: number | null): number =>
  ["gm", "md", "txt"].includes(doc.kind) ? (override ?? doc.grid.chars) : doc.kind === "emet" ? 100 : 110;

/** The content's maximum inline size, measured in the current font's character cells. */
export const inlineLimit = (chars: number, cellWidth: number, available: number): number =>
  Math.min(chars * cellWidth, Math.max(24, available));
