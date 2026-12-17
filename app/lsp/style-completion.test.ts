import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "vite";
import type { Editor, EditorPlugin, TextChange } from "../editor/types.ts";
import { createStore, initialState, type Doc } from "../store.ts";
import { uriOf } from "./protocol.ts";

const until = async (condition: () => boolean) => {
  for (let i = 0; i < 100 && !condition(); i++) await delay(10);
  assert.ok(condition(), "the editor or the language server did not reach the expected state");
};

test("ADR 0128 I1, I2, I3, I4: style completion through the Golem connection and editor panel", async (t) => {
  type Item = { label: string; detail?: string; insertText?: string };
  const sent: { project: string; method: string; params: unknown }[] = [];
  const prompts: string[] = [];
  const fixtures = {
    supportsPrepare: true,
    symbolResponse: (_method: string): Promise<unknown> => Promise.resolve(null),
    ask: async (_label: string, value: string) => { prompts.push(value); return null; },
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
        if (source === "../ui/dom.ts" && importer?.endsWith("/lsp/mount.ts")) return "virtual:style-completion-rename-dialog";
      },
      load(id) {
        if (id === "virtual:style-completion-rename-dialog") return "export const ask = (...args) => globalThis.__styleCompletion.ask(...args);";
        if (id === "virtual:style-completion-client") return `
          export const startClient = (project) => {
            const fixture = globalThis.__styleCompletion;
            let state = "starting";
            return {
              ready: Promise.resolve().then(() => { state = "ready"; return true; }), state: () => state,
              legend: () => ({ tokenTypes: ["function"], tokenModifiers: [] }),
              supportsCodeActions: () => true,
              symbolCapabilities: () => ({
                definition: true, references: true, rename: true, hover: true, typeDefinition: true, prepareRename: fixture.supportsPrepare,
              }),
              notify: (method, params) => fixture.send(project, method, params),
              request: (method, params) => {
                fixture.send(project, method, params);
                return method === "textDocument/completion" ? fixture.respond() : fixture.symbolResponse(method);
              },
            };
          }; `;
      },
    }],
  });
  type TestEditor = Editor & {
    core: { text: () => string; sel: () => { anchor: number; head: number }; select: (s: { anchor: number; head: number }) => void; apply: (changes: TextChange[], kind: string) => void };
    completionVisible: () => boolean;
  };
  const editors = new Map<string, Editor>();
  try {
    const { createCompletion, completionCommand } = await server.ssrLoadModule("/app/editor/canvas-trial/completion.ts");
    const { canvasCommands } = await server.ssrLoadModule("/app/editor/canvas-trial/plugins.ts");
    const { oneEdit, mapThrough } = await server.ssrLoadModule("/app/editor/canvas-trial/apply-changes.ts");
    const { createCompletionList } = await server.ssrLoadModule("/app/ed/panels.ts");
    const { stubEditor } = await server.ssrLoadModule("/app/editor/stub.ts");
    // the Canvas editor's completion as its host wires it (docs/adr/0236), over a text and a selection
    const canvasEditor = (initial: string, plugins: EditorPlugin[], onChange: (text: string) => void): TestEditor => {
      let text = initial;
      let selection = { anchor: text.length, head: text.length };
      let revision = 0;
      const changed = (next: string) => { text = next; revision++; };
      const completion = createCompletion({
        text: () => text, selection: () => selection, revision: () => revision, composing: () => false,
        complete: plugins.find((p) => p.complete)?.complete ?? null,
        wait: (ms: number, run: () => void) => { const id = setTimeout(run, ms); return () => clearTimeout(id); },
        show: (_at: number, items: unknown[], pick: (item: unknown) => void) =>
          createCompletionList({ left: 0, right: 0, top: 0, bottom: 0, x: 0, y: 0, width: 0, height: 0 } as DOMRect, false, items, pick),
        replace: (from: number, to: number, insert: string) => {
          changed(text.slice(0, from) + insert + text.slice(to));
          onChange(text);
          selection = { anchor: from + insert.length, head: from + insert.length };
        },
        visibilityChanged: () => {},
      });
      const apply = (changes: TextChange[], kind = "other") => {
        const edit = oneEdit(text, changes);
        if (!edit) return;
        const sorted = [...changes].map((c) => ({ ...c, to: c.to ?? c.from })).sort((a, b) => a.from - b.from);
        selection = { anchor: mapThrough(sorted, selection.anchor), head: mapThrough(sorted, selection.head) };
        changed(text.slice(0, edit.from) + edit.insert + text.slice(edit.to));
        onChange(text);
        completion.afterEdit(kind === "input.type" ? "type" : kind.startsWith("input.delete") ? "delete" : "other");
      };
      const commands = canvasCommands(plugins, {
        has: (id: string) => id === "editor.complete" || id === "editor.dismissCompletion",
        run: (id: string) => completionCommand(id, completion, false) ?? false,
      });
      const self: TestEditor = {
        ...stubEditor(() => completion.close(), () => text),
        commands,
        setText: (next: string) => { changed(next); onChange(next); completion.close(); },
        apply,
        revision: () => revision,
        completionVisible: () => completion.visible(),
        core: {
          text: () => text,
          sel: () => selection,
          select: (next) => { selection = next; completion.afterSelection(); },
          apply,
        },
      };
      fixtures.key = (e: KeyboardEvent) => completion.key(e) || (e.ctrlKey && e.code === "Space" && commands.command("editor.complete"));
      for (const plugin of plugins) plugin.attach?.(self);
      return self;
    };
    const { contextActionsAt, contextSymbolsAt, mountLsp } = await server.ssrLoadModule("/app/lsp/mount.ts");
    const project = "/workspace/本の企画";
    const stylePath = project + "/style.toml";
    const grid = { chars: 40, lines: 20, vertical: false };
    const store = createStore({ ...initialState(), workspace: "/workspace", workspaces: ["/workspace"] });
    const openedLocations: [string[], { line: number; col: number }][] = [];
    const ctx = { store, editors, open: async (paths: string[], at: { line: number; col: number }) => { openedLocations.push([paths, at]); },
      editorPlugins: [] as ((doc: Doc, ctx: unknown) => EditorPlugin | null)[],
      refresh() {}, onRename: [], status: [], settings: [], titles: new Map() };
    mountLsp(ctx);
    let sendEditsToStore = true;
    const open = (path: string, text: string, root: string | null = project, kind: Doc["kind"] = "toml") => {
      const doc: Doc = { path, workspace: "/workspace", project: root, kind, text, saved: text, grid };
      store.dispatch({ type: "open", docs: [doc], newTab: true });
      const plugin = ctx.editorPlugins[0](doc, ctx);
      const editor = canvasEditor(text, plugin ? [plugin] : [], (text: string) => { if (sendEditsToStore) store.dispatch({ type: "edit", path, text }); });
      editors.set(path, editor);
      return { editor, plugin };
    };
    const requests = () => sent.filter(({ method }) => method === "textDocument/completion");
    const press = (key: string, code = key, ctrlKey = false) => fixtures.key({ key, code, ctrlKey, metaKey: false, altKey: false, shiftKey: false, isComposing: false } as KeyboardEvent);
    const manual = () => assert.equal(press(" ", "Space", true), true);
    const { editor } = open(stylePath, "[fonts.body]\nunicode-f");
    assert.equal(editor.commands.hasCommand("editor.format"), false);
    const core = editor.core;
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
      await until(() => editor.completionVisible());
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
        await until(() => editor.completionVisible());
        assert.equal(popup?.innerHTML.includes("<small>"), false);
        assert.equal(press("Enter"), true);
        assert.equal(editor.text(), expected);
      }
      const line = 'font = ""';
      setAt(line, line.length - 1);
      respond({ label: "body", detail: "本文 & 約物" }, { label: "heading", detail: "本文 & 約物", insertText: "heading-a" });
      manual();
      await until(() => editor.completionVisible());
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
        assert.equal(editor.completionVisible(), false);
      }
      for (const response of [async () => [], async () => { throw new Error("LSP timed out"); }]) {
        setAt("font = ");
        respond({ label: '"body"' });
        manual();
        await until(() => editor.completionVisible());
        fixtures.respond = response;
        manual();
        await until(() => !editor.completionVisible());
      }
    });

    await t.test("ADR 0134 I4: other TOML files cannot request completion, hover, or symbol operations", async () => {
      for (const [path, root] of [[project + "/nested/manifest.toml", project], [project + "/nested/style.toml", project], ["/workspace/style.toml", null]]) {
        const { editor: other, plugin } = open(path!, "unicode-fo", root);
        other.core.select({ anchor: 10, head: 10 });
        const count = requests().length;
        manual();
        await delay(20);
        assert.equal(other.completionVisible(), false);
        assert.equal(requests().length, count);
        assert.equal(await plugin?.hover?.(4) ?? null, null);
        assert.deepEqual(await contextSymbolsAt(ctx, path!, other.text(), 4, () => true), []);
      }
      assert.ok(sent.every(({ method }) => !["textDocument/semanticTokens/full", "textDocument/hover", "textDocument/formatting"].includes(method)));
    });

    await t.test("ADR 0134 I4: the project manifest requests completion and hover using current unsaved text", async () => {
      const manifest = project + "/manifest.toml";
      const { editor: manifestEditor, plugin } = open(manifest, "[vars]\nprice = 7");
      const manifestCore = manifestEditor.core;
      sendEditsToStore = false;
      manifestEditor.setText("[vars]\nprice = 8");
      respond({ label: "price" });
      assert.equal((await plugin?.complete?.(10, true))?.items[0].label, "price");
      fixtures.symbolResponse = async method => method === "textDocument/hover" ? { contents: "price : Nat" } : null;
      assert.equal(await plugin?.hover?.(10), "price : Nat");
      // the hover asks for the definition with it (docs/adr/0277)
      assert.deepEqual(sent.slice(-4).map(x => [x.method, x.params]), [
        ["textDocument/didChange", { textDocument: { uri: uriOf(manifest), version: 2 }, contentChanges: [{ text: manifestCore.text() }] }],
        ["textDocument/completion", { textDocument: { uri: uriOf(manifest) }, position: { line: 1, character: 3 } }],
        ["textDocument/hover", { textDocument: { uri: uriOf(manifest) }, position: { line: 1, character: 3 } }],
        ["textDocument/definition", { textDocument: { uri: uriOf(manifest) }, position: { line: 1, character: 3 } }],
      ]);
      sendEditsToStore = true;
    });

    // ADR 0134
    await t.test("project variable completion preserves the dotted path", async () => {
      const path = project + "/chapter.gm";
      const source = "[= vars.book.pr]";
      const { editor: chapter } = open(path, source, project, "gm");
      const at = source.indexOf("]");
      chapter.core.select({ anchor: at, head: at });
      respond({ label: "price" });
      manual();
      await until(() => chapter.completionVisible());
      assert.equal(press("Enter"), true);
      assert.equal(chapter.text(), "[= vars.book.price]");
    });

    await t.test("ADR 0134 I3: Emet sends the selected UTF-16 range and uses only current edits", async () => {
      const path = project + "/library.emet";
      const { editor: emet } = open(path, "😀x", project, "emet");
      const uri = uriOf(path);
      const range = { start: { line: 0, character: 2 }, end: { line: 0, character: 3 } };
      await until(() => sent.some(({ method, params }) =>
        method === "textDocument/didOpen" && (params as { textDocument: { uri: string } }).textDocument.uri === uri));
      const action = (version: number) => ({
        title: "Rename unused parameter",
        edit: { documentChanges: [{ textDocument: { uri, version }, edits: [{ range, newText: "_x" }] }] },
      });
      fixtures.symbolResponse = async method => method === "textDocument/codeAction" ? [action(1), action(2)] : null;
      const edits = await contextActionsAt(ctx, path, emet.text(), 2, 3);
      assert.deepEqual(edits, [{ label: "Rename unused parameter", changes: [{ from: 2, to: 3, insert: "_x" }] }]);
      assert.deepEqual(sent.at(-1), { project, method: "textDocument/codeAction",
        params: { textDocument: { uri }, range, context: { triggerKind: 1, diagnostics: [] } } });
      emet.apply(edits[0].changes, "input.codeAction");
      assert.equal(emet.text(), "😀_x");
    });

    await t.test("ADR 0134 I1, I2, I3: rename uses prepareRename, rejects stale replies, and filters invalid type locations", async () => {
      const text = 'font = "body"';
      editor.setText(text);
      const position = { line: 0, character: 8 };
      const range = { start: position, end: { line: 0, character: 12 } };
      const goto = { targetUri: uriOf(stylePath), targetSelectionRange: range };
      const accepted = { range, placeholder: "server spelling" };
      const request = (current = () => true) => contextSymbolsAt(ctx, stylePath, text, 9, current);
      fixtures.symbolResponse = async method => ({
        "textDocument/prepareRename": accepted,
        "textDocument/typeDefinition": [goto,
          { ...goto, targetUri: "file:///outside.emet" },
          { ...goto, targetSelectionRange: { start: { line: 0, character: 90 } } },
        ],
      })[method as "textDocument/prepareRename" | "textDocument/typeDefinition"] ?? null;

      assert.equal(editor.text(), text);
      const items = await request();
      assert.ok(sent.slice(-4).some(x => x.method === "textDocument/prepareRename"));
      assert.deepEqual(items.map((item: { label: string }) => item.label), ["型の定義へ移動", "名前の変更"]);
      items[0].run();
      items[1].run();
      await until(() => prompts.length === 1 && openedLocations.length === 1);
      assert.deepEqual(prompts, ["server spelling"]);
      assert.deepEqual(openedLocations, [[[stylePath], { line: 1, col: 8 }]]);

      for (const reply of [null, { range: { start: position, end: { line: 9, character: 0 } }, placeholder: "bad" }]) {
        fixtures.symbolResponse = async method => method === "textDocument/prepareRename" ? reply : null;
        assert.deepEqual(await request(), []);
      }

      let resolve!: (value: typeof accepted) => void;
      let current = true;
      fixtures.symbolResponse = async method => method === "textDocument/prepareRename"
        ? new Promise<typeof accepted>(done => { resolve = done; }) : null;
      const stale = request(() => current);
      await until(() => !!resolve);
      current = false;
      resolve(accepted);
      assert.deepEqual(await stale, []);

      fixtures.supportsPrepare = false;
      fixtures.symbolResponse = async () => null;
      const before = sent.length;
      const fallback = await request();
      assert.deepEqual(fallback.map((item: { label: string }) => item.label), ["名前の変更"]);
      fallback[0].run();
      await until(() => prompts.length === 2);
      assert.equal(prompts[1], "body");
      assert.ok(!sent.slice(before).some(x => x.method === "textDocument/prepareRename"));
    });
  } finally {
    editors.forEach((editor) => editor.destroy());
    Object.assign(globalThis, previous);
    delete (globalThis as { __styleCompletion?: unknown }).__styleCompletion;
    await server.close();
  }
});
