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
import { createPageLoader, estimateVisible } from "./page-loader.ts";
import { bookView, gutterBand, pagePlacement, type Binding, type BookSettings } from "./book.ts";
import { applyFit, frameStyle, hasFit, type PageFit } from "./page-fit.ts";
import type { PixelSize } from "./pages.ts";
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

export const renderHint = (pane: HTMLElement, text: string, error = false) => {
  const el = surface(pane);
  el.className = "pview";
  el.innerHTML = error ? `<pre class="error">${esc(text)}</pre>` : `<div class="hint">${esc(text)}</div>`;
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

/** The pages in view in each pane showing pages, as its IntersectionObserver last saw them. */
const pagesInView = new WeakMap<HTMLElement, () => number[]>();

export type PageBook = {
  settings: BookSettings;
  binding: Binding | null;
  trimmed: boolean;
};

/** Move the same physical pages to new slots, leaving the loader's image and DOM order intact. */
const applyBookPages = (root: HTMLElement, count: number, book: PageBook, inches: number, dpi?: number) => {
  const { settings, trimmed } = book;
  const { binding, facing, guide } = bookView(settings, book.binding);
  root.classList.toggle("pages-facing", facing && trimmed);
  root.dataset.trimmed = String(trimmed);
  root.dataset.binding = binding ?? "";
  for (const figure of root.querySelectorAll<HTMLElement>("figure.page[data-page]")) {
    const i = Number(figure.dataset.page);
    if (!Number.isInteger(i) || i < 0 || i >= count) continue;
    if (binding) {
      const slot = pagePlacement(i, binding);
      figure.style.gridColumn = slot.side === "left" ? "1" : "2";
      figure.style.gridRow = String(slot.row);
      figure.dataset.side = slot.side;
    }
    const overlay = figure.querySelector<HTMLElement>(".gutter-band")!;
    const pixels = dpi ? Number(figure.querySelector("img")!.getAttribute("width")) : 0;
    const width = (dpi ? pixels / dpi : inches) * 25.4;
    const band = guide && trimmed && binding ? gutterBand(i, binding, settings.gutterWidth, width) : null;
    overlay.hidden = !band;
    if (band) {
      overlay.dataset.edge = band.edge;
      overlay.style.width = String(band.percent) + "%";
    }
  }
};

const pageAnchor = (pane: HTMLElement) => {
  const at = pane.getBoundingClientRect();
  const top = at.top + pane.clientTop;
  const width = pane.clientWidth;
  const center = at.left + pane.clientLeft + width / 2;
  const pages = [...pane.querySelectorAll<HTMLElement>(".pages figure[data-page]")];
  const nearest = (pagesInView.get(pane)?.() ?? pages.map((_, index) => index))
    .map((index) => ({ index, box: pages[index]?.getBoundingClientRect() }))
    .filter(({ box }) => box && box.bottom > top)
    .sort((a, b) => {
      const vertical = (box: DOMRect) => Math.max(0, box.top - top);
      const horizontal = (box: DOMRect) => Math.max(0, box.left - center, center - box.right);
      return vertical(a.box) - vertical(b.box) || horizontal(a.box) - horizontal(b.box) || a.index - b.index;
    })[0];
  if (!nearest?.box.height) return null;
  const { index, box } = nearest;
  // the space above a page does not grow with it
  const above = Math.min(0, top - box.top);
  const fraction = Math.max(0, top - box.top) / box.height;
  return () => {
    const next = pane.querySelector<HTMLElement>('.pages figure[data-page="' + index + '"]')?.getBoundingClientRect();
    if (!next) return null;
    const clip = pane.getBoundingClientRect();
    const left = clip.left + pane.clientLeft;
    const x = next.right <= left || next.left >= left + pane.clientWidth
      ? pane.scrollLeft + next.left - left : pane.scrollLeft;
    return {
      x: Math.max(0, x),
      y: Math.max(0, pane.scrollTop + next.top + above + fraction * next.height - clip.top - pane.clientTop),
    };
  };
};

/** Apply preview-only options, retaining the page visible at the top when its slot changes. */
export const layoutBookPages = (pane: HTMLElement, book: Omit<PageBook, "trimmed">, inches: number, dpi?: number) => {
  const root = pane.querySelector<HTMLElement>(":scope > .pages");
  if (!root) return;
  const trimmed = root.dataset.trimmed === "true";
  const view = bookView(book.settings, book.binding);
  const facing = view.facing && trimmed;
  const changedSlots = facing !== root.classList.contains("pages-facing") || facing && view.binding !== root.dataset.binding;
  const anchor = changedSlots ? pageAnchor(pane) : null;
  applyBookPages(root, root.querySelectorAll("figure[data-page]").length, { ...book, trimmed }, inches, dpi);
  restorePage(pane, anchor);
};

/** Sizes the page frames for the view, keeping the place in the page at the top when they change (docs/adr/0349). */
export const fitPages = (pane: HTMLElement, fit: PageFit) => {
  const root = pane.querySelector<HTMLElement>(":scope > .pages");
  if (!root || hasFit(root, fit)) return;
  const anchor = pageAnchor(pane);
  applyFit(root, fit);
  restorePage(pane, anchor);
};

const restorePage = (pane: HTMLElement, anchor: ReturnType<typeof pageAnchor>) => {
  const at = anchor?.();
  if (!at) return;
  pane.scrollLeft = at.x;
  pane.scrollTop = at.y;
};

export const PAGE_FAILED = "このページを読み込めませんでした";

/**
 * Pages drawn by shem, read as they come into view (docs/adr/0187). Every page
 * gets a frame of the page's size; the pages in view are read and decoded before
 * the swap, the others after it, and those far from the view are given back.
 */
export const preparePages = async (pane: HTMLElement, { paths, sizes, dpi }: PageFiles, fit: () => PageFit, size: PageSize, book?: PageBook) => {
  const staging = document.createElement("div");
  const el = surface(staging);
  el.className = "pview pages";
  el.dataset.dpi = String(dpi);
  applyFit(el, fit());
  // the frame's size comes from the image's header, so it does not change when the image comes or goes
  el.innerHTML = paths.map((_, i) =>
    `<figure class="page" data-page="${i}" style="${frameStyle({ width: size.inches, height: size.height }, sizes, i)}"><img alt=""><span class="gutter-band" aria-hidden="true" hidden></span><figcaption>${i + 1}</figcaption></figure>`,
  ).join("");
  const figures = [...el.querySelectorAll<HTMLElement>("figure.page")];
  const loader = createPageLoader(
    figures.map((figure) => ({
      img: figure.querySelector("img")!,
      fail: () => figure.insertAdjacentHTML("beforeend", `<div class="page-failed">${PAGE_FAILED}</div>`),
    })),
    paths,
    { load: fileUrl, revoke: (url) => URL.revokeObjectURL(url) },
  );
  if (book) applyBookPages(el, paths.length, book, size.inches);
  const before = (pagesInView.get(pane)?.() ?? []).filter((i) => i < paths.length);
  const inView = new Set(before.length ? before : estimateVisible({
    width: pane.clientWidth, height: pane.clientHeight, zoom: fit().zoom, aspect: size.height / size.inches, count: paths.length,
    facing: el.classList.contains("pages-facing"),
  }));
  try {
    await loader.preload([...inView]);
  } catch (error) {
    loader.close();
    throw error;
  }
  // the last pages in view; a hidden pane, where none is, keeps them
  let last = [...inView];
  const seen = () => last;
  let observer: IntersectionObserver | null = null;
  return {
    dispose: () => {
      observer?.disconnect();
      loader.close();
      if (pagesInView.get(pane) === seen) pagesInView.delete(pane);
    },
    mount: () => {
      pane.classList.remove("from-right");
      pane.replaceChildren(...staging.childNodes);
      applyFit(el, fit());
      if (book) applyBookPages(el, paths.length, book, size.inches);
      pagesInView.set(pane, seen);
      loader.show(inView);
      observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const i = Number((entry.target as HTMLElement).dataset.page);
          if (entry.isIntersecting) inView.add(i);
          else inView.delete(i);
        }
        if (inView.size) last = [...inView];
        loader.show(inView);
      }, { root: pane });
      figures.forEach((figure) => observer!.observe(figure));
      void pane.scrollWidth;
      return document.fonts.ready;
    },
  };
};

