import assert from "node:assert/strict";
import test from "node:test";
import type { Diag } from "./ed/diag.ts";
import { textOf } from "./ed/text.ts";
import { createCheckDiagnostics, diagnosticRow, editorDiagnostics, lineDiagnostics } from "./editor/canvas-trial/check-diagnostics.ts";
import {
  DEPS_LOADING, depsHtml, fillDeps, limitOf, markSpan, sentenceHtml, summaryText, treeHtml, withDeps,
  type DepsCall, type DepsFound, type DepsNode, type DepsTarget,
} from "./panini-deps.ts";

/** The ADR's t.txt. */
const T = "今日は晴れだ。\n私は可愛い小さい大きな漢字と漢字と漢字と漢字と漢字を読む。\n";
const at = (s: string, n = 0) => {
  let i = -1;
  for (let k = 0; k <= n; k++) i = T.indexOf(s, i + 1);
  return i;
};
const node = (surface: string, pos: string, from: number, relation: string | null, distance: number, children: DepsNode[] = []): DepsNode =>
  ({ from, to: from + surface.length, surface, pos, relation, distance, children });

const WATASHI = at("私") - 1; // with the line break before it, as panini gives it
const MESSAGE = "修飾距離が長い可能性があります (距離 15 トークン > 上限 12) (P02005)";
const watashi: DepsNode = { ...node("私", "代名詞", at("私"), "nsubj", 15), from: WATASHI };
const yomu = node("読む", "動詞-一般", at("読む"), null, 0, [watashi, node("漢字", "名詞-普通名詞-一般", at("漢字", 4), "obj", 2)]);
const kanji = node("漢字", "名詞-普通名詞-一般", at("漢字"), null, 0, [
  node("可愛い", "形容詞-一般", at("可愛い"), "amod", 3),
  node("小さい", "形容詞-一般", at("小さい"), "amod", 2),
  node("大きな", "連体詞", at("大きな"), "amod", 1),
]);
/** What panini_deps gives for 私 on t.txt (src-tauri/src/panini.rs's tests). */
const FOUND: DepsFound = {
  sentence: { from: WATASHI, to: at("。", 1) + 1, text: T.slice(WATASHI, at("。", 1) + 1) },
  roots: [kanji, yomu],
  dependent: watashi,
  head: { ...yomu, children: [] },
};

const p02005 = (from = WATASHI, message = MESSAGE): Diag => ({ from, to: from + 2, severity: "info", message, rule: "P02005" });
const p02001: Diag = { from: 3, to: 4, severity: "info", message: "助詞が連続しています (P02001)", rule: "P02001" };
const lsp: Diag = { from: 0, to: 2, severity: "error", message: "golem", source: "lsp" };
const row = (d: DepsTarget) => `<div class="hover-diag">${d.message}</div>`;
const slots = (html: string) => html.match(/data-panini-deps=/g)?.length ?? 0;

/** A fake panini_deps: each call waits until it is answered. */
const fakeDeps = () => {
  const calls: { text: string; from: number; to: number; answer: (f: DepsFound | null) => void; fail: (e: string) => void }[] = [];
  const call: DepsCall = (text, from, to) => new Promise((answer, fail) => calls.push({ text, from, to, answer, fail: (e) => fail(e) }));
  return { calls, call };
};
const flush = () => new Promise((r) => setTimeout(r, 0));

/** A hover's slots as fillDeps writes them, with the rows outside them. */
const hover = (list: readonly DepsTarget[]) => {
  const html = withDeps(list, row);
  const filled = new Map<number, { innerHTML: string }>();
  list.forEach((d, k) => d.rule === "P02005" && filled.set(k, { innerHTML: DEPS_LOADING }));
  return { html, filled, slot: (k: number) => filled.get(k) ?? null, placed: { n: 0 } };
};

test("ADR 0235 I7: a hover without P02005 has no 係り受け section", () => {
  assert.equal(slots(withDeps([lsp, p02001], row)), 0);
  assert.equal(withDeps([lsp, p02001], row), row(lsp) + row(p02001));
});

test("ADR 0235 I7: two P02005 diagnostics get two sections, each after its own row", () => {
  const html = withDeps([p02005(), p02005(0)], row);
  assert.equal(slots(html), 2);
  assert.ok(html.indexOf('data-panini-deps="0"') < html.indexOf('data-panini-deps="1"'));
  assert.ok(html.indexOf('data-panini-deps="0"') > html.indexOf(MESSAGE));
  assert.ok(html.includes(DEPS_LOADING));
});

test("ADR 0235 I7: P02005 and P02001 on one line give one section, P02005's", () => {
  const html = withDeps([p02001, p02005()], row);
  assert.equal(slots(html), 1);
  assert.ok(html.includes('data-panini-deps="1"'));
  assert.ok(html.startsWith(row(p02001)));
});

test("ADR 0235 I7: only a rule of P02005 asks panini_deps", async () => {
  const fake = fakeDeps();
  const h = hover([p02001, lsp, p02005()]);
  void fillDeps([p02001, lsp, p02005()], { call: fake.call, text: () => T, slot: h.slot, alive: () => true, placed: () => {} });
  assert.deepEqual(fake.calls.map((c) => [c.text, c.from, c.to]), [[T, WATASHI, WATASHI + 2]]);
});

test("ADR 0235 I8: the summary's distance is the dependent node's distance", () => {
  assert.equal(summaryText(FOUND, MESSAGE), "「私」が 15 トークン先の「読む」に係っています (主語、上限 12 トークン)");
  const far = { ...FOUND, dependent: { ...watashi, distance: 21 } };
  assert.ok(summaryText(far, MESSAGE).includes("21 トークン"));
  assert.ok(depsHtml(FOUND, MESSAGE).includes("15 トークン"));
});

