// The order of the page preview's requests for one project and kind, and the golem and shem they run
// (docs/adr/0353): one request runs, the latest waits, and a request that comes stops the one that runs.
import type { api, Out, OutputPreviewBuild, PagePreviewOutput } from "../api.ts";

export type PageBuild<R> = {
  running: boolean; queued: R | null; generation: number; published: number;
  /** Stops the golem or shem that runs now; null when none runs, or when it was stopped already. */
  stop: (() => void) | null;
};
export const newPageBuild = <R>(): PageBuild<R> => ({ running: false, queued: null, generation: 0, published: 0, stop: null });

/** Whether a request is dropped: it neither waits nor stops the one that runs. */
export const drops = (b: PageBuild<{ redraw: boolean }> | undefined, { redraw, onlyChanged }: { redraw: boolean; onlyChanged: boolean }, changed: () => boolean): boolean =>
  (redraw && !!b?.running)
  // the waiting request builds what is saved when it starts
  || (onlyChanged && !!b?.queued && !b.queued.redraw)
  || (onlyChanged && !changed());

const start = async <R, T>(b: PageBuild<R>, request: R, pages: (request: R) => Promise<T>, idle: (result?: T) => void): Promise<void> => {
  b.running = true;
  let result: T | undefined;
  try {
    result = await pages(request);
  } finally {
    b.running = false;
    const next = b.queued;
    b.queued = null;
    if (next) void start(b, next, pages, idle);
    else idle(result);
  }
};

/** Stops the request that runs, and the one that waits, for a `generation` that nothing builds (docs/adr/0361). */
export const stopPages = (b: PageBuild<unknown>, generation: number): void => {
  b.generation = generation;
  b.queued = null;
  const stop = b.stop;
  b.stop = null;
  stop?.();
};

/** Starts `pages` for the request, or stops the one that runs and leaves the request to start after it. `idle` gets what the last of them gave. */
export const askPages = <R extends { generation: number }, T>(b: PageBuild<R>, request: R, pages: (request: R) => Promise<T>, idle: (result?: T) => void): void => {
  b.generation = request.generation;
  if (!b.running) return void start(b, request, pages, idle);
  b.queued = request;
  const stop = b.stop;
  b.stop = null;
  stop?.();
};

/** What a request that another one replaced ends with; it is never shown. */
export const REPLACED = new Error("replaced");

export type StoppableTools = Pick<typeof api, "newStop" | "toolStoppable" | "buildPagePreview" | "stopTool">;
/** One request's golem and shem: each is started only while the request is the latest, and throws REPLACED when it is not. */
export type PageRun = {
  current: () => boolean;
  tool: (name: "golem" | "shem", cwd: string, args: string[]) => Promise<Out>;
  build: (project: string, output: PagePreviewOutput) => Promise<OutputPreviewBuild>;
};
/** An answer that a program which runs on gives: the signal gives it up when the request was replaced (docs/adr/0361). */
export type PageAsk = <T>(answer: (signal: AbortSignal) => Promise<T>) => Promise<T>;

/** `page` names this load of the webview: Rust stops the runs of the load before (docs/adr/0353). */
export const createPageTools = (tools: StoppableTools, page: string) => (b: PageBuild<unknown>, generation: number): PageRun & { ask: PageAsk } => {
  const current = () => b.generation === generation;
  /** What the run of a new number gives; `start` gives null for a stopped one. */
  const stoppable = async <T>(start: (number: number) => Promise<T | null>): Promise<T> => {
    if (!current()) throw REPLACED;
    const number = await tools.newStop(page);
    // a stop that cannot be sent leaves the run to its end, whose result is not used
    const stop = () => void tools.stopTool(number).catch(() => {});
    if (!current()) {
      stop();
      throw REPLACED;
    }
    b.stop = stop;
    try {
      const out = await start(number);
      if (!out || !current()) throw REPLACED;
      return out;
    } finally {
      if (b.stop === stop) b.stop = null;
    }
  };
  return {
    current,
    ask: async (answer) => {
      if (!current()) throw REPLACED;
      const gaveUp = new AbortController();
      const stop = () => gaveUp.abort(REPLACED);
      b.stop = stop;
      try {
        const given = await Promise.race([answer(gaveUp.signal), new Promise<never>((_, reject) => gaveUp.signal.addEventListener("abort", () => reject(REPLACED), { once: true }))]);
        if (!current()) throw REPLACED;
        return given;
      } finally {
        if (b.stop === stop) b.stop = null;
      }
    },
    tool: (name, cwd, args) => stoppable((number) => tools.toolStoppable(number, name, cwd, args)),
    build: (project, output) => stoppable((number) => tools.buildPagePreview(project, output, number)),
  };
};

/** Draws the media images, then the trimmed ones when wanted, unless the request was replaced between them. */
export const drawBoxes = async <M, T>({ current }: Pick<PageRun, "current">, drawMedia: () => Promise<M>, drawTrimmed: (() => Promise<T>) | null, refused: () => T): Promise<{ media: M; trimmed: T | undefined }> => {
  const media = await drawMedia();
  if (!current()) throw REPLACED;
  const trimmed = await drawTrimmed?.().catch((error: unknown) => {
    if (error === REPLACED) throw error;
    return refused();
  });
  return { media, trimmed };
};
