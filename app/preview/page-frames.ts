// The frames of the pages near the view and the two empty elements that stand for the others (docs/adr/0351).
import { spacers, type PagePlaces, type PageRange } from "./page-places.ts";

const spacer = () => {
  const el = document.createElement("div");
  el.className = "page-space";
  el.setAttribute("aria-hidden", "true");
  return el;
};

/** `draw` makes the frame of a 0-based page, whenever the page comes near the view. */
export const createPageFrames = (root: HTMLElement, draw: (page: number) => HTMLElement) => {
  const frames = new Map<number, HTMLElement>();
  const before = spacer();
  const after = spacer();
  let placed: { places: PagePlaces; first: number; last: number } | null = null;

  /** `rows`: the grid lines that the space spans, when the pages are side by side. */
  const space = (el: HTMLElement, height: number, rows: string | null, width: number) => {
    if (!height) return el.remove();
    el.style.height = `${height}px`;
    // the pages it stands for may be wider than those with a frame: the pane keeps its scroll across
    el.style.minWidth = rows ? "" : `${width}px`;
    el.style.gridColumn = rows ? "1 / -1" : "";
    el.style.gridRow = rows ?? "";
    if (el.parentNode === root) return;
    if (el === before) root.prepend(el);
    else root.append(el);
  };

  return {
    of: (page: number): HTMLElement | null => frames.get(page) ?? null,
    each: (visit: (frame: HTMLElement, page: number) => void) => frames.forEach(visit),
    /** Leaves the frames of these pages alone in `root`, in their order; those that stay are the same elements. */
    place: (places: PagePlaces, { first, last }: PageRange, facing: boolean) => {
      if (placed?.places === places && placed.first === first && placed.last === last) return;
      const resized = placed?.places !== places;
      placed = { places, first, last };
      for (const [page, frame] of frames) if (page < first || page > last) { frame.remove(); frames.delete(page); }
      const { before: above, after: below } = spacers(places, placed);
      const width = Math.max(...places.frames.map((frame) => frame.width));
      space(before, above, facing ? `1 / ${places.rowOf[first] + 1}` : null, width);
      space(after, below, facing ? `${places.rowOf[last] + 2} / ${places.rows.length + 1}` : null, width);
      let next: HTMLElement | null = below ? after : null;
      for (let page = last; page >= first; page--) {
        const have = frames.get(page);
        const frame = have ?? draw(page);
        // the height that the places are computed from, so that style.css's own rounding cannot add up over a book
        if (!have || resized) frame.style.height = `${places.frames[page].height}px`;
        if (!have) {
          frames.set(page, frame);
          root.insertBefore(frame, next);
        }
        next = frame;
      }
    },
  };
};