test("ADR 0235 I8: without 上限 N in the message the summary leaves the limit out", () => {
  assert.equal(limitOf(MESSAGE), 12);
  assert.equal(limitOf("距離 15 トークン"), null);
  assert.equal(summaryText(FOUND, "長い (P02005)"), "「私」が 15 トークン先の「読む」に係っています (主語)");
  const other = { ...FOUND, dependent: { ...watashi, relation: "advcl" } };
  assert.ok(summaryText(other, MESSAGE).includes("(advcl、上限 12 トークン)"));
});

test("ADR 0235 I9: the marks leave out the line break and spaces before a word", () => {
  assert.deepEqual(markSpan(FOUND.sentence, watashi), [WATASHI + 1, WATASHI + 2]);
  assert.deepEqual(markSpan(FOUND.sentence, yomu), [yomu.from, yomu.to]);
  const html = sentenceHtml(FOUND);
  const marks = [...html.matchAll(/<mark class="deps-word">([^<]*)<\/mark>/g)].map((m) => m[1]);
  assert.deepEqual(marks, ["私", "読む"]);
  assert.ok(!html.includes("\n"));
  assert.ok(html.includes('<span class="deps-between">は可愛い小さい大きな漢字と漢字と漢字と漢字と漢字を</span>'));
  assert.ok(html.endsWith("。</div>"));
});

test("ADR 0235 I10: the tree has both roots in order and emphasizes only 私 to 読む", () => {
  const html = treeHtml(FOUND);
  assert.equal(html.match(/deps-edge/g)?.length, 1);
  assert.match(html, /<span class="deps-node deps-edge"><b>私<\/b>/);
  const roots = [...html.matchAll(/<li><span class="deps-node"><b>([^<]*)<\/b>/g)].map((m) => m[1]);
  assert.deepEqual(roots.slice(0, 1), ["漢字"]);
  assert.ok(html.indexOf("<b>漢字</b>") < html.indexOf("<b>読む</b>"));
  assert.ok(html.includes("<small>代名詞</small>"));
  assert.ok(html.includes("<small>動詞</small>"), "only the first part of the part of speech");
  assert.ok(html.includes("nsubj") && html.includes("15"));
});

test("ADR 0235 I11: a result after the hover closed is not drawn", async () => {
  const fake = fakeDeps();
  const h = hover([p02005()]);
  let open = true;
  const done = fillDeps([p02005()], { call: fake.call, text: () => T, slot: h.slot, alive: () => open, placed: () => h.placed.n++ });
  open = false;
  fake.calls[0].answer(FOUND);
  await done;
  assert.equal(h.filled.get(0)?.innerHTML, DEPS_LOADING);
  assert.equal(h.placed.n, 0);
});

test("ADR 0235 I11: a result after one character of the text changed is not drawn", async () => {
  const fake = fakeDeps();
  const h = hover([p02005()]);
  let text = T;
  const done = fillDeps([p02005()], { call: fake.call, text: () => text, slot: h.slot, alive: () => true, placed: () => h.placed.n++ });
  text = T.replace("晴", "雨");
  fake.calls[0].answer(FOUND);
  await done;
  assert.equal(h.filled.get(0)?.innerHTML, DEPS_LOADING);
});

test("ADR 0235 I11: a result while the hover is open and the text the same is drawn, and the hover placed again", async () => {
  const fake = fakeDeps();
  const h = hover([p02005()]);
  const done = fillDeps([p02005()], { call: fake.call, text: () => T, slot: h.slot, alive: () => true, placed: () => h.placed.n++ });
  fake.calls[0].answer(FOUND);
  await done;
  assert.equal(h.filled.get(0)?.innerHTML, depsHtml(FOUND, MESSAGE));
  assert.equal(h.placed.n, 1);
});

test("ADR 0235 I12: a failing panini_deps gives its section one line and leaves the other rows", async () => {
  const fake = fakeDeps();
  const list = [lsp, p02005(), p02005(0)];
  const h = hover(list);
  const before = h.html;
  const done = fillDeps(list, { call: fake.call, text: () => T, slot: h.slot, alive: () => true, placed: () => {} });
  fake.calls[0].fail("panini が終了コード 2 で終わりました");
  fake.calls[1].answer(null);
  await done;
  await flush();
  assert.match(h.filled.get(1)!.innerHTML, /^<div class="deps-note">[^<]*panini が終了コード 2 で終わりました[^<]*<\/div>$/);
  assert.match(h.filled.get(2)!.innerHTML, /^<div class="deps-note">[^<]+<\/div>$/);
  assert.notEqual(h.filled.get(2)!.innerHTML, DEPS_LOADING);
  assert.equal(h.html, before);
  assert.ok(h.html.startsWith(row(lsp)));
});

test("ADR 0235 I13: a rule changes neither the Canvas hover's text nor the problems' rows", () => {
  const doc = textOf(T);
  const make = (withRule: boolean) => {
    const checks = createCheckDiagnostics(() => {});
    const d = p02005();
    checks.set([withRule ? d : { ...d, rule: undefined }], "panini");
    return checks.all();
  };
  const rows = (c: ReturnType<typeof make>) => [...lineDiagnostics(doc, new Map(), c).values()].flat().map(diagnosticRow);
  assert.deepEqual(rows(make(true)), rows(make(false)));
  assert.ok(!rows(make(true))[0].includes("P02005 修飾"), "no code before the text");
  assert.deepEqual(editorDiagnostics(doc, make(true)), editorDiagnostics(doc, make(false)));
  const line = [...lineDiagnostics(doc, new Map(), make(true)).values()].flat()[0];
  assert.equal(line.code, "");
  assert.equal(line.rule, "P02005");
  assert.deepEqual([line.from, line.to], [WATASHI, WATASHI + 2]);
});
