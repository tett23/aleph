import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { openBeforeTree, pooled, titleOrder, treeLoader, TITLE_READS, type TreeLoad } from "./tree-load.ts";

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

type Structure = { ws: string; sheets: string[] };

/** A loader whose reads wait for the test, recording what it draws and applies. */
const harness = () => {
  const reads: { ws: string; done: ReturnType<typeof deferred<Structure>> }[] = [];
  const titleReads = new Map<string, ReturnType<typeof deferred<string | null>>>();
  const log = { applied: [] as string[], titles: new Map<string, string | null>(), reloaded: 0, states: [] as string[], forgot: 0, events: [] as string[], failures: [] as unknown[] };
  let hook: () => Promise<void> = async () => {};
  let ws = "/a";
  const io: TreeLoad<Structure> = {
    read: () => {
      const done = deferred<Structure>();
      reads.push({ ws, done });
      return done.promise;
    },
    apply: (s) => void (log.applied.push(s.ws), log.events.push("apply")),
    titles: (s) => s.sheets,
    readTitle: (path) => {
      const d = deferred<string | null>();
      titleReads.set(path, d);
      return d.promise;
    },
    setTitle: (path, title) => {
      const changed = log.titles.get(path) !== title;
      log.titles.set(path, title);
      return changed;
    },
    reloaded: async () => {
      log.reloaded++;
      log.events.push("hooks");
      await hook();
      log.events.push("hooks-done");
    },
    failed: (error) => void log.failures.push(error),
    forget: () => void log.forgot++,
    redraw: () => void (log.states.push(loader.state()), log.events.push("redraw")),
  };
  const loader = treeLoader(io);
  return { loader, reads, titleReads, log, use: (next: string) => (ws = next), hooks: (f: () => Promise<void>) => (hook = f) };
};

test("ADR 0186 I2: an empty workspace is drawn at once, without the loading mark", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const h = harness();
    const loaded = h.loader.reload(true);
    h.reads[0].done.resolve({ ws: "/a", sheets: [] });
    await loaded;
    mock.timers.tick(1000);
    assert.equal(h.loader.state(), "idle");
    assert.ok(!h.log.states.includes("loading"));
    assert.deepEqual(h.log.applied, ["/a"]);
  } finally {
    mock.timers.reset();
  }
});

test("ADR 0186 I2: the first stage taking exactly 500 ms shows no loading mark", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const h = harness();
    const loaded = h.loader.reload(true);
    mock.timers.tick(500);
    assert.equal(h.loader.state(), "waiting");
    h.reads[0].done.resolve({ ws: "/a", sheets: [] });
    await loaded;
    mock.timers.tick(1000);
    assert.equal(h.loader.state(), "idle");
    assert.ok(!h.log.states.includes("loading"));
  } finally {
    mock.timers.reset();
  }
});

test("ADR 0186 I2: the first stage taking 501 ms shows the loading mark until it ends", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const h = harness();
    const loaded = h.loader.reload(true);
    mock.timers.tick(501);
    assert.equal(h.loader.state(), "loading");
    assert.equal(h.log.states.at(-1), "loading");
    h.reads[0].done.resolve({ ws: "/a", sheets: ["/a/1.gm"] });
    await loaded;
    assert.equal(h.loader.state(), "idle");
    assert.equal(h.log.states.at(-1), "idle");
    // the second stage shows no mark
    h.titleReads.get("/a/1.gm")!.resolve("一");
    await h.loader.titlesRead();
    assert.equal(h.loader.state(), "idle");
    assert.equal(h.log.titles.get("/a/1.gm"), "一");
  } finally {
    mock.timers.reset();
  }
});

test("ADR 0186 I2: opening another workspace drops the previous tree and follows the same rule", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const h = harness();
    const first = h.loader.reload(true);
    h.reads[0].done.resolve({ ws: "/a", sheets: [] });
    await first;
    h.use("/b");
    const second = h.loader.reload(true);
    assert.equal(h.log.forgot, 2);
    assert.equal(h.loader.state(), "waiting");
    mock.timers.tick(501);
    assert.equal(h.loader.state(), "loading");
    h.reads[1].done.resolve({ ws: "/b", sheets: [] });
    await second;
    assert.equal(h.loader.state(), "idle");
  } finally {
    mock.timers.reset();
  }
});

test("ADR 0186 I3: no more than 8 headings are read at once", async () => {
  let now = 0;
  let most = 0;
  const done: string[] = [];
  const sheets = Array.from({ length: 100 }, (_, i) => `/a/${i}.gm`);
  await pooled(sheets, TITLE_READS, async (path) => {
    now++;
    most = Math.max(most, now);
    await settle();
    done.push(path);
    now--;
  });
  assert.equal(TITLE_READS, 8);
  assert.equal(most, 8);
  assert.equal(done.length, 100);
});

test("ADR 0186 I3: the loader reads 100 headings at most 8 at once", async () => {
  const h = harness();
  const sheets = Array.from({ length: 100 }, (_, i) => `/a/${i}.gm`);
  const loaded = h.loader.reload(true);
  h.reads[0].done.resolve({ ws: "/a", sheets });
  await loaded;
  await settle();
  assert.equal(h.titleReads.size, 8);
  for (let i = 0; i < 100; i++) {
    const pending = [...h.titleReads.entries()].filter(([path]) => !h.log.titles.has(path));
    assert.ok(pending.length <= 8);
    if (!pending.length) break;
    pending[0][1].resolve(`t${i}`);
    await settle();
  }
  await h.loader.titlesRead();
  assert.equal(h.log.titles.size, 100);
});

