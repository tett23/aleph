import assert from "node:assert/strict";
import test from "node:test";
import type { Out } from "./api.ts";
import {
  blockReasons,
  candidates,
  chainOf,
  frameGraph,
  keyRows,
  kinsokuView,
  linkOps,
  readKinsoku,
  readTrial,
  runTrial,
  settles,
  showable,
  styleAt,
  KINSOKU_ARGS,
  KINSOKU_UNSUPPORTED,
  TRIAL_ARGS,
  TRIAL_UNSUPPORTED,
  type Draft,
  type Result,
} from "./style-panel-model.ts";
import { replay } from "./style-toml-patch.ts";

// What Golem main (a7cd5ed38, root ADR 0674 and root ADR 0675) writes, copied from runs in a
// project of two frames, lead and tail, the manuscript a character over lead.
const PROJECT = "/p";
const EMPTY = `{"start-add":[],"start-remove":[],"end-add":[],"end-remove":[]}`;
const BOOK = `{"start-add":["★"],"start-remove":[],"end-add":[],"end-remove":["（"]}`;
const kinsoku2 = (revision: number | null) => `{"schema":2,"revision":${revision},"project":"/p","composition":{"kinsoku":"strict","hangingPunctuation":false,"kinsokuSet":{"kind":"named","name":"book"},"effective":${BOOK}},"sets":{"book":${BOOK}},"paragraphs":{"body":{"choice":{"kind":"inherit"},"effective":${BOOK}},"verse":{"choice":{"kind":"none"},"effective":${EMPTY}}}}\n`;
const KINSOKU1 = `{"schema":1,"project":"/p","composition":{"kinsoku":"strict","hangingPunctuation":false}}\n`;
const CONFLICT = `/p/style.toml:32:17: error[G03396]: start-remove の要素が start-add にもあります: ー\n  | start-remove = ["ー"]\nコードの説明は golem explain <コード> で表示できます（例: golem explain G03396）\n`;
const RC4_KINSOKU = "未知のオプションです: --schema\n\n使い方: golem kinsoku [PATH]\n";
const RC4_BUILD = "未知のオプションです: --snapshot-stdin\n\n使い方: golem build [--target html|epub|text|markdown|pdf|pdf-screen]\n";
const NOTICE = (r: number) => `{"code":"G03120","severity":"notice","span":{"file":"manifest.toml","start":0,"end":0,"line":1,"column":1},"message":"段落の区切り方を書いていないので、改行の様式（paragraph-separator = \\"line\\"）で読みます","related":[],"fixes":[],"facts":{"revision":${r}}}`;
const OVER_LEAD = (r: number) => `{"code":"G07139","severity":"warning","span":{"file":"a.gm","start":8,"end":113,"line":3,"column":1},"message":"フレームの中身がフレームの形に収まりません: lead","related":[],"fixes":[],"facts":{"origin":"lead","frames":["lead"],"pages":[1],"rects":[1310720,36062861,7864320,37701261],"remaining":10,"first":[82,85],"last":[109,112],"revision":${r}}}`;
const OVER_BOTH = (r: number) => `{"code":"G07139","severity":"warning","span":{"file":"a.gm","start":8,"end":203,"line":3,"column":1},"message":"フレームの中身がフレームの形に収まりません: lead","related":[],"fixes":[],"facts":{"origin":"lead","frames":["lead","tail"],"pages":[1,1],"rects":[1310720,36062861,7864320,37701261,1310720,32130701,7864320,33769101],"remaining":20,"first":[142,145],"last":[199,202],"revision":${r}}}`;
const CYCLE = (r: number) => `{"code":"G03391","severity":"error","span":{"file":"style.toml","start":433,"end":433,"line":31,"column":8},"message":"frame-links.lead の next をたどると、フレーム lead に戻ります","related":[],"fixes":[],"facts":{"revision":${r}}}`;
const out = (code: number, stdout: string, stderr = ""): Out => ({ code, stdout, stderr });

