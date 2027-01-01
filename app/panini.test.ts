import assert from "node:assert/strict";
import test from "node:test";
import { normalize } from "./config.ts";
import { allSources, type Diag, withSource } from "./ed/diag.ts";
import { changePaniniPath, createPanini, PANINI_LIMIT, PANINI_SOURCE, reloadPanini, type ReloadDeps } from "./panini.ts";

const flush = () => new Promise((r) => setTimeout(r, 0));

/** An editor's diagnostics by source, as the editor keeps them. */
const sheet = (text: string, by = new Map<string, Diag[]>()) => {
  const s = { text, by };
  const setDiagnostics = (list: Diag[], source: string) => {
    s.by = withSource(s.by, source, list);
  };
  return { view: s, editor: { text: () => s.text, setDiagnostics } };
};

/** A fake panini_lint: each call waits until it is answered. */
const fakeLint = () => {
  const calls: { text: string; kind: string; answer: (d: Diag[]) => void; fail: (e: string) => void }[] = [];
  const lint = (text: string, kind: string) =>
    new Promise<Diag[]>((answer, fail) => calls.push({ text, kind, answer, fail: (e) => fail(e) }));
  return { calls, lint };
};

const found: Diag = { from: 3, to: 4, severity: "error", message: "助詞が連続しています (P02001)" };

test("ADR 0223 I1: experimentalPanini is false when missing or not a boolean", () => {
  assert.equal(normalize({}).experimentalPanini, false);
  assert.equal(normalize({ experimentalPanini: "yes" }).experimentalPanini, false);
  assert.equal(normalize({ experimentalPanini: 1 }).experimentalPanini, false);
  assert.equal(normalize({ experimentalPanini: true }).experimentalPanini, true);
});

test("ADR 0223 I1: while the toggle is off, panini_lint is not called and no panini diagnostics are drawn", async () => {
  const f = fakeLint();
  const p = createPanini({ lint: f.lint, enabled: () => false, failed: () => {} });
  const s = sheet("彼はは走った。");
  const a = p.attach(s.editor, "md");
  a.run();
  p.toggled();
  await flush();
  assert.equal(f.calls.length, 0);
  assert.deepEqual(s.view.by.get(PANINI_SOURCE) ?? [], []);
});

test("ADR 0223 I1: a result that returns after the toggle is turned off is not drawn", async () => {
  const f = fakeLint();
  let on = true;
  const p = createPanini({ lint: f.lint, enabled: () => on, failed: () => {} });
  const s = sheet("彼はは走った。");
  p.attach(s.editor, "md").run();
  assert.equal(f.calls.length, 1);
  on = false;
  p.toggled();
  f.calls[0].answer([found]);
  await flush();
  assert.deepEqual(s.view.by.get(PANINI_SOURCE) ?? [], []);
});

test("ADR 0223 I5: a result for a text that has since changed is not drawn", async () => {
  const f = fakeLint();
  const p = createPanini({ lint: f.lint, enabled: () => true, failed: () => {} });
  const s = sheet("彼はは走った。");
  p.attach(s.editor, "md").run();
  s.view.text = "彼は走った。";
  f.calls[0].answer([found]);
  await flush();
  assert.deepEqual(s.view.by.get(PANINI_SOURCE) ?? [], []);
  // the same text: drawn
  const t = sheet("彼はは走った。");
  p.attach(t.editor, "gm").run();
  f.calls[1].answer([found]);
  await flush();
  assert.deepEqual(t.view.by.get(PANINI_SOURCE), [found]);
  assert.equal(f.calls[1].kind, "gm");
});

