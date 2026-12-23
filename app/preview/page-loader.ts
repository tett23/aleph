// Which page images of the page preview are held (docs/adr/0187): the pages in
// view and two either side are read; a page ten or more pages away from the
// view gives its blob URL back, and has no frame either (docs/adr/0351).

/** The pages read on either side of those in view. */
export const PREFETCH = 2;
/** The distance from the view (pages between) at which a page's image is given back. */
export const RELEASE = 10;

/** The first and last page in view, or null when none is. */
export type Shown = { first: number; last: number } | null;

export const shownOf = (indices: Iterable<number>): Shown => {
  const all = [...indices];
  return all.length ? { first: Math.min(...all), last: Math.max(...all) } : null;
};

/** The number of pages between page `i` and those in view; 0 inside the view. */
export const gap = (i: number, shown: { first: number; last: number }): number =>
  i < shown.first ? shown.first - i - 1 : i > shown.last ? i - shown.last - 1 : 0;

/** The pages whose images are read: those in view and PREFETCH either side. */
export const wantedPages = (shown: Shown, count: number): number[] => {
  if (!shown) return [];
  const first = Math.max(0, shown.first - PREFETCH);
  const last = Math.min(count - 1, shown.last + PREFETCH);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, k) => first + k);
};

type PageImage = {
  src: string;
  getAttribute(name: string): string | null;
  removeAttribute(name: string): void;
  decode(): Promise<void>;
};

/** A page's frame: its image, and how it says the image could not be read. */
export type PageFrame = { img: PageImage; fail: () => void };

export type PageSource = {
  /** A blob URL of the page's image. */
  load: (path: string) => Promise<string>;
  revoke: (url: string) => void;
};

/** `frameOf` gives the frame of a page, or null while the page has none (docs/adr/0351). */
export const createPageLoader = (frameOf: (page: number) => PageFrame | null, paths: string[], source: PageSource) => {
  const urls = new Map<number, string>();
  const loading = new Map<number, Promise<void>>();
  const failed = new Set<number>();
  let shown: Shown = null;
  let closed = false;

  const far = (i: number) => !shown || gap(i, shown) >= RELEASE;
  const release = (i: number) => {
    const url = urls.get(i);
    if (url === undefined) return;
    urls.delete(i);
    frameOf(i)?.img.removeAttribute("src");
    source.revoke(url);
  };
  const read = (i: number, keep: (i: number) => boolean) => {
    const have = loading.get(i);
    if (have) return have;
    const task = source.load(paths[i]).then((url) => {
      if (closed || !keep(i)) return source.revoke(url);
      urls.set(i, url);
      const frame = frameOf(i);
      if (frame) frame.img.src = url;
    }).finally(() => loading.delete(i));
    loading.set(i, task);
    return task;
  };

  return {
    /** Whether the page's image could not be read; a frame made again says so too. */
    failed: (i: number) => failed.has(i),
    /** Reads and decodes the pages in view before the swap; rejects when one of them cannot be. */
    preload: async (indices: number[]) => {
      shown = shownOf(indices);
      const results = await Promise.allSettled(indices.map(async (i) => {
        await read(i, () => true);
        await frameOf(i)?.img.decode();
      }));
      const failure = results.find((result) => result.status === "rejected");
      if (failure) throw failure.reason;
    },
    /**
     * The pages now in view: reads those wanted and gives back those far away.
     * No page in view (a hidden tab) changes nothing; the last view stands.
     */
    show: (indices: Iterable<number>) => {
      const next = shownOf(indices);
      if (closed || !next) return;
      shown = next;
      [...urls.keys()].filter(far).forEach(release);
      wantedPages(shown, paths.length)
        .filter((i) => !urls.has(i) && !failed.has(i))
        .forEach((i) => void read(i, (j) => !far(j)).catch(() => {
          if (closed || failed.has(i)) return;
          failed.add(i);
          frameOf(i)?.fail();
        }));
    },
    close: () => {
      closed = true;
      [...urls.keys()].forEach(release);
    },
  };
};
