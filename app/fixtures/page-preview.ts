// Check in WebKit that the page preview reads only the pages near the view, keeps
// the frames' size and the scroll position, and swaps only when the pages in
// view are decoded (ADR 0187 I1, I2, I3), and that only the pages near the view have
// a frame, with every place as if all had one (ADR 0351 I1 to I6).
import { api } from "../api.ts";
import type { Mark } from "../frame-overflow.ts";
import { bookView, newBookSettings, pagePlacement, TRIM_FAILED, type Binding, type BookSettings } from "../preview/book.ts";
import { applyFrameMarks } from "../preview/frame-marks.ts";
import { applyFit, frameStyle, type PageFit } from "../preview/page-fit.ts";
import type { PixelSize } from "../preview/pages.ts";
import { closePdf, drawPdf } from "../preview/pdf.ts";
import { gap, RELEASE } from "../preview/page-loader.ts";
import { fitPages, layoutBookPages, PAGE_FAILED, pagePosition, preparePages, previewPane } from "../preview/render.ts";

const pane = document.querySelector<HTMLElement>("main")!;
const result = document.querySelector<HTMLElement>("#result")!;
const size = { inches: 1, height: 1.4 };
const COUNT = 300;

const png = async (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const paint = canvas.getContext("2d")!;
  paint.fillStyle = "#888";
  paint.fillRect(0, 0, width, height);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((value) => value ? resolve(value) : reject(Error("Could not encode PNG")));
  });
  return blob.arrayBuffer();
};

const tauri = { transformCallback: () => 1, invoke: async () => 1, metadata: { currentWindow: { label: "fixture" } } };
if (!("__TAURI_INTERNALS__" in window)) Object.defineProperty(window, "__TAURI_INTERNALS__", { value: tauri });

type Channel = { postMessage(data: string): void };
const probe = window as Window & { webkit?: { messageHandlers: { report: Channel; ratio: Channel } }; resumeProbe?: () => void };
const bridge = probe.webkit?.messageHandlers;
const setRatio = (ratio: number) =>
  new Promise<void>((resolve) => { probe.resumeProbe = resolve; bridge!.ratio.postMessage(String(ratio)); });

/** A pane that scales its images, as when the size of one is not known. */
const files = (all: string[]) => ({ paths: all, sizes: null, dpi: 72 });
let zoom = 1;
const fit = () => ({ mode: "auto" as const, zoom, ratio: 1 });

