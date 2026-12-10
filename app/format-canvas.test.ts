import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import type { Ctx } from "./ctx.ts";
import type { Command } from "./commands.ts";
import type { Doc } from "./store.ts";

test("ADR 0145 I1: menu, palette and assigned key use the same Canvas format command", async () => {
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { platform: "MacIntel" } });
  const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  try {
    const { createStore, initialState } = await server.ssrLoadModule("/app/store.ts");
    const { mountCommands } = await server.ssrLoadModule("/app/palette.ts");
    const { menuCommands, rankCommands } = await server.ssrLoadModule("/app/commands.ts");
    const { dispatchKey } = await server.ssrLoadModule("/app/keybind.ts");
    const store = createStore(initialState());
    const doc: Doc = { path: "/w/book/chapter.gm", workspace: "/w", project: "/w/book", kind: "gm",
      text: "[ruby あめ:雨]", saved: "[ruby あめ:雨]", grid: { chars: 40, lines: 16, vertical: false } };
    store.dispatch({ type: "open", docs: [doc] });
    const ctx = { store, commands: [] as Command[], settings: [], editors: new Map([[doc.path, { text: () => doc.text, focus() {}, completionVisible: () => false, commands: { hasCommand: () => false, command: () => false } }]]),
      config: { keyBindings: { "editor.format": ["Shift-Alt-g"] }, leaderKey: "Mod-;", keySequenceTimeout: 1000 },
      refresh() {} } as unknown as Ctx;
    mountCommands(ctx);
    const command = ctx.commands.find(candidate => candidate.id === "editor.format");
    assert.ok(command);
    assert.equal(command.when(store.get()), true);
    assert.equal(menuCommands(ctx.commands, store.get()).find((candidate: Command) => candidate.id === "editor.format"), command);
    assert.equal(rankCommands(ctx.commands, store.get(), "整形", []).find((candidate: Command) => candidate.id === "editor.format"), command);
    const run = command.run;
    let runs = 0;
    command.run = () => { runs++; };
    const key = { key: "G", code: "KeyG", altKey: true, shiftKey: true, metaKey: false, ctrlKey: false, isComposing: false, keyCode: 0 };
    assert.equal(dispatchKey(ctx, key, true), true);
    assert.equal(runs, 1);
    assert.equal(dispatchKey(ctx, { ...key, code: "KeyF" }, true), false);
    assert.equal(command.when({ ...store.get(), open: [] }), false);
    command.run = run;
    const json: Doc = { ...doc, path: "/w/book/data.json", kind: "json", project: null };
    store.dispatch({ type: "open", docs: [json] });
    const legacy: string[] = [];
    ctx.editors.set(json.path, {
      commands: { hasCommand: (id: string) => id === "editor.format", command: (id: string) => { legacy.push(id); return true; } },
      focus: () => legacy.push("focus"),
    } as never);
    assert.equal(command.when(store.get()), true);
    command.run(ctx);
    assert.deepEqual(legacy, ["focus", "editor.format"]);
  } finally {
    await server.close();
  }
});

test("ADR 0145 I2: one Canvas edit applies a current LSP reply; a changed revision or IME discards it", async () => {
  const previousWindow = globalThis.window;
  Object.assign(globalThis, { window: { addEventListener() {}, setTimeout } });
  const fixture = globalThis as typeof globalThis & { __formatLsp?: { pending: ((edits: unknown) => void)[]; requests: string[] } };
  fixture.__formatLsp = { pending: [], requests: [] };
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, ws: false, hmr: false }, appType: "custom",
    plugins: [{
      name: "canvas-format-lsp-test", enforce: "pre",
      resolveId: (source, importer) => source === "./client.ts" && importer?.endsWith("/lsp/mount.ts") ? "virtual:canvas-format-client" : null,
      load: id => id === "virtual:canvas-format-client" ? `
        export const startClient = () => ({
          state: () => "ready", ready: Promise.resolve(true), legend: () => null, notify() {}, stop() {},
          request(method) {
            const fixture = globalThis.__formatLsp;
            fixture.requests.push(method);
            return new Promise(resolve => fixture.pending.push(resolve));
          },
        });` : null,
    }],
  });
  try {
    const { createStore, initialState } = await server.ssrLoadModule("/app/store.ts");
    const { mountLsp, format } = await server.ssrLoadModule("/app/lsp/mount.ts");
    const { applyChanges } = await server.ssrLoadModule("/app/lsp/protocol.ts");
    const project = "/w/format-0145";
    const original = "[ruby あめ:雨]";
    const doc: Doc = { path: project + "/chapter.gm", workspace: "/w", project, kind: "gm",
      text: original, saved: original, grid: { chars: 40, lines: 16, vertical: false } };
    const store = createStore({ ...initialState(), workspace: "/w", workspaces: ["/w"] });
    store.dispatch({ type: "open", docs: [doc] });
    let text = original;
    let revision = 1;
    let composing = false;
    const applied: unknown[][] = [];
    const editor = { text: () => text, revision: () => revision, composing: () => composing,
      apply: (changes: unknown[]) => {
        applied.push(changes);
        text = applyChanges(text, changes);
        revision++;
      },
    };
    const ctx = { store, editors: new Map([[doc.path, editor]]), editorPlugins: [], onRename: [], status: [], settings: [],
      titles: new Map(), refresh() {} } as unknown as Ctx;
    mountLsp(ctx);
    const reply = () => [{ range: { start: { line: 0, character: original.indexOf("雨") },
      end: { line: 0, character: original.indexOf("雨") } }, newText: " " }];
    const first = format(ctx, doc);
    assert.deepEqual(fixture.__formatLsp.requests, ["textDocument/formatting"]);
    fixture.__formatLsp.pending.shift()!(reply());
    assert.equal(await first, true);
    assert.equal(text, "[ruby あめ: 雨]");
    assert.equal(applied.length, 1);
    assert.deepEqual(applied[0], [{ from: original.indexOf("雨"), to: original.indexOf("雨"), insert: " " }]);

    const stale = format(ctx, doc);
    revision++; // text may return to the same value after an intervening edit and undo
    fixture.__formatLsp.pending.shift()!(reply());
    assert.equal(await stale, false);
    assert.equal(applied.length, 1);

    const duringIme = format(ctx, doc);
    composing = true;
    fixture.__formatLsp.pending.shift()!(reply());
    assert.equal(await duringIme, false);
    assert.equal(applied.length, 1);
  } finally {
    delete fixture.__formatLsp;
    Object.assign(globalThis, { window: previousWindow });
    await server.close();
  }
});
