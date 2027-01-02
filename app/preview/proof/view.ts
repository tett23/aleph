// 「分版」 of the page tab (docs/adr/0243): the pages of the built PDF separated by shem.wasm
// (tett23/shem ADR 0086), with the plates, the print condition, the total-ink warning and
// the finish surface. Without a shem.wasm that has the API, it says so and what to do.
// The pages are in one column that scrolls, and only those in view are separated (docs/adr/0379).
// shem.wasm runs in a Worker (docs/adr/0325), so a separation of minutes does not stop this thread.
import { api } from "../../api.ts";
import { reasonOf } from "../../messages.ts";
import { esc } from "../../esc.ts";
import { mountSelectMenus, selectMenuHtml, type SelectTriggerElement } from "../../ui/select-menu.ts";
import { middlePlace, pagePlaces, pagesAround, pagesAt, scrollTopOf, type PagePlace } from "../page-places.ts";
import { fileUrl, onWheelZoom } from "../render.ts";
import type { PixelSize } from "../pages.ts";
import { createProofController, type ProofController } from "./controller.ts";
import { finishLayer, lightVector } from "./finish.ts";
import { canEnableHeight3d, DEFAULT_EXAGGERATION, HEIGHT_3D_DISCLAIMER, mountHeight3dViewer, type Height3dViewer } from "./height3d.ts";
import { prepareApproximation, linkProgram, setDrawingSpace } from "./gpu.ts";
import { profileName } from "./icc.ts";
import { inkWarnings, parseLimit, warningLayer, type ShownRole } from "./ink.ts";
import {
  APPROXIMATE_SPOT, CONTEXT_LOST, P3_UNAVAILABLE, PAPER_COLOR_UNAVAILABLE, SAVE_UNCONFIRMED, WEBGL_UNAVAILABLE, intentFailed, profileFailed, drawFailed,
} from "./messages.ts";
import {
  PAPER_COLOR_SOURCE_LABEL, formatThickness, initialPaperForm, paperColorStatus, validatePaperForm,
  type PaperFormValues, type PaperStock, type PaperThickness,
} from "./paper.ts";
import { createProofSlot, filesKey, waitText, type ProofFiles } from "./proof-client.ts";
import { transferOf, type FromWorker, type SeparatedPage, type ToWorker } from "./proof-worker.ts";
import { plateRowHtml, platesJson, shownRole, type Manifest, type PlateUse } from "./plates.ts";
import { readoutLines } from "./readout.ts";
import { setBlack, setFinish, setLimit, setPaper, setPaperColor, setSpace, ALL_PLATES, onlyPlate, platesShown, togglePlate, type Proof } from "./state.ts";

export type ProofTarget = {
  pdf: string;
  dpi: number;
  /** The images of the PDF's whole pages, which stand in for those not separated yet, and their sizes. */
  images: string[];
  sizes: PixelSize[] | null;
  /** The proportions of a page without a size. */
  paper: PixelSize;
  /** What the preview has in its middle; the separations start there. */
  place: PagePlace;
  /** The preview's zoom; the pages are never smaller than the width here. */
  zoom: number;
};

/** The pages on each side of those in view that have a frame. */
const FRAMED = 2;
/** How long the pages rest before those in view are separated, so that the pages passed on the way are not. */
const REST = 150;

const STYLE = `
.proof{position:absolute;inset:0;z-index:5;display:flex;background:var(--bg,#fff);color:var(--text,#222);overflow:hidden}
.proof .proof-side{width:300px;flex:none;overflow:auto;padding:10px;border-right:1px solid var(--border,#e3e3e3);background:var(--lib,#f5f5f4);font-size:12px}
.proof .proof-side section{margin-bottom:10px}
.proof .proof-side h4{margin:0 0 4px;font-size:12px}
.proof .plate{display:flex;gap:6px;align-items:center}
.proof .plate details{flex:1;min-width:0}
.proof .plate summary{white-space:pre;overflow:hidden;text-overflow:ellipsis}
.proof .proof-view{flex:1;min-width:0;position:relative}
.proof .proof-stage{position:absolute;inset:0;overflow:auto;overflow-anchor:none}
.proof .proof-pages{position:relative}
.proof .proof-page{position:absolute;background:#fff;box-shadow:0 0 0 1px var(--border,#e3e3e3)}
.proof .proof-page :is(img,canvas){position:absolute;inset:0;width:100%;height:100%}
.proof .proof-page.enlarged canvas{image-rendering:pixelated}
.proof .proof-page img{opacity:.35}
.proof .proof-page img:not([src]),.proof .proof-page:not([data-state=wait]) :is(img,.proof-note),.proof .proof-page:not([data-state=drawn]) canvas{display:none}
.proof .proof-page[data-state=failed] .proof-note{display:block}
.proof .proof-note{position:absolute;top:12px;left:12px;right:12px;margin:0;padding:6px 10px;width:fit-content;background:var(--bg,#fff);border:1px solid var(--border,#e3e3e3);font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere}
.proof .proof-page[data-state=wait] .proof-note{animation:proof-note 0s .5s backwards}
@keyframes proof-note{from{visibility:hidden}}
.proof .msg{white-space:pre-wrap}
.proof .ng{color:var(--ng,#c00)}
.proof .hash{font-family:monospace;word-break:break-all}
`;

