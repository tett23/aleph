// The ink readout's label over the page preview (docs/adr/0323): while the button is on, the
// pointer over a page image asks the Worker to separate that page and shows the inks of the
// pixel under it. Turning the button off stops the Worker and drops what was kept.
import { api } from "../../api.ts";
import { reasonOf } from "../../messages.ts";
import type { LayoutIndex } from "../layout-map.ts";
import { sha256 } from "./controller.ts";
import {
  OFF, SEPARATING, hitAt, labelPlace, point, readoutText, receive, setPdf, trimOffset, turnOn, withRoles,
  type Key, type ReadoutState, type Separated,
} from "./readout.ts";
import { transferOf, type FromWorker, type RawSeparated, type ToWorker } from "./readout-worker.ts";

export type InkTarget = {
  pdf: string;
  dpi: number;
  /** Whether the pages shown are the trimmed ones. */
  trimmed: boolean;
  /** Changes when the PDF may have been built again. */
  revision: string;
  layout: () => LayoutIndex | null;
};

export type InkReadout = {
  /** Listens on `pane` for the pages of `target`. */
  attach(pane: HTMLElement, target: InkTarget): void;
  /** Stops listening and hides the label, keeping the Worker and the cache. */
  detach(): void;
  /** The button is turned off: stops the Worker and drops the cache. */
  close(): void;
};

const dirname = (p: string) => p.replace(/\/[^/]*$/, "");

export const createInkReadout = (): InkReadout => {
  let state: ReadoutState = turnOn();
  const worker = new Worker(new URL("./readout-worker.ts", import.meta.url), { type: "module" });
  const post = (msg: ToWorker) => worker.postMessage(msg, transferOf(msg));
  const label = document.createElement("div");
  label.className = "ink-readout";
  label.setAttribute("aria-hidden", "true");
  label.hidden = true;
  document.body.append(label);
  let pane: HTMLElement | null = null;
  let target: InkTarget | null = null;
  let loaded = "";
  let pdfSha256: string | null = null;
  let wasmSent = false;
  let failure = "";
  let last: { x: number; y: number } | null = null;
  let pointed: Key | null = null;
  const plates = new Map<string, Promise<string | null>>();

  const hide = () => { label.hidden = true; };
  const show = (text: string) => {
    if (!pane || !last) return hide();
    label.textContent = text;
    label.hidden = false;
    const placed = labelPlace(last, { width: label.offsetWidth, height: label.offsetHeight }, pane.getBoundingClientRect());
    label.style.left = `${placed.left}px`;
    label.style.top = `${placed.top}px`;
  };

  /** The page image under the last pointer, or null over anything else. */
  const pageUnder = (): { img: HTMLImageElement; page: number } | null => {
    if (!pane || !last) return null;
    const el = document.elementFromPoint(last.x, last.y);
    const figure = el instanceof HTMLImageElement ? el.closest<HTMLElement>("figure.page[data-page]") : null;
    if (!el || !figure || !pane.contains(figure)) return null;
    const band = figure.querySelector<HTMLElement>(".gutter-band:not([hidden])")?.getBoundingClientRect();
    if (band && last.x >= band.left && last.x < band.right && last.y >= band.top && last.y < band.bottom) return null;
    return { img: el as HTMLImageElement, page: Number(figure.dataset.page) };
  };

  const update = () => {
    // 「分版」 over the pane hides the label
    if (!pane || !target || pane.parentElement?.querySelector(":scope > .proof")) return hide();
    const under = pageUnder();
    pointed = null;
    if (!under) return hide();
    if (failure) return show(failure);
    if (!pdfSha256) return show(SEPARATING);
    const key: Key = { pdfSha256, page: under.page, dpi: target.dpi };
    pointed = key;
    const r = point(state, key);
    state = r.state;
    if (r.request) post({ type: "separate", key: r.request });
    if (!r.shown) return show(SEPARATING);
    const rect = under.img.getBoundingClientRect();
    const text = readoutText(r.shown, hitAt({
      rect,
      natural: { width: under.img.naturalWidth, height: under.img.naturalHeight },
      plates: r.shown.kind === "ready" ? { width: r.shown.width, height: r.shown.height } : { width: 0, height: 0 },
      offset: target.trimmed ? trimOffset(target.layout(), under.page, target.dpi) : { kind: "normal" },
    }, last!.x, last!.y));
    return text === null ? hide() : show(text);
  };

  const platesText = (sha: string) => {
    if (!plates.has(sha) && target) plates.set(sha, api.readText(`${dirname(target.pdf)}/plates.json`).catch(() => null));
    return plates.get(sha) ?? Promise.resolve(null);
  };

  worker.onmessage = async (e: MessageEvent<FromWorker>) => {
    const msg = e.data;
    if (msg.type === "error") {
      failure = msg.message;
      return update();
    }
    const raw: RawSeparated = msg.result;
    const text = raw.kind === "ready" && raw.hexes.length > 4 ? await platesText(raw.key.pdfSha256) : null;
    const separated: Separated = withRoles(raw, text);
    state = receive(state, separated, pointed).state;
    update();
  };

  /** Reads the PDF of `t` again when it may have changed, and hands it to the Worker. */
  const load = async (t: InkTarget) => {
    const revision = t.revision;
    loaded = revision;
    try {
      const wasm = wasmSent ? null : new Uint8Array(await api.proofWasm());
      const pdf = new Uint8Array(await api.readBytes(t.pdf));
      const sha = await sha256(pdf);
      if (loaded !== revision || !state.on) return;
      failure = "";
      if (sha !== pdfSha256) {
        pdfSha256 = sha;
        state = setPdf(state, sha);
        plates.delete(sha);
        post({ type: "open", wasm, pdf, pdfSha256: sha });
        wasmSent ||= !!wasm;
      }
    } catch (err) {
      if (loaded === revision) failure = reasonOf(err);
    }
    update();
  };

  const onMove = (e: PointerEvent) => {
    last = { x: e.clientX, y: e.clientY };
    update();
  };
  const onLeave = () => {
    last = null;
    pointed = null;
    hide();
  };
  const onScroll = () => update();
  const listen = (on: boolean) => {
    if (!pane) return;
    const method = on ? "addEventListener" : "removeEventListener";
    pane[method]("pointermove", onMove as EventListener);
    pane[method]("pointerleave", onLeave);
    pane[method]("scroll", onScroll);
  };

  const detach = () => {
    listen(false);
    pane = null;
    last = null;
    pointed = null;
    hide();
  };

  return {
    attach(p, t) {
      if (!state.on) return;
      if (pane !== p) {
        detach();
        pane = p;
        listen(true);
      }
      target = t;
      if (t.revision !== loaded) void load(t);
    },
    detach,
    close() {
      detach();
      state = OFF;
      worker.terminate();
      label.remove();
      plates.clear();
    },
  };
};
