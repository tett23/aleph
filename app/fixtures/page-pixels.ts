// Check in WebKit that the page images are shown pixel for pixel (docs/adr/0349): pages of one-pixel black and
// white squares keep no grey in the pixels WebKit draws, the frames keep their size, the page in view stays, and
// a scroll bar that takes room does not make the redraws go on.
import { api } from "../api.ts";
import { newBookSettings, type BookSettings } from "../preview/book.ts";
import { pageFit } from "../preview/page-fit.ts";
import { autoDpi, type DpiInput, type PixelSize } from "../preview/pages.ts";
import { closePdf, drawPdf } from "../preview/pdf.ts";
import { fitPages, pagePosition, preparePages, previewPane } from "../preview/render.ts";

const pane = document.querySelector<HTMLElement>("main")!;
const result = document.querySelector<HTMLElement>("#result")!;
type Channel = { postMessage(data: string): void };
const probe = window as Window & {
  webkit?: { messageHandlers: { report: Channel; ratio: Channel; pixels: Channel } };
  resumeProbe?: (value?: unknown) => void;
};
const bridge = probe.webkit?.messageHandlers;
const ask = <T,>(channel: Channel, message: object | number) =>
  new Promise<T>((resolve) => { probe.resumeProbe = (value) => resolve(value as T); channel.postMessage(JSON.stringify(message)); });

const problems: string[] = [];
const seen: string[] = [];
const expect = (ok: boolean, message: string) => { if (!ok) problems.push(message); };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const settle = async () => {
  for (let i = 0; i < 2; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
  await wait(30);
};

/** A PNG of one-pixel squares, black and white in turn. */
const squares = async ({ width, height }: PixelSize) => {
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const paint = canvas.getContext("2d")!;
  const data = paint.createImageData(width, height);
  new Uint32Array(data.data.buffer).forEach((_, i, all) => { all[i] = (i % width + Math.floor(i / width)) % 2 ? 0xffffffff : 0xff000000; });
  paint.putImageData(data, 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => (value ? resolve(value) : reject(Error("Could not encode PNG")))));
  return blob.arrayBuffer();
};
const made = new Map<string, Promise<ArrayBuffer>>();
const pngOf = (size: PixelSize) => {
  const key = `${size.width}x${size.height}`;
  if (!made.has(key)) made.set(key, squares(size));
  return made.get(key)!;
};
const files = new Map<string, PixelSize>();
api.readBytes = async (path) => pngOf(files.get(path)!);

const figures = () => [...pane.querySelectorAll<HTMLElement>("figure.page")];
/** The 0-based page of a frame; only the pages near the view have one (docs/adr/0351). */
const pageOf = (figure: HTMLElement) => Number(figure.dataset.page);
const figureOf = (page: number) => pane.querySelector<HTMLElement>(`figure.page[data-page="${page}"]`)!;
type Paper = { inches: number; height: number };
const A5: Paper = { inches: 148 / 25.4, height: 2 };
/** The pages of `papers` as shem draws them at the dpi that fits the pane. */
const drawnFor = (papers: Paper[], facing: boolean) => {
  const inches = Math.max(...papers.map((paper) => paper.inches));
  const input = (): DpiInput => ({ width: pane.clientWidth, ratio: devicePixelRatio, zoom: 1, inches, facing });
  const dpi = autoDpi(input());
  const sizes = papers.map((paper) => ({ width: Math.ceil(paper.inches * dpi), height: Math.ceil(paper.height * dpi) }));
  const paths = sizes.map((size, i) => {
    const path = `/drawn/${dpi}/${i + 1}.png`;
    files.set(path, size);
    return path;
  });
  return { drawn: { paths, sizes, dpi }, fit: () => pageFit(input(), dpi, sizes) };
};
const book = (facing: boolean) => {
  const settings: BookSettings = { ...newBookSettings(), mode: facing ? "facing" : "single", binding: "left" };
  return { settings, binding: null, trimmed: facing };
};

/** The pixels of each frame in view that are neither black nor white, and all of them; the edges are left out. */
const greys = () => {
  const view = pane.getBoundingClientRect();
  const rects = figures().map((figure) => figure.getBoundingClientRect()).filter((r) => r.top < view.top + pane.clientHeight - 20).map((r) => {
    const bottom = Math.min(r.bottom, view.top + pane.clientHeight);
    return { x: r.left + 3, y: r.top + 3, width: r.width - 6, height: bottom - r.top - 6 };
  });
  return ask<[number, number][]>(bridge!.pixels, { rects });
};

