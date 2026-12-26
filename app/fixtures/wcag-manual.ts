// Observations for criteria that still need human interpretation (root ADR 0359 proposal).
import { api } from "../api.ts";
import { closePdf, drawPdf } from "../preview/pdf.ts";

const pane = document.querySelector<HTMLElement>("main")!;
const probe = window as Window & { webkit?: { messageHandlers: { report: { postMessage(text: string): void } } } };
const tauri = { transformCallback: () => 1, invoke: async () => 1, metadata: { currentWindow: { label: "fixture" } } };
if (!("__TAURI_INTERNALS__" in window)) Object.defineProperty(window, "__TAURI_INTERNALS__", { value: tauri });
const settle = async () => {
  await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  await new Promise((done) => setTimeout(done, 20));
};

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
  let releaseFull!: () => void;
  const fullHeld = new Promise<void>((done) => { releaseFull = done; });
  api.readText = async () => { throw Error("not found"); };
  api.tempDir = async (name) => `/rendered/${name}`;
  api.listDir = async (dir) => Array.from({ length: count }, (_, i) => `${dir}/page-${String(i + 1).padStart(4, "0")}.png`);
  api.pngSizes = async (paths) => paths.map(() => [100, 140]);
  api.readBytes = async () => image;
  api.newPdfTextStop = async () => 1;
  api.stopPdfText = async () => {};
  api.pdfText = async () => ({ text: "本文の観測用テキスト" });
  api.tool = async (_name, _cwd, args) => {
    const first = args.includes("--pages");
    if (!first) await fullHeld;
    count = first ? 4 : 300;
    return { code: 0, stdout: "", stderr: "" };
  };
  drawPdf(pane, "/book/long.pdf", "/book", 72, () => {});
  await settle();
  const controls = () => [...pane.querySelectorAll<HTMLButtonElement>(".book-controls button")];
  const button = pane.querySelector<HTMLButtonElement>('[data-book-mode="single"]')!;
  button.focus();
  button.click();
  await settle();
  const firstFocus = document.activeElement?.getAttribute("data-book-mode") ?? document.activeElement?.tagName ?? "none";
  releaseFull();
  await settle();
  const fullFocus = document.activeElement?.getAttribute("data-book-mode") ?? document.activeElement?.tagName ?? "none";
  const images = [...pane.querySelectorAll<HTMLImageElement>("figure.page img")];
  const imagePane = pane.querySelector<HTMLElement>(":scope > .pages");
  const textButton = pane.querySelector<HTMLButtonElement>('[data-pdf-action="text"]');
  textButton?.focus();
  textButton?.click();
  await settle();
  const text = pane.querySelectorAll(".pdf-text-view");
  const visibleText = pane.querySelector(".pdf-text-content")?.textContent ?? "";
  const textFocus = document.activeElement?.getAttribute("data-pdf-action") ?? document.activeElement?.tagName ?? "none";
  const buttons = controls();
  const selected = buttons.filter((item) => item.getAttribute("aria-pressed") === "true");
  const selectedText = selected.map((item) => item.textContent?.trim());
  const otherText = buttons.filter((item) => item.getAttribute("aria-pressed") === "false").map((item) => item.textContent?.trim());
  const payload = {
    ok: true,
    focusAfterClick: firstFocus,
    focusAfterFullSwap: fullFocus,
    controlNames: buttons.map((item) => item.textContent?.trim()),
    selectedText,
    otherText,
    imageCount: images.length,
    emptyAltCount: images.filter((item) => item.getAttribute("alt") === "").length,
    textRegionCount: text.length,
    visibleText,
    imagePaneHidden: imagePane?.hidden ?? false,
    focusAfterTextSwitch: textFocus,
    nativeScroll: getComputedStyle(pane).overflowY,
    draggableCount: pane.querySelectorAll('[draggable="true"]').length,
    helpLinks: pane.querySelectorAll('a[href*="help"], a[href*="support"]').length,
    formFields: pane.querySelectorAll("input, textarea, select").length,
    passwordFields: pane.querySelectorAll('input[type="password"]').length,
  };
  closePdf(pane);
  probe.webkit?.messageHandlers.report.postMessage(JSON.stringify(payload));
} catch (error) {
  probe.webkit?.messageHandlers.report.postMessage(JSON.stringify({ ok: false, error: String(error) }));
}
