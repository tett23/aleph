// How large the page frames are, and when the pages are compared with the view that shows them (docs/adr/0349).
import { pixelExact, widestOf, type DpiInput, type PixelSize } from "./pages.ts";

/**
 * "exact": a pixel of the image takes a pixel of the screen. "auto": the image is scaled to the room until it is
 * drawn again, or for good at the limits of the dpi. "fixed": the dpi of the settings, scaled as it always was.
 */
export type PageFit = { mode: "exact" | "auto" | "fixed"; zoom: number; ratio: number };

export const pageFit = (input: DpiInput, dpi: number, sizes: PixelSize[] | null): PageFit => ({
  mode: input.fixed ? "fixed" : sizes && pixelExact(input, dpi) ? "exact" : "auto",
  zoom: input.zoom, ratio: input.ratio,
});

/** A page frame's own numbers, which style.css sizes it by in each mode; without a size, the paper's proportions only. */
export const frameStyle = (paper: PixelSize, sizes: PixelSize[] | null, page: number): string => {
  const base = `--paper: ${paper.width} / ${paper.height}`;
  const size = sizes?.[page];
  return size ? `${base}; --across: ${size.width}; --down: ${size.height}; --share: ${size.width / widestOf(sizes).width}` : base;
};

const fitKey = ({ mode, zoom, ratio }: PageFit) => [mode, zoom, ratio].join("/");
export const hasFit = (root: HTMLElement, fit: PageFit): boolean => root.dataset.fit === fitKey(fit);

/** Puts the fit on the pages' root. */
export const applyFit = (root: HTMLElement, fit: PageFit) => {
  const { mode, zoom, ratio } = fit;
  root.dataset.fit = fitKey(fit);
  root.classList.toggle("pages-exact", mode === "exact");
  root.classList.toggle("pages-auto", mode !== "fixed");
  root.style.setProperty("--zoom", String(zoom));
  root.style.setProperty("--ratio", String(ratio));
};

/** Calls `changed` whenever the window's devicePixelRatio changes; returns a remover. */
const watchRatio = (changed: () => void) => {
  let query: MediaQueryList;
  const again = () => { query.removeEventListener("change", again); listen(); changed(); };
  const listen = () => {
    query = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
    query.addEventListener("change", again);
  };
  listen();
  return () => query.removeEventListener("change", again);
};

/** The wait after the last change of the width, the zoom or the screen. */
const WAIT = 300;

/**
 * Watches a pane that shows pages. `fit` sizes the frames at once; `compare` draws the pages again when their
 * dpi is not the one wanted, 300 ms after the last change of what `state` tells.
 */
export const watchFit = (pane: HTMLElement, state: () => string, fit: () => void, compare: () => void) => {
  let last: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const changed = () => {
    fit();
    const now = [pane.clientWidth, devicePixelRatio, state()].join("/");
    if (now === last) return;
    last = now;
    clearTimeout(timer);
    timer = setTimeout(compare, WAIT);
  };
  const resize = new ResizeObserver(changed);
  resize.observe(pane);
  const stopRatio = watchRatio(changed);
  return {
    changed,
    close: () => { clearTimeout(timer); resize.disconnect(); stopRatio(); },
  };
};