/** A place on a page frame: the page (1-based), and the rectangle for the image's width in CSS pixels. */
export type PageLocation = { page: number; place: (width: number) => { left: number; top: number; right: number; bottom: number } };

/**
 * The scroll that brings a place on the pages into view (docs/adr/0238): its top a third of the way
 * down the pane, and across only when it is out of view; null while its page has no frame.
 */
export const pagePosition = (pane: HTMLElement, found: PageLocation, at: { x: number; y: number }) => {
  const img = pane.querySelector<HTMLElement>(`:scope > .pview figure.page[data-page="${found.page - 1}"] img`);
  const frame = img?.getBoundingClientRect();
  if (!frame?.width) return null;
  const place = found.place(frame.width);
  const view = pane.getBoundingClientRect();
  const left = frame.left + place.left - view.left - pane.clientLeft;
  const right = frame.left + place.right - view.left - pane.clientLeft;
  const top = frame.top + place.top - view.top - pane.clientTop;
  const inside = left >= 0 && right <= pane.clientWidth;
  return {
    x: inside ? at.x : Math.max(0, at.x + left - pane.clientWidth / 3),
    y: Math.max(0, at.y + top - pane.clientHeight / 3),
  };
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
      pane.scrollLeft = fromRight(target) ? -at.x : at.x;
      pane.scrollTop = at.y;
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
