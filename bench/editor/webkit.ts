// ADR 0260. The editor components run with local sheets and without external services.
import { normalize } from "../../app/config.ts";
import { createCanvasTrial } from "../../app/editor/canvas-trial/host.ts";
import { createPrototypeEditor } from "../../app/editor/prototype-engine/editor.ts";
import { instantiateEngine } from "../../app/editor/prototype-engine/engine.ts";
import prototypeUrl from "../../app/editor/prototype-engine/engine-prototype.wasm?url&inline";
import { SAMPLE_SIZES, sampleText } from "../../app/editor/prototype-engine/samples.ts";
import { sheetWindowCtx } from "../../app/editor/sheet-ctx.ts";
import type { Doc } from "../../app/store.ts";
import { compare, type Conditions, type Metrics, type Pair, type Side } from "./compare.ts";

type Runner = Pick<Conditions, "commit" | "runner" | "platform" | "webkit"> & { fontAvailable: boolean };
type Mode = "canvas" | "prototype";
type NativeAction = "editorBenchInsert" | "editorBenchPage";
type BenchWindow = Window & {
  editorBenchRunner: Runner;
  webkit: { messageHandlers: Record<NativeAction | "report", { postMessage: (value: string) => void }> };
};
const bridge = window as typeof window & BenchWindow;
const host = document.querySelector<HTMLElement>("#editor")!;
const fontSize = 18;
const lineHeight = 1.8;
const inputCount = 30;
const inserted = "仮";
const modeMemory: Partial<Record<Mode, WebAssembly.Memory>> = {};
const instantiate = WebAssembly.instantiate;

function trackMemory(instance: WebAssembly.Instance) {
  const memory = instance.exports.memory;
  if (memory instanceof WebAssembly.Memory) {
    if (instance.exports.prototype_dispatch) modeMemory.prototype = memory;
    else if (instance.exports.dispatch) modeMemory.canvas = memory;
  }
  return instance;
}
WebAssembly.instantiate = ((source: BufferSource | WebAssembly.Module, imports?: WebAssembly.Imports) =>
  source instanceof WebAssembly.Module
    ? instantiate(source, imports).then(trackMemory)
    : instantiate(source, imports).then(result => { trackMemory(result.instance); return result; })) as typeof instantiate;

const frame = () => new Promise<number>(resolve => requestAnimationFrame(resolve));
async function afterPaint() {
  await frame();
  return frame();
}

async function waitFor<T>(read: () => T | undefined, reason: string): Promise<T> {
  const deadline = performance.now() + 5000;
  while (performance.now() < deadline) {
    const value = read();
    if (value !== undefined) return value;
    await frame();
  }
  throw new Error(reason);
}

function native(input: HTMLTextAreaElement, eventName: "input" | "keydown", action: NativeAction, value: string) {
  return new Promise<number>((resolve, reject) => {
    const listener = () => { clearTimeout(timeout); resolve(performance.now()); };
    const timeout = setTimeout(() => {
      input.removeEventListener(eventName, listener, true);
      reject(new Error(`WKWebView did not deliver ${eventName}`));
    }, 1000);
    input.addEventListener(eventName, listener, { capture: true, once: true });
    bridge.webkit.messageHandlers[action].postMessage(value);
  });
}

