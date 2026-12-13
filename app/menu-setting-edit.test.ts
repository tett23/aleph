import assert from "node:assert/strict";
import test from "node:test";
import { dissolveMenuGroup, moveMenuSetting, replaceSettingLevel, settingLevel } from "./menu-setting-edit.ts";
import { readContextMenus } from "./toolbar-menus.ts";

test("ADR 0257 A2: a made, renamed, and populated group reopens and dissolves in place", () => {
  const made = ["file.first", { label: "項目", items: [] }, "file.last"];
  const into = moveMenuSetting(made, [], 0, [1], 0);
  assert.deepEqual(into?.path, [0]);
  const renamed = replaceSettingLevel(into!.items, [], [{ label: "確認", items: ["file.first"] }, "file.last"]);
  const restarted = readContextMenus(JSON.parse(JSON.stringify({ tabs: renamed }))).tabs!;
  assert.deepEqual(settingLevel(restarted, [0]), ["file.first"]);
  assert.deepEqual(dissolveMenuGroup(restarted, 0), ["file.first", "file.last"]);
});

test("ADR 0257 A2: moving between levels preserves all rows and refuses the item's descendants", () => {
  const root = [{ label: "親", items: ["file.child", { label: "子", items: ["file.inner"] }] }, "file.last"];
  assert.equal(moveMenuSetting(root, [], 0, [0], 0), undefined);
  assert.equal(moveMenuSetting(root, [], 0, [0, 1], 1), undefined);
  assert.deepEqual(moveMenuSetting(root, [0], 1, [], 1)?.items, [
    { label: "親", items: ["file.child"] }, { label: "子", items: ["file.inner"] }, "file.last",
  ]);
});
