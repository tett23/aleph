// Moving a tab into a window of its own and back (docs/adr/0175): which tabs can move, one move per
// tab at a time, the source kept until the window is ready, and where a returned tab goes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initialState, reduce, type Doc, type State, type Tab } from "./store.ts";
import { createTabMoves, detachKind, tabWindowLocation } from "./tab-window-model.ts";

const doc = (path: string, text = "", saved = text): Doc => ({
  path, kind: path.split(".").pop()!, text, saved, project: "/w/p", workspace: "/w", grid: { chars: 38, lines: 16, vertical: true },
});
const base = { open: [], focus: 0, plot: null, preview: false, diff: false } satisfies Omit<Tab, "id">;
const tab = (id: number, extra: Partial<Tab> = {}): Tab => ({ ...base, id, ...extra });
const state = (panes: Tab[][], pane = 0): State =>
  reduce({ ...initialState(), workspace: "/w", seq: 100, panes: panes.map((tabs) => ({ tabs, active: 0 })), pane }, { type: "selectPane", pane });

test("ADR 0175 I1: the library, the preview and a plot can move to a window of their own", () => {
  assert.equal(detachKind(tab(1, { library: true })), "library");
  assert.equal(detachKind(tab(2, { preview: true })), "preview");
  assert.equal(detachKind(tab(3, { plot: "/w/p" })), "plot");
});

test("ADR 0175 I1: the item is on the menu of a tab that can move, and acts on the tab right-clicked by its id", () => {
  const panes = readFileSync(new URL("./editor/panes.ts", import.meta.url), "utf8");
  const menu = panes.slice(panes.indexOf('root.addEventListener("contextmenu"'), panes.indexOf("const dragTab"));
  assert.match(menu, /別ウィンドウで開く/);
  assert.match(menu, /moveTabToWindow\?\.\(t\.id\)/);
});

test("ADR 0175 I1: a tab closed after the menu opened is not moved", () => {
  const s = state([[tab(1, { library: true }), tab(2, { preview: true })]]);
  assert.deepEqual(tabWindowLocation(s, 2), { pane: 0, index: 1 });
  const closed = reduce(s, { type: "closeTab", pane: 0, index: 1 });
  assert.equal(tabWindowLocation(closed, 2), null);
});

test("ADR 0175 I2: one move per tab at a time; another tab may move meanwhile", () => {
  const moves = createTabMoves();
  assert.equal(moves.begin(1, "a"), true);
  assert.equal(moves.begin(1, "b"), false);
  assert.equal(moves.begin(2, "c"), true);
  assert.equal(moves.moving(1), true);
  // a stale token changes nothing
  assert.equal(moves.mounted("zz"), null);
  assert.equal(moves.mounted("a"), 1);
  assert.equal(moves.mounted("a"), null, "mounted once");
  assert.equal(moves.closed("a"), 1);
  assert.equal(moves.moving(1), false);
  assert.equal(moves.begin(1, "d"), true);
});

test("ADR 0175 I2: a window that fails before it is ready leaves the tab where it was", () => {
  const moves = createTabMoves();
  moves.begin(1, "a");
  assert.equal(moves.abort("a"), 1);
  assert.equal(moves.moving(1), false);
  moves.begin(1, "b");
  moves.mounted("b");
  // once the window took the tab, a failure does not drop it: the tab comes back on close
  assert.equal(moves.abort("b"), null);
  assert.equal(moves.closed("b"), 1);
});

test("ADR 0175 I2, I3: the tab leaves only when the window is ready, and its sheets keep their text, order and focus", () => {
  const sheets = [doc("/w/p/a.gm", "編集中", "保存済み"), doc("/w/p/b.gm", "二")];
  const s = state([[tab(1, { open: sheets, focus: 1 }), tab(2, { preview: true })], [tab(3, { plot: "/w/p" })]], 0);
  const detached = reduce(s, { type: "detachTab", id: 2 });
  assert.deepEqual(detached.panes.map((p) => p.tabs.map((t) => t.id)), [[1], [3]]);
  const kept = detached.panes[0].tabs[0];
  assert.deepEqual(kept.open, sheets);
  assert.equal(kept.focus, 1);
  // a pane left empty stays, as a library window keeps it
  const empty = reduce(state([[tab(1)], [tab(3, { plot: "/w/p" })]], 1), { type: "detachTab", id: 3 });
  assert.equal(empty.panes.length, 2);
  assert.equal(empty.panes[1].tabs.length, 0);
  assert.equal(reduce(s, { type: "detachTab", id: 99 }), s);
});

test("ADR 0175 I4: a returned tab goes back to its pane and place", () => {
  const s = state([[tab(1), tab(2)], [tab(3)]], 0);
  const back = reduce(s, { type: "attachTab", tab: { ...base, preview: true }, at: { pane: 1, index: 0 } });
  assert.deepEqual(back.panes.map((p) => p.tabs.map((t) => t.preview)), [[false, false], [true, false]]);
  assert.equal(back.pane, 1);
  assert.equal(back.panes[1].active, 0);
});

test("ADR 0175 I4: when its pane is gone, a returned tab goes to the current pane", () => {
  const s = state([[tab(1), tab(2)]], 0);
  const back = reduce(s, { type: "attachTab", tab: { ...base, plot: "/w/p" }, at: { pane: 1, index: 3 } });
  assert.equal(back.panes.length, 1);
  assert.deepEqual(back.panes[0].tabs.map((t) => t.plot), [null, null, "/w/p"]);
  assert.equal(back.panes[0].active, 2);
});
