import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";
import { normalize } from "./config.ts";
import type { Ctx } from "./ctx.ts";
import { choiceQuestion, conflictsHtml, marksNotice } from "./git-conflicts.ts";
import type { GitUnsettled } from "./git-ipc.ts";
import type { NotifyOpts } from "./notify.ts";

const marks = (path: string, ...places: [number, number][]): GitUnsettled =>
  ({ kind: "marks", path, places: places.map(([start, end]) => ({ start, end })) });
const cover: GitUnsettled = { kind: "choice", path: "images/cover.png", reason: "binary" };
const gone: GitUnsettled = { kind: "choice", path: "b.gm", reason: "oneSide" };
const chapter = marks("chapters/01.gm", [12, 18], [30, 34]);

test("ADR 0366 A1: the notice names the first place, and counts the others", () => {
  assert.deepEqual(marksNotice([cover, chapter, marks("chapters/02.gm", [1, 5])]), {
    message: "error[A02023]: Git の競合の跡が残っているため、コミットしませんでした。chapters/01.gm の 12 行目から 18 行目（ほか 2 か所）です。残す文だけにして、<<<<<<< から >>>>>>> までの印の行を消してから、もう一度コミットしてください。",
    level: "error", path: "chapters/01.gm", line: 12,
  });
  assert.match(marksNotice([marks("a.gm", [1, 5])])!.message, /a\.gm の 1 行目から 5 行目です。/);
  assert.equal(marksNotice([cover]), null);
  assert.equal(marksNotice([]), null);
});

test("ADR 0366 A1, A3: the list shows the places and the reasons, and says when all is settled", () => {
  const html = conflictsHtml([chapter, cover, gone, { kind: "choice", path: "<c>.gm", reason: "notMerged" }]);
  assert.match(html, /chapters\/01\.gm<\/span><button [^>]*data-line="12">12 行目から 18 行目<\/button><button [^>]*data-line="30">30 行目から 34 行目<\/button>/);
  assert.match(html, /images\/cover\.png<\/span><span class="why">文字のファイルではないので、合わせられません</);
  assert.match(html, /b\.gm<\/span><span class="why">一方で消され、もう一方で直されています</);
  assert.match(html, /&lt;c&gt;\.gm<\/span><span class="why">文として合わせないファイルです</);
  assert.match(conflictsHtml([]), /競合はすべて直っています。コミットすると、統合が終わります。/);
  assert.match(conflictsHtml("読めない <理由>"), /読めない &lt;理由&gt;/);
});

test("ADR 0366 A4: the question lists the files that cannot be merged as text", () => {
  assert.deepEqual(choiceQuestion([cover, gone]), {
    title: "次のファイルは、両方で変わりましたが、文として合わせられません。\n今あるファイルのまま決めて、コミットしますか。",
    message: "images/cover.png    文字のファイルではないので、合わせられません\nb.gm    一方で消され、もう一方で直されています",
    option: "今のファイルで決めてコミット",
    paths: ["images/cover.png", "b.gm"],
  });
});

type Operation = { kind: string; decided?: string[] };
type Dialog = { html: string; press: (part: "[data-i]" | "[data-x]") => void };

