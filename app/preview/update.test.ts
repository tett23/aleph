import assert from "node:assert/strict";
import test from "node:test";
import { createPreviewFeed, createPreviewUpdates, limitPosition, positionOf, previewKey, type PreviewTarget } from "./update.ts";

const target: PreviewTarget = { workspace: "/w", project: "/w/book", paths: ["/w/book/a.gm", "/w/book/b.gm"], mode: "plain", vertical: true };

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};

test("ADR 0097 I1, I2: positions clamp in logical coordinates and ordered targets have distinct keys", () => {
  assert.deepEqual(positionOf(-60, 31, true), { x: 60, y: 31 });
  assert.deepEqual(limitPosition({ x: 60, y: 31 }, { x: 19, y: 0 }), { x: 19, y: 0 });
  assert.notEqual(previewKey(target), previewKey({ ...target, paths: [...target.paths].reverse() }));
  assert.notEqual(previewKey(target), previewKey({ ...target, vertical: false }));
  assert.notEqual(previewKey(target), previewKey({ ...target, mode: "pages" }));
  assert.notEqual(previewKey(target), previewKey({ ...target, workspace: "/different" }));
  assert.notEqual(previewKey(target), previewKey({ ...target, project: "/different" }));
});

const view = (start?: (path: string, target: PreviewTarget) => { x: number; y: number } | null) => {
  let position = { x: 0, y: 0 };
  let max = { x: 500, y: 500 };
  let drawn = "";
  const failures: { error: unknown; empty: boolean }[] = [];
  const disposed: string[] = [];
  const updates = createPreviewUpdates({
    read: () => position,
    start,
    write: (desired) => position = limitPosition(desired, max),
    max: () => max,
    failed: (error, empty) => failures.push({ error, empty }),
  });
  const loaded = (name: string, dims = max, ready?: Promise<void>) => ({
    mount: () => { drawn = name; max = dims; position = { x: 0, y: 0 }; return ready; },
    dispose: () => disposed.push(name),
  });
  return {
    updates, loaded, failures, disposed, position: () => position, drawn: () => drawn,
    scroll: (x: number, y: number) => { position = { x, y }; updates.scrolled(); },
    max: (x: number, y: number) => { max = { x, y }; },
  };
};

test("ADR 0097 I1, I3: update samples just before mounting and waits for layout without undoing a later scroll", async () => {
  const v = view();
  await v.updates.request(target, 1, async () => v.loaded("old"));
  v.scroll(50, 55);
  const load = deferred<ReturnType<typeof v.loaded>>();
  const ready = deferred<void>();
  const pending = v.updates.request(target, 2, () => load.promise);
  v.scroll(400, 420);
  load.resolve(v.loaded("new", { x: 100, y: 110 }, ready.promise));
  await Promise.resolve();
  assert.deepEqual(v.position(), { x: 100, y: 110 });
  v.max(500, 500);
  ready.resolve();
  await pending;
  assert.deepEqual(v.position(), { x: 400, y: 420 });
  const late = deferred<void>();
  const next = v.updates.request(target, 3, async () => v.loaded("latest", { x: 100, y: 110 }, late.promise));
  await Promise.resolve();
  v.scroll(40, 65);
  v.max(500, 500);
  late.resolve();
  await next;
  assert.deepEqual(v.position(), { x: 40, y: 65 });
});

test("ADR 0097 I2, I4: stale and disposed work cannot mount, and current failures preserve good content", async () => {
  const v = view();
  await v.updates.request(target, 1, async () => { throw "first"; });
  assert.deepEqual(v.failures, [{ error: "first", empty: true }]);
  await v.updates.request(target, 2, async () => v.loaded("old"));
  v.scroll(100, 150);
  const stale = deferred<ReturnType<typeof v.loaded>>();
  const first = v.updates.request(target, 3, () => stale.promise);
  await v.updates.request(target, 4, async () => { throw "images"; });
  stale.resolve(v.loaded("stale"));
  await first;
  assert.equal(v.drawn(), "old");
  assert.deepEqual(v.position(), { x: 100, y: 150 });
  assert.deepEqual(v.failures.at(-1), { error: "images", empty: false });
  assert.deepEqual(v.disposed, ["stale"]);
  await v.updates.request(target, 3, async () => { throw new Error("older generation ran"); });
  const other = { ...target, paths: ["/other.gm"] };
  await v.updates.request(other, 5, async () => v.loaded("other"));
  assert.deepEqual(v.position(), { x: 0, y: 0 });
  const closing = deferred<ReturnType<typeof v.loaded>>();
  const pending = v.updates.request(other, 6, () => closing.promise);
  v.updates.close();
  closing.resolve(v.loaded("closed"));
  await pending;
  assert.equal(v.drawn(), "other");
  assert.deepEqual(v.disposed, ["stale", "old", "other", "closed"]);
});

