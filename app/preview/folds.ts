// The folds of a page and its trim over the page preview (docs/adr/0356), from `folds` of layout-map.json
// (Golem root ADR 0797): where the lines and the numbers go on the page's image, and their elements.
import type { LayoutIndex, MapPage, Rect } from "./layout-map.ts";
import { geometryFor, toImage } from "./page-geometry.ts";

type FoldPage = Pick<MapPage, "mediaBox" | "trimBox" | "folds">;
/** The table of the pages in the pane, and how these are drawn. */
export type FoldsShown = { map: LayoutIndex; dpi: number; trimmed: boolean };
/** A number at the middle of its face, in percent of the image, in a box of `width` CSS pixels. */
type Label = { at: number; text: string; width: number };
/** All in percent of the page's image, from the left and the top. */
export type FoldGuides = {
  /** The lines down the page, and those across it. */
  x: number[]; y: number[];
  trim: { left: number; top: number; width: number; height: number };
  widths: Label[]; heights: Label[];
  /** The lengths of the faces between the trim's edges, in sp, from the left and from the top: none without a fold of the kind. */
  faces: { x: number[]; y: number[] };
};

export const hasFolds = ({ folds }: Pick<MapPage, "folds">): boolean => folds.x.length + folds.y.length > 0;

/** A length in sp as millimetres, to two places. */
export const millimetres = (sp: number): string => String(Number((sp / 65536 / 72 * 25.4).toFixed(2)));

/** The size of a number's box in CSS pixels, which style.css's `.fold-size` draws its 10 px digits in. */
const DIGIT = 6.5;
const PADDING = 6;
const LABEL_HEIGHT = 14;
const labelWidth = (text: string) => text.length * DIGIT + PADDING;
/** The width of a line: the two of a narrower face are one on the screen. */
const LINE = 1;

/** The edges of the faces: the trim's two, and the folds between them in order. */
const edgesOf = (folds: number[], from: number, to: number): number[] =>
  folds.length ? [from, ...folds.filter((at) => from < at && at < to).sort((a, b) => a - b), to] : [];

const pairs = (edges: number[]): [number, number][] => edges.slice(1).map((to, i) => [edges[i], to]);

/**
 * The numbers of the faces, in the order of the image. A face whose two lines are one on the screen has none, nor
 * has one whose number would meet the last one kept. `extent` is what a number takes of the image's `length`.
 */
const labelsOf = (faces: [number, number][], share: (at: number) => number, length: number, extent: (text: string) => number): Label[] => {
  let end = -Infinity;
  return faces.flatMap(([from, to]): Label[] => {
    const text = millimetres(to - from);
    const at = (share(from) + share(to)) / 2;
    const start = at / 100 * length - extent(text) / 2;
    if (Math.abs(share(to) - share(from)) / 100 * length < LINE || start < end) return [];
    end = start + extent(text);
    return [{ at, text, width: labelWidth(text) }];
  });
};

/** The guides of a page whose image is drawn at `dpi` and shown in `frame`, in CSS pixels; null without folds. */
export const foldGuides = (page: FoldPage, { dpi, trimmed, frame }: { dpi: number; trimmed: boolean; frame: { width: number; height: number } }): FoldGuides | null => {
  if (!hasFolds(page)) return null;
  const { folds, trimBox } = page;
  const box = trimmed ? trimBox : page.mediaBox;
  const image = geometryFor({ pdfSha256: "", page: 0, box, dpi });
  const placed = (rect: Rect) => {
    const at = toImage(image, rect);
    return { left: at.left / image.width * 100, top: at.top / image.height * 100, right: at.right / image.width * 100, bottom: at.bottom / image.height * 100 };
  };
  const shareX = (at: number) => placed([at, box[1], at, box[1]]).left;
  const shareY = (at: number) => placed([box[0], at, box[0], at]).top;
  const trim = placed(trimBox);
  const across = pairs(edgesOf(folds.x, trimBox[0], trimBox[2]));
  // the table measures from the bottom
  const down = pairs(edgesOf(folds.y, trimBox[1], trimBox[3])).reverse();
  const lengths = (faces: [number, number][]) => faces.map(([from, to]) => to - from);
  return {
    x: folds.x.filter((at) => box[0] <= at && at <= box[2]).map(shareX),
    y: folds.y.filter((at) => box[1] <= at && at <= box[3]).map(shareY),
    trim: { left: trim.left, top: trim.top, width: trim.right - trim.left, height: trim.bottom - trim.top },
    widths: labelsOf(across, shareX, frame.width, labelWidth),
    heights: labelsOf(down, shareY, frame.height, () => LABEL_HEIGHT),
    faces: { x: lengths(across), y: lengths(down) },
  };
};

/** The contents of a page's `.fold-guides`. */
export const foldsHtml = (guides: FoldGuides | null): string => {
  if (!guides) return "";
  const { x, y, trim, widths, heights } = guides;
  return `<i class="fold-trim" style="left: ${trim.left}%; top: ${trim.top}%; width: ${trim.width}%; height: ${trim.height}%"></i>`
    + x.map((at) => `<i class="fold-line" data-axis="x" style="left: ${at}%"></i>`).join("")
    + y.map((at) => `<i class="fold-line" data-axis="y" style="top: ${at}%"></i>`).join("")
    + widths.map(({ at, text, width }) => `<b class="fold-size" data-axis="x" style="left: ${at}%; top: ${trim.top}%; width: ${width}px">${text}</b>`).join("")
    + heights.map(({ at, text, width }) => `<b class="fold-size" data-axis="y" style="left: ${trim.left}%; top: ${at}%; width: ${width}px">${text}</b>`).join("");
};