function fingerprint(input: Uint8Array) {
  let hash = 2166136261;
  for (const byte of input) hash = Math.imul(hash ^ byte, 16777619);
  return `fnv1a32:${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

function readConditions(test: Pick<Conditions, "language" | "size" | "vertical">, text: string): Conditions {
  const bytes = new TextEncoder().encode(text);
  const { commit, runner, platform, webkit } = bridge.editorBenchRunner;
  const family = getComputedStyle(host).getPropertyValue("--body").trim();
  const context = document.createElement("canvas").getContext("2d")!;
  context.font = `${fontSize}px ${family}`;
  return {
    commit, runner, platform, webkit, ...test,
    inputHash: fingerprint(bytes), characters: Array.from(text).length, bytes: bytes.length,
    viewport: { width: host.clientWidth, height: host.clientHeight, scale: devicePixelRatio },
    font: { family, size: fontSize, lineHeight, samples: ["漢", "A", "ii", "WW"].map(text => context.measureText(text).width) },
  };
}

async function measure(mode: Mode, conditions: Conditions, text: string, prototypeWasm: ArrayBuffer | Error): Promise<Side> {
  const reasons: string[] = [];
  const metrics: Metrics = {};
  const actual = readConditions({ language: conditions.language, size: conditions.size, vertical: conditions.vertical }, text);
  // A matching fallback on both sides still does not establish the intended font.
  if (!bridge.editorBenchRunner.fontAvailable) reasons.push("Hiragino Mincho ProN is unavailable");
  const { language, vertical, font } = actual;
  let editor: { destroy(): void; focus(): void; text(): string } | undefined;
  let edits = 0;
  const onChange = () => { edits++; };
  delete modeMemory[mode];
  try {
    const start = performance.now();
    if (mode === "canvas") {
      const kind = language === "markdown" ? "md" : "gm";
      const doc: Doc = { kind, path: `/benchmark/manuscript.${kind}`, text, saved: text,
        project: null, workspace: "", grid: { chars: 40, lines: 20, vertical } };
      const ctx = sheetWindowCtx(normalize({ fontSize, lineHeight }), () => vertical);
      editor = createCanvasTrial(host, doc, ctx, 40, { sheet: { vertical, onChange, onFocus() {}, onSave() {} } });
      await waitFor(() => host.querySelector("[data-canvas-ready]") ?? undefined,
        "Canvas did not become ready");
    } else {
      if (prototypeWasm instanceof Error) throw prototypeWasm;
      const engine = await instantiateEngine(prototypeWasm);
      editor = createPrototypeEditor({
        parent: host, engine, text, language, vertical, font, theme: { background: "#fff", text: "#222" }, onEdit: onChange,
      });
    }
    metrics.openMs = await afterPaint() - start;
    editor.focus();
    await afterPaint();
    const field = host.querySelector<HTMLTextAreaElement>("textarea");
    const scroller = host.querySelector<HTMLElement>(mode === "canvas" ? ".scroller" : ".pe-scroller");
    if (!field || !scroller || document.activeElement !== field) throw new Error("The editor input or viewport is unavailable");

    const inputs: number[] = [];
    try {
      for (let i = 0; i < inputCount; i++) {
        const t = await native(field, "input", "editorBenchInsert", inserted);
        const elapsed = await afterPaint() - t;
        if (edits !== i + 1) throw new Error(`Typing did not apply one edit at input ${i + 1}`);
        inputs.push(elapsed);
      }
      inputs.sort((a, b) => a - b);
      metrics.inputMedianMs = (inputs[inputCount / 2 - 1] + inputs[inputCount / 2]) / 2;
      metrics.inputP95Ms = inputs[Math.ceil(inputCount * 0.95) - 1];
    } catch (error) {
      reasons.push(String(error));
    }

    try {
      const offset = () => vertical ? scroller.scrollLeft : scroller.scrollTop;
      const before = offset();
      const t = await native(field, "keydown", "editorBenchPage", "");
      await waitFor(() => offset() !== before ? true : undefined, "PageDown did not move the editor viewport");
      let last = offset();
      let stable = 0;
      metrics.pageMs = await waitFor(() => {
        const now = offset();
        stable = now === last ? stable + 1 : 0;
        last = now;
        return stable > 2 ? performance.now() - t : undefined;
      }, "The viewport did not settle after PageDown");
    } catch (error) {
      reasons.push(String(error));
    }

    metrics.memoryBytes = modeMemory[mode]?.buffer.byteLength;
    if (editor.text() !== inserted.repeat(edits) + text) reasons.push("The editor text did not retain the expected edits");
  } catch (error) {
    reasons.push(String(error));
  } finally {
    editor?.destroy();
    host.replaceChildren();
  }
  return { conditions: actual, metrics, reasons };
}

async function run() {
  await document.fonts.ready;
  const engine = await fetch(prototypeUrl).then(response => {
    if (!response.ok) throw new Error(`Prototype Wasm could not be read (HTTP ${response.status})`);
    return response.arrayBuffer();
  }).catch(error => new Error(String(error)));
  const pairs: Pair[] = [];
  for (const language of ["markdown", "golem"] as const) {
    for (const sample of SAMPLE_SIZES) {
      const text = sampleText(language, sample);
      for (const vertical of [false, true]) {
        const conditions = readConditions({ language, size: sample.name, vertical }, text);
        const sides: Partial<Record<Mode, Side>> = {};
        // Balance which side runs first across writing modes.
        for (const mode of (vertical ? ["prototype", "canvas"] : ["canvas", "prototype"]) as Mode[]) {
          sides[mode] = await measure(mode, conditions, text, engine);
        }
        pairs.push(compare(conditions, sides.canvas, sides.prototype));
      }
    }
  }
  const timingChecksPass = pairs.every(pair => pair.status === "measured" &&
    Object.values(pair.timingChecks ?? {}).every(verdict => verdict));
  bridge.webkit.messageHandlers.report.postMessage(JSON.stringify({
    ok: true, method: "WKWebView native text insertion to the second animation frame and PageDown until the viewport settles",
    memory: "WebAssembly linear memory bytes after input and PageDown",
    inputCount, pairs, timingChecksPass, replacementDecision: "unjudged",
    replacementReason: "This benchmark does not establish the required editing and scroll invariants of ADR 0194, ADR 0182 and ADR 0183.",
  }));
}

void run();
