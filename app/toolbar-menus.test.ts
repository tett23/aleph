// The toolbar's and the context menus' items chosen by the writer (docs/adr/0199):
// reading config.json, the toolbar's items from the list and the state, the menus'
// section, the settings' rows and the one reordering shared by keys and drags.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Command } from "./commands.ts";
import { defaults, normalize } from "./config.ts";
import {
  addCandidates, canAdd, DEFAULT_TOOLBAR, dropIndex, insertSeparator, moveItem, pickOf, readContextMenus, readToolbar,
  sectionCommands, settingsRows, tidySeparators, toolbarEntries, withSection, type ToolbarEntry,
} from "./toolbar-menus.ts";

const st = {} as never;
const cmd = (id: string, extra: Partial<Command> = {}): Command => ({ id, label: id, when: () => true, run: () => {}, ...extra });
const ids = (entries: ToolbarEntry[]) => entries.map((e) => (e === "-" ? "-" : e.kind === "builtin" ? e.id : e.command.id));
const all = () => true;
const many = (n: number, prefix = "a.c") => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);

test("ADR 0199 I1: without toolbar the seven built-in items show in the order of before", () => {
  assert.equal(normalize({}).toolbar, undefined);
  assert.deepEqual(defaults().toolbar, undefined);
  assert.deepEqual(ids(toolbarEntries(undefined, all, [], st)), [
    "toolbar.sidebar", "toolbar.orientation", "toolbar.title", "toolbar.preview", "toolbar.build", "toolbar.moreActions", "toolbar.rightSidebar",
  ]);
  assert.deepEqual(DEFAULT_TOOLBAR, ids(toolbarEntries(undefined, all, [], st)));
});

test("ADR 0199 I1: without toolbar a built-in item shows under the condition it had", () => {
  const shows = (id: string) => !["toolbar.orientation", "toolbar.build"].includes(id);
  assert.deepEqual(ids(toolbarEntries(undefined, shows, [], st)), ["toolbar.sidebar", "toolbar.title", "toolbar.preview", "toolbar.moreActions", "toolbar.rightSidebar"]);
});

test("ADR 0199 I2, I3: a toolbar of the title only shows the title only", () => {
  const list = readToolbar(["toolbar.title"]);
  assert.deepEqual(list, ["toolbar.title"]);
  assert.deepEqual(ids(toolbarEntries(list, all, [], st)), ["toolbar.title"]);
});

test("ADR 0199 I3: a toolbar without the title gets it at its end", () => {
  assert.deepEqual(readToolbar(["toolbar.sidebar", "file.save"]), ["toolbar.sidebar", "file.save", "toolbar.title"]);
  assert.deepEqual(readToolbar([]), ["toolbar.title"]);
});

test("ADR 0199 I3, I6: of two titles the first is kept", () => {
  assert.deepEqual(readToolbar(["toolbar.title", "file.save", "toolbar.title"]), ["toolbar.title", "file.save"]);
});

test("ADR 0200 I1, I2: a toolbar of the title only, or the title and nineteen items, is read as it is", () => {
  assert.deepEqual(readToolbar(["toolbar.title"]), ["toolbar.title"]);
  assert.deepEqual(readToolbar(["toolbar.title", ...many(19)]), ["toolbar.title", ...many(19)]);
});

test("ADR 0200 I1, I2: nineteen items without the title get the title, making twenty", () => {
  assert.deepEqual(readToolbar(many(19)), [...many(19), "toolbar.title"]);
});

test("ADR 0200 I1, I3: twenty items without the title get the title, and the twentieth goes", () => {
  assert.deepEqual(readToolbar(many(20)), [...many(19), "toolbar.title"]);
});

test("ADR 0200 I1, I3: the title first with twenty items drops the twentieth", () => {
  assert.deepEqual(readToolbar(["toolbar.title", ...many(20)]), ["toolbar.title", ...many(19)]);
});

test("ADR 0200 I1, I3: twenty-five items and the title last keep the first nineteen and the title", () => {
  assert.deepEqual(readToolbar([...many(25), "toolbar.title"]), [...many(19), "toolbar.title"]);
});

test("ADR 0200 I1, I3: twenty items with the title at the twenty-first keep the first nineteen and the title", () => {
  assert.deepEqual(readToolbar([...many(20), "toolbar.title"]), [...many(19), "toolbar.title"]);
});

