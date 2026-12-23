// The jumps, the switch of the mode and the builds over a Rust whose answers come when a test says (docs/adr/0352).
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import type { Ctx } from "../ctx.ts";
import { buildMap, columnFirsts, indexOf, pageRuns, rectPt, touchingRuns, type LayoutMap } from "./layout-map-fixture.ts";
import type { LayoutIndex } from "./layout-map.ts";
import { settled, startViews, wait, type FakeNode, type Views } from "./view-fixture.ts";

let views: Views;
before(async () => { views = await startViews(); });
after(() => views.close());

type Ask = { id: number; page: number; file: string; start: number; end: number };
/** A Rust that keeps tables, and holds its answers while `held`. */
const startRust = (tableOf: (pdf: string) => LayoutMap | null) => {
  const open = new Map<number, LayoutMap>();
  const log: string[] = [];
  const waiting: (() => void)[] = [];
  let next = 0;
  const rust = { open, log, waiting, held: false, most: 0, keep: (map: LayoutMap) => { open.set(++next, map); rust.most = Math.max(rust.most, open.size); return indexOf(map, next); } };
  const answer = <T>(name: string, of: (map: LayoutMap, a: Ask) => T) => async (args: unknown) => {
    const a = args as Ask;
    log.push(name);
    if (rust.held) await new Promise<void>((done) => waiting.push(done));
    const map = open.get(a.id);
    return map ? of(map, a) : null;
  };
  Object.assign(views.commands, {
    layout_map_open: async (a: unknown): Promise<LayoutIndex | null> => {
      log.push("open");
      const map = tableOf((a as { pdf: string }).pdf);
      return map && rust.keep(map);
    },
    layout_map_page: answer("page", (map, { page }) => pageRuns(map, page)),
    layout_map_touching: answer("touching", (map, { file, start, end }) => touchingRuns(map, file, start, end)),
    layout_map_columns: answer("columns", (map, { file }) => columnFirsts(map, file)),
    layout_map_close: async (a: unknown) => {
      const { id } = a as { id: number | null };
      log.push(id === null ? "close all" : "close");
      if (id === null) open.clear();
      else open.delete(id);
    },
  });
  return rust;
};
/** Long enough for what does not wait for Rust; `until` waits for what must come. */
const tick = () => wait(30);
const until = async (done: () => boolean) => {
  for (let i = 0; !done(); i++) {
    assert.ok(i < 500, "it did not come");
    await wait(10);
  }
};

// ---- the jumps ----

const TEXT = "甲乙丙丁";
const page = (from: number) => ({ runs: [{ file: "a.gm", from, to: from + 1, rect: rectPt(40, 540, 52, 552) }, { file: "a.gm", from: from + 1, to: from + 2, rect: rectPt(60, 540, 72, 552) }] });
/** The first character on each page is at (46, 49) from the image's corner, the second at (66, 49). */
const FIRST = { x: 46, y: 49 };
const SECOND = { x: 66, y: 49 };
const MARGIN = { x: 5, y: 5 };
const NO_MAP = /原稿との対応表がありません/;

