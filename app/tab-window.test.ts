// Moving a tab into a window of its own and back (docs/adr/0175): which tabs can move, one move per
// tab at a time, the source kept until the window is ready, and where a returned tab goes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { initialState, reduce, type Doc, type State, type Tab } from "./store.ts";
import { createTabMoves, detachKind, tabWindowLocation } from "./tab-window-model.ts";
import { createTabGuest, createTabHost, returnActions, tabStateOf, type TabHostDeps, type TabReturn, type TabState, type TabToMain, type TabToWindow } from "./tab-window-state.ts";
import type { SheetSnapshot } from "./difftab/snapshot.ts";
import { createSpecimenSamples, type SpecimenSample } from "./font-specimens.ts";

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

// ---- the permissions and the language server (docs/adr/0175 I5) ----

/** The Tauri permissions a window of `label` gets: its capabilities', with the app's sets of windows.toml spelled out. */
const permissionsOf = (label: string) => {
  const dir = new URL("../src-tauri/capabilities/", import.meta.url);
  const sets = new Map<string, string[]>();
  const toml = readFileSync(new URL("../src-tauri/permissions/windows.toml", import.meta.url), "utf8");
  for (const block of toml.split("[[set]]").slice(1)) {
    const id = block.match(/identifier\s*=\s*"([^"]+)"/)?.[1];
    const list = block.match(/permissions\s*=\s*\[([^\]]*)\]/)?.[1];
    if (id && list) sets.set(id, [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]));
  }
  const glob = (pattern: string) => new RegExp(`^${pattern.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
  const caps = readdirSync(dir).filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(new URL(f, dir), "utf8")) as { windows: string[]; permissions: string[] });
  return new Set(caps.filter((c) => c.windows.some((w) => glob(w).test(label)))
    .flatMap((c) => c.permissions.flatMap((name) => sets.get(name) ?? [name])));
};
const TAB_WINDOWS = [`tab-${"0123456789abcdef".repeat(2)}`, "tab-plot-1"];

test("ADR 0175 I5: a tab's window gets no IPC permission that the main window, where the tab was, lacks", () => {
  const main = permissionsOf("main");
  assert.ok(main.has("allow-read-text") && main.has("core:event:default"), "the main window's permissions are read");
  for (const label of TAB_WINDOWS) {
    const extra = [...permissionsOf(label)].filter((name) => !main.has(name));
    assert.deepEqual(extra, [], label);
  }
});

test("ADR 0175 I5: a tab's window can neither start, use nor stop a language server, so a project keeps its one", () => {
  for (const label of TAB_WINDOWS) {
    const own = permissionsOf(label);
    assert.ok(own.size > 0, `${label} has a capability`);
    for (const name of ["allow-lsp-start", "allow-lsp-send", "allow-lsp-stop"]) assert.equal(own.has(name), false, `${label}: ${name}`);
  }
  assert.equal(permissionsOf("main").has("allow-lsp-start"), true, "the main window keeps the project's language server");
  for (const file of ["./tab-window.ts", "./tab-window-views.ts", "./tab-window-state.ts", "./tab-window-model.ts"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(source, /lsp\/client|lsp\/mount|startClient|lspStart/, file);
  }
});

// ---- the diff and the font specimens (docs/adr/0196 差分とフォント見本のタブ) ----

/** A main window's host and a tab window's guest, with the messages between them held until delivered. */
const tabPair = (st: TabState, source: TabHostDeps["source"], watch: TabHostDeps["watch"] = () => () => {}) => {
  const toMain: TabToMain[] = [];
  const toWindow: TabToWindow[] = [];
  const drawn: TabState[] = [];
  const samples: SpecimenSample[] = [];
  const opened: string[] = [];
  const host = createTabHost({ state: st, send: (m) => void toWindow.push(m), watch, source, open: (path) => void opened.push(path), diff: async () => ({ issue: "unused" }) });
  const guest = createTabGuest((m) => void toMain.push(m), { draw: (x) => void drawn.push(x), sample: (x) => void samples.push(x), note: () => {} });
  const deliver = async () => {
    while (toMain.length || toWindow.length) {
      while (toWindow.length) guest.receive(toWindow.shift()!);
      while (toMain.length) await host.receive(toMain.shift()!);
    }
  };
  return { host, guest, drawn, samples, opened, deliver };
};

const giveBack = (s: State, r: TabReturn, at: { pane: number; index: number }) => returnActions(s, r, at).reduce(reduce, s);

test("ADR 0196 I12: a snapshot diff moved, replaced in its window and given back comes back replaced", async () => {
  const snapshot: SheetSnapshot = { path: "/w/p/a.gm", workspace: "/w", base: "one\n", text: "one\ntwo\n", runs: [], selected: [], line: 2 };
  const s = state([[tab(1, { diff: true, snapshot }), tab(2, { open: [doc("/w/p/a.gm", "one\nTWO\n")] })]]);
  const st = tabStateOf(s.panes[0].tabs[0], s.workspace);
  assert.deepEqual(st, { kind: "diff", workspace: "/w", snapshot });
  const p = tabPair(st!, async (path) => ({ base: "one\n", text: path === "/w/p/a.gm" ? "one\nTWO\n" : null }));
  p.guest.start();
  await p.deliver();
  assert.deepEqual(p.drawn, [st]);
  // the snapshot is replaced in the window, with the main window's text and base
  p.guest.reload();
  await p.deliver();
  const r = p.guest.current();
  assert.ok(r && r.kind === "diff" && r.snapshot);
  assert.equal(r.snapshot.text, "one\nTWO\n");
  assert.equal(r.snapshot.base, "one\n");
  assert.equal(r.snapshot.reloaded, true);
  const gone = reduce(s, { type: "detachTab", id: 1 });
  const returned = giveBack(gone, r, { pane: 0, index: 0 });
  assert.equal(returned.panes[0].tabs[0].diff, true);
  assert.deepEqual(returned.panes[0].tabs[0].snapshot, r.snapshot);
});

test("ADR 0196 I12: the workspace diff moved and given back keeps its workspace; its file links ask the main window", async () => {
  const s = state([[tab(1, { diff: true }), tab(2)]]);
  const st = tabStateOf(s.panes[0].tabs[0], "/w");
  assert.deepEqual(st, { kind: "diff", workspace: "/w" });
  const p = tabPair(st!, async () => ({ base: null, text: null }));
  p.guest.start();
  await p.deliver();
  p.guest.open("/w/p/a.gm");
  await p.deliver();
  assert.deepEqual(p.opened, ["/w/p/a.gm"]);
  const r = p.guest.current();
  assert.deepEqual(r, { kind: "diff", workspace: "/w" });
  const returned = giveBack(reduce(s, { type: "detachTab", id: 1 }), r!, { pane: 0, index: 0 });
  assert.equal(returned.panes[0].tabs[0].diff, true);
  assert.equal(returned.panes[0].tabs[0].snapshot, undefined);
  // a diff tab opened meanwhile is not doubled
  const twice = giveBack(s, r!, { pane: 0, index: 1 });
  assert.equal(twice.panes.flatMap((x) => x.tabs).filter((t) => t.diff).length, 1);
});

test("ADR 0196 I12: a font specimen moved gets the sample text again whenever it changes, and comes back the same font", async () => {
  const samples = createSpecimenSamples();
  samples.set("/w/p", { language: "ja", text: "いろは" });
  const font = { project: "/w/p", path: "fonts/a.otf" };
  const s = state([[tab(1, { fontSpecimen: font }), tab(2)]]);
  const st = tabStateOf(s.panes[0].tabs[0], s.workspace);
  assert.deepEqual(st, { kind: "font", font });
  const p = tabPair(st!, async () => ({ base: null, text: null }), (project, f) => samples.watch(project, f));
  p.guest.start();
  await p.deliver();
  assert.deepEqual(p.samples, [{ language: "ja", text: "いろは" }]);
  samples.set("/w/p", { language: "en", text: "fox" });
  await p.deliver();
  assert.deepEqual(p.samples.at(-1), { language: "en", text: "fox" });
  const r = p.guest.current();
  assert.deepEqual(r, { kind: "font", font });
  p.host.stop();
  samples.set("/w/p", { language: "en", text: "dog" });
  await p.deliver();
  assert.equal(p.samples.length, 2, "no sample after the window went");
  const returned = giveBack(reduce(s, { type: "detachTab", id: 1 }), r!, { pane: 0, index: 0 });
  assert.deepEqual(returned.panes[0].tabs[0].fontSpecimen, font);
  assert.equal(returned.panes[0].active, 0);
});
