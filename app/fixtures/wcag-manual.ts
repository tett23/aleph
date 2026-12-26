// Observations for criteria that still need human interpretation.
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
let resume!: () => void;
Object.assign(window, { resumeProbe: () => resume() });
const key = async (name: string) => {
  const done = new Promise<void>((resolve) => { resume = resolve; });
  const handler = probe.webkit?.messageHandlers as { wcagKey: { postMessage(name: string): void } } | undefined;
  if (!handler) throw Error("WKWebView keyboard bridge is unavailable");
  handler.wcagKey.postMessage(name);
  await done;
  await settle();
};
const focus = () => {
  const active = document.activeElement as HTMLElement | null;
  return active?.dataset.bookMode ?? active?.dataset.pdfAction ?? active?.tagName ?? "none";
};
const content = () => ({
  images: [...pane.querySelectorAll<HTMLImageElement>("figure.page img")].map((image) => ({ alt: image.getAttribute("alt"), page: image.closest("figure")?.getAttribute("data-page") })),
  visibleText: pane.querySelector(".pdf-text-content")?.textContent ?? "",
  textRegionCount: pane.querySelectorAll(".pdf-text-view").length,
  unreadable: pane.querySelector(".pdf-text-body > p")?.textContent ?? "",
});
const selection = () => [...pane.querySelectorAll<HTMLButtonElement>(".book-controls button")].map((button) => ({
  label: button.textContent?.trim(), ariaPressed: button.getAttribute("aria-pressed"),
  color: getComputedStyle(button).color, background: getComputedStyle(button).backgroundColor,
  border: getComputedStyle(button).border, outline: getComputedStyle(button).outline,
  before: getComputedStyle(button, "::before").content, after: getComputedStyle(button, "::after").content,
}));

try {
  const dragRegistrations: { event: string; target: string }[] = [];
  const addListener = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, listener, options) {
    if (/^(drag|drop|pointer|mouse|touch)/.test(type)) {
      const target = this instanceof Element ? this.tagName + (this.id ? `#${this.id}` : "") : this === document ? "DOCUMENT" : "WINDOW";
      dragRegistrations.push({ event: type, target });
    }
    return addListener.call(this, type, listener, options);
  };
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
  api.pdfText = async (_path, page) => page === 1 ? { text: "本文の観測用テキスト" } : { reason: "empty" };
  api.tool = async (_name, _cwd, args) => {
    const first = args.includes("--pages");
    if (!first) await fullHeld;
    count = first ? 4 : 300;
    return { code: 0, stdout: "", stderr: "" };
  };
  drawPdf(pane, "/book/long.pdf", "/book", 72, () => {});
  await settle();
  const stages: { stage: string; content: ReturnType<typeof content>; selection: ReturnType<typeof selection> }[] = [];
  const record = (stage: string) => stages.push({ stage, content: content(), selection: selection() });
  record("first four pages");
  const controls = () => [...pane.querySelectorAll<HTMLButtonElement>(".book-controls button")];
  const button = pane.querySelector<HTMLButtonElement>('[data-book-mode="single"]')!;
  const focusSteps: { operation: string; before: string; after: string; lost: boolean }[] = [];
  const press = async (operation: string) => {
    const before = focus();
    await key(operation);
    const after = focus();
    focusSteps.push({ operation, before, after, lost: after === "BODY" });
  };
  button.focus();
  await press("Tab");
  await press("Shift+Tab");
  await press("Enter");
  await press("Space");
  button.click();
  await settle();
  const firstFocus = focus();
  record("single page");
  pane.querySelector<HTMLButtonElement>('[data-book-mode="facing"]')?.click();
  await settle();
  record("facing pages");
  const beforeFull = focus();
  releaseFull();
  await settle();
  const fullFocus = focus();
  focusSteps.push({ operation: "full page replacement", before: beforeFull, after: fullFocus, lost: fullFocus === "BODY" });
  record("full replacement");
  const images = [...pane.querySelectorAll<HTMLImageElement>("figure.page img")];
  const imagePane = pane.querySelector<HTMLElement>(":scope > .pview");
  const textButton = pane.querySelector<HTMLButtonElement>('[data-pdf-action="text"]');
  textButton?.focus();
  textButton?.click();
  await settle();
  record("text view");
  const text = pane.querySelectorAll(".pdf-text-view");
  const visibleText = pane.querySelector(".pdf-text-content")?.textContent ?? "";
  const textFocus = document.activeElement?.getAttribute("data-pdf-action") ?? document.activeElement?.tagName ?? "none";
  const buttons = controls();
  const selected = buttons.filter((item) => item.getAttribute("aria-pressed") === "true");
  const selectedText = selected.map((item) => item.textContent?.trim());
  const otherText = buttons.filter((item) => item.getAttribute("aria-pressed") === "false").map((item) => item.textContent?.trim());
  pane.querySelector<HTMLButtonElement>('[data-pdf-action="next"]')?.click();
  await settle();
  const unreadable = content().unreadable;
  if (!unreadable) throw Error("Missing unreadable-page message");
  record("unreadable text");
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
    screen: "direct PDF tab",
    scenario: "single/facing/text modes; first four pages to full replacement; keyboard navigation",
    userAgent: navigator.userAgent,
    exercised: ["pdf-content", "selection", "keyboard-focus", "author-drag"],
    observations: {
      content: { stages, images: content().images, visibleText, textRegionCount: text.length, unreadable },
      selection: stages.map(({ stage, selection: state }) => ({ stage, controls: state })),
      focus: focusSteps,
      drag: [],
      dragRegistrations,
      counts: { draggable: pane.querySelectorAll('[draggable="true"]').length, helpLinks: pane.querySelectorAll('a[href*="help"], a[href*="support"]').length, formFields: pane.querySelectorAll("input, textarea, select").length, passwordFields: pane.querySelectorAll('input[type="password"]').length },
    },
  };
  closePdf(pane);
  probe.webkit?.messageHandlers.report.postMessage(JSON.stringify(payload));
} catch (error) {
  probe.webkit?.messageHandlers.report.postMessage(JSON.stringify({ ok: false, error: String(error) }));
}