const startJumps = async () => {
  const sha = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(TEXT));
  const hex = [...new Uint8Array(sha)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const map = buildMap({ "a.gm": TEXT }, [page(0), page(2)], "a".repeat(64), { "manuscript:a.gm": hex });
  const rust = startRust(() => map);
  const { setLayout } = await views.load("/app/preview/page-link.ts");
  const { bindPageClicks, mountPageJumps, setShownPages } = await views.load("/app/preview/page-jump-mount.ts");
  const root = { dataset: { generation: "" } };
  const box = { left: 0, top: 0, right: 420, bottom: 595, width: 420, height: 595 };
  let onClick = (_: unknown) => {};
  const pane = {
    clientTop: 0, clientLeft: 0, clientWidth: 420, clientHeight: 300, getBoundingClientRect: () => box,
    querySelector: (selector: string) => (selector.endsWith(".pages") ? root : null),
    // the frames of both pages, all in place: a page's place is read from its frame then (docs/adr/0351)
    querySelectorAll: (selector: string) => (selector === ".pages figure[data-page]" ? [0, 1].map(() => ({ getBoundingClientRect: () => box })) : []),
    removeEventListener() {}, addEventListener: (_: string, f: (e: unknown) => void) => { onClick = f; },
  };
  const selected: [number, number][] = [];
  const scrolled: { x: number; y: number }[] = [];
  const toasts: string[] = [];
  let range = { from: 0, to: 0 };
  const doc = { path: "/j/a.gm", project: "/j", kind: "gm", workspace: "/", text: TEXT, saved: TEXT };
  const state = { open: [doc], focus: 0, pane: 0, panes: [{ active: 0, tabs: [{ id: 1, open: [doc], focus: 0, plot: null }] }] };
  const editor = { text: () => TEXT, range: () => range, select: (from: number, to: number) => { range = { from, to }; selected.push([from, to]); } };
  const ctx = {
    commands: [] as { id: string; run: (c: unknown) => void }[], store: { get: () => state }, editors: new Map([[doc.path, editor]]),
    open: async () => {}, toast: (text: string) => { toasts.push(text); }, canvasCaret: undefined,
  };
  mountPageJumps(ctx as unknown as Ctx);
  bindPageClicks(ctx, pane);
  /** The pages of a build: its table, its version, and its images when they are in place. */
  const show = (generation: number, images = true) => {
    setLayout("/j", { map: rust.keep(map), pagesJson: [] });
    setShownPages({ project: "/j", generation, dpi: 72, trimmed: false, pane, scrollTo: (at: { x: number; y: number }) => { scrolled.push(at); }, read: () => ({ x: 0, y: 0 }) });
    if (images) root.dataset.generation = `final/${generation}/false`;
  };
  const click = (at: { x: number; y: number }, onPage = 1) => {
    const img = { getBoundingClientRect: () => box, closest: () => figure };
    const figure = { dataset: { page: String(onPage - 1) }, querySelector: () => img };
    onClick({ target: { closest: () => figure }, clientX: at.x, clientY: at.y, altKey: true });
  };
  return {
    rust, root, selected, scrolled, toasts, show, click,
    caret: (from: number) => { range = { from, to: from }; },
    run: (id: string) => ctx.commands.find((c) => c.id === id)!.run(ctx),
    end: () => { setShownPages(null); setLayout("/j", undefined); },
  };
};

test("ADR 0352 I1: a click selects its source, and ページへ scrolls to the caret's run", async () => {
  const j = await startJumps();
  j.show(1);
  j.click(SECOND);
  await until(() => j.selected.length > 0);
  assert.deepEqual(j.selected, [[1, 2]]);
  j.caret(4);
  j.run("preview.toPage");
  await until(() => j.scrolled.length > 0);
  assert.equal(j.scrolled.length, 1);
  assert.deepEqual(j.rust.log, ["page", "touching"]);
  assert.deepEqual(j.toasts, []);
  j.end();
});

test("ADR 0352 I4: of two clicks only the later one moves, though the answer for the first comes last", async () => {
  const j = await startJumps();
  j.show(2);
  j.rust.held = true;
  j.click(FIRST);
  j.click(SECOND);
  await until(() => j.rust.waiting.length === 2);
  j.rust.waiting[1]();
  await until(() => j.selected.length > 0);
  assert.deepEqual(j.selected, [[1, 2]]);
  j.rust.waiting[0]();
  await tick();
  assert.deepEqual(j.selected, [[1, 2]]);
  assert.deepEqual(j.toasts, []);
  j.end();
});

test("ADR 0352 I4: a click after ページへ wins over its late answer, and the pages stay", async () => {
  const j = await startJumps();
  j.show(3);
  j.rust.held = true;
  j.run("preview.toPage");
  await until(() => j.rust.waiting.length === 1);
  j.click(SECOND);
  await until(() => j.rust.waiting.length === 2);
  j.rust.waiting[0]();
  await tick();
  j.rust.waiting[1]();
  await until(() => j.selected.length > 0);
  assert.deepEqual(j.scrolled, []);
  assert.deepEqual(j.selected, [[1, 2]]);
  j.end();
});

