// 「分版」 of the page tab (docs/adr/0243): one page of the built PDF separated by shem.wasm
// (tett23/shem ADR 0086), with the plates, the print condition, the total-ink warning and
// the finish surface. Without a shem.wasm that has the API, it says so and what to do.
// shem.wasm runs in a Worker (docs/adr/0325), so a separation of minutes does not stop this thread.
import { api } from "../../api.ts";
import { esc } from "../../esc.ts";
import { mountSelectMenus, selectMenuHtml, type SelectTriggerElement } from "../../ui/select-menu.ts";
import { createProofController, type ProofController } from "./controller.ts";
import { finishLayer, lightVector } from "./finish.ts";
import { canEnableHeight3d, DEFAULT_EXAGGERATION, HEIGHT_3D_DISCLAIMER, mountHeight3dViewer, type Height3dViewer } from "./height3d.ts";
import { prepareApproximation, linkProgram, setDrawingSpace } from "./gpu.ts";
import { profileName } from "./icc.ts";
import { densityAt, inkWarnings, parseLimit, warningLayer, type PlateRole } from "./ink.ts";
import {
  APPROXIMATE_SPOT, COLOR_BOOK, CONTEXT_LOST, P3_UNAVAILABLE, PAPER_COLOR_UNAVAILABLE, SAVE_UNCONFIRMED, WEBGL_UNAVAILABLE, intentFailed, profileFailed,
} from "./messages.ts";
import {
  PAPER_COLOR_SOURCE_LABEL, formatThickness, initialPaperForm, paperColorStatus, validatePaperForm,
  type PaperFormValues, type PaperStock, type PaperThickness,
} from "./paper.ts";
import { createProofSlot, filesKey, waitText, type ProofFiles } from "./proof-client.ts";
import { transferOf, type FromWorker, type SeparatedPage } from "./proof-worker.ts";
import { colorBookName, platesJson, ROLE_LABEL, type Manifest, type PlateUse } from "./plates.ts";
import { setBlack, setFinish, setLimit, setPaper, setPaperColor, setSpace, showAll, solo, toggle, type Proof } from "./state.ts";

export type ProofTarget = { pdf: string; dpi: number; pages: number };

