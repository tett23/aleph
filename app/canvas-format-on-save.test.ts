import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import type { Ctx } from "./ctx.ts";
import type { Command } from "./commands.ts";
import type { Doc } from "./store.ts";

const sheet = (path: string, kind: string, project: string | null): Doc => ({
  path, kind, project, workspace: "/w", text: "本文", saved: "本文", grid: { chars: 40, lines: 16, vertical: false },
});
const cases = [
  { name: "a project's gm", doc: sheet("/w/book/chapter.gm", "gm", "/w/book"), formats: 1, saves: 0 },
  { name: "a project's emet", doc: sheet("/w/book/scene.emet", "emet", "/w/book"), formats: 1, saves: 0 },
  { name: "an md", doc: sheet("/w/book/note.md", "md", "/w/book"), formats: 0, saves: 1 },
  { name: "a gm outside the projects", doc: sheet("/w/loose.gm", "gm", null), formats: 0, saves: 1 },
];

/** A Canvas editor's ctx whose formatAndSave and save count their calls. */
const canvasCtx = (store: unknown, doc: Doc) => {
  const calls = { formats: [] as string[], saves: [] as string[][] };
  // the Canvas editor: no text editor (edit is null), and no command of its own for ⌘S
  const editor = { edit: null, text: () => doc.text, focus() {}, commands: { hasCommand: () => false, command: () => false } };
  const ctx = {
    store, commands: [] as Command[], settings: [], editors: new Map([[doc.path, editor]]),
    config: { keyBindings: {}, leaderKey: "Mod-;", keySequenceTimeout: 1000 }, refresh() {},
    formatAndSave: async (d: Doc) => { calls.formats.push(d.path); },
    save: async (paths?: string[]) => { calls.saves.push(paths ?? []); return new Set(paths); },
  } as unknown as Ctx;
  return { ctx, calls };
};

test("ADR 0230 I2: ⌘S in the Canvas editor through the keys formats and saves a project's gm and emet once, and saves other sheets once", async () => {
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { platform: "MacIntel" } });
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false, hmr: false }, appType: "custom" });
  try {
    const { createStore, initialState } = await server.ssrLoadModule("/app/store.ts");
    const { mountCommands } = await server.ssrLoadModule("/app/palette.ts");
    const { dispatchKey } = await server.ssrLoadModule("/app/keybind.ts");
    for (const c of cases) {
      const store = createStore(initialState());
      store.dispatch({ type: "open", docs: [c.doc] });
      const { ctx, calls } = canvasCtx(store, c.doc);
      mountCommands(ctx);
      const key = { key: "s", code: "KeyS", altKey: false, shiftKey: false, metaKey: true, ctrlKey: false, isComposing: false, keyCode: 0 };
      assert.equal(dispatchKey(ctx, key, true), true, c.name);
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(calls.formats, c.formats ? [c.doc.path] : [], c.name);
      assert.deepEqual(calls.saves, c.saves ? [[c.doc.path]] : [], c.name);
    }
  } finally {
    await server.close();
  }
});

test("ADR 0230 I2: ⌘S in the Canvas editor through onSave formats and saves a project's gm and emet once, and saves other sheets once", async () => {
  const { createStore, initialState } = await import("./store.ts");
  const { canvasSaveHandlers } = await import("./editor/canvas-trial/save-handlers.ts");
  for (const c of cases) {
    const store = createStore(initialState());
    store.dispatch({ type: "open", docs: [c.doc] });
    const { ctx, calls } = canvasCtx(store, c.doc);
    canvasSaveHandlers(ctx, c.doc.path, () => {}).onSave();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls.formats, c.formats ? [c.doc.path] : [], c.name);
    assert.deepEqual(calls.saves, c.saves ? [[c.doc.path]] : [], c.name);
  }
});
