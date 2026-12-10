import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createCore } from "../../ed/core.ts";
import { findAll } from "../../ed/search.ts";
import type { Binding } from "../../keymap.ts";
import { CANVAS_COMMANDS, CANVAS_MOTIONS, editingAction, extendingMotion, writeSelection } from "./editing-keys.ts";
import { replaceAllEdit, searchMarks } from "./search.ts";

type Case = { text: string; at: number; start: number; end: number };
const cases: Case[] = JSON.parse(readFileSync(new URL("../../../canvas-engine/src/adr0182-line-boundaries.json", import.meta.url), "utf8"));

test("ADR 0182 I2: the engine's line start and end cases are the regular editor's line", () => {
  // canvas-engine's adr0182_i2_line_start_and_end_match_the_shared_cases runs the same cases on the engine.
  for (const { text, at, start, end } of cases) {
    const line = createCore(text).doc().lineAt(at);
    assert.equal(line.from, start, `${JSON.stringify(text)} at ${at}`);
    assert.equal(line.to, end, `${JSON.stringify(text)} at ${at}`);
  }
});

test("ADR 0182 I2: ⌃A and ⌃E keep the anchor only with ⇧", () => {
  assert.deepEqual(editingAction("editor.moveToLineEnd", { extend: false, composing: false }),
    { kind: "engine", op: "line_boundary", fields: { forward: true, extend: false } });
  assert.deepEqual(editingAction("editor.moveToLineStart", { extend: true, composing: false }),
    { kind: "engine", op: "line_boundary", fields: { forward: false, extend: true } });
});

// ADR 0182
test("⌃F ⌃B ⌃N ⌃P move in the order of the text", () => {
  assert.deepEqual(editingAction("editor.moveForward", { extend: false, composing: false }),
    { kind: "move", move: { alter: "move", direction: "forward", granularity: "character" } });
  assert.deepEqual(editingAction("editor.moveBackward", { extend: true, composing: false }),
    { kind: "move", move: { alter: "extend", direction: "backward", granularity: "character" } });
  assert.deepEqual(editingAction("editor.moveDown", { extend: false, composing: false }),
    { kind: "move", move: { alter: "move", direction: "forward", granularity: "line" } });
  assert.deepEqual(editingAction("editor.moveUp", { extend: false, composing: false }),
    { kind: "move", move: { alter: "move", direction: "backward", granularity: "line" } });
});

// ADR 0182
test("every command of the table has an action, and no other id does", () => {
  for (const id of CANVAS_COMMANDS) assert.ok(editingAction(id, { extend: false, composing: false }), id);
  assert.equal(editingAction("editor.complete", { extend: false, composing: false }), null);
});

test("ADR 0182 I5: while composing, no key of the table changes the text or the selection", () => {
  const requests: string[] = [];
  const run = (id: string) => {
    const action = editingAction(id, { extend: false, composing: true });
    if (action) requests.push(id);
  };
  for (const id of CANVAS_COMMANDS) run(id);
  assert.deepEqual(requests, []);
});

// ADR 0182
test("⇧ extends the move bound to the key without ⇧, as the writer bound it", () => {
  const defaults: Record<string, Binding[]> = {
    "editor.moveToLineStart": ["Ctrl-a"],
    "editor.moveToLineEnd": [{ key: "Ctrl-e", context: "completionHidden" }],
    "editor.moveDown": ["Ctrl-n"],
    "editor.deleteForward": ["Ctrl-d"],
  };
  const of = (id: string) => defaults[id] ?? [];
  assert.equal(extendingMotion("Ctrl-Shift-a", of, "Mod-;"), "editor.moveToLineStart");
  assert.equal(extendingMotion("Ctrl-Shift-e", of, "Mod-;"), "editor.moveToLineEnd");
  assert.equal(extendingMotion("Ctrl-Shift-n", of, "Mod-;"), "editor.moveDown");
  assert.equal(extendingMotion("Ctrl-a", of, "Mod-;"), null);
  assert.equal(extendingMotion("Ctrl-Shift-d", of, "Mod-;"), null, "deleting keys do not extend");
  assert.equal(extendingMotion(null, of, "Mod-;"), null);
  const rebound = (id: string) => (id === "editor.moveToLineStart" ? ["Mod-Alt-a"] : []);
  assert.equal(extendingMotion("Ctrl-Shift-a", rebound, "Mod-;"), null);
  assert.equal(extendingMotion("Mod-Shift-Alt-a", rebound, "Mod-;"), "editor.moveToLineStart");
  assert.ok(CANVAS_MOTIONS.every((id) => (CANVAS_COMMANDS as readonly string[]).includes(id)));
});

