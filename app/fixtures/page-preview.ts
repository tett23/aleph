// Check in WebKit that the page preview reads only the pages near the view, keeps
// the frames' size and the scroll position, and swaps only when the pages in
// view are decoded (ADR 0187 I1, I2, I3).
import { api } from "../api.ts";
import { newBookSettings, type BookSettings } from "../preview/book.ts";
import { closePdf, drawPdf } from "../preview/pdf.ts";
import { estimateVisible, gap, RELEASE } from "../preview/page-loader.ts";
import { layoutBookPages, PAGE_FAILED, preparePages } from "../preview/render.ts";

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
const bridge = (window as Window & { webkit?: { messageHandlers: { report: Channel } } }).webkit?.messageHandlers;

const settle = async () => {
  for (let i = 0; i < 2; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
  await new Promise((resolve) => setTimeout(resolve, 20));
};
const figures = () => [...pane.querySelectorAll<HTMLElement>("figure.page")];
const inView = () => {
  const frame = pane.getBoundingClientRect();
  return figures().flatMap((f, i) => {
    const r = f.getBoundingClientRect();
    return r.bottom >= frame.top && r.top <= frame.bottom ? [i] : [];
  });
};
const holding = () => figures().flatMap((f, i) => f.querySelector("img")?.getAttribute("src")?.startsWith("blob:") ? [i] : []);
const heights = () => figures().map((f) => f.getBoundingClientRect().height);
const problems: string[] = [];
const expect = (ok: boolean, message: string) => { if (!ok) problems.push(message); };

try {
  const image = await png(100, 140);
  const failing = new Set<string>();
  api.readBytes = async (path) => {
    if (failing.has(path)) throw new Error(`cannot read ${path}`);
    return image;
  };
  api.pngSizes = async (paths) => paths.map(() => [100, 140] as [number, number]);
  const paths = (version: string) => Array.from({ length: COUNT }, (_, i) => `/rendered/${version}/${i + 1}.png`);

  // the first version, swapped in with the pages in view decoded
  const first = await preparePages(pane, paths("a"), () => 1, size);
  await first.mount();
  const atSwap = inView();
  expect(atSwap.length > 0, "ADR 0187 I3: no page in view after the swap");
  for (const i of atSwap) {
    const img = figures()[i].querySelector("img")!;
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
    expect(heights().every((h, i) => Math.abs(h - sized[i]) < 0.5), `ADR 0187 I2: a frame changed its size at ${y}`);
  }
  expect(!holding().includes(0), "ADR 0187 I1: the first page was not given back at the end");

  // back to the top; a page out of view fails after the swap
  pane.scrollTop = 0;
  await settle();
  const second = paths("b");
  failing.add(second[4]);
  const next = await preparePages(pane, second, () => 1, size);
  await next.mount();
  first.dispose();
  pane.scrollTop = 0;
  await settle();
  pane.scrollTop = figures()[4].offsetTop - 18;
  await settle();
  expect(figures()[4].querySelector(".page-failed")?.textContent === PAGE_FAILED, "ADR 0187 I3: the failed page does not say so");
  expect(holding().includes(5) && holding().includes(3), "ADR 0187 I3: the pages around the failed one are not shown");

  // a page in view fails: nothing is swapped
  pane.scrollTop = 0;
  await settle();
  const before = pane.querySelector(".pview");
  const third = paths("c");
  failing.add(third[0]);
  const refused = await preparePages(pane, third, () => 1, size).then(() => false, () => true);
  expect(refused, "ADR 0187 I3: a page in view that failed did not stop the swap");
  expect(pane.querySelector(".pview") === before, "ADR 0187 I3: the shown pages were replaced after a failure");
  next.dispose();

  // Spread controls move the same figures and guide without refetching their pixels.
  const settings: BookSettings = { ...newBookSettings(), mode: "facing", binding: "left", gutter: true, gutterWidth: 6.35 };
  const book = { settings, binding: null };
  const spread = await preparePages(pane, paths("spread").slice(0, 4), () => 1, size, { ...book, trimmed: true });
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
  pane.querySelector<HTMLElement>(".pages")!.style.setProperty("--zoom", "4");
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

  // A direct PDF can receive several different view requests before the first renderer returns.
  const directories: string[] = [];
  const rendered: string[] = [];
  let renderInFlight = 0;
  let maxInFlight = 0;
  let finishFirst!: () => void;
  const firstDraw = new Promise<void>((resolve) => { finishFirst = resolve; });
  api.tempDir = async (name) => { directories.push(name); return "/images/" + name; };
  api.listDir = async (path) => [path + "/page-0001.png", path + "/page-0002.png"];
  let supportsTrim = false;
  api.tool = async (_name, _cwd, args) => {
    const box = args.includes("--box") ? "trim" : "media";
    renderInFlight++;
    maxInFlight = Math.max(maxInFlight, renderInFlight);
    // the first stage of each draw (ADR 0274) is not counted as a render of the PDF
    if (!args.includes("--pages")) {
      rendered.push(box);
      if (rendered.length === 1) await firstDraw;
    }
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
  await settle();
  expect(maxInFlight === 1 && rendered.join(",") === "media,media" && figures().length === 2,
    "ADR 0271 I3: fast switches did not serialize the renders for the same PDF");
  click('[data-book-mode="facing"]');
  await settle();
  expect(!pane.querySelector(".pages-facing") && pane.querySelector(".book-status")?.textContent?.includes("仕上がり表示を取得できませんでした") === true,
    "ADR 0271 I3: unsupported trim did not retain the single pages and report the fallback");
  supportsTrim = true;
  click('[data-book-mode="single"]');
  click('[data-book-mode="facing"]');
  await settle();
  click("[data-book-gutter]");
  change("[data-book-width]", "10");
  expect(!!pane.querySelector(".pages-facing") && directories.some((dir) => dir.endsWith("-trim"))
    && !select<HTMLElement>(".gutter-band").hidden && pane.querySelector(".book-status")?.textContent?.includes("未検査") === true,
    "ADR 0271 I2, I3: direct PDF lost the trim image, guide or uninspected status");
  closePdf(pane);

  // ADR 0274: a direct PDF is drawn first pages first, and its pages are read as they come into view.
  const TOTAL = 300;
  const LANDSCAPE = new Set([7, 8]);
  const direct = () => {
    const el = document.createElement("div");
    el.className = "pbody file-preview";
    el.style.cssText = "width: 400px; height: 320px; overflow: auto; position: relative";
    document.body.append(el);
    return el;
  };
  type Shem = { pages: boolean; box: "media" | "trim"; dir: string };
  const calls: Shem[] = [];
  const temps: string[] = [];
  let total = TOTAL;
  let available = 0;
  let firstFails = false;
  let fullFails: (box: "media" | "trim") => boolean = () => false;
  let holdFull: Promise<void> | null = null;
  // the pane and the frame count of the stage about to be swapped in; reads made before it shows them are counted
  let swapping: { el: HTMLElement; count: number } | null = null;
  let readsBeforeSwap = 0;
  api.readBytes = async () => {
    if (swapping && pagesOf(swapping.el).length !== swapping.count) readsBeforeSwap++;
    return image;
  };
  api.tempDir = async (name) => { temps.push(name); return "/images/" + name; };
  api.listDir = async (path) => Array.from({ length: available }, (_, i) => `${path}/page-${String(i + 1).padStart(4, "0")}.png`);
  api.pngSizes = async (paths) => paths.map((_, i) => LANDSCAPE.has(i) ? [140, 100] as [number, number] : [100, 140] as [number, number]);
  api.tool = async (_name, _cwd, args) => {
    const pages = args.includes("--pages");
    const box = args.includes("--box") ? "trim" : "media";
    calls.push({ pages, box, dir: args[args.length - 1] });
    if (pages) {
      if (firstFails || total < 4) return { code: 1, stdout: "", stderr: `page 4 does not exist: the document has ${total} pages` };
      available = 4;
      return { code: 0, stdout: "", stderr: "" };
    }
    if (holdFull) await holdFull;
    if (fullFails(box)) return { code: 1, stdout: "", stderr: "unsupported operator gs" };
    available = total;
    return { code: 0, stdout: "", stderr: "" };
  };
  const pagesOf = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>("figure.page")];
  const heldIn = (el: HTMLElement) => pagesOf(el).flatMap((f, i) => f.querySelector("img")?.getAttribute("src")?.startsWith("blob:") ? [i] : []);
  const viewOf = (el: HTMLElement) => {
    const frame = el.getBoundingClientRect();
    return pagesOf(el).flatMap((f, i) => {
      const r = f.getBoundingClientRect();
      return r.bottom > frame.top && r.top < frame.bottom ? [i] : [];
    });
  };
  const progress = (el: HTMLElement) => el.querySelector(".book-file-head")?.textContent?.includes("残りのページを描いています") === true;
  // waits until `done`, or two seconds
  const until = (done: () => boolean) => new Promise<void>((resolve) => {
    const end = performance.now() + 2000;
    const check = () => done() || performance.now() > end ? resolve() : requestAnimationFrame(check);
    check();
  });
  const frames = (el: HTMLElement, count: number) => until(() => pagesOf(el).length === count);

  // first pages first, then the whole PDF read as it comes into view
  {
    const el = direct();
    let release!: () => void;
    holdFull = new Promise((resolve) => { release = resolve; });
    calls.length = 0;
    temps.length = 0;
    readsBeforeSwap = 0;
    swapping = { el, count: 4 };
    drawPdf(el, "/book/long.pdf", "/book", 72, (error) => problems.push(String(error)));
    await frames(el, 4);
    const atFirst = readsBeforeSwap;
    await settle();
    expect(calls[0]?.pages === true, "ADR 0274 I4: the first shem call did not have --pages 1-4");
    expect(pagesOf(el).length === 4 && progress(el) && calls.length === 2,
      "ADR 0274 I4: the first four pages were not shown before the whole PDF was drawn");
    const estimate = estimateVisible({ width: el.clientWidth, height: el.clientHeight, zoom: 1, aspect: 1.4, count: 4 }).length;
    expect(atFirst <= estimate, `ADR 0274 I3: ${atFirst} pages were read before the first swap, ${estimate} were in view`);
    expect(temps.length === 1, "ADR 0274 I8: the first stage did not make its folder once");
    readsBeforeSwap = 0;
    swapping = { el, count: TOTAL };
    release();
    await frames(el, TOTAL);
    const atFull = readsBeforeSwap;
    swapping = null;
    await settle();
    holdFull = null;
    expect(temps.length === 1 && calls[1]?.dir === calls[0]?.dir, "ADR 0274 I8: the whole PDF was not drawn into the first stage's folder");
    expect(pagesOf(el).length === TOTAL && !progress(el), "ADR 0274 I4: the whole PDF did not replace the first pages");
    expect(atFull <= Math.max(1, viewOf(el).length), `ADR 0274 I3: ${atFull} pages were read before the whole PDF was swapped in`);
    const ratio = (f: HTMLElement) => { const r = f.getBoundingClientRect(); return r.width / r.height; };
    const sizedPdf = pagesOf(el).map((f) => f.getBoundingClientRect().height);
    expect(pagesOf(el).every((f, i) => Math.abs(ratio(f) - (LANDSCAPE.has(i) ? 1.4 : 1 / 1.4)) < 0.01),
      "ADR 0274 I2: a frame does not have its page's ratio before its image");
    expect(heldIn(el).length <= viewOf(el).length + 2, `ADR 0274 I1: the top of a ${TOTAL}-page PDF held ${heldIn(el).length} pages`);
    const end = el.scrollHeight - el.clientHeight;
    for (const y of [...Array.from({ length: Math.ceil(end / 2400) }, (_, k) => k * 2400), end]) {
      el.scrollTop = y;
      await settle();
      const view = viewOf(el);
      const shown = { first: Math.min(...view), last: Math.max(...view) };
      for (const i of heldIn(el)) expect(gap(i, shown) < RELEASE, `ADR 0274 I1: page ${i + 1} held ${gap(i, shown)} pages from the view at ${y}`);
      expect(pagesOf(el).every((f, i) => Math.abs(f.getBoundingClientRect().height - sizedPdf[i]) < 0.5), `ADR 0274 I2: a frame changed its size at ${y}`);
    }
    expect(!heldIn(el).includes(0), "ADR 0274 I1: the first page was not given back at the end");
    closePdf(el);
    el.remove();
  }

  // a PDF of one page: the first stage fails and the whole PDF decides
  {
    const el = direct();
    total = 1;
    calls.length = 0;
    drawPdf(el, "/book/one.pdf", "/book", 72, (error) => problems.push(String(error)));
    await settle();
    await settle();
    expect(calls.map((c) => c.pages).join(",") === "true,false" && pagesOf(el).length === 1 && !el.querySelector(".hint"),
      "ADR 0274 I4, I5: a one-page PDF was not drawn by the second stage");
    closePdf(el);
    el.remove();
  }

  // the first stage fails for another reason; the whole PDF still decides
  {
    const el = direct();
    total = 5;
    firstFails = true;
    drawPdf(el, "/book/five.pdf", "/book", 72, (error) => problems.push(String(error)));
    await settle();
    await settle();
    expect(pagesOf(el).length === 5, "ADR 0274 I5: a failed first stage stopped the whole PDF");
    firstFails = false;
    closePdf(el);
    el.remove();
  }

  // the whole PDF fails after its first pages were shown: as if the first stage had not run
  {
    const el = direct();
    total = 12;
    fullFails = () => true;
    drawPdf(el, "/book/broken.pdf", "/book", 72, (error) => problems.push(String(error)));
    await settle();
    await settle();
    expect(pagesOf(el).length === 0 && el.querySelector(".hint")?.textContent?.includes("shem で描けない PDF です") === true
      && !!el.querySelector(".hint button") && !progress(el),
      "ADR 0274 I6: a failed whole PDF kept the first pages instead of offering the PDF app");
    closePdf(el);
    el.remove();
  }

  // the trimmed pages fail after their first pages: the media pages come back
  {
    const el = direct();
    total = 12;
    fullFails = (box) => box === "trim";
    drawPdf(el, "/book/untrimmed.pdf", "/book", 72, (error) => problems.push(String(error)));
    await settle();
    await settle();
    const shown = pagesOf(el).length;
    let trimmedFirst = false;
    const watchTrim = new MutationObserver(() => {
      if (el.querySelector('.pview[data-trimmed="true"]') && pagesOf(el).length === 4) trimmedFirst = true;
    });
    watchTrim.observe(el, { childList: true, subtree: true, attributes: true });
    el.querySelector<HTMLElement>('[data-book-mode="facing"]')!.click();
    const binding = el.querySelector<HTMLSelectElement>("[data-book-binding]")!;
    binding.value = "left";
    binding.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => el.querySelector(".book-status")?.textContent?.includes("仕上がり表示を取得できませんでした") === true);
    await settle();
    watchTrim.disconnect();
    expect(trimmedFirst, "ADR 0274 I4: the first trimmed pages were not shown before the trimmed PDF failed");
    expect(shown === 12 && pagesOf(el).length === 12 && !el.querySelector(".pages-facing")
      && el.querySelector(".pview")?.getAttribute("data-trimmed") === "false"
      && el.querySelector(".book-status")?.textContent?.includes("仕上がり表示を取得できませんでした") === true,
      "ADR 0274 I6: a failed trimmed PDF did not bring back the media pages");
    fullFails = () => false;
    closePdf(el);
    el.remove();
  }
  result.textContent = JSON.stringify({ ok: problems.length === 0, problems });
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, error: String(error), problems });
}
bridge?.report.postMessage(result.textContent);
