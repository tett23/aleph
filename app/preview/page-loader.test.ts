import assert from "node:assert/strict";
import test from "node:test";
import { createPageLoader, gap, PREFETCH, RELEASE, wantedPages, type PageFrame } from "./page-loader.ts";

type FakeImage = { src: string; decoded: boolean; getAttribute: (name: string) => string | null; removeAttribute: (name: string) => void; decode: () => Promise<void> };

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const scene = (count: number, options: { fail?: (path: string) => boolean; undecodable?: (path: string) => boolean } = {}) => {
  const paths = Array.from({ length: count }, (_, i) => `/rendered/${i + 1}.png`);
  const live = new Set<string>();
  const revoked: string[] = [];
  let made = 0;
  const failed = new Set<number>();
  const frames: (PageFrame & { image: FakeImage })[] = paths.map((path, i) => {
    const image: FakeImage = {
      src: "",
      decoded: false,
      getAttribute: (name) => (name === "src" && image.src ? image.src : null),
      removeAttribute: (name) => { if (name === "src") { image.src = ""; image.decoded = false; } },
      decode: async () => {
        if (options.undecodable?.(path)) throw new Error(`cannot decode ${path}`);
        image.decoded = true;
      },
    };
    return { image, img: image, fail: () => failed.add(i) };
  });
  const loader = createPageLoader((i) => frames[i], paths, {
    load: async (path) => {
      if (options.fail?.(path)) throw new Error(`cannot read ${path}`);
      const url = `blob:${path}#${++made}`;
      live.add(url);
      return url;
    },
    revoke: (url) => { live.delete(url); revoked.push(url); },
  });
  const holding = () => frames.flatMap((f, i) => (f.image.src ? [i] : []));
  return { paths, frames, loader, live, revoked, failed, holding };
};

const range = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, i) => first + i);

test("ADR 0187 I1: the distance from the shown range is the number of pages between", () => {
  const shown = { first: 20, last: 22 };
  assert.equal(gap(21, shown), 0);
  assert.equal(gap(23, shown), 0);
  assert.equal(gap(19, shown), 0);
  assert.equal(gap(32, shown), 9);
  assert.equal(gap(33, shown), 10);
  assert.equal(gap(9, shown), 10);
  assert.equal(RELEASE, 10);
  assert.equal(PREFETCH, 2);
});

test("ADR 0187 I1: the shown range and two pages either side are wanted", () => {
  assert.deepEqual(wantedPages({ first: 0, last: 0 }, 1), [0]);
  assert.deepEqual(wantedPages({ first: 0, last: 1 }, 300), [0, 1, 2, 3]);
  assert.deepEqual(wantedPages({ first: 150, last: 151 }, 300), [148, 149, 150, 151, 152, 153]);
  assert.deepEqual(wantedPages({ first: 299, last: 299 }, 300), [297, 298, 299]);
  assert.deepEqual(wantedPages(null, 300), []);
});

test("ADR 0187 I3: a one-page manuscript reads that page and decodes it before the swap", async () => {
  const { loader, frames, holding } = scene(1);
  await loader.preload([0]);
  assert.deepEqual(holding(), [0]);
  assert.equal(frames[0].image.decoded, true);
});

test("ADR 0187 I1: the top of a 300-page manuscript reads only the first few pages", async () => {
  const { loader, holding, live } = scene(300);
  await loader.preload([0, 1]);
  assert.deepEqual(holding(), [0, 1]);
  loader.show([0, 1]);
  await settle();
  assert.deepEqual(holding(), [0, 1, 2, 3]);
  assert.equal(live.size, 4);
});

test("ADR 0187 I1: a page exactly 10 pages away has no blob URL; one 9 pages away keeps its URL", async () => {
  const { loader, holding } = scene(300);
  loader.show([20]);
  await settle();
  assert.deepEqual(holding(), range(18, 22));
  // 18 is 9 pages away from 28 (19..27 between): kept
  loader.show([28]);
  await settle();
  assert.ok(holding().includes(18));
  // 18 is 10 pages away from 29 (19..28 between): released
  loader.show([29]);
  await settle();
  assert.ok(!holding().includes(18));
  assert.ok(holding().includes(19));
});

