import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "vite";
import type { Editor, EditorPlugin } from "../ed/editor.ts";
import { createStore, initialState, type Doc } from "../store.ts";
import { uriOf } from "./protocol.ts";

const until = async (condition: () => boolean) => {
  for (let i = 0; i < 100 && !condition(); i++) await delay(10);
  assert.ok(condition(), "the editor or the language server did not reach the expected state");
};

test("ADR 0128 I1, I2, I3, I4: style completion through the Golem connection and editor panel", async (t) => {
  type Item = { label: string; detail?: string; insertText?: string };
  const sent: { project: string; method: string; params: unknown }[] = [];
  const fixtures = {
    key: (_event: KeyboardEvent): boolean => false,
    respond: (): Promise<Item[] | { items: Item[] } | null> => Promise.resolve(null),
    send: (project: string, method: string, params: unknown) => { sent.push({ project, method, params }); },
  };
  let popup: { innerHTML: string } | undefined;
  const previous = { window: globalThis.window, document: globalThis.document, innerWidth: globalThis.innerWidth, innerHeight: globalThis.innerHeight };
  Object.assign(globalThis, {
    window: {
      setTimeout: (fn: () => void, ms: number) => {
        const timer = setTimeout(fn, ms);
        if (ms > 1000) timer.unref(); // project idle timers outlive the editor fixture
        return timer;
      },
      addEventListener() {},
    }, innerWidth: 800, innerHeight: 600,
    document: {
      createElement: () => ({
        innerHTML: "", style: {}, offsetWidth: 100, offsetHeight: 50,
        addEventListener() {}, querySelectorAll: () => [], querySelector: () => null,
        remove: () => { popup = undefined; },
      }),
      body: { append: (p: typeof popup) => { popup = p; } },
    },
    __styleCompletion: fixtures,
  });
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom",
    plugins: [{
      name: "style-completion-test", enforce: "pre",
      resolveId(source, importer) {
        if (source === "./client.ts" && importer?.endsWith("/lsp/mount.ts")) return "virtual:style-completion-client";
        if (source === "./view.ts" && importer?.endsWith("/ed/editor.ts")) return "virtual:style-completion-view";
      },
      load(id) {
        if (id === "virtual:style-completion-client") return `
          export const startClient = (project) => {
            const fixture = globalThis.__styleCompletion;
            let state = "starting";
            return {
              ready: Promise.resolve().then(() => { state = "ready"; return true; }), state: () => state,
              legend: () => ({ tokenTypes: ["function"], tokenModifiers: [] }),
              notify: (method, params) => fixture.send(project, method, params),
              request: (method, params) => { fixture.send(project, method, params); return fixture.respond(); },
            };
          }; `;
        if (id === "virtual:style-completion-view") return `
          export const createView = (o) => {
            globalThis.__styleCompletion.key = o.onKey;
            const destroy = o.core.listen(o.onUpdate);
            return { content: { addEventListener() {} }, root: {}, composing: () => false,
              coordsAt: () => ({ left: 0, right: 0, top: 0, bottom: 0 }), isVertical: () => false,
              whenIdle(f) { f(); }, setMarks() {}, revealCaret() {}, setDiagLines() {}, layersChanged() {},
              selectionMatchesChanged() {}, destroy };
          }; `;
      },
    }],
  });
  const editors = new Map<string, Editor>();
  try {
    const { createEditor } = await server.ssrLoadModule("/app/ed/editor.ts");
    const { mountLsp } = await server.ssrLoadModule("/app/lsp/mount.ts");
    const project = "/workspace/本の企画";
    const stylePath = project + "/style.toml";
    const grid = { chars: 40, lines: 20, vertical: false };
    const store = createStore({ ...initialState(), workspace: "/workspace", workspaces: ["/workspace"] });
    const ctx = { store, editors, editorPlugins: [] as ((doc: Doc, ctx: unknown) => EditorPlugin | null)[],
      refresh() {}, onRename: [], status: [], settings: [], titles: new Map() };
    mountLsp(ctx);
    let sendEditsToStore = true;
    const open = (path: string, text: string, root: string | null = project) => {
      const doc: Doc = { path, workspace: "/workspace", project: root, kind: "toml", text, saved: text, grid };
      store.dispatch({ type: "open", docs: [doc] });
      const plugin = ctx.editorPlugins[0](doc, ctx);
      const editor: Editor = createEditor({
        parent: {}, kind: doc.kind, text, grid, chars: 40, invisibles: false, vertical: false, style: "code",
        base: async () => false, onSave() {},
        onChange: (text: string) => { if (sendEditsToStore) store.dispatch({ type: "edit", path, text }); },
        plugins: plugin ? [plugin] : [],
      });
      editors.set(path, editor);
      return { editor, plugin };
    };
    const requests = () => sent.filter(({ method }) => method === "textDocument/completion");
    const press = (key: string, code = key, ctrlKey = false) => fixtures.key({ key, code, ctrlKey, metaKey: false, altKey: false, shiftKey: false, isComposing: false } as KeyboardEvent);
    const manual = () => assert.equal(press(" ", "Space", true), true);
    const { editor, plugin } = open(stylePath, "[fonts.body]\nunicode-f");
    assert.equal(plugin?.hover, undefined);
    assert.equal(editor.edit?.hasCommand("editor.format"), false);
    const core = editor.edit!.core;
    const select = (pos: number) => core.select({ anchor: pos, head: pos });
    const setAt = (source: string, pos = source.length) => { editor.setText(source); select(pos); };
    const respond = (...items: Item[]) => { fixtures.respond = async () => ({ items }); };

    await t.test("ADR 0128 I1, I3, A1: automatically completes a key with current unsaved UTF-16 text", async () => {
      await until(() => sent.some(({ method }) => method === "textDocument/didOpen"));
      const source = 'unicode-fonts = { "😀和" = "body", unicode-fo';
      const start = source.slice(0, -1);
      setAt(start);
      sendEditsToStore = false;
      respond({ label: "unicode-fonts" });
      core.apply([{ from: start.length, insert: "o" }], "input.type");
      await until(() => editor.edit!.completionVisible());
      assert.deepEqual(sent.slice(-2), [
        { project, method: "textDocument/didChange", params: {
          textDocument: { uri: uriOf(stylePath), version: 3 }, contentChanges: [{ text: source }],
        } },
        { project, method: "textDocument/completion", params: {
          textDocument: { uri: uriOf(stylePath) }, position: { line: 0, character: source.length },
        } },
      ]);
      sendEditsToStore = true;
      assert.equal(press("Tab"), true);
      assert.equal(editor.text(), 'unicode-fonts = { "😀和" = "body", unicode-fonts');
    });

    await t.test("ADR 0128 I2, I3, A1, A2: quotes, dotted names, duplicate display names, and legacy candidates", async () => {
      for (const [line, label, expected] of [
        ["[fonts.", "body", "[fonts.body"],
        ["fonts.bo", "body", "fonts.body"],
        ['font = "body.a▮"', "body.alt", 'font = "body.alt"'],
        ["font = 'body-a▮'", "body-alt", "font = 'body-alt'"],
        ['font = bo', '"body"', 'font = "body"'],
        ['font = "本😀▮"', "本😀文", 'font = "本😀文"'],
      ]) {
        respond({ label });
        setAt(line.replace("▮", ""), line.includes("▮") ? line.indexOf("▮") : line.length);
        manual();
        await until(() => editor.edit!.completionVisible());
        assert.equal(popup?.innerHTML.includes("<small>"), false);
        assert.equal(press("Enter"), true);
        assert.equal(editor.text(), expected);
      }
      const line = 'font = ""';
      setAt(line, line.length - 1);
      respond({ label: "body", detail: "本文 & 約物" }, { label: "heading", detail: "本文 & 約物", insertText: "heading-a" });
      manual();
      await until(() => editor.edit!.completionVisible());
      assert.match(popup!.innerHTML, /body<\/span><small>本文 &amp; 約物<\/small>/);
      assert.match(popup!.innerHTML, /heading<\/span><small>本文 &amp; 約物<\/small>/);
      assert.equal(press("ArrowDown"), true);
      assert.equal(press("Enter"), true);
      assert.equal(editor.text(), 'font = "heading-a"');
    });

    await t.test("ADR 0128 I4: stale, empty, and failed responses leave the panel closed", async () => {
      for (const change of [
        () => { const pos = core.sel().head; select(pos - 1); select(pos); },
        () => { const pos = core.sel().head; setAt("font = ba", pos); },
      ]) {
        setAt("font = bo");
        let resolve!: (items: Item[]) => void;
        fixtures.respond = () => new Promise<Item[]>((f) => { resolve = f; });
        const count = requests().length;
        manual();
        await until(() => requests().length > count);
        change();
        resolve([{ label: '"body"' }]);
        await delay(0);
        assert.equal(editor.edit!.completionVisible(), false);
      }
      for (const response of [async () => [], async () => { throw new Error("LSP timed out"); }]) {
        setAt("font = ");
        respond({ label: '"body"' });
        manual();
        await until(() => editor.edit!.completionVisible());
        fixtures.respond = response;
        manual();
        await until(() => !editor.edit!.completionVisible());
      }
    });

    await t.test("ADR 0128 I1: other TOML files cannot request completion", async () => {
      for (const [path, root] of [[project + "/manifest.toml", project], [project + "/nested/style.toml", project], ["/workspace/style.toml", null]]) {
        const { editor: other } = open(path!, "unicode-fo", root);
        other.edit!.core.select({ anchor: 10, head: 10 });
        const count = requests().length;
        manual();
        await delay(20);
        assert.equal(other.edit!.completionVisible(), false);
        assert.equal(requests().length, count);
      }
      assert.ok(sent.every(({ method }) => !["textDocument/semanticTokens/full", "textDocument/hover", "textDocument/formatting"].includes(method)));
    });
  } finally {
    editors.forEach((editor) => editor.destroy());
    Object.assign(globalThis, previous);
    delete (globalThis as { __styleCompletion?: unknown }).__styleCompletion;
    await server.close();
  }
});
