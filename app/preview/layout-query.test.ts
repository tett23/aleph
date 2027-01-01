// The jumps, the switch of the mode and the builds over a Rust whose answers come when a test says (docs/adr/0352).
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import type { Ctx } from "../ctx.ts";
import { buildMap, columnFirsts, indexOf, pageRuns, rectPt, touchingRuns, type LayoutMap } from "./layout-map-fixture.ts";
import type { LayoutIndex } from "./layout-map.ts";
import { previewDir, settled, startViews, wait, type FakeNode, type Views } from "./view-fixture.ts";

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
const NO_MAP = /^warning: warning\[A03252\]: このページには原稿との対応表がない/;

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
    open: async () => {}, toast: (text: string) => { toasts.push(text); }, notify: ({ message, level }: { message: string; level?: string }) => { toasts.push(`${level}: ${message}`); }, canvasCaret: undefined,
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
/** The scroll that shows the page `n` where a page was shown from its top: its line is as far down the pane as it was. */
const kept = (n: number) => topOf(n);
/** A switch scrolls to a whole pixel, and the sum of the frames before the page differs in its last bits by how it is added up. */
const near = (at: number | undefined, expected: number, message?: string) =>
  assert.ok(at !== undefined && Math.abs(at - expected) < 0.5 + 1e-6, `${message ?? "the scroll"}: ${at}, not ${expected}`);
const lineAt = rectPt(40, 526, 380, 538);
const three = (files: [string, number, number][]) => buildMap({ "a.gm": TEXT, "b.gm": TEXT }, files.map(([file, from, to]) => ({ runs: [{ file, from, to, rect: lineAt }] })));
const FINAL = three([["b.gm", 0, 4], ["a.gm", 0, 2], ["a.gm", 2, 4]]);
const GALLEY = three([["a.gm", 0, 2], ["b.gm", 0, 4], ["a.gm", 2, 4]]);

const openTables = async (galley: LayoutMap | null = GALLEY) => {
  const rust = startRust((pdf) => (pdf.includes("/galley") ? galley : FINAL));
  const paper = Array.from({ length: PAGES }, () => ({ media: A5, trim: A5 }));
  const book = await views.openBook(960, { dpi: 72, paper });
  views.papers.set(`${previewDir(book.project, { kind: "galley" })}/book.pdf`, paper);
  const { store } = book.ctx as unknown as { store: { get: () => Record<string, unknown>; dispatch: (a: { type: string; mode: string }) => void } };
  return { rust, book, state: store.get(), switchTo: (mode: string) => store.dispatch({ type: "composeMode", mode }) };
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
    near(writes.at(-1), kept(3), String(writes));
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
  near(writes.at(-1), scrollTo(1), String(writes));
});

// ---- the switch of the mode (docs/adr/0245) ----

/** 丙丁 on the first page, the sheet's first line on the last: neither is where the final pages have it. */
const APART = three([["a.gm", 2, 4], ["b.gm", 0, 4], ["a.gm", 0, 2]]);
/** The final pages with 丙丁, on their page 3, at the top, and what runs `golem` from now on. */
const openSwitch = async (galley: LayoutMap | null = APART) => {
  const opened = await openTables(galley);
  const writes = withFrames(opened.book.body);
  const pane = opened.book.body as unknown as { scrollTop: number };
  pane.scrollTop = topOf(3);
  const golem: string[] = [];
  const { build_page_preview: build } = views.commands;
  views.commands.build_page_preview = (a) => { golem.push(a.output.kind === "galley" ? "galley" : "final"); return build(a); };
  const settle = async () => { await settled(); await settled(); };
  return { ...opened, writes, pane, golem, settle, end: () => { views.commands.build_page_preview = build; } };
};
/** The button in the preview's head, and what the button over the editor does. */
const WAYS = [
  ["the preview's button", (o: Awaited<ReturnType<typeof openSwitch>>, mode: string) => o.book.click("compose-mode", mode)],
  ["the editor's button", (o: Awaited<ReturnType<typeof openSwitch>>, mode: string) => o.switchTo(mode)],
] as const;

