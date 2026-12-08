import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import type { Command } from "./commands.ts";

const TABLE: [string, string[]][] = [
  ["editor.selectAll", ["Mod-a"]],
  ["editor.find", ["Mod-f"]],
  ["editor.moveToLineStart", ["Ctrl-a"]],
  ["editor.moveForward", ["Ctrl-f"]],
  ["editor.moveBackward", ["Ctrl-b"]],
  ["editor.moveDown", ["Ctrl-n"]],
  ["editor.moveUp", ["Ctrl-p"]],
  ["editor.deleteForward", ["Ctrl-d"]],
  ["editor.deleteBackward", ["Ctrl-h"]],
  ["editor.deleteToLineEnd", ["Ctrl-k"]],
  ["editor.deleteWordBackward", ["Alt-Backspace"]],
  ["editor.deleteToDisplayLineStart", ["Mod-Backspace"]],
];

// ADR 0182
test("the palette and the keys reach the Canvas editor's commands, not the regular editor's new ones", async () => {
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { platform: "MacIntel" } });
  const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  try {
    const { mountCommands } = await server.ssrLoadModule("/app/palette.ts");
    const { dispatchKey } = await server.ssrLoadModule("/app/keybind.ts");
    const { CANVAS_COMMANDS } = await server.ssrLoadModule("/app/editor/canvas-trial/editing-keys.ts");
    const ran: string[] = [];
    let focused = 0;
    const canvas = {
      edit: null,
      commands: { hasCommand: (id: string) => CANVAS_COMMANDS.includes(id), command: (id: string) => (ran.push(id), true) },
      focus: () => { focused++; },
    };
    const regularIds = ["editor.selectAll", "editor.find", "editor.moveToLineEnd", "file.save"];
    const regularRan: string[] = [];
    const regular = {
      edit: { hasCommand: (id: string) => regularIds.includes(id), command: (id: string) => (regularRan.push(id), true), completionVisible: () => false, view: { focus: () => {} } },
      commands: { hasCommand: (id: string) => regularIds.includes(id), command: (id: string) => (regularRan.push(id), true) },
      focus: () => {},
    };
    const editors = new Map<string, unknown>([["/w/canvas.md", canvas], ["/w/regular.md", regular]]);
    let focus = 0;
    const state = () => ({ open: [{ path: "/w/canvas.md" }, { path: "/w/regular.md" }], focus });
    const ctx = {
      commands: [] as Command[], settings: [], editors, refresh: () => {},
      store: { get: state },
      config: { keyBindings: {}, leaderKey: "Mod-;", keySequenceTimeout: 1000 },
    };
    mountCommands(ctx);

    for (const [id, keys] of TABLE) {
      const command = ctx.commands.find((c) => c.id === id);
      assert.ok(command, id);
      assert.deepEqual(command.keys, keys, id);
      assert.equal(command.scope, "editor", id);
    }
    assert.deepEqual(ctx.commands.find((c) => c.id === "editor.moveToLineEnd")?.keys, [{ key: "Ctrl-e", context: "completionHidden" }]);

    // the Canvas editor (edit: null) runs them through `commands`
    for (const [id] of TABLE) {
      const command = ctx.commands.find((c) => c.id === id)!;
      assert.equal(command.when(state() as never), true, id);
      command.run(ctx as never);
    }
    assert.deepEqual(ran, TABLE.map(([id]) => id));
    assert.equal(focused, TABLE.length);

    const key = (k: string, code: string, mods: { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean } = {}) =>
      ({ key: k, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 0, ...mods });
    // the other commands' checks need a fuller state than this one
    const keys = { ...ctx, commands: ctx.commands.filter((c) => c.id.startsWith("editor.") && c.id !== "editor.format") };
    ran.length = 0;
    assert.equal(dispatchKey(keys, key("a", "KeyA", { ctrlKey: true }), true), true);
    assert.equal(dispatchKey(keys, key("e", "KeyE", { ctrlKey: true }), true), true);
    assert.equal(dispatchKey(keys, key("Backspace", "Backspace", { altKey: true }), true), true);
    assert.deepEqual(ran, ["editor.moveToLineStart", "editor.moveToLineEnd", "editor.deleteWordBackward"]);

    // the regular editor has none of the new commands: their keys are not taken
    focus = 1;
    for (const [id] of TABLE.filter(([id]) => !regularIds.includes(id))) {
      assert.equal(ctx.commands.find((c) => c.id === id)!.when(state() as never), false, id);
    }
    assert.equal(dispatchKey(keys, key("a", "KeyA", { ctrlKey: true }), true), false);
    assert.equal(dispatchKey(keys, key("k", "KeyK", { ctrlKey: true }), true), false);
    assert.equal(dispatchKey(keys, key("e", "KeyE", { ctrlKey: true }), true), true);
    assert.deepEqual(regularRan, ["editor.moveToLineEnd"]);
  } finally {
    await server.close();
  }
});
