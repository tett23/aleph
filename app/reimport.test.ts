// Importing Markdown again into a changed manuscript, with a Rust side of its own (docs/adr/0368).
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { createServer, type ViteDevServer } from "vite";
import type { ImportRoute, Reimport, ReimportPick, ReimportPreview, Settled } from "./api.ts";
import type { NotifyOpts } from "./notify.ts";
import { handClock } from "./waiting-fixture.ts";

let server: ViteDevServer;
let api: typeof import("./api.ts").api;
let html: typeof import("./ui/reimport-html.ts");
let store: typeof import("./store.ts");
let convertToGm: typeof import("./mdconvert.ts").convertToGm;
before(async () => {
  server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
  ({ api } = (await server.ssrLoadModule("/app/api.ts")) as never);
  html = (await server.ssrLoadModule("/app/ui/reimport-html.ts")) as never;
  store = (await server.ssrLoadModule("/app/store.ts")) as never;
  ({ convertToGm } = (await server.ssrLoadModule("/app/mdconvert.ts")) as never);
});
after(() => server.close());

const settled = (open = 0, report: Partial<Settled["report"]> = {}): Settled => ({
  text: "", open, report: { checks: [], lost: [], moved: [], quotes: [], taken: [], ...report },
});
const place = (combined: string[] | null = ["はじめの段落は、役目を述べる。"]) => ({
  base: ["第一段落は、役割を述べる。"], author: ["第一段落は、役目を述べる。"], current: ["はじめの段落は、役割を述べる。"], combined, before: ["# 章", ""],
});
const preview = (over: Partial<ReimportPreview> = {}): ReimportPreview => ({
  source: "/w/p/01.md", destination: "/w/p/01.gm", project: "/w/p", format: "gfm", revision: "r", unchanged: false,
  base: "B", current: "O", author: "T", places: [place(), place(null)], settled: settled(2), diagnostics: [], orphans: [], ...over,
});
const state = (picks: (ReimportPick | null)[], s = settled(), at = 0) => ({ at, picks, settled: s, registerChapter: false, runCheck: true });
const save = (page: string) => /<span class="btn pri[^>]*data-ok[^>]*>/.exec(page)![0];

test("ADR 0368 I4: nothing is chosen at first, and only a choice for every place allows a save", () => {
  const none = html.reimportHtml(preview(), state([null, null]));
  assert.doesNotMatch(none, /class="on"|mside on/);
  assert.match(none, /あと 2 か所を選んでください/);
  assert.match(save(none), /disabled/);
  assert.match(save(html.reimportHtml(preview(), state(["author", null]))), /disabled/);
  assert.doesNotMatch(save(html.reimportHtml(preview(), state(["author", "both"]))), /disabled/);
});

test("ADR 0368 I4: each way to settle a place is shown as chosen, and the fitted text only when there is one", () => {
  const ways: [ReimportPick, string, number][] = [["combined", "合わせた文を使う", 1], ["author", "著者の直し", 1], ["current", "今の原稿", 1], ["both", "両方残す", 2]];
  for (const [pick, label, sides] of ways) {
    const page = html.reimportHtml(preview(), state([pick, null]));
    assert.match(page, new RegExp(`<span class="on" data-pick="0:${pick}">${label}</span>`));
    assert.equal(page.match(/class="mside on"/g)?.length, sides, pick);
  }
  const second = html.reimportHtml(preview(), state([null, null], settled(), 1));
  assert.doesNotMatch(second, /合わせた文/);
  assert.match(second, /選ぶ所（2 \/ 2）/);
});

