// A PDF drawn with shem, without the main window's context: what the main window's PDF tab and a sheet window's
// PDF (docs/adr/0196) both draw from the file, the folder shem runs in and the dpi setting.
import { getCurrentWindow } from "@tauri-apps/api/window";
import { withLock } from "../buildlock.ts";
import { api } from "../api.ts";
import { mountSelectMenus } from "../ui/select-menu.ts";
import { bookChange, bookClick, bookControls, bookView, newBookSettings, TRIM_FAILED } from "./book.ts";
import {
  coverClick,
  coverControls,
  finishingFailed,
  finishingJsonPath,
  isDiePdf,
  newCoverPreviewSettings,
  parseFinishing,
  renderCoverPreview,
  type CoverPreviewSettings,
} from "./finishing.ts";
import { pageFit, watchFit } from "./page-fit.ts";
import { autoDpi, drawnInches, pagesFolder, renderArgs, type DpiInput, type PagesPlace, type PixelSize } from "./pages.ts";
import type { PageRun } from "./page-runs.ts";
import { previewWait, subject } from "./preview-wait.ts";
import { waitClock, type WaitStage } from "../waiting.ts";
import { withCause } from "../messages.ts";
import { emptyPane, fitPages, layoutBookPages, pageAnchor, preparePages, renderHint, renderPageImages, scrollToPage, shownRange, type PageImage } from "./render.ts";

/** The pages of a PDF as PNG files drawn by shem. */
export type Rasterized = {
  pdf: string; pngs: string[]; dpi: number; ok: boolean; log: string; dir?: string;
  /** Every page's size in pixels; null when one of them could not be read. */
  sizes: PixelSize[] | null;
};

export type PdfStage = { firstPages?: number; dir?: string; slot?: number };

const hash = (value: string) => Math.abs([...value].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7));
const out = (o: { stdout: string; stderr: string }) => (o.stderr || o.stdout).trim();

const readSizes = async (pngs: string[]): Promise<PixelSize[] | null> => {
  const sizes = await api.pngSizes(pngs).catch(() => []);
  const known = sizes.flatMap((size) => (size ? [{ width: size[0], height: size[1] }] : []));
  return known.length === pngs.length ? known : null;
};

/** What the pane says for a PDF that shem cannot draw. */
const NOT_DRAWABLE = "error[A11029]: shem で描けない PDF です。「既定の PDF アプリで開く」を押してください";

/**
 * shem draws a PDF at `dpi` into a temporary folder: one for the PDF and dpi, the project's place for the pages, or
 * the PDF's own ("tab"), which a drawing at another dpi replaces. `run` runs shem: the pages' can be stopped (docs/adr/0353).
 */
export const rasterizePdf = async (cwd: string, pdf: string, dpi: number, place?: PagesPlace | "tab", box: "media" | "trim" = "media", windowLabel = "", run: PageRun["tool"] = api.tool, stage: PdfStage = {}): Promise<Rasterized> => {
  const name = place === undefined ? `pdf-${hash(pdf)}-${dpi}` : place === "tab" ? `pdf-${hash(pdf)}` : pagesFolder(cwd, place);
  const dir = stage.dir ?? await api.tempDir(name
    + (windowLabel ? "-" + hash(windowLabel) : "")
    + (box === "trim" ? "-trim" : "")
    + (stage.slot === undefined ? "" : `-stage-${stage.slot}`));
  const o = await run("shem", cwd, renderArgs(pdf, dir, dpi, box, stage.firstPages));
  const pngs = o.code === 0 ? (await api.listDir(dir)).filter((p) => p.endsWith(".png")).sort() : [];
  const sizes = pngs.length ? await readSizes(pngs) : null;
  return { pdf, pngs, dpi, sizes, dir, ok: o.code === 0 && pngs.length > 0, log: o.code === 0 ? "" : out(o) || "error[A11025]: shem が理由を出さずに終わったため、PDF を描けませんでした。設定の「Golem・shem・ktav・Sofel」で、shem の行の「再読み込み」を押してください" };
};

const viewers = new WeakMap<
  HTMLElement,
  { settings: ReturnType<typeof newBookSettings>; coverSettings: CoverPreviewSettings; dispose: () => void }
>();

