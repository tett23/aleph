import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "vite";
import type { Editor, EditorPlugin } from "../editor/types.ts";
import { createStore, initialState, type Doc } from "../store.ts";
import { uriOf } from "./protocol.ts";

const until = async (condition: () => boolean) => {
  for (let i = 0; i < 200 && !condition(); i++) await delay(10);
  assert.ok(condition(), "the language server or the editor did not reach the expected state");
};

type Fixture = {
  inlay: boolean;
  definition: boolean;
  respond: (method: string, params: unknown) => Promise<unknown>;
  send: (method: string, params: unknown) => void;
  refresh: () => void;
  choose: (locations: unknown[]) => Promise<unknown>;
};

test("ADR 0277 I1, I2, I3, I5, I8, I9: the hover's definitions, the move to a definition and Emet's inlay hints through the Golem connection", async (t) => {
  const sent: { method: string; params: unknown }[] = [];
  const fixture: Fixture = {
    inlay: true,
    definition: true,
    respond: async () => null,
    send: (method, params) => { sent.push({ method, params }); },
    refresh: () => {},
    choose: async () => undefined,
  };
  const previous = { window: globalThis.window };
  Object.assign(globalThis, {
    window: {
      setTimeout: (fn: () => void, ms: number) => {
        const timer = setTimeout(fn, ms);
        if (ms > 1000) timer.unref();
        return timer;
      },
      addEventListener() {},
    },
    __symbolNavigation: fixture,
  });
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom",
    plugins: [{
      name: "symbol-navigation-test", enforce: "pre",
      resolveId(source, importer) {
        if (source === "./client.ts" && importer?.endsWith("/lsp/mount.ts")) return "virtual:symbol-navigation-client";
        if (source === "./symbol-locations.ts" && importer?.endsWith("/lsp/mount.ts")) return "virtual:symbol-navigation-locations";
      },
      load(id) {
        if (id === "virtual:symbol-navigation-locations") return "export const chooseSymbolLocation = (_title, _root, locations) => globalThis.__symbolNavigation.choose(locations);";
        if (id === "virtual:symbol-navigation-client") return `
          export const startClient = (project, handlers) => {
            const fixture = globalThis.__symbolNavigation;
            fixture.refresh = () => handlers.onInlayHintRefresh?.();
            let state = "starting";
            return {
              ready: Promise.resolve().then(() => { state = "ready"; return true; }), state: () => state,
              legend: () => null,
              supportsInlayHints: () => fixture.inlay,
              symbolCapabilities: () => ({ definition: fixture.definition, references: false, rename: false, hover: true, typeDefinition: false, prepareRename: false }),
              notify: (method, params) => fixture.send(method, params),
              request: (method, params) => { fixture.send(method, params); return fixture.respond(method, params); },
            };
          }; `;
      },
    }],
  });
  try {
    const { mountLsp, gotoDefinitionAt, inlayHintsFor, subscribeInlayHints, lspMetaPointer } = await server.ssrLoadModule("/app/lsp/mount.ts");
    const project = "/w/book-filters";
    const bookPath = `${project}/fn/book.emet`;
    const libPath = `${project}/fn/lib.emet`;
    const notePath = `${project}/note.gm`;
    const libText = "module Lib\n\npairs :: String -> List (String, String)\npairs text = zip (words text) (words text)\n\nother = 1\n";
    const bookText = "import Lib\n\nmain = pairs \"a b\"\n";
    const store = createStore({ ...initialState(), workspace: "/w", workspaces: ["/w"] });
    const editors = new Map<string, Editor>();
    const opened: [string[], { line: number; col: number }][] = [];
    const config = { emetInlayHints: true };
    const ctx = {
      store, editors, config,
      open: async (paths: string[], at: { line: number; col: number }) => { opened.push([paths, at]); },
      editorPlugins: [] as ((doc: Doc, ctx: unknown) => EditorPlugin | null)[],
      canvasMetaPointer: [] as ((at: { path: string; kind: string; text: string; pos: number }) => boolean)[],
      refresh() {}, onRename: [], status: [], settings: [], titles: new Map(),
      refreshInlayHints: undefined as undefined | (() => void),
    };
    mountLsp(ctx);
    ctx.canvasMetaPointer.push((at) => lspMetaPointer(ctx, at));
    const grid = { chars: 40, lines: 20, vertical: false };
    const texts = new Map<string, { text: string; revision: number; caret: number }>();
    const open = (path: string, text: string, kind: Doc["kind"]) => {
      texts.set(path, { text, revision: 0, caret: 0 });
      const doc: Doc = { path, workspace: "/w", project, kind, text, saved: text, grid };
      store.dispatch({ type: "open", docs: [doc], newTab: true });
      const state = () => texts.get(path)!;
      const editor = {
        text: () => state().text, revision: () => state().revision,
        caret: () => {
          const before = state().text.slice(0, state().caret).split("\n");
          return { line: before.length, col: before[before.length - 1].length };
        },
        range: () => ({ from: state().caret, to: state().caret }),
        setLayer() {}, setDiagnostics() {},
      } as unknown as Editor;
      editors.set(path, editor);
      const plugin = ctx.editorPlugins[0](doc, ctx);
      plugin?.attach?.(editor);
      return plugin!;
    };
    const edit = (path: string, text: string) => {
      const state = texts.get(path)!;
      texts.set(path, { ...state, text, revision: state.revision + 1 });
      store.dispatch({ type: "edit", path, text });
    };
    const requests = (method: string) => sent.filter((s) => s.method === method);
    const link = (path: string, line: number, from: number, to: number) => {
      const range = { start: { line, character: from }, end: { line, character: to } };
      return { targetUri: uriOf(path), targetRange: range, targetSelectionRange: range };
    };

    const lib = open(libPath, libText, "emet");
    const book = open(bookPath, bookText, "emet");
    await until(() => requests("textDocument/didOpen").length === 2);
    const pairsAt = bookText.indexOf("pairs") + 2;

    await t.test("ADR 0277 I1, I3: the hover sends the hover and the definition at once and adds the row and the excerpt", async () => {
      fixture.respond = async (method) => method === "textDocument/hover" ? { contents: "pairs :: String -> List (String, String)" }
        : method === "textDocument/definition" ? [link(libPath, 2, 0, 5), link("/elsewhere/x.emet", 0, 0, 1)] : null;
      const before = sent.length;
      const hovered = await book.hover?.(pairsAt);
      assert.ok(hovered && typeof hovered !== "string");
      assert.equal(hovered.text, "pairs :: String -> List (String, String)");
      assert.ok(hovered.highlightedText?.[0].some((s) => s.className === "t-type"));
      assert.deepEqual(hovered.definitions, [{ path: libPath, line: 2, character: 0, label: "fn/lib.emet:3" }]);
      assert.deepEqual(hovered.excerpt?.lines, ["pairs :: String -> List (String, String)", "pairs text = zip (words text) (words text)"]);
      assert.equal(hovered.excerpt?.truncated, false);
      assert.ok(hovered.excerpt?.highlightedLines?.length === 2);
      const position = { line: 2, character: pairsAt - bookText.indexOf("main") };
      assert.deepEqual(sent.slice(before).map((s) => [s.method, s.params]), [
        ["textDocument/hover", { textDocument: { uri: uriOf(bookPath) }, position }],
        ["textDocument/definition", { textDocument: { uri: uriOf(bookPath) }, position }],
      ]);
    });

    await t.test("ADR 0277 I1, I2: with no definition left, the hover is the text alone", async () => {
      const at = libText.indexOf("text =");
      fixture.respond = async (method) => method === "textDocument/hover" ? { contents: "text :: String" }
        : method === "textDocument/definition" ? [link(libPath, 3, 6, 10)] : null;
      const noDef = await lib.hover?.(at + 1);
      assert.ok(noDef && typeof noDef !== "string");
      assert.equal(noDef.text, "text :: String");
      assert.deepEqual(noDef.definitions, []);
      assert.equal(noDef.excerpt, null);
      assert.ok(noDef.highlightedText?.[0].some((s) => s.className === "t-type"));
      fixture.respond = async (method) => method === "textDocument/definition" ? [link(libPath, 2, 0, 5)] : null;
      // a definition and no text
      const noText = await book.hover?.(pairsAt);
      assert.ok(noText && typeof noText !== "string");
      assert.equal(noText.text, null);
      assert.deepEqual(noText.definitions, [{ path: libPath, line: 2, character: 0, label: "fn/lib.emet:3" }]);
      assert.deepEqual(noText.excerpt?.lines, ["pairs :: String -> List (String, String)", "pairs text = zip (words text) (words text)"]);
      assert.equal(noText.excerpt?.truncated, false);
      assert.ok(noText.excerpt?.highlightedLines?.length === 2);
      // a server without definitions is asked for the hover alone
      fixture.definition = false;
      const before = sent.length;
      fixture.respond = async (method) => method === "textDocument/hover" ? { contents: "pairs :: String" } : null;
      const hoverOnly = await book.hover?.(pairsAt);
      assert.ok(hoverOnly && typeof hoverOnly !== "string");
      assert.equal(hoverOnly.text, "pairs :: String");
      assert.deepEqual(hoverOnly.definitions, []);
      assert.deepEqual(sent.slice(before).map((s) => s.method), ["textDocument/hover"]);
      fixture.definition = true;
    });

    const press = (pos: number) => ctx.canvasMetaPointer.some((take) => take({ path: bookPath, kind: "emet", text: texts.get(bookPath)!.text, pos }));

    await t.test("ADR 0277 I5: an empty reply or one outside the project opens nothing", async () => {
      for (const reply of [[], null, [link("/elsewhere/x.emet", 0, 0, 1)]]) {
        fixture.respond = async () => reply;
        const before = requests("textDocument/definition").length;
        assert.equal(press(pairsAt), true);
        await until(() => requests("textDocument/definition").length > before);
        await delay(10);
        assert.deepEqual(opened, []);
      }
    });

    await t.test("ADR 0277 I5: one definition opens its place, by the ⌘-press and by the command", async () => {
      fixture.respond = async () => [link(libPath, 2, 0, 5)];
      assert.equal(press(pairsAt), true);
      await until(() => opened.length === 1);
      assert.deepEqual(opened[0], [[libPath], { line: 3, col: 0 }]);
      texts.get(bookPath)!.caret = pairsAt;
      const key = book.keys?.find((k) => k.id === "editor.gotoDefinition");
      assert.equal(key?.key, "Mod-Alt-d");
      assert.equal(key?.run(), true);
      await until(() => opened.length === 2);
      assert.deepEqual(opened[1], [[libPath], { line: 3, col: 0 }]);
      // off a name the press is left to the selection
      assert.equal(press(bookText.indexOf("=")), false);
      opened.length = 0;
    });

    await t.test("ADR 0277 I5: two definitions ask with the list, and the chosen one opens", async () => {
      const shown: unknown[][] = [];
      fixture.choose = async (locations) => { shown.push(locations); return locations[1]; };
      fixture.respond = async () => [link(libPath, 2, 0, 5), link(libPath, 3, 0, 5)];
      await gotoDefinitionAt(ctx, bookPath, bookText, pairsAt);
      assert.deepEqual(shown, [[{ path: libPath, position: { line: 2, character: 0 } }, { path: libPath, position: { line: 3, character: 0 } }]]);
      assert.deepEqual(opened, [[[libPath], { line: 4, col: 0 }]]);
      opened.length = 0;
    });

    await t.test("ADR 0277 I5: a character typed after the request opens nothing", async () => {
      let resolve!: (value: unknown) => void;
      fixture.respond = (method) => method === "textDocument/definition" ? new Promise((done) => { resolve = done; }) : Promise.resolve(null);
      const asked = gotoDefinitionAt(ctx, bookPath, bookText, pairsAt);
      await until(() => !!resolve);
      edit(bookPath, bookText + "x");
      resolve([link(libPath, 2, 0, 5)]);
      await asked;
      await delay(10);
      assert.deepEqual(opened, []);
      edit(bookPath, bookText);
    });

    const changedTo = (text: string) => requests("textDocument/didChange")
      .some((s) => (s.params as { contentChanges: { text: string }[] }).contentChanges[0].text === text);
    const hintAt = (line: number, character: number, label: string) => ({ position: { line, character }, label, paddingLeft: true });

    await t.test("ADR 0277 I8: a reply to an older version is dropped, one to the current text replaces the hints", async () => {
      // the changes of the tests before are sent, and their hints asked, first
      await delay(300);
      const notified: string[] = [];
      const off = subscribeInlayHints((path: string) => notified.push(path));
      let resolve!: (value: unknown) => void;
      fixture.respond = (method) => method === "textDocument/inlayHint" ? new Promise((done) => { resolve = done; }) : Promise.resolve(null);
      const count = requests("textDocument/inlayHint").length;
      fixture.refresh();
      await until(() => requests("textDocument/inlayHint").length > count);
      const asked = requests("textDocument/inlayHint").at(-1)!.params as { textDocument: { uri: string }; range: unknown };
      const askedText = texts.get(asked.textDocument.uri === uriOf(bookPath) ? bookPath : libPath)!.text;
      const askedPath = asked.textDocument.uri === uriOf(bookPath) ? bookPath : libPath;
      edit(askedPath, askedText + "-- more\n");
      resolve([hintAt(0, 1, ": Old")]);
      await delay(20);
      assert.equal(inlayHintsFor(askedPath, texts.get(askedPath)!.text), undefined);
      assert.ok(!notified.includes(askedPath));
      // after the change is sent, the reply to the current text comes in
      fixture.respond = async (method, params) => method === "textDocument/inlayHint"
        && (params as { textDocument: { uri: string } }).textDocument.uri === uriOf(askedPath) ? [hintAt(0, 1, ": New")] : null;
      await until(() => notified.includes(askedPath));
      assert.deepEqual(inlayHintsFor(askedPath, texts.get(askedPath)!.text), [{ offset: 1, label: ": New", paddingLeft: true, paddingRight: false }]);
      off();
    });

    // ADR 0277
    await t.test("the hints are asked for every Emet sheet of the project after a change of any of its sheets", async () => {
      fixture.respond = async () => [];
      const before = requests("textDocument/inlayHint").length;
      open(notePath, "本文", "gm");
      await until(() => requests("textDocument/didOpen").length === 3);
      edit(notePath, "本文。");
      await until(() => requests("textDocument/inlayHint").length >= before + 2);
      const uris = requests("textDocument/inlayHint").slice(before).map((s) => (s.params as { textDocument: { uri: string } }).textDocument.uri);
      assert.deepEqual(new Set(uris), new Set([uriOf(bookPath), uriOf(libPath)]));
      const range = (requests("textDocument/inlayHint").at(-1)!.params as { range: unknown }).range;
      const last = (requests("textDocument/inlayHint").at(-1)!.params as { textDocument: { uri: string } }).textDocument.uri;
      const text = texts.get(last === uriOf(bookPath) ? bookPath : libPath)!.text;
      const lines = text.split("\n");
      assert.deepEqual(range, { start: { line: 0, character: 0 }, end: { line: lines.length - 1, character: lines[lines.length - 1].length } });
    });

    await t.test("ADR 0277 I9: the setting turned off sends no request and takes the hints away", async () => {
      fixture.respond = async (method) => method === "textDocument/inlayHint" ? [hintAt(0, 1, ": T")] : null;
      fixture.refresh();
      await until(() => (inlayHintsFor(bookPath, texts.get(bookPath)!.text) ?? []).length === 1);
      const notified: string[] = [];
      const off = subscribeInlayHints((path: string) => notified.push(path));
      config.emetInlayHints = false;
      ctx.refreshInlayHints?.();
      assert.ok(notified.includes(bookPath));
      assert.deepEqual(inlayHintsFor(bookPath, texts.get(bookPath)!.text), []);
      const before = requests("textDocument/inlayHint").length;
      fixture.refresh();
      edit(bookPath, bookText + "y");
      await until(() => changedTo(bookText + "y"));
      await delay(20);
      assert.equal(requests("textDocument/inlayHint").length, before);
      config.emetInlayHints = true;
      ctx.refreshInlayHints?.();
      await until(() => requests("textDocument/inlayHint").length > before);
      off();
    });

    await t.test("ADR 0277 I9: a server without inlayHintProvider is sent no request", async () => {
      fixture.inlay = false;
      const before = requests("textDocument/inlayHint").length;
      fixture.refresh();
      edit(bookPath, bookText + "z");
      await until(() => changedTo(bookText + "z"));
      await delay(20);
      assert.equal(requests("textDocument/inlayHint").length, before);
      fixture.inlay = true;
    });
  } finally {
    Object.assign(globalThis, previous);
    delete (globalThis as { __symbolNavigation?: unknown }).__symbolNavigation;
    await server.close();
  }
});
