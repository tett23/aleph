// The theorem settings of a LaTeX import and the sheet of style.toml, with a Rust side of its own (docs/adr/0369);
// and the waits, the stop and the limits of an import, in the real notifications with a clock moved by hand (docs/adr/0374).
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { createServer, type ViteDevServer } from "vite";
import type { ImportSheets, StyleAddition } from "./api.ts";
import type { TextChange } from "./editor/types.ts";
import type { ConversionPreview } from "./mdconvert.ts";
import type { Notifications, NotifyOpts } from "./notify.ts";
import { startViews, type Views } from "./preview/view-fixture.ts";
import { handClock } from "./waiting-fixture.ts";

let server: ViteDevServer;
let api: typeof import("./api.ts").api;
let store: typeof import("./store.ts");
let mdconvert: typeof import("./mdconvert.ts");
before(async () => {
  server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
  ({ api } = (await server.ssrLoadModule("/app/api.ts")) as never);
  store = (await server.ssrLoadModule("/app/store.ts")) as never;
  mdconvert = (await server.ssrLoadModule("/app/mdconvert.ts")) as never;
});
after(() => server.close());

const SOURCE = "/w/p/tex/01.tex";
const STYLE = "/w/p/style.toml";
const TOML = "\n[paragraph-styles.thm]\n\n[theorems.thm]\nname = \"定理\"\n";
const added = [
  { environment: "thm", style: "thm", example: "定理 1.1", numbered: true, shares: null },
  { environment: "lem*", style: "lem-", example: "補題 1.1", numbered: true, shares: "定理" },
  { environment: "rem", style: "rem", example: "<注>", numbered: false, shares: null },
];
const append: StyleAddition = { status: "append", toml: TOML, added };
const blocked: StyleAddition = { status: "blocked", reason: "style.toml がシンボリックリンクです", toml: TOML, added };
const preview = (over: Partial<ConversionPreview> = {}): ConversionPreview => ({
  source: SOURCE, destination: "/w/p/tex/01.gm", project: "/w/p", format: "latex", overwrite: false, revision: "r",
  sourceText: "\\a", existingGm: null, gm: "a", diagnostics: [], rawStderr: "", style: { status: "none" }, ...over,
});

