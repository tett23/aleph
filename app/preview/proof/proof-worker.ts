// The Worker of 「分版」 (docs/adr/0325): every call of shem.wasm for the screen runs here,
// because a separation can take minutes and blocks the thread that calls it.
import type { Manifest } from "./plates.ts";
import type { Proof } from "./state.ts";
import { createShemBackend, instantiateProof, type Backend, type ConfirmedFrame, type SeparateInput } from "./wasm.ts";

/** A separated page: copies of what shem.wasm holds, so the screen needs no more of its memory. */
export type SeparatedPage = {
  manifest: Manifest;
  planes: Uint16Array[];
  /** The colour tables of the WebGL2 approximation; null when shem cannot make them. */
  approx: Uint8Array | null;
  supportsPaperColor: boolean;
  hasMediaWhite: boolean;
};

/** An answer has the `id` of its request. `open` comes first, once, and is answered only when it fails. */
export type ToWorker =
  | { type: "open"; wasm: Uint8Array; pdf: Uint8Array }
  | { type: "separate"; id: number; input: SeparateInput }
  | { type: "confirm"; id: number; proof: Proof };
export type FromWorker =
  | { type: "separated"; id: number; page: SeparatedPage }
  | { type: "confirmed"; id: number; generation: number; frame: ConfirmedFrame }
  /** shem gave a reason; the Worker goes on. */
  | { type: "failed"; id: number; message: string }
  /** The module cannot be read or lacks functions; `message` is the text to show. */
  | { type: "unusable"; message: string }
  /** The module trapped; the Worker is of no more use. */
  | { type: "stopped"; reason: string };

type Loaded = { backend: (pdf: Uint8Array) => Backend } | { error: string };
const load = async (wasm: Uint8Array): Promise<Loaded> => {
  const r = await instantiateProof(wasm);
  return "error" in r ? r : { backend: (pdf) => createShemBackend(r.exports, pdf) };
};

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** A trap of WebAssembly, or a stack or a memory that ran out, not a reason that shem gave. */
const trapped = (e: unknown) => e instanceof WebAssembly.RuntimeError || e instanceof RangeError;

const separate = (backend: Backend, input: SeparateInput): SeparatedPage => {
  const manifest = backend.separate(input);
  return {
    manifest,
    planes: manifest.plates.map((_, i) => backend.plane(i)),
    approx: backend.approximation(),
    supportsPaperColor: backend.supportsPaperColor(),
    hasMediaWhite: backend.hasMediaWhite(),
  };
};

/** The Worker's handling of one message, apart from the Worker so a test can call it. */
export const createProofHandler = (loader: (wasm: Uint8Array) => Promise<Loaded> = load) => {
  let backend: Backend | null = null;
  return async (msg: ToWorker): Promise<FromWorker | null> => {
    if (msg.type === "open") {
      const r = await loader(msg.wasm);
      if ("error" in r) return { type: "unusable", message: r.error };
      backend = r.backend(msg.pdf);
      return null;
    }
    if (!backend) return null;
    try {
      return msg.type === "separate"
        ? { type: "separated", id: msg.id, page: separate(backend, msg.input) }
        : { type: "confirmed", id: msg.id, generation: msg.proof.generation, frame: backend.confirm(msg.proof) };
    } catch (e) {
      return trapped(e) ? { type: "stopped", reason: messageOf(e) } : { type: "failed", id: msg.id, message: messageOf(e) };
    }
  };
};

/** The buffers that a message moves to the other thread. The chosen ICC profile is copied: the screen keeps it. */
export const transferOf = (msg: FromWorker | ToWorker): ArrayBuffer[] => {
  const moved = msg.type === "open" ? [msg.wasm, msg.pdf]
    : msg.type === "separated" ? [...msg.page.planes, ...(msg.page.approx ? [msg.page.approx] : [])]
    : msg.type === "confirmed" ? [msg.frame.rgba, msg.frame.png]
    : [];
  return moved.map((b) => b.buffer as ArrayBuffer);
};

type WorkerScope = {
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
  onmessageerror: (() => void) | null;
  postMessage(msg: FromWorker, transfer: ArrayBuffer[]): void;
};

// in a Worker only: the messages are handled in the order they come
if (typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope === "function") {
  const scope = globalThis as unknown as WorkerScope;
  const handle = createProofHandler();
  let queue: Promise<void> = Promise.resolve();
  scope.onmessageerror = () => scope.postMessage({ type: "stopped", reason: "error[A03149]: 分版の処理への依頼を読み取れませんでした" }, []);
  scope.onmessage = (e) => {
    queue = queue.then(async () => {
      const out = await handle(e.data).catch((err): FromWorker => ({ type: "stopped", reason: messageOf(err) }));
      if (out) scope.postMessage(out, transferOf(out));
    });
  };
}
