// Check the editor tab's PDF and image scrolling in WebKit (ADR 0010).
import { api } from "../api.ts";
import type { Ctx } from "../ctx.ts";
import { mountPanes } from "../editor/panes.ts";
import { mountPreview } from "../preview/mount.ts";
import { createStore, type Doc } from "../store.ts";

const root = document.querySelector<HTMLElement>("main")!;
const result = document.querySelector<HTMLElement>("#result")!;

const png = async (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const paint = canvas.getContext("2d")!;
  paint.fillRect(0, 0, width, height);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(value => value ? resolve(value) : reject(Error("Could not encode PNG")));
  });
  return blob.arrayBuffer();
};

const open = (kind: string, name: string): Doc => ({
  kind, path: "/w/" + name, workspace: "/w", project: null, text: "", saved: "",
  grid: { chars: 40, lines: 16, vertical: false },
});

type Channel = { postMessage(data: string): void };
const probe = window as Window & {
  webkit?: { messageHandlers: { report: Channel; wheel?: Channel } };
  resumeProbe?: () => void;
};
const bridge = probe.webkit?.messageHandlers;
const scroll = async (pane: HTMLElement) => {
  const wheel = bridge?.wheel;
  if (!wheel) { pane.scrollTop = 160; return; }
  const rect = pane.getBoundingClientRect();
  // Wait for WebKit to publish the new tab's scrollable bounds to its scrolling thread.
  await new Promise(resolve => setTimeout(resolve, 100));
  await new Promise<void>(resolve => {
    probe.resumeProbe = resolve;
    wheel.postMessage(JSON.stringify({ x: rect.left + 40, y: rect.top + 80, delta: -160 }));
  });
};
const tauri = { transformCallback: () => 1, invoke: async () => 1, metadata: { currentWindow: { label: "main" } } };
if (!("__TAURI_INTERNALS__" in window)) Object.defineProperty(window, "__TAURI_INTERNALS__", { value: tauri });
const store = createStore();
const ctx = {
  store, view: {}, config: { dpi: 72 }, kindViews: {}, settings: [], commands: [], editorPlugins: [],
  editors: new Map(), titles: new Map(), refresh: () => {},
} as unknown as Ctx;
const checks: { file: string; top: number; client: number; content: number; overflow: string }[] = [];

try {
  const samples = { page: await png(240, 330), tall: await png(240, 1300), small: await png(90, 90) };
  api.tempDir = async () => "/rendered";
  api.tool = async () => ({ code: 0, stdout: "", stderr: "" });
  api.listDir = async () => ["/rendered/1.png", "/rendered/2.png", "/rendered/3.png"];
  api.readText = async () => { throw new Error("no finishing.json"); };
  api.pngSizes = async (paths) => paths.map(() => [240, 330]);
  api.readBytes = async path => path.endsWith("/tall.png") ? samples.tall : path.endsWith("/small.png") ? samples.small : samples.page;
  mountPreview(ctx);
  mountPanes(ctx, (element, doc) => ctx.kindViews[doc.kind](element, doc, ctx));
  ctx.view.editorArea?.(root, ctx);
  for (const entry of [open("pdf", "pages.pdf"), open("png", "tall.png"), open("png", "small.png")]) {
    store.dispatch({ type: "open", docs: [entry], newTab: true });
    const pane = root.querySelector<HTMLElement>(".tabview:not([hidden]) .pbody")!;
    const count = entry.kind === "pdf" ? 3 : 1;
    for (let tries = 0; pane.querySelectorAll("img").length !== count && tries < 40; tries++)
      await new Promise(resolve => setTimeout(resolve, 20));
    const images = [...pane.querySelectorAll("img")];
    if (images.length !== count) throw Error(`No image for ${entry.path}`);
    await Promise.all(images.map(image => image.decode()));
    await scroll(pane);
    checks.push({ file: entry.path, top: pane.scrollTop, client: pane.clientHeight,
      content: pane.scrollHeight, overflow: getComputedStyle(pane).overflowY });
  }
  const ok = checks.every(({ top, client, content, overflow }, i) =>
    // a PDF always has room for the scroll bar (docs/adr/0349)
    overflow === (i === 0 ? "scroll" : "auto") && client > 0 && client <= 320 && (i < 2 ? top > 0 && content > client : top === 0 && content === client));
  result.textContent = JSON.stringify({ ok, checks });
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, error: String(error), checks });
}
bridge?.report.postMessage(result.textContent);