type Sheet = { path: string; text: string; saved: string };
type World = {
  disk: Map<string, string>;
  text: (path: string) => string;
  type: (path: string, text: string) => void;
  compose: (path: string, on: boolean) => void;
  undo: (path: string) => void;
  locked: (path: string) => boolean;
  save: (path: string) => void;
};
/** Converts 01.tex with these sheets open, and gives what is left in the sheets and on the disk. */
const run = async (o: {
  sheets?: Sheet[]; disk?: string; style?: StyleAddition; appendStyle?: boolean; register?: boolean; cancel?: boolean;
  whilePreview?: (w: World) => void; whileSaving?: (w: World) => void; fail?: boolean; conflicts?: number;
}) => {
  const disk = new Map<string, string>();
  let docs: Sheet[] = [{ path: SOURCE, text: "\\a", saved: "\\a" }, ...(o.sheets ?? [])];
  const style = docs.find((d) => d.path === STYLE);
  if (o.disk !== undefined || style) disk.set(STYLE, o.disk ?? style!.saved);
  const composing = new Set<string>();
  const undo = new Map<string, string[]>();
  const edits: { path: string; changes: TextChange[] }[] = [];
  const set = (path: string, key: "text" | "saved", text: string) => void (docs = docs.map((d) => (d.path === path ? { ...d, [key]: text } : d)));
  const text = (path: string) => docs.find((d) => d.path === path)!.text;
  const step = (path: string, next: string) => {
    undo.set(path, [...(undo.get(path) ?? []), text(path)]);
    set(path, "text", next);
  };
  const editors = new Map(docs.map(({ path }) => [path, {
    text: () => text(path),
    composing: () => composing.has(path),
    apply: (changes: TextChange[]) => {
      edits.push({ path, changes });
      step(path, changes.reduceRight((t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to ?? c.from), text(path)));
    },
    fromOutside: (next: string) => { if (!composing.has(path)) step(path, next); },
  }]));
  const notes: NotifyOpts[] = [];
  const toasts: string[] = [];
  const asked: ImportSheets[] = [];
  const saves: { sheets: ImportSheets; appendStyle: boolean }[] = [];
  const ctx = {
    store: {
      get: () => docs.reduce((s, d) => store.reduce(s, {
        type: "open", newTab: true, docs: [{ ...d, kind: "toml", project: "/w/p", workspace: "/w", grid: { chars: 40, lines: 20, vertical: false } } as never],
      }), store.initialState()),
      dispatch: (a: { type: "edit" | "saved"; path: string; text: string }) => set(a.path, a.type === "edit" ? "text" : "saved", a.text),
    },
    projects: ["/w/p"], editors, titles: new Map(), view: {}, refresh: () => {},
    moveLocked: undefined as ((path: string) => boolean) | undefined,
    open: async () => {},
    toast: (message: string) => void toasts.push(message),
    notify: (n: NotifyOpts) => (notes.push(n), { dismiss: () => {} }),
  };
  const world: World = {
    disk, text, type: step,
    compose: (path, on) => void (on ? composing.add(path) : composing.delete(path)),
    undo: (path) => set(path, "text", undo.get(path)!.pop()!),
    locked: (path) => !!ctx.moveLocked?.(path),
    save: (path) => { disk.set(path, text(path)); set(path, "saved", text(path)); },
  };
  Object.assign(api, {
    newStop: async () => 1,
    exists: async (path: string) => disk.has(path),
    readText: async (path: string) => disk.get(path)!,
    listTree: async () => [],
    mergeThreeWay: async (base: string, ours: string, theirs: string) => {
      assert.ok(theirs.startsWith(base));
      return { text: ours + theirs.slice(base.length), conflicts: o.conflicts ?? 0, chunks: [] };
    },
    previewManuscriptConversion: async (...a: unknown[]) => {
      asked.push(a[5] as ImportSheets);
      return { kind: "done", value: preview({ style: o.style ?? append }) };
    },
    saveManuscriptConversion: async (...a: unknown[]) => {
      const [sheets, appendStyle] = [a[8] as ImportSheets, a[9] as boolean];
      saves.push({ sheets, appendStyle });
      const given = sheets.drafts[STYLE] ?? sheets.styleSaved ?? disk.get(STYLE) ?? "";
      await Promise.resolve();
      o.whileSaving?.(world);
      if (o.fail) throw new Error("書けません");
      if (appendStyle) disk.set(STYLE, given + TOML);
      return { kind: "done", value: { destination: "/w/p/tex/01.gm", project: "/w/p", chapterRegistered: !!o.register, styleAppended: appendStyle } };
    },
  });
  await mdconvert.convertToGm(ctx as never, SOURCE, {
    pickFormat: async () => "latex",
    confirmPreview: async () => {
      o.whilePreview?.(world);
      return o.cancel ? null : { registerChapter: !!o.register, runCheck: false, appendStyle: o.appendStyle ?? true };
    },
  });
  const saved = (path: string) => docs.find((d) => d.path === path)!.saved;
  return { world, disk, asked, saves, notes, toasts, edits, saved, ctx };
};
const open = (text: string, saved = text): Sheet => ({ path: STYLE, text, saved });

test("ADR 0369 I5, I7: the settings go to the end of the sheet as one edit, and one undo takes only them back", async () => {
  const r = await run({ sheets: [open("a = 2", "a = 1")], register: true });
  assert.deepEqual(r.saves, [{ sheets: { drafts: { [STYLE]: "a = 2" }, styleSaved: "a = 1" }, appendStyle: true }]);
  assert.deepEqual(r.edits, [{ path: STYLE, changes: [{ from: 5, insert: TOML }] }]);
  assert.equal(r.world.text(STYLE), `a = 2${TOML}`);
  assert.equal(r.saved(STYLE), r.disk.get(STYLE));
  assert.deepEqual(r.toasts, ["01.gm を保存しました（style.toml に定理などの設定を足しました、manifest.toml の chapters に登録しました）"]);
  assert.deepEqual(r.notes, []);
  r.world.undo(STYLE);
  assert.equal(r.world.text(STYLE), "a = 2");
  assert.equal(r.ctx.moveLocked, undefined);
});