const checkPixels = async (facing: boolean) => {
  const name = `ratio ${devicePixelRatio}, ${facing ? "side by side" : "single"}`;
  const { drawn, fit } = drawnFor([A5, A5, A5, A5], facing);
  const prepared = await preparePages(pane, drawn, fit, A5, book(facing));
  await prepared.mount();
  await settle();
  expect(fit().mode === "exact", `ADR 0349 I1: ${name}: the images are not of the dpi that fits`);
  figures().forEach((figure) => {
    const i = pageOf(figure);
    const box = figure.getBoundingClientRect();
    expect(Math.abs(box.width * devicePixelRatio - drawn.sizes[i].width) < 0.1 && Math.abs(box.height * devicePixelRatio - drawn.sizes[i].height) < 0.1,
      `ADR 0349 I1: ${name}: page ${i + 1} is ${box.width} x ${box.height}, its image ${drawn.sizes[i].width} x ${drawn.sizes[i].height}`);
  });
  if (facing) {
    const [left, right] = [1, 2].map((page) => figureOf(page).getBoundingClientRect());
    expect(Math.abs(right.left - left.right - 4) < 1.1, `ADR 0349 I1: ${name}: the pages are ${right.left - left.right} px apart at the gutter`);
  }
  if (bridge) {
    const found = await greys();
    seen.push(`${name}: ${found.map(([grey, all]) => `${grey}/${all}`).join(" ")}`);
    expect(found.length > 0 && found.every(([grey, all]) => all > 1000 && grey === 0), `ADR 0349 A2: ${name}: grey pixels ${JSON.stringify(found)}`);
    // the check can tell: the same image one pixel narrower is grey
    figureOf(0).style.setProperty("--across", String(drawn.sizes[0].width - 1));
    await settle();
    const [[grey, all]] = await greys();
    seen.push(`${name}, one pixel narrower: ${grey}/${all}`);
    expect(grey > all / 10, `ADR 0349 A2: ${name}: an image one pixel narrower shows only ${grey} grey pixels of ${all}`);
  }
  prepared.dispose();
};

/** Pages of two sizes: each has its own frame, the same before, with and without its image. */
const checkFrames = async () => {
  const wide: Paper = { inches: 210 / 25.4, height: 3 };
  const { drawn, fit } = drawnFor(Array.from({ length: 60 }, (_, i) => (i % 3 === 1 ? wide : A5)), false);
  const prepared = await preparePages(pane, drawn, fit, A5, book(false));
  await prepared.mount();
  const sizes = () => new Map(figures().map((figure) => { const { width, height } = figure.getBoundingClientRect(); return [pageOf(figure), [width, height]]; }));
  const ofImages = () => [...sizes()].every(([i, [w, h]]) => Math.abs(w * devicePixelRatio - drawn.sizes[i].width) < 0.1 && Math.abs(h * devicePixelRatio - drawn.sizes[i].height) < 0.1);
  expect(ofImages(), "ADR 0349 I1, I5: the frames of two sizes are not those of their images before these are read");
  for (const at of [0, 0.5, 1, 0]) {
    pane.scrollTop = at * (pane.scrollHeight - pane.clientHeight);
    const y = pane.scrollTop;
    await settle();
    expect(ofImages(), `ADR 0349 I5: a frame changed its size at ${at}`);
    expect(Math.abs(pane.scrollTop - y) < 1, `ADR 0349 I5: the scroll position moved at ${at}`);
  }
  expect(figures().some((figure) => !figure.querySelector("img")!.getAttribute("src")), "ADR 0349 I5: no image was given back");
  // scaled: the narrow pages stay narrower by the same share
  fitPages(pane, { mode: "auto", zoom: 1, ratio: devicePixelRatio });
  const [narrow, broad] = [0, 1].map((page) => sizes().get(page)!);
  expect(Math.abs(narrow[0] / broad[0] - drawn.sizes[0].width / drawn.sizes[1].width) < 0.01 && Math.abs(narrow[1] / narrow[0] - drawn.sizes[0].height / drawn.sizes[0].width) < 0.01,
    "ADR 0349 I5: a scaled frame lost its share of the width or its proportions");
  prepared.dispose();
};

