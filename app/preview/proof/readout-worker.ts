// The Worker of the ink readout (docs/adr/0323): shem.wasm separates one page at a time here,
// because a separation blocks the thread that calls it. The planes' buffers are transferred.
import { reasonOf } from "../../messages.ts";
import { PROOF_NOT_WASM, READOUT_NO_PDF, readoutIntentFailed } from "./messages.ts";
import { createShemBackend, instantiateProof, type Backend } from "./wasm.ts";

export type Key = { pdfSha256: string; page: number; dpi: number };

/** A page as the Worker separates it: the roles of its plates come later, from plates.json. */
export type RawSeparated =
  | { kind: "ready"; key: Key; width: number; height: number; labels: string[]; hexes: string[]; planes: Uint16Array[] }
  | { kind: "failed"; key: Key; message: string };

/** `wasm` is sent with the first PDF only; the module stays loaded until the Worker stops. */
export type ToWorker =
  | { type: "open"; wasm: Uint8Array | null; pdf: Uint8Array; pdfSha256: string }
  | { type: "separate"; key: Key };
export type FromWorker = { type: "separated"; result: RawSeparated } | { type: "error"; message: string };

/** The Worker's handling of one message, apart from the Worker so a test can call it. */
export const createSeparator = () => {
  let loaded: Promise<{ exports: Parameters<typeof createShemBackend>[0] } | { error: string }> | null = null;
  let backend: Backend | null = null;
  let pdfSha256 = "";
  return async (msg: ToWorker): Promise<FromWorker | null> => {
    if (msg.type === "open") {
      if (!loaded) loaded = msg.wasm ? instantiateProof(msg.wasm) : Promise.resolve({ error: PROOF_NOT_WASM });
      const r = await loaded;
      backend?.close();
      backend = "exports" in r ? createShemBackend(r.exports, msg.pdf) : null;
      pdfSha256 = msg.pdfSha256;
      return null;
    }
    const { key } = msg;
    const failed = (message: string): FromWorker => ({ type: "separated", result: { kind: "failed", key, message } });
    const r = loaded ? await loaded : null;
    if (r && "error" in r) return failed(r.error);
    if (!backend || key.pdfSha256 !== pdfSha256) return failed(READOUT_NO_PDF);
    try {
      const m = backend.separate({ page: key.page, dpi: key.dpi, profile: null });
      const planes = m.plates.map((_, i) => backend!.plane(i));
      return {
        type: "separated",
        result: { kind: "ready", key, width: m.width, height: m.height, labels: m.plates.map((p) => p.label), hexes: m.plates.map((p) => p.hex), planes },
      };
    } catch (e) {
      return failed(readoutIntentFailed(e instanceof Error ? e.message : String(e)));
    }
  };
};

/** The buffers that a message moves to the other thread instead of copying. */
export const transferOf = (msg: FromWorker | ToWorker): ArrayBuffer[] => {
  if (msg.type === "separated") return msg.result.kind === "ready" ? msg.result.planes.map((p) => p.buffer as ArrayBuffer) : [];
  if (msg.type === "open") return [msg.pdf.buffer as ArrayBuffer, ...(msg.wasm ? [msg.wasm.buffer as ArrayBuffer] : [])];
  return [];
};

type WorkerScope = {
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
  postMessage(msg: FromWorker, transfer: ArrayBuffer[]): void;
};

// in a Worker only: the messages are handled in the order they come
if (typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope === "function") {
  const scope = globalThis as unknown as WorkerScope;
  const handle = createSeparator();
  let queue: Promise<void> = Promise.resolve();
  scope.onmessage = (e) => {
    queue = queue.then(async () => {
      const out = await handle(e.data).catch((err): FromWorker => ({ type: "error", message: reasonOf(err) }));
      if (out) scope.postMessage(out, transferOf(out));
    });
  };
}
