// Drawing the previews into an element; shared by the main window and the
// preview windows (docs/adr/0010). Drawing goes into a child of the scrolling
// pane, never onto the pane itself, so its class and scrolling stay.
import { api } from "../api.ts";
import { esc } from "../esc.ts";
import { icon } from "../icons.ts";
import { markdownHtml } from "../md.ts";
import { ext } from "../path.ts";
import { uiState } from "../uistate.ts";
import { stripRemoteImages } from "./svgimages.ts";
import { createPageFrames } from "./page-frames.ts";
import { createPageLoader } from "./page-loader.ts";
import {
  framedPages, middlePlace, pagePlaces, pagesAt, rangeIndices, scrollTopOf, type PagePlace, type PagePlaces, type PageRange,
} from "./page-places.ts";
import { bookView, gutterBand, pagePlacement, type Binding, type BookSettings } from "./book.ts";
import { foldGuides, foldsHtml, type FoldsShown } from "./folds.ts";
import { markPage } from "./frame-marks.ts";
import { applyFit, frameStyle, hasFit, type PageFit } from "./page-fit.ts";
import type { PixelSize } from "./pages.ts";
import { scrollKeeping } from "./page-jump.ts";
import { createPreviewUpdates, limitPosition, positionOf, type PreviewTarget } from "./update.ts";

export { plainHtml } from "./plain.ts";

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", pdf: "application/pdf" };

/** An object URL of a file's bytes. */
export const fileUrl = async (path: string) => URL.createObjectURL(new Blob([await api.readBytes(path)], { type: MIME[ext(path)] ?? "application/octet-stream" }));

/** The child of `pane` drawn into, made once. */
export const surface = (pane: HTMLElement): HTMLElement => {
  const have = pane.querySelector<HTMLElement>(":scope > .pview");
  if (have) return have;
  const el = document.createElement("div");
  el.className = "pview";
  pane.replaceChildren(el);
  return el;
};

export type PlainSection = { path: string; title: string; html: string };

export const preparePlain = (pane: HTMLElement, sections: PlainSection[], vertical: boolean) =>
  prepare(pane, (staging) => {
    const el = surface(staging);
    el.className = `pview plain-stack ${vertical ? "vertical" : ""}`;
    el.innerHTML = sections.map((s) => `<div class="plain evaluated ${vertical ? "vertical" : ""}" title="${esc(s.title)}" data-preview-path="${esc(s.path)}">${s.html}</div>`).join("");
  }, vertical);

/**
 * How a Markdown sheet becomes HTML with its embeds drawn (docs/adr/0029); set
 * by the wikilinks' mount. `version` changes when an embedded sheet is saved.
 */
export const markdownHook: { expand: ((src: string, path: string) => Promise<string>) | null; version: number } = { expand: null, version: 0 };

export const markdownPreviewHtml = (src: string, path: string) =>
  markdownHook.expand ? markdownHook.expand(src, path) : markdownHtml(src);

export const prepareMarkdown = (pane: HTMLElement, src: string, vertical: boolean, path: string) =>
  prepareMarkdownHtml(pane, () => markdownPreviewHtml(src, path), vertical, path);

export const prepareMarkdownHtml = (pane: HTMLElement, html: () => string | Promise<string>, vertical: boolean, path: string) =>
  prepare(pane, async (staging) => {
    const el = surface(staging);
    el.className = `pview plain md ${vertical ? "vertical" : ""}`;
    el.dataset.previewPath = path;
    el.innerHTML = await html();
  }, vertical);

/** SVG as an image: its scripts do not run. */
export const renderSvg = (pane: HTMLElement, src: string) => {
  const el = surface(pane);
  el.className = "pview media";
  const url = URL.createObjectURL(new Blob([src], { type: "image/svg+xml" }));
  el.innerHTML = `<img src="${url}" alt="">`;
};

let mermaidSeq = 0;
export const renderMermaid = async (pane: HTMLElement, src: string) => {
  const el = surface(pane);
  el.className = "pview media";
  const { default: mermaid } = await import("mermaid");
  mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: document.body.classList.contains("theme-dark") ? "dark" : "default" });
  try {
    const { svg } = await mermaid.render(`mmd${++mermaidSeq}`, src);
    el.innerHTML = stripRemoteImages(svg);
  } catch (e) {
    el.innerHTML = `<pre class="error">${esc(e instanceof Error ? e.message : String(e))}</pre>`;
  }
};

