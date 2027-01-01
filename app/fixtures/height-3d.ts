// The relief of a height plate in 3D (docs/adr/0259), in a WKWebView: the viewer stands where the
// page was, at a size that shows it without scrolling, and gives the place back when it closes.
import { mountHeight3dViewer } from "../preview/proof/height3d.ts";

const output = document.querySelector<HTMLOutputElement>("output")!;
const native = window as typeof window & {webkit?: {messageHandlers: Record<string, {postMessage: (value: string) => void}>}};
const checks: string[] = [];
const check = (name: string, pass: boolean, detail?: unknown) => {
  if (!pass) throw new Error(`${name} ${JSON.stringify(detail) ?? ""}`);
  checks.push(name);
};

// the stage of the separations: a page taller than the pane, in a box that scrolls
const stage = document.querySelector<HTMLElement>("#stage")!;
const stack = stage.querySelector<HTMLElement>("#stack")!;
const width = 520, height = 740;
const page = document.createElement("canvas");
page.width = width;
page.height = height;
const ink = page.getContext("2d")!;
ink.fillStyle = "#08f";
ink.fillRect(0, 0, width, height);
stack.append(page);
const samples = new Uint16Array(width * height);
for (let y = 200; y < 500; y++) samples.fill(65535, y * width + 100, y * width + 400);

const viewer = mountHeight3dViewer(stage, 176, 250)!;
check("the page has WebGL2", viewer !== null);
viewer.update(samples, width, height, 400, page);

const canvas = stage.querySelector<HTMLCanvasElement>(".height3d-canvas")!;
const box = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; };
check("ADR 0259 I1: the 3D viewer takes the whole stage, not a place below the page",
  box(canvas).every((v, i) => Math.abs(v - box(stage)[i]) < 1), [box(canvas), box(stage)]);

/** The share of the viewer that has the color of the page. */
const shown = () => {
  const gl = canvas.getContext("webgl2")!;
  viewer.setExaggeration(18); // draws in this task, so the pixels are still there to read
  const px = new Uint8Array(canvas.width * canvas.height * 4);
  gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
  let n = 0;
  for (let i = 0; i < px.length; i += 4) if (px[i] < 50 && px[i + 2] > 200) n++;
  return n / (canvas.width * canvas.height);
};
check("ADR 0259 I1: the relief with the page on it is drawn", shown() > 0.1, shown());

viewer.close();
check("ADR 0259 I1: closing the 3D viewer gives the page its place back",
  !stage.contains(canvas) && getComputedStyle(stack).display === "inline-block" && box(page)[3] === height,
  [getComputedStyle(stack).display, box(page)]);

const json = JSON.stringify({ok: true, checks});
output.textContent = json;
native.webkit?.messageHandlers.report.postMessage(json);
