import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { contextSelection, textContextItems } from "./ui/context-menu-model.ts";

test("ADR 0129 I1: the document-start handler suppresses native menus without stopping app handlers", () => {
  const document = new EventTarget();
  runInNewContext(readFileSync(new URL("./ui/suppress-context-menu.js", import.meta.url), "utf8"), { document });
  let handled = false;
  document.addEventListener("contextmenu", () => { handled = true; });
  assert.equal(document.dispatchEvent(new Event("contextmenu", { cancelable: true })), false);
  assert.ok(handled);
});

test("ADR 0129 I2: a secondary press preserves either selection direction inside its range", () => {
  const selection = { anchor: 8, head: 3 };
  assert.deepEqual(contextSelection(selection, 5), selection);
  assert.deepEqual(contextSelection(selection, 10), { anchor: 10, head: 10 });
  assert.deepEqual(contextSelection(selection, null), selection);
});

test("ADR 0129 I3: read-only text offers copy only when selected", () => {
  assert.deepEqual(textContextItems({ selected: true, editable: false, selectAll: false }), ["copy"]);
  assert.deepEqual(textContextItems({ selected: false, editable: false, selectAll: false }), []);
  assert.deepEqual(textContextItems({ selected: false, editable: true, selectAll: true }), ["paste", "selectAll"]);
  assert.deepEqual(textContextItems({ selected: true, editable: true, selectAll: true }), ["cut", "copy", "paste", "selectAll"]);
});

test("ADR 0129 I3: LSP candidates carry only valid edits for the current document and version", async () => {
  const { contextEdits } = await import("./lsp/context-actions.ts");
  const uri = "file:///w/chapter.gm";
  const edits = [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } }, newText: "[ruby さみだれ: 五月雨]" }];
  assert.deepEqual(contextEdits([{ title: "グループルビ", edit: { changes: { [uri]: edits } } }], "/w/chapter.gm", "五月雨", 2),
    [{ label: "グループルビ", changes: [{ from: 0, to: 3, insert: "[ruby さみだれ: 五月雨]" }] }]);
  assert.deepEqual(contextEdits([
    { title: "変更", edit: { changes: { "file:///w/other.gm": edits } } },
    { title: "古い変更", edit: { documentChanges: [{ textDocument: { uri, version: 1 }, edits }] } },
    { title: "コマンド", command: { command: "execute" } },
  ], "/w/chapter.gm", "五月雨", 2), []);
});

test("ADR 0129 I4: opening a sheet from its menu targets the other pane", async () => {
  const { reduce, initialState } = await import("./store.ts");
  const doc = (path: string) => ({
    path, workspace: "/w", kind: "gm", text: "", saved: "", project: null, grid: { chars: 38, lines: 16, vertical: false },
  });
  const first = doc("/w/first.gm");
  const next = doc("/w/next.gm");
  const initial = reduce(initialState(), { type: "open", docs: [first] });
  const split = reduce(initial, { type: "open", docs: [next], otherPane: true });
  assert.deepEqual(split.panes.map(pane => pane.tabs.map(tab => tab.open[0]?.path)), [[first.path], [next.path]]);
  assert.equal(split.pane, 1);
});

test("the context-menu shortcut preserves the current caret or selection", async () => {
  const { isContextMenuKey } = await import("./ui/context-menu-model.ts");
  const key = (key: string, shiftKey = false) => ({ key, shiftKey, altKey: false, ctrlKey: false, metaKey: false });
  assert.equal(isContextMenuKey(key("ContextMenu")), true);
  assert.equal(isContextMenuKey(key("F10", true)), true);
  assert.equal(isContextMenuKey(key("F10")), false);
  assert.equal(isContextMenuKey({ ...key("F10", true), ctrlKey: true }), false);
});

test("ADR 0131 I1: a selection of three characters of .gm goes to codeAction as one range from its start to its end", async () => {
  const { contextActionParams } = await import("./lsp/context-actions.ts");
  const text = "序\n雨の名は五月雨という。";
  const from = text.indexOf("五月雨");
  const params = contextActionParams("/w/book/chapter.gm", text, from, from + 3, []);
  assert.deepEqual(params.textDocument, { uri: "file:///w/book/chapter.gm" });
  assert.deepEqual(params.range, { start: { line: 1, character: 4 }, end: { line: 1, character: 7 } });
  assert.equal(Object.keys(params).filter(key => key === "range" || key === "ranges").length, 1, "one range, not one per character");
});

test("Emet sends the caret or the full selection to codeAction using UTF-16 positions", async () => {
  const { contextActionParams, contextEdits } = await import("./lsp/context-actions.ts");
  const path = "/w/functions/sample.emet";
  const uri = "file:///w/functions/sample.emet";
  const text = '// 🌊\nlet name = "海"';
  const caret = { line: 1, character: 5 };
  assert.deepEqual(contextActionParams(path, text, 11, 11, []), {
    textDocument: { uri }, range: { start: caret, end: caret }, context: { triggerKind: 1, diagnostics: [] },
  });
  const range = { start: { line: 0, character: 5 }, end: { line: 1, character: 8 } };
  const diagnostic = { range: { start: caret, end: caret }, message: "sample" };
  assert.deepEqual(contextActionParams(path, text, 5, 14, [diagnostic]), {
    textDocument: { uri }, range, context: { triggerKind: 1, diagnostics: [diagnostic] },
  });
  assert.deepEqual(contextEdits([{ title: "名前を修正", edit: { changes: { [uri]: [{
    range: { start: { line: 1, character: 4 }, end: range.end }, newText: "title",
  }] } } }], path, text, 1), [{ label: "名前を修正", changes: [{ from: 10, to: 14, insert: "title" }] }]);
});