test("ADR 0352 I4, I6: an answer that comes after another build moves nothing, and the reason is that of no table", async () => {
  const j = await startJumps();
  for (const ask of [() => j.click(FIRST), () => j.run("preview.toPage")]) {
    j.show(4);
    j.rust.held = true;
    j.rust.waiting.length = 0;
    j.toasts.length = 0;
    ask();
    await until(() => j.rust.waiting.length === 1);
    j.show(5);
    j.rust.waiting[0]();
    await until(() => j.toasts.length > 0);
    assert.deepEqual([j.selected, j.scrolled], [[], []]);
    assert.equal(j.toasts.length, 1);
    assert.match(j.toasts[0], NO_MAP);
  }
  j.end();
});

test("ADR 0352 I4: runs that were read before the table closed move nothing when the pages are another version's", async () => {
  const j = await startJumps();
  for (const [name, ask] of [["layout_map_page", () => j.click(FIRST)], ["layout_map_touching", () => j.run("preview.toPage")]] as const) {
    j.show(6);
    const runs = pageRuns([...j.rust.open.values()][0], 1);
    let answer: (() => void) | null = null;
    views.commands[name] = () => new Promise((done) => { answer = () => done(runs); });
    ask();
    await until(() => answer !== null);
    j.show(7);
    answer!();
    await tick();
    assert.deepEqual([j.selected, j.scrolled, j.toasts], [[], [], []]);
  }
  j.end();
});

test("ADR 0352 I4: until the new images are in place, a click and ページへ ask nothing and move nothing", async () => {
  const j = await startJumps();
  j.show(8);
  j.show(9, false);
  j.click(FIRST);
  j.run("preview.toPage");
  await tick();
  assert.deepEqual([j.selected, j.scrolled, j.rust.log.filter((name) => name !== "close")], [[], [], []]);
  j.root.dataset.generation = "final/9/false";
  j.click(FIRST);
  await until(() => j.selected.length > 0);
  assert.deepEqual(j.selected, [[0, 1]]);
  j.end();
});

test("ADR 0352 I1: a click on a margin moves nothing and keeps the record that stops an echo", async () => {
  const j = await startJumps();
  j.show(10);
  j.click(FIRST);
  await until(() => j.selected.length > 0);
  assert.deepEqual(j.selected, [[0, 1]]);
  j.click(MARGIN);
  await tick();
  assert.deepEqual(j.selected, [[0, 1]]);
  // the selection that the click made is not sent back to the pages
  j.run("preview.toPage");
  await until(() => j.rust.log.at(-1) === "touching");
  await tick();
  assert.deepEqual(j.scrolled, []);
  j.run("preview.toPage");
  await until(() => j.scrolled.length > 0);
  assert.equal(j.scrolled.length, 1);
  j.end();
});

// ---- the paged editing ----