test("ADR 0097 I2: preview events match their display and reject results for an earlier target", () => {
  const pages = { ...target, mode: "pages" } satisfies PreviewTarget;
  const reordered = { ...pages, paths: [...pages.paths].reverse() };
  const take = createPreviewFeed((t) => t.mode === "pages" && t.project === pages.project && t.workspace === pages.workspace);
  assert.equal(take(pages, 1, false), true);
  assert.equal(take({ ...reordered, workspace: "/elsewhere" }, 3, false), false);
  assert.equal(take(reordered, 2, false), true);
  assert.equal(take(pages, 1, true), false);
  assert.equal(take(pages, 2, true), false);
  assert.equal(take(reordered, 2, true), true);
  assert.equal(take(reordered, 2, true), false);
});

test("ADR 0097 I2, I3: target switches and hidden previews cancel delayed restoration", async () => {
  const v = view();
  await v.updates.request(target, 1, async () => v.loaded("old"));
  v.scroll(200, 210);
  const ready = deferred<void>();
  const pending = v.updates.request(target, 2, async () => v.loaded("narrow", { x: 100, y: 110 }, ready.promise));
  await Promise.resolve();
  v.updates.pause();
  v.max(500, 500);
  ready.resolve();
  await pending;
  assert.deepEqual(v.position(), { x: 100, y: 110 });
  const other = { ...target, vertical: false };
  v.updates.select(other, 3);
  await v.updates.request(target, 4, async () => v.loaded("back"));
  assert.deepEqual(v.position(), { x: 0, y: 0 });
});

const followTarget = (focusPath: string, vertical = true): PreviewTarget => ({
  ...target,
  paths: ["/w/book/a/chapter.gm", "/w/book/b/chapter.gm", "/w/book/c.gm"],
  focusPath,
  vertical,
});

test("ADR 0238 I1, I2: a full path selects its section once in each writing direction", async () => {
  for (const vertical of [true, false]) {
    const visits: string[] = [];
    const v = view((path, t) => {
      visits.push(path);
      const offset = path.includes("/b/") ? 300 : 100;
      return t.vertical ? { x: offset, y: 0 } : { x: 0, y: offset };
    });
    const a = followTarget("/w/book/a/chapter.gm", vertical);
    const b = followTarget("/w/book/b/chapter.gm", vertical);
    await v.updates.request(a, 1, async () => v.loaded("first"));
    assert.deepEqual(v.position(), vertical ? { x: 100, y: 0 } : { x: 0, y: 100 });
    assert.equal(v.updates.followDisplayed(b, 2), true);
    assert.deepEqual(v.position(), vertical ? { x: 300, y: 0 } : { x: 0, y: 300 });
    assert.equal(v.drawn(), "first");
    v.scroll(140, 160);
    await v.updates.request(b, 3, async () => v.loaded("save"));
    assert.deepEqual(v.position(), { x: 140, y: 160 });
    await v.updates.request({ ...b, mode: "pages" }, 4, async () => v.loaded("pages"));
    await v.updates.request(b, 5, async () => v.loaded("plain again"));
    // the pages follow the sheet too
    assert.deepEqual(visits, [a.focusPath, b.focusPath, b.focusPath, b.focusPath]);
    assert.deepEqual(v.position(), vertical ? { x: 300, y: 0 } : { x: 0, y: 300 });
  }
});

