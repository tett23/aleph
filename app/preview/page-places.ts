// Where every page of the page preview is, computed without the DOM, and which pages have a frame (docs/adr/0351).
// The sizes are those that style.css gives the frames (`.pages`, `.page`, `.pages-facing`; docs/adr/0349).
import { pagePlacement, type Binding } from "./book.ts";
import type { PageFit } from "./page-fit.ts";
import { RELEASE } from "./page-loader.ts";
import { GAP, widestOf, type PixelSize } from "./pages.ts";

/** Every page's place, computed without the DOM; CSS pixels from the top of `.pages`. */
export type PagePlaces = {
  count: number;
  /** 0-based row of each page, and each row's top and height (without the 26 px below it). */
  rowOf: number[];
  rows: { top: number; height: number }[];
  /** The frame's size and left edge (from the pane's) of each page (docs/adr/0349). */
  frames: { left: number; width: number; height: number }[];
  total: number;
};
/** 0-based, both ends included. */
export type PageRange = { first: number; last: number };

export type PlacesInput = {
  count: number;
  /** The width of the pane's content in CSS pixels, with its fraction. */
  width: number;
  fit: PageFit;
  /** The proportions of a page whose image's size does not count. */
  paper: PixelSize;
  sizes: PixelSize[] | null;
  /** The binding of the pages shown side by side; null for single pages. */
  facing: Binding | null;
  /** The first page is an even one of the book (docs/adr/0361). */
  evenStart?: boolean;
};

/** The padding of `.pages`, and the space below each page. */
const PAD = 18;
const BETWEEN = 26;

/**
 * A length in WebKit's steps of 1/64 px, which it cuts to at every step; without this the frames of a long book
 * drift from their computed places. The small part added keeps a length that is a whole step from losing one.
 */
const cut = (length: number): number => Math.floor(length * 64 + 1e-3) / 64;

export const pagePlaces = ({ count, width, fit, paper, sizes, facing, evenStart }: PlacesInput): PagePlaces => {
  const { mode, zoom, ratio } = fit;
  const content = Math.max(0, width - 2 * PAD);
  // side by side, the zoom widens `.pages`; for single pages, each frame
  const room = facing ? Math.max(0, cut(content * zoom + 2 * PAD) - 2 * PAD) : content;
  // the column on the right takes the step that the halves leave
  const half = cut(Math.max(0, room - GAP) / 2);
  const columnOf = { left: half, right: Math.max(0, room - GAP) - half };
  const widest = sizes?.length ? widestOf(sizes).width : 1;
  const sizeOf = (page: number, column: number) => {
    const image = mode === "fixed" ? undefined : sizes?.[page];
    if (image && mode === "exact") return { width: cut(image.width / ratio), height: cut(image.height / ratio) };
    const across = cut(column * (facing ? 1 : zoom) * (image ? image.width / widest : 1));
    const { width: w, height: h } = image ?? paper;
    return { width: across, height: cut((across * h) / w) };
  };
  const start = PAD + (facing ? Math.max(0, cut((content - room) / 2)) : 0);
  const rowOf: number[] = [];
  const heights: number[] = [];
  const frames = Array.from({ length: count }, (_, page) => {
    const slot = facing && pagePlacement(page, facing, evenStart);
    const column = slot ? columnOf[slot.side] : content;
    const size = sizeOf(page, column);
    const row = slot ? slot.row - 1 : page;
    rowOf.push(row);
    heights[row] = Math.max(heights[row] ?? 0, size.height);
    const spare = Math.max(0, column - size.width);
    const left = !slot ? cut(spare / 2) : slot.side === "left" ? spare : half + GAP;
    return { left: start + left, ...size };
  });
  let top = PAD;
  const rows = heights.map((height) => {
    const row = { top, height };
    top += height + BETWEEN;
    return row;
  });
  return { count, rowOf, rows, frames, total: top + PAD };
};

/**
 * The pages with a part in the view, by their height alone: a page out of view to the side is in it. Between two
 * pages and past the ends, the nearest page; null for a pane without a height (a hidden tab).
 */
export const pagesAt = ({ rows, rowOf }: PagePlaces, scrollTop: number, height: number): PageRange | null => {
  if (!rows.length || height <= 0) return null;
  const below = rows.findIndex((row) => row.top + row.height > scrollTop);
  const first = below < 0 ? rows.length - 1 : below;
  const beyond = rows.findIndex((row, i) => i > first && row.top >= scrollTop + height);
  return { first: rowOf.indexOf(first), last: rowOf.lastIndexOf(beyond < 0 ? rows.length - 1 : beyond - 1) };
};

/** The pages of `range` with `by` more on each side, as far as there are. */
export const pagesAround = ({ first, last }: PageRange, by: number, count: number): PageRange =>
  ({ first: Math.max(0, first - by), last: Math.min(count - 1, last + by) });

/** A place in the pages that holds at any size: a 0-based page, and how far down it, from 0 to 1. */
export type PagePlace = { page: number; down: number };

/** What is in the middle of the view; between two pages, the start of the one below. Null for a pane without a height. */
export const middlePlace = (places: PagePlaces, scrollTop: number, height: number): PagePlace | null => {
  const middle = scrollTop + height / 2;
  const at = height > 0 ? pagesAt(places, middle, 1) : null;
  if (!at) return null;
  const { top, height: tall } = places.rows[places.rowOf[at.first]];
  return { page: at.first, down: tall > 0 ? Math.min(1, Math.max(0, (middle - top) / tall)) : 0 };
};

/** The scroll position that has `place` in the middle of the view; the ends of the pages are the pane's to keep. */
export const scrollTopOf = (places: PagePlaces, { page, down }: PagePlace, height: number): number => {
  const { top, height: tall } = places.rows[places.rowOf[Math.min(places.count - 1, Math.max(0, page))]];
  return Math.max(0, top + tall * down - height / 2);
};

/** The pages with a frame: those that may hold an image (docs/adr/0187), widened to whole rows. */
export const framedPages = ({ rowOf, count }: PagePlaces, { first, last }: PageRange): PageRange => ({
  first: rowOf.indexOf(rowOf[Math.max(0, first - RELEASE)]),
  last: rowOf.lastIndexOf(rowOf[Math.min(count - 1, last + RELEASE)]),
});

/** The heights that stand for the pages before and after those with a frame. */
export const spacers = ({ rows, rowOf, total }: PagePlaces, { first, last }: PageRange): { before: number; after: number } => {
  const end = rows[rowOf[last]];
  return { before: rows[rowOf[first]].top - PAD, after: total - PAD - (end.top + end.height + BETWEEN) };
};

export const rangeIndices = ({ first, last }: PageRange): number[] => Array.from({ length: last - first + 1 }, (_, i) => first + i);