test("ADR 0369 I5: a save that fails leaves the unsaved changes in the sheet", async () => {
  const r = await run({ sheets: [open("a = 2", "a = 1")], fail: true });
  assert.equal(r.world.text(STYLE), "a = 2");
  assert.equal(r.saved(STYLE), "a = 1");
  assert.deepEqual(r.edits, []);
  assert.match(r.notes[0].message, /書けません/);
  assert.equal(r.ctx.moveLocked, undefined);
});

test("ADR 0369 I5: what is typed while the files are written stays with the settings", async () => {
  let locked = false;
  const r = await run({
    sheets: [open("a = 2", "a = 1")],
    whileSaving: (w) => { locked = w.locked(STYLE); w.type(STYLE, "b = 1\na = 2"); },
  });
  assert.ok(locked);
  assert.equal(r.world.text(STYLE), `b = 1\na = 2${TOML}`);
  assert.equal(r.saved(STYLE), `a = 2${TOML}`);
  assert.deepEqual(r.notes, []);
});

test("ADR 0369 I5: when both cannot be kept, the sheet keeps what was typed, the disk the settings, and the writer is asked", async () => {
  const r = await run({ sheets: [open("a = 2", "a = 1")], conflicts: 1, whileSaving: (w) => w.type(STYLE, "a = 2 # 続き") });
  assert.equal(r.world.text(STYLE), "a = 2 # 続き");
  assert.equal(r.disk.get(STYLE), `a = 2${TOML}`);
  assert.equal(r.notes.length, 1);
  assert.match(r.notes[0].message, /食い違っています/);
});

test("ADR 0369 I5: the settings wait for a composition that began while the files were written", async () => {
  const r = await run({
    sheets: [open("a = 1")],
    whileSaving: (w) => {
      w.compose(STYLE, true);
      setTimeout(() => { w.type(STYLE, "漢 = 1\na = 1"); w.compose(STYLE, false); }, 120);
    },
  });
  assert.equal(r.world.text(STYLE), `漢 = 1\na = 1${TOML}`);
});

test("ADR 0369 I5: a change outside while the sheet was held is found after the save", async () => {
  const r = await run({ sheets: [open("a = 1")], fail: true, whileSaving: (w) => void w.disk.set(STYLE, "a = 9") });
  assert.equal(r.world.text(STYLE), "a = 9");
});

test("ADR 0369 I6: a composition in the sheet stops the save", async () => {
  const r = await run({ sheets: [open("a = 1")], whilePreview: (w) => w.compose(STYLE, true) });
  assert.deepEqual(r.saves, []);
  assert.match(r.notes[0].message, /style\.toml のシートで日本語の変換を確定してから/);
});

test("ADR 0369 I4: a cancelled import, one without the mark, and one that Golem refuses leave the sheet alone", async () => {
  for (const o of [{ cancel: true }, { appendStyle: false }, { style: blocked }, { style: { status: "none" } as StyleAddition }]) {
    const r = await run({ sheets: [open("a = 2", "a = 1")], ...o });
    assert.equal(r.world.text(STYLE), "a = 2");
    assert.equal(r.saved(STYLE), "a = 1");
    assert.ok(r.saves.every((s) => !s.appendStyle));
    const unmarked = "appendStyle" in o;
    assert.deepEqual(
      r.notes.map(({ message, level, sticky }) => ({ message, level, sticky })),
      unmarked ? [{ message: "warning[A14044]: 01.gm を保存しました。定理などの設定が足りないので、まだ組めません。もう一度「原稿に変換」を選ぶと足せます", level: "warning", sticky: true }] : [],
    );
  }
});