const ensureStyle = () => {
  if (document.getElementById("proof-style")) return;
  const s = document.createElement("style");
  s.id = "proof-style";
  s.textContent = STYLE;
  document.head.append(s);
};

const dirname = (p: string) => p.replace(/\/[^/]*$/, "");
const p3Screen = () => typeof matchMedia === "function" && matchMedia("(color-gamut: p3)").matches;

/** The one Worker of 「分版」 in this webview, which may outlive its screen (docs/adr/0325). */
const slot = createProofSlot({
  now: () => performance.now(),
  spawn: (events) => {
    const worker = new Worker(new URL("./proof-worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<FromWorker>) => events.message(e.data);
    worker.onerror = (e) => events.fail(e.message || "error[A03199]: 分版の処理を読み込めませんでした");
    worker.onmessageerror = () => events.fail("error[A03200]: 分版の処理の答えを読み取れませんでした");
    const post = (msg: ToWorker) => worker.postMessage(msg, transferOf(msg));
    const mine = Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(36)).join("-");
    return {
      open: (files) => post({ type: "open", ...files, stop: api.proofStopUrl(`${mine}/`) }),
      post,
      stop: (id) => void api.proofStop(`${mine}/${id}`),
      terminate: () => worker.terminate(),
    };
  },
});

let shown: { host: HTMLElement; close: () => void } | null = null;

/**
 * 「分版」 of the page tab: shows the proof over the tab `host`, closing the one over another host.
 * `left` gets what was in its middle, when that is not where it started.
 */
export const showProof = (host: HTMLElement, target: ProofTarget, left: (place: PagePlace) => void) => {
  if (shown?.host === host) return;
  shown?.close();
  if (getComputedStyle(host).position === "static") host.style.position = "relative";
  shown = { host, close: openProof(host, target, (place) => {
    shown = null;
    if (place !== target.place) left(place);
  }) };
};

/** Shows the proof over `host` until 「通常表示に戻る」; returns the function that closes it. */
const openProof = (host: HTMLElement, target: ProofTarget, onClose: (place: PagePlace) => void): (() => void) => {
  ensureStyle();
  const root = document.createElement("div");
  root.className = "proof";
  host.append(root);
  let closed = false;
  /** The Worker ended without an answer: only its text and the way back stay. */
  let stopped = false;
  let controller: ProofController | null = null;
  let client: ReturnType<typeof slot.open> | null = null;
  /** The page in the middle, or the one before it until that is separated: its plates are in the side pane. */
  let panel: { page: number; separated: SeparatedPage } | null = null;
  let roles = new Map<string, PlateUse>();
  let rolesNote = "";
  let profile: Uint8Array | null = null;
  let profileError = "";
  let place = target.place;
  let zoom = Math.max(1, target.zoom);
  let pointed: { page: number; at: number } | null = null;
  let light = { azimuth: 315, elevation: 45 };
  let limitText = "";
  let limitError = "";
  let paperForm: PaperFormValues = initialPaperForm();
  let paperStock: PaperStock = {};
  let paperThickness: PaperThickness = { micrometers: null, source: "unset" };
  let paperError = "";
  let notice = "";
  let gl: WebGL2RenderingContext | null = null;
  const approximations = new Map<SeparatedPage, ReturnType<typeof prepareApproximation>>();
  let height3d: Height3dViewer | null = null;
  let height3dOpen = false;
  let height3dExaggeration = DEFAULT_EXAGGERATION;
  let height3dReadout = "";

  const glCanvas = document.createElement("canvas");
  const view = document.createElement("div");
  view.className = "proof-view";
  const stage = document.createElement("div");
  stage.className = "proof-stage";
  stage.innerHTML = `<div class="proof-pages"></div>`;
  view.append(stage);
  type Frame = { root: HTMLElement; note: HTMLElement; overlay: HTMLCanvasElement; canvas: HTMLCanvasElement; dispose: () => void };
  const frames = new Map<number, Frame>();

  const close = () => {
    if (closed) return;
    closed = true;
    closeHeight3d();
    clearInterval(clock);
    clearTimeout(resting);
    resized.disconnect();
    approximations.forEach((approx) => approx.close());
    frames.forEach((frame) => frame.dispose());
    controller?.close();
    root.remove();
    onClose(place);
  };

  const waiting = () => (client && waitText(client.status(), performance.now())) || "";
  /** The seconds of the wait, on the page that is separated. */
  const waited = () => {
    for (const [page, { root: el, note }] of frames) {
      if (el.dataset.state === "wait") note.textContent = controller?.separating() === page ? waiting() : "分版を待っています…";
    }
    const out = root.querySelector<HTMLElement>("[data-proof-wait]");
    if (out) out.textContent = waiting() || "分版を準備しています…";
  };
  const clock = window.setInterval(() => { waited(); if (stale) render(); }, 1000);

  const fail = (text: string, pickProfile = false) => {
    if (closed) return;
    root.innerHTML = `<div class="proof-side"><p class="msg ng">${esc(text)}</p>${pickProfile ? `<p><button type="button" class="btn" data-act="pick">印刷条件を選ぶ</button></p>` : ""}<p><button type="button" class="btn" data-act="close">通常表示に戻る</button></p></div>`;
  };

  const useOf = ({ plates }: Manifest, i: number) => (i < 4 ? undefined : roles.get(plates[i].hex));
  const rolesOf = (manifest: Manifest): (ShownRole | null)[] => manifest.plates.map((_, i) => (i < 4 ? null : shownRole(useOf(manifest, i))));
  /** The height plate of a page, with the height that its full density stands for. */
  const reliefOf = ({ manifest, planes }: SeparatedPage) => {
    const at = rolesOf(manifest).indexOf("height");
    const use = at < 0 ? undefined : useOf(manifest, at);
    return { samples: at < 0 ? null : planes[at], maxUm: use?.kind === "known" ? use.maxUm : null };
  };

  const p3 = () => {
    if (!p3Screen()) return false;
    if (gl) return setDrawingSpace(gl, "display-p3");
    return document.createElement("canvas").getContext("2d", { colorSpace: "display-p3" })?.getContextAttributes().colorSpace === "display-p3";
  };

  const drawOverlay = (page: number) => {
    const frame = frames.get(page);
    const separated = controller?.of(page)?.separated;
    if (!frame || !separated) return;
    const { limitPercent, finish } = controller!.settings();
    const { overlay } = frame;
    overlay.hidden = !limitPercent && !finish;
    if (overlay.hidden) return;
    const { manifest, planes } = separated;
    const { width, height } = manifest;
    const out = warningLayer(inkWarnings(planes, width, height, limitPercent), width);
    if (finish) {
      const of = rolesOf(manifest);
      const { samples, maxUm } = reliefOf(separated);
      const varnish = planes.filter((_, i) => of[i] === "varnish" || of[i] === "op-varnish" || of[i] === "high-uv");
      const layer = finishLayer({
        width, height, dpi: manifest.dpi, varnish, light: lightVector(light.azimuth, light.elevation),
        relief: samples && maxUm ? { samples, maxUm } : null,
      });
      // the warning stays on top of the finish
      for (let i = 0; i < out.length; i += 4) if (out[i + 3] === 0) out.set(layer.subarray(i, i + 4), i);
    }
    overlay.width = width;
    overlay.height = height;
    overlay.getContext("2d")?.putImageData(new ImageData(out, width, height), 0, 0);
  };
  const drawOverlays = () => { for (const page of frames.keys()) drawOverlay(page); };

  /** Draws the approximation of a page into `glCanvas`; false without WebGL2, or when it refuses. */
  const approximate = (separated: SeparatedPage, proof: Proof): boolean => {
    if (!gl || !separated.approx || gl.isContextLost()) return false;
    try {
      const { manifest: { width, height }, planes, approx: tables } = separated;
      glCanvas.width = width;
      glCanvas.height = height;
      if (!setDrawingSpace(gl, proof.space)) return false;
      const approx = approximations.get(separated) ?? prepareApproximation(gl, { width, height, planes, tables }, (f) => linkProgram(gl!, f));
      approximations.set(separated, approx);
      approx.preview(proof);
      return true;
    } catch {
      return false;
    }
  };

  /** Draws a page in its frame: shem's pixels when they are confirmed, the approximation until then. */
  const drawPage = (page: number): boolean => {
    const frame = frames.get(page);
    const kept = controller?.of(page);
    if (!frame) return !!gl;
    if (!kept) {
      const failure = controller?.failure(page);
      frame.root.dataset.state = failure ? "failed" : "wait";
      frame.note.textContent = failure ? conditionFailed(failure) : "";
      return false;
    }
    const { separated, session: { proof, pixels }, frame: confirmed } = kept;
    const { width, height } = separated.manifest;
    const exact = pixels.kind === "confirmed" && confirmed;
    if (!exact && !approximate(separated, proof)) {
      if (frame.root.dataset.state !== "drawn") frame.root.dataset.state = "wait";
      return false;
    }
    // a 2d context keeps the color space it was made with
    if (frame.canvas.dataset.space !== proof.space) {
      const canvas = document.createElement("canvas");
      canvas.dataset.space = proof.space;
      frame.canvas.replaceWith(canvas);
      frame.canvas = canvas;
    }
    frame.canvas.width = width;
    frame.canvas.height = height;
    const ctx = frame.canvas.getContext("2d", { colorSpace: proof.space });
    if (exact) ctx?.putImageData(new ImageData(new Uint8ClampedArray(exact.rgba), width, height, { colorSpace: proof.space }), 0, 0);
    else ctx?.drawImage(glCanvas, 0, 0);
    if (frame.root.dataset.state !== "drawn") {
      frame.root.dataset.state = "drawn";
      drawOverlay(page);
    }
    return true;
  };

  const makeFrame = (page: number): Frame => {
    const el = document.createElement("div");
    el.className = "proof-page";
    el.dataset.page = String(page);
    const img = document.createElement("img");
    img.alt = "";
    const canvas = document.createElement("canvas");
    const overlay = document.createElement("canvas");
    overlay.hidden = true;
    const note = document.createElement("p");
    note.className = "proof-note";
    el.append(img, canvas, overlay, note);
    let gone = false;
    let url = "";
    if (target.images[page]) {
      // a page without its image keeps the note alone
      void fileUrl(target.images[page]).then((made) => {
        if (gone) return URL.revokeObjectURL(made);
        url = made;
        img.src = made;
      }, () => {});
    }
    return { root: el, note, canvas, overlay, dispose: () => { gone = true; if (url) URL.revokeObjectURL(url); el.remove(); } };
  };

  const placesNow = () => pagePlaces({
    count: target.images.length, width: stage.clientWidth, fit: { mode: "auto", zoom, ratio: devicePixelRatio },
    paper: target.paper, sizes: target.sizes, facing: null,
  });
  let places = placesNow();
  let laidOut = "";
  /** The scroll position written last: an event that finds it there is not the reader's. */
  let wrote = -1;
  let resting: ReturnType<typeof setTimeout> | undefined;

  /** Tells the controller the pages in view. */
  const rest = () => {
    const inView = pagesAt(places, stage.scrollTop, stage.clientHeight);
    if (inView) controller?.show({ ...inView, middle: place.page });
  };
  const restSoon = () => {
    clearTimeout(resting);
    resting = setTimeout(rest, REST);
  };

  /** Puts the frames of the pages near the view, at their places. */
  const putFrames = () => {
    const inView = pagesAt(places, stage.scrollTop, stage.clientHeight);
    if (!inView) return;
    const { first, last } = pagesAround(inView, FRAMED, places.count);
    for (const [page, frame] of frames) if (page < first || page > last) { frame.dispose(); frames.delete(page); }
    const box = stage.querySelector<HTMLElement>(".proof-pages")!;
    for (let page = first; page <= last; page++) {
      const made = !frames.has(page);
      const frame = frames.get(page) ?? makeFrame(page);
      const { left, width, height } = places.frames[page];
      Object.assign(frame.root.style, { left: `${left}px`, top: `${places.rows[page].top}px`, width: `${width}px`, height: `${height}px` });
      frame.root.classList.toggle("enlarged", width * devicePixelRatio >= (target.sizes?.[page].width ?? Infinity));
      if (!made) continue;
      frames.set(page, frame);
      box.append(frame.root);
      drawPage(page);
    }
    waited();
  };

  /** Lays the pages out for the width and the zoom, with the same part in the middle. */
  const fitStage = () => {
    if (closed || stage.clientWidth <= 0 || stage.clientHeight <= 0) return;
    const now = [stage.clientWidth, stage.clientHeight, zoom, devicePixelRatio].join("/");
    if (now === laidOut) return;
    laidOut = now;
    places = placesNow();
    const box = stage.querySelector<HTMLElement>(".proof-pages")!;
    box.style.height = `${places.total}px`;
    box.style.width = `${Math.max(0, ...places.frames.map(({ left, width }) => left * 2 + width))}px`;
    stage.scrollTop = scrollTopOf(places, place, stage.clientHeight);
    wrote = stage.scrollTop;
    putFrames();
    restSoon();
  };
  // in the observer itself, a scroll bar that comes with the pages would change the size it is told of
  const resized = new ResizeObserver(() => requestAnimationFrame(fitStage));
  resized.observe(stage);

  stage.addEventListener("scroll", () => {
    if (closed || Math.abs(stage.scrollTop - wrote) < 1) return;
    wrote = -1;
    const now = middlePlace(places, stage.scrollTop, stage.clientHeight);
    if (!now) return;
    const turned = now.page !== place.page;
    place = now;
    putFrames();
    if (turned) render();
    restSoon();
  }, { passive: true });
  onWheelZoom(stage, () => zoom, (z) => {
    zoom = Math.max(1, z);
    fitStage();
  });

  const plateRow = (manifest: Manifest, i: number, visible: boolean[]) => plateRowHtml(manifest.plates[i], i, visible[i], useOf(manifest, i));

  const readout = () => {
    const separated = pointed && controller?.of(pointed.page)?.separated;
    if (!separated) return "版の上を指すと、その画素の濃度が出ます";
    const { manifest, planes } = separated;
    return readoutLines(planes, rolesOf(manifest), manifest.plates.map((p) => p.label), pointed!.at).join("\n");
  };

  /** The composite of the plates shown now, on the relief. */
  const updateHeight3d = () => {
    if (!height3d || !panel) return;
    const { samples, maxUm } = reliefOf(panel.separated);
    const canvas = frames.get(panel.page)?.canvas;
    const { width, height } = panel.separated.manifest;
    if (samples && maxUm && canvas) height3d.update(samples, width, height, maxUm, canvas);
  };

  const closeHeight3d = () => {
    height3dOpen = false;
    height3dReadout = "";
    if (!height3d) return;
    height3d.close();
    height3d = null;
    // the pages had no size under the viewer
    stage.scrollTop = scrollTopOf(places, place, stage.clientHeight);
    wrote = stage.scrollTop;
  };

  /** The caller renders after it, which gives the viewer its relief. */
  const openHeight3d = () => {
    if (!panel) return;
    const { manifest } = panel.separated;
    const mm = (px: number) => (px / manifest.dpi) * 25.4;
    height3dOpen = true;
    height3d = mountHeight3dViewer(view, mm(manifest.width), mm(manifest.height), (info) => {
      height3dReadout = info ? `高さ: ${info.heightUm.toFixed(1)} µm（強調 ${info.exaggeration}x）` : "";
      const el = root.querySelector<HTMLElement>("[data-height3d-readout]");
      if (el) el.textContent = height3dReadout;
    });
    height3d?.setExaggeration(height3dExaggeration);
  };

  /** The side pane waits to be drawn again until the field or the menu in use is left. */
  let stale = false;
  const inUse = (side: HTMLElement) => {
    const at = document.activeElement;
    return !!side.querySelector('[aria-expanded="true"]')
      || (at instanceof HTMLInputElement && side.contains(at) && at.type !== "checkbox" && at.value !== at.defaultValue);
  };

  const render = () => {
    // without the panes a text of a failure stands there, and a late confirmation leaves it
    if (closed || stopped || !controller || !view.isConnected) return;
    const side = root.querySelector<HTMLElement>(".proof-side")!;
    stale = inUse(side);
    if (stale) return;
    const middle = controller.of(place.page);
    if (middle && !height3dOpen) panel = { page: place.page, separated: middle.separated };
    const proof = controller.settings();
    const intent = !profile;
    const failure = controller.failure(place.page);
    const problem = profileError || (failure === null ? "" : conditionFailed(failure));
    const pick = `<button type="button" class="btn" data-act="pick">印刷条件を選ぶ</button>${intent ? "" : ` <button type="button" class="btn" data-act="intent">出力インテントに戻す</button>`}
 ${problem ? `<p class="msg ng">${esc(problem)}</p>` : ""}`;
    const back = `<section><button type="button" class="btn" data-act="close">通常表示に戻る</button></section>`;
    if (!panel) {
      side.innerHTML = `${back}<section>${problem ? pick : `<p class="msg" data-proof-wait></p>`}</section>`;
      return waited();
    }
    const { manifest } = panel.separated;
    const visible = platesShown(controller.choice(), manifest.plates);
    const pixels = middle?.session.pixels;
    const status = failure !== null ? "分版できません" : !pixels ? "分版を待っています" // ADR 0189: the reason is with the print condition
      : pixels.kind === "confirmed" ? "確定" : pixels.kind === "failed" ? drawFailed(pixels.message) : "概算";
    const name = intent ? "PDF の出力インテント（名前は shem から受け取りません）" : profileName(profile!) ?? "（名前のないプロファイル）"; // ADR 0189: not an error text
    const supportsPaper = panel.separated.supportsPaperColor;
    const colorState = paperColorStatus(proof.paper, proof.paperColorXyzD50, panel.separated.hasMediaWhite);
    const colorLabel = PAPER_COLOR_SOURCE_LABEL[colorState.source];
    const p3ok = p3();
    side.innerHTML = `
${back}
<section><h4>印刷条件</h4>
 <div>選択元：${intent ? "PDF の出力インテント" : "選んだファイル"}</div><div>名前：${esc(name)}</div>
 <div>SHA-256：<span class="hash">${esc(manifest.profileSha256)}</span></div>
 ${pick}</section>
<section><h4>用紙設定</h4>
 <div><label>用紙名 <input class="field" data-paper="name" value="${esc(paperForm.name)}" placeholder="（未指定）" style="width:12em"></label></div>
 <div>出力 ICC：${esc(intent ? "PDF の出力インテント" : name)}</div>
 <div><label>紙白の指定 ${selectMenuHtml({
   attrs: 'data-paper="colorMode"',
   value: paperForm.colorMode,
   options: [
     { value: "profile", label: "出力 ICC の媒体白点（wtpt）", selected: paperForm.colorMode === "profile" },
     { value: "explicit", label: "明示色 CIE XYZ (D50)", selected: paperForm.colorMode === "explicit", disabled: !supportsPaper },
   ],
 })}</label></div>
 ${supportsPaper ? "" : `<div class="ng">${esc(PAPER_COLOR_UNAVAILABLE)}</div>`}
 ${paperForm.colorMode === "explicit" && supportsPaper ? `<div><label>X <input class="field" data-paper="xyzX" value="${esc(paperForm.xyzX)}" style="width:4.5em"></label> <label>Y <input class="field" data-paper="xyzY" value="${esc(paperForm.xyzY)}" style="width:4.5em"></label> <label>Z <input class="field" data-paper="xyzZ" value="${esc(paperForm.xyzZ)}" style="width:4.5em"></label></div>` : ""}
 <div><label>紙厚 <input class="field" data-paper="thicknessUm" value="${esc(paperForm.thicknessUm)}" placeholder="未設定" style="width:5em"> µm</label>
  ${selectMenuHtml({
    attrs: 'data-paper="thicknessSource"',
    value: paperForm.thicknessSource,
    options: [
      { value: "manufacturer", label: "製品仕様", selected: paperForm.thicknessSource === "manufacturer" },
      { value: "measured", label: "実測", selected: paperForm.thicknessSource === "measured" },
    ],
  })}</div>
 <div><label>坪量 <input class="field" data-paper="grammageGsm" value="${esc(paperForm.grammageGsm)}" placeholder="未設定" style="width:4.5em"> g/m²</label>
  <label>かさ <input class="field" data-paper="bulkCm3PerG" value="${esc(paperForm.bulkCm3PerG)}" placeholder="1.0" style="width:4em"> cm³/g</label></div>
 <div><label>連量 <input class="field" data-paper="reamKg" value="${esc(paperForm.reamKg)}" placeholder="未設定" style="width:4.5em"> kg</label>
  <label>原紙 <input class="field" data-paper="reamWidthMm" value="${esc(paperForm.reamWidthMm)}" placeholder="幅" style="width:4em"> × <input class="field" data-paper="reamHeightMm" value="${esc(paperForm.reamHeightMm)}" placeholder="高さ" style="width:4em"> mm</label></div>
 <div>解決した紙厚：${esc(formatThickness(paperThickness))}</div>
 ${paperError ? `<div class="ng">${esc(paperError)}</div>` : ""}</section>
<section><h4>版（${panel.page + 1} ページ）</h4><button type="button" class="btn" data-act="all">全版を表示</button>
 ${manifest.plates.map((_, i) => plateRow(manifest, i, visible)).join("")}
 ${manifest.plates.length > 4 ? `<div>${esc(APPROXIMATE_SPOT)}</div>` : ""}${rolesNote ? `<div class="msg ng">${esc(rolesNote)}</div>` : ""}</section>
<section><h4>表示</h4>
 <label><input type="checkbox" data-act="paper" ${proof.paper ? "checked" : ""}> 紙白</label>
 <label><input type="checkbox" data-act="black" ${proof.black ? "checked" : ""} ${proof.paper ? "disabled title=\"紙白の間は黒インキをオンに固定します\"" : ""}> 黒インキ</label>
 <div>紙白の状態：${esc(colorLabel)}</div>
 <div><label>表示色空間 ${selectMenuHtml({
   attrs: 'data-act="space"',
   value: proof.space,
   options: [
     { value: "srgb", label: "sRGB", selected: proof.space === "srgb" },
     { value: "display-p3", label: "Display P3", selected: proof.space === "display-p3", disabled: !p3ok },
   ],
 })}</label>
 ${p3ok ? "" : `<div>${esc(P3_UNAVAILABLE)}</div>`}</div></section>
<section><h4>総インキ量</h4>
 <label>上限 <input class="field" data-act="limit" value="${esc(limitText)}" placeholder="なし" style="width:5em"> %</label>
 <div>${proof.limitPercent ? "上限を超える画素を斜線で示します（版の表示によらず元の版で数えます）" : "上限を書くと、超える画素を斜線で示します"}</div>
 ${limitError ? `<div class="ng">${esc(limitError)}</div>` : ""}</section>
<section><h4>加工面（概算）</h4>
 <label><input type="checkbox" data-act="finish" ${proof.finish ? "checked" : ""}> 加工面を表示</label>
 <div><label>光源の方位 <input type="range" data-act="azimuth" min="0" max="359" value="${light.azimuth}"></label></div>
 <div><label>光源の高さ <input type="range" data-act="elevation" min="5" max="90" value="${light.elevation}"></label></div>
 ${(() => {
   const relief = reliefOf(panel.separated);
   const h3d = canEnableHeight3d(relief.samples, relief.maxUm);
   return `<div style="margin-top:6px"><button type="button" class="btn" data-act="height3d" ${h3d.enabled ? "" : `disabled title="${esc(h3d.reason ?? "")}"`}>${height3dOpen ? "3D を閉じる" : "高さを 3D で見る"}</button>${
     h3d.reason ? `<div class="msg">${esc(h3d.reason)}</div>` : ""
   }${
     height3dOpen
       ? `<div><label>強調倍率 <input type="range" data-act="height3d-exag" min="1" max="20" step="1" value="${height3dExaggeration}"> ${height3dExaggeration}x</label> <button type="button" class="btn small" data-act="height3d-reset">視点初期化</button></div><div class="msg">${esc(HEIGHT_3D_DISCLAIMER)}</div><div class="msg" data-height3d-readout>${esc(height3dReadout)}</div>`
       : ""
   }</div>`;
 })()}
 <div>校正 PNG、分版、警告には含めません</div></section>
<section><h4>状態：${esc(status)}</h4>
 <div>紙白：${esc(colorLabel)}</div>${notice ? `<p class="msg">${esc(notice)}</p>` : ""}
 <button type="button" class="btn" data-act="save" ${controller.save(place.page) ? "" : `disabled title="${esc(SAVE_UNCONFIRMED)}"`}>PNG を保存</button></section>
<section><h4>指した画素</h4><div class="msg" data-proof-readout>${esc(readout())}</div></section>`;
    mountSelectMenus(side);
    waited();
    updateHeight3d();
  };

  const conditionFailed = (reason: string) => (profile ? profileFailed(reason) : intentFailed(reason));

  /** After any change of the pages: what belongs to those let go is freed. */
  const changed = () => {
    const kept = new Set([...frames.keys()].map((page) => controller?.of(page)?.separated));
    for (const [separated, approx] of approximations) {
      if (kept.has(separated)) continue;
      approx.close();
      approximations.delete(separated);
    }
    if (!roles.size && !rolesNote) readRoles();
    for (const [page, frame] of frames) {
      if (!controller?.of(page) && frame.root.dataset.state !== "failed") drawPage(page);
    }
    render();
  };

  let platesFile: string | null = null;
  /** plates.json, which is of the whole PDF, once a page tells the PDF's SHA-256. */
  const readRoles = () => {
    const first = [...frames.keys()].map((page) => controller?.of(page)).find((kept) => kept);
    if (platesFile === null || !first) return;
    const r = platesJson(platesFile, first.separated.manifest.pdfSha256);
    platesFile = null;
    roles = "roles" in r ? r.roles : new Map();
    rolesNote = "error" in r ? r.error : r.note;
    drawOverlays();
  };

  const choose = async (next: Uint8Array | null) => {
    closeHeight3d();
    profile = next;
    profileError = "";
    paperStock = { ...paperStock, ...(profile ? { outputIcc: profile } : {}) };
    await controller?.condition(profile);
    for (const page of frames.keys()) drawPage(page);
    render();
  };

  const start = async () => {
    root.innerHTML = `<div class="proof-side"><p>分版を準備しています…</p><p><button type="button" class="btn" data-act="close">通常表示に戻る</button></p></div>`;
    let files: ProofFiles;
    try {
      const wasm = new Uint8Array(await api.proofWasm());
      files = { wasm, pdf: new Uint8Array(await api.readBytes(target.pdf)) };
    } catch (e) {
      return fail(reasonOf(e));
    }
    const [key, plates] = await Promise.all([filesKey(files), api.readText(`${dirname(target.pdf)}/plates.json`).catch(() => null)]);
    if (closed) return;
    platesFile = plates;
    gl = glCanvas.getContext("webgl2", { alpha: false, antialias: false, preserveDrawingBuffer: true });
    if (!gl) notice = WEBGL_UNAVAILABLE;
    client = slot.open(key, files, (text) => { stopped = true; fail(text); });
    controller = createProofController(client, {
      dpi: target.dpi,
      count: target.images.length,
      schedule: (run) => window.setTimeout(run, 0),
      draw: drawPage,
      onChange: changed,
    });
    root.append(view);
    fitStage();
    rest();
    render();
  };

  glCanvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    approximations.clear();
    notice = CONTEXT_LOST;
    controller?.lost();
  });
  glCanvas.addEventListener("webglcontextrestored", () => {
    notice = "";
    controller?.lost();
  });

  const update = (f: (p: Proof) => Proof) => controller?.update(f);

  const applyPaperForm = () => {
    const res = validatePaperForm(paperForm, profile);
    if ("error" in res) {
      paperError = res.error;
      render();
      return;
    }
    paperError = "";
    paperStock = res.stock;
    paperThickness = res.thickness;
    const color = paperForm.colorMode === "explicit" && (panel?.separated.supportsPaperColor ?? true) ? (res.stock.colorXyzD50 ?? null) : null;
    update((p) => setPaperColor(p, color));
  };

  root.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const act = t.closest<HTMLElement>("[data-act]")?.dataset.act;
    const soloAt = t.closest<HTMLElement>("[data-solo]")?.dataset.solo;
    const plateAt = (at: string) => panel!.separated.manifest.plates[Number(at)].hex;
    if (soloAt !== undefined) return controller?.choose(() => onlyPlate(plateAt(soloAt)));
    if (act === "close") return close();
    if (act === "all") return controller?.choose(() => ALL_PLATES);
    if (act === "pick") {
      void api.proofPickProfile().then(async (b) => {
        if (b.byteLength) await choose(new Uint8Array(b));
      }, (err) => { profileError = reasonOf(err); render(); });
      return;
    }
    if (act === "intent") {
      void choose(null);
      return;
    }
    if (act === "height3d" && panel) {
      if (height3dOpen) closeHeight3d();
      else openHeight3d();
      render();
      return;
    }
    if (act === "height3d-reset") {
      height3dExaggeration = DEFAULT_EXAGGERATION;
      height3d?.resetView();
      render();
      return;
    }
    if (act === "save") {
      const png = controller?.save(place.page);
      if (!png) { notice = SAVE_UNCONFIRMED; return render(); }
      const name = `${target.pdf.replace(/^.*\//, "").replace(/\.pdf$/i, "")}-p${place.page + 1}-proof.png`;
      void api.proofSavePng(png, name).then((path) => { notice = path ? `${path} に保存しました` : ""; render(); }, (err) => { notice = reasonOf(err); render(); });
    }
  });

  root.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement | SelectTriggerElement;
    const act = t.dataset.act;
    // what was written is taken: the side pane may be drawn again
    if (t instanceof HTMLInputElement) t.defaultValue = t.value;
    const paperField = t.dataset.paper as keyof PaperFormValues | undefined;
    if (paperField) {
      paperForm = { ...paperForm, [paperField]: t.value };
      applyPaperForm();
      return;
    }
    if (t.dataset.plate !== undefined) {
      const { hex } = panel!.separated.manifest.plates[Number(t.dataset.plate)];
      return controller?.choose((c) => togglePlate(c, hex));
    }
    if (act === "paper") return update((p) => setPaper(p, (t as HTMLInputElement).checked));
    if (act === "black") return update((p) => setBlack(p, (t as HTMLInputElement).checked));
    if (act === "space") return update((p) => setSpace(p, t.value === "display-p3" ? "display-p3" : "srgb"));
    if (act === "finish") {
      update((p) => setFinish(p, (t as HTMLInputElement).checked));
      return drawOverlays();
    }
    if (act === "height3d-exag") {
      height3dExaggeration = Math.max(1, Number(t.value) || DEFAULT_EXAGGERATION);
      height3d?.setExaggeration(height3dExaggeration);
      render();
      return;
    }
    if (act === "limit") {
      limitText = t.value;
      const r = parseLimit(t.value);
      limitError = "error" in r ? r.error : "";
      if ("limit" in r) {
        update((p) => setLimit(p, r.limit));
        drawOverlays();
      }
      else render();
    }
  });

  root.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.act === "azimuth" || t.dataset.act === "elevation") {
      light = { ...light, [t.dataset.act]: Number(t.value) };
      drawOverlays();
    }
  });

  stage.addEventListener("pointermove", (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>(".proof-page");
    const page = Number(el?.dataset.page);
    const size = el && controller?.of(page)?.separated.manifest;
    if (!el || !size) return;
    const box = el.getBoundingClientRect();
    const x = Math.floor(((e.clientX - box.left) / box.width) * size.width);
    const y = Math.floor(((e.clientY - box.top) / box.height) * size.height);
    pointed = x >= 0 && y >= 0 && x < size.width && y < size.height ? { page, at: y * size.width + x } : null;
    const out = root.querySelector<HTMLElement>("[data-proof-readout]");
    if (out) out.textContent = readout();
  });

  void start().catch((e) => fail(reasonOf(e)));
  return close;
};
