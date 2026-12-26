// A long direct PDF renders its first four pages first and reads only the view (ADR 0274 I1-I4, I8).
import { api } from "../api.ts";
import { closePdf, drawPdf } from "../preview/pdf.ts";
import { pagePosition } from "../preview/render.ts";

const pane = document.querySelector<HTMLElement>("main")!;
const result = document.querySelector<HTMLElement>("#result")!;
const problems: string[] = [];
const expect = (yes: boolean, message: string) => { if (!yes) problems.push(message); };
const probe = window as Window & { webkit?: { messageHandlers: { report: { postMessage(text: string): void } } } };
const tauri = { transformCallback: () => 1, invoke: async () => 1, metadata: { currentWindow: { label: "fixture" } } };
if (!("__TAURI_INTERNALS__" in window)) Object.defineProperty(window, "__TAURI_INTERNALS__", { value: tauri });

const settle = async () => {
  await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  await new Promise((done) => setTimeout(done, 20));
};
const frames = () => [...pane.querySelectorAll<HTMLElement>("figure.page")];
const visible = () => frames().filter((figure) => {
  const frame = figure.getBoundingClientRect();
  const view = pane.getBoundingClientRect();
  return frame.bottom > view.top && frame.top < view.bottom;
});
const holding = () => frames().flatMap((figure) => figure.querySelector("img")?.getAttribute("src")?.startsWith("blob:") ? [Number(figure.dataset.page)] : []);
const scrollTo = (y: number) => { pane.scrollTop = y; pane.dispatchEvent(new Event("scroll")); };

try {
  const canvas = document.createElement("canvas");
  canvas.width = 100;
  canvas.height = 140;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#888";
  context.fillRect(0, 0, 100, 140);
  const blob = await new Promise<Blob>((done) => canvas.toBlob((value) => done(value!)));
  const image = await blob.arrayBuffer();
  let count = 0;
  let tempCalls = 0;
  const renders: { first: boolean; dir: string }[] = [];
  const reads: string[] = [];
  let finishFull!: () => void;
  const fullHeld = new Promise<void>((done) => { finishFull = done; });
  api.readText = async () => { throw Error("not found"); };
  api.tempDir = async (name) => { tempCalls++; count = 0; return `/rendered/${name}`; };
  api.listDir = async (dir) => Array.from({ length: count }, (_, i) => `${dir}/page-${String(i + 1).padStart(4, "0")}.png`);
  api.pngSizes = async (paths) => paths.map((_, i) => i === 149 ? [140, 100] : [100, 140]);
  api.readBytes = async (path) => { reads.push(path); return image; };
  api.tool = async (_name, _cwd, args) => {
    const first = args.includes("--pages");
    renders.push({ first, dir: args.at(-1)! });
    if (!first) await fullHeld;
    count = first ? 4 : 300;
    return { code: 0, stdout: "", stderr: "" };
  };
  drawPdf(pane, "/book/long.pdf", "/book", 72, (error) => problems.push(String(error)));
  await settle();
  expect(renders.length === 2 && renders[0].first && !renders[1].first, "ADR 0274 I4: render order");
  expect(renders[0].dir === renders[1].dir && tempCalls === 1, "ADR 0274 I8: stages use one directory");
  expect(!!pane.querySelector(".book-progress") && !!pane.querySelector(".pages"), "ADR 0274 I4: first pages are visible before full render");
  expect(reads.length < 4, `ADR 0274 I3: first stage read ${reads.length} pages`);
  const third = pane.querySelector<HTMLElement>('figure.page[data-page="2"]');
  if (third) scrollTo(pane.scrollTop + third.getBoundingClientRect().top - pane.getBoundingClientRect().top + 10);
  await settle();
  finishFull();
  await settle();
  expect(visible().some((figure) => Number(figure.dataset.page) === 2), "ADR 0274 I4: scroll in the first stage was lost at the full swap");
  expect(!pane.querySelector(".book-progress"), "ADR 0274 I4: progress remains after full render");
  expect(reads.length < 15, `ADR 0274 I1: full render read ${reads.length} of 300 pages at top`);
  expect(frames().length < 30 && visible().length > 0, "ADR 0274 I1: only near frames exist");
  const position = pagePosition(pane, { page: 150, place: () => ({ left: 0, top: 0, right: 20, bottom: 20 }) }, { x: 0, y: 0 });
  if (position) scrollTo(position.y);
  await settle();
  const mixed = pane.querySelector<HTMLElement>('figure.page[data-page="149"]');
  expect(!!mixed && mixed.style.getPropertyValue("--across").trim() === "140" && mixed.style.getPropertyValue("--down").trim() === "100",
    "ADR 0274 I2: mixed page frame has its PNG dimensions");
  scrollTo(pane.scrollHeight - pane.clientHeight);
  await settle();
  expect(!holding().includes(0) && holding().every((i) => i >= 285), "ADR 0274 I1: far pages keep no Blob URL");
  expect(reads.length < 30, `ADR 0274 I1: ${reads.length} of 300 images read after scrolling`);
  closePdf(pane);
  result.textContent = JSON.stringify({ ok: problems.length === 0, problems, renders: renders.length, reads: reads.length, tempCalls });
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, problems, error: String(error) });
}
probe.webkit?.messageHandlers.report.postMessage(result.textContent);