test("ADR 0369 I3: the save sends the sheets as they are then, with the drafts of the preview that were saved meanwhile", async () => {
  const part = { path: "/w/p/tex/parts/a.tex", text: "新", saved: "旧" };
  const far = { path: "/w/p/b.tex", text: "新", saved: "旧" };
  const r = await run({
    sheets: [open("a = 1"), part, far],
    whilePreview: (w) => { w.save(part.path); w.type(STYLE, "a = 2"); },
  });
  assert.deepEqual(r.asked, [{ drafts: { [part.path]: "新" }, styleSaved: "a = 1" }]);
  assert.deepEqual(r.saves[0].sheets, { drafts: { [part.path]: "新", [STYLE]: "a = 2" }, styleSaved: "a = 1" });
});

// ADR 0369: the section of the preview
test("the preview shows the settings that Golem gives, and nothing when there are none", () => {
  const plain = mdconvert.buildPreviewHtml(preview());
  assert.doesNotMatch(plain, /定理などの設定|data-style/);
  const html = mdconvert.buildPreviewHtml(preview({ style: append }));
  assert.match(html, /定理などの設定（3）/);
  assert.match(html, /<td>thm<\/td><td>定理 1\.1<\/td><td>章ごと<\/td><td>thm<\/td>/);
  assert.match(html, /<td>lem\*<\/td><td>補題 1\.1<\/td><td>「定理」と続き番号<\/td><td>lem-<\/td>/);
  assert.match(html, /<td>rem<\/td><td>&lt;注&gt;<\/td><td>なし<\/td><td>rem<\/td>/);
  // a parser drops the first line break of a <pre>
  assert.ok(html.includes(`<details open><summary>足す内容</summary><pre>\n${TOML.replaceAll('"', "&quot;")}</pre>`));
  assert.match(html, /<input type="checkbox" data-style checked> 保存するときに style\.toml に足す/);
  assert.match(html, /<p[^>]*data-style-off hidden>足すまで、この原稿は組めません<\/p>/);
  assert.doesNotMatch(html, /保存していない変更|data-copy-style/);
  assert.match(mdconvert.buildPreviewHtml(preview({ style: append, styleUnsaved: true })), /style\.toml には、保存していない変更があります。その変更も一緒に保存します[\s\S]*data-style/);
});

test("the preview gives the reason and a copy when Golem would not append", () => {
  const html = mdconvert.buildPreviewHtml(preview({ style: blocked, styleUnsaved: true }));
  assert.match(html, /style\.toml がシンボリックリンクです/);
  assert.match(html, /data-copy-style[^>]*>足す内容をコピー/);
  assert.doesNotMatch(html, /data-style |保存していない変更|末尾に足します/);
  assert.match(html, /data-ok/);
});

test("only the lines of the source are marked in the preview", () => {
  const diagnostic = { line: 1, column: 1, severity: "warning", code: "G10100", message: "未対応", snippet: null, isPreamble: false, isUnsupported: true, outputLine: null };
  const marked = (file: string | null) => mdconvert.buildPreviewHtml(preview({ diagnostics: [{ ...diagnostic, file }] }));
  assert.match(marked(null), /mdconv-unsupported/);
  assert.doesNotMatch(marked("sub.tex"), /mdconv-unsupported/);
  assert.match(marked("sub.tex"), /入力 sub\.tex 1:1/);
});

// ---- the waits, the stop and the limits (docs/adr/0374) ----

const PAPER = "/w/p/main.tex";
const SPLIT = "章ごとの分けかたを見る";
const FREE = "上限を外して続ける";
type Kind = "done" | "cancelled" | "limited" | "broken";
type Sent = { stop: number; noLimits: boolean; text: string | null; format: string; destination: string | null; drafts: Record<string, string> };
type Golem = { what: "preview" | "save"; sent: Sent; /** the answer of Rust, or its error */ end: (kind: Kind | Error) => Promise<void> };
let views: Views;
before(async () => { views = await startViews(); });
after(() => views.close());
/** Lets every promise that can go on do so. */
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((next) => setImmediate(next)); };