test("ADR 0200 I1, I3: separators are all kept while the twentieth item goes", () => {
  const raw = ["toolbar.title", ...many(5), "-", ...many(5, "b.c"), "-", ...many(5, "c.c"), "-", ...many(5, "d.c")];
  assert.deepEqual(readToolbar(raw), ["toolbar.title", ...many(5), "-", ...many(5, "b.c"), "-", ...many(5, "c.c"), "-", ...many(4, "d.c")]);
});

test("ADR 0200 I1, I2: a repeated id is dropped first, and the rest is read as it is", () => {
  assert.deepEqual(readToolbar(["toolbar.title", ...many(19), "a.c1"]), ["toolbar.title", ...many(19)]);
});

test("ADR 0199 I6: an unknown toolbar. id is dropped", () => {
  assert.deepEqual(readToolbar(["toolbar.foo", "toolbar.sidebar", "toolbar.title"]), ["toolbar.sidebar", "toolbar.title"]);
});

test("ADR 0199 I6: non-strings, bad ids and repeated ids are dropped; separators may repeat", () => {
  assert.deepEqual(readToolbar([1, null, "Save", "file save", "-", "-", "file.save", "file.save", "toolbar.title"]), ["-", "-", "file.save", "toolbar.title"]);
  assert.equal(readToolbar("toolbar.title"), undefined);
  assert.equal(readToolbar({}), undefined);
  assert.equal(normalize({ toolbar: "x" }).toolbar, undefined);
});

test("ADR 0199 I6: contextMenus.editor drops toolbar.title", () => {
  assert.deepEqual(readContextMenus({ editor: ["toolbar.title", "bookmark.toggle", "toolbar.foo"] }), { editor: ["bookmark.toggle"] });
});

test("ADR 0199 I6: contextMenus.tree of twenty-one items drops the twenty-first", () => {
  const read = readContextMenus({ tree: ["-", ...many(21)] });
  assert.deepEqual(read.tree, ["-", ...many(20)]);
});

test("ADR 0199 I6: an unknown place, a value that is not a list, and a contextMenus that is not an object are dropped", () => {
  assert.deepEqual(readContextMenus({ ribbon: ["file.save"], tabs: "file.save", tree: ["file.save", "file.save"] }), { tree: ["file.save"] });
  assert.deepEqual(readContextMenus(["file.save"]), {});
  assert.deepEqual(readContextMenus(null), {});
  assert.deepEqual(normalize({}).contextMenus, {});
});

test("ADR 0199 I2: file.save added to toolbar shows at its place", () => {
  const save = cmd("file.save", { label: "保存", icon: "file" });
  const entries = toolbarEntries(readToolbar(["toolbar.sidebar", "file.save", "toolbar.title"]), all, [save], st);
  assert.deepEqual(ids(entries), ["toolbar.sidebar", "file.save", "toolbar.title"]);
  assert.deepEqual(entries[1], { kind: "command", command: save, enabled: true });
});

test("ADR 0199 I4: a command whose when is false is shown, not enabled", () => {
  const save = cmd("file.save", { when: () => false });
  assert.deepEqual(toolbarEntries(["file.save", "toolbar.title"], all, [save], st)[0], { kind: "command", command: save, enabled: false });
});

test("ADR 0199 I2, I7: a command that is not registered is not shown and stays in the saved list", () => {
  const list = readToolbar(["plugin.word-count.count", "toolbar.title"]);
  assert.deepEqual(ids(toolbarEntries(list, all, [], st)), ["toolbar.title"]);
  // a save and a read again keep it
  const saved = JSON.parse(JSON.stringify(normalize({ toolbar: list, contextMenus: { tabs: ["plugin.word-count.count"] } })));
  assert.deepEqual(saved.toolbar, ["plugin.word-count.count", "toolbar.title"]);
  assert.deepEqual(normalize(saved).contextMenus, { tabs: ["plugin.word-count.count"] });
  // registered again: shown again
  assert.deepEqual(ids(toolbarEntries(list, all, [cmd("plugin.word-count.count")], st)), ["plugin.word-count.count", "toolbar.title"]);
});

