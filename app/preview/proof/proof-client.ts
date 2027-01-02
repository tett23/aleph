// The screen's side of 「分版」's Worker (docs/adr/0325): one request at a time, only the newest
// of those that wait, and one Worker in a webview. Worker.terminate() leaves the Wasm running, so
// a computation that nobody waits for is asked to stop (docs/adr/0379), and a Worker whose screen
// closed is kept until it answers: it is taken over when the same PDF is opened again. A shem.wasm
// that does not ask goes on to its end. Nothing here touches the DOM.
import { proofStopped } from "./messages.ts";
import type { FromWorker, SeparatedPage, ToWorker } from "./proof-worker.ts";
import type { Proof } from "./state.ts";
import type { ConfirmedFrame, SeparateInput } from "./wasm.ts";

export type ProofFiles = { wasm: Uint8Array; pdf: Uint8Array };
export type WorkerEvents = {
  message(msg: FromWorker): void;
  /** The Worker could not be loaded, threw, or sent what could not be read. */
  fail(reason: string): void;
};
export type WorkerPort = {
  /** The first message: the bytes move to the Worker. */
  open(files: ProofFiles): void;
  post(msg: Exclude<ToWorker, { type: "open" }>): void;
  /** Asks the request `id` to stop; the Worker answers it all the same. */
  stop(id: number): void;
  terminate(): void;
};

/** What the screen waits for, and since when (the clock of the slot). */
export type Status = { kind: "idle" } | { kind: "separating" | "waiting"; since: number };

/** The requests of a screen; null when a newer request, or the closing, took the place of this one. */
export type ProofClient = {
  /** `key` is the same exactly when the page, the dpi and the print condition are. */
  separate(input: SeparateInput, key: string): Promise<SeparatedPage | null>;
  confirm(proof: Proof): Promise<ConfirmedFrame | null>;
  /** Stops the computation that runs: its promise gives null at once. */
  stop(): void;
  status(): Status;
  close(): void;
};

type Settle<T> = { done: (value: T | null) => void; failed: (e: Error) => void };
type Separation = { kind: "separate"; key: string; input: SeparateInput; since: number; settle: Settle<SeparatedPage> };
type Confirmation = { kind: "confirm"; proof: Proof; settle: Settle<ConfirmedFrame> };
type Screen = { separation: Separation | null; confirmation: Confirmation | null; onEnd: (text: string) => void };
type Lane = { key: string; port: WorkerPort; running: { id: number; ask: Separation | Confirmation; halted: boolean } | null; screen: Screen | null };
type Waiting = { key: string; files: ProofFiles; screen: Screen; since: number };

const NOBODY = { done: () => {}, failed: () => {} };

export const waitText = (status: Status, now: number): string => {
  if (status.kind === "idle") return "";
  const seconds = Math.max(0, Math.floor((now - status.since) / 1000));
  return status.kind === "separating"
    ? `分版しています…（${seconds} 秒）。大きな PDF では数分かかることがあります`
    : `前の分版の計算が終わるのを待っています…（${seconds} 秒）。終わると、この PDF の分版を始めます`;
};

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const digest = async (bytes: Uint8Array) => hex(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>));

/** The same exactly when the bytes of the PDF and of shem.wasm are: a rebuilt PDF keeps its path. */
export const filesKey = async (files: ProofFiles): Promise<string> =>
  (await Promise.all([digest(files.pdf), digest(files.wasm)])).join("/");