/** main.tex in a sheet, a Rust side whose golem runs until a test ends it, and the notifications as they are. */
const importing = async (o: { /** the files are being written: a stop comes too late */ writing?: boolean } = {}) => {
  const [{ notifications, notify }, { convertToGm }, { initialState, reduce }] = await Promise.all(
    ["/app/ui/notices.ts", "/app/mdconvert.ts", "/app/store.ts"].map((path) => views.load(path)),
  );
  const model = notifications() as Notifications;
  for (const { id } of model.shown().notes) model.dismiss(id);
  model.clearHistory();
  const clock = handClock();
  const runs: Golem[] = [];
  const ends = new Map<number, (kind: Kind) => void>();
  const pages: string[] = [];
  const opened: string[] = [];
  const answer = (what: Golem["what"]) => (sent: Sent) => new Promise((ok, no) => {
    const value = what === "save"
      ? { destination: "/w/p/main.gm", project: "/w/p", chapterRegistered: false, styleAppended: false }
      : preview({ source: PAPER, destination: "/w/p/main.gm" });
    const give = (kind: Kind | Error) => (kind instanceof Error ? no(kind.message) : ok(kind === "done" ? { kind, value } : { kind }));
    ends.set(sent.stop, give);
    runs.push({ what, sent: structuredClone(sent), end: async (kind) => { give(kind); await settle(); } });
  });
  let numbers = 0;
  Object.assign(views.commands, {
    new_stop: ({ page }: { page: string }) => (pages.push(page), ++numbers),
    stop_tool: ({ stop }: { stop: number }) => { if (!o.writing) ends.get(stop)?.("cancelled"); },
    preview_manuscript_conversion: answer("preview"),
    save_manuscript_conversion: answer("save"),
    open_url: ({ url }: { url: string }) => void opened.push(url),
  });
  let text = "\\a";
  const sheets = [{ path: PAPER, text, saved: text }, { path: "/w/p/part.tex", text: "新", saved: "旧" }];
  const state = sheets.reduce((s, d) => reduce(s, {
    type: "open", newTab: true, docs: [{ ...d, kind: "tex", project: "/w/p", workspace: "/w", grid: { chars: 40, lines: 20, vertical: false } }],
  }), initialState());
  const asked: { title: string; message: string; options: string[] }[] = [];
  const answers: ((choice: number | null) => void)[] = [];
  const ctx = {
    store: { get: () => state }, projects: ["/w/p"], editors: new Map([[PAPER, { text: () => text }]]), titles: new Map(), view: {}, refresh: () => {},
    open: async (paths: string[]) => void opened.push(...paths),
    toast: (message: string) => void notify({ message }), notify,
  };
  /** Every text that was on the screen. */
  const said = new Set<string>();
  const notes = () => model.shown().notes.map((n) => (said.add(n.message), n));
  return {
    runs, asked, opened, pages, notes,
    type: (next: string) => { text = next; },
    to: (ms: number) => clock.to(ms),
    convert: async () => {
      void convertToGm(ctx, PAPER, {
        pickFormat: async () => "latex",
        confirmPreview: async () => ({ registerChapter: false, runCheck: false }),
        ask: (title: string, message: string, options: string[]) => (asked.push({ title, message, options }), new Promise((ok) => answers.push(ok))),
        clock: clock.clock,
      });
      await settle();
    },
    /** Answers the dialog: a button by its words, or null for やめる and Esc. */
    choose: async (label: string | null) => {
      answers.shift()!(label === null ? null : asked.at(-1)!.options.indexOf(label));
      await settle();
    },
    /** The notifications on the screen, oldest first: the words, the seconds of a wait and the buttons. */
    seen: () => notes().map((n) => [n.message, ...(n.wait ? [n.wait.seconds] : []), ...n.actions.map((a) => a.label)]),
    press: async (label: string) => {
      const note = notes().find((n) => n.actions.some((a) => a.label === label))!;
      model.press(note.id, note.actions.findIndex((a) => a.label === label));
      await settle();
    },
    closeWait: () => { for (const n of notes()) if (n.wait) model.dismissByUser(n.id); },
    said: () => [...said, ...model.history().map((n) => n.message), ...asked.flatMap((a) => [a.title, a.message, ...a.options])],
  };
};
const given = (r: { runs: Golem[] }) => r.runs.map(({ what, sent }) => [what, sent.noLimits]);
const CANCELLED = "main.tex の変換を中止しました。原稿は変えていません。";
const SAVED = "main.gm を保存しました";