test("ADR 0187 I1: scrolling a 300-page manuscript to the end releases the first pages", async () => {
  const { loader, holding, live, frames } = scene(300);
  await loader.preload([0]);
  loader.show([0]);
  for (let at = 0; at < 300; at += 1) {
    loader.show([at]);
    await settle();
    for (const i of holding()) assert.ok(gap(i, { first: at, last: at }) < RELEASE, `page ${i} kept at ${at}`);
  }
  assert.ok(holding().every((i) => i >= 289));
  assert.equal(live.size, holding().length);
  assert.ok(frames.slice(0, 280).every((f) => f.image.getAttribute("src") === null));
});

test("ADR 0187 I1: a page that finishes loading after it moved far away is released at once", async () => {
  let release: () => void = () => {};
  const slow = new Promise<void>((resolve) => { release = resolve; });
  const paths = Array.from({ length: 100 }, (_, i) => `/p/${i}.png`);
  const live = new Set<string>();
  const frames = paths.map(() => {
    const image = { src: "", getAttribute: (n: string) => (n === "src" && image.src ? image.src : null), removeAttribute: () => { image.src = ""; }, decode: async () => {} };
    return { img: image, fail: () => {} };
  });
  const loader = createPageLoader((i) => frames[i], paths, {
    load: async (path) => { if (path === "/p/0.png") await slow; live.add(path); return path; },
    revoke: (url) => live.delete(url),
  });
  loader.show([0]);
  loader.show([50]);
  release();
  await settle();
  await settle();
  assert.equal(frames[0].img.src, "");
  assert.ok(!live.has("/p/0.png"));
});

test("ADR 0187 I3: a page outside the range that fails after the swap is marked, the others stay", async () => {
  const { loader, failed, holding } = scene(10, { fail: (p) => p === "/rendered/3.png" });
  await loader.preload([0]);
  loader.show([0]);
  await settle();
  assert.deepEqual([...failed], [2]);
  assert.deepEqual(holding(), [0, 1]);
});

test("ADR 0187 I3: a shown page that cannot be read or decoded fails the preload and leaves nothing held", async () => {
  const unreadable = scene(10, { fail: (p) => p === "/rendered/2.png" });
  await assert.rejects(unreadable.loader.preload([0, 1]), /cannot read/);
  unreadable.loader.close();
  assert.equal(unreadable.live.size, 0);
  const undecodable = scene(10, { undecodable: (p) => p === "/rendered/1.png" });
  await assert.rejects(undecodable.loader.preload([0, 1]), /cannot decode/);
  undecodable.loader.close();
  assert.equal(undecodable.live.size, 0);
});

test("ADR 0187 I1: no page in view (a hidden pane) keeps the pages of the last view", async () => {
  const { loader, holding } = scene(300);
  loader.show([40]);
  await settle();
  loader.show([]);
  await settle();
  assert.deepEqual(holding(), range(38, 42));
});

test("ADR 0187 I1: closing releases every URL, including those still loading", async () => {
  const { loader, live } = scene(300);
  await loader.preload([0]);
  loader.show([0]);
  loader.close();
  await settle();
  assert.equal(live.size, 0);
});

test("ADR 0351 I5: a page that failed while it had no frame is remembered and not read again", async () => {
  let reads = 0;
  const loader = createPageLoader(() => null, ["/p/1.png"], { load: async () => { reads++; throw new Error("cannot read"); }, revoke: () => {} });
  loader.show([0]);
  await settle();
  assert.equal(loader.failed(0), true);
  loader.show([0]);
  await settle();
  assert.equal(reads, 1);
});

test("ADR 0351 I5: a page asked for again while it is read says once that it could not be", async () => {
  let said = 0;
  const image = { src: "", getAttribute: () => null, removeAttribute: () => {}, decode: async () => {} };
  const loader = createPageLoader(() => ({ img: image, fail: () => { said++; } }), ["/p/1.png"], { load: async () => { throw new Error("cannot read"); }, revoke: () => {} });
  loader.show([0]);
  loader.show([0]);
  await settle();
  assert.equal(said, 1);
});