const STYLE = `# two frames
[fonts.body]
ja = "fonts/ja.otf"

[frames.lead]
x = "20pt"
y = "20pt"

[frames.tail]
x = "20pt"
y = "80pt"
`;

test("ADR 0254 I2: a paragraph style that does not choose a set shows where it inherits from, and Golem's resolved set as it is", () => {
  const a = readKinsoku(out(0, kinsoku2(5)));
  assert.equal(a.kind, "ok");
  const body = kinsokuView(a, { kind: "paragraph", name: "body" });
  assert.deepEqual(body.choice, { kind: "inherit" });
  assert.equal(body.inheritedFrom, "本全体の集合 book");
  // the resolved values are Golem's, each character with its code point
  assert.deepEqual(body.effective, {
    "start-add": [{ text: "★", codes: "U+2605" }],
    "start-remove": [],
    "end-add": [],
    "end-remove": [{ text: "（", codes: "U+FF08" }],
  });
  const verse = kinsokuView(a, { kind: "paragraph", name: "verse" });
  assert.deepEqual(verse.choice, { kind: "none" });
  assert.equal(verse.inheritedFrom, null);
  assert.deepEqual(verse.effective["start-add"], []);
  const book = kinsokuView(a, { kind: "book" });
  assert.deepEqual(book.choice, { kind: "named", name: "book" });
  assert.equal(book.strength, "strict");
  assert.equal(book.hanging, false);
  assert.equal(book.setsDisabled, null);
});

test("ADR 0254 I2: schema 1 and schema 2 give the same strength and hanging; with schema 1 the sets are disabled with the reason", () => {
  const one = kinsokuView(readKinsoku(out(0, KINSOKU1)), { kind: "book" });
  const two = kinsokuView(readKinsoku(out(0, kinsoku2(null))), { kind: "book" });
  assert.equal(one.strength, two.strength);
  assert.equal(one.hanging, two.hanging);
  assert.ok(one.setsDisabled?.includes("--schema 2"));
  assert.equal(two.setsDisabled, null);
  // a Golem without schema 2 (rc4) is told apart from an error of style.toml
  const rc4 = readKinsoku(out(2, "", RC4_KINSOKU));
  assert.equal(rc4.kind, "unsupported");
  assert.ok(rc4.kind === "unsupported" && /Golem/.test(rc4.reason) && /設定の「Golem・shem・ktav・Sofel」/.test(rc4.reason));
});

test("ADR 0254 I2: the same character added and removed is shown as Golem's conflict", () => {
  const a = readKinsoku(out(1, "", CONFLICT));
  assert.equal(a.kind, "error");
  const v = kinsokuView(a, { kind: "book" });
  assert.deepEqual(v.conflicts, [{ side: "start", text: "ー", codes: "U+30FC", line: 32 }]);
  assert.equal(v.strength, null);
});

test("ADR 0254 I2: an answer of another revision is not shown", () => {
  assert.equal(showable({ revision: 4, kinsoku: readKinsoku(out(0, kinsoku2(4))), trial: readTrial(out(0, "", `[${NOTICE(4)}]`)) }, 4), true);
  assert.equal(showable({ revision: 4, kinsoku: readKinsoku(out(0, kinsoku2(3))), trial: readTrial(out(0, "", `[${NOTICE(4)}]`)) }, 4), false);
  assert.equal(showable({ revision: 4, kinsoku: readKinsoku(out(0, kinsoku2(4))), trial: readTrial(out(0, "", `[${NOTICE(3)}]`)) }, 4), false);
  assert.equal(showable({ revision: 3, kinsoku: readKinsoku(out(0, kinsoku2(3))), trial: readTrial(out(0, "", `[${NOTICE(3)}]`)) }, 4), false);
});

