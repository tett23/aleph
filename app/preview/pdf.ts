// A PDF drawn with shem, without the main window's context: what the main window's PDF tab and a sheet window's
// PDF (docs/adr/0196) both draw from the file, the folder shem runs in and the dpi setting.
import { getCurrentWindow } from "@tauri-apps/api/window";
import { withLock } from "../buildlock.ts";
import { api } from "../api.ts";
import { bookChange, bookClick, bookControls, bookView, newBookSettings } from "./book.ts";
import { autoDpi, renderArgs } from "./pages.ts";
import { layoutBookPages, preparePages, renderHint } from "./render.ts";

/** The pages of a PDF as PNG files drawn by shem, and the folder they are in. */
export type Rasterized = { pdf: string; pngs: string[]; dpi: number; ok: boolean; log: string; dir?: string };

/** How many pages the first stage of a direct PDF draws (docs/adr/0274). */
export const FIRST_PAGES = 4;

const hash = (value: string) => Math.abs([...value].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7));
const out = (o: { stdout: string; stderr: string }) => (o.stderr || o.stdout).trim();

/** Which pages are drawn, and where: the first `firstPages` only, and into `dir` as it is instead of a new folder. */
export type Stage = { firstPages?: number; dir?: string };

/**
 * shem draws a PDF at `dpi` into a temporary folder: one for the PDF and dpi, or the project's slot for the pages.
 * The folder is made anew unless `stage.dir` names one already made (docs/adr/0274).
 */
export const rasterizePdf = async (cwd: string, pdf: string, dpi: number, slot?: number, box: "media" | "trim" = "media", windowLabel = "", stage: Stage = {}): Promise<Rasterized> => {
  const name = slot === undefined ? `pdf-${hash(pdf)}-${dpi}` : `pages-${hash(cwd)}-${slot}`;
  const dir = stage.dir ?? await api.tempDir(name
    + (windowLabel ? "-" + hash(windowLabel) : "")
    + (box === "trim" ? "-trim" : ""));
  const o = await api.tool("shem", cwd, renderArgs(pdf, dir, dpi, box, stage.firstPages));
  const pngs = o.code === 0 ? (await api.listDir(dir)).filter((p) => p.endsWith(".png")).sort() : [];
  return { pdf, pngs, dpi, ok: o.code === 0 && pngs.length > 0, log: o.code === 0 ? "" : out(o) || "shem render に失敗しました", dir };
};

type Box = "media" | "trim";
type Content = { dispose: () => void; mount: () => Promise<unknown> };
/** Pages shown in a direct PDF: what is mounted, and what it was made from to make it again. */
type Shown = { box: Box; pngs: string[]; sizes: [number, number][]; content: Content };

const viewers = new WeakMap<HTMLElement, { settings: ReturnType<typeof newBookSettings>; dispose: () => void }>();

export const closePdf = (pane: HTMLElement) => {
  viewers.get(pane)?.dispose();
  viewers.delete(pane);
};

const PROGRESS = '<small class="book-progress" role="status">残りのページを描いています…</small>';

/**
 * Draw a PDF file and keep its view options independent of the project page preview. The first pages are drawn
 * and shown first, then the whole PDF, and the pages are read as they come into view (docs/adr/0274).
 */