test("ADR 0182 I6: ⌘C writes the whole selection of the Canvas editor", () => {
  const written: Record<string, string> = {};
  let prevented = false;
  const event = { clipboardData: { setData: (type: string, data: string) => { written[type] = data; } }, preventDefault: () => { prevented = true; } };
  const text = "一行目\n二行目\n三行目\n四行目";
  assert.equal(writeSelection(event, text, { anchor: 11, head: 0 }), true);
  assert.equal(written["text/plain"], "一行目\n二行目\n三行目");
  assert.equal(prevented, true);
  const empty: Record<string, string> = {};
  assert.equal(writeSelection({ clipboardData: { setData: (t, d) => { empty[t] = d; } }, preventDefault: () => {} }, text, { anchor: 2, head: 2 }), false);
  assert.deepEqual(empty, {});
});

test("ADR 0182 I7: the panel's matches are findAll's, the current one marked", () => {
  const text = "abc ab a. AB";
  for (const query of [{ search: "zz" }, { search: "a.", regexp: true }, { search: "ab", caseSensitive: true }, { search: "ab" }]) {
    const marks = searchMarks(text, query, { anchor: 0, head: 0 });
    assert.deepEqual(marks.matches, findAll(text, query), JSON.stringify(query));
  }
  assert.deepEqual(searchMarks(text, { search: "zz" }, { anchor: 0, head: 0 }), { matches: [], current: -1 });
  assert.equal(searchMarks(text, { search: "ab" }, { anchor: 6, head: 4 }).current, 1);
});

test("ADR 0182 I4: すべて置換 is one edit over the matches", () => {
  const text = "a1 b a2";
  const query = { search: "a(\\d)", regexp: true, replace: "<$1>" };
  const edit = replaceAllEdit(text, findAll(text, query), query);
  assert.deepEqual(edit, { from: 0, to: 7, insert: "<1> b <2>" });
  assert.equal(text.slice(0, edit!.from) + edit!.insert + text.slice(edit!.to), "<1> b <2>");
  assert.equal(replaceAllEdit(text, [], query), null);
});

test("ADR 0236 I2: editor.undo and editor.redo are the engine's undo and redo, and do nothing while composing", () => {
  assert.ok(CANVAS_COMMANDS.includes("editor.undo"));
  assert.ok(CANVAS_COMMANDS.includes("editor.redo"));
  assert.deepEqual(editingAction("editor.undo", { extend: false, composing: false }), { kind: "engine", op: "undo" });
  assert.deepEqual(editingAction("editor.redo", { extend: false, composing: false }), { kind: "engine", op: "redo" });
  assert.equal(editingAction("editor.undo", { extend: false, composing: true }), null);
});

test("ADR 0236 I2: the view takes ⌘Z and ⇧⌘Z through the commands, not in its key handler", () => {
  const view = readFileSync(new URL("./view.ts", import.meta.url), "utf8");
  assert.doesNotMatch(view, /apply\(event\.shiftKey \? "redo" : "undo"/);
});

test("ADR 0236 I7: editor.indent and editor.outdent run indent with Tab and ⇧Tab, and not while composing", () => {
  assert.ok(CANVAS_COMMANDS.includes("editor.indent") && CANVAS_COMMANDS.includes("editor.outdent"));
  assert.deepEqual(editingAction("editor.indent", { extend: false, composing: false }), { kind: "indent", dir: 1 });
  assert.deepEqual(editingAction("editor.outdent", { extend: false, composing: false }), { kind: "indent", dir: -1 });
  assert.equal(editingAction("editor.indent", { extend: false, composing: true }), null);
  const view = readFileSync(new URL("./view.ts", import.meta.url), "utf8");
  assert.match(view, /indent\(textOf\(state\.text\)/);
});
