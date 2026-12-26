import { api } from "../api.ts";
import { closePdf, drawPdf } from "../preview/pdf.ts";

const pane = document.querySelector<HTMLElement>("main")!;
const result = document.querySelector<HTMLElement>("#result")!;
const probe = window as Window & { webkit?: { messageHandlers: { report: { postMessage(text: string): void } } } };
const tauri = { transformCallback: () => 1, invoke: async () => 1, metadata: { currentWindow: { label: "fixture" } } };
if (!("__TAURI_INTERNALS__" in window)) Object.defineProperty(window, "__TAURI_INTERNALS__", { value: tauri });

const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
const until = async (ready: () => boolean, condition: string) => {
  for (let step = 0; step < 120; step++) {
    if (ready()) return;
    await frame();
  }
  throw Error(condition);
};

const rgb = (css: string) => {
  const match = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(css);
  if (!match) throw Error("Expected an opaque RGB color, got " + css);
  return match.slice(1).map(Number);
};

const luminance = (css: string) => {
  const [red, green, blue] = rgb(css).map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

const background = (element: HTMLElement): string => {
  const color = getComputedStyle(element).backgroundColor;
  if (color !== "rgba(0, 0, 0, 0)" && color !== "transparent") return color;
  if (!element.parentElement) throw Error("No preview background");
  return background(element.parentElement);
};

const captionRatios = (selector: string) => {
  const caption = pane.querySelector<HTMLElement>(selector);
  if (!caption) throw Error("No PDF page caption");
  return [false, true].map((dark) => {
    document.body.classList.toggle("theme-dark", dark);
    const foreground = luminance(getComputedStyle(caption).color);
    const backdrop = luminance(background(caption.closest<HTMLElement>(".book-file-head") ?? pane));
    return (Math.max(foreground, backdrop) + 0.05) / (Math.min(foreground, backdrop) + 0.05);
  });
};

const selector = (mode: "single" | "facing") => `button[data-book-mode="${mode}"]`;
const button = (mode: "single" | "facing") => {
  const element = pane.querySelector<HTMLButtonElement>(selector(mode));
  if (!element) throw Error("Missing display control " + mode);
  return element;
};

try {
  const canvas = document.createElement("canvas");
  canvas.width = 100;
  canvas.height = 140;
  const image = await new Promise<Blob>((done) => canvas.toBlob((blob) => done(blob!))).then((blob) => blob.arrayBuffer());
  let count = 0;
  let releaseFull!: () => void;
  const full = new Promise<void>((done) => { releaseFull = done; });
  const errors: string[] = [];
  api.readText = async () => { throw Error("not found"); };
  api.tempDir = async (name) => `/rendered/${name}`;
  api.listDir = async (dir) => Array.from({ length: count }, (_, page) => `${dir}/page-${String(page + 1).padStart(4, "0")}.png`);
  api.pngSizes = async (paths) => paths.map(() => [100, 140]);
  api.readBytes = async () => image;
  api.newPdfTextStop = async () => 1;
  api.stopPdfText = async () => {};
  api.pdfText = async () => ({ text: "A page of text." });
  api.tool = async (_name, _cwd, args) => {
    const first = args.includes("--pages");
    if (!first) await full;
    count = first ? 4 : 12;
    return { code: 0, stdout: "", stderr: "" };
  };
  drawPdf(pane, "/book/test.pdf", "/book", 72, (error) => errors.push(String(error)));
  await until(() => !!pane.querySelector(".book-progress"), "Provisional PDF was not shown");

  const focusLosses: string[] = [];
  const checkFocus = (name: string, expected: HTMLElement) => {
    if (document.activeElement !== expected) focusLosses.push(name);
  };
  const facing = button("facing");
  facing.focus();
  facing.click();
  checkFocus("facing", button("facing"));
  button("single").focus();
  button("single").click();
  checkFocus("single", button("single"));
  button("facing").focus();
  releaseFull();
  await until(() => !pane.querySelector(".book-progress"), "Full PDF did not replace the provisional pages");
  checkFocus("full render", button("facing"));
  const ratios = captionRatios(".page figcaption");
  document.body.classList.remove("theme-dark");
  const textButton = () => pane.querySelector<HTMLButtonElement>('[data-pdf-action="text"]')!;
  const nextButton = () => pane.querySelector<HTMLButtonElement>('[data-pdf-action="next"]')!;
  textButton().focus();
  textButton().click();
  await until(() => !!pane.querySelector(".pdf-text-view"), "The PDF text view was not shown");
  checkFocus("open text", textButton());
  ratios.push(...captionRatios(".pdf-text-page-number"));
  document.body.classList.remove("theme-dark");
  nextButton().focus();
  nextButton().click();
  await frame();
  checkFocus("next text page", nextButton());
  textButton().focus();
  textButton().click();
  checkFocus("return to image", textButton());
  closePdf(pane);
  result.textContent = JSON.stringify({
    ok: errors.length === 0,
    errors,
    "caption-contrast-failures": ratios.filter((ratio) => ratio < 4.5).length,
    "focus-losses": focusLosses.length,
    focusLossDetails: focusLosses,
    ratios,
  });
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, error: String(error) });
}
probe.webkit?.messageHandlers.report.postMessage(result.textContent);
