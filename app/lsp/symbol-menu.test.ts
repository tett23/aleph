import assert from "node:assert/strict";
import test from "node:test";
import { lspLocations, renameEdits, symbolMenuItems } from "./symbol-menu-model.ts";

const root = "/w/book";
const uri = "file:///w/book/functions/book.emet";
const p = { line: 0, character: 3 };
const range = { start: p, end: { line: 0, character: 7 } };

test("ADR 0132 I1: normalizes both LSP location shapes and ignores outside or invalid targets", () => {
  const locations = lspLocations(root, [
    { targetUri: uri, targetSelectionRange: range },
    { uri, range },
    { uri: "file:///elsewhere/book.emet", range },
    { uri: "file:///w/book/sub%2F..%2F..%2Foutside.emet", range },
    { uri, range: { start: { line: -1, character: 0 } } },
  ]);
  assert.deepEqual(locations, [{ path: root + "/functions/book.emet", position: p }]);
  assert.deepEqual(lspLocations(root, { uri, range }), locations);
  assert.deepEqual(lspLocations(root, null), []);
});

test("ADR 0132 I2: accepts the multi-file text edits Golem sends and rejects an outside or resource edit", () => {
  const edit = { range, newText: "sum" };
  const other = "file:///w/book/chapter.gm";
  assert.deepEqual(renameEdits(root, { changes: { [uri]: [edit], [other]: [edit] } }), [
    { textDocument: { uri, version: null }, edits: [edit] },
    { textDocument: { uri: other, version: null }, edits: [edit] },
  ]);
  assert.throws(() => renameEdits(root, { changes: { [uri]: [edit], "file:///elsewhere/a.gm": [edit] } }));
  assert.throws(() => renameEdits(root, { documentChanges: [{ kind: "delete", uri }] }));
  assert.throws(() => renameEdits(root, { changes: { [uri]: [{ range }] } }));
  assert.throws(() => renameEdits(root, { changes: {}, documentChanges: [] }));
});

test("ADR 0132 I3: a late result or a stale menu cannot act on the old snapshot", async () => {
  const location = { path: root + "/functions/book.emet", position: p };
  let current = true;
  let ran = 0;
  const run = () => { ran++; };
  const items = symbolMenuItems({ rename: true, definitions: [location], typeDefinitions: [], references: [] }, () => current, { definition: run, typeDefinition: run, references: run, rename: run });
  assert.deepEqual(items.map(item => item.label), ["定義へ移動", "名前の変更"]);
  current = false;
  items.forEach(item => item.run());
  assert.equal(ran, 0);
  assert.deepEqual(symbolMenuItems({ rename: true, definitions: [location], typeDefinitions: [], references: [] }, () => current, { definition: run, typeDefinition: run, references: run, rename: run }), []);
});