export const renderImage = async (pane: HTMLElement, path: string) => {
  const el = surface(pane);
  el.className = "pview media";
  el.innerHTML = `<img src="${await fileUrl(path)}" alt="">`;
};

export type PageImage = { url: string; width: number; height: number };

/** A PDF file's page images; the PNG dimensions keep the page frames stable while its pixels load. */
export const renderPageImages = (pane: HTMLElement, images: PageImage[], book: PageBook, dpi: number, fit: PageFit) => {
  const anchor = pageAnchor(pane);
  const el = surface(pane);
  el.className = "pview pages";
  el.innerHTML = images.map(({ url, width, height }, i) =>
    `<figure class="page" data-page="${i}" style="${frameStyle({ width, height }, images, i)}"><img src="${url}" width="${width}" alt=""><span class="gutter-band" aria-hidden="true" hidden></span><figcaption>${i + 1}</figcaption></figure>`,
  ).join("");
  applyFit(el, fit);
  applyBookPages(el, images.length, book, 0, dpi);
  restorePage(pane, anchor);
};

/** Empties a pane, but for the controls of a PDF file. */
export const emptyPane = (pane: HTMLElement) => {
  const el = surface(pane);
  el.className = "pview";
  el.innerHTML = "";
};

export const renderHint = (pane: HTMLElement, text: string, error = false) => {
  const el = surface(pane);
  el.className = "pview";
  el.innerHTML = error ? `<pre class="error">${esc(text)}</pre>` : `<div class="hint">${esc(text)}</div>`;
};

/** A failure in place of the pages: what happened and what to do next, then the reason (docs/adr/0189). */
export const renderFailure = (pane: HTMLElement, what: string, reason: string) => {
  const el = surface(pane);
  el.className = "pview";
  el.innerHTML = `<div class="preview-failure"><strong>${esc(what)}</strong><p>${esc(reason)}</p></div>`;
};