test("ADR 0223 I6: drawing and clearing panini's diagnostics leaves the other sources as they are", async () => {
  const f = fakeLint();
  let on = true;
  const p = createPanini({ lint: f.lint, enabled: () => on, failed: () => {} });
  const proofread: Diag = { from: 0, to: 1, severity: "info", message: "proofread" };
  const lsp: Diag = { from: 1, to: 2, severity: "warning", message: "lsp" };
  const s = sheet("彼はは走った。", new Map([["proofread", [proofread]], ["lsp", [lsp]]]));
  p.attach(s.editor, "txt").run();
  f.calls[0].answer([found]);
  await flush();
  assert.deepEqual(allSources(s.view.by), [proofread, lsp, found]);
  on = false;
  p.toggled();
  assert.deepEqual(s.view.by.get("proofread"), [proofread]);
  assert.deepEqual(s.view.by.get("lsp"), [lsp]);
  assert.deepEqual(allSources(s.view.by), [proofread, lsp]);
});

test("ADR 0223 I6: a failure clears panini's diagnostics alone and reports the message", async () => {
  const f = fakeLint();
  const messages: (string | null)[] = [];
  const p = createPanini({ lint: f.lint, enabled: () => true, failed: (m) => messages.push(m) });
  const lsp: Diag = { from: 1, to: 2, severity: "warning", message: "lsp" };
  const s = sheet("彼はは走った。", new Map([["lsp", [lsp]], [PANINI_SOURCE, [found]]]));
  p.attach(s.editor, "md").run();
  f.calls[0].fail("panini が見つかりません。パスを選んでください。");
  await flush();
  assert.deepEqual(s.view.by.get(PANINI_SOURCE), []);
  assert.deepEqual(s.view.by.get("lsp"), [lsp]);
  assert.deepEqual(messages, ["error[A04010]: panini で検査できませんでした。設定の「実験的な機能」の「panini」で、panini の場所と版を確かめてください（panini が見つかりません。パスを選んでください。）"]);
});

test("panini runs on gm, md and txt only, and not on a sheet over the limit", async () => {
  const f = fakeLint();
  const p = createPanini({ lint: f.lint, enabled: () => true, failed: () => {} });
  p.attach(sheet("x").editor, "emet").run();
  p.attach(sheet("x").editor, "csv").run();
  const long = sheet("あ".repeat(PANINI_LIMIT + 1), new Map([[PANINI_SOURCE, [found]]]));
  p.attach(long.editor, "md").run();
  await flush();
  assert.equal(f.calls.length, 0);
  assert.deepEqual(long.view.by.get(PANINI_SOURCE), []);
});

test("one process per sheet: a call while one runs runs once more after it returns", async () => {
  const f = fakeLint();
  const p = createPanini({ lint: f.lint, enabled: () => true, failed: () => {} });
  const s = sheet("a");
  const a = p.attach(s.editor, "md");
  a.run();
  a.run();
  a.run();
  assert.equal(f.calls.length, 1);
  s.view.text = "b";
  f.calls[0].answer([]);
  await flush();
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[1].text, "b");
  f.calls[1].answer([found]);
  await flush();
  assert.equal(f.calls.length, 2);
  assert.deepEqual(s.view.by.get(PANINI_SOURCE), [found]);
});

test("turning the toggle on checks the open sheets at once; a detached sheet is not checked", async () => {
  const f = fakeLint();
  let on = false;
  const p = createPanini({ lint: f.lint, enabled: () => on, failed: () => {} });
  p.attach(sheet("a").editor, "md");
  const gone = p.attach(sheet("b").editor, "md");
  gone.detach();
  on = true;
  p.toggled();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].text, "a");
});

/** The app's side of a reload, recorded. */
const reloadDeps = (opts: { found: boolean; enabled: boolean; kinds: string[] }) => {
  const seen = { error: "前の誤り" as string | null, runs: [] as string[], notes: [] as { message: string; level: string }[] };
  const deps: ReloadDeps = {
    find: () => (opts.found ? Promise.resolve("/usr/local/bin/panini") : Promise.reject("panini が見つかりません。パスを選んでください。")),
    enabled: () => opts.enabled,
    sheets: () => opts.kinds.map((kind) => ({ kind, run: () => void seen.runs.push(kind) })),
    failed: (message) => {
      seen.error = message;
    },
    notify: (note) => void seen.notes.push(note),
  };
  return { seen, deps };
};