test("ADR 0352 I4: the columns asked for a text or a table that changed meanwhile are not shown", async () => {
  const map = buildMap({ "a.gm": TEXT }, [page(0), page(2)], "a".repeat(64), {
    "manuscript:a.gm": [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(TEXT)))].map((b) => b.toString(16).padStart(2, "0")).join(""),
  });
  const rust = startRust(() => map);
  const { setLayout } = await views.load("/app/preview/page-link.ts");
  const { mountPageBreaks } = await views.load("/app/editor/page-breaks-mount.ts");
  const { setUiState } = await views.load("/app/uistate.ts");
  setUiState({ get: (key: string, none: unknown) => (key === "pagedEdit" ? true : none), set() {} });
  const added: { children: { textContent?: string }[] }[] = [];
  const status = () => (added[0]?.children[0] as unknown as { children: { textContent: string; dataset: { state?: string } }[] })?.children[0];
  let revision = 1;
  const doc = { path: "/e/a.gm", project: "/e", kind: "gm", workspace: "/", text: TEXT, saved: TEXT };
  const state = { composeMode: "final", open: [doc], focus: 0, pane: 0, panes: [{ active: 0, tabs: [{ id: 1, open: [doc], focus: 0, plot: null }] }] };
  const editor = {
    text: () => TEXT, revision: () => revision, range: () => ({ from: 0, to: 0 }), composing: () => false, setLayer() {}, focus() {},
    container: { hidden: false, parentElement: { append: (el: (typeof added)[number]) => { added.push(el); } } },
  };
  const ctx = { store: { get: () => state, subscribe() {} }, editors: new Map([[doc.path, editor]]), editorPlugins: [] as ((d: unknown, c: unknown) => { attach: (e: unknown) => () => void })[], commands: [] };
  setLayout("/e", { map: rust.keep(map), pagesJson: [] });
  mountPageBreaks(ctx as unknown as Ctx);
  rust.held = true;
  const detach = ctx.editorPlugins[0](doc, ctx).attach(editor);
  await until(() => rust.waiting.length === 1);
  revision++;
  rust.waiting[0]();
  await tick();
  assert.equal(status()?.dataset.state, undefined, "the text changed");
  setLayout("/e", { map: rust.keep(map), pagesJson: [] });
  await until(() => rust.waiting.length === 2);
  setLayout("/e", { map: rust.keep(map), pagesJson: [] });
  await until(() => rust.waiting.length === 3);
  rust.waiting[1]();
  await tick();
  assert.equal(status()?.dataset.state, undefined, "the table changed");
  rust.waiting[2]();
  await until(() => status()?.dataset.state !== undefined);
  assert.equal(status().dataset.state, "current");
  detach();
  setLayout("/e", undefined);
});

// ---- the page preview ----

const PAGES = 3;
const A5: [number, number] = [148 / 25.4, 210 / 25.4];
// the frames that A5 pages have in a pane 960 px wide, below each other: 924 px across, cut to 1/64 px (docs/adr/0351)
const WIDTH = 924;
const HEIGHT = Math.floor((WIDTH * 210 / 148) * 64) / 64;
const topOf = (n: number) => 18 + (n - 1) * (HEIGHT + 26);
/** Gives the pane the measures of three pages and the frames in view, and notes each scroll. */
const withFrames = (body: FakeNode) => {
  const writes: number[] = [];
  let top = 0;
  const image = (n: number) => {
    const y = topOf(n + 1) - top;
    return { width: WIDTH, height: HEIGHT, left: 18, right: 18 + WIDTH, top: y, bottom: y + HEIGHT };
  };
  Object.assign(body, {
    clientHeight: 300, scrollHeight: topOf(PAGES + 1) + 18, scrollWidth: 960,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 960, bottom: 300, width: 960, height: 300 }),
    querySelectorAll: (selector: string) => (selector === "figure.page"
      ? Array.from({ length: PAGES }, (_, n) => ({ dataset: { page: String(n) }, querySelector: () => ({ getBoundingClientRect: () => image(n) }) })) : []),
  });
  Object.defineProperty(body, "scrollTop", { get: () => top, set: (y: number) => { top = y; writes.push(y); } });
  return writes;
};
/** The scroll that shows a line 57 pt down on the page `n` a third of the way down the pane. */
const scrollTo = (n: number) => topOf(n) + 57 * (WIDTH / 420) - 300 / 3;
const lineAt = rectPt(40, 526, 380, 538);
const three = (files: [string, number, number][]) => buildMap({ "a.gm": TEXT, "b.gm": TEXT }, files.map(([file, from, to]) => ({ runs: [{ file, from, to, rect: lineAt }] })));
const FINAL = three([["b.gm", 0, 4], ["a.gm", 0, 2], ["a.gm", 2, 4]]);
const GALLEY = three([["a.gm", 0, 2], ["b.gm", 0, 4], ["a.gm", 2, 4]]);