test("ADR 0374 I1: an import that ends within 500 ms shows no wait, and is given no option", async () => {
  const r = await importing();
  await r.convert();
  r.to(500);
  assert.deepEqual(r.seen(), []);
  await r.runs[0].end("done");
  await r.runs[1].end("done");
  assert.deepEqual(given(r), [["preview", false], ["save", false]]);
  assert.deepEqual(r.seen(), [[SAVED]]);
  assert.deepEqual(r.opened, ["/w/p/main.gm"]);
});

test("ADR 0374 I1, I3: each run that goes on has its words, its seconds and its stop", async () => {
  const r = await importing();
  await r.convert();
  r.to(12_000);
  assert.deepEqual(r.seen(), [["原稿に変換しています…", 12, "中止"]]);
  await r.runs[0].end("limited");
  assert.deepEqual(r.seen(), []);
  await r.choose(FREE);
  r.to(87_000);
  assert.deepEqual(r.seen(), [["上限を外して変換しています…", 75, "中止"]]);
  await r.runs[1].end("done");
  r.to(90_000);
  assert.deepEqual(r.seen(), [["保存の前に、もう一度変換して確かめています…", 3, "中止"]]);
  await r.runs[2].end("done");
  assert.deepEqual(r.seen(), [[SAVED]]);
  assert.equal(new Set(r.runs.map((run) => run.sent.stop)).size, 3);
});

test("ADR 0374 I5, I6: an import over the limits asks how to go on, without the words of Golem", async () => {
  const r = await importing();
  await r.convert();
  await r.runs[0].end("limited");
  assert.deepEqual(r.asked, [{
    title: "main.tex の変換を途中で止めました",
    message: [
      "変換に使う計算の量かメモリーが、上限を超えました。", "原稿は変えていません。", "",
      "長い論文では、原稿に誤りがなくても止まることがあります。原稿のどこが原因かは分かりません。", "",
      "上限を外して続けると、いつまでも終わらないことがあります。メモリーを 4 GB ほどまで使い、ほかのアプリが遅くなることもあります。待つあいだも原稿を書けて、いつでも中止できます。", "",
      "章ごとに分けて取り込むと、止まらない章から先へ進めます。",
    ].join("\n"),
    options: [FREE, SPLIT],
  }]);
  assert.deepEqual(r.seen(), []);
  await r.choose(null);
});

test("ADR 0374 I1, I2: やめる and Esc run no golem and leave no notification", async () => {
  const r = await importing();
  await r.convert();
  await r.runs[0].end("limited");
  await r.choose(null);
  assert.equal(r.runs.length, 1);
  assert.deepEqual(r.seen(), []);
  await r.convert();
  assert.deepEqual(given(r), [["preview", false], ["preview", false]]);
  await r.runs[1].end("cancelled");
});

test("ADR 0374 I1: going on gives the option to the import and to its save, with what was read first, and not to the next", async () => {
  const r = await importing();
  await r.convert();
  await r.runs[0].end("limited");
  r.type("\\b");
  await r.choose(FREE);
  const { stop: first, noLimits: _with, ...before } = r.runs[0].sent;
  const { stop: second, noLimits: _without, ...again } = r.runs[1].sent;
  assert.notEqual(first, second);
  assert.deepEqual(again, before);
  assert.deepEqual([again.text, again.drafts], ["\\a", { "/w/p/part.tex": "新" }]);
  await r.runs[1].end("done");
  await r.runs[2].end("done");
  await r.convert();
  assert.deepEqual(given(r), [["preview", false], ["preview", true], ["save", true], ["preview", false]]);
  await r.runs[3].end("cancelled");
});