/** A page drawn by shem, or nothing when its PNG header has no size. */
const pngPage = async (path: string): Promise<PageImage | undefined> => {
  const bytes = await api.readBytes(path);
  if (bytes.byteLength < 24) return undefined;
  const header = new DataView(bytes);
  const width = header.getUint32(16);
  const height = header.getUint32(20);
  if (!width || !height) return undefined;
  return { width, height, url: URL.createObjectURL(new Blob([bytes], { type: "image/png" })) };
};

export const closePdf = (pane: HTMLElement) => {
  if (!viewers.has(pane)) return;
  viewers.get(pane)?.dispose();
  viewers.delete(pane);
  previewWait(pane).close();
};

/** The width a PDF's page is taken to have until its first images show it: A4's, in inches. */
const ASSUMED_INCHES = 8.27;

/** The page's width in each box drawn, made sure of once from its first images (docs/adr/0349). */
const measuredWidths = <Box extends string>() => {
  const known = new Map<Box, number>();
  return {
    of: (box: Box) => known.get(box) ?? [...known.values()][0] ?? ASSUMED_INCHES,
    learn: (box: Box, images: PixelSize[], dpi: number) => {
      if (!known.has(box)) known.set(box, drawnInches(ASSUMED_INCHES, images, dpi));
    },
  };
};

