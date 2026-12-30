// The language server as the page preview asks it for one sheet (docs/adr/0361): mountLsp with a client that notes
// what it was sent.
import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import type { Editor, EditorPlugin } from "../editor/types.ts";
import type { SheetServer } from "../preview/sheet-preview.ts";
import { createStore, initialState, type Doc } from "../store.ts";
import { uriOf } from "./protocol.ts";

type Sent = { method: string; params: unknown; signal?: AbortSignal };
const project = "/w/book";
const path = `${project}/a.gm`;

test("ADR 0361 I4: the request for a sheet goes after the text on the screen, and only to a Golem that builds one", async (t) => {
  const sent: Sent[] = [];
  const golem = { sent, sheets: true };
  Object.assign(globalThis, {
    __sheetPdfGolem: golem,
    window: { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms).unref(), addEventListener() {} },
  });
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom",
    plugins: [{
      name: "sheet-pdf-test",
      enforce: "pre",
      resolveId: (source, importer) => (source === "./client.ts" && importer?.endsWith("/lsp/mount.ts") ? "virtual:sheet-pdf-client" : null),
      load: (id) => (id === "virtual:sheet-pdf-client" ? `
        const golem = globalThis.__sheetPdfGolem;
        export const startClient = () => {
          let state = "starting";
          return {
            ready: Promise.resolve().then(() => { state = "ready"; return true; }),
            state: () => state,
            legend: () => null,
            supportsInlayHints: () => false,
            supportsSheetPdf: () => golem.sheets,
            symbolCapabilities: () => ({ definition: false, references: false, rename: false, hover: false, typeDefinition: false, prepareRename: false }),
            notify: (method, params) => { golem.sent.push({ method, params }); },
            request: async (method, params, signal) => { golem.sent.push({ method, params, signal }); return null; },
          };
        };` : null),
    }],
  });
  t.after(() => server.close());
  const { mountLsp } = await server.ssrLoadModule("/app/lsp/mount.ts");
  const store = createStore({ ...initialState(), workspace: "/w", workspaces: ["/w"] });
  const ctx = {
    store, editors: new Map<string, Editor>(), config: {}, editorPlugins: [] as ((doc: Doc, ctx: unknown) => EditorPlugin | null)[],
    refresh() {}, onRename: [], status: [], settings: [], titles: new Map(), sheetServer: undefined as SheetServer | undefined,
  };
  mountLsp(ctx);
  const doc: Doc = { path, workspace: "/w", project, kind: "gm", text: "a", saved: "a", grid: { chars: 40, lines: 20, vertical: false } };
  store.dispatch({ type: "open", docs: [doc], newTab: true });
  let text = "a";
  const editor = { text: () => text, revision: () => 0, setLayer() {}, setDiagnostics() {} } as unknown as Editor;
  ctx.editors.set(path, editor);
  ctx.editorPlugins[0](doc, ctx)?.attach?.(editor);
  const sheets = ctx.sheetServer!;
  const params = { textDocument: { uri: uriOf(path) }, outputDir: "/t/sheet", approvedFonts: [] };
  const { signal } = new AbortController();

  assert.equal(sheets.supported(project), null, "not known until the server has started");
  await sheets.request(project, params, signal);
  assert.equal(sheets.supported(project), true);

  text = "a not saved";
  store.dispatch({ type: "edit", path, text });
  await sheets.request(project, params, signal);
  const last = sent.slice(-2);
  assert.deepEqual(last.map((one) => one.method), ["textDocument/didChange", "golem/sheetPdf"]);
  assert.match(JSON.stringify(last[0].params), /a not saved/);
  assert.deepEqual([last[1].params, last[1].signal], [params, signal]);

  golem.sheets = false;
  assert.equal(sheets.supported(project), false);
  const before = sent.length;
  await assert.rejects(sheets.request(project, params, signal), /シートだけの組版に対応していません/);
  assert.equal(sent.length, before);
});
