// The contextual keys of ADR 0073 on the Canvas editor's completion (docs/adr/0236): the palette's
// commands, the key dispatch, the plugins' and the editor's commands, and the completion as the
// host wires them.
import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

test("ADR 0073 I1, I2, I3, I4, I5: Esc and Ctrl+E close the Canvas editor's list once, the next Ctrl+E moves to the line end, a late answer stays hidden", async () => {
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { platform: "MacIntel" } });
  const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  try {
    const { dispatchKey } = await server.ssrLoadModule("/app/keybind.ts");
    const { mountCommands } = await server.ssrLoadModule("/app/palette.ts");
    const { canvasCommands } = await server.ssrLoadModule("/app/editor/canvas-trial/plugins.ts");
    const { createCompletion, completionCommand } = await server.ssrLoadModule("/app/editor/canvas-trial/completion.ts");
    const text = "abc\nlast";
    let selection = { anchor: 1, head: 1 };
    let composing = false;
    let shown = 0;
    let late: Promise<unknown> | null = null;
    const completion = createCompletion({
      text: () => text, selection: () => selection, revision: () => 0, composing: () => composing,
      complete: async () => (await late) ?? { from: 0, items: [{ label: "abc", apply: "abc" }] },
      wait: (_ms: number, run: () => void) => { const id = setTimeout(run, 0); return () => clearTimeout(id); },
      show: () => { shown++; return { key: () => false, close: () => {} }; },
      replace: () => {},
      visibilityChanged: () => {},
    });
    const moved: string[] = [];
    const commands = canvasCommands([], {
      has: () => true,
      run: (id: string) => {
        const own = completionCommand(id, completion, composing);
        if (own !== null) return own;
        if (id !== "editor.moveToLineEnd" || composing) return false;
        moved.push(id);
        const end = text.indexOf("\n", selection.head);
        selection = { anchor: end, head: end };
        return true;
      },
    });
    const editor = { completionVisible: () => completion.visible(), commands, focus: () => {}, text: () => text };
    const ctx = {
      commands: [], settings: [],
      config: { keyBindings: {} as Record<string, string[]>, leaderKey: "Mod-k", keySequenceTimeout: 1000 },
      store: { get: () => ({ open: [{ path: "/w/a.gm" }], focus: 0, panes: [{ tabs: [], active: 0 }], pane: 0, followed: null }) },
      editors: new Map([["/w/a.gm", editor]]), refresh: () => {},
    };
    mountCommands(ctx);
    const press = (key: string, code: string, ctrlKey = false) =>
      dispatchKey(ctx, { key, code, ctrlKey, metaKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 0 }, true);

    assert.equal(commands.command("editor.complete"), true);
    await settle();
    assert.equal(completion.visible(), true);
    // I4: an answer asked before the list closes is not shown
    let answer!: (value: unknown) => void;
    late = new Promise((resolve) => { answer = resolve; });
    assert.equal(commands.command("editor.complete"), true);
    // I1, I5: the first Ctrl+E closes the list without picking, the second goes to the line end
    assert.equal(press("e", "KeyE", true), true);
    assert.equal(completion.visible(), false);
    assert.deepEqual(selection, { anchor: 1, head: 1 });
    assert.equal(press("e", "KeyE", true), true);
    assert.deepEqual(selection, { anchor: 3, head: 3 });
    assert.equal(text, "abc\nlast");
    answer({ from: 0, items: [{ label: "abc", apply: "abc" }] });
    await settle();
    assert.equal(completion.visible(), false, "ADR 0073 I4: the answer asked before the list closed stays hidden");
    // I3: with no list, Esc takes no key
    assert.equal(press("Escape", "Escape"), false);
    // I2: with Esc taken off the binding, Esc leaves the list; put back, it closes it
    late = null;
    selection = { anchor: 1, head: 1 };
    assert.equal(commands.command("editor.complete"), true);
    await settle();
    ctx.config.keyBindings["editor.dismissCompletion"] = ["Ctrl-e"];
    assert.equal(press("Escape", "Escape"), false);
    assert.equal(completion.visible(), true);
    delete ctx.config.keyBindings["editor.dismissCompletion"];
    assert.equal(press("Escape", "Escape"), true);
    assert.equal(completion.visible(), false);
    assert.ok(shown >= 2);
    // I3: while composing, neither command runs
    composing = true;
    assert.equal(commands.command("editor.moveToLineEnd"), false);
    assert.equal(commands.command("editor.complete"), false);
  } finally {
    await server.close();
  }
});
