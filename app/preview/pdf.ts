// A PDF drawn with shem, without the main window's context: what the main window's PDF tab and a sheet window's
// PDF (docs/adr/0196) both draw from the file, the folder shem runs in and the dpi setting.
import { getCurrentWindow } from "@tauri-apps/api/window";
import { withLock } from "../buildlock.ts";
import { api } from "../api.ts";
import { bookChange, bookClick, bookControls, bookView, newBookSettings } from "./book.ts";
import { autoDpi, renderArgs } from "./pages.ts";
import { layoutBookPages, renderHint, renderPageImages, type PageImage } from "./render.ts";

/** The pages of a PDF as PNG files drawn by shem. */
export type Rasterized = { pdf: string; pngs: string[]; dpi: number; ok: boolean; log: string };

const hash = (value: string) => Math.abs([...value].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7));
const out = (o: { stdout: string; stderr: string }) => (o.stderr || o.stdout).trim();

/** shem draws a PDF at `dpi` into a temporary folder: one for the PDF and dpi, or the project's slot for the pages. */
export const rasterizePdf = async (cwd: string, pdf: string, dpi: number, slot?: number, box: "media" | "trim" = "media", windowLabel = ""): Promise<Rasterized> => {
  const name = slot === undefined ? `pdf-${hash(pdf)}-${dpi}` : `pages-${hash(cwd)}-${slot}`;
  const dir = await api.tempDir(name
    + (windowLabel ? "-" + hash(windowLabel) : "")
    + (box === "trim" ? "-trim" : ""));
  const o = await api.tool("shem", cwd, renderArgs(pdf, dir, dpi, box));
  const pngs = o.code === 0 ? (await api.listDir(dir)).filter((p) => p.endsWith(".png")).sort() : [];
  return { pdf, pngs, dpi, ok: o.code === 0 && pngs.length > 0, log: o.code === 0 ? "" : out(o) || "shem render に失敗しました" };
};

const viewers = new WeakMap<HTMLElement, { settings: ReturnType<typeof newBookSettings>; dispose: () => void }>();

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
  viewers.get(pane)?.dispose();
  viewers.delete(pane);
};

/** Draw a PDF file and keep its view options independent of the project page preview. */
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
  type Box = "media" | "trim";
  let painted: Box | undefined;
  let requested: Box | undefined;
  let issue = "";
  let revision = 0;
  let shown: PageImage[] = [];
  let closed = false;
  const revoke = (images: PageImage[]) => images.forEach((image) => URL.revokeObjectURL(image.url));
  const heading = () => { head.innerHTML = bookControls(settings, null, issue); };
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
  // Resolves false when the pages could not be drawn; the view then shows the fallback or the issue in its own words
  // (docs/adr/0189), so a failure here carries no text.
  const paint = (box: Box, valid: () => boolean) => withLock("pdf\n" + path, async () => {
    if (!valid()) return true;
    const result = await rasterizePdf(cwd, path, dpi, undefined, box, windowLabel);
    if (!valid()) return true;
    if (!result.ok) return false;
    const fetched = await Promise.allSettled(result.pngs.map(pngPage));
    const images = fetched.flatMap((entry) => entry.status === "fulfilled" && entry.value ? [entry.value] : []);
    if (!valid() || images.length !== result.pngs.length) {
      revoke(images);
      return !valid();
    }
    renderPageImages(pane, images, { settings, binding: null, trimmed: box === "trim" }, dpi);
    revoke(shown);
    shown = images;
    painted = box;
    return true;
  }).catch(() => false);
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
      if (await paint(box, valid) || !valid()) return;
      if (box === "media") fallback();
      else {
        const status = bookView(settings, null).status;
        issue = "仕上がり表示を取得できませんでした" + (status ? "。 " + status : "");
        heading();
        if (!painted && !(await paint("media", valid)) && valid()) fallback();
      }
    } finally {
      if (valid()) requested = undefined;
    }
  };
  viewers.set(pane, { settings, dispose: () => { closed = true; revoke(shown); } });
  head.onclick = (e) => { if (bookClick(e.target as HTMLElement, settings)) void show(); };
  head.onchange = (e) => { if (bookChange(e.target as HTMLElement, settings)) void show(); };
  void show();
};
