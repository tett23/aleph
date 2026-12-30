import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";
import type { Ctx } from "./ctx.ts";
import type { TreeMoveDiskPlan, TreeMoveOutcome } from "./api.ts";
import type { MoveRequest, MoveResponse } from "./lsp/file-move.ts";
import type { Doc } from "./store.ts";
import { fakeProjectSettings } from "./project-settings-fake.ts";

type Globals = typeof globalThis & { renameFlowClient?: unknown; renameFlowStart?: unknown[] };

test("ADR 0071 I1, I3, A1, ADR 0265 I1, I2: renaming from the tree with Golem's contract 2", async (t) => {
  const server = await createServer({
    configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
    plugins: [{
      name: "rename-flow-test",
      enforce: "pre",
      resolveId(source, importer) {
        if (importer?.endsWith("/tree-move-flow.ts") && source === "./lsp/client.ts") return "virtual:rename-flow-lsp";
      },
      load(id) {
        if (id === "virtual:rename-flow-lsp")
          return "export const startClient = (...args) => { globalThis.renameFlowStart = args; return globalThis.renameFlowClient; };";
      },
    }],
  });
  const globals = globalThis as Globals;
  t.after(async () => {
    await server.close();
    delete globals.renameFlowClient;
    delete globals.renameFlowStart;
  });
  const { api } = await server.ssrLoadModule("/app/api.ts");
  fakeProjectSettings(api);
  const { createUndoText } = await server.ssrLoadModule("/app/editor/undo-text.ts");
  const { renameTreeItemOnDisk } = await server.ssrLoadModule("/app/tree-move-flow.ts");
  const { createStore, initialState } = await server.ssrLoadModule("/app/store.ts");
  const { uriOf } = await server.ssrLoadModule("/app/lsp/protocol.ts");

  const root = "/w";
  const book = "/w/book";
  const from = "/w/book/chapters/old.gm";
  const to = "/w/book/chapters/new.gm";
  const manifest = "/w/book/manifest.toml";
  const plot = "/w/book/plot.csv";
  const index = "/w/notes/index.md";
  const savedIndex = "[第一章](../book/chapters/old.gm#top)\n";
  const unsavedIndex = savedIndex + "書きかけ\n";
  const renamedIndex = "[第一章](../book/chapters/new.gm#top)\n書きかけ\n";
  const closed: [string, string, string][] = [
    [manifest, 'chapters = ["chapters/old.gm"]\n', 'chapters = ["chapters/new.gm"]\n'],
    [plot, "scene,file\n一,chapters/old.gm\n二,chapters/old.gm\n", "scene,file\n一,chapters/new.gm\n二,chapters/new.gm\n"],
  ];

  type Run = {
    announced?: number;
    answered?: number | null;
    recover?: () => Promise<boolean>;
    outcome?: TreeMoveOutcome;
  };
  const run = async ({ announced = 2, answered = 2, recover = async () => false, outcome = { moved: true, error: null, remainingWrites: [] } }: Run) => {
    const disk = new Map<string, string>([[from, "本文"], [index, savedIndex], ...closed.map(([path, before]) => [path, before] as [string, string])]);
    const steps: string[] = [];
    const requests: MoveRequest[] = [];
    const plans: TreeMoveDiskPlan[] = [];
    const notices: string[] = [];
    const toasts: string[] = [];
    api.treeMoveRecover = async () => { steps.push("recover"); return recover(); };
    api.treeMoveInventory = async () => ({ projects: [book], entries: [{ path: index, name: "index.md", children: [], dir: false }] });
    api.readText = async (path: string) => disk.get(path) ?? "";
    api.treeMoveRead = async (_root: string, path: string) => disk.get(path) ?? null;
    api.planImportRecordMoves = async () => [];
    api.exists = async (path: string) => disk.has(path);
    api.treeMoveApply = async (plan: TreeMoveDiskPlan) => { steps.push("apply"); plans.push(plan); return outcome; };
    globals.renameFlowClient = {
      ready: Promise.resolve(true), supportsFileMove: () => announced === 2, stop: async () => {},
      request: async (method: string, req: MoveRequest): Promise<MoveResponse> => {
        steps.push(method);
        requests.push(req);
        const documents = [...req.documents, ...closed.map(([path, before]) => ({ uri: uriOf(path), text: before, version: null }))];
        const whole = (path: string, newText: string) => {
          const doc = documents.find((d) => d.uri === uriOf(path))!;
          const lines = doc.text.split("\n");
          return {
            textDocument: { uri: doc.uri, version: doc.version },
            edits: [{ range: { start: { line: 0, character: 0 }, end: { line: lines.length - 1, character: lines.at(-1)!.length } }, newText }],
          };
        };
        return {
          complete: true,
          version: answered,
          groups: [
            { projectUri: uriOf(book), edits: closed.map(([path, , after]) => whole(path, after)) },
            { projectUri: null, edits: [whole(index, renamedIndex)] },
          ],
          snapshot: { documents, projects: req.projects, wikiSheets: req.wikiSheets, directories: [] },
          chapters: [],
        };
      },
    };
    const store = createStore({ ...initialState(), workspace: root, workspaces: [root] });
    const grid = { chars: 40, lines: 16, vertical: false };
    const sheet: Doc = { path: index, text: unsavedIndex, saved: savedIndex, project: null, workspace: root, kind: "md", grid };
    store.dispatch({ type: "open", docs: [sheet] });
    const core = createUndoText(sheet.text);
    let revision = 0;
    const editor = {
      composing: () => false, revision: () => revision, text: core.text,
      apply: (edits: { from: number; to: number; insert: string }[]) => {
        if (core.apply(edits, "rename")) { revision++; store.dispatch({ type: "edit", path: index, text: core.text() }); }
      },
    };
    const ctx = {
      store, editors: new Map([[index, editor]]), projects: [book], beforeRename: [() => { steps.push("beforeRename"); }], onRename: [], refresh() {},
      toast: (message: string) => toasts.push(message),
      notify: (notice: { message: string }) => notices.push(notice.message),
      save: async (paths: string[]) => { steps.push("save"); return new Set(paths); },
    } as unknown as Ctx;
    const renamed = await renameTreeItemOnDisk(ctx, from, to, async () => {});
    return { renamed, steps, requests, plans, notices, toasts, editor, store };
  };

  await t.test("ADR 0265 I1: a server that announces only contract 1 stops the rename before any write", async () => {
    const result = await run({ announced: 1 });
    assert.equal(result.renamed, false);
    assert.equal((globals.renameFlowStart as unknown[])[4], 2);
    assert.deepEqual(result.steps, []);
    assert.ok(result.notices.some((n) => n.includes("すべての参照") && n.includes("契約版 2")), result.notices.join("\n"));
    assert.equal(result.editor.text(), unsavedIndex);
  });

  await t.test("ADR 0265 I1: a plan answered under contract 1 is not applied", async () => {
    const result = await run({ answered: null });
    assert.equal(result.renamed, false);
    assert.deepEqual(result.plans, []);
    assert.ok(result.notices.some((n) => n.includes("契約版 2")));
    assert.equal(result.editor.text(), unsavedIndex);
  });

  await t.test("ADR 0071 I1, A1: the plan of contract 2 rewrites the closed manifest and plot on disk and the open sheet in its editor", async () => {
    const result = await run({});
    assert.equal(result.renamed, true, result.notices.join("\n"));
    assert.equal(result.requests.length, 1);
    const [request] = result.requests;
    assert.deepEqual([request.oldUri, request.newUri, request.inventoryComplete], [uriOf(from), uriOf(to), true]);
    // the open sheet is planned from its current, unsaved text
    assert.equal(request.documents.find((d) => d.uri === uriOf(index))?.text, unsavedIndex);
    const [plan] = result.plans;
    assert.deepEqual([plan.from, plan.to, plan.rename], [from, to, true]);
    assert.deepEqual(plan.writes.filter((w) => !w.path.endsWith("/.aleph/notes.json")).map(({ path, before, after }) => [path, before, after]), closed);
    assert.equal(result.editor.text(), renamedIndex);
    assert.ok(result.toasts.some((m) => m.includes("new.gm")));
  });

  await t.test("ADR 0071 I3: a failed disk transaction puts the open sheet's text back", async () => {
    const result = await run({ outcome: { moved: false, error: "injected write failure", remainingWrites: [] } });
    assert.equal(result.renamed, false);
    assert.equal(result.editor.text(), unsavedIndex);
    assert.ok(result.notices.some((n) => n.includes("injected write failure")));
  });

  await t.test("ADR 0265 I2: a held recovery stops the rename before planning and names the conflicting path", async () => {
    const result = await run({ recover: async () => { throw new Error(`中断した改名を戻せません：${plot}`); } });
    assert.equal(result.renamed, false);
    assert.deepEqual(result.steps, ["recover"]);
    assert.ok(result.notices.some((n) => n.includes(plot)));
  });

  await t.test("ADR 0265 I2: a restored interruption is reported and the rename goes on", async () => {
    const result = await run({ recover: async () => true });
    assert.equal(result.renamed, true);
    assert.equal(result.steps[0], "recover");
    assert.ok(result.notices.some((n) => n.includes("元に戻しました")));
  });
});