const STYLE = `
.proof{position:absolute;inset:0;z-index:5;display:flex;background:var(--bg,#fff);color:var(--text,#222);overflow:hidden}
.proof .proof-side{width:300px;flex:none;overflow:auto;padding:10px;border-right:1px solid var(--border,#e3e3e3);background:var(--lib,#f5f5f4);font-size:12px}
.proof .proof-side section{margin-bottom:10px}
.proof .proof-side h4{margin:0 0 4px;font-size:12px}
.proof .plate{display:flex;gap:6px;align-items:center}
.proof .plate details{flex:1;min-width:0}
.proof .plate summary{white-space:pre;overflow:hidden;text-overflow:ellipsis}
.proof .proof-stage{flex:1;overflow:auto;position:relative}
.proof .proof-stack{position:relative;display:inline-block;margin:8px}
.proof .proof-stack canvas{display:block;image-rendering:pixelated}
.proof .proof-stack canvas+canvas{position:absolute;inset:0}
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
    worker.onerror = (e) => events.fail(e.message || "Worker を読み込めませんでした");
    worker.onmessageerror = () => events.fail("Worker の答えを読み取れませんでした");
    return { post: (msg) => worker.postMessage(msg, transferOf(msg)), terminate: () => worker.terminate() };
  },
});

let shown: { host: HTMLElement; close: () => void } | null = null;

/** 「分版」 of the page tab: shows the proof over the tab `host`, closing the one over another host. */
export const showProof = (host: HTMLElement, target: ProofTarget) => {
  if (shown?.host === host) return;
  shown?.close();
  if (getComputedStyle(host).position === "static") host.style.position = "relative";
  shown = { host, close: openProof(host, target, () => { shown = null; }) };
};

/** Shows the proof over `host` until 「通常表示に戻る」; returns the function that closes it. */
const openProof = (host: HTMLElement, target: ProofTarget, onClose: () => void): (() => void) => {
  ensureStyle();
  const root = document.createElement("div");
  root.className = "proof";
  host.append(root);
  let closed = false;
  /** The Worker ended without an answer: only its text and the way back stay. */
  let stopped = false;
  let controller: ProofController | null = null;
  let client: ReturnType<typeof slot.open> | null = null;
  let separated: SeparatedPage | null = null;
  let manifest: Manifest | null = null;
  let roles = new Map<string, PlateUse>();
  let rolesNote = "";
  let profile: Uint8Array | null = null;
  let profileError = "";
  let page = 0;
  let planes: Uint16Array[] = [];
  let pointed: number | null = null;
  let light = { azimuth: 315, elevation: 45 };
  let limitText = "";
  let limitError = "";
  let paperForm: PaperFormValues = initialPaperForm();
  let paperStock: PaperStock = {};
  let paperThickness: PaperThickness = { micrometers: null, source: "unset" };
  let paperError = "";
  let notice = "";
  let gpu: { gl: WebGL2RenderingContext; approx: ReturnType<typeof prepareApproximation> | null } | null = null;
  let height3d: Height3dViewer | null = null;
  let height3dOpen = false;
  let height3dExaggeration = DEFAULT_EXAGGERATION;
  let height3dReadout = "";

  const glCanvas = document.createElement("canvas");
  const exact = document.createElement("canvas");
  const overlay = document.createElement("canvas");

  const close = () => {
    if (closed) return;
    closed = true;
    height3d?.close();
    height3d = null;
    clearInterval(clock);
    gpu?.approx?.close();
    controller?.close();
    root.remove();
    onClose();
  };

  /** The seconds of the wait, while a page is asked for. */
  const waited = () => {
    const text = controller?.opening() && client ? waitText(client.status(), performance.now()) : "";
    const out = root.querySelector<HTMLElement>("[data-proof-wait]");
    if (out && text) out.textContent = text;
  };
  const clock = window.setInterval(waited, 1000);

  const fail = (text: string, pickProfile = false) => {
    if (closed) return;
    root.innerHTML = `<div class="proof-side"><p class="msg ng">${esc(text)}</p>${pickProfile ? `<p><button type="button" class="btn" data-act="pick">印刷条件を選ぶ</button></p>` : ""}<p><button type="button" class="btn" data-act="close">通常表示に戻る</button></p></div>`;
  };

  const role = (i: number): PlateRole | null => (i < 4 ? null : roles.get(manifest!.plates[i].hex)?.role ?? "spot");

  const p3 = () => {
    if (!p3Screen()) return false;
    if (gpu) return setDrawingSpace(gpu.gl, "display-p3") && setDrawingSpace(gpu.gl, controller?.state()?.proof.space ?? "srgb");
    return exact.getContext("2d", { colorSpace: "display-p3" })?.getContextAttributes().colorSpace === "display-p3";
  };

  const drawOverlay = () => {
    const s = controller?.state();
    if (!s || !manifest) return;
    const { width, height } = manifest;
    const out = warningLayer(inkWarnings(planes, width, height, s.proof.limitPercent), width);
    if (s.proof.finish) {
      const relief = manifest.plates.findIndex((_, i) => role(i) === "height");
      const maxUm = relief >= 0 ? roles.get(manifest.plates[relief].hex)?.maxUm ?? null : null;
      const varnish = planes.filter((_, i) => role(i) === "varnish" || role(i) === "op-varnish" || role(i) === "high-uv");
      const layer = finishLayer({
        width, height, dpi: manifest.dpi, varnish, light: lightVector(light.azimuth, light.elevation),
        relief: relief >= 0 && maxUm ? { samples: planes[relief], maxUm } : null,
      });
      // the warning stays on top of the finish
      for (let i = 0; i < out.length; i += 4) if (out[i + 3] === 0) out.set(layer.subarray(i, i + 4), i);
    }
    overlay.width = width;
    overlay.height = height;
    overlay.getContext("2d")?.putImageData(new ImageData(out, width, height), 0, 0);
  };

  const drawExact = () => {
    const s = controller?.state();
    const f = controller?.frame();
    const confirmed = s?.pixels.kind === "confirmed" && !!f && !!manifest;
    exact.hidden = !confirmed;
    glCanvas.hidden = confirmed || !gpu?.approx;
    if (!confirmed || !manifest || !s) return;
    exact.width = manifest.width;
    exact.height = manifest.height;
    const ctx = exact.getContext("2d", { colorSpace: s.proof.space });
    ctx?.putImageData(new ImageData(new Uint8ClampedArray(f!.rgba), manifest.width, manifest.height, { colorSpace: s.proof.space }), 0, 0);
  };

  const plateRow = (i: number, proof: Proof) => {
    const p = manifest!.plates[i];
    const r = role(i);
    const kind = r === null ? "プロセス" : r === "spot" ? `特色（近似表示）` : r === "white" ? "白インク（近似表示）" : `加工：${ROLE_LABEL[r]}`;
    const book = colorBookName(p.label) ? `<div class="ng">${esc(COLOR_BOOK)}</div>` : "";
    return `<div class="plate"><label class="check-hit"><input type="checkbox" data-plate="${i}" ${proof.visible[i] ? "checked" : ""}></label>`
      + `<details><summary>${esc(p.label)}</summary><div>${esc(kind)}</div><div class="hash">${esc(p.detail)}</div>${book}</details>`
      + `<button type="button" class="btn small" data-solo="${i}" title="この版だけを表示する">単独</button></div>`;
  };

  const readout = () => {
    if (pointed === null || !manifest || !planes.length) return "版の上を指すと、その画素の濃度が出ます";
    const d = densityAt(planes, manifest.plates.map((_, i) => role(i)), pointed);
    const name = (i: number) => manifest!.plates[i].label;
    return [
      `C ${d.process[0]}%　M ${d.process[1]}%　Y ${d.process[2]}%　K ${d.process[3]}%　合計 ${d.total}%`,
      ...d.spots.map((s) => `特色 ${name(s.plate)}：${s.percent}%`),
      ...d.finishing.map((s) => `加工 ${name(s.plate)}：${s.percent}%`),
    ].join("\n");
  };

  const render = () => {
    // without the panes a text of a failure stands there, and a late confirmation leaves it
    if (closed || !root.querySelector(".proof-stage")) return;
    const s = controller?.state();
    if (!s || !manifest) return;
    const proof = s.proof;
    const status = s.pixels.kind === "confirmed" ? "確定" : s.pixels.kind === "failed" ? `描けませんでした（${s.pixels.message}）。設定を変えるか「通常表示に戻る」を押してください` : "概算";
    const intent = !profile;
    const name = intent ? "PDF の出力インテント（名前は shem から受け取りません）" : profileName(profile!) ?? "（名前のないプロファイル）";
    const supportsPaper = separated?.supportsPaperColor ?? false;
    const mediaWhite = separated?.hasMediaWhite ?? true;
    const colorState = paperColorStatus(proof.paper, proof.paperColorXyzD50, mediaWhite);
    const colorLabel = PAPER_COLOR_SOURCE_LABEL[colorState.source];
    const p3ok = p3();
    const side = root.querySelector<HTMLElement>(".proof-side")!;
    const opening = controller?.opening() ?? false;
    side.innerHTML = `