/** Draw a PDF file and keep its view options independent of the project page preview. */
export const drawPdf = (pane: HTMLElement, path: string, cwd: string, fixedDpi: number, failed: (error: unknown) => void) => {
  const previous = viewers.get(pane);
  previous?.dispose();
  const settings = previous?.settings ?? newBookSettings();
  const coverSettings = previous?.coverSettings ?? newCoverPreviewSettings();
  const existing = pane.querySelector<HTMLElement>(":scope > .book-file-head");
  const head = existing ?? document.createElement("div");
  head.className = "book-file-head";
  pane.classList.add("pages-pane");
  emptyPane(pane);
  if (!existing) pane.prepend(head);
  // The mark of the wait (docs/adr/0354). The file is one typesetting until it changes, which empties the pane.
  const wait = previewWait(pane);
  const content = { of: subject(["file", path]), typeset: "" };
  let asked: number | null = null;
  const opened = waitClock.now();
  const waitStage = (stage: WaitStage) => wait.show({ of: content.of, brings: content.typeset, since: asked ?? opened, stage });
  /** The first drawing is waited for since the file was opened; a later one since it is asked for. */
  const askDrawing = () => {
    asked = asked === null ? opened : waitClock.now();
    waitStage("draw");
  };
  const hint = (text: string, error = false) => {
    renderHint(pane, text, error);
    wait.has(null);
    wait.show(null);
  };
  const painting = () => wait.has(content);
  wait.has(null);
  waitStage("draw");
  const input = (inches: number, facing = false): DpiInput =>
    ({ width: pane.clientWidth, ratio: devicePixelRatio, zoom: 1, inches, facing, fixed: fixedDpi });
  let shown: PageImage[] = [];
  let directPages: { dispose: () => void } | null = null;
  let closed = false;
  /** Sizes the pages shown, and draws them again when their dpi is not the one wanted. */
  let fit = () => {};
  let compare = () => {};
  const watch = watchFit(pane, () => "", () => fit(), () => { if (!closed && pane.isConnected && pane.clientWidth > 0) compare(); });
  const revoke = (images: PageImage[]) => images.forEach((image) => URL.revokeObjectURL(image.url));
  let closeText = () => {};
  viewers.set(pane, { settings, coverSettings, dispose: () => { closed = true; closeText(); watch.close(); directPages?.dispose(); revoke(shown); } });

  const windowLabel = getCurrentWindow().label;

  const startStandardPdf = () => {
    type Box = "media" | "trim";
    const widths = measuredWidths<Box>();
    let painted: { box: Box; dpi: number; sizes: PixelSize[]; pngs: string[]; dir: string; slot: number } | undefined;
    let requested: string | undefined;
    let issue = "";
    let progress = false;
    let revision = 0;
    let textMode = false;
    let textPage = 1;
    let textMax = 0;
    let textFinal = false;
    let textNeedsRead = false;
    let textRevision = 0;
    let textStop: number | null = null;
    let textQueue = Promise.resolve();
    const liveStatus = document.createElement("div");
    liveStatus.className = "sr-only";
    liveStatus.setAttribute("role", "status");
    liveStatus.setAttribute("aria-live", "polite");
    pane.append(liveStatus);
    const textView = document.createElement("section");
    textView.className = "pdf-text-view";
    const textNote = document.createElement("p");
    textNote.className = "pdf-text-note";
    textNote.textContent = "PDF から抽出したテキストです。読み順と図の説明は保証されません"; // ADR 0189: not an error text
    const textBody = document.createElement("div");
    textBody.className = "pdf-text-body";
    textView.append(textNote, textBody);
    const operation = (element: Element) => {
      for (const key of ["pdf-action", "book-mode", "book-gutter", "book-binding", "book-width"]) {
        const value = element.getAttribute(`data-${key}`);
        if (value !== null) return `[data-${key}${value ? `="${value}"` : ""}]`;
      }
      return null;
    };
    const focusedOperation = () => {
      const active = document.activeElement;
      return active && head.contains(active) ? operation(active) : null;
    };
    const restoreOperation = (selector: string | null) => {
      if (!selector) return;
      const same = head.querySelector<HTMLElement>(selector);
      const fallback = head.querySelector<HTMLElement>(selector.includes("book-") ? '[data-book-mode="single"]' : '[data-pdf-action="text"]');
      const next = same && !same.matches(":disabled") ? same : fallback;
      if (next && !next.matches(":disabled")) next.focus({ preventScroll: true });
    };
    const textMessage = (result: { text?: string; reason?: "empty" | "failed" | "limit" } | null) => {
      textBody.replaceChildren();
      if (result?.text) {
        const pre = document.createElement("pre");
        pre.className = "pdf-text-content";
        pre.textContent = result.text;
        textBody.append(pre);
        liveStatus.textContent = `ページ ${textPage} の本文を表示しました`;
      } else {
        const message = document.createElement("p");
        const detail = result?.reason === "empty" ? "error[A11031]: テキストがありません" : result?.reason === "limit" ? "error[A11032]: 出力の上限を超えました" : "error[A11030]: 抽出に失敗しました";
        message.textContent = withCause("error[A11028]: このページの本文を読み取れません。ほかのページを選ぶか、「既定の PDF アプリで開く」を押してください", detail);
        liveStatus.textContent = message.textContent;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn";
        button.textContent = "既定の PDF アプリで開く";
        button.onclick = () => void api.openPdf(path).catch(failed);
        textBody.append(message, button);
      }
    };
    const displayText = () => {
      const image = pane.querySelector<HTMLElement>(":scope > .pview");
      if (image) image.hidden = textMode;
      if (textMode) {
        pane.append(textView);
        pane.scrollTop = 0;
      } else textView.remove();
    };
    const invalidateText = () => {
      ++textRevision;
      if (textStop !== null) void api.stopPdfText(textStop).catch(failed);
    };
    const readText = () => {
      invalidateText();
      if (!textMode || !textMax) return;
      textBody.textContent = "本文を読み込んでいます…";
      liveStatus.textContent = `ページ ${textPage} の本文を読み込んでいます…`;
      const current = textRevision;
      const page = textPage;
      const max = textMax;
      textQueue = textQueue.catch(() => {}).then(async () => {
        if (closed || !textMode || current !== textRevision) return;
        let stop: number;
        try { stop = await api.newPdfTextStop(); }
        catch { if (!closed && current === textRevision) textMessage({ reason: "failed" }); return; }
        if (closed || !textMode || current !== textRevision) { await api.stopPdfText(stop).catch(failed); return; }
        textStop = stop;
        let result: { text?: string; reason?: "empty" | "failed" | "limit" } | null;
        try { result = await api.pdfText(path, page, max, stop); }
        catch { result = { reason: "failed" }; }
        finally { if (textStop === stop) textStop = null; }
        if (!closed && textMode && current === textRevision && page === textPage && max <= textMax) textMessage(result);
      });
    };
    closeText = () => { invalidateText(); textView.remove(); liveStatus.remove(); };
    const heading = () => {
      const focus = focusedOperation();
      const pageStatus = textMax ? textFinal ? `${textPage} / ${textMax}` : `${textPage} / 4　4 ページまで準備済み。総ページ数を確認中` : "ページを準備しています";
      head.innerHTML = bookControls(settings, null, issue)
        + `<span class="pdf-text-controls" aria-label="PDF の本文"><button type="button" data-pdf-action="text" aria-pressed="${textMode}" ${textMax || textMode ? "" : "disabled"}>${textMode ? "画像に戻る" : "本文を読む"}</button>`
        + (textMode ? `<button type="button" data-pdf-action="prev" ${textPage <= 1 ? "disabled" : ""}>前のページ</button><span class="pdf-text-page-number">${pageStatus}</span><button type="button" data-pdf-action="next" ${textPage >= textMax ? "disabled" : ""}>次のページ</button>` : "")
        + '<button type="button" data-pdf-action="open">既定の PDF アプリで開く</button></span>'
        + (progress ? '<small class="book-progress" role="status">残りのページを描いています…</small>' : "");
      mountSelectMenus(head);
      liveStatus.textContent = textMode ? pageStatus : progress ? "残りのページを描いています…" : issue;
      restoreOperation(focus);
    };
    const inputFor = (box: Box) => input(widths.of(box), box === "trim" && bookView(settings, null).facing);
    const wantedBox = (): Box => (bookView(settings, null).trim ? "trim" : "media");
    const fallback = () => {
      if (painted) return;
      hint(NOT_DRAWABLE);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn";
      button.textContent = "既定の PDF アプリで開く";
      button.onclick = () => void api.openPdf(path).catch(failed);
      pane.querySelector(".hint")?.append(button);
    };
    // Resolves false when the pages could not be drawn; the view then shows the fallback or the issue in its own words
    // (docs/adr/0189), so a failure here carries no text.
    const paint = (box: Box, dpi: number, valid: () => boolean) => withLock("pdf\n" + path, async () => {
      if (!valid()) return true;
      const prior = painted;
      const originalAnchor = pageAnchor(pane);
      const originalRange = shownRange(pane);
      const slot = prior?.slot === 0 ? 1 : 0;
      let firstShown = false;
      let replaced = false;
      let firstPosition: { x: number; y: number } | null = null;
      const prepare = async (result: Rasterized, displayBox: Box, anchor: ReturnType<typeof pageAnchor>, initialRange?: ReturnType<typeof shownRange>) => {
        if (!result.ok || !result.sizes || result.sizes.length !== result.pngs.length) return null;
        waitStage("load");
        const page = await preparePages(pane, { paths: result.pngs, sizes: result.sizes, dpi: result.dpi },
          () => pageFit(inputFor(displayBox), result.dpi, result.sizes),
          { inches: result.sizes[0].width / result.dpi, height: result.sizes[0].height / result.dpi },
          { settings, binding: null, trimmed: displayBox === "trim" },
          { keep: [head, liveStatus], anchor, initialRange, deferNear: true });
        return { page, sizes: result.sizes };
      };
      const swap = async (next: Awaited<ReturnType<typeof prepare>>, restoring = false, provisional = false) => {
        if (!next) return false;
        if ((!valid() && !restoring) || closed) { next.page.dispose(); return false; }
        const before = directPages;
        const focus = focusedOperation();
        const mounted = next.page.mount();
        restoreOperation(focus);
        before?.dispose();
        directPages = next.page;
        textMax = next.sizes.length;
        textFinal = !provisional;
        pane.dataset.pdfStage = provisional ? "first" : "full";
        if (textPage > textMax) { textPage = textMax; textNeedsRead = true; }
        if (textMode && textNeedsRead) { textNeedsRead = false; readText(); }
        displayText();
        heading();
        if (!restoring) replaced = true;
        if (provisional) firstShown = true;
        await mounted;
        if ((!valid() && !restoring) || closed) { next.page.dispose(); if (directPages === next.page) directPages = null; return false; }
        painting();
        next.page.loadNear();
        return true;
      };
      let dir: string | undefined;
      try {
        const first = await rasterizePdf(cwd, path, dpi, "tab", box, windowLabel, api.tool, { firstPages: 4, slot });
        dir = first.dir;
        if (valid()) {
          const ready = await prepare(first, box, originalRange && originalRange.first >= 4 ? null : originalAnchor,
            originalRange && originalRange.first >= 4 ? { first: 0, last: 0 } : undefined);
          if (ready && await swap(ready, false, true)) {
            firstPosition = { x: pane.scrollLeft, y: pane.scrollTop };
            progress = true;
            heading();
          }
        }
      } catch { /* The full render decides whether this PDF can be displayed. */ }
      let complete = false;
      try {
        if (!valid()) return true;
        const result = await rasterizePdf(cwd, path, dpi, "tab", box, windowLabel, api.tool, { dir, slot });
        if (!valid()) return true;
        const movedInFirst = firstPosition && (Math.abs(pane.scrollLeft - firstPosition.x) > 0.5 || Math.abs(pane.scrollTop - firstPosition.y) > 0.5);
        const ready = await prepare(result, box, movedInFirst ? pageAnchor(pane) : firstShown ? originalAnchor : pageAnchor(pane),
          firstShown && !movedInFirst && originalRange && originalRange.first >= 4 ? originalRange : undefined);
        if (!ready || !(await swap(ready))) return !valid();
        widths.learn(box, ready.sizes, dpi);
        painted = { box, dpi, sizes: ready.sizes, pngs: result.pngs, dir: result.dir!, slot };
        complete = true;
        return true;
      } catch { return false; }
      finally {
        if (!complete && replaced && !closed) {
          directPages?.dispose();
          directPages = null;
          if (prior) {
            try {
              const old = await prepare({ pdf: path, pngs: prior.pngs, dpi: prior.dpi, sizes: prior.sizes, dir: prior.dir, ok: true, log: "" }, prior.box, originalAnchor, originalRange);
              if (old) await swap(old, true);
            } catch { painted = undefined; emptyPane(pane); }
          } else emptyPane(pane);
        }
        progress = false;
        if (!closed) heading();
      }
    }).catch(() => false);
    const show = async (box = wantedBox()) => {
      const dpi = autoDpi(inputFor(box));
      const key = `${box}/${dpi}`;
      if (painted) layoutBookPages(pane, { settings, binding: null }, 0, painted.dpi);
      fit();
      if (painted?.box === box && painted.dpi === dpi) {
        if (requested !== undefined && requested !== key) ++revision;
        requested = undefined;
        wait.show(null);
        issue = "";
        heading();
        return;
      }
      if (key === requested) { heading(); return; }
      requested = key;
      invalidateText();
      if (textMode) { textNeedsRead = true; textBody.textContent = "ページを準備しています…"; }
      textMax = 0;
      textFinal = false;
      delete pane.dataset.pdfStage;
      askDrawing();
      if (box === wantedBox()) issue = "";
      heading();
      const current = ++revision;
      const valid = () => !closed && current === revision;
      let drawn = false;
      try {
        drawn = await paint(box, dpi, valid);
        if (drawn || !valid()) return;
        if (painted) {
          textMax = painted.sizes.length;
          textFinal = true;
          if (textMode) { textNeedsRead = false; readText(); }
        }
        if (box === "media") {
          if (painted) { issue = "error[A11026]: PDF を描きなおせなかったため、前に描いたページを出しています。ファイルツリーでもう一度開くか、「既定の PDF アプリで開く」を押してください"; heading(); }
          else fallback();
        }
        else {
          const status = bookView(settings, null).status;
          issue = TRIM_FAILED + (status ? "。 " + status : "");
          heading();
          if (!painted) waitStage("draw");
          if (!painted && !(await paint("media", autoDpi(inputFor("media")), valid)) && valid()) fallback();
        }
      } finally {
        if (valid()) {
          requested = undefined;
          wait.show(null);
          // the width may have changed meanwhile, or the images may have shown another page width
          if (drawn) compare();
        }
      }
    };
    fit = () => { if (painted) fitPages(pane, pageFit(inputFor(painted.box), painted.dpi, painted.sizes)); };
    // the pages shown, at their new dpi; a trim that could not be drawn is asked for again only by the controls
    compare = () => { if (painted && requested === undefined && painted.dpi !== autoDpi(inputFor(painted.box))) void show(painted.box); };
    head.onclick = (e) => {
      const action = (e.target as HTMLElement).closest<HTMLElement>("[data-pdf-action]")?.dataset.pdfAction;
      if (action === "open") { void api.openPdf(path).catch(failed); return; }
      if (action === "text") {
        if (!textMax && !textMode) return;
        if (!textMode) textPage = Math.min(textMax, (shownRange(pane)?.first ?? 0) + 1);
        textMode = !textMode;
        if (textMode) readText();
        else { invalidateText(); displayText(); scrollToPage(pane, textPage - 1); }
        displayText();
        heading();
        return;
      }
      if (textMode && (action === "prev" || action === "next")) {
        const next = textPage + (action === "next" ? 1 : -1);
        if (next < 1 || next > textMax) return;
        textPage = next;
        readText();
        heading();
        return;
      }
      if (bookClick(e.target as HTMLElement, settings)) void show();
    };
    head.onchange = (e) => { if (bookChange(e.target as HTMLElement, settings)) void show(); };
    void show();
  };

  const finPath = finishingJsonPath(path);
  void api.readText(finPath).catch(() => null).then((rawFin) => {
    if (closed) return;
    if (rawFin === null) {
      startStandardPdf();
      return;
    }
    const parsed = parseFinishing(rawFin);
    if (!parsed.ok) {
      head.innerHTML = "";
      hint(finishingFailed(parsed.error), true);
      return;
    }
    const finishing = parsed.value;
    if (isDiePdf(path, finishing)) {
      startStandardPdf();
      return;
    }
    let fallbackToStandard = false;
    let unsupported = false;
    let coverIssue = "";
    const widths = measuredWidths<CoverPreviewSettings["box"]>();
    let painted: { box: CoverPreviewSettings["box"]; dpi: number } | undefined;
    let paintedKey: string | undefined;
    let requestedKey: string | undefined;
    let coverRevision = 0;

    const showCover = async () => {
      if (fallbackToStandard) return;
      const { box } = coverSettings;
      const dpi = autoDpi(input(widths.of(box)));
      const key = JSON.stringify([box, coverSettings.guides, coverSettings.pp, dpi]);
      if (key === paintedKey) {
        if (requestedKey !== undefined && requestedKey !== key) ++coverRevision;
        requestedKey = undefined;
        wait.show(null);
        head.innerHTML = coverControls(coverSettings, finishing, coverIssue, unsupported);
        return;
      }
      if (key === requestedKey) {
        head.innerHTML = coverControls(coverSettings, finishing, coverIssue, unsupported);
        return;
      }
      requestedKey = key;
      askDrawing();
      coverIssue = "";
      unsupported = false;
      head.innerHTML = coverControls(coverSettings, finishing, coverIssue, unsupported);
      const current = ++coverRevision;
      const valid = () => !closed && !fallbackToStandard && current === coverRevision;
      try {
        await withLock("pdf\n" + path, async () => {
          if (!valid()) return;
          const dir = await api.tempDir(`cover-${hash(path)}` + (windowLabel ? "-" + hash(windowLabel) : ""));
          const outPng = `${dir}/cover-${coverSettings.box}-${coverSettings.guides ? 1 : 0}-${coverSettings.pp ? 1 : 0}.png`;
          const res = await renderCoverPreview(
            { cwd, pdf: path, finishingPath: finPath, outputPng: outPng, dpi, settings: coverSettings, version: finishing.version },
            api.tool,
          );
          if (!valid()) return;
          if (res.kind === "unsupported") {
            unsupported = true;
            coverIssue = res.message;
            paintedKey = undefined;
            head.innerHTML = coverControls(coverSettings, finishing, coverIssue, true);
            hint(res.message, true);
            return;
          }
          if (res.kind === "error") {
            coverIssue = res.message;
            paintedKey = undefined;
            head.innerHTML = coverControls(coverSettings, finishing, coverIssue, false);
            hint(res.message, true);
            return;
          }
          waitStage("load");
          const img = await pngPage(res.png);
          if (!valid()) {
            if (img) revoke([img]);
            return;
          }
          if (!img) {
            coverIssue = "error[A11027]: 表紙とカバーの仕上がりの画像を読めませんでした。PDF を開きなおしてください";
            paintedKey = undefined;
            head.innerHTML = coverControls(coverSettings, finishing, coverIssue, false);
            hint(coverIssue, true);
            return;
          }
          widths.learn(box, [img], dpi);
          painted = { box, dpi };
          renderPageImages(pane, [img], { settings: newBookSettings(), binding: null, trimmed: box === "trim" }, dpi, pageFit(input(widths.of(box)), dpi, [img]));
          painting();
          revoke(shown);
          shown = [img];
          paintedKey = key;
          head.innerHTML = coverControls(coverSettings, finishing, "", false);
        });
      } finally {
        if (valid()) {
          requestedKey = undefined;
          wait.show(null);
          if (paintedKey === key) compare();
        }
      }
    };

    fit = () => { if (painted) fitPages(pane, pageFit(input(widths.of(painted.box)), painted.dpi, shown)); };
    compare = () => { if (paintedKey !== undefined && painted && painted.dpi !== autoDpi(input(widths.of(painted.box)))) void showCover(); };

    head.onchange = null;
    head.onclick = (e) => {
      const action = coverClick(e.target as HTMLElement, coverSettings);
      if (action === "fallback") {
        fallbackToStandard = true;
        revoke(shown);
        shown = [];
        startStandardPdf();
      } else if (action === "render") {
        void showCover();
      }
    };
    void showCover();
  });
};
