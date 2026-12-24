// A PDF drawn with shem, without the main window's context: what the main window's PDF tab and a sheet window's
// PDF (docs/adr/0196) both draw from the file, the folder shem runs in and the dpi setting.
import { getCurrentWindow } from "@tauri-apps/api/window";
import { withLock } from "../buildlock.ts";
import { api } from "../api.ts";
import { mountSelectMenus } from "../ui/select-menu.ts";
import { bookChange, bookClick, bookControls, bookView, newBookSettings } from "./book.ts";
import {
  coverClick,
  coverControls,
  finishingJsonPath,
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
import { emptyPane, fitPages, layoutBookPages, renderHint, renderPageImages, type PageImage } from "./render.ts";

/** The pages of a PDF as PNG files drawn by shem. */
export type Rasterized = {
  pdf: string; pngs: string[]; dpi: number; ok: boolean; log: string;
  /** Every page's size in pixels; null when one of them could not be read. */
  sizes: PixelSize[] | null;
};

const hash = (value: string) => Math.abs([...value].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7));
const out = (o: { stdout: string; stderr: string }) => (o.stderr || o.stdout).trim();

const readSizes = async (pngs: string[]): Promise<PixelSize[] | null> => {
  const sizes = await api.pngSizes(pngs).catch(() => []);
  const known = sizes.flatMap((size) => (size ? [{ width: size[0], height: size[1] }] : []));
  return known.length === pngs.length ? known : null;
};

/**
 * shem draws a PDF at `dpi` into a temporary folder: one for the PDF and dpi, the project's place for the pages, or
 * the PDF's own ("tab"), which a drawing at another dpi replaces. `run` runs shem: the pages' can be stopped (docs/adr/0353).
 */
export const rasterizePdf = async (cwd: string, pdf: string, dpi: number, place?: PagesPlace | "tab", box: "media" | "trim" = "media", windowLabel = "", run: PageRun["tool"] = api.tool): Promise<Rasterized> => {
  const name = place === undefined ? `pdf-${hash(pdf)}-${dpi}` : place === "tab" ? `pdf-${hash(pdf)}` : pagesFolder(cwd, place);
  const dir = await api.tempDir(name
    + (windowLabel ? "-" + hash(windowLabel) : "")
    + (box === "trim" ? "-trim" : ""));
  const o = await run("shem", cwd, renderArgs(pdf, dir, dpi, box));
  const pngs = o.code === 0 ? (await api.listDir(dir)).filter((p) => p.endsWith(".png")).sort() : [];
  const sizes = pngs.length ? await readSizes(pngs) : null;
  return { pdf, pngs, dpi, sizes, ok: o.code === 0 && pngs.length > 0, log: o.code === 0 ? "" : out(o) || "shem render に失敗しました" };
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
  let closed = false;
  /** Sizes the pages shown, and draws them again when their dpi is not the one wanted. */
  let fit = () => {};
  let compare = () => {};
  const watch = watchFit(pane, () => "", () => fit(), () => { if (!closed && pane.isConnected && pane.clientWidth > 0) compare(); });
  const revoke = (images: PageImage[]) => images.forEach((image) => URL.revokeObjectURL(image.url));
  viewers.set(pane, { settings, coverSettings, dispose: () => { closed = true; watch.close(); revoke(shown); } });

  const windowLabel = getCurrentWindow().label;

  const startStandardPdf = () => {
    type Box = "media" | "trim";
    const widths = measuredWidths<Box>();
    let painted: { box: Box; dpi: number } | undefined;
    let requested: string | undefined;
    let issue = "";
    let revision = 0;
    const heading = () => { head.innerHTML = bookControls(settings, null, issue); mountSelectMenus(head); };
    const inputFor = (box: Box) => input(widths.of(box), box === "trim" && bookView(settings, null).facing);
    const wantedBox = (): Box => (bookView(settings, null).trim ? "trim" : "media");
    const fallback = () => {
      if (painted) return;
      hint("shem で描けない PDF です。");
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
      const result = await rasterizePdf(cwd, path, dpi, "tab", box, windowLabel);
      if (!valid()) return true;
      if (!result.ok) return false;
      waitStage("load");
      const fetched = await Promise.allSettled(result.pngs.map(pngPage));
      const images = fetched.flatMap((entry) => entry.status === "fulfilled" && entry.value ? [entry.value] : []);
      if (!valid() || images.length !== result.pngs.length) {
        revoke(images);
        return !valid();
      }
      widths.learn(box, images, dpi);
      renderPageImages(pane, images, { settings, binding: null, trimmed: box === "trim" }, dpi, pageFit(inputFor(box), dpi, images));
      painting();
      revoke(shown);
      shown = images;
      painted = { box, dpi };
      return true;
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
      askDrawing();
      if (box === wantedBox()) issue = "";
      heading();
      const current = ++revision;
      const valid = () => !closed && current === revision;
      let drawn = false;
      try {
        drawn = await paint(box, dpi, valid);
        if (drawn || !valid()) return;
        if (box === "media") fallback();
        else {
          const status = bookView(settings, null).status;
          issue = "仕上がり表示を取得できませんでした" + (status ? "。 " + status : "");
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
    fit = () => { if (painted) fitPages(pane, pageFit(inputFor(painted.box), painted.dpi, shown)); };
    // the pages shown, at their new dpi; a trim that could not be drawn is asked for again only by the controls
    compare = () => { if (painted && requested === undefined && painted.dpi !== autoDpi(inputFor(painted.box))) void show(painted.box); };
    head.onclick = (e) => { if (bookClick(e.target as HTMLElement, settings)) void show(); };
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
      hint(parsed.error, true);
      return;
    }
    const finishing = parsed.value;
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
            { cwd, pdf: path, finishingPath: finPath, outputPng: outPng, dpi, settings: coverSettings },
            api.tool,
          );
          if (!valid()) return;
          if (res.kind === "unsupported") {
            unsupported = true;
            paintedKey = undefined;
            head.innerHTML = coverControls(coverSettings, finishing, "", true);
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
            coverIssue = "shem cover-preview の出力画像を読み取れませんでした";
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
