// Sheet tabs in windows of their own (docs/adr/0196): the moved tab kept in the store, one window per sheet,
// moving and giving back without writing, saving after the changes sent, registering again after a reload,
// collecting the windows' texts before closing, and the windows' permissions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import type { At, Ctx } from "./ctx.ts";
import { createSheetClient, type SheetClient } from "./sheet-client.ts";
import { createSheetHost, type SheetHost } from "./sheet-host.ts";
import type { Diag } from "./editor/types.ts";
import type { LspQuery, ToMain, ToWindow } from "./sheet-messages.ts";
import { WAIT_MS } from "./sheet-messages.ts";
import { detachKind } from "./tab-window-model.ts";
import { allDocs, createStore, initialState, readTabs, reduce, windowOfPath, writeTabs, type Doc, type State, type Store, type Tab } from "./store.ts";

const doc = (path: string, text = "", saved = text): Doc => ({
  path, kind: path.split(".").pop()!, text, saved, project: "/w/p", workspace: "/w", grid: { chars: 38, lines: 16, vertical: true },
});
const base = { open: [], focus: 0, plot: null, preview: false, diff: false } satisfies Omit<Tab, "id">;
const tab = (id: number, extra: Partial<Tab> = {}): Tab => ({ ...base, id, ...extra });
const state = (panes: Tab[][], pane = 0): State =>
  reduce({ ...initialState(), workspace: "/w", seq: 100, panes: panes.map((tabs) => ({ tabs, active: 0 })), pane }, { type: "selectPane", pane });
const TOKEN = "0123456789abcdef0123456789abcdef";
const OTHER = "fedcba9876543210fedcba9876543210";

/** A clock moved by hand. */
const clock = () => {
  let now = 0;
  let next = 1;
  const timers = new Map<number, { at: number; f: () => void }>();
  return {
    timers: {
      set: (f: () => void, ms: number) => (timers.set(next, { at: now + ms, f }), next++),
      clear: (id: unknown) => void timers.delete(id as number),
    },
    advance(ms: number) {
      now += ms;
      for (const [id, t] of [...timers].sort((a, b) => a[1].at - b[1].at))
        if (t.at <= now) {
          timers.delete(id);
          t.f();
        }
    },
  };
};

type Harness = {
  store: Store;
  host: SheetHost;
  client: SheetClient;
  /** Messages on their way. */
  toMain: ToMain[];
  toWindow: ToWindow[];
  writes: string[];
  carets: (At | null)[];
  released: string[];
  closedPaths: string[];
  frozen: boolean[];
  /** The diagnostics the window put in its editors. */
  diags: { path: string; list: Diag[] }[];
  /** The settings the window was shown with: each PDF's project and the dpi. */
  fronts: { path: string; at?: At }[];
  shownWith: { projects: (string | null)[]; dpi: number }[];
  /** What the main window's LSP was asked. */
  asked: LspQuery[];
  deliver: () => Promise<void>;
  clock: ReturnType<typeof clock>;
};

type Lsp = { diagnostics?: (path: string, text: string) => Diag[] | null; answer?: (q: LspQuery) => unknown; dpi?: number };