export const drawPdf = (pane: HTMLElement, path: string, cwd: string, fixedDpi: number, failed: (error: unknown) => void) => {
  const previous = viewers.get(pane);
  previous?.dispose();
  const settings = previous?.settings ?? newBookSettings();
  const existing = pane.querySelector<HTMLElement>(":scope > .book-file-head");
  const head = existing ?? document.createElement("div");
  head.className = "book-file-head";
  renderHint(pane, "描いています…");
  if (!existing) pane.prepend(head);
  const dpi = autoDpi({ width: pane.clientWidth, ratio: devicePixelRatio, zoom: 1, inches: 8.27, fixed: fixedDpi });
  let painted: Box | undefined;
  let requested: Box | undefined;
  let issue = "";
  let drawing = false;
  let revision = 0;
  // the whole PDF last shown, and what is mounted now: the first pages while the rest are drawn
  let full: Shown | null = null;
  let mounted: Content | null = null;
  let closed = false;
  const heading = () => { head.innerHTML = bookControls(settings, null, issue) + (drawing ? PROGRESS : ""); };
  const fallback = () => {
    if (painted) return;
    renderHint(pane, "shem で描けない PDF です。");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn";
    button.textContent = "既定の PDF アプリで開く";
    button.onclick = () => void api.openPdf(path).catch(failed);
    pane.querySelector(".hint")?.append(button);
  };
  const windowLabel = getCurrentWindow().label;
  // the pages of `pngs` read as they come into view; rejects when those in view cannot be read
  const prepare = (box: Box, pngs: string[], sizes: [number, number][]) => {
    const inches = sizes.map(([width, height]) => ({ inches: width / dpi, height: height / dpi }));
    return preparePages(pane, pngs, () => 1, inches[0], { settings, binding: null, trimmed: box === "trim" }, { sizes: inches, dpi, inPlace: true });
  };
  const swap = async (content: Content) => {
    await content.mount();
    mounted?.dispose();
    mounted = content;
  };
  // a stage's pages, prepared; null when shem could not draw them or those in view could not be read
  const stage = async (box: Box, valid: () => boolean, which: Stage) => {
    const result = await rasterizePdf(cwd, path, dpi, undefined, box, windowLabel, which);
    if (!valid() || !result.ok) return { result, prepared: null };
    const sizes = await api.pngSizes(result.pngs);
    if (!valid()) return { result, prepared: null };
    return { result, prepared: { box, pngs: result.pngs, sizes, content: await prepare(box, result.pngs, sizes) } };
  };
  // as if the first stage had not run: the whole PDF last shown, or nothing
  const restore = async () => {
    if (full) {
      const again = await prepare(full.box, full.pngs, full.sizes).catch(() => null);
      if (again) {
        await swap(again);
        full.content = again;
        return;
      }
    }
    mounted?.dispose();
    mounted = null;
    renderHint(pane, "描いています…");
  };
  const paint = (box: Box, valid: () => boolean) => withLock("pdf\n" + path, async () => {
    if (!valid()) return;
    let firstShown = false;
    let dir: string | undefined;
    try {
      const first = await stage(box, valid, { firstPages: FIRST_PAGES });
      dir = first.result.dir;
      if (first.prepared && valid()) {
        await swap(first.prepared.content);
        firstShown = true;
        drawing = true;
        heading();
      } else first.prepared?.content.dispose();
    } catch {
      // the first stage only hurries the first pages; the whole PDF decides (docs/adr/0274)
    }
    if (!valid()) return;
    try {
      const whole = await stage(box, valid, { dir });
      if (!valid()) {
        whole.prepared?.content.dispose();
        return;
      }
      if (!whole.prepared) throw new Error(whole.result.log || "ページ画像を読み込めませんでした");
      await swap(whole.prepared.content);
      full = whole.prepared;
      painted = box;
    } catch (error) {
      if (valid() && firstShown) await restore();
      throw error;
    } finally {
      if (drawing) {
        drawing = false;
        if (!closed) heading();
      }
    }
  });
  const show = async () => {
    const box: Box = bookView(settings, null).trim ? "trim" : "media";
    if (box === painted) {
      if (requested !== undefined && requested !== box) ++revision;
      requested = undefined;
      issue = "";
      heading();
      layoutBookPages(pane, { settings, binding: null }, 0, dpi);
      return;
    }
    if (box === requested) { heading(); return; }
    requested = box;
    issue = "";
    heading();
    const current = ++revision;
    const valid = () => !closed && current === revision;
    try {
      await paint(box, valid);
    } catch {
      if (!valid()) return;
      if (box === "media") fallback();
      else {
        const status = bookView(settings, null).status;
        issue = "仕上がり表示を取得できませんでした" + (status ? "。 " + status : "");
        heading();
        if (!painted) await paint("media", valid).catch(() => { if (valid()) fallback(); });
      }
    } finally {
      if (valid()) requested = undefined;
    }
  };
  viewers.set(pane, { settings, dispose: () => { closed = true; mounted?.dispose(); mounted = null; } });
  head.onclick = (e) => { if (bookClick(e.target as HTMLElement, settings)) void show(); };
  head.onchange = (e) => { if (bookChange(e.target as HTMLElement, settings)) void show(); };
  void show();
};