test("ADR 0254 I2: with rc4 the trial falls back to schema 1 and says why, without throwing", async () => {
  const calls: string[][] = [];
  const run = async (args: string[], input: string | null) => {
    calls.push(args);
    if (args.includes("--snapshot-stdin")) return args[0] === "kinsoku" ? out(2, "", RC4_KINSOKU) : out(2, "", RC4_BUILD);
    assert.equal(input, null);
    return out(0, KINSOKU1);
  };
  const r = await runTrial(run, PROJECT, { revision: 1, files: { "style.toml": STYLE } });
  assert.equal(r.trial.kind, "unsupported");
  assert.equal(r.kinsoku.kind, "ok");
  assert.ok(calls.some((a) => a.join(" ") === `kinsoku ${PROJECT}`));
  assert.ok(kinsokuView(r.kinsoku, { kind: "book" }).setsDisabled);
});

test("ADR 0333 I4: a Golem without --no-output gets one trial, and its reason keeps the changes from being applied", async () => {
  const builds: string[][] = [];
  const run = async (args: string[]) => {
    if (args[0] === "kinsoku") return out(0, kinsoku2(1));
    builds.push(args);
    return out(2, "", "未知のオプションです: --no-output\n\n使い方: golem build [--target TARGET]\n");
  };
  const r = await runTrial(run, PROJECT, { revision: 1, files: { "style.toml": STYLE } });
  assert.deepEqual(builds, [TRIAL_ARGS]);
  assert.equal(r.trial.kind, "unsupported");
  const reason = r.trial.kind === "unsupported" ? r.trial.reason : "";
  for (const part of ["--no-output", "0776", "設定の「Golem・shem・ktav・Sofel」"]) assert.ok(reason.includes(part), reason);
  assert.equal(settles(r, 1), false);
});

test("ADR 0254 A1: in the sample of two frames, linking lead to tail clears the warning and sets the text in both frames, the manuscript unchanged", async () => {
  const inputs: Draft[] = [];
  // a fake of Golem main: the trial answers from the style.toml it is given
  const run = async (args: string[], input: string | null) => {
    const d = JSON.parse(input ?? "null") as Draft;
    inputs.push(d);
    if (args[0] === "kinsoku") return out(0, kinsoku2(d.revision));
    const linked = d.files["style.toml"].includes("[frame-links.lead]");
    const long = (d.files["a.gm"] ?? "").length > 40;
    const items = [linked ? (long ? OVER_BOTH(d.revision) : null) : OVER_LEAD(d.revision), NOTICE(d.revision)].filter(Boolean);
    return out(0, "", `[${items.join(",")}]`);
  };
  const before = await runTrial(run, PROJECT, { revision: 1, files: { "style.toml": STYLE } });
  assert.ok(showable(before, 1));
  assert.equal(before.trial.kind === "ok" && before.trial.overflows.length, 1);
  assert.deepEqual(before.trial.kind === "ok" && before.trial.overflows[0].visits.map((v) => v.frame), ["lead"]);
  // tail is the only candidate, and choosing it makes the chain lead → tail on the same page
  const g = frameGraph(STYLE);
  assert.deepEqual(candidates(g, "lead").map((c) => c.name), ["tail"]);
  const draft = replay(STYLE, linkOps("lead", "tail", 0)).text;
  assert.deepEqual(chainOf(frameGraph(draft), "lead"), { frames: [{ name: "lead", offset: 0 }, { name: "tail", offset: 0 }], cycle: false });
  const after = await runTrial(run, PROJECT, { revision: 2, files: { "style.toml": draft } });
  assert.ok(showable(after, 2));
  assert.equal(after.trial.kind === "ok" && after.trial.overflows.length, 0);
  assert.equal(after.trial.kind === "ok" && after.trial.items.filter((d) => d.severity === "warning").length, 0);
  // the same revision and files went to both commands, and only style.toml was given
  assert.deepEqual(inputs.slice(2).map((d) => d.revision), [2, 2]);
  assert.deepEqual(inputs.slice(2).map((d) => Object.keys(d.files)), [["style.toml"], ["style.toml"]]);
  // a longer unsaved manuscript runs over both frames, and the trial shows both
  const longer = await runTrial(run, PROJECT, { revision: 3, files: { "style.toml": draft, "a.gm": "前。\n\n@frame lead\n  " + "あ".repeat(60) + "\n\n後。\n" } });
  assert.deepEqual(longer.trial.kind === "ok" && longer.trial.overflows[0].visits.map((v) => [v.frame, v.page]), [["lead", 1], ["tail", 1]]);
});