// Prepare images in the actual nodes that will be inserted. All tasks settle
// before revoking their URLs, including when one of several images fails.
const prepare = async (pane: HTMLElement, draw: (staging: HTMLElement) => void | Promise<void>, fromRight = false) => {
  const staging = document.createElement("div");
  const urls: string[] = [];
  const dispose = () => urls.splice(0).forEach((url) => URL.revokeObjectURL(url));
  try {
    await draw(staging);
    const results = await Promise.allSettled([...staging.querySelectorAll<HTMLImageElement>("img")].map(async (img) => {
      const source = img.dataset.src;
      if (source) {
        const url = await fileUrl(source);
        urls.push(url);
        img.src = url;
        img.removeAttribute("data-src");
      }
      if (img.getAttribute("src")?.trim()) await img.decode();
    }));
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
    return {
      dispose,
      mount: () => {
        pane.classList.toggle("from-right", fromRight);
        pane.replaceChildren(...staging.childNodes);
        // Trigger layout so that fonts used by newly mounted content are discovered.
        void pane.scrollWidth;
        return document.fonts.ready;
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
};

/** The page's size in inches, which the frames take before their images (docs/adr/0187). */
export type PageSize = { inches: number; height: number };

/** The PNG files of the pages, the size of each in pixels (null when one is not known), and the dpi they are drawn at. */
export type PageFiles = { paths: string[]; sizes: PixelSize[] | null; dpi: number };

/** The pages of a pane whose frames come and go with the view (docs/adr/0351); a file's pages all have one. */
type PagesView = {
  places: () => PagePlaces;
  /** The last pages in view; a hidden pane, where none is, keeps them. */
  shown: () => PageRange;
  /** Puts the frames, and the images, where the scroll position needs them. */
  update: () => void;
  fit: (fit: PageFit) => void;
  /** Orders the pages by the settings; `moved` when the slots change. */
  order: (book: PageBook, moved: boolean) => void;
  folds: (shown: FoldsShown | null) => void;
};
const views = new WeakMap<HTMLElement, PagesView>();

/** The visible pages before a shorter first stage replaces them. */
export const shownRange = (pane: HTMLElement) => views.get(pane)?.shown();

export type PageBook = {
  settings: BookSettings;
  binding: Binding | null;
  trimmed: boolean;
  /** The first page is an even one of the book (docs/adr/0361). */
  evenStart?: boolean;
};

/** Says on the pages' root how they are laid out; each frame takes its own part from `orderPage`. */
const orderRoot = (root: HTMLElement, { settings, binding: own, trimmed }: PageBook) => {
  const { binding, facing } = bookView(settings, own);
  root.classList.toggle("pages-facing", facing && trimmed);
  root.dataset.trimmed = String(trimmed);
  root.dataset.binding = binding ?? "";
};

/** Puts a page in its slot and draws its gutter guide; `width` is the page's in inches. */
const orderPage = (figure: HTMLElement, page: number, { settings, binding: own, trimmed, evenStart }: PageBook, width: number) => {
  const { binding, guide } = bookView(settings, own);
  if (binding) {
    const slot = pagePlacement(page, binding, evenStart);
    figure.style.gridColumn = slot.side === "left" ? "1" : "2";
    figure.style.gridRow = String(slot.row);
    figure.dataset.side = slot.side;
  }
  const overlay = figure.querySelector<HTMLElement>(".gutter-band")!;
  const band = guide && trimmed && binding ? gutterBand(page, binding, settings.gutterWidth, width * 25.4, evenStart) : null;
  overlay.hidden = !band;
  if (band) {
    overlay.dataset.edge = band.edge;
    overlay.style.width = String(band.percent) + "%";
  }
};

/** Move the same physical pages to new slots, leaving the images and DOM order intact. */
const applyBookPages = (root: HTMLElement, count: number, book: PageBook, inches: number, dpi?: number) => {
  orderRoot(root, book);
  for (const figure of root.querySelectorAll<HTMLElement>("figure.page[data-page]")) {
    const i = Number(figure.dataset.page);
    if (!Number.isInteger(i) || i < 0 || i >= count) continue;
    orderPage(figure, i, book, dpi ? Number(figure.querySelector("img")!.getAttribute("width")) / dpi : inches);
  }
};

type PageBox = { left: number; top: number; width: number; height: number };

/** The place of a page in the pane's content, whether it has a frame or not. */
const boxesOf = (pane: HTMLElement): { seen: () => number[]; box: (page: number) => PageBox | null } => {
  const view = views.get(pane);
  if (view) {
    const places = view.places();
    return {
      seen: () => { const range = pagesAt(places, pane.scrollTop, pane.clientHeight); return range ? rangeIndices(range) : []; },
      box: (page) => (places.frames[page] ? { ...places.frames[page], top: places.rows[places.rowOf[page]].top } : null),
    };
  }
  const pages = [...pane.querySelectorAll<HTMLElement>(".pages figure[data-page]")];
  return {
    seen: () => pages.map((_, index) => index),
    box: (page) => {
      const box = pages[page]?.getBoundingClientRect();
      if (!box) return null;
      const clip = pane.getBoundingClientRect();
      return {
        left: box.left - clip.left - pane.clientLeft + pane.scrollLeft, top: box.top - clip.top - pane.clientTop + pane.scrollTop,
        width: box.width, height: box.height,
      };
    },
  };
};

export const pageAnchor = (pane: HTMLElement) => {
  const top = pane.scrollTop;
  const center = pane.scrollLeft + pane.clientWidth / 2;
  const { seen, box } = boxesOf(pane);
  const nearest = seen()
    .flatMap((index) => { const at = box(index); return at && at.top + at.height > top ? [{ index, box: at }] : []; })
    .sort((a, b) => {
      const vertical = (at: PageBox) => Math.max(0, at.top - top);
      const horizontal = (at: PageBox) => Math.max(0, at.left - center, center - at.left - at.width);
      return vertical(a.box) - vertical(b.box) || horizontal(a.box) - horizontal(b.box) || a.index - b.index;
    })[0];
  if (!nearest?.box.height) return null;
  const { index } = nearest;
  // the space above a page does not grow with it
  const above = Math.min(0, top - nearest.box.top);
  const fraction = Math.max(0, top - nearest.box.top) / nearest.box.height;
  return () => {
    const next = boxesOf(pane).box(index);
    if (!next) return null;
    const left = pane.scrollLeft;
    return {
      x: Math.max(0, next.left + next.width <= left || next.left >= left + pane.clientWidth ? next.left : left),
      y: Math.max(0, next.top + above + fraction * next.height),
    };
  };
};

/** Writes the scroll position, and at once puts the frames there (docs/adr/0351). */
export const scrollPane = (pane: HTMLElement, at: { x: number; y: number }) => {
  pane.scrollLeft = at.x;
  pane.scrollTop = at.y;
  views.get(pane)?.update();
};

/** The top of a numbered page, including pages whose frame is outside the loaded range. */
export const scrollToPage = (pane: HTMLElement, index: number) => {
  const places = views.get(pane)?.places();
  if (!places || !Number.isInteger(index) || index < 0 || index >= places.rowOf.length) return;
  scrollPane(pane, { x: 0, y: places.rows[places.rowOf[index]].top });
};

/** What is in the middle of the pane, and the scroll back to it at whatever size the pages then have (docs/adr/0379). */
export const placeInPages = (pane: HTMLElement): PagePlace | null => {
  const places = views.get(pane)?.places();
  return places ? middlePlace(places, pane.scrollTop, pane.clientHeight) : null;
};
export const scrollToPlace = (pane: HTMLElement, place: PagePlace) => {
  const places = views.get(pane)?.places();
  if (places?.count) scrollPane(pane, { x: pane.scrollLeft, y: scrollTopOf(places, place, pane.clientHeight) });
};

/** Apply preview-only options, retaining the page visible at the top when its slot changes. */
export const layoutBookPages = (pane: HTMLElement, book: Omit<PageBook, "trimmed">, inches: number, dpi?: number) => {
  const root = pane.querySelector<HTMLElement>(":scope > .pages");
  if (!root) return;
  const trimmed = root.dataset.trimmed === "true";
  const view = bookView(book.settings, book.binding);
  const facing = view.facing && trimmed;
  const changedSlots = facing !== root.classList.contains("pages-facing") || facing && view.binding !== root.dataset.binding;
  const near = views.get(pane);
  if (near) return near.order({ ...book, trimmed }, changedSlots);
  const anchor = changedSlots ? pageAnchor(pane) : null;
  applyBookPages(root, root.querySelectorAll("figure[data-page]").length, { ...book, trimmed }, inches, dpi);
  restorePage(pane, anchor);
};

/** Sizes the page frames for the view, keeping the place in the page at the top when they change (docs/adr/0349). */
export const fitPages = (pane: HTMLElement, fit: PageFit) => {
  const near = views.get(pane);
  if (near) return near.fit(fit);
  const root = pane.querySelector<HTMLElement>(":scope > .pages");
  if (!root || hasFit(root, fit)) return;
  const anchor = pageAnchor(pane);
  applyFit(root, fit);
  restorePage(pane, anchor);
};

const restorePage = (pane: HTMLElement, anchor: ReturnType<typeof pageAnchor>) => {
  const at = anchor?.();
  if (at) scrollPane(pane, at);
};

/** The width of the pane's content with its fraction, which clientWidth rounds away. */
const contentWidth = (pane: HTMLElement): number => {
  const width = pane.getBoundingClientRect().width - (pane.offsetWidth - pane.clientWidth);
  return width > 0 ? width : pane.clientWidth;
};

/** Draws the folds and the trim over the pages in the pane (docs/adr/0356); null takes them off. */
export const foldPages = (pane: HTMLElement, shown: FoldsShown | null) => views.get(pane)?.folds(shown);

export const PAGE_FAILED = "error[A03054]: このページの画像を読み込めませんでした。シートを保存して組みなおすか、PDF を開きなおしてください";

/**
 * Pages drawn by shem, read as they come into view (docs/adr/0187). The pages near the view have a frame of the
 * page's size, and an empty space stands for the others (docs/adr/0351); the pages in view are read and decoded
 * before the swap, the others after it, and those far from the view are given back.
 */
export const preparePages = async (pane: HTMLElement, { paths, sizes, dpi }: PageFiles, fit: () => PageFit, size: PageSize, book?: PageBook,
  options: { keep?: HTMLElement | HTMLElement[]; initialRange?: PageRange; anchor?: ReturnType<typeof pageAnchor>; deferNear?: boolean } = {}) => {
  const staging = document.createElement("div");
  const el = surface(staging);
  el.className = "pview pages";
  el.dataset.dpi = String(dpi);
  const count = paths.length;
  const paper = { width: size.inches, height: size.height };
  // a frame made later is of the settings that the root was ordered by, not of those changed since
  const kept = (from: PageBook): PageBook => ({ ...from, settings: { ...from.settings } });
  const measure = (nextFit: PageFit, nextBook: PageBook | null) => {
    const width = contentWidth(pane);
    const view = nextBook && bookView(nextBook.settings, nextBook.binding);
    const facing = view?.facing && nextBook?.trimmed ? view.binding : null;
    return { fit: nextFit, book: nextBook && kept(nextBook), width, facing, places: pagePlaces({ count, width, fit: nextFit, paper, sizes, facing, evenStart: nextBook?.evenStart }) };
  };
  let now = measure(fit(), book ?? null);

  let folds: FoldsShown | null = null;
  /** Writes a page's folds for the size of its frame. */
  const foldPage = (figure: HTMLElement, i: number) => {
    const page = folds?.map.pages[i];
    figure.querySelector(".fold-guides")!.innerHTML = foldsHtml(page ? foldGuides(page, { ...folds!, frame: now.places.frames[i] }) : null);
  };
  const failed = (figure: HTMLElement) => figure.insertAdjacentHTML("beforeend", `<div class="page-failed">${PAGE_FAILED}</div>`);
  const frames = createPageFrames(el, (i) => {
    const figure = document.createElement("figure");
    figure.className = "page";
    figure.dataset.page = String(i);
    // the frame's size comes from the image's header, so it does not change when the image comes or goes
    figure.style.cssText = frameStyle(paper, sizes, i);
    figure.innerHTML = `<img alt=""><span class="gutter-band" aria-hidden="true" hidden></span><div class="fold-guides" aria-hidden="true"></div><figcaption>${i + 1}</figcaption>`;
    if (now.book) orderPage(figure, i, now.book, size.inches);
    if (loader.failed(i)) failed(figure);
    markPage(el, figure, i);
    if (folds) foldPage(figure, i);
    return figure;
  });
  const loader = createPageLoader((i) => {
    const figure = frames.of(i);
    return figure && { img: figure.querySelector("img")!, fail: () => failed(figure) };
  }, paths, { load: fileUrl, revoke: (url) => URL.revokeObjectURL(url) });

  const before = views.get(pane)?.shown();
  // near the pages that the last version shows; at the top when there is none
  let shown: PageRange = options.initialRange && count
    ? { first: Math.min(options.initialRange.first, count - 1), last: Math.min(options.initialRange.last, count - 1) }
    : before
    ? { first: Math.min(before.first, count - 1), last: Math.min(before.last, count - 1) }
    : pagesAt(now.places, 0, pane.clientHeight) ?? { first: 0, last: 0 };
  /** Writes the measures to the pages and puts the frames near `shown`; reads nothing of the layout. */
  const put = () => {
    applyFit(el, now.fit);
    if (now.book) orderRoot(el, now.book);
    if (count) frames.place(now.places, framedPages(now.places, shown), now.facing !== null);
  };
  put();
  try {
    if (count) await loader.preload(rangeIndices(shown));
  } catch (error) {
    loader.close();
    throw error;
  }

  const update = () => {
    const range = pagesAt(now.places, pane.scrollTop, pane.clientHeight);
    if (!range) return;
    shown = range;
    frames.place(now.places, framedPages(now.places, shown), now.facing !== null);
    if (!options.deferNear || nearReady) loader.show(rangeIndices(shown));
  };
  let nearReady = false;
  /** Measures the pages anew, keeping the page at the top. The place is computed before anything is written, so the pages are laid out once. */
  const arrange = (nextFit: PageFit, nextBook: PageBook | null) => {
    const anchor = pageAnchor(pane);
    const orders = nextBook !== now.book;
    now = measure(nextFit, nextBook);
    const at = anchor?.();
    const y = at ? Math.min(at.y, Math.max(0, now.places.total - pane.clientHeight)) : pane.scrollTop;
    shown = pagesAt(now.places, y, pane.clientHeight) ?? shown;
    put();
    if (orders && now.book) frames.each((figure, i) => orderPage(figure, i, now.book!, size.inches));
    // which numbers have room follows from the size
    if (folds) frames.each(foldPage);
    if (at) scrollPane(pane, at);
    else update();
  };
  const view: PagesView = {
    places: () => now.places, shown: () => shown, update,
    fit: (next) => {
      if (pane.clientWidth <= 0) return;
      if (hasFit(el, next) && contentWidth(pane) === now.width) update();
      else arrange(next, now.book);
    },
    order: (next, moved) => {
      if (moved) return arrange(now.fit, next);
      now = { ...now, book: kept(next) };
      orderRoot(el, next);
      frames.each((figure, i) => orderPage(figure, i, next, size.inches));
    },
    folds: (next) => {
      if (next?.map === folds?.map && next?.dpi === folds?.dpi && next?.trimmed === folds?.trimmed) return;
      folds = next;
      frames.each(foldPage);
    },
  };
  // the height too: a lower panel that closes shows more pages without a scroll
  const resize = new ResizeObserver(() => view.fit(fit()));
  return {
    loadNear: () => { nearReady = true; loader.show(rangeIndices(shown)); },
    dispose: () => {
      resize.disconnect();
      pane.removeEventListener("scroll", update);
      loader.close();
      if (views.get(pane) === view) views.delete(pane);
    },
    mount: () => {
      pane.classList.remove("from-right");
      pane.replaceChildren(...(options.keep ? Array.isArray(options.keep) ? options.keep : [options.keep] : []), ...staging.childNodes);
      now = measure(fit(), book ?? null);
      put();
      if (now.book) frames.each((figure, i) => orderPage(figure, i, now.book!, size.inches));
      views.set(pane, view);
      if (count && !options.deferNear) loader.show(rangeIndices(shown));
      pane.addEventListener("scroll", update);
      resize.observe(pane);
      if (options.anchor) restorePage(pane, options.anchor);
      void pane.scrollWidth;
      return document.fonts.ready;
    },
  };
};

/** A place on a page frame: the page (1-based), and the rectangle for the image's width in CSS pixels. */
export type PageLocation = { page: number; place: (width: number) => { left: number; top: number; right: number; bottom: number } };

/**
 * The scroll that brings a place on the pages into view (docs/adr/0238): its top `down` the pane, a third
 * of the way unless told, and across only when it is out of view; null when the pane shows no such page. The page
 * need not have a frame (docs/adr/0351).
 */
export const pagePosition = (pane: HTMLElement, found: PageLocation, at: { x: number; y: number }, down = pane.clientHeight / 3) => {
  const frame = boxesOf(pane).box(found.page - 1);
  if (!frame?.width) return null;
  const place = found.place(frame.width);
  const left = frame.left + place.left - pane.scrollLeft;
  const right = frame.left + place.right - pane.scrollLeft;
  const top = frame.top + place.top - pane.scrollTop;
  const inside = left >= 0 && right <= pane.clientWidth;
  return {
    x: inside ? at.x : Math.max(0, at.x + left - pane.clientWidth / 3),
    y: Math.max(0, at.y + top - down),
  };
};

/** The scroll that leaves a place on the pages `down` the pane (docs/adr/0372 I7); null when the pane shows no such page. */
export const pageKept = (pane: HTMLElement, found: PageLocation, down: number) => {
  const frame = boxesOf(pane).box(found.page - 1);
  return frame?.width ? scrollKeeping(frame, found.place(frame.width), { x: pane.scrollLeft, width: pane.clientWidth }, down) : null;
};

/** Tracks the scroll frame independently of the content being loaded for it; `locate` places a sheet on the pages. */
export const previewPane = (pane: HTMLElement, failed: (error: unknown, empty: boolean) => void, locate?: (path: string) => PageLocation | null) => {
  const max = () => ({ x: Math.max(0, pane.scrollWidth - pane.clientWidth), y: Math.max(0, pane.scrollHeight - pane.clientHeight) });
  const fromRight = (target: PreviewTarget) => target.mode === "plain" && target.vertical;
  const read = (target: PreviewTarget) => limitPosition(positionOf(pane.scrollLeft, pane.scrollTop, fromRight(target)), max());
  const updates = createPreviewUpdates({
    read, max, failed,
    anchor: (target) => {
      if (target.mode !== "pages") return null;
      const current = pane.querySelector<HTMLElement>(":scope > .pages");
      if (!current) return null;
      const key = (element: HTMLElement) => [element.classList.contains("pages-facing"), element.dataset.trimmed, element.dataset.dpi].join("/");
      const before = key(current);
      const anchor = pageAnchor(pane);
      return () => {
        const next = pane.querySelector<HTMLElement>(":scope > .pages");
        return next && before !== key(next) ? anchor?.() ?? null : null;
      };
    },
    start: (path, target) => {
      if (target.mode === "pages") {
        const found = locate?.(path);
        return found ? pagePosition(pane, found, read(target)) : null;
      }
      const root = pane.querySelector<HTMLElement>(":scope > .pview");
      if (!root) return null;
      const candidates = root.classList.contains("plain-stack") ? [...root.children] : [root];
      const section = candidates.find((el): el is HTMLElement => el instanceof HTMLElement && el.dataset.previewPath === path);
      if (!section) return null;
      const view = pane.getBoundingClientRect();
      const content = section.getBoundingClientRect();
      const at = read(target);
      return fromRight(target)
        ? { x: Math.max(0, at.x + view.left + pane.clientLeft + pane.clientWidth - content.right), y: 0 }
        : { x: 0, y: Math.max(0, at.y + content.top - view.top - pane.clientTop) };
    },
    write: (desired, target) => {
      const at = limitPosition(desired, max());
      scrollPane(pane, { x: fromRight(target) ? -at.x : at.x, y: at.y });
      return read(target);
    },
  });
  const wheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey && (e.deltaX || e.deltaY)) updates.moved(); };
  pane.addEventListener("scroll", updates.scrolled);
  pane.addEventListener("wheel", wheel, { passive: true });
  pane.addEventListener("touchmove", updates.moved, { passive: true });
  return {
    ...updates,
    close: () => {
      updates.close();
      pane.removeEventListener("scroll", updates.scrolled);
      pane.removeEventListener("wheel", wheel);
      pane.removeEventListener("touchmove", updates.moved);
    },
  };
};

// ---- zoom, kept in the settings' screen state ----

export const ZOOM_MIN = 0.3;
export const ZOOM_MAX = 4;
export const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 100) / 100));