test("ADR 0374 I5, I6: an import without the limits that stops too offers only the way to split", async () => {
  for (const [kind, code] of [["limited", "G10110"], ["broken", "G10111"]] as const) {
    const r = await importing();
    await r.convert();
    await r.runs[0].end("limited");
    await r.choose(FREE);
    await r.runs[1].end(kind);
    assert.deepEqual(r.asked[1], {
      title: "上限を外しても、main.tex を変換できませんでした",
      message: [
        "変換が、使えるメモリーの限りに達したか、変換の不具合で止まりました。どちらかは分かりません。", "原稿は変えていません。", "",
        "章ごとに分けて取り込むと、止まらない章から先へ進めます。",
        `分けても止まるときは、この文を添えて https://github.com/tett23/aleph/issues に報告してください。報告は公開されるので、原稿は載せないでください。（${code}）`,
      ].join("\n"),
      options: [SPLIT],
    });
    await r.choose(SPLIT);
    assert.equal(r.seen().length, 1);
    assert.match(String(r.seen()[0][0]), /^main\.tex を章ごとに取り込むには\n1\. /);
    assert.equal(r.runs.length, 2);
  }
});

test("ADR 0374 I5, I6: an import within the limits that fails Golem's own check asks for a report and keeps its buttons", async () => {
  const r = await importing();
  await r.convert();
  await r.runs[0].end("broken");
  assert.deepEqual(r.asked, []);
  const [note] = r.notes();
  assert.deepEqual([note.level, note.sticky], ["error", true]);
  assert.deepEqual(r.seen(), [[
    [
      "error[A14046]: main.tex を変換できませんでした。原稿の誤りではなく、変換の不具合です。原稿は変えていません。",
      "この文を添えて https://github.com/tett23/aleph/issues に報告してください。報告は公開されるので、原稿は載せないでください。",
      "急ぐときは、章ごとに分けると、不具合に当たらない章を取り込めることがあります。（G10111）",
    ].join("\n"),
    "報告のページを開く", SPLIT,
  ]]);
  await r.press("報告のページを開く");
  assert.deepEqual(r.opened, ["https://github.com/tett23/aleph/issues"]);
  await r.press(SPLIT);
  assert.equal(r.seen().length, 2);
});

// ADR 0374
test("the way to split names the copies after the manuscript, and stays until it is closed", async () => {
  const r = await importing();
  await r.convert();
  await r.runs[0].end("limited");
  await r.choose(SPLIT);
  const [note] = r.notes();
  assert.equal(note.sticky, true);
  assert.equal(note.message, [
    "main.tex を章ごとに取り込むには",
    "1. main.tex を、同じフォルダーに章の数だけ複製します（main-1.tex、main-2.tex など）。",
    "2. 複製のそれぞれで、取り込む章の \\input か \\include の行だけを残し、ほかの章の行を消します。章の本文が main.tex にあるときは、その章の本文だけを残します。",
    "3. 先頭から \\begin{document} までは、どの複製にも残します。\\newcommand などの定義が、ここにあるためです。",
    "4. 複製を一つずつ「原稿に変換」で取り込みます。確認の画面で「保存後に manifest.toml の chapters に登録する」を選ぶと、本に入ります。",
    "止まる章があれば、その章を節で分けます。",
  ].join("\n"));
  assert.equal(r.runs.length, 1);
});

test("ADR 0374 I6: another failure keeps its notification with the words of Golem", async () => {
  const r = await importing();
  await r.convert();
  await r.runs[0].end(new Error("error[A14012]: golem import に失敗しました（LaTeX）：/w/p/main.tex:3:1: error[G10108]: 展開の回数の上限を超えました"));
  assert.deepEqual(r.asked, []);
  assert.equal(r.seen().length, 1);
  assert.match(String(r.seen()[0][0]), /^error\[A14001\]: 原稿に変換できませんでした。.*error\[A14012\]: .*main\.tex:3:1: error\[G10108\]: 展開の回数/);
  assert.equal(r.seen()[0].length, 1, "no button");
});

test("ADR 0374 I3, I4: a stop tells so once golem has ended, and nothing is saved", async () => {
  for (const at of ["preview", "save"]) {
    const r = await importing();
    await r.convert();
    if (at === "save") await r.runs[0].end("done");
    r.to(2000);
    await r.press("中止");
    assert.deepEqual(r.seen(), [[CANCELLED]], at);
    assert.equal(r.notes()[0].sticky, false);
    assert.deepEqual(r.opened, []);
  }
});

