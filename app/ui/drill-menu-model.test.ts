import assert from "node:assert/strict";
import test from "node:test";
import { drillGroup, drillLevel, visibleDrillItems } from "./drill-menu-model.ts";
import { type DrillItem } from "./drill-menu-model.ts";
import { treeMenuItems } from "./tree-menu-model.ts";
import { readContextMenus } from "../toolbar-menus.ts";

const action = (id: string, disabled = false) => ({ id, label: id, disabled, run() {} });

test("ADR 0257 I1: empty groups and adjacent separators disappear, with disabled rows retained", () => {
  const available = action("available");
  const disabled = action("disabled", true);
  const group = drillGroup("files", "ファイル操作", ["-", disabled, "-", "-", available, "-"]);
  assert.deepEqual(visibleDrillItems(["-", drillGroup("empty", "空", [drillGroup("inner", "内", ["-"])]), "-", group, "-"]),
    [{ ...group, children: [disabled, "-", available] }]);
});

test("ADR 0257 I1: classifying a multi-file row preserves each action and its original target", () => {
  const calls: string[][] = [];
  const selected = ["/workspace/a.gm", "/workspace/b.gm"];
  const open = action("file:open");
  const menu = [open, action("file:copy", true), { id: "file:export", label: "書き出す", run: () => calls.push(selected) },
    action("unclassified.first"), action("unclassified.second")];
  const plugin = action("plugin:first");
  const classified = visibleDrillItems(treeMenuItems(menu, [plugin], false));
  const leaves = (rows: DrillItem[]): DrillItem[] => rows.flatMap(row =>
    row !== "-" && "children" in row ? row.children : [row]);
  assert.deepEqual(leaves(classified), [...menu, plugin]);
  assert.equal(classified[0], open);
  menu[2].run();
  assert.deepEqual(calls, [selected]);
});

test("ADR 0257 I2: a vanished level returns to the closest surviving parent", () => {
  const neighbor = action("neighbor");
  const root = [drillGroup("parent", "親", [neighbor])];
  const result = drillLevel(root, ["parent", "missing", "child"]);
  assert.deepEqual(result.path, ["parent"]);
  assert.deepEqual(result.items, [neighbor]);
});

test("ADR 0257 I3: isolated group responses leave the visible level in predetermined order", () => {
  const symbols = drillGroup("symbol", "シンボル", []);
  const edits = drillGroup("actions", "コードアクション", []);
  const custom = drillGroup("writer", "利用者", [action("custom")]);
  const root = [symbols, edits, custom];
  edits.children = [action("apply")];
  assert.equal(drillLevel(visibleDrillItems(root), ["writer"]).items[0], custom.children[0]);
  symbols.children = [action("definition")];
  assert.deepEqual(visibleDrillItems(root).map(row => row === "-" ? row : row.id), ["symbol", "actions", "writer"]);
});

test("ADR 0257 I4: nested settings round-trip in depth-first order, with one shared command limit", () => {
  const old = ["one.open", "-", "two.open"];
  assert.deepEqual(readContextMenus({ tabs: old }).tabs, old);
  const list = Array.from({ length: 19 }, (_, i) => `file.item${i}`);
  const input = { tree: [...list, { label: "  移動  ", items: [list[0], null, "plugin.unknown.action", "file.extra"] },
    { label: " ", items: ["other.valid"] }, { label: "broken", items: true }] };
  const cooked = { tree: [...list, { label: "移動", items: ["plugin.unknown.action"] }] };
  assert.deepEqual(readContextMenus(input), cooked);
  assert.deepEqual(readContextMenus(JSON.parse(JSON.stringify(cooked))), cooked);
  let nested: unknown = "file.open";
  for (let i = 0; i < 12000; i++) nested = { label: "group", items: [nested] };
  let result: any = readContextMenus({ tree: [nested] }).tree?.[0];
  for (let i = 0; i < 12000; i++) result = result.items[0];
  assert.equal(result, "file.open");
});
