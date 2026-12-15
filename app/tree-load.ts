// Reading a workspace's tree in two stages, with a loading mark when the first is slow (docs/adr/0186).
// Kept apart from ui/tree.ts so that node --test can run it with the reads and the clock replaced.
import { dirname } from "./path.ts";

/** The loading mark shows once the first stage has taken longer than this. */
export const INDICATOR_AFTER_MS = 500;
/** How many headings are read at once. */
export const TITLE_READS = 8;

/** Runs `f` over `items` in their order, no more than `limit` at once; stops taking new ones once `alive` says no. */
export const pooled = async <T>(items: readonly T[], limit: number, f: (item: T) => Promise<void>, alive: () => boolean = () => true) => {
  let next = 0;
  const worker = async () => {
    while (next < items.length && alive()) await f(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
};

/** The sheets whose headings are read: those in open folders first, each group in the order given. */
export const titleOrder = (paths: readonly string[], open: (dir: string) => boolean) => [
  ...paths.filter((p) => open(dirname(p))),
  ...paths.filter((p) => !open(dirname(p))),
];

/** Draws the window's frame without waiting for the tree, then waits for its first stage. */
export const openBeforeTree = async (load: () => Promise<void>, mount: () => void) => {
  const loaded = load();
  mount();
  await loaded;
};

/** What the loader reads and where it puts it. */
export type TreeLoad<S> = {
  /** The first stage: the lists of files and the projects' manifests. */
  read: () => Promise<S>;
  apply: (structure: S) => void;
  /** The sheets whose headings the second stage reads, in the order to read them. */
  titles: (structure: S) => string[];
  readTitle: (path: string) => Promise<string | null>;
  /** Keeps a heading (null: none); whether the row's name changed. */
  setTitle: (path: string, title: string | null) => boolean;
  /** The treeReloaded hooks. */
  reloaded: () => Promise<void>;
  /** Told when the hooks reject; the reload goes on (docs/adr/0281). */
  failed?: (error: unknown) => void;
  /** Drops the tree shown, when a workspace is opened. */
  forget: () => void;
  redraw: () => void;
};

/** idle: the tree is shown; waiting: a workspace is opening, nothing shown yet; loading: the mark is shown. */
export type TreeLoadState = "idle" | "waiting" | "loading";

export type TreeLoader = {
  /** Reads the tree again; resolves once the first stage is drawn. `opening`: a workspace was opened. */
  reload: (opening: boolean) => Promise<void>;
  state: () => TreeLoadState;
  /** Settles when the latest second stage ends. */
  titlesRead: () => Promise<void>;
};

/** How long a run of headings may wait before the tree is drawn again. */
const REDRAW_AFTER_MS = 16;

export const treeLoader = <S>(io: TreeLoad<S>): TreeLoader => {
  // every reading has a generation; a newer one makes the older one's results be dropped
  let generation = 0;
  let state: TreeLoadState = "idle";
  let mark: ReturnType<typeof setTimeout> | undefined;
  let titles = Promise.resolve();

  const readTitles = async (structure: S, current: () => boolean) => {
    let dirty = false;
    let pending: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      clearTimeout(pending);
      pending = undefined;
      if (dirty && current()) io.redraw();
      dirty = false;
    };
    await pooled(io.titles(structure), TITLE_READS, async (path) => {
      const title = await io.readTitle(path).catch(() => null);
      if (!current() || !io.setTitle(path, title)) return;
      dirty = true;
      pending ??= setTimeout(flush, REDRAW_AFTER_MS);
    }, current);
    flush();
  };

  const reload = async (opening: boolean) => {
    const mine = ++generation;
    const current = () => mine === generation;
    if (opening) {
      clearTimeout(mark);
      io.forget();
      state = "waiting";
      // "longer than 500 ms": a first stage that ends at 500 ms clears this first
      mark = setTimeout(() => {
        if (state !== "waiting") return;
        state = "loading";
        io.redraw();
      }, INDICATOR_AFTER_MS + 1);
      io.redraw();
    }
    const structure = await io.read();
    if (!current()) return;
    clearTimeout(mark);
    state = "idle";
    io.apply(structure);
    // the tree is drawn before the hooks run, so a slow hook does not hold it back (docs/adr/0281)
    io.redraw();
    await io.reloaded().catch((error) => io.failed?.(error));
    if (!current()) return;
    io.redraw();
    titles = readTitles(structure, current);
  };

  return { reload, state: () => state, titlesRead: () => titles };
};