/** Page 250 of 300 stays at the top when the pane is narrowed, scaled, drawn again and zoomed. */
const checkPlace = async () => {
  const papers = Array.from({ length: 300 }, () => A5);
  const updates = previewPane(pane, (error) => problems.push(String(error)));
  const target = { workspace: "/", project: "/book", paths: [], mode: "pages" as const, vertical: false };
  const show = async (generation: number) => {
    const { drawn, fit } = drawnFor(papers, false);
    await updates.request(target, generation, () => preparePages(pane, drawn, fit, A5, book(false)));
    await settle();
    return fit;
  };
  const top = () => pageOf(figures().find((figure) => figure.getBoundingClientRect().bottom > pane.getBoundingClientRect().top)!);
  const within = () => { const box = figureOf(249)?.getBoundingClientRect(); return box ? -box.top / box.height : NaN; };
  const fit = await show(1);
  const start = pagePosition(pane, { page: 250, place: () => ({ left: 0, top: 0, right: 0, bottom: 0 }) }, { x: pane.scrollLeft, y: pane.scrollTop })!;
  pane.scrollTop = start.y + pane.clientHeight / 3 + 40;
  await settle();
  expect(top() === 249, `ADR 0349 I8: the check starts at page ${top() + 1}`);
  const place = within();
  const same = (when: string) => expect(top() === 249 && Math.abs(within() - place) < 0.02, `ADR 0349 I8: ${when}: page ${top() + 1} is at the top, ${within()} of page 250, ${place} before`);
  pane.style.right = "3px";
  fitPages(pane, fit());
  await settle();
  same("scaled after a change of the width");
  await show(2);
  same("drawn again");
  fitPages(pane, { mode: "auto", zoom: 0.5, ratio: devicePixelRatio });
  await settle();
  same("zoomed out");
  pane.style.right = "";
  updates.close();
};

/** One page as tall as the pane, so that a redraw could show and hide the scroll bar by turns. */
const checkScrollBar = async () => {
  const dpis: number[] = [];
  const paper: Paper = { inches: A5.inches, height: (pane.clientHeight - 62) / 158 };
  api.readText = async () => { throw new Error("not found"); };
  api.tempDir = async () => "/one";
  api.listDir = async () => ["/one/1.png"];
  api.pngSizes = async (paths) => paths.map((path) => { const size = files.get(path)!; return [size.width, size.height]; });
  api.tool = async (_name, _cwd, args) => {
    // A one-page PDF cannot render the provisional range 1–4.
    if (args.includes("--pages")) return { code: 1, stdout: "", stderr: "page range exceeds document length" };
    const dpi = Number(args[args.indexOf("--dpi") + 1]);
    dpis.push(dpi);
    files.set("/one/1.png", { width: Math.ceil(paper.inches * dpi), height: Math.ceil(paper.height * dpi) });
    return { code: 0, stdout: "", stderr: "" };
  };
  drawPdf(pane, "/files/one.pdf", "/files", 0, (error) => problems.push(String(error)));
  await wait(700);
  const opened = dpis.length;
  pane.style.right = "40px";
  await wait(1500);
  expect(opened === 2 && dpis.length === 3, `ADR 0349 I4: one page as tall as the pane was drawn at ${dpis.join(", ")} dpi`);
  expect(pane.querySelector(".pages-exact") !== null, "ADR 0349 I1: the page drawn again is scaled");
  closePdf(pane);
  pane.style.right = "";
};

const tauri = { transformCallback: () => 1, invoke: async () => 1, metadata: { currentWindow: { label: "fixture" } } };
if (!("__TAURI_INTERNALS__" in window)) Object.defineProperty(window, "__TAURI_INTERNALS__", { value: tauri });
try {
  for (const ratio of bridge ? [1, 1.25, 1.5, 2] : [devicePixelRatio]) {
    if (bridge) await ask(bridge.ratio, ratio);
    expect(devicePixelRatio === ratio, `ADR 0349 A2: the ratio is ${devicePixelRatio}, not ${ratio}`);
    for (const facing of [false, true]) await checkPixels(facing);
  }
  if (bridge) await ask(bridge.ratio, 1);
  await checkFrames();
  await checkPlace();
  await checkScrollBar();
  result.textContent = JSON.stringify({ ok: problems.length === 0, problems, seen });
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, error: String(error), problems, seen });
}
bridge?.report.postMessage(result.textContent!);