test("ADR 0374 I4: a stop of an import without the limits shows the way to split until it is closed", async () => {
  for (const at of ["preview", "save"]) {
    const r = await importing();
    await r.convert();
    await r.runs[0].end("limited");
    await r.choose(FREE);
    if (at === "save") await r.runs[1].end("done");
    r.to(1000);
    await r.press("中止");
    assert.deepEqual(r.seen(), [[CANCELLED, SPLIT]], at);
    assert.equal(r.notes()[0].sticky, true);
  }
});

test("ADR 0374 I4: a stop that comes while the files are written gives the notification of the save", async () => {
  const r = await importing({ writing: true });
  await r.convert();
  await r.runs[0].end("done");
  r.to(1000);
  await r.press("中止");
  assert.deepEqual(r.seen(), [["保存の前に、もう一度変換して確かめています…", 1, "中止"]], "the wait goes on until the answer");
  await r.runs[1].end("done");
  assert.deepEqual(r.seen(), [[SAVED]]);
});

test("ADR 0374 I7: a second import starts no golem, and brings a closed wait back with its seconds", async () => {
  const busy = "ほかの変換が終わっていません。終わるのを待つか、中止してから、もう一度「原稿に変換」を選んでください。";
  const r = await importing();
  const waits = () => r.seen().filter(([message]) => message !== busy);
  await r.convert();
  await r.convert();
  assert.deepEqual(r.seen(), [[busy]], "no wait is shown before 500 ms");
  r.to(3000);
  r.closeWait();
  r.to(5000);
  assert.deepEqual(r.seen(), [[busy]], "a closed wait does not come back by itself");
  await r.convert();
  assert.equal(r.runs.length, 1);
  assert.deepEqual(waits(), [["原稿に変換しています…", 5, "中止"]]);
  r.to(6000);
  assert.deepEqual(waits(), [["原稿に変換しています…", 6, "中止"]]);
  await r.convert();
  assert.equal(waits().length, 1, "a wait on the screen is not shown twice");
  await r.press("中止");
  await r.convert();
  assert.equal(r.runs.length, 2);
  await r.runs[1].end("cancelled");
});

test("ADR 0374 I5: no text of a limit, a check or a stop has the name of an option or the words of Golem", async () => {
  const texts: string[] = [];
  for (const ends of [["limited", "limited"], ["limited", "broken"], ["limited", "cancelled"], ["broken"], ["cancelled"]] as Kind[][]) {
    const r = await importing();
    await r.convert();
    for (const [i, kind] of ends.entries()) {
      r.to((i + 1) * 2000);
      r.seen();
      await r.runs[i].end(kind);
      if (i === 0 && kind === "limited") await r.choose(FREE);
    }
    if (r.asked.length > 1) await r.choose(SPLIT);
    else if (ends[0] === "broken") await r.press(SPLIT);
    r.seen();
    texts.push(...r.said());
  }
  assert.ok(texts.length > 10);
  for (const text of texts) assert.doesNotMatch(text, /--[a-z]|golem|上限を超えたので/, text);
});

test("ADR 0374 I8: the load of the main window takes a number under the name of the previews and drops it", async () => {
  const taken: string[] = [];
  Object.assign(views.commands, {
    new_stop: ({ page }: { page: string }) => (taken.push(`new ${page}`), 7),
    stop_tool: ({ stop }: { stop: number }) => void taken.push(`drop ${stop}`),
  });
  const { mountMdConvert } = await views.load("/app/mdconvert.ts");
  const { loadName } = await views.load("/app/load-name.ts");
  mountMdConvert({ commands: [] });
  await settle();
  assert.match(loadName, /^[0-9a-f]{32}$/);
  assert.deepEqual(taken, [`new ${loadName}`, "drop 7"]);
  const r = await importing();
  await r.convert();
  assert.deepEqual(r.pages, [loadName]);
  await r.runs[0].end("cancelled");
});