<section><button type="button" class="btn" data-act="close">通常表示に戻る</button>
 ${opening ? `<p class="msg" data-proof-wait></p>` : ""}
 <label>ページ <input type="number" class="field" data-act="page" min="1" max="${target.pages}" value="${page + 1}" style="width:4em"></label></section>
<section><h4>印刷条件</h4>
 <div>選択元：${intent ? "PDF の出力インテント" : "選んだファイル"}</div><div>名前：${esc(name)}</div>
 <div>SHA-256：<span class="hash">${esc(manifest.profileSha256)}</span></div>
 <button type="button" class="btn" data-act="pick">印刷条件を選ぶ</button>${intent ? "" : ` <button type="button" class="btn" data-act="intent">出力インテントに戻す</button>`}
 ${profileError ? `<p class="msg ng">${esc(profileError)}</p>` : ""}</section>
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
<section><h4>版</h4><button type="button" class="btn" data-act="all">全版を表示</button>
 ${manifest.plates.map((_, i) => plateRow(i, proof)).join("")}
 ${manifest.plates.length > 4 ? `<div>${esc(APPROXIMATE_SPOT)}</div>` : ""}${rolesNote ? `<div class="ng">${esc(rolesNote)}</div>` : ""}</section>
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
   const reliefIdx = manifest.plates.findIndex((_, i) => role(i) === "height");
   const reliefSamples = reliefIdx >= 0 ? planes[reliefIdx] : null;
   const reliefMaxUm = reliefIdx >= 0 ? roles.get(manifest.plates[reliefIdx].hex)?.maxUm ?? null : null;
   const h3d = canEnableHeight3d(reliefSamples, reliefMaxUm);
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
 <button type="button" class="btn" data-act="save" ${controller?.save() ? "" : `disabled title="${esc(SAVE_UNCONFIRMED)}"`}>PNG を保存</button></section>