test("ADR 0366 A1, A2, A3, A4: the Git panel stops a commit and shows where to settle", async (t) => {
  const conflict = (unsettled: GitUnsettled[]) => ({ kind: "conflict", message: "競合", unsettled });
  const operations: Operation[] = [];
  let conflicted = true;
  let unsettled: GitUnsettled[] = [];
  let commits: (() => unknown)[] = [];
  const answers: Record<string, () => unknown> = {
    repository: () => ({ root: "/r", gitDir: "/r/.git", linked: false, branch: "main", hasHead: true, conflicted }),
    status: () => [], history: () => [], conflicts: () => unsettled,
    identity: () => ({ target: "/r/.git/config", exists: true, repository: null, missing: [] }),
    commit: () => commits.shift()!(),
  };
  const stop = (list: GitUnsettled[]) => () => { throw conflict(list); };
  const done = () => ({ commit: { id: "1", summary: "s" }, skipped: [] });
  const fakeWindow = Object.assign(new EventTarget(), {
    setInterval: () => 0, setTimeout: () => 0,
    __TAURI_INTERNALS__: {
      metadata: { currentWindow: { label: "main" } },
      transformCallback: () => 0,
      invoke: async (command: string, args: { operation: Operation }) => {
        if (command !== "git_operation") return 0;
        operations.push(args.operation);
        return answers[args.operation.kind]();
      },
    },
  });
  const dialogs: Dialog[] = [];
  const createElement = () => {
    const listeners: Record<string, (e: unknown) => void> = {};
    const element = { addEventListener: (name: string, f: (e: unknown) => void) => { listeners[name] = f; }, append: () => {}, remove: () => {}, querySelector: () => null };
    const press = (part: string) => {
      const target = { closest: (wanted: string) => (wanted === part ? { dataset: { i: "0" } } : null) };
      const event = { target, button: 0, detail: 1, preventDefault: () => {}, stopPropagation: () => {} };
      (listeners.mouseup ?? listeners.click)(event);
    };
    return {
      ...element, content: { firstElementChild: element },
      set innerHTML(html: string) { if (html.includes("choice")) dialogs.push({ html, press }); },
    };
  };
  const previous = ["window", "document", "setInterval"].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  Object.assign(globalThis, {
    window: fakeWindow, setInterval: () => 0,
    document: { body: createElement(), addEventListener: () => {}, removeEventListener: () => {}, querySelector: () => null, createElement },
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

  const notices: NotifyOpts[] = [];
  const opened: unknown[] = [];
  const refreshed: unknown[] = [];
  const context = () => {
    operations.length = notices.length = opened.length = refreshed.length = dialogs.length = 0;
    const state = { workspace: "/r", workspaces: ["/r"], expanded: [], selected: [], panes: [] };
    return {
      config: normalize({ autoCommit: false, workspaces: ["/r"] }), saveConfig: async () => {},
      store: { get: () => state, subscribe: () => () => {}, dispatch: () => {} },
      save: async () => new Set<string>(),
      open: async (...args: unknown[]) => void opened.push(["open", ...args]),
      sidebar: {}, settings: [], commands: [], decor: [], gitChanged: [], projects: [], view: {},
      editors: new Map(["/r/chapters/01.gm", "/r/a.gm"].map((path) => [path, { goto: (line: number) => void opened.push(["goto", path, line]), refreshMarks: () => {} }])),
      refresh: (what: unknown) => void refreshed.push(what), toast: () => {}, notify: (n: NotifyOpts) => void notices.push(n),
    } as unknown as Ctx;
  };
  const committed = () => operations.filter((o) => o.kind === "commit").map((o) => o.decided);
  const until = async (ready: () => boolean) => {
    for (let i = 0; i < 200 && !ready(); i++) await new Promise((next) => setTimeout(next, 5));
    assert.ok(ready());
  };

  await t.test("ADR 0366 A1, A2: marks stop the commit with one lasting notice, whose button opens the first place", async () => {
    const ctx = context();
    commits = [stop([cover, chapter])];
    assert.equal(await commit(ctx, "/r", "合わせる"), false);
    assert.equal(dialogs.length, 0);
    assert.equal(notices.length, 1);
    assert.equal(notices[0].sticky, true);
    assert.match(notices[0].message, /12 行目から 18 行目（ほか 1 か所）/);
    assert.deepEqual(notices[0].actions!.map((a) => a.label), ["直す場所を開く"]);
    assert.deepEqual(refreshed, [["sidebar"]]);
    notices[0].actions![0].run();
    await until(() => opened.length === 2);
    assert.deepEqual(opened, [["open", ["/r/chapters/01.gm"], { line: 12 }], ["goto", "/r/chapters/01.gm", 12]]);
  });

  await t.test("ADR 0366 A4: files without a mark are committed only after the writer decides", async () => {
    const ctx = context();
    commits = [stop([cover]), stop([gone]), done];
    const result = commit(ctx, "/r", "合わせる");
    await until(() => dialogs.length === 1);
    assert.match(dialogs[0].html, /images\/cover\.png {4}文字のファイル/);
    assert.match(dialogs[0].html, /今のファイルで決めてコミット/);
    assert.deepEqual(committed(), [undefined]);
    dialogs[0].press("[data-i]");
    await until(() => dialogs.length === 2);
    dialogs[1].press("[data-i]");
    assert.equal(await result, true);
    assert.deepEqual(committed(), [undefined, ["images/cover.png"], ["images/cover.png", "b.gm"]]);
    assert.deepEqual(notices, []);
  });

  await t.test("ADR 0366 A4: やめる makes no commit", async () => {
    const ctx = context();
    commits = [stop([cover])];
    const result = commit(ctx, "/r", "合わせる");
    await until(() => dialogs.length === 1);
    dialogs[0].press("[data-x]");
    assert.equal(await result, false);
    assert.deepEqual(committed(), [undefined]);
    assert.deepEqual(notices, []);
  });

  // ADR 0366: a conflict that Rust reports without a list, as before
  await t.test("a conflict without a list is told with its own text", async () => {
    const ctx = context();
    commits = [stop([])];
    assert.equal(await commit(ctx, "/r", "合わせる"), false);
    assert.deepEqual(notices.map((n) => n.message), ["競合"]);
  });

  await t.test("ADR 0366 A1, A2, A3: the panel lists the places above the button, opens them, and clears the list", async () => {
    const ctx = context();
    mountGit(ctx);
    const el = { innerHTML: "" } as HTMLElement;
    unsettled = [marks("a.gm", [3, 7])];
    await ctx.sidebar.git!.render(el, ctx);
    assert.ok(el.innerHTML.indexOf("3 行目から 7 行目") < el.innerHTML.indexOf('data-a="commit"'));
    assert.ok(el.innerHTML.includes("3 行目から 7 行目"));
    const dataset = { a: "place", path: "a.gm", line: "3" };
    await (el.onclick as (e: unknown) => unknown)({ target: { closest: () => ({ dataset }) } });
    assert.deepEqual(opened, [["open", ["/r/a.gm"], { line: 3 }], ["goto", "/r/a.gm", 3]]);
    unsettled = [];
    await ctx.sidebar.git!.render(el, ctx);
    assert.match(el.innerHTML, /競合はすべて直っています。/);
    conflicted = false;
    operations.length = 0;
    await ctx.sidebar.git!.render(el, ctx);
    assert.doesNotMatch(el.innerHTML, /競合/);
    assert.ok(!operations.some((o) => o.kind === "conflicts"));
  });
});