const openTables = async () => {
  const rust = startRust((pdf) => (pdf.includes("/galley") ? GALLEY : FINAL));
  views.commands.list_dir = ((list) => (a: Parameters<typeof list>[0]) => (a.path.endsWith("/build/galley") ? [`${a.path}/book.pdf`] : list(a)))(views.commands.list_dir);
  const paper = Array.from({ length: PAGES }, () => ({ media: A5, trim: A5 }));
  const book = await views.openBook(960, { dpi: 72, paper });
  views.papers.set(`${book.project}/build/galley/book.pdf`, paper);
  const store = (book.ctx as unknown as { store: { get: () => Record<string, unknown>; dispatch: (a: { type: string; mode: string }) => void } }).store;
  store.dispatch = ({ type, mode }) => { if (type === "composeMode") { store.get().composeMode = mode; book.ctx.refresh(); } };
  return { rust, book, state: store.get() };
};

test("ADR 0352 I5: a build that fails to draw, or that a newer one replaces, leaves only the table of the pages shown", async () => {
  const { rust, book } = await openTables();
  assert.deepEqual(rust.log.slice(0, 2), ["close all", "open"]);
  assert.deepEqual([...rust.open.keys()], [1]);
  const { tool } = views.commands;
  views.commands.tool = (a) => (a.name === "shem" ? { code: 1, stdout: "", stderr: "描けません" } : tool(a));
  for (let i = 0; i < 3; i++) {
    book.click("act", "build");
    await settled();
    assert.deepEqual([...rust.open.keys()], [1]);
  }
  views.commands.tool = tool;
  assert.equal(rust.log.filter((name) => name === "open").length, 4);

  let end = () => {};
  views.state.held = new Promise((done) => { end = done; });
  book.click("act", "build");
  await settled();
  assert.deepEqual([...rust.open.keys()], [1, 5]);
  book.click("act", "build");
  views.state.held = null;
  end();
  await settled();
  assert.deepEqual([...rust.open.keys()], [6]);
  assert.equal(rust.most, 2);
});

test("ADR 0352 I1, I5: a sheet closed and opened again is shown from its first line, by the table still open", async () => {
  const { rust, book, state } = await openTables();
  const writes = withFrames(book.body);
  const { panes, open } = state as { panes: { tabs: { open: unknown[] }[] }[]; open: unknown[] };
  const docs = open.slice();
  panes[0].tabs[0].open = [];
  state.open = [];
  book.ctx.refresh();
  await settled();
  panes[0].tabs[0].open = docs;
  state.open = docs;
  writes.length = 0;
  book.ctx.refresh();
  await settled();
  assert.equal(writes.at(-1), scrollTo(2));
  assert.deepEqual(rust.log, ["close all", "open"]);
});

for (const [when, first] of [["before", true], ["after", false]] as const) {
  test(`ADR 0352 I1: a switch of the mode keeps the text in the middle when its answer comes ${when} the new pages are ready`, async () => {
    const { rust, book } = await openTables();
    const writes = withFrames(book.body);
    // the last two characters are in the middle
    (book.body as unknown as { scrollTop: number }).scrollTop = topOf(3);
    const shown = book.pages();
    rust.held = !first;
    writes.length = 0;
    book.click("compose-mode", "galley");
    await settled();
    if (!first) {
      assert.deepEqual(rust.log.slice(-2), ["page", "open"], "the build does not wait for the answer");
      assert.equal(book.pages(), shown, "the pages wait for it");
      rust.held = false;
      rust.waiting.splice(0).forEach((answer) => answer());
      await settled();
    }
    assert.notEqual(book.pages(), shown);
    assert.ok(writes.includes(scrollTo(3)), String(writes));
  });
}

test("ADR 0352 I1: a switch of the mode without an answer shows the sheet's first line", async () => {
  const { book } = await openTables();
  const writes = withFrames(book.body);
  (book.body as unknown as { scrollTop: number }).scrollTop = topOf(3);
  views.commands.layout_map_page = () => null;
  writes.length = 0;
  book.click("compose-mode", "galley");
  await settled();
  assert.ok(writes.includes(Math.max(0, scrollTo(1))), String(writes));
  assert.ok(!writes.includes(scrollTo(3)), String(writes));
});