// ADR 0186
test("headings in open folders are read first", () => {
  const open = new Set(["/w", "/w/p"]);
  assert.deepEqual(
    titleOrder(["/w/q/1.gm", "/w/p/1.gm", "/w/a.md", "/w/q/2.gm"], (dir) => open.has(dir)),
    ["/w/p/1.gm", "/w/a.md", "/w/q/1.gm", "/w/q/2.gm"],
  );
});

test("ADR 0186 I5: the first stage of the workspace left is not drawn", async () => {
  const h = harness();
  const first = h.loader.reload(true);
  h.use("/b");
  const second = h.loader.reload(true);
  h.reads[0].done.resolve({ ws: "/a", sheets: ["/a/1.gm"] });
  await first;
  assert.deepEqual(h.log.applied, []);
  h.reads[1].done.resolve({ ws: "/b", sheets: [] });
  await second;
  assert.deepEqual(h.log.applied, ["/b"]);
  assert.equal(h.titleReads.has("/a/1.gm"), false);
});

test("ADR 0186 I5: the headings of the workspace left are not drawn", async () => {
  const h = harness();
  const first = h.loader.reload(true);
  h.reads[0].done.resolve({ ws: "/a", sheets: ["/a/1.gm"] });
  await first;
  await settle();
  h.use("/b");
  const second = h.loader.reload(true);
  h.titleReads.get("/a/1.gm")!.resolve("一");
  h.reads[1].done.resolve({ ws: "/b", sheets: [] });
  await second;
  await h.loader.titlesRead();
  await settle();
  assert.equal(h.log.titles.has("/a/1.gm"), false);
});

test("ADR 0186 I6: treeReloaded runs once, after the first stage, and not again after the headings", async () => {
  const h = harness();
  const loaded = h.loader.reload(false);
  h.reads[0].done.resolve({ ws: "/a", sheets: ["/a/1.gm", "/a/2.md"] });
  await loaded;
  assert.equal(h.log.reloaded, 1);
  await settle();
  h.titleReads.get("/a/1.gm")!.resolve("一");
  h.titleReads.get("/a/2.md")!.resolve(null);
  await h.loader.titlesRead();
  assert.equal(h.log.reloaded, 1);
  assert.equal(h.log.titles.get("/a/1.gm"), "一");
  assert.equal(h.log.titles.get("/a/2.md"), null);
});

test("ADR 0186 I1: the window's frame is drawn before the tree has been read", async () => {
  const order: string[] = [];
  const tree = deferred<void>();
  const opened = openBeforeTree(
    () => tree.promise.then(() => void order.push("tree")),
    () => void order.push("frame"),
  );
  await settle();
  assert.deepEqual(order, ["frame"]);
  tree.resolve();
  await opened;
  assert.deepEqual(order, ["frame", "tree"]);
});

test("ADR 0281 I1, I4: with no hooks the tree is drawn after apply, and again after the hooks", async () => {
  const h = harness();
  const loaded = h.loader.reload(false);
  h.reads[0].done.resolve({ ws: "/a", sheets: [] });
  await loaded;
  assert.deepEqual(h.log.events, ["apply", "redraw", "hooks", "hooks-done", "redraw"]);
});

test("ADR 0281 I1: the tree is drawn once after apply while the hooks have not ended", async () => {
  const h = harness();
  const hooks = deferred<void>();
  h.hooks(() => hooks.promise);
  const loaded = h.loader.reload(false);
  h.reads[0].done.resolve({ ws: "/a", sheets: ["/a/1.gm"] });
  await settle();
  assert.deepEqual(h.log.events, ["apply", "redraw", "hooks"]);
  hooks.resolve();
  await loaded;
  assert.deepEqual(h.log.events, ["apply", "redraw", "hooks", "hooks-done", "redraw"]);
});

test("ADR 0281 I2: a hook that throws does not reject reload; the tree is drawn and the headings are read", async () => {
  const h = harness();
  const boom = new Error("boom");
  h.hooks(() => Promise.reject(boom));
  const loaded = h.loader.reload(false);
  h.reads[0].done.resolve({ ws: "/a", sheets: ["/a/1.gm"] });
  await loaded;
  assert.deepEqual(h.log.events.slice(0, 3), ["apply", "redraw", "hooks"]);
  assert.deepEqual(h.log.failures, [boom]);
  await settle();
  assert.equal(h.titleReads.has("/a/1.gm"), true);
});

test("ADR 0281 I3: a reload superseded during the first stage neither applies nor draws", async () => {
  const h = harness();
  const first = h.loader.reload(true);
  h.use("/b");
  const second = h.loader.reload(true);
  const before = h.log.events.length;
  h.reads[0].done.resolve({ ws: "/a", sheets: [] });
  await first;
  assert.deepEqual(h.log.events.slice(before), []);
  h.reads[1].done.resolve({ ws: "/b", sheets: [] });
  await second;
});

test("ADR 0281 I4: a reload superseded during the hooks does not draw after them", async () => {
  const h = harness();
  const hooks = deferred<void>();
  h.hooks(() => hooks.promise);
  const first = h.loader.reload(false);
  h.reads[0].done.resolve({ ws: "/a", sheets: ["/a/1.gm"] });
  await settle();
  h.hooks(async () => {});
  const second = h.loader.reload(false);
  const before = h.log.events.length;
  hooks.resolve();
  await first;
  assert.deepEqual(h.log.events.slice(before), ["hooks-done"]);
  assert.equal(h.titleReads.has("/a/1.gm"), false);
  h.reads[1].done.resolve({ ws: "/a", sheets: [] });
  await second;
});