test("ADR 0199 I2: separators at the ends and next to a separator are not shown", () => {
  const save = cmd("file.save");
  assert.deepEqual(ids(toolbarEntries(readToolbar(["-", "toolbar.title", "-", "-", "file.save", "-"]), all, [save], st)), ["toolbar.title", "-", "file.save"]);
  assert.deepEqual(tidySeparators(["-", "-", "a", "-", "-", "b", "-"]), ["a", "-", "b"]);
  assert.deepEqual(tidySeparators(["-"]), []);
});

test("ADR 0199 I2: a separator whose neighbour does not show is not shown", () => {
  const list = ["toolbar.sidebar", "-", "toolbar.build", "-", "toolbar.title", "-", "plugin.gone.x"];
  const shows = (id: string) => id !== "toolbar.build";
  assert.deepEqual(ids(toolbarEntries(list, shows, [], st)), ["toolbar.sidebar", "-", "toolbar.title"]);
});

test("ADR 0199 I6: a list of twenty items keeps them all and cannot be added to", () => {
  const twenty = ["-", ...many(20), "-"];
  assert.deepEqual(readContextMenus({ editor: twenty }).editor, twenty);
  assert.equal(canAdd(twenty), false);
  assert.equal(canAdd(many(19)), true);
  const toolbar = readToolbar([...many(19), "toolbar.title"])!;
  assert.equal(toolbar.length, 20);
  assert.equal(canAdd(toolbar), false);
});

test("ADR 0199 I5: an empty contextMenus.editor gives no section and no separator", () => {
  const sync = [{ label: "切り取り", run: () => {} }];
  assert.deepEqual(sectionCommands(readContextMenus({ editor: [] }).editor, [cmd("bookmark.toggle")], st), []);
  assert.deepEqual(sectionCommands(undefined, [cmd("bookmark.toggle")], st), []);
  assert.deepEqual(withSection(sync, []), sync);
});

test("ADR 0199 I5: a contextMenus.tree whose commands are all unavailable gives no section and no separator", () => {
  const off = [cmd("a.one", { when: () => false }), cmd("a.two", { when: () => false })];
  assert.deepEqual(sectionCommands(["a.one", "-", "a.two"], off, st), []);
});

test("ADR 0199 I5: the section keeps the available commands in the list's order, after the items made when the menu opens", () => {
  const a = cmd("a.one"), b = cmd("a.two", { when: () => false }), c = cmd("a.three");
  const section = sectionCommands(["a.three", "-", "a.two", "-", "a.one", "plugin.gone.x"], [a, b, c], st);
  assert.deepEqual(section, [c, "-", a]);
  const sync = [{ label: "組み込み", run: () => {} }, { label: "プラグイン", run: () => {} }];
  const mine = [{ label: "a.three", run: () => {} }];
  assert.deepEqual(withSection(sync, mine), [...sync, "-", ...mine]);
  // no synchronous item: no separator before the section
  assert.deepEqual(withSection([], mine), mine);
});

test("ADR 0199 I5: an LSP item that comes later goes after the section", async () => {
  // a fake menu with its append, as the Canvas and the text editors have
  const shown: unknown[] = [];
  const fakeMenu = (items: unknown[]) => {
    shown.push(...items);
    return (more: unknown[]) => void shown.push(...more);
  };
  const lsp = Promise.resolve([{ label: "定義へ移動", run: () => {} }]);
  const sync = [{ label: "コピー", run: () => {} }, "-" as const, { label: "異体字", run: () => {} }];
  const section = [{ label: "ブックマーク", run: () => {} }];
  const append = fakeMenu(withSection(sync, section));
  await lsp.then((items) => append(["-", ...items]));
  const labels = shown.map((x) => (x === "-" ? "-" : (x as { label: string }).label));
  assert.deepEqual(labels, ["コピー", "-", "異体字", "-", "ブックマーク", "-", "定義へ移動"]);
});

test("ADR 0199 I8: moving an item one up with the keys equals dragging it one up", () => {
  const list = ["a", "-", "b", "c"];
  // ⌥↑ on the item at 2
  const byKey = moveItem(list, 2, 1);
  // a drag of the item at 2 dropped in the slot before the item at 1
  const byDrag = moveItem(list, 2, dropIndex(2, 1));
  assert.deepEqual(byKey, ["a", "b", "-", "c"]);
  assert.deepEqual(byDrag, byKey);
  // ⌥↓ and a drop past the next item
  assert.deepEqual(moveItem(list, 0, 1), moveItem(list, 0, dropIndex(0, 2)));
  assert.deepEqual(moveItem(list, 0, 1), ["-", "a", "b", "c"]);
  // out of range: unchanged
  assert.deepEqual(moveItem(list, 0, -1), list);
  assert.deepEqual(moveItem(list, 3, 4), list);
  assert.deepEqual(list, ["a", "-", "b", "c"]);
});

