// The theorem settings of a LaTeX import and the sheet of style.toml, with a Rust side of its own (docs/adr/0369).
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { createServer, type ViteDevServer } from "vite";
import type { ImportSheets, StyleAddition } from "./api.ts";
import type { TextChange } from "./editor/types.ts";
import type { ConversionPreview } from "./mdconvert.ts";
import type { NotifyOpts } from "./notify.ts";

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
    exists: async (path: string) => disk.has(path),
    readText: async (path: string) => disk.get(path)!,
    listTree: async () => [],
    mergeThreeWay: async (base: string, ours: string, theirs: string) => {
      assert.ok(theirs.startsWith(base));
      return { text: ours + theirs.slice(base.length), conflicts: o.conflicts ?? 0, chunks: [] };
    },
    previewManuscriptConversion: async (...a: unknown[]) => {
      asked.push(a[5] as ImportSheets);
      return preview({ style: o.style ?? append });
    },
    saveManuscriptConversion: async (...a: unknown[]) => {
      const [sheets, appendStyle] = [a[8] as ImportSheets, a[9] as boolean];
      saves.push({ sheets, appendStyle });
      const given = sheets.drafts[STYLE] ?? sheets.styleSaved ?? disk.get(STYLE) ?? "";
      await Promise.resolve();
      o.whileSaving?.(world);
      if (o.fail) throw new Error("書けません");
      if (appendStyle) disk.set(STYLE, given + TOML);
      return { destination: "/w/p/tex/01.gm", project: "/w/p", chapterRegistered: !!o.register, styleAppended: appendStyle };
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