test("ADR 0368 I7, I11, I14: the lines to look at and the marks that went or moved are listed", () => {
  const mark = (kind: "index" | "label" | "codeCaption", source: string, on: string, refs = 0) => ({ kind, source, on, refs });
  const page = html.reimportHtml(preview(), state(["author", "author"], settled(0, {
    checks: [{ line: 42, text: "<第三段落>", doubt: "twice" }],
    lost: [mark("index", "[index reading=じゅみょう: 寿命]", "第二段落は、寿命の"), mark("label", "@label sec-old", "## 古い節", 1)],
    moved: [
      { mark: mark("label", "@label sec-list", "## 表と一覧"), to: "## 表と箇条書き", line: 3 },
      { mark: mark("index", "[index reading=おもさ: 重さ]", "前"), to: "後", line: 9 },
    ],
    quotes: ["it’s"],
    taken: [{ line: 12, before: ["前の文"], after: ["後の文"] }],
  })));
  assert.match(page, /確かめる所（1）[\s\S]*42 行目　同じ行が二か所に入りました：&lt;第三段落&gt;/);
  assert.match(page, /付け先の無くなった記法（2）[\s\S]*索引「寿命」[\s\S]*ラベル sec-old[\s\S]*ほかの 1 か所が/);
  assert.match(page, /付け先が変わった記法（1）[\s\S]*ラベル sec-list[\s\S]*## 表と一覧 → ## 表と箇条書き/);
  assert.match(page, /<details><summary>直された段落に戻した索引（1）/);
  assert.match(page, /取り込まなかった引用符の直し（1）/);
  assert.match(page, /取り込む著者の直し（1）[\s\S]*12 行目[\s\S]*前の文[\s\S]*後の文/);
  assert.match(page, /記法 2 個は原稿に入りません/);
  // not on the screen: the words of Git (docs/adr/0063)
  assert.doesNotMatch(page, /マージ|コンフリクト|競合/);
});

type Doc = { path: string; text: string; saved: string };
/** Runs an import with the answers to its questions in order, and gives what it did. */
const run = async (o: {
  routes: ImportRoute[]; again?: Reimport; answers?: (number | null)[]; settle?: () => Promise<{ picks: ReimportPick[]; registerChapter: boolean; runCheck: boolean } | null>;
  docs?: Doc[]; saves?: boolean; undoError?: string;
}) => {
  const did: string[] = [];
  const notes: NotifyOpts[] = [];
  const asked: { title: string; message: string; options: string[] }[] = [];
  const offered: string[][] = [];
  const answers = [...(o.answers ?? [])];
  const routes = [...o.routes];
  let docs = o.docs ?? [];
  let disk = "前";
  const state = { ...store.initialState() };
  const live = () => docs.reduce((s, d) => store.reduce(s, {
    type: "open", newTab: true, docs: [{ ...d, kind: "gm", project: "/w/p", workspace: "/w", grid: { chars: 40, lines: 20, vertical: false } } as never],
  }), state);
  const fake: Record<string, unknown> = {
    locateImport: async (_s: string, _p: string, to?: string) => (did.push(`locate ${to ?? ""}`.trim()), routes.shift()!),
    previewReimport: async () => (did.push("preview"), o.again ?? { kind: "ready", ...preview() }),
    exists: async () => true,
    readText: async () => disk,
    saveReimport: async (...a: unknown[]) => (disk = "新", did.push(`save ${JSON.stringify(a[5])}`), {
      destination: "/w/p/01.gm", project: "/w/p", chapterRegistered: false, workspace: "/w",
      settled: settled(0, { checks: [{ line: 42, text: "行", doubt: "leftOver" }], lost: [{ kind: "label", source: "@label a", on: "## 節", refs: 0 }] }),
      undo: [{ path: "/w/p/01.gm", before: "新", after: "旧" }],
    }),
    recordImport: async () => void did.push("record"),
    previewManuscriptConversion: async (source: string, _p: string, _f: string, _t: string, to?: string) => (did.push(`whole ${to ?? ""}`.trim()), { kind: "done", value: {
      source, destination: to ?? "/w/p/01.gm", project: "/w/p", format: "gfm", overwrite: true, revision: "r", sourceText: "", existingGm: "", gm: "", diagnostics: [], rawStderr: "",
    } }),
    saveManuscriptConversion: async () => (did.push("save whole"), { kind: "done", value: { destination: "/w/p/01.gm", project: "/w/p", chapterRegistered: false } }),
    newStop: async () => 1,
    listTree: async () => [],
    treeMoveWrite: async (plan: { writes: unknown[] }) => (disk = o.undoError ? disk : "旧", did.push(`undo ${JSON.stringify(plan.writes)}`), { moved: false, error: o.undoError ?? null, remainingWrites: [] }),
  };
  Object.assign(api, fake);
  const ctx = {
    store: {
      get: live,
      dispatch: (a: { type: "edit" | "saved"; path: string; text: string }) =>
        void (docs = docs.map((d) => (d.path === a.path ? { ...d, [a.type === "edit" ? "text" : "saved"]: a.text } : d))),
    }, projects: ["/w/p"], editors: new Map(), titles: new Map(), refresh() {},
    open: async (paths: string[], at?: { line: number }) => void did.push(`open ${paths[0]}${at ? `:${at.line}` : ""}`),
    save: async (paths: string[]) => {
      did.push(`save sheet ${paths[0]}`);
      if (o.saves === false) return new Set();
      docs = docs.map((d) => ({ ...d, saved: d.text }));
      return new Set(paths);
    },
    toast: (message: string) => void did.push(message),
    notify: (n: NotifyOpts) => (notes.push(n), { id: 1, dismiss() {}, update() {} }),
  };
  await convertToGm(ctx as never, "/w/p/01.md", {
    pickFormat: async (_s, options) => (offered.push(options.map((x) => x.format)), options[0].format),
    confirmPreview: async () => ({ registerChapter: false, runCheck: false }),
    ask: async (title, message, options) => (asked.push({ title, message, options }), answers.shift() ?? null),
    clock: handClock().clock,
    settle: o.settle ?? (async () => ({ picks: ["author", "current"], registerChapter: false, runCheck: false })),
  });
  const type = (text: string) => void (docs = docs.map((d) => ({ ...d, text })));
  return { did, notes, asked, offered, type, docs: () => docs };
};
const again: ImportRoute = { kind: "again", destination: "/w/p/01.gm", dialect: "zenn", other: null };
const tick = () => new Promise((r) => setTimeout(r));

test("ADR 0368 I5: the unsaved manuscript is saved first, and the import stops when it cannot be or when the editor stops", async () => {
  const docs = [{ path: "/w/p/01.gm", text: "直した", saved: "前" }];
  const done = await run({ routes: [again], docs });
  assert.deepEqual(done.did.slice(0, 4), ["locate", "save sheet /w/p/01.gm", "preview", 'save ["author","current"]']);
  assert.deepEqual(done.offered, [["zenn", "gfm"]], "the dialect of the record comes first");
  assert.deepEqual((await run({ routes: [again], docs, saves: false })).did, ["locate", "save sheet /w/p/01.gm"]);
  assert.deepEqual((await run({ routes: [again], settle: async () => null })).did, ["locate", "preview"]);
});

test("ADR 0368 I1, I6: without a change of the author nothing is written", async () => {
  const { did } = await run({ routes: [again], again: { kind: "ready", ...preview({ unchanged: true }) } });
  assert.deepEqual(did, ["locate", "preview", "前の取り込みから変わった所はありません"]);
});

test("ADR 0368 I5: the notification stays, opens the lines to look at, and puts the files back", async () => {
  const { did, notes } = await run({ routes: [again] });
  const [note] = notes;
  assert.equal(note.sticky, true);
  assert.match(note.message, /42 行目　一方が消したか直した行が、別の所に残っています：行[\s\S]*@label a/);
  assert.deepEqual(note.actions!.map((a) => a.label), ["42 行目を開く", "無くなった記法を写す", "元に戻す"]);
  note.actions![0].run();
  assert.equal(did.at(-1), "open /w/p/01.gm:42");
  note.actions![2].run();
  await tick();
  assert.ok(did.includes('undo [{"path":"/w/p/01.gm","before":"新","after":"旧"}]'));
  // changed since
  const later = await run({ routes: [again], undoError: "原稿が変わっています" });
  later.notes[0].actions![2].run();
  await tick();
  assert.match(later.notes[1].message, /変えていません.*原稿が変わっています/);
  const unsaved = await run({ routes: [again], docs: [{ path: "/w/p/01.gm", text: "前", saved: "前" }] });
  unsaved.type("保存の後の直し");
  unsaved.notes[0].actions![2].run();
  await tick();
  assert.match(unsaved.notes[1].message, /未保存の直し/);
  assert.ok(!unsaved.did.some((x) => x.startsWith("undo")));
});

test("ADR 0368 I5: the open manuscript follows the import and the way back, and unsaved text stays", async () => {
  const path = "/w/p/01.gm";
  const open = await run({ routes: [again], docs: [{ path, text: "前", saved: "前" }] });
  assert.deepEqual(open.docs(), [{ path, text: "新", saved: "新" }]);
  open.notes[0].actions![2].run();
  await tick();
  assert.deepEqual(open.docs(), [{ path, text: "旧", saved: "旧" }]);
  api.readText = async () => { throw new Error("読めません"); };
  api.exists = async () => { throw new Error("読めません"); };
  const { followOwnWrite } = (await server.ssrLoadModule("/app/watchmount.ts")) as typeof import("./watchmount.ts");
  await followOwnWrite({ store: { get: () => store.initialState() }, editors: new Map() } as never, path);
});

test("ADR 0368 I10: a manuscript without a record is recorded, written over, or left", async () => {
  const none: ImportRoute = { kind: "noBase", destination: "/w/p/x.gm", reason: "記録を読めません" };
  const record = await run({ routes: [none], answers: [0] });
  assert.deepEqual(record.did.slice(0, 2), ["locate", "record"]);
  assert.match(record.asked[0].message, /記録を読めません[\s\S]*もう原稿に入っているときに選んでください/);
  assert.deepEqual(record.asked[0].options, ["この Markdown を取り込み済みとして記録する", "上書きする"]);
  assert.deepEqual((await run({ routes: [none], answers: [1] })).did.slice(0, 3), ["locate", "whole /w/p/x.gm", "save whole"]);
  assert.deepEqual((await run({ routes: [none], answers: [null] })).did, ["locate"]);
  // a record that cannot be converted any more is found at the preview
  const later = await run({ routes: [again], again: { kind: "noBase", reason: "変換できません" }, answers: [null] });
  assert.deepEqual(later.did, ["locate", "preview"]);
  assert.match(later.asked[0].message, /変換できません/);
});

test("ADR 0368 I10: the editor is asked where a renamed file leaves the pair open", async () => {
  const missing: ImportRoute = { kind: "missing", manuscript: "/w/p/01.gm" };
  const lost = await run({ routes: [missing], answers: [null] });
  assert.match(lost.asked[0].message, /前に取り込んだ 01\.gm が見つかりません/);
  assert.deepEqual(lost.did, ["locate"]);
  assert.equal((await run({ routes: [missing], answers: [0] })).did[1], "whole");

  const other: ImportRoute = { kind: "again", destination: "/w/p/01.gm", dialect: "gfm", other: "/w/p/00.md" };
  const refused = await run({ routes: [other], answers: [null] });
  assert.match(refused.asked[0].message, /この原稿は 00\.md から取り込みました。01\.md を、その新しい版として使いますか/);
  assert.deepEqual(refused.did, ["locate"]);

  const renamed: ImportRoute = { kind: "renamed", manuscripts: ["/w/p/00.gm"], sources: ["/w/p/00.md"] };
  const used = await run({ routes: [renamed, { ...other, destination: "/w/p/00.gm" }], answers: [0] });
  assert.equal(used.asked.length, 1, "the same question is not asked twice");
  assert.deepEqual(used.did.slice(0, 3), ["locate", "locate /w/p/00.gm", "preview"]);
  assert.equal((await run({ routes: [renamed], answers: [1] })).did[1], "whole");

  const two: ImportRoute = { kind: "choose", manuscripts: ["/w/p/one/01.gm", "/w/p/two/01.gm"] };
  const picked = await run({ routes: [two, again], answers: [1] });
  assert.equal(picked.did[1], "locate /w/p/two/01.gm");
  assert.deepEqual(picked.asked[0].options, ["one/01.gm", "two/01.gm"], "files of one name are told apart");
});