test("the trial's arguments are those Golem main takes", () => {
  // ADR 0254
  assert.deepEqual(KINSOKU_ARGS(PROJECT), ["kinsoku", "--schema", "2", "--snapshot-stdin", PROJECT]);
  assert.deepEqual(TRIAL_ARGS, ["build", "--target", "pdf", "--profile", "dev", "--format", "json", "--snapshot-stdin", "--no-output"]);
});

test("a setting error of the trial is kept apart, and the panel does not settle on it", () => {
  // ADR 0254
  const t = readTrial(out(1, "", `[${CYCLE(6)}]`));
  assert.equal(t.kind, "ok");
  assert.equal(t.kind === "ok" && t.settingErrors.length, 1);
  assert.equal(t.kind === "ok" && t.revision, 6);
});

test("the next frame's candidates leave out cycles, merges, image frames and the frames of master pages", () => {
  // ADR 0254
  const text = `[frames.a]\nx = "1pt"\n[frames.b]\nx = "1pt"\n[frames.c]\nx = "1pt"\n[frames.d]\nx = "1pt"\n[frames.pic]\nimage = "a.png"\n[frames.main]\nx = "1pt"\n[frames.orn]\nx = "1pt"\n[masters.body]\nbody-frame = "main"\nframes = ["orn"]\n[frame-links.b]\nnext = "c"\n[frame-links.c]\nnext = "a"\n`;
  const g = frameGraph(text);
  // c already flows from b, a → … → a would come back through b → c → a, pic is an image, main and orn are the master's
  assert.deepEqual(candidates(g, "a").map((c) => c.name), ["d"]);
  // b's own next stays a candidate of b
  assert.deepEqual(candidates(g, "b").map((c) => c.name), ["c", "d"]);
  assert.deepEqual(chainOf(g, "b"), { frames: [{ name: "b", offset: 0 }, { name: "c", offset: 0 }, { name: "a", offset: 0 }], cycle: false });
  const looped = frameGraph(text + `[frame-links.a]\nnext = "b"\npage-offset = 1\n`);
  assert.deepEqual(chainOf(looped, "a"), { frames: [{ name: "a", offset: 0 }, { name: "b", offset: 1 }, { name: "c", offset: 0 }], cycle: true });
});

test("a key not written shows the nearest style of its based-on chain that writes it, and never a value Golem did not give", () => {
  // ADR 0254
  const text = `[page.grid]\nfont-size = "10pt"\n[paragraph-styles.body]\nsize = "1zw"\ntracking = 50\n[paragraph-styles.quote]\nbased-on = "verse"\n[paragraph-styles.verse]\nline-pitch = "18pt"\n[character-styles.term]\nsize = "0.9zw"\n[character-styles.em]\nbased-on = "term"\n`;
  assert.deepEqual(keyRows(text, { kind: "paragraph", name: "quote" }), [
    { key: "size", label: "文字サイズ", specified: null, from: { style: "body", value: `"1zw"` } },
    { key: "line-pitch", label: "行送り", specified: null, from: { style: "verse", value: `"18pt"` } },
    { key: "tracking", label: "トラッキング", specified: null, from: { style: "body", value: "50" } },
  ]);
  assert.deepEqual(keyRows(text, { kind: "character", name: "em" }).map((r) => r.from), [{ style: "term", value: `"0.9zw"` }, null]);
  assert.deepEqual(keyRows(text, { kind: "book" }).map((r) => r.specified), [`"10pt"`, null]);
});