for (const [way, to] of WAYS) {
  test(`ADR 0245 I1: ${way} draws the other mode's pages without another cause`, async () => {
    const o = await openSwitch();
    const shown = o.book.pages();
    to(o, "galley");
    await o.settle();
    assert.deepEqual(o.golem, ["galley"]);
    assert.notEqual(o.book.pages(), shown);
    assert.match(o.book.pages()!.dataset.generation, /^galley\//);
    to(o, "final");
    await o.settle();
    assert.deepEqual(o.golem, ["galley"], "the final pages are kept");
    assert.match(o.book.pages()!.dataset.generation, /^final\//);
    o.end();
  });

  test(`ADR 0245 A1: ${way} leaves the text of the middle in view, built or kept`, async () => {
    const o = await openSwitch();
    to(o, "galley");
    await o.settle();
    near(o.pane.scrollTop, kept(1), "not built yet");
    to(o, "final");
    await o.settle();
    near(o.pane.scrollTop, kept(3), "back to pages that are kept");
    to(o, "galley");
    await o.settle();
    near(o.pane.scrollTop, kept(1), "kept pages of the galley");
    o.end();
  });
}

test("ADR 0361 A2: switching back and forth does not move the text in the pane", async () => {
  const o = await openSwitch();
  // the web view cuts a scroll to a whole pixel
  const own = Object.getOwnPropertyDescriptor(o.pane, "scrollTop")!;
  Object.defineProperty(o.pane, "scrollTop", { ...own, set: (to: number) => { own.set!.call(o.pane, Math.trunc(to)); } });
  const apart = topOf(3) - topOf(1);
  const line = topOf(1) + 57 * (WIDTH / 420);
  for (const { from, there } of [
    ...[40, 40.3, 40.6].map((at) => ({ from: Math.trunc(topOf(3) + at), there: Math.round(Math.trunc(topOf(3) + at) - apart) })),
    // the closest line is above the pane: it is brought to the edge, and stays there
    { from: topOf(3) + 400, there: Math.round(line) },
  ]) {
    const back = Math.round(there + apart);
    o.pane.scrollTop = from;
    for (let n = 0; n < 3; n++) {
      o.switchTo("galley");
      await o.settle();
      assert.equal(o.pane.scrollTop, there, `galley ${n}`);
      o.switchTo("final");
      await o.settle();
      assert.equal(o.pane.scrollTop, back, `final ${n}`);
    }
  }
  o.end();
});

test("ADR 0245 A1: a switch taken back before the other pages come leaves the text in view", async () => {
  const o = await openSwitch();
  let end = () => {};
  views.state.held = new Promise((done) => { end = done; });
  o.switchTo("galley");
  await o.settle();
  o.switchTo("final");
  await o.settle();
  near(o.pane.scrollTop, kept(3));
  views.state.held = null;
  end();
  await o.settle();
  assert.match(o.book.pages()!.dataset.generation, /^final\//);
  near(o.pane.scrollTop, kept(3));
  o.end();
});

test("ADR 0245 A1: a scroll while the other mode is built is kept: its text is the one shown", async () => {
  const o = await openSwitch();
  let end = () => {};
  views.state.held = new Promise((done) => { end = done; });
  o.switchTo("galley");
  await o.settle();
  o.pane.scrollTop = topOf(1);
  views.state.held = null;
  end();
  await o.settle();
  near(o.pane.scrollTop, kept(2), "b.gm, on the second page of the galley");
  o.end();
});

test("ADR 0245 A1, ADR 0097 I3: a scroll after the other pages are in place is not written over", async () => {
  const o = await openSwitch();
  const { fonts } = (globalThis as unknown as { document: { fonts: { ready: Promise<void> } } }).document;
  const { ready } = fonts;
  let end = () => {};
  fonts.ready = new Promise((done) => { end = done; });
  o.switchTo("galley");
  await o.settle();
  near(o.pane.scrollTop, kept(1));
  o.pane.scrollTop = 777;
  end();
  fonts.ready = ready;
  await o.settle();
  assert.equal(o.pane.scrollTop, 777);
  o.end();
});

test("ADR 0245 A1: without a table of the other mode, its pages are shown from the start of the book", async () => {
  const o = await openSwitch(null);
  o.switchTo("galley");
  await o.settle();
  assert.match(o.book.pages()!.dataset.generation, /^galley\//);
  assert.equal(o.pane.scrollTop, 0);
  o.pane.scrollTop = 900;
  o.switchTo("final");
  await o.settle();
  near(o.pane.scrollTop, scrollTo(2), "the galley cannot tell its text: the sheet's first line");
  o.end();
});

test("ADR 0097 I1, ADR 0245 A1: pages built again after a switch keep the place read", async () => {
  const o = await openSwitch();
  o.switchTo("galley");
  await o.settle();
  o.pane.scrollTop = 1500;
  o.book.click("act", "build");
  await o.settle();
  assert.deepEqual(o.golem, ["galley", "galley"]);
  assert.equal(o.pane.scrollTop, 1500);
  o.end();
});

test("ADR 0238 I1, ADR 0245 A1: a sheet chosen while the other mode is built is shown from its first line", async () => {
  const chapters = views.commands.manifest_settings;
  views.commands.manifest_settings = () => ({ chapters: ["a.gm", "b.gm"], pdfOutputs: [] });
  const o = await openSwitch();
  let end = () => {};
  views.state.held = new Promise((done) => { end = done; });
  o.switchTo("galley");
  await o.settle();
  const { panes } = o.state as { panes: { tabs: { open: { path: string }[] }[] }[] };
  const [a] = panes[0].tabs[0].open;
  panes[0].tabs[0].open = [{ ...a, path: `${o.book.project}/b.gm` }];
  o.state.open = panes[0].tabs[0].open;
  o.book.ctx.refresh();
  views.state.held = null;
  end();
  await o.settle();
  near(o.pane.scrollTop, scrollTo(2));
  o.end();
  views.commands.manifest_settings = chapters;
});

// ---- the pages asked for again once the numbers are known (docs/adr/0372) ----

/** A sheet of provisional numbers in the pane, 丙丁 of its third page at the top, and what its server gives next. */
const openProvisional = async (before: LayoutMap, next: LayoutMap) => {
  const asked: { answer: (more?: object) => void }[] = [];
  const pdfs: string[] = [];
  const rust = startRust((pdf) => (pdf === pdfs[0] ? before : next));
  let refresh = (_: string) => {};
  views.commands.approved_sheet_fonts = () => [];
  const paper = Array.from({ length: PAGES }, () => ({ media: A5, trim: A5 }));
  const sheetServer = {
    supported: () => true,
    request: (_: string, params: { outputDir: string }) => new Promise((done) => {
      const pdf = `${params.outputDir}/sheet.pdf`;
      pdfs.push(pdf);
      views.papers.set(pdf, paper);
      const answer = (more: object = {}) => done({ kind: "built", pdf, layoutMap: "", firstPage: { physical: 1, shown: "1" }, numbers: "current", pageNumbers: "current", position: "current", ...more });
      asked.push({ answer });
      if (asked.length === 1) answer({ numbers: "provisional" });
    }),
    onRefresh: (listener: typeof refresh) => { refresh = listener; return () => {}; },
  };
  const ctx = { sheetServer, config: { dpi: 72, golemPath: "", rebuildOnSave: false } };
  const book = await views.openBook(960, { ctx, kept: { pageScopes: new Proxy({}, { get: () => "sheet", ownKeys: () => [] }) } });
  const writes = withFrames(book.body);
  const path = `${book.project}/a.gm`;
  return {
    rust, book, asked, writes, pane: book.body as unknown as { scrollTop: number },
    edit: (text: string) => {
      const s = (book.ctx.store as { get: () => { open: object[]; panes: { tabs: { open: object[] }[] }[] } }).get();
      const doc = { ...s.open[0], text };
      const panes = structuredClone(s.panes);
      panes[0].tabs[0].open = [doc];
      book.tell({ type: "edit", path, text }, { open: [doc], panes });
    },
    settle: async () => { refresh(book.project); await wait(50); },
  };
};
/** A line at the height `y` of an A5 page, in points from its top. */
const lineOf = (y: number) => rectPt(40, 583 - y, 380, 595 - y);
/** 丙丁 80 pt down the second page, and on the third once the numbers are longer. */
const SHORT = buildMap({ "a.gm": TEXT }, [{ runs: [{ file: "a.gm", from: 0, to: 2, rect: lineOf(57) }] }, { runs: [{ file: "a.gm", from: 2, to: 4, rect: lineOf(200) }] }, { runs: [] }]);
const LONG = buildMap({ "a.gm": TEXT }, [{ runs: [{ file: "a.gm", from: 0, to: 2, rect: lineOf(57) }] }, { runs: [] }, { runs: [{ file: "a.gm", from: 2, to: 4, rect: lineOf(40) }] }]);
const RATIO = WIDTH / 420;
/** The scroll that has a line of `y` pt of the page `n` 140 px down the pane. */
const middleAt = (n: number, y: number) => topOf(n) + y * RATIO - 140;

test("ADR 0372 I7: the text in the middle stays at its height when the numbers move it to the next page", async () => {
  const o = await openProvisional(SHORT, LONG);
  assert.deepEqual(o.rust.log.slice(-1), ["open"]);
  o.pane.scrollTop = middleAt(2, 200);
  const shown = o.book.pages();
  await o.settle();
  assert.equal(o.asked.length, 2);
  o.asked[1].answer();
  await settled();
  assert.notEqual(o.book.pages(), shown);
  assert.ok(Math.abs(o.pane.scrollTop - middleAt(3, 40)) <= 1, `${o.pane.scrollTop}, not ${middleAt(3, 40)}`);
  assert.equal(o.rust.open.size, 1, "the table of the pages that went is closed");
});

test("ADR 0372 I7: a scroll while the pages are drawn is kept: the text in the middle at the swap is the one that stays", async () => {
  const o = await openProvisional(SHORT, LONG);
  o.pane.scrollTop = 0;
  await o.settle();
  let end = () => {};
  views.state.images = new Promise((done) => { end = done; });
  o.asked[1].answer();
  await settled();
  o.pane.scrollTop = middleAt(2, 200);
  views.state.images = null;
  end();
  await settled();
  assert.ok(Math.abs(o.pane.scrollTop - middleAt(3, 40)) <= 1, `${o.pane.scrollTop}, not ${middleAt(3, 40)}`);
});

test("ADR 0372 I7: with only a figure in the middle, or the text gone or changed, the page at the top stays", async () => {
  // the middle of the pane is far below the line
  const figure = await openProvisional(SHORT, LONG);
  const at = Math.round(topOf(2) + 420 * RATIO);
  figure.pane.scrollTop = at;
  await figure.settle();
  figure.asked[1].answer();
  await settled();
  assert.equal(figure.pane.scrollTop, at);
  assert.equal(figure.rust.open.size, 1);

  const gone = await openProvisional(SHORT, buildMap({ "a.gm": TEXT }, [{ runs: [{ file: "a.gm", from: 0, to: 2, rect: lineOf(57) }] }, { runs: [] }, { runs: [] }]));
  gone.pane.scrollTop = middleAt(2, 200);
  const before = gone.pane.scrollTop;
  await gone.settle();
  gone.asked[1].answer();
  await settled();
  assert.equal(gone.pane.scrollTop, before);

  const written = await openProvisional(SHORT, LONG);
  written.pane.scrollTop = middleAt(2, 200);
  written.edit(`甲${TEXT}`);
  await written.settle();
  written.asked[1].answer();
  await settled();
  assert.equal(written.pane.scrollTop, before);
  assert.equal(written.rust.open.size, 1);
});

test("ADR 0372 I7: the pages asked for by the button keep the place as before", async () => {
  const o = await openProvisional(SHORT, LONG);
  const at = middleAt(2, 200);
  o.pane.scrollTop = at;
  o.book.click("act", "build");
  await wait(50);
  o.asked[1].answer();
  await settled();
  assert.equal(o.pane.scrollTop, at);
});