test("ADR 0238 I1, I2: the pages move to a sheet the table places, and keep the place read when no table does", async () => {
  const placed = new Map([["/w/book/b/chapter.gm", { x: 0, y: 900 }]]);
  const v = view((path, t) => t.mode === "pages" ? placed.get(path) ?? null : null);
  const pages = (path: string) => ({ ...followTarget(path, false), mode: "pages" as const });
  await v.updates.request(pages("/w/book/a/chapter.gm"), 1, async () => v.loaded("pages", { x: 0, y: 2000 }));
  assert.deepEqual(v.position(), { x: 0, y: 0 });
  v.scroll(0, 120);
  assert.equal(v.updates.followDisplayed(pages("/w/book/b/chapter.gm"), 2), true);
  assert.deepEqual(v.position(), { x: 0, y: 900 });
  // no table for c: the page read stays
  v.scroll(0, 950);
  assert.equal(v.updates.followDisplayed(pages("/w/book/c.gm"), 3), true);
  assert.deepEqual(v.position(), { x: 0, y: 950 });
  // a rebuild of the same pages keeps the place read
  await v.updates.request(pages("/w/book/c.gm"), 4, async () => v.loaded("rebuilt", { x: 0, y: 2000 }));
  assert.deepEqual(v.position(), { x: 0, y: 950 });
});

test("ADR 0238 I3: later layouts win, and scrolling before or after mounting cancels a pending jump", async () => {
  const visits: string[] = [];
  const v = view(path => {
    visits.push(path);
    return { x: path.endsWith("/c.gm") ? 300 : 100, y: 0 };
  });
  const a = followTarget("/w/book/a/chapter.gm");
  const b = followTarget("/w/book/b/chapter.gm");
  const c = followTarget("/w/book/c.gm");
  await v.updates.request(a, 1, async () => v.loaded("a"));
  const late = deferred<ReturnType<typeof v.loaded>>();
  const pending = v.updates.request(b, 2, () => late.promise);
  v.updates.select(c, 3);
  await v.updates.request(c, 4, async () => v.loaded("c"));
  late.resolve(v.loaded("stale"));
  await pending;
  assert.deepEqual(visits, [a.focusPath, c.focusPath]);
  assert.deepEqual(v.position(), { x: 300, y: 0 });

  v.updates.select(b, 5);
  v.scroll(190, 0);
  await v.updates.request(b, 6, async () => v.loaded("b"));
  assert.deepEqual(v.position(), { x: 190, y: 0 });
  const fonts = deferred<void>();
  const mounted = v.updates.request(a, 7, async () => v.loaded("new a", undefined, fonts.promise));
  await Promise.resolve();
  v.scroll(240, 0);
  fonts.resolve();
  await mounted;
  assert.deepEqual(v.position(), { x: 240, y: 0 });
  assert.deepEqual(visits, [a.focusPath, c.focusPath]);
});

test("ADR 0238 I3: a window feed rejects responses for another focus at the same generation", () => {
  const take = createPreviewFeed((t) => t.mode === "plain");
  const a = followTarget("/w/book/a/chapter.gm");
  const b = followTarget("/w/book/b/chapter.gm");
  assert.equal(take(a, 7, false), true);
  assert.equal(take(b, 7, true), false);
  assert.equal(take(b, 8, false), true);
  assert.equal(take(a, 7, true), false);
  assert.equal(take(b, 8, true), true);
});

test("ADR 0245 A1: the place that new content asks for wins over the place read and the sheet's start, until a scroll", async () => {
  const v = view(() => ({ x: 0, y: 300 }));
  const a = followTarget("/w/book/a/chapter.gm", false);
  const at = (name: string, y: number, ready?: Promise<void>) => ({ ...v.loaded(name, undefined, ready), place: () => ({ x: 0, y }) });
  await v.updates.request(a, 1, async () => at("first", 120));
  assert.deepEqual(v.position(), { x: 0, y: 120 });
  await v.updates.request(a, 2, async () => at("second", 480));
  assert.deepEqual(v.position(), { x: 0, y: 480 });
  const fonts = deferred<void>();
  const pending = v.updates.request(a, 3, async () => at("third", 60, fonts.promise));
  await Promise.resolve();
  v.scroll(0, 240);
  fonts.resolve();
  await pending;
  assert.deepEqual(v.position(), { x: 0, y: 240 });
  // the sheet chosen next is followed as before
  assert.equal(v.updates.followDisplayed(followTarget("/w/book/b/chapter.gm", false), 4), true);
  assert.deepEqual(v.position(), { x: 0, y: 300 });
});
