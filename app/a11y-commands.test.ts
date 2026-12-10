import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import type { Command } from "./commands.ts";

const TABLE: [string, string, string[] | undefined][] = [
  ["editor.nextProblem", "次の問題", ["Mod-Alt-."]],
  ["editor.previousProblem", "前の問題", ["Mod-Alt-,"]],
  ["editor.nextChange", "次の変更", ["Mod-Alt-]"]],
  ["editor.previousChange", "前の変更", ["Mod-Alt-["]],
  ["editor.showHover", "ホバーを表示", ["Mod-Shift-i"]],
  ["editor.showChange", "変更内容を表示", undefined],
  ["editor.openChangeInDiffTab", "差分タブで開く", undefined],
];

// ADR 0197
test("the keyboard commands have their default keys and reach both editors", async () => {
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { platform: "MacIntel" } });
  const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  try {
    const { mountCommands } = await server.ssrLoadModule("/app/palette.ts");
    const { dispatchKey } = await server.ssrLoadModule("/app/keybind.ts");
    const { A11Y_COMMANDS } = await server.ssrLoadModule("/app/ed/a11y.ts");
    assert.deepEqual([...A11Y_COMMANDS], TABLE.map(([id]) => id));
    const ran: string[] = [];
    const editor = {
      completionVisible: () => false,
      commands: { hasCommand: (id: string) => A11Y_COMMANDS.includes(id), command: (id: string) => (ran.push(id), true) },
      focus: () => {},
    };
    const state = () => ({ open: [{ path: "/w/a.md" }], focus: 0 });
    const ctx = {
      commands: [] as Command[], settings: [], editors: new Map([["/w/a.md", editor]]), refresh: () => {},
      store: { get: state },
      config: { keyBindings: {}, leaderKey: "Mod-;", keySequenceTimeout: 1000 },
    };
    mountCommands(ctx);
    for (const [id, label, keys] of TABLE) {
      const command = ctx.commands.find((c) => c.id === id);
      assert.ok(command, id);
      assert.equal(command.label, label, id);
      assert.deepEqual(command.keys, keys, id);
      assert.equal(command.scope, "editor", id);
      assert.equal(command.when(state() as never), true, id);
    }
    // no function keys and no Ctrl with Alt (docs/adr/0197)
    for (const [, , keys] of TABLE) for (const k of keys ?? []) assert.doesNotMatch(k, /^F\d|Ctrl.*Alt/);

    const key = (k: string, code: string, mods: { shiftKey?: boolean; altKey?: boolean } = {}) =>
      ({ key: k, code, ctrlKey: false, metaKey: true, altKey: false, shiftKey: false, isComposing: false, keyCode: 0, ...mods });
    const keys = { ...ctx, commands: ctx.commands.filter((c) => c.id.startsWith("editor.") && c.id !== "editor.format") };
    assert.equal(dispatchKey(keys, key("≥", "Period", { altKey: true }), true), true);
    assert.equal(dispatchKey(keys, key("≤", "Comma", { altKey: true }), true), true);
    assert.equal(dispatchKey(keys, key("‘", "BracketRight", { altKey: true }), true), true);
    assert.equal(dispatchKey(keys, key("“", "BracketLeft", { altKey: true }), true), true);
    assert.equal(dispatchKey(keys, key("I", "KeyI", { shiftKey: true }), true), true);
    assert.deepEqual(ran, ["editor.nextProblem", "editor.previousProblem", "editor.nextChange", "editor.previousChange", "editor.showHover"]);
  } finally {
    await server.close();
  }
});