const harness = (s: State, token = TOKEN, lsp: Lsp = {}): Harness => {
  const store = createStore(s);
  const toMain: ToMain[] = [];
  const toWindow: ToWindow[] = [];
  const writes: string[] = [];
  const carets: (At | null)[] = [];
  const released: string[] = [];
  const closedPaths: string[] = [];
  const frozen: boolean[] = [];
  const diags: { path: string; list: Diag[] }[] = [];
  const fronts: { path: string; at?: At }[] = [];
  const shownWith: { projects: (string | null)[]; dpi: number }[] = [];
  const asked: LspQuery[] = [];
  const c = clock();
  const host = createSheetHost({
    store,
    send: (t, m) => void (t === token && toWindow.push(m)),
    load: async (path) => doc(path, "on disk"),
    save: async (path) => {
      const d = allDocs(store.get()).find((x) => x.path === path)!;
      writes.push(`${path}:${d.text}`);
      store.dispatch({ type: "saved", path, text: d.text });
      return true;
    },
    timers: c.timers,
    caret: (at) => void carets.push(at),
    release: (t) => void released.push(t),
    dpi: () => lsp.dpi ?? 0,
    lsp: async (q) => (asked.push(q), (lsp.answer?.(q) ?? null) as never),
    diagnostics: (path, text) => lsp.diagnostics?.(path, text) ?? null,
  });
  const client = createSheetClient((m) => void toMain.push(m), {
    show: (docs, _focus, _caret, _vertical, dpi) => void shownWith.push({ projects: docs.map((x) => x.project), dpi }), apply: () => {}, renamed: () => {}, redraw: () => {}, front: (path, at) => void fronts.push({ path, at }),
    closed: (path) => void closedPaths.push(path), saved: () => {}, frozen: (on) => void frozen.push(on), empty: () => {},
    diagnostics: (path, list) => void diags.push({ path, list }),
  });
  const deliver = async () => {
    while (toMain.length || toWindow.length) {
      while (toWindow.length) client.receive(toWindow.shift()!);
      while (toMain.length) await host.receive(token, toMain.shift()!);
    }
  };
  return { store, host, client, toMain, toWindow, writes, carets, released, closedPaths, frozen, diags, shownWith, fronts, asked, deliver, clock: c };
};

/** A sheet tab moved to its window: the move begun, the window started, ready. */
const moved = async (h: Harness, id: number, token = TOKEN) => {
  h.host.begin(token, id);
  h.client.start();
  await h.deliver();
};

// ---- the store ----

test("ADR 0196 I11: a moved tab stays in the store, out of the tab row, and is edited, renamed and listed by allDocs", () => {
  let s = state([[tab(1, { open: [doc("/w/p/a.gm", "a")] }), tab(2, { open: [doc("/w/p/b.gm", "b")] })]]);
  s = reduce(s, { type: "markWindow", id: 1, token: TOKEN });
  assert.equal(s.panes[0].tabs.length, 2);
  assert.equal(s.panes[0].tabs[0].window, TOKEN);
  // the selection left the moved tab
  assert.equal(s.panes[0].active, 1);
  assert.equal(s.open[0].path, "/w/p/b.gm");
  assert.deepEqual(allDocs(s).map((d) => d.path), ["/w/p/a.gm", "/w/p/b.gm"]);
  s = reduce(s, { type: "edit", path: "/w/p/a.gm", text: "a2" });
  assert.equal(s.panes[0].tabs[0].open[0].text, "a2");
  s = reduce(s, { type: "rename", from: "/w/p/a.gm", to: "/w/p/c.gm" });
  assert.equal(s.panes[0].tabs[0].open[0].path, "/w/p/c.gm");
  assert.equal(windowOfPath(s, "/w/p/c.gm"), TOKEN);
  // it cannot be selected, cycled to or closed with ⌘W while hidden
  assert.equal(reduce(s, { type: "selectTab", pane: 0, index: 0 }), s);
  assert.equal(reduce(s, { type: "cycleTab", dir: 1 }), s);
});

test("ADR 0196 I11: a pane whose only tab moved shows nothing, and a sheet opened there goes to a new tab", () => {
  let s = state([[tab(1, { open: [doc("/w/p/a.gm")] })]]);
  s = reduce(s, { type: "markWindow", id: 1, token: TOKEN });
  assert.deepEqual(s.open, []);
  assert.equal(reduce(s, { type: "close" }), s);
  s = reduce(s, { type: "open", docs: [doc("/w/p/b.gm")] });
  assert.equal(s.panes[0].tabs.length, 2);
  assert.equal(s.panes[0].tabs[0].window, TOKEN);
  assert.equal(s.open[0].path, "/w/p/b.gm");
});

