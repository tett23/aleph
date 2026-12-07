// A PDF drawn with shem, without the main window's context: what the main window's PDF tab and a sheet window's
// PDF (docs/adr/0196) both draw from the file, the folder shem runs in and the dpi setting.
import { api } from "../api.ts";
import { argPath } from "../path.ts";
import { autoDpi } from "./pages.ts";
import { fileUrl, renderHint, renderPageImages } from "./render.ts";

/** The pages of a PDF as PNG files drawn by shem. */
export type Rasterized = { pdf: string; pngs: string[]; dpi: number; ok: boolean; log: string };

const hash = (value: string) => Math.abs([...value].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7));
const out = (o: { stdout: string; stderr: string }) => (o.stderr || o.stdout).trim();

/** shem draws a PDF at `dpi` into a temporary folder: one for the PDF and dpi, or the project's slot for the pages. */
export const rasterizePdf = async (cwd: string, pdf: string, dpi: number, slot?: number): Promise<Rasterized> => {
  const name = slot === undefined ? `pdf-${hash(pdf)}-${dpi}` : `pages-${hash(cwd)}-${slot}`;
  const dir = await api.tempDir(name);
  const o = await api.tool("shem", cwd, ["render", "--dpi", String(dpi), argPath(pdf), argPath(dir)]);
  const pngs = o.code === 0 ? (await api.listDir(dir)).filter((p) => p.endsWith(".png")).sort() : [];
  return { pdf, pngs, dpi, ok: o.code === 0 && pngs.length > 0, log: o.code === 0 ? "" : out(o) || "shem render に失敗しました" };
};

/**
 * Draws a PDF in `pane` at the resolution its width needs (or the `dpi` setting when it is not 0). When shem cannot
 * draw it, a button opens it in the default PDF app; `failed` is told why that did not open.
 */
export const drawPdf = (pane: HTMLElement, path: string, cwd: string, fixedDpi: number, failed: (error: unknown) => void) => {
  renderHint(pane, "描いています…");
  void (async () => {
    const r = await rasterizePdf(cwd, path, autoDpi({ width: pane.clientWidth, ratio: devicePixelRatio, zoom: 1, inches: 8.27, fixed: fixedDpi })).catch(() => null);
    if (r?.ok) return renderPageImages(pane, await Promise.all(r.pngs.map(fileUrl)), 1);
    renderHint(pane, "shem で描けない PDF です。");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn";
    button.textContent = "既定の PDF アプリで開く";
    button.onclick = () => void api.openPdf(path).catch(failed);
    pane.querySelector(".hint")?.append(button);
  })();
};
