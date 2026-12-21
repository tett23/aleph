import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";
import { normalize, type Config } from "./config.ts";
import type { Ctx } from "./ctx.ts";
import { ymd } from "./git.ts";

type Operation = { kind: string; exclude?: string[]; message?: string; scope?: { kind: string; exclude?: string[] } };

test("ADR 0328 I1, I2, I3, I7, I8, I9: the Git panel and the settings use the workspaces' switches", async (t) => {
  const operations: [string, Operation][] = [];
  const saves: (string[] | undefined)[] = [];
  const repository = { root: "/r", gitDir: "/r/.git", linked: false, branch: "main", hasHead: true, conflicted: false };
  const answers: Record<string, (cwd: string, operation: Operation) => unknown> = {
    repository: (cwd) => {
      if (cwd === "/broken") throw { kind: "read", message: "読めない <理由>" };
      return cwd === "/plain" ? null : repository;
    },
    // an automatic check reads one more path than the panel does, to tell the two apart
    status: (_cwd, { exclude }) => (exclude ? [{ xy: " M", path: "a.gm" }, { xy: " M", path: "checked.gm" }] : [{ xy: " M", path: "a.gm" }]),
    identity: () => ({ target: "/r/.git/config", exists: true, repository, missing: [] }),
    commit: () => ({ commit: { id: "1", summary: "s" }, skipped: [] }),
  };
  const fakeWindow = Object.assign(new EventTarget(), {
    setInterval: () => 0, setTimeout: () => 0,
    __TAURI_INTERNALS__: {
      metadata: { currentWindow: { label: "main" } },
      transformCallback: () => 0,
      invoke: async (command: string, args: { cwd: string; operation: Operation }) => {
        if (command !== "git_operation") return 0;
        operations.push([args.cwd, args.operation]);
        return answers[args.operation.kind](args.cwd, args.operation);
      },
    },
  });
  const element = () => ({ addEventListener: () => {}, append: () => {}, querySelector: () => null });
  const previous = ["window", "document", "setInterval"].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  Object.assign(globalThis, {
    window: fakeWindow,
    document: { body: element(), addEventListener: () => {}, querySelector: () => null, createElement: element },
  });
  const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  t.after(async () => {
    await server.close();
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });
  const { commit, mountGit } = await server.ssrLoadModule("/app/gitpanel.ts");
  const { mountTree } = await server.ssrLoadModule("/app/ui/tree.ts");

  const doc = (path: string, workspace: string) => ({ path, workspace, kind: "gm", text: "a", saved: "a" });
  const state = {
    workspace: null, workspaces: ["/r", "/r/book"], expanded: [], selected: [],
    panes: [{ tabs: [{ open: [doc("/r/a.gm", "/r"), doc("/r/book/a.gm", "/r/book")] }] }],
  };
  const context = (raw: Partial<Config>) => {
    const ctx = {
      config: normalize(raw), saveConfig: async () => { Object.assign(ctx.config, normalize(ctx.config)); },
      store: { get: () => state, subscribe: () => () => {}, dispatch: () => {} },
      save: async (paths?: string[]) => { saves.push(paths); return new Set<string>(); },
      sidebar: {}, settings: [], commands: [], decor: [], gitChanged: [], onRename: [], beforeRename: [], projects: [], titles: new Map(), editors: new Map(), view: {},
      refresh: () => {}, toast: () => {}, notify: (n: { message: string }) => assert.fail(n.message),
    } as unknown as Ctx;
    return ctx;
  };
  const section = (ctx: Ctx, id: string) => ctx.settings.find((s) => s.id === id)!;
  const press = (ctx: Ctx, id: string, dataset: Record<string, string>) =>
    section(ctx, id).onClick!({ closest: () => ({ dataset }) } as unknown as HTMLElement, ctx);

  await t.test("ADR 0328 I8: a commit by hand stages the same range whatever the switches are", async () => {
    for (const autoCommit of [true, false]) for (const chosen of [undefined, true, false]) {
      const ctx = context({ autoCommit, workspaces: ["/r", "/r/book"], workspaceAutoCommit: chosen === undefined ? {} : { "/r": chosen, "/r/book": chosen } });
      operations.length = saves.length = 0;
      assert.equal(await commit(ctx, "/r", "手動"), true);
      assert.equal(await commit(ctx, "/r", "適用の前", { here: true }), true);
      assert.deepEqual(operations.filter(([, o]) => o.kind === "commit"), [
        ["/r", { kind: "commit", message: "手動", scope: { kind: "repository" } }],
        ["/r", { kind: "commit", message: "適用の前", scope: { kind: "workspace" } }],
      ]);
      assert.deepEqual(saves, [undefined, ["/r/a.gm"]]);
      assert.deepEqual(operations.filter(([, o]) => o.kind === "status"), [["/r", { kind: "status" }], ["/r", { kind: "status" }]]);
    }
  });

  await t.test("ADR 0328 I1, I7, I9: the check at startup commits the workspace turned on, with its range and its sheets", async () => {
    const ctx = context({ workspaces: ["/r", "/r/book"], workspaceAutoCommit: { "/r/book": false } });
    operations.length = saves.length = 0;
    const today = ymd(new Date());
    globalThis.setInterval = (() => 0) as unknown as typeof setInterval;
    mountGit(ctx);
    for (let i = 0; i < 100 && !ctx.config.lastAutoCommit["/r"]; i++) await new Promise((done) => setTimeout(done, 5));
    assert.deepEqual(ctx.config.lastAutoCommit, { "/r": today });
    assert.deepEqual(operations, [
      ["/r", { kind: "repository" }],
      ["/r", { kind: "status", exclude: ["/r/book"] }],
      ["/r", { kind: "identity" }],
      ["/r", { kind: "commit", message: `Autosave ${today}`, scope: { kind: "automatic", exclude: ["/r/book"] } }],
      ["/r", { kind: "status" }],
    ]);
    assert.deepEqual(saves, [["/r/a.gm"]]);
    // the narrowed status does not reach the tree's marks
    const mark = (path: string) => ctx.decor.map((f) => f(path, ctx)).join("");
    assert.match(mark("/r/a.gm"), /dot/);
    assert.equal(mark("/r/checked.gm"), "");
  });

  await t.test("ADR 0328 I2: the whole switch leaves the choices, and its settings list no dates", async () => {
    const ctx = context({ workspaces: ["/r"], workspaceAutoCommit: { "/r": false }, lastAutoCommit: { "/r": "2026-12-21" } });
    ctx.config.autoCommit = false; // the check of mountGit does nothing
    mountGit(ctx);
    assert.doesNotMatch(await section(ctx, "saving").render(ctx), /最後の自動コミット|2026-12-21/);
    await press(ctx, "saving", { toggle: "autoCommit" });
    assert.equal(ctx.config.autoCommit, true);
    assert.deepEqual(ctx.config.workspaceAutoCommit, { "/r": false });
  });

  await t.test("ADR 0328 I2, I3: a workspace's switch writes its value alone, and removing it keeps the value", async () => {
    const ctx = context({ workspaces: ["/r", "/r/book"], workspaceAutoCommit: { "/r/book": true } });
    mountTree(ctx);
    await section(ctx, "workspaces").render(ctx);
    assert.deepEqual(ctx.config.workspaceAutoCommit, { "/r/book": true });
    await press(ctx, "workspaces", { autows: "/r" });
    assert.deepEqual(ctx.config.workspaceAutoCommit, { "/r": false, "/r/book": true });
    await press(ctx, "workspaces", { rmws: "0" });
    assert.deepEqual(ctx.config.workspaces, ["/r/book"]);
    assert.deepEqual(ctx.config.workspaceAutoCommit, { "/r": false, "/r/book": true });
    ctx.config.workspaces.push("/r");
    await press(ctx, "workspaces", { autows: "/r" });
    assert.deepEqual(ctx.config.workspaceAutoCommit, { "/r": true, "/r/book": true });
  });

  // ADR 0328, the texts of the rows
  await t.test("each workspace's row shows its text, and its switch only in a repository", async () => {
    const ctx = context({ workspaces: ["/r", "/off", "/plain", "/broken"], workspaceAutoCommit: { "/off": false }, lastAutoCommit: { "/r": "2026-12-21" } });
    mountTree(ctx);
    const rows = (await section(ctx, "workspaces").render(ctx)).split('<div class="item">').slice(1);
    const text = (i: number) => rows[i].match(/<small>(.*?)<\/small>/)![1];
    assert.equal(text(0), "/r<br>最後の自動コミット：2026-12-21");
    assert.equal(text(1), "/off<br>自動コミットを切っています");
    assert.equal(text(2), "/plain<br>Git のリポジトリではないため、自動コミットはしません");
    assert.equal(text(3), "/broken<br>読めない &lt;理由&gt;");
    assert.match(rows[0], /role="switch" aria-checked="true" aria-label="r の自動コミット" data-autows="\/r"/);
    assert.match(rows[1], /aria-checked="false"/);
    for (const row of rows.slice(2, 4)) assert.doesNotMatch(row, /role="switch"/);
    for (const row of rows.slice(0, 4)) assert.match(row, /外す/);
  });
});