test("the styles at the caret follow @style, @frame and [style …]", () => {
  // ADR 0254
  const gm = "前。\n\n@style quote indent=4zw\nこの[style term 語]を。\n\n@frame lead\n  あいう\n\n後。\n";
  assert.deepEqual(styleAt(gm, gm.indexOf("この")), { paragraph: "quote", character: null, frame: null, overrides: ["indent=4zw"], line: 3 });
  assert.deepEqual(styleAt(gm, gm.indexOf("語")), { paragraph: "quote", character: "term", frame: null, overrides: ["indent=4zw"], line: 3 });
  assert.deepEqual(styleAt(gm, gm.indexOf("あい") + 1), { paragraph: "body", character: null, frame: "lead", overrides: [], line: null });
  assert.deepEqual(styleAt(gm, gm.indexOf("後")), { paragraph: "body", character: null, frame: null, overrides: [], line: null });
});

// ---- docs/adr/0346: why the panel's changes cannot be applied ----

const TRIAL_ERROR = (code: string, line: number, message: string, file = "style.toml", severity = "error") =>
  JSON.stringify({ code, severity, span: { file, start: 0, end: 0, line, column: 1 }, message, related: [], fixes: [], facts: { revision: 1 } });
const KINSOKU_ERROR = (code: string, line: number, message: string) => `/p/style.toml:${line}:13: error[${code}]: ${message}\n  | font-size = 1\n`;
const PITCH = "字数、行数、段数は 1 以上、行送りは文字の大きさ以上にしてください";
const LENGTH = `長さの書き方が不正です: "60pt"`;
const FINE = out(0, kinsoku2(1));
const QUIET = out(0, "", `[${NOTICE(1)}]`);
const trialOf = (...ds: string[]) => out(1, "", `[${ds.join(",")}]`);

/** The answers of both commands, and the reasons they give, in order. */
const ANSWERS: { name: string; kinsoku: Out; trial: Out; reasons: string[] }[] = [
  { name: "no errors", kinsoku: FINE, trial: QUIET, reasons: [] },
  { name: "schema 1 and no errors", kinsoku: out(0, KINSOKU1), trial: QUIET, reasons: [] },
  { name: "only the trial finds G07155", kinsoku: FINE, trial: trialOf(TRIAL_ERROR("G07155", 1, PITCH)), reasons: [`1 行：${PITCH}（G07155）`] },
  { name: "both find one G03006", kinsoku: out(1, "", KINSOKU_ERROR("G03006", 4, LENGTH)), trial: trialOf(TRIAL_ERROR("G03006", 4, LENGTH)), reasons: [`4 行：${LENGTH}（G03006）`] },
  {
    name: "both find G03006 on two lines",
    kinsoku: out(1, "", KINSOKU_ERROR("G03006", 4, LENGTH) + KINSOKU_ERROR("G03006", 9, LENGTH)),
    trial: trialOf(TRIAL_ERROR("G03006", 4, LENGTH), TRIAL_ERROR("G03006", 9, LENGTH)),
    reasons: [`4 行：${LENGTH}（G03006）`, `9 行：${LENGTH}（G03006）`],
  },
  {
    name: "each finds its own error",
    kinsoku: out(1, "", CONFLICT),
    trial: trialOf(TRIAL_ERROR("G07155", 1, PITCH)),
    reasons: [`1 行：${PITCH}（G07155）`, "32 行：start-remove の要素が start-add にもあります: ー（G03396）"],
  },
  { name: "golem kinsoku fails in other words", kinsoku: out(1, "", "golem: 予期しない誤り\n"), trial: QUIET, reasons: ["golem: 予期しない誤り"] },
  { name: "golem kinsoku fails without a word", kinsoku: out(3, ""), trial: QUIET, reasons: ["error[A03243]: Golem が理由を出さずに終わったため、禁則の集合を試せませんでした（golem kinsoku、終了コード 3）。設定を変えると、もう一度試します"] },
  { name: "the trial is not JSON", kinsoku: FINE, trial: out(1, "", "golem: 予期しない誤り"), reasons: ["golem: 予期しない誤り"] },
  { name: "the trial fails without a word", kinsoku: FINE, trial: out(3, ""), reasons: ["error[A03245]: Golem が理由を出さずに終わったため、試し組みできませんでした（golem build、終了コード 3）。設定を変えると、もう一度試します"] },
  { name: "neither is supported", kinsoku: out(2, "", RC4_KINSOKU), trial: out(2, "", RC4_BUILD), reasons: [TRIAL_UNSUPPORTED, KINSOKU_UNSUPPORTED] },
  { name: "the trial only warns", kinsoku: FINE, trial: out(0, "", `[${OVER_LEAD(1)},${TRIAL_ERROR("G03120", 2, "注意", "style.toml", "warning")}]`), reasons: [] },
  { name: "the trial finds an error of the manuscript", kinsoku: FINE, trial: trialOf(TRIAL_ERROR("G02001", 3, "原稿の誤り", "a.gm")), reasons: [] },
];
const answered = (a: { kinsoku: Out; trial: Out }): Result => ({ revision: 1, kinsoku: readKinsoku(a.kinsoku), trial: readTrial(a.trial, PROJECT) });