test("ADR 0199 I9: the toolbar's title row has no remove", () => {
  const rows = settingsRows(DEFAULT_TOOLBAR, [], "toolbar");
  assert.equal(rows.find((r) => r.id === "toolbar.title")?.removable, false);
  assert.ok(rows.filter((r) => r.id !== "toolbar.title").every((r) => r.removable));
  assert.equal(rows.find((r) => r.id === "toolbar.sidebar")?.label, "サイドバー");
});

// ADR 0199
test("the settings' rows name a command, a separator and a command that is not registered", () => {
  const rows = settingsRows(["file.save", "-", "plugin.gone.x"], [cmd("file.save", { label: "保存" })], "editor");
  assert.deepEqual(rows.map((r) => [r.id, r.label, r.registered]), [["file.save", "保存", true], ["-", "区切り", true], ["plugin.gone.x", "plugin.gone.x", false]]);
});

// ADR 0199
test("adding offers every command, available or not, and removed built-in items, but not what the list has", () => {
  const cs = [cmd("file.save", { label: "保存", when: () => false }), cmd("bookmark.toggle", { label: "ブックマーク" })];
  const toolbar = addCandidates(["toolbar.title", "toolbar.sidebar", "bookmark.toggle"], cs, "toolbar", "");
  assert.ok(toolbar.some((c) => c.id === "file.save"));
  assert.ok(toolbar.some((c) => c.id === "toolbar.build"));
  assert.ok(!toolbar.some((c) => ["toolbar.title", "toolbar.sidebar", "bookmark.toggle"].includes(c.id)));
  const menu = addCandidates([], cs, "tree", "");
  assert.deepEqual(menu.map((c) => c.id).sort(), ["bookmark.toggle", "file.save"]);
  // the palette's fuzzy match on the name or the id
  assert.deepEqual(addCandidates([], cs, "tree", "fsave").map((c) => c.id), ["file.save"]);
  assert.deepEqual(addCandidates([], cs, "tree", "ブクマ").map((c) => c.id), ["bookmark.toggle"]);
});

// ADR 0199
test("a separator goes after the focused item, or at the end", () => {
  assert.deepEqual(insertSeparator(["a", "b"], 0), ["a", "-", "b"]);
  assert.deepEqual(insertSeparator(["a", "b"], null), ["a", "b", "-"]);
});

const rowTarget = (tmPick?: string) => ({
  closest: (s: string) => (s === "[data-tm-pick]" ? { dataset: { tmPick } } : null),
});
const noRow = { closest: () => null };

test("ADR 0202 I1: 候補の行の中の要素を主ボタンで押すと、その行のコマンドの ID を返す", () => {
  assert.equal(pickOf(rowTarget("bookmark.toggle"), 0), "bookmark.toggle");
});

test("ADR 0202 I1: 候補の行そのものを主ボタンで押すと、その行の ID を返す", () => {
  const row = { dataset: { tmPick: "view.split" } as { tmPick?: string } };
  const self = { closest: (s: string) => (s === "[data-tm-pick]" ? row : null) };
  assert.equal(pickOf(self, 0), "view.split");
});

test("ADR 0202 I2: 中ボタンでは候補の行でも null を返す", () => {
  assert.equal(pickOf(rowTarget("bookmark.toggle"), 1), null);
});

test("ADR 0202 I2: 右ボタンでは候補の行でも null を返す", () => {
  assert.equal(pickOf(rowTarget("bookmark.toggle"), 2), null);
});

test("ADR 0202 I3: 一致する候補が無いときの li.empty では null を返す", () => {
  assert.equal(pickOf(noRow, 0), null);
});

test("ADR 0202 I3: 検索欄や並びの項目では null を返す", () => {
  assert.equal(pickOf(noRow, 0), null);
});

test("ADR 0202 I3: tmPick が空の文字列の行では null を返す", () => {
  assert.equal(pickOf(rowTarget(""), 0), null);
});

test("ADR 0202 I3: tmPick が未定義の行では null を返す", () => {
  assert.equal(pickOf(rowTarget(undefined), 0), null);
});
