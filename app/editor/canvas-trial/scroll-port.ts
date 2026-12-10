// The part of the text the Canvas editor shows, and how it scrolls. On its own, the editor
// scrolls its `.scroller`. In a tab of many chapters (docs/adr/0236 8) the tab's frame scrolls
// the chapters one after another: the editor is as long as its text, and shows the part of it
// that lies in the frame's visible box.

export type ScrollPort = {
  left(): number;
  top(): number;
  width(): number;
  height(): number;
  /** The scrolled length along x, for the vertical writing's distance from the right. */
  scrollWidth(): number;
  scrollTo(left: number | null, top: number | null): void;
  /** The box that shows the text, in the text's coordinates, also where it lies outside the text. */
  box(): { x: number; y: number; width: number; height: number };
  /** Whether the editor sits in a frame that scrolls it, and so does not scroll itself. */
  embedded: boolean;
  /** The element whose scroll moves what is shown. */
  target: HTMLElement;
};

export const ownScrollPort = (scroller: HTMLElement): ScrollPort => ({
  left: () => scroller.scrollLeft,
  top: () => scroller.scrollTop,
  width: () => scroller.clientWidth,
  height: () => scroller.clientHeight,
  scrollWidth: () => scroller.scrollWidth,
  scrollTo(left, top) {
    if (left !== null && Math.abs(scroller.scrollLeft - left) > .5) scroller.scrollLeft = left;
    if (top !== null && Math.abs(scroller.scrollTop - top) > .5) scroller.scrollTop = top;
  },
  box: () => ({ x: scroller.scrollLeft, y: scroller.scrollTop, width: scroller.clientWidth, height: scroller.clientHeight }),
  embedded: false,
  target: scroller,
});

/** The overlap of two spans, as the start in the first one's coordinates and the length. */
export const overlap = (start: number, size: number, frameStart: number, frameSize: number) => {
  const from = Math.min(Math.max(frameStart - start, 0), size);
  const to = Math.min(Math.max(frameStart + frameSize - start, 0), size);
  return { at: from, size: to - from };
};

/** The port of an editor whose text, `content`, lies in the frame `outer` that scrolls it. */
export const embeddedScrollPort = (content: HTMLElement, outer: HTMLElement): ScrollPort => {
  const box = () => {
    const text = content.getBoundingClientRect();
    const frame = outer.getBoundingClientRect();
    return { x: frame.left + outer.clientLeft - text.left, y: frame.top + outer.clientTop - text.top, width: outer.clientWidth, height: outer.clientHeight };
  };
  const span = () => {
    const box = content.getBoundingClientRect();
    const frame = outer.getBoundingClientRect();
    const x = overlap(box.left, box.width, frame.left + outer.clientLeft, outer.clientWidth);
    const y = overlap(box.top, box.height, frame.top + outer.clientTop, outer.clientHeight);
    return { x, y };
  };
  return {
    left: () => span().x.at,
    top: () => span().y.at,
    width: () => span().x.size,
    height: () => span().y.size,
    scrollWidth: () => content.offsetWidth,
    // a place before or after the text scrolls the frame by as much as a place in it
    scrollTo(left, top) {
      const { x, y } = span();
      const shown = box();
      const from = (at: { at: number; size: number }, start: number) => at.size > 0 ? at.at : start;
      if (left !== null && Math.abs(left - from(x, shown.x)) > .5) outer.scrollLeft += left - from(x, shown.x);
      if (top !== null && Math.abs(top - from(y, shown.y)) > .5) outer.scrollTop += top - from(y, shown.y);
    },
    box,
    embedded: true,
    target: outer,
  };
};