test("ADR 0196 I2: opening a moved sheet, alone or among chapters, does not open it in the main window", () => {
  const chapters = tab(1, { open: [doc("/w/p/1.gm"), doc("/w/p/2.gm")] });
  let s = state([[chapters, tab(2, { open: [doc("/w/p/b.gm")] })]]);
  s = reduce(s, { type: "markWindow", id: 1, token: TOKEN });
  assert.equal(windowOfPath(s, "/w/p/2.gm"), TOKEN);
  assert.equal(windowOfPath(s, "/w/p/b.gm"), null);
  assert.equal(reduce(s, { type: "open", docs: [doc("/w/p/2.gm")] }), s);
  assert.equal(reduce(s, { type: "open", docs: [doc("/w/p/1.gm"), doc("/w/p/2.gm")] }), s);
  assert.equal(reduce(s, { type: "focusDoc", path: "/w/p/1.gm" }), s);
  const destination = { sourceId: 9, sourcePane: 0, targetId: null, targetPane: 0 };
  assert.equal(reduce(s, { type: "openFromDiff", docs: [doc("/w/p/2.gm")], destination }), s);
});

test("ADR 0196 I2: the opening paths ask the sheet window first", () => {
  const docs = readFileSync(new URL("./docs.ts", import.meta.url), "utf8");
  assert.match(docs.slice(docs.indexOf("export const openPaths")), /showSheetWindow/);
  assert.match(docs.slice(docs.indexOf("export const openFromDiff")), /showSheetWindow/);
});

test("ADR 0239 I1: a diagnosed chapter in a sheet window receives the requested source coordinates", async () => {
  const { openPaths } = await import("./docs.ts");
  const first = "/w/p/one.gm", second = "/w/p/two.gm";
  const h = harness(state([[tab(1, { open: [doc(first), doc(second)] })]]));
  await moved(h, 1);
  const ctx = {
    view: { showSheetWindow: (path: string, at?: At) => { h.host.front(TOKEN, path, at); return true; } },
  } as Ctx;
  await openPaths(ctx, [second], { line: 12, col: 4 });
  await h.deliver();
  assert.deepEqual(h.fronts, [{ path: second, at: { line: 12, col: 4 } }]);
});

test("ADR 0196 I2: a moved tab is written with its window's mark, and without it when Aleph quits", () => {
  let s = state([[tab(1, { open: [doc("/w/p/a.gm")] }), tab(2, { open: [doc("/w/p/b.gm")] })]]);
  s = reduce(s, { type: "markWindow", id: 1, token: TOKEN });
  const kept = writeTabs(s);
  assert.deepEqual(kept.panes[0].tabs[0], { paths: ["/w/p/a.gm"], focus: 0, window: TOKEN });
  assert.deepEqual(writeTabs(s, true).panes[0].tabs[0], { paths: ["/w/p/a.gm"], focus: 0 });
  assert.deepEqual(readTabs(JSON.parse(JSON.stringify(kept)))?.panes[0].tabs[0], { paths: ["/w/p/a.gm"], focus: 0, window: TOKEN });
  // a mark that is not a token is not read
  assert.deepEqual(readTabs({ pane: 0, panes: [{ active: 0, tabs: [{ paths: ["/a"], focus: 0, window: "x" }] }] })?.panes[0].tabs[0], { paths: ["/a"], focus: 0 });
});

test("ADR 0196 I1: moving and giving back change neither the sheets nor their projects, which the LSP's documents follow", () => {
  const s0 = state([[tab(1, { open: [doc("/w/p/a.gm", "x")] }), tab(2, { open: [doc("/w/p/b.gm")] })]]);
  const s1 = reduce(s0, { type: "markWindow", id: 1, token: TOKEN });
  const s2 = reduce(s1, { type: "unmarkWindow", token: TOKEN });
  const key = (s: State) => allDocs(s).map((d) => `${d.path}:${d.project}:${d.text}`);
  assert.deepEqual(key(s1), key(s0));
  assert.deepEqual(key(s2), key(s0));
  assert.equal(s2.open[0].path, "/w/p/a.gm");
});

