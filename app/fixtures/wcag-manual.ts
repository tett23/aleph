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
  if (active?.dataset.bookMode) return `book-mode:${active.dataset.bookMode}`;
  if (active?.dataset.pdfAction) return `pdf-action:${active.dataset.pdfAction}`;
  return active?.tagName ?? "未確認";
};
const display = () => {
  const single = pane.querySelector<HTMLButtonElement>('[data-book-mode="single"]');
  return single ? single.getAttribute("aria-pressed") === "true" ? "single" : "facing" : "未確認";
};
const accessibilityFocus = () => "未確認"; // DOM focus is not the native accessibility focus.
const focusState = () => ({ dom: focus(), accessibility: accessibilityFocus(), visibleRing: "未確認" });
const focusableOrder = () => [...pane.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")]
  .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top || a.getBoundingClientRect().left - b.getBoundingClientRect().left)
  .map((button) => {
  if (button.dataset.bookMode) return `book-mode:${button.dataset.bookMode}`;
  if (button.dataset.pdfAction) return `pdf-action:${button.dataset.pdfAction}`;
  return "未確認";
});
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
  let fullHeld = new Promise<void>((done) => { releaseFull = done; });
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
  const focusSteps: Record<string, unknown>[] = [];
  const press = async (name: "Tab" | "Shift+Tab" | "Enter" | "Space", expectedOperationId: string, expectedDisplay: string | null = null) => {
    const before = focusState();
    const beforeDisplay = display();
    const order = focusableOrder();
    const index = order.indexOf(before.dom);
    const predictedDestination = name === "Tab" || name === "Shift+Tab"
      ? order[index + (name === "Tab" ? 1 : -1)] ?? "未確認" : null;
    await key(name);
    focusSteps.push({ kind: "key", key: name, expectedOperationId, actualOperationId: before.dom,
      before, after: focusState(), beforeDisplay, afterDisplay: display(),
      expectedDisplay, predictedDestination, waited: ["native key", "two animation frames", "20 ms timer"] });
  };
  button.focus();
  await press("Tab", "book-mode:single");
  await press("Shift+Tab", "book-mode:facing");
  document.body.tabIndex = -1;
  document.body.focus();
  await press("Enter", "book-mode:single", "single");
  pane.querySelector<HTMLButtonElement>('[data-book-mode="facing"]')?.focus();
  await press("Space", "book-mode:single", "single");
  pane.querySelector<HTMLButtonElement>('[data-book-mode="single"]')?.focus();
  await press("Space", "book-mode:single", "single");
  pane.querySelector<HTMLButtonElement>('[data-book-mode="single"]')?.focus();
  await press("Space", "book-mode:single", "single"); // unchanged state: operation not established
  await settle();
  const firstFocus = focus();
  record("single page");
  pane.querySelector<HTMLButtonElement>('[data-book-mode="facing"]')?.click();
  await settle();
  record("facing pages");
  pane.querySelector<HTMLButtonElement>('[data-book-mode="facing"]')?.focus();
  const beforeFull = focusState();
  const beforeFullDisplay = display();
  releaseFull();
  for (let i = 0; i < 100 && pane.dataset.pdfStage !== "full"; i++) await new Promise((done) => setTimeout(done, 20));
  await settle();
  const fullFocus = focus();
  focusSteps.push({ kind: "replacement", key: null, expectedOperationId: "book-mode:facing", actualOperationId: beforeFull.dom,
    before: beforeFull, after: focusState(), beforeDisplay: beforeFullDisplay,
    afterDisplay: display(), expectedDisplay: null, replacementCompleted: pane.dataset.pdfStage === "full",
    waited: [pane.dataset.pdfStage === "full" ? "full replacement complete" : "full replacement timed out", "two animation frames", "20 ms timer"] });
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
    appKind: "fixture", appVersion: "未確認", executableSha256: "未確認", packageSourceConfirmed: false,
    pdfId: "/book/long.pdf (synthetic fixture)", pdfPages: 300,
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
  count = 0;
  fullHeld = new Promise<void>((done) => { releaseFull = done; });
  drawPdf(pane, "/book/moved-focus.pdf", "/book", 72, () => {});
  for (let i = 0; i < 100 && pane.dataset.pdfStage !== "first"; i++) await new Promise((done) => setTimeout(done, 20));
  pane.querySelector<HTMLButtonElement>('[data-book-mode="facing"]')?.focus();
  pane.querySelector<HTMLButtonElement>('[data-pdf-action="text"]')?.focus();
  const movedBefore = focusState();
  const movedDisplay = display();
  releaseFull();
  for (let i = 0; i < 100 && pane.dataset.pdfStage !== "full"; i++) await new Promise((done) => setTimeout(done, 20));
  await settle();
  focusSteps.push({ kind: "replacement", key: null, expectedOperationId: "book-mode:facing", actualOperationId: movedBefore.dom,
    before: movedBefore, after: focusState(), beforeDisplay: movedDisplay,
    afterDisplay: display(), expectedDisplay: null, replacementCompleted: pane.dataset.pdfStage === "full",
    waited: [pane.dataset.pdfStage === "full" ? "full replacement complete" : "full replacement timed out", "two animation frames", "20 ms timer"] });
  closePdf(pane);
  probe.webkit?.messageHandlers.report.postMessage(JSON.stringify(payload));
} catch (error) {
  probe.webkit?.messageHandlers.report.postMessage(JSON.stringify({ ok: false, error: String(error) }));
}