<section><h4>指した画素</h4><div class="msg">${esc(readout())}</div></section>`;
    mountSelectMenus(side);
    // the page shown is the one before: only the page, the print condition and the way back stay (docs/adr/0325)
    if (opening) {
      for (const el of side.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input,button")) {
        el.disabled ||= !["close", "page", "pick", "intent"].includes(el.dataset.act ?? "");
      }
      waited();
    }
    drawExact();
    drawOverlay();
  };

  const approximate = (proof: Proof): boolean => {
    if (!gpu || !separated?.approx || gpu.gl.isContextLost()) return false;
    try {
      if (!setDrawingSpace(gpu.gl, proof.space)) return false;
      gpu.approx ??= prepareApproximation(
        gpu.gl,
        { width: separated.manifest.width, height: separated.manifest.height, planes: separated.planes, tables: separated.approx },
        (f) => linkProgram(gpu!.gl, f),
      );
      gpu.approx.preview(proof);
      return true;
    } catch {
      return false;
    }
  };

  /** Takes a newly separated page in the place of the one before. */
  const take = (next: SeparatedPage) => {
    separated = next;
    manifest = next.manifest;
    planes = next.planes;
    roles = new Map();
    rolesNote = "";
    profileError = "";
    gpu?.approx?.close();
    if (gpu) gpu.approx = null;
    glCanvas.width = manifest.width;
    glCanvas.height = manifest.height;
  };

  /** The panes, and in the side one the wait until the first page comes. */
  const layout = () => {
    if (root.querySelector(".proof-stage")) return;
    root.innerHTML = `<div class="proof-side"><p data-proof-wait>分版を準備しています…</p><p><button type="button" class="btn" data-act="close">通常表示に戻る</button></p></div><div class="proof-stage"><div class="proof-stack"></div></div>`;
    root.querySelector(".proof-stack")!.append(glCanvas, exact, overlay);
  };

  const separate = async () => {
    if (!controller || closed || stopped) return;
    layout();
    let next: SeparatedPage | null;
    try {
      const asked = controller.open({ page, dpi: target.dpi, profile });
      render();
      waited();
      next = await asked;
    } catch (e) {
      if (closed) return;
      const reason = e instanceof Error ? e.message : String(e);
      if (profile || !manifest) return fail(profile ? profileFailed(reason) : intentFailed(reason), true);
      profileError = profileFailed(reason);
      return render();
    }
    // a newer request, the closing or the end of the Worker took its place
    if (!next || closed) return;
    const text = await api.readText(`${dirname(target.pdf)}/plates.json`).catch(() => null);
    if (closed || separated !== next) return;
    const r = text === null ? null : platesJson(text, next.manifest.pdfSha256);
    roles = r && "roles" in r ? r.roles : new Map();
    rolesNote = r && "error" in r ? r.error : "";
    paperStock = { ...paperStock, ...(profile ? { outputIcc: profile } : {}) };
    if (paperForm.colorMode === "explicit" && next.supportsPaperColor && paperStock.colorXyzD50) {
      controller.update((p) => setPaperColor(p, paperStock.colorXyzD50 ?? null));
    }
    render();
  };

  const start = async () => {
    root.innerHTML = `<div class="proof-side"><p>分版を準備しています…</p><p><button type="button" class="btn" data-act="close">通常表示に戻る</button></p></div>`;
    let files: ProofFiles;
    try {
      const wasm = new Uint8Array(await api.proofWasm());
      files = { wasm, pdf: new Uint8Array(await api.readBytes(target.pdf)) };
    } catch (e) {
      return fail(String(e));
    }
    const key = await filesKey(files);
    if (closed) return;
    const gl = glCanvas.getContext("webgl2", { alpha: false, antialias: false, preserveDrawingBuffer: true });
    gpu = gl ? { gl, approx: null } : null;
    if (!gpu) notice = WEBGL_UNAVAILABLE;
    client = slot.open(key, files, (text) => { stopped = true; fail(text); });
    controller = createProofController(client, {
      schedule: (run) => window.setTimeout(run, 0),
      onPage: take,
      approximate,
      onChange: () => render(),
    });
    await separate();
  };

  glCanvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    if (gpu) gpu.approx = null;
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
    const color = paperForm.colorMode === "explicit" && separated?.supportsPaperColor ? (res.stock.colorXyzD50 ?? null) : null;
    update((p) => setPaperColor(p, color));
  };

  root.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const act = t.closest<HTMLElement>("[data-act]")?.dataset.act;
    const soloAt = t.closest<HTMLElement>("[data-solo]")?.dataset.solo;
    if (soloAt !== undefined) return update((p) => solo(p, Number(soloAt)));
    if (act === "close") return close();
    if (act === "all") return update(showAll);
    if (act === "pick") {
      void api.proofPickProfile().then(async (b) => {
        if (!b.byteLength) return;
        profile = new Uint8Array(b);
        if (!controller) return start();
        await separate();
      }, (err) => { profileError = String(err); render(); });
      return;
    }
    if (act === "intent") {
      profile = null;
      void separate();
      return;
    }
    if (act === "height3d" && manifest) {
      height3dOpen = !height3dOpen;
      if (!height3dOpen) {
        height3d?.close();
        height3d = null;
        height3dReadout = "";
      } else {
        const reliefIdx = manifest.plates.findIndex((_, i) => role(i) === "height");
        const reliefSamples = reliefIdx >= 0 ? planes[reliefIdx] : null;
        const reliefMaxUm = reliefIdx >= 0 ? roles.get(manifest.plates[reliefIdx].hex)?.maxUm ?? null : null;
        if (reliefSamples && reliefMaxUm) {
          const widthMm = (manifest.width / manifest.dpi) * 25.4;
          const heightMm = (manifest.height / manifest.dpi) * 25.4;
          const stageEl = root.querySelector<HTMLElement>(".proof-stage");
          if (stageEl) {
            height3d = mountHeight3dViewer(stageEl, widthMm, heightMm, (info) => {
              height3dReadout = info ? `高さ: ${info.heightUm.toFixed(1)} µm（強調 ${info.exaggeration}x）` : "";
              const el = root.querySelector<HTMLElement>("[data-height3d-readout]");
              if (el) el.textContent = height3dReadout;
            });
            height3d?.setExaggeration(height3dExaggeration);
            height3d?.update(reliefSamples, manifest.width, manifest.height, reliefMaxUm, exact);
          }
        }
      }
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
      const png = controller?.save();
      if (!png) { notice = SAVE_UNCONFIRMED; return render(); }
      const name = `${target.pdf.replace(/^.*\//, "").replace(/\.pdf$/i, "")}-p${page + 1}-proof.png`;
      void api.proofSavePng(png, name).then((path) => { notice = path ? `${path} に保存しました` : ""; render(); }, (err) => { notice = String(err); render(); });
    }
  });

  root.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement | SelectTriggerElement;
    const act = t.dataset.act;
    const paperField = t.dataset.paper as keyof PaperFormValues | undefined;
    if (paperField) {
      paperForm = { ...paperForm, [paperField]: t.value };
      applyPaperForm();
      return;
    }
    if (t.dataset.plate !== undefined) return update((p) => toggle(p, Number(t.dataset.plate)));
    if (act === "paper") return update((p) => setPaper(p, (t as HTMLInputElement).checked));
    if (act === "black") return update((p) => setBlack(p, (t as HTMLInputElement).checked));
    if (act === "space") return update((p) => setSpace(p, t.value === "display-p3" ? "display-p3" : "srgb"));
    if (act === "finish") return update((p) => setFinish(p, (t as HTMLInputElement).checked));
    if (act === "height3d-exag") {
      height3dExaggeration = Math.max(1, Number(t.value) || DEFAULT_EXAGGERATION);
      height3d?.setExaggeration(height3dExaggeration);
      render();
      return;
    }
    if (act === "page") {
      page = Math.min(target.pages, Math.max(1, Number(t.value) || 1)) - 1;
      void separate();
      return;
    }
    if (act === "limit") {
      limitText = t.value;
      const r = parseLimit(t.value);
      limitError = "error" in r ? r.error : "";
      if ("limit" in r) update((p) => setLimit(p, r.limit));
      else render();
    }
  });

  root.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.act === "azimuth" || t.dataset.act === "elevation") {
      light = { ...light, [t.dataset.act]: Number(t.value) };
      drawOverlay();
    }
  });

  overlay.addEventListener("pointermove", (e) => {
    if (!manifest) return;
    const box = overlay.getBoundingClientRect();
    const x = Math.floor(((e.clientX - box.left) / box.width) * manifest.width);
    const y = Math.floor(((e.clientY - box.top) / box.height) * manifest.height);
    pointed = x >= 0 && y >= 0 && x < manifest.width && y < manifest.height ? y * manifest.width + x : null;
    const out = root.querySelector<HTMLElement>(".proof-side section:last-child .msg");
    if (out) out.textContent = readout();
  });

  void start().catch((e) => fail(String(e)));
  return close;
};