test("ADR 0227 I5: found with the toggle on, the error is cleared and each open gm and md sheet is checked once", async () => {
  const { seen, deps } = reloadDeps({ found: true, enabled: true, kinds: ["gm", "md", "toml"] });
  await reloadPanini(deps);
  assert.equal(seen.error, null);
  assert.deepEqual(seen.runs, ["gm", "md"]);
  assert.deepEqual(seen.notes, [{ message: "panini を読み込みなおしました：/usr/local/bin/panini", level: "info" }]);
});

test("ADR 0227 I5: found with the toggle off, the error is cleared and no sheet is checked", async () => {
  const { seen, deps } = reloadDeps({ found: true, enabled: false, kinds: ["gm", "md"] });
  await reloadPanini(deps);
  assert.equal(seen.error, null);
  assert.deepEqual(seen.runs, []);
});

test("ADR 0227 I6: not found with the toggle on, the error is shown, one error notification, no check", async () => {
  const { seen, deps } = reloadDeps({ found: false, enabled: true, kinds: ["gm"] });
  await reloadPanini(deps);
  assert.equal(seen.error, "error[A04010]: panini で検査できませんでした。設定の「実験的な機能」の「panini」で、panini の場所と版を確かめてください（panini が見つかりません。パスを選んでください。）");
  assert.deepEqual(seen.runs, []);
  assert.deepEqual(seen.notes, [
    {
      message: "error[A04009]: panini を読み込みなおせませんでした。設定の「実験的な機能」の「panini」で、panini の場所を確かめてください（panini が見つかりません。パスを選んでください。）",
      level: "error",
    },
  ]);
});

test("ADR 0227 I6: not found with the toggle off, no error is shown, one error notification, no check", async () => {
  const { seen, deps } = reloadDeps({ found: false, enabled: false, kinds: ["gm"] });
  await reloadPanini(deps);
  assert.equal(seen.error, null);
  assert.deepEqual(seen.runs, []);
  assert.equal(seen.notes.length, 1);
  assert.equal(seen.notes[0].level, "error");
});

/** A change of the path whose write is `written`, counting the saves and the reloads. */
const pathChange = async (written: string | null) => {
  const n = { saves: 0, reloads: 0 };
  const changed = await changePaniniPath(
    () => Promise.resolve(written),
    async () => void n.saves++,
    async () => void n.reloads++,
  );
  return { n, changed };
};

test("ADR 0227 I7: 「選択」 that Rust writes, even the same path, reloads once", async () => {
  const { n, changed } = await pathChange('{"paniniPath":"/usr/local/bin/panini"}');
  assert.equal(changed, true);
  assert.deepEqual(n, { saves: 1, reloads: 1 });
});

test("ADR 0227 I7: a typed path refused at the confirmation does not reload", async () => {
  const { n, changed } = await pathChange(null);
  assert.equal(changed, false);
  assert.deepEqual(n, { saves: 0, reloads: 0 });
});

test("ADR 0227 I7: 「デフォルトに戻す」 that Rust empties reloads once", async () => {
  const { n } = await pathChange('{"paniniPath":""}');
  assert.equal(n.reloads, 1);
});

test("ADR 0227 I5: an attached sheet is listed with its kind until it is detached", () => {
  const { lint } = fakeLint();
  const panini = createPanini({ lint, enabled: () => true, failed: () => {} });
  const a = panini.attach(sheet("x").editor, "gm");
  panini.attach(sheet("y").editor, "toml");
  assert.deepEqual(panini.sheets().map((s) => s.kind), ["gm", "toml"]);
  a.detach();
  assert.deepEqual(panini.sheets().map((s) => s.kind), ["toml"]);
});