test("ADR 0196 I1: the sheet window starts no LSP client of its own", () => {
  for (const file of ["./sheet-window.ts", "./sheet-client.ts", "./sheet-host.ts"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(source, /lsp\/client|startClient/, file);
  }
});

// ---- moving, editing, saving, giving back ----

test("ADR 0196 I6: moving a tab with unsaved changes and giving it back writes nothing; the text stays", async () => {
  const h = harness(state([[tab(1, { open: [doc("/w/p/a.gm", "unsaved", "saved")] }), tab(2, { open: [doc("/w/p/b.gm")] })]]));
  await moved(h, 1);
  assert.equal(h.store.get().panes[0].tabs[0].window, TOKEN);
  h.client.giveBack({ line: 1, col: 3 });
  await h.deliver();
  assert.deepEqual(h.writes, []);
  const t = h.store.get().panes[0].tabs[0];
  assert.equal(t.window, undefined);
  assert.equal(t.open[0].text, "unsaved");
  assert.equal(h.store.get().open[0].path, "/w/p/a.gm");
  assert.deepEqual(h.carets, [{ line: 1, col: 3 }]);
  assert.deepEqual(h.released, [TOKEN]);
});

test("ADR 0196 I4, I6: an empty sheet moved, typed in and given back keeps the input and writes nothing", async () => {
  const h = harness(state([[tab(1, { open: [doc("/w/p/a.gm", "")] })]]));
  await moved(h, 1);
  h.client.input("/w/p/a.gm", "typed");
  await h.deliver();
  assert.equal(h.client.version("/w/p/a.gm"), 1);
  h.client.giveBack(null);
  await h.deliver();
  assert.deepEqual(h.writes, []);
  assert.equal(h.store.get().panes[0].tabs[0].open[0].text, "typed");
});

test("ADR 0196 I4: the window gives the tab back only once every change was accepted", async () => {
  const h = harness(state([[tab(1, { open: [doc("/w/p/a.gm", "a")] })]]));
  await moved(h, 1);
  h.client.input("/w/p/a.gm", "ab");
  h.client.giveBack(null);
  assert.deepEqual(h.toMain.map((m) => m.kind), ["changes"]);
  await h.deliver();
  assert.equal(h.store.get().panes[0].tabs[0].window, undefined);
  assert.equal(h.store.get().panes[0].tabs[0].open[0].text, "ab");
});

test("ADR 0196 I7: a save asked right after a change writes the text with that change, once, and answers", async () => {
  const h = harness(state([[tab(1, { open: [doc("/w/p/a.gm", "a")] })]]));
  await moved(h, 1);
  h.client.input("/w/p/a.gm", "ab");
  h.client.save("/w/p/a.gm");
  // the save waits for the change's answer
  assert.deepEqual(h.toMain.map((m) => m.kind), ["changes"]);
  await h.deliver();
  assert.deepEqual(h.writes, ["/w/p/a.gm:ab"]);
});

test("ADR 0196 I3, I4: a change made in the main window reaches the window, and both end equal", async () => {
  const h = harness(state([[tab(1, { open: [doc("/w/p/a.gm", "first\nsecond\n")] })]]));
  await moved(h, 1);
  h.client.input("/w/p/a.gm", "first!\nsecond\n");
  // a change outside, put in the store before the window's change arrives
  h.store.dispatch({ type: "edit", path: "/w/p/a.gm", text: "first\nSECOND\n" });
  await h.deliver();
  assert.equal(h.store.get().panes[0].tabs[0].open[0].text, "first!\nSECOND\n");
  assert.equal(h.client.text("/w/p/a.gm"), "first!\nSECOND\n");
});

test("ADR 0196 I5: a dialog's answer to a change outside keeps what the window typed while it waited", async () => {
  const h = harness(state([[tab(1, { open: [doc("/w/p/a.gm", "one\ntwo\n")] })]]));
  await moved(h, 1);
  const read = h.host.read("/w/p/a.gm");
  assert.ok(read);
  h.client.input("/w/p/a.gm", "one!\ntwo\n");
  await h.deliver();
  const text = read.finish("one\nTWO\n");
  h.store.dispatch({ type: "edit", path: "/w/p/a.gm", text });
  await h.deliver();
  assert.equal(h.store.get().panes[0].tabs[0].open[0].text, "one!\nTWO\n");
  assert.equal(h.client.text("/w/p/a.gm"), "one!\nTWO\n");
  assert.equal(h.host.read("/w/p/b.gm"), null);
});

test("ADR 0196 I11: a moved sheet renamed in the main window has the new path in its window", async () => {
  const h = harness(state([[tab(1, { open: [doc("/w/p/a.gm", "a")] })]]));
  await moved(h, 1);
  h.store.dispatch({ type: "rename", from: "/w/p/a.gm", to: "/w/p/z.gm" });
  await h.deliver();
  assert.deepEqual(h.client.paths(), ["/w/p/z.gm"]);
  h.client.input("/w/p/z.gm", "az");
  await h.deliver();
  assert.equal(h.store.get().panes[0].tabs[0].open[0].text, "az");
});

test("ADR 0196 I2: a moved sheet closed in the main window (its file went) is closed in its window", async () => {
  const h = harness(state([[tab(1, { open: [doc("/w/p/a.gm", "a")] }), tab(2, { open: [doc("/w/p/b.gm")] })]]));
  await moved(h, 1);
  h.store.dispatch({ type: "closeTab", pane: 0, index: 0 });
  await h.deliver();
  assert.deepEqual(h.closedPaths, ["/w/p/a.gm"]);
  assert.deepEqual(h.released, [TOKEN]);
});

// ---- the main window reloaded ----

test("ADR 0196 I2: a reloaded main window does not show a marked tab until its window registers, and shows it after a second", () => {
  const kept = { open: [doc("/w/p/a.gm", "a")], focus: 0, plot: null, window: TOKEN };
  const h = harness(initialState());
  h.store.dispatch({ type: "restoreTabs", panes: [{ tabs: [kept, { open: [doc("/w/p/b.gm")], focus: 0, plot: null }], active: 0 }], pane: 0 });
  assert.equal(h.store.get().open[0].path, "/w/p/b.gm");
  h.host.started();
  h.clock.advance(WAIT_MS - 1);
  assert.equal(h.store.get().panes[0].tabs[0].window, TOKEN);
  h.clock.advance(1);
  assert.equal(h.store.get().panes[0].tabs[0].window, undefined);
});

test("ADR 0196 I4, I9: after a reload the window registers again; its text is in the store, and input meanwhile follows", async () => {
  const h = harness(state([[tab(1, { open: [doc("/w/p/a.gm", "a", "a")] })]]));
  await moved(h, 1);
  h.client.input("/w/p/a.gm", "ab");
  // the main window goes away before it answers: its messages are lost
  h.toMain.length = 0;
  h.client.input("/w/p/a.gm", "abc");
  // a new main window with the tab restored, marked
  const again = harness(initialState());
  again.store.dispatch({ type: "restoreTabs", panes: [{ tabs: [{ open: [doc("/w/p/a.gm", "a", "a")], focus: 0, plot: null, window: TOKEN }], active: 0 }], pane: 0 });
  again.host.started();
  const client = h.client;
  const toMain: ToMain[] = [];
  const deliver = async () => {
    while (toMain.length || again.toWindow.length) {
      while (again.toWindow.length) client.receive(again.toWindow.shift()!);
      while (toMain.length) await again.host.receive(TOKEN, toMain.shift()!);
    }
  };
  // the window's messages now go to the new main window
  const send = h.toMain;
  client.mainStarted();
  toMain.push(...send.splice(0));
  // typed after the registration was sent, before it was taken
  client.input("/w/p/a.gm", "abcd");
  toMain.push(...send.splice(0));
  await deliver();
  toMain.push(...send.splice(0));
  await deliver();
  toMain.push(...send.splice(0));
  await deliver();
  const t = again.store.get().panes[0].tabs[0];
  assert.equal(t.window, TOKEN);
  assert.equal(t.open[0].text, "abcd");
  assert.equal(t.open[0].saved, "a");
  assert.equal(client.text("/w/p/a.gm"), "abcd");
  assert.equal(client.version("/w/p/a.gm"), 1);
  // the second passes: the registered tab stays marked
  again.clock.advance(WAIT_MS);
  assert.equal(again.store.get().panes[0].tabs[0].window, TOKEN);
});

test("ADR 0196 I9: a window registering a sheet the reloaded main window does not have gets a new marked tab, unsaved", async () => {
  const h = harness(state([[tab(2, { open: [doc("/w/p/b.gm")] })]]));
  await h.host.receive(OTHER, { kind: "register", gen: 5, docs: [{ path: "/w/p/n.gm", text: "typed" }], focus: 0 });
  const t = h.store.get().panes[0].tabs.find((x) => x.window === OTHER)!;
  assert.equal(t.open[0].text, "typed");
  assert.equal(t.open[0].saved, "on disk");
  assert.equal(h.store.get().open[0].path, "/w/p/b.gm");
});

// ---- closing and quitting ----

test("ADR 0196 I10: before closing, the windows' texts are in the store; a window that does not answer is left after a second", async () => {
  const h = harness(state([[tab(1, { open: [doc("/w/p/a.gm", "a")] })]]));
  await moved(h, 1);
  // a change typed but not yet sent when the main window asks
  h.client.input("/w/p/a.gm", "ab");
  h.client.input("/w/p/a.gm", "abc");
  let done = false;
  const collected = h.host.collect().then(() => void (done = true));
  await h.deliver();
  await collected;
  assert.ok(done);
  assert.equal(h.store.get().panes[0].tabs[0].open[0].text, "abc");
  assert.deepEqual(h.frozen, [true]);
  // called off: the window takes input again, and both sides go on from the same text
  h.host.cancelQuit();
  await h.deliver();
  h.client.input("/w/p/a.gm", "abcd");
  await h.deliver();
  assert.equal(h.store.get().panes[0].tabs[0].open[0].text, "abcd");
  assert.equal(h.client.text("/w/p/a.gm"), "abcd");
});

test("ADR 0196 I10: a window that does not answer is given up after a second, with the store's text kept", async () => {
  const h = harness(state([[tab(1, { open: [doc("/w/p/a.gm", "a")] })]]));
  await moved(h, 1);
  let done = false;
  const collected = h.host.collect().then(() => void (done = true));
  // the window does not answer
  h.toWindow.length = 0;
  await Promise.resolve();
  assert.equal(done, false);
  h.clock.advance(WAIT_MS);
  await collected;
  assert.ok(done);
  assert.equal(h.store.get().panes[0].tabs[0].open[0].text, "a");
});

test("ADR 0196 A1: tabs of text sheets, PDFs and images move to a sheet window; the diff and the font specimens to a tab window", () => {
  assert.equal(detachKind(tab(1, { open: [doc("/w/p/a.gm")] })), "sheet");
  assert.equal(detachKind(tab(2, { open: [doc("/w/p/1.gm"), doc("/w/p/2.md")] })), "sheet");
  assert.equal(detachKind(tab(3, { open: [doc("/w/p/i.png")] })), "sheet");
  assert.equal(detachKind(tab(4, { open: [doc("/w/p/x.pdf")] })), "sheet");
  assert.equal(detachKind(tab(5, { diff: true })), "diff");
  assert.equal(detachKind(tab(6, { fontSpecimen: { project: "/w/p", path: null } })), "font");
  assert.equal(detachKind(tab(7)), null);
});

test("ADR 0196 A1: a PDF's window gets its project folder and the dpi setting, and is drawn again when its file changes", async () => {
  const h = harness(state([[tab(1, { open: [doc("/w/p/x.pdf")] }), tab(2, { open: [doc("/w/p/b.gm")] })]]), TOKEN, { dpi: 144 });
  await moved(h, 1);
  assert.deepEqual(h.shownWith, [{ projects: ["/w/p"], dpi: 144 }]);
  h.host.redraw("/w/p/x.pdf");
  assert.deepEqual(h.toWindow, [{ kind: "redraw", path: "/w/p/x.pdf" }]);
});

// ---- the LSP ----

const items = [{ label: "見出し", apply: "見出し" }];

test("ADR 0196 I1: completion in a sheet window is asked of the main window's client, for the text both windows have", async () => {
  const h = harness(state([[tab(1, { open: [doc("/w/p/a.gm", "ab")] })]]), TOKEN, { answer: (q) => (q.op === "complete" ? { from: 2, items } : "説明") });
  await moved(h, 1);
  h.client.input("/w/p/a.gm", "abc");
  const asked = h.client.request("/w/p/a.gm", "complete", 3, true);
  // the request waits until the change before it was accepted
  assert.deepEqual(h.toMain.map((m) => m.kind), ["changes"]);
  await h.deliver();
  assert.deepEqual(await asked, { from: 2, items });
  assert.deepEqual(h.asked, [{ path: "/w/p/a.gm", kind: "gm", text: "abc", op: "complete", pos: 3, explicit: true }]);
  const hover = h.client.request("/w/p/a.gm", "hover", 1, false);
  await h.deliver();
  assert.equal(await hover, "説明");
});

test("ADR 0196 I1: an answer for a text the window changed since is dropped", async () => {
  const h = harness(state([[tab(1, { open: [doc("/w/p/a.gm", "ab")] })]]), TOKEN, { answer: () => ({ from: 0, items }) });
  await moved(h, 1);
  const asked = h.client.request("/w/p/a.gm", "complete", 2, false);
  h.client.input("/w/p/a.gm", "abX");
  await h.deliver();
  assert.equal(await asked, null);
  assert.equal(h.store.get().panes[0].tabs[0].open[0].text, "abX");
});

test("ADR 0196 I1: the main window sends a moved sheet's diagnostics, placed for the text the window shows", async () => {
  const list: Diag[] = [{ from: 1, to: 2, severity: "error", message: "誤り" }];
  const h = harness(state([[tab(1, { open: [doc("/w/p/a.gm", "abc")] })]]), TOKEN, { diagnostics: (_path, text) => (text === "abc" ? list : null) });
  await moved(h, 1);
  // sent once the window is ready
  assert.deepEqual(h.diags, [{ path: "/w/p/a.gm", list }]);
  // typed before the diagnostics arrive: they move with the input
  h.client.input("/w/p/a.gm", "Xabc");
  h.host.diagnosticsChanged("/w/p/a.gm");
  h.client.receive(h.toWindow.shift()!);
  assert.deepEqual(h.diags[1], { path: "/w/p/a.gm", list: [{ ...list[0], from: 2, to: 3 }] });
  // diagnostics of a sheet not moved are not sent
  h.host.diagnosticsChanged("/w/p/other.gm");
  assert.deepEqual(h.toWindow, []);
});

// ---- the permissions ----

test("ADR 0196 I8, ADR 0214 I1: the sheet windows get the same capabilities as the tab windows", () => {
  const dir = new URL("../src-tauri/capabilities/", import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  const caps = files.map((f) => JSON.parse(readFileSync(new URL(f, dir), "utf8")) as { windows: string[] });
  assert.ok(caps.some((c) => c.windows.includes("sheet-*")));
  assert.equal(caps.filter((c) => c.windows.includes("sheet-*")).length, 1);
  for (const c of caps) assert.equal(c.windows.includes("sheet-*"), c.windows.includes("tab-*"));
});