test("ADR 0346 I1: the panel settles on the answers of this revision exactly when they give no reason", () => {
  for (const a of ANSWERS) {
    const r = answered(a);
    assert.ok(showable(r, 1), a.name);
    assert.deepEqual(blockReasons(r), a.reasons, a.name);
    assert.equal(settles(r, 1), a.reasons.length === 0, a.name);
    assert.ok(blockReasons(r).every((x) => x.trim() !== ""), a.name);
  }
});

test("ADR 0346 I2: a reason both commands give is there once, and the same error on another line is another reason", () => {
  for (const a of ANSWERS) {
    const reasons = blockReasons(answered(a));
    assert.equal(new Set(reasons).size, reasons.length, a.name);
  }
  const twice = trialOf(TRIAL_ERROR("G07155", 1, PITCH), TRIAL_ERROR("G07155", 1, PITCH));
  assert.deepEqual(blockReasons(answered({ kinsoku: FINE, trial: twice })), [`1 行：${PITCH}（G07155）`]);
});

test("ADR 0346 I3: every error of style.toml in the trial and every diagnostic of a failed golem kinsoku is among the reasons", () => {
  for (const a of ANSWERS) {
    const r = answered(a);
    const reasons = blockReasons(r);
    const found = [
      ...(r.trial.kind === "ok" ? r.trial.settingErrors.map((d) => ({ line: d.span?.line, message: d.message, code: d.code })) : []),
      ...(r.kinsoku.kind === "error" ? r.kinsoku.diagnostics : []),
    ];
    for (const d of found) assert.ok(reasons.includes(`${d.line} 行：${d.message}（${d.code}）`), `${a.name}: ${d.code}`);
    if (r.kinsoku.kind === "error" && !r.kinsoku.diagnostics.length) assert.ok(reasons.includes(r.kinsoku.message), a.name);
  }
});

test("ADR 0346 I4: the panel settles on the same answers as before the reasons decided it", () => {
  // the expression of settles before ADR 0346
  const before = (r: Result, current: number): boolean =>
    showable(r, current) && r.kinsoku.kind === "ok" && r.trial.kind === "ok" && r.trial.settingErrors.length === 0;
  // every answer of one command with every answer of the other, for this revision and for another
  for (const k of ANSWERS)
    for (const t of ANSWERS)
      for (const current of [1, 2]) {
        const r = answered({ kinsoku: k.kinsoku, trial: t.trial });
        assert.equal(settles(r, current), before(r, current), `${k.name} / ${t.name} / ${current}`);
      }
});