const settle = async () => {
  for (let i = 0; i < 2; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
  await new Promise((resolve) => setTimeout(resolve, 20));
};
/** Waits for what a slow machine draws later than `settle` ends; the check after it tells when it never came. */
const until = async (ready: () => boolean) => {
  for (let i = 0; i < 200 && !ready(); i++) await settle();
};
const figures = () => [...pane.querySelectorAll<HTMLElement>("figure.page")];
const pageOf = (figure: HTMLElement) => Number(figure.dataset.page);
const framed = () => figures().map(pageOf);
/** The frame of a 0-based page, which must be near the view. */
const figureOf = (page: number) => pane.querySelector<HTMLElement>(`figure.page[data-page="${page}"]`)!;
const inView = () => {
  const frame = pane.getBoundingClientRect();
  return figures().flatMap((f) => {
    const r = f.getBoundingClientRect();
    return r.bottom >= frame.top && r.top <= frame.bottom ? [pageOf(f)] : [];
  });
};
const holding = () => figures().flatMap((f) => f.querySelector("img")?.getAttribute("src")?.startsWith("blob:") ? [pageOf(f)] : []);
const heights = () => figures().map((f) => f.getBoundingClientRect().height);
const problems: string[] = [];
const expect = (ok: boolean, message: string) => { if (!ok) problems.push(message); };

/** The blob URLs made and not given back. */
const live = new Set<string>();
const makeUrl = URL.createObjectURL.bind(URL);
const revokeUrl = URL.revokeObjectURL.bind(URL);
URL.createObjectURL = (blob: Blob) => { const url = makeUrl(blob); live.add(url); return url; };
URL.revokeObjectURL = (url: string) => { live.delete(url); revokeUrl(url); };

/** Scrolls as the pane is told of it, without waiting for the screen. */
const scrollTo = (y: number) => {
  pane.scrollTop = y;
  const at = pane.scrollTop;
  pane.dispatchEvent(new Event("scroll"));
  return at;
};
type Box = { left: number; top: number; width: number; height: number };
type Whole = { boxes: Box[]; rowOf: number[]; height: number; scrollWidth: number };
const close = (a: number, b: number) => Math.abs(a - b) < 0.5;

/** The pages with every frame in place and no spaces, sized by style.css alone: what ADR 0351 is compared with. */
const whole = (count: number, sizes: PixelSize[] | null, fit: PageFit, facing: Binding | null): Whole => {
  const all = pane.cloneNode() as HTMLElement;
  all.style.visibility = "hidden";
  const root = document.createElement("div");
  root.className = `pview pages${facing ? " pages-facing" : ""}`;
  applyFit(root, fit);
  const slots = Array.from({ length: count }, (_, i) => pagePlacement(i, facing ?? "left"));
  root.innerHTML = slots.map(({ side, row }, i) =>
    `<figure class="page" data-page="${i}"${facing ? ` data-side="${side}"` : ""} style="${frameStyle({ width: size.inches, height: size.height }, sizes, i)}${facing ? `; grid-column: ${side === "left" ? 1 : 2}; grid-row: ${row}` : ""}"><img alt=""></figure>`).join("");
  all.append(root);
  pane.after(all);
  const from = all.getBoundingClientRect();
  const boxes = [...root.children].map((figure) => {
    const { left, top, width, height } = figure.getBoundingClientRect();
    return { left: left - from.left, top: top - from.top, width, height };
  });
  const found = { boxes, rowOf: slots.map(({ row }, i) => (facing ? row : i)), height: root.getBoundingClientRect().height, scrollWidth: all.scrollWidth };
  all.remove();
  return found;
};

/** The pages in view at a scroll position of the whole, and those that ADR 0351 gives a frame. */
const expected = ({ boxes, rowOf }: Whole, y: number) => {
  const rows = new Map<number, { top: number; bottom: number }>();
  boxes.forEach(({ top, height }, i) => rows.set(rowOf[i], { top, bottom: Math.max(rows.get(rowOf[i])?.bottom ?? 0, top + height) }));
  const seen = boxes.flatMap((_, i) => { const row = rows.get(rowOf[i])!; return row.bottom > y && row.top < y + pane.clientHeight ? [i] : []; });
  const shown = { first: seen[0], last: seen.at(-1)! };
  const near = new Set(rowOf.filter((_, i) => gap(i, shown) < RELEASE));
  return { shown, frames: rowOf.flatMap((row, i) => (near.has(row) ? [i] : [])) };
};

/** The frames at `y` are those near the view, each where the whole has it. */
const checkFrames = (name: string, all: Whole, y: number) => {
  const { frames } = expected(all, y);
  expect(framed().join(",") === frames.join(","), `ADR 0351 I1: ${name} at ${y}: frames ${framed()[0]} to ${framed().at(-1)} (${framed().length}), not ${frames[0]} to ${frames.at(-1)} (${frames.length})`);
  expect(close(pane.scrollTop, y), `ADR 0351 I3: ${name}: the scroll position moved from ${y} to ${pane.scrollTop}`);
  const from = pane.getBoundingClientRect();
  const off = figures().filter((figure) => {
    const box = figure.getBoundingClientRect();
    const want = all.boxes[pageOf(figure)];
    return !(close(box.top - from.top + pane.scrollTop, want.top) && close(box.left - from.left + pane.scrollLeft, want.left)
      && close(box.width, want.width) && close(box.height, want.height));
  });
  expect(!off.length, `ADR 0351 I2: ${name} at ${y}: pages ${off.map((figure) => pageOf(figure) + 1).join(", ")} are not where they are among all the frames`);
  const height = pane.querySelector(".pages")!.getBoundingClientRect().height;
  expect(close(height, all.height), `ADR 0351 I2: ${name} at ${y}: ${height} px high, not ${all.height}`);
  expect(Math.abs(pane.scrollWidth - all.scrollWidth) <= 1, `ADR 0351 I3: ${name} at ${y}: ${pane.scrollWidth} px wide, not ${all.scrollWidth}`);
};

const LONG = 606;
const longPaths = Array.from({ length: LONG }, (_, i) => `/rendered/long/${i + 1}.png`);
const bookOf = (facing: Binding | null, over: Partial<BookSettings> = {}) => {
  const settings: BookSettings = { ...newBookSettings(), mode: facing ? "facing" : "single", binding: facing, ...over };
  return { settings, binding: null, trimmed: bookView(settings, null).trim };
};

/** 606 pages, single and side by side, of one size and of several, in every mode, on four screens. */
const checkLong = async () => {
  const equal = longPaths.map(() => ({ width: 170, height: 240 }));
  const mixed = longPaths.map((_, i) => ({ width: i % 3 === 1 ? 170 : 121, height: i % 5 === 2 ? 150 : 240 }));
  for (const [scale, ratio] of [[1, 1], [1.37, 1.25], [0.83, 1.5], [1, 2]]) {
    if (bridge) await setRatio(ratio);
    for (const facing of [null, "left", "right"] as const) for (const mode of ["exact", "auto", "fixed"] as const) {
      const sizes = facing === "right" ? mixed : mode === "exact" ? mixed : equal;
      const view = { mode, zoom: scale, ratio };
      const name = `${facing ?? "single"}, ${mode}, zoom ${scale}, ratio ${ratio}`;
      const prepared = await preparePages(pane, { paths: longPaths, sizes, dpi: 72 }, () => view, size, bookOf(facing));
      await prepared.mount();
      const all = whole(LONG, sizes, view, facing);
      const end = all.height - pane.clientHeight;
      for (const y of [0, end / 2, end, 1200]) checkFrames(name, all, scrollTo(y));
      const place = { left: 1, top: 30, right: 9, bottom: 40 };
      const at = pagePosition(pane, { page: 400, place: () => place }, { x: pane.scrollLeft, y: pane.scrollTop });
      expect(!!at && close(at.y, all.boxes[399].top + 30 - pane.clientHeight / 3), `ADR 0351 I6: ${name}: page 400 without a frame is at ${at?.y}, not ${all.boxes[399].top}`);
      if (at) checkFrames(`${name}, moved to page 400`, all, scrollTo(at.y));
      expect(inView().includes(399), `ADR 0351 I6: ${name}: page 400 is not in view after the move`);
      prepared.dispose();
    }
  }
  if (bridge) await setRatio(1);
};

/** Page 300 stays while the zoom and the width change; a width with a fraction, and pages that are wider than the pane. */
const checkPlace = async () => {
  const sizes = longPaths.map((_, i) => ({ width: i % 40 === 0 ? 170 : 121, height: 240 }));
  zoom = 1;
  const updates = previewPane(pane, (error) => problems.push(String(error)));
  const target = { workspace: "/", project: "/book", paths: [], mode: "pages" as const, vertical: false };
  const book = bookOf(null);
  const show = async (generation: number, trimmed = false) => {
    await updates.request(target, generation, () => preparePages(pane, { paths: longPaths, sizes, dpi: 72 }, fit, size, { ...book, trimmed }));
    await settle();
  };
  await show(1);
  const before = whole(LONG, sizes, fit(), null);
  scrollTo(before.boxes[299].top + before.boxes[299].height / 4);
  await settle();
  let part = 1 / 4;
  /** The same part of page 300 is at the top as before the change; WebKit cuts the position to a whole pixel. */
  const same = (name: string, facing: Binding | null = null) => {
    const all = whole(LONG, sizes, fit(), facing);
    const { top, height } = all.boxes[299];
    const y = Math.floor(top + part * height);
    expect(Math.abs(pane.scrollTop - y) <= 1, `ADR 0351 I6: ${name}: at ${pane.scrollTop}, not at ${y} in page 300`);
    part = (pane.scrollTop - top) / height;
    checkFrames(name, all, pane.scrollTop);
  };
  same("before");
  for (zoom of [2.6, 0.31, 1.07]) {
    fitPages(pane, fit());
    same(`zoom ${zoom}`);
  }
  pane.style.width = "371.4px";
  await settle();
  same("a width with a fraction");
  pane.style.width = "400px";
  await settle();
  same("the first width");
  // the same pages as a new version, and side by side: the frames begin near those that were in view
  await show(2);
  same("another version");
  Object.assign(book.settings, bookOf("left").settings);
  await show(3, true);
  same("side by side", "left");
  // only the height grows: nothing scrolls, and every page now in view has its frame and its image
  pane.style.height = "2400px";
  await settle();
  await settle();
  const { shown } = expected(whole(LONG, sizes, fit(), "left"), pane.scrollTop);
  for (let i = shown.first; i <= shown.last; i++) expect(holding().includes(i), `ADR 0351 I1: page ${i + 1} came into view with the height and has no image`);
  pane.style.height = "320px";
  await settle();
  updates.close();
};

/** A frame that went and came back is as it was: its slot, its band, its marks and that its page could not be read. */
const checkReturn = async (failing: Set<string>) => {
  const read = api.readBytes;
  const asked: string[] = [];
  api.readBytes = (path) => { asked.push(path); return read(path); };
  failing.add(longPaths[3]);
  zoom = 1;
  const book = bookOf("left", { gutter: true, gutterWidth: 6.35 });
  const prepared = await preparePages(pane, { paths: longPaths, sizes: null, dpi: 72 }, fit, size, book);
  await prepared.mount();
  const root = pane.querySelector<HTMLElement>(".pages")!;
  root.dataset.generation = "final/1/true";
  const mark = (page: number): Mark => ({ order: page, frame: "本文", page, left: 10, top: 20, width: 30, height: 40, overflow: page === 60 });
  const marks = [mark(3), mark(60)];
  applyFrameMarks(pane, "final/1/true", marks);
  scrollTo(0);
  await settle();
  const look = (page: number) => { const copy = figureOf(page).cloneNode(true) as HTMLElement; copy.querySelector("img")!.removeAttribute("src"); return copy.outerHTML; };
  const pages = framed();
  const looks = pages.map(look);
  expect(looks[3].includes(PAGE_FAILED) && looks[2].includes("frame-mark"), "ADR 0351 I5: the failed page or the marked page does not show it at first");
  const all = whole(LONG, null, fit(), "left");
  scrollTo(all.boxes[59].top);
  expect(!figureOf(0), "ADR 0351 I1: page 1 has a frame with page 60 in view");
  expect(figureOf(59).querySelector(".frame-mark.overflow b")?.textContent === "60 本文（あふれ）", "ADR 0351 I5: page 60, which had no frame when the marks came, shows none");
  await settle();
  const framesHold = () => [...live].every((url) => figures().some((figure) => figure.querySelector("img")!.getAttribute("src") === url));
  expect(framesHold() && live.size > 0, "ADR 0351 I4: a page without a frame holds a blob URL");
  scrollTo(0);
  await settle();
  pages.forEach((page, i) => expect(look(page) === looks[i], `ADR 0351 I5: page ${page + 1} came back as ${look(page)}, not ${looks[i]}`));
  expect(asked.filter((path) => path === longPaths[3]).length === 1, "ADR 0351 I5: the page that could not be read was read again");
  expect(framesHold(), "ADR 0351 I4: a page without a frame holds a blob URL after the return");
  // the settings changed while page 60 had no frame, and the marks are of another typesetting
  book.settings.binding = "right";
  layoutBookPages(pane, book, size.inches);
  applyFrameMarks(pane, "final/2/true", marks);
  scrollTo(all.boxes[59].top);
  expect(figureOf(59).dataset.side === "right" && figureOf(59).querySelector<HTMLElement>(".gutter-band")!.dataset.edge === "left",
    "ADR 0351 I5: page 60 came back in the slot of the old binding");
  expect(!pane.querySelector(".frame-mark"), "ADR 0239 I5: marks of another typesetting are shown");
  // from the top to the end at once, and a frame that stays is the same element
  scrollTo(0);
  const kept = figureOf(5);
  scrollTo(all.boxes[4].top);
  expect(figureOf(5) === kept, "ADR 0351 I5: a frame that stayed near the view was made again");
  scrollTo(1e7);
  expect(framed().at(-1) === LONG - 1 && !figureOf(0), "ADR 0351 I1: the end has no frames after one move from the top");
  prepared.dispose();
  failing.delete(longPaths[3]);
  expect(live.size === 0, `ADR 0351 I4: ${live.size} blob URLs are left after the pages were closed`);
  api.readBytes = read;
};

try {
  const image = await png(100, 140);
  const failing = new Set<string>();
  api.readBytes = async (path) => {
    if (failing.has(path)) throw new Error(`cannot read ${path}`);
    return image;
  };
  const paths = (version: string) => Array.from({ length: COUNT }, (_, i) => `/rendered/${version}/${i + 1}.png`);

  // the first version, swapped in with the pages in view decoded
  const first = await preparePages(pane, files(paths("a")), fit, size);
  await first.mount();
  const atSwap = inView();
  expect(atSwap.length > 0, "ADR 0187 I3: no page in view after the swap");
  for (const i of atSwap) {
    const img = figureOf(i).querySelector("img")!;
    expect(img.complete && img.naturalWidth === 100, `ADR 0187 I3: page ${i + 1} in view was not decoded at the swap`);
  }
  await settle();
  const sized = heights();
  expect(sized.every((h) => h > 0 && Math.abs(h - sized[0]) < 0.5), "ADR 0187 I2: the frames do not share the page's size before their images");
  expect(holding().length <= atSwap.length + 2, `ADR 0187 I1: the top of a ${COUNT}-page manuscript held ${holding().length} pages`);

  // scroll to the end: far pages are given back; frames and the scroll position stay
  const end = pane.scrollHeight - pane.clientHeight;
  const stops = [...Array.from({ length: Math.ceil(end / 2400) }, (_, k) => k * 2400), end];
  for (const y of stops) {
    pane.scrollTop = y;
    await settle();
    expect(Math.abs(pane.scrollTop - y) < 1, `ADR 0187 I2: the scroll position moved from ${y} to ${pane.scrollTop}`);
    const view = inView();
    const shown = { first: Math.min(...view), last: Math.max(...view) };
    for (const i of holding()) expect(gap(i, shown) < RELEASE, `ADR 0187 I1: page ${i + 1} held ${gap(i, shown)} pages from the view at ${y}`);
    expect(heights().every((h) => Math.abs(h - sized[0]) < 0.5), `ADR 0187 I2: a frame changed its size at ${y}`);
  }
  expect(!holding().includes(0), "ADR 0187 I1: the first page was not given back at the end");

  // back to the top; a page out of view fails after the swap
  pane.scrollTop = 0;
  await settle();
  const second = paths("b");
  failing.add(second[4]);
  const next = await preparePages(pane, files(second), fit, size);
  await next.mount();
  first.dispose();
  pane.scrollTop = 0;
  await settle();
  pane.scrollTop = figureOf(4).offsetTop - 18;
  await settle();
  expect(figureOf(4).querySelector(".page-failed")?.textContent === PAGE_FAILED, "ADR 0187 I3: the failed page does not say so");
  expect(holding().includes(5) && holding().includes(3), "ADR 0187 I3: the pages around the failed one are not shown");

  // a page in view fails: nothing is swapped
  pane.scrollTop = 0;
  await settle();
  const before = pane.querySelector(".pview");
  const third = paths("c");
  failing.add(third[0]);
  const refused = await preparePages(pane, files(third), fit, size).then(() => false, () => true);
  expect(refused, "ADR 0187 I3: a page in view that failed did not stop the swap");
  expect(pane.querySelector(".pview") === before, "ADR 0187 I3: the shown pages were replaced after a failure");
  next.dispose();

  // Spread controls move the same figures and guide without refetching their pixels.
  const settings: BookSettings = { ...newBookSettings(), mode: "facing", binding: "left", gutter: true, gutterWidth: 6.35 };
  const book = { settings, binding: null };
  const spread = await preparePages(pane, files(paths("spread").slice(0, 4)), fit, size, { ...book, trimmed: true });
  await spread.mount();
  pane.scrollTop = 0;
  await settle();
  const bookFigures = figures();
  const rect = (index: number) => bookFigures[index].getBoundingClientRect();
  expect(bookFigures.map((f) => f.dataset.page).join(",") === "0,1,2,3", "ADR 0271 I1: physical page order changed");
  expect(rect(0).left > rect(1).left && rect(1).top === rect(2).top && rect(1).left < rect(2).left
    && rect(3).left === rect(1).left, "ADR 0271 I1: first, middle and last left-bound slots are wrong");
  const band = bookFigures[0].querySelector<HTMLElement>(".gutter-band")!;
  expect(!band.hidden && band.dataset.edge === "left" && band.style.width === "25%", "ADR 0271 I2: guide is not one quarter of the first page's inside");
  settings.binding = "right";
  layoutBookPages(pane, book, size.inches);
  expect(rect(0).left < rect(1).left && rect(1).left > rect(2).left && rect(3).left === rect(1).left
    && band.getAttribute("data-edge") === "right", "ADR 0271 I1, I2: right binding did not mirror the slots and guide");

  // At high zoom only one side is visible. Reversing the binding must keep that physical page.
  zoom = 4;
  fitPages(pane, fit());
  pane.scrollTop += rect(1).top - pane.getBoundingClientRect().top + 1;
  pane.scrollLeft += rect(1).left - pane.getBoundingClientRect().left + 1;
  await settle();
  settings.binding = "left";
  layoutBookPages(pane, book, size.inches);
  const bound = pane.getBoundingClientRect();
  expect(rect(1).left < bound.right && rect(1).right > bound.left
    && rect(1).top < bound.bottom && rect(1).bottom > bound.top, "ADR 0271 I1: changing binding moved the current physical page out of view");
  settings.mode = "single";
  layoutBookPages(pane, book, size.inches);
  expect(rect(1).top < bound.bottom && rect(1).bottom > bound.top && rect(1).top < rect(2).top,
    "ADR 0271 I1: switching to a single page lost the current physical page");
  spread.dispose();

  await checkReturn(failing);
  await checkPlace();
  await checkLong();

  // A direct PDF can receive several different view requests before the first renderer returns.
  const directories: string[] = [];
  const rendered: string[] = [];
  let renderInFlight = 0;
  let maxInFlight = 0;
  let finishFirst!: () => void;
  const firstDraw = new Promise<void>((resolve) => { finishFirst = resolve; });
  api.readText = async () => { throw new Error("not found"); };
  api.tempDir = async (name) => { directories.push(name); return "/images/" + name; };
  api.listDir = async (path) => [path + "/page-0001.png", path + "/page-0002.png"];
  api.pngSizes = async (all) => all.map(() => [100, 140]);
  let supportsTrim = false;
  api.tool = async (_name, _cwd, args) => {
    const box = args.includes("--box") ? "trim" : "media";
    renderInFlight++;
    maxInFlight = Math.max(maxInFlight, renderInFlight);
    rendered.push(box);
    if (rendered.length === 1) await firstDraw;
    renderInFlight--;
    if (box === "trim" && !supportsTrim) return { code: 1, stdout: "", stderr: "--box is not supported" };
    return { code: 0, stdout: "", stderr: "" };
  };
  const select = <T extends HTMLElement>(query: string) => pane.querySelector<T>(query)!;
  const click = (query: string) => select(query).click();
  const change = (query: string, value: string) => {
    const input = select<HTMLInputElement>(query);
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  drawPdf(pane, "/book/output.pdf", "/book", 72, (error) => problems.push(String(error)));
  await settle();
  click('[data-book-mode="facing"]');
  change("[data-book-binding]", "left");
  click('[data-book-mode="single"]');
  finishFirst();
  await until(() => rendered.length === 3 && renderInFlight === 0 && figures().length === 2);
  await settle();
  expect(maxInFlight === 1 && rendered.join(",") === "media,media,media" && figures().length === 2,
    "ADR 0271 I3: fast switches did not serialize the renders for the same PDF");
  click('[data-book-mode="facing"]');
  await until(() => pane.querySelector(".book-status")?.textContent?.includes(TRIM_FAILED) === true);
  expect(!pane.querySelector(".pages-facing") && pane.querySelector(".book-status")?.textContent?.includes(TRIM_FAILED) === true,
    "ADR 0271 I3: unsupported trim did not retain the single pages and report the fallback");
  supportsTrim = true;
  click('[data-book-mode="single"]');
  click('[data-book-mode="facing"]');
  await until(() => !!pane.querySelector(".pages-facing") && directories.some((dir) => dir.includes("-trim-stage-")));
  click("[data-book-gutter]");
  change("[data-book-width]", "10");
  expect(!!pane.querySelector(".pages-facing") && directories.some((dir) => dir.includes("-trim-stage-"))
    && !select<HTMLElement>(".gutter-band").hidden && pane.querySelector(".book-status")?.textContent?.includes("未検査") === true,
    "ADR 0271 I2, I3: direct PDF lost the trim image, guide or uninspected status");
  closePdf(pane);
  result.textContent = JSON.stringify({ ok: problems.length === 0, problems, ms: Math.round(performance.now()) });
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, error: String(error), problems });
}
bridge?.report.postMessage(result.textContent);