export const loadZoom = (): number => clampZoom(uiState().get("pageZoom", 1));
export const saveZoom = (z: number) => uiState().set("pageZoom", z);

export const zoomControls = (z: number) =>
  `<span class="zoom"><span class="iconbtn" data-zoom="out" title="縮小">${icon("zoom-out", 14)}</span><span class="zoomv" data-zoom="fit" title="幅に合わせる（100%）">${Math.round(z * 100)}%</span><span class="iconbtn" data-zoom="in" title="拡大">${icon("zoom-in", 14)}</span></span>`;

/** The zoom after a click on the controls, or null when the click was elsewhere. */
export const zoomByClick = (target: HTMLElement, z: number): number | null => {
  const k = target.closest<HTMLElement>("[data-zoom]")?.dataset.zoom;
  if (!k) return null;
  return k === "fit" ? 1 : clampZoom(k === "in" ? z * 1.25 : z / 1.25);
};

/** Pinch (a wheel with ctrl) and ⌘ with the wheel zoom; returns a remover. */
export const onWheelZoom = (el: HTMLElement, get: () => number, set: (z: number) => void) => {
  const f = (e: WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    set(clampZoom(get() * Math.exp(-e.deltaY * 0.01)));
  };
  el.addEventListener("wheel", f, { passive: false });
  return () => el.removeEventListener("wheel", f);
};