/** The one Worker of 「分版」 in a webview, and the screen that uses it. */
export const createProofSlot = (o: { spawn(events: WorkerEvents): WorkerPort; now(): number }) => {
  let lane: Lane | null = null;
  let waiting: Waiting | null = null;
  let lastId = 0;

  const start = (key: string, files: ProofFiles, screen: Screen) => {
    const mine: Lane = {
      key,
      running: null,
      screen,
      port: o.spawn({
        message: (msg) => { if (lane === mine) receive(mine, msg); },
        fail: (reason) => { if (lane === mine) end(mine, proofStopped(reason)); },
      }),
    };
    lane = mine;
    mine.port.open(files);
  };

  /** Sends the next request of the screen when none waits for its answer; a separation goes first. */
  const pump = () => {
    const screen = lane?.screen;
    if (!lane || !screen || lane.running) return;
    const ask = screen.separation ?? screen.confirmation;
    if (!ask) return;
    if (ask.kind === "separate") screen.separation = null;
    else screen.confirmation = null;
    lane.running = { id: ++lastId, ask, halted: false };
    lane.port.post(ask.kind === "separate" ? { type: "separate", id: lastId, input: ask.input } : { type: "confirm", id: lastId, proof: ask.proof });
  };

  /** Ends the Worker, and starts the one of the screen that waited for it. */
  const release = () => {
    lane?.port.terminate();
    lane = null;
    const next = waiting;
    waiting = null;
    if (!next) return;
    if (next.screen.separation) next.screen.separation.since = o.now();
    start(next.key, next.files, next.screen);
    pump();
  };

  const dropConfirmation = (screen: Screen) => {
    screen.confirmation?.settle.done(null);
    screen.confirmation = null;
  };
  const drop = (screen: Screen) => {
    screen.separation?.settle.done(null);
    screen.separation = null;
    dropConfirmation(screen);
  };

  /** The Worker is of no more use: its screen gets the text to show. */
  const end = (l: Lane, text: string) => {
    const { screen, running } = l;
    running?.ask.settle.done(null);
    if (screen) drop(screen);
    release();
    screen?.onEnd(text);
  };

  const receive = (l: Lane, msg: FromWorker) => {
    if (msg.type === "unusable") return end(l, msg.message);
    if (msg.type === "stopped") return end(l, proofStopped(msg.reason));
    if (l.running?.id !== msg.id) return;
    const { ask } = l.running;
    l.running = null;
    // a separation that a newer one replaced has nobody to take its result
    if (msg.type === "failed") ask.settle.failed(new Error(msg.message));
    else if (msg.type === "separated" && ask.kind === "separate") ask.settle.done(msg.page);
    else if (msg.type === "confirmed" && ask.kind === "confirm") ask.settle.done(msg.frame);
    if (l.screen) pump();
    else release();
  };

  /** Nobody waits any more for the answer that is on its way. */
  const abandon = (l: Lane) => {
    if (!l.running) return;
    const { settle } = l.running.ask;
    l.running.ask.settle = NOBODY;
    settle.done(null);
  };

  /** Nor is the computation wanted: a screen that only closed may take it over. */
  const halt = (l: Lane) => {
    if (!l.running || l.running.halted) return;
    l.running.halted = true;
    l.port.stop(l.running.id);
    abandon(l);
  };

  return {
    /** Opens a screen. The bytes of `files` move to the Worker, unless the Worker left behind has the same. */
    open(key: string, files: ProofFiles, onEnd: (text: string) => void): ProofClient {
      const screen: Screen = { separation: null, confirmation: null, onEnd };
      const owned = () => (lane?.screen === screen ? lane : null);
      const queued = () => (waiting?.screen === screen ? waiting : null);
      const close = () => {
        drop(screen);
        if (queued()) waiting = null;
        const l = owned();
        if (!l) return;
        l.screen = null;
        if (l.running) abandon(l);
        else release();
      };
      if (lane && lane.key === key && !lane.screen) lane.screen = screen;
      else if (lane) {
        waiting = { key, files, screen, since: o.now() };
        if (!lane.screen) halt(lane);
      }
      else start(key, files, screen);

      return {
        separate: (input, k) => new Promise((done, failed) => {
          const l = owned();
          if (!l && !queued()) return done(null);
          drop(screen);
          const settle = { done, failed };
          const running = l?.running?.ask;
          // what a closed screen left behind is of use for the same page only
          if (l && running?.settle === NOBODY && (running.kind === "confirm" || running.key !== k)) halt(l);
          if (l && running?.kind === "separate") {
            abandon(l);
            // the same page again takes the answer over, unless it was asked to stop
            if (running.key === k && !l.running?.halted) {
              running.settle = settle;
              return;
            }
          }
          screen.separation = { kind: "separate", key: k, input, since: o.now(), settle };
          pump();
        }),
        confirm: (proof) => new Promise((done, failed) => {
          const l = owned();
          if (!l || screen.separation || (l.running?.ask.kind === "separate" && !l.running.halted)) return done(null);
          dropConfirmation(screen);
          screen.confirmation = { kind: "confirm", proof, settle: { done, failed } };
          pump();
        }),
        /** Gives up what was asked for, whether the Worker has it yet or not. */
        stop: () => {
          drop(screen);
          const l = owned();
          if (l) halt(l);
        },
        status: () => {
          const w = queued();
          if (w) return { kind: "waiting", since: w.since };
          const running = owned()?.running?.ask;
          const separation = screen.separation ?? (running?.kind === "separate" ? running : null);
          return separation ? { kind: "separating", since: separation.since } : { kind: "idle" };
        },
        close,
      };
    },
  };
};

export type ProofSlot = ReturnType<typeof createProofSlot>;
