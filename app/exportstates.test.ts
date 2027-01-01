import assert from "node:assert/strict";
import test from "node:test";
import { createExportStates, exportLinesHtml, exportRowText, exportStateText, type ExportLook, type ExportRow, type ExportView } from "./exportstates.ts";

const at = (...date: [number, number, number, number, number]) => new Date(...date).getTime() / 1000;
const NOW = new Date(2027, 0, 2, 9, 0);
const row = (more: Partial<ExportRow> = {}): ExportRow => ({
  target: "pdf", profile: "prod", marks: "japanese", startedAt: at(2027, 0, 1, 22, 5), state: { kind: "same" }, ...more,
});

test("ADR 0378 I1, I2, I5: each state is said in words, with its reason", () => {
  const two = { count: 2, names: ["03.gm", "figures/map.png"] };
  assert.deepEqual([
    exportStateText({ kind: "no-record" }),
    exportStateText({ kind: "outputs-changed" }),
    exportStateText({ kind: "changed", ...two }),
    exportStateText({ kind: "changed", count: 7, names: ["1", "2", "3", "4", "5"] }),
    exportStateText({ kind: "unsettled", count: 1, names: ["03.gm"] }),
    exportStateText({ kind: "unreadable", count: 1, names: ["map.png"] }),
    exportStateText({ kind: "golem-replaced" }),
    exportStateText({ kind: "same" }),
  ], [
    "分かりません（書き出しの記録がありません）",
    "分かりません（書き出しの後に、成果物が替わっています）",
    "書き出しの後に 2 件変わりました: 03.gm、figures/map.png",
    "書き出しの後に 7 件変わりました: 1、2、3、4、5、ほか 2 件",
    "分かりません（書き出しのあいだに変わりました: 03.gm）",
    "分かりません（読めません: map.png）",
    "分かりません（書き出しの後に Golem が替わりました）",
    "書き出しの後に変わったファイルはありません",
  ]);
});

test("ADR 0378 I1: a line has the target, the profile, the marks and the time of the export", () => {
  const line = (more: Partial<ExportRow>) => exportRowText(row(more), NOW);
  assert.equal(line({}), "pdf　prod、トンボ japanese、1/1 22:05　書き出しの後に変わったファイルはありません");
  assert.equal(line({ target: "epub", profile: "dev", marks: null, startedAt: at(2026, 11, 31, 8, 30) }), "epub　dev、2026/12/31 8:30　書き出しの後に変わったファイルはありません");
  assert.equal(line({ target: "cover", profile: null, marks: null, startedAt: null, state: { kind: "no-record" } }), "cover　分かりません（書き出しの記録がありません）");
});

test("ADR 0378 I2: the lines say that they are looked for, or why that failed, and escape the names", () => {
  assert.equal(exportLinesHtml(null, NOW), "<div>確かめています</div>");
  assert.equal(exportLinesHtml({ reason: "読めません" }, NOW), "<div>分かりません（読めません）</div>");
  assert.equal(exportLinesHtml([], NOW), "");
  const html = exportLinesHtml([row({ state: { kind: "changed", count: 1, names: ["<b>.gm"] } }), row({ target: "epub" })], NOW);
  assert.match(html, /^<div>pdf.*&lt;b&gt;\.gm<\/div><div>epub.*<\/div>$/);
});

/** The states with the answers in the test's hands. */
const harness = () => {
  const asked: { project: string; answer: (rows: ExportRow[]) => Promise<void>; refuse: (e: Error) => Promise<void> }[] = [];
  const drawn: [ExportView, ExportLook][] = [];
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  const states = createExportStates({
    ask: (project) => new Promise((resolve, reject) => {
      asked.push({
        project,
        answer: (rows) => { resolve(rows); return settle(); },
        refuse: (error) => { reject(error); return settle(); },
      });
    }),
    drawn: (view, look) => { drawn.push([view, look]); },
  });
  return { states, asked, drawn, settle };
};

test("ADR 0378 I4: a change takes the state back at once, and the answer of before it is not shown", async () => {
  for (const change of [
    (h: ReturnType<typeof harness>) => h.states.changed(["/w/book/03.gm"]),
    (h: ReturnType<typeof harness>) => h.states.changed([], ["/w/book/figures"]),
    (h: ReturnType<typeof harness>) => h.states.changed([], ["/w"]),
    (h: ReturnType<typeof harness>) => h.states.exported("/w/book"),
    (h: ReturnType<typeof harness>) => h.states.focused(),
  ]) {
    const h = harness();
    h.states.show("popup", "/w/book");
    assert.deepEqual(h.drawn, [["popup", null]]);
    await h.asked[0].answer([row()]);
    assert.deepEqual(h.states.look("/w/book"), [row()]);
    change(h);
    assert.equal(h.states.look("/w/book"), null);
    assert.deepEqual(h.drawn.at(-1), ["popup", null]);
    assert.equal(h.asked.length, 2);
    // another change before the answer
    change(h);
    await h.asked[1].answer([row()]);
    assert.equal(h.states.look("/w/book"), null);
    assert.equal(h.asked.length, 3);
    const now = [row({ state: { kind: "changed", count: 1, names: ["03.gm"] } })];
    await h.asked[2].answer(now);
    assert.deepEqual(h.drawn.at(-1), ["popup", now]);
    assert.equal(h.asked.length, 3);
  }
});

test("ADR 0378 I4: a change in another project, and one while nothing is shown, asks for nothing", async () => {
  const h = harness();
  h.states.changed(["/w/book/03.gm"]);
  h.states.focused();
  assert.equal(h.asked.length, 0);
  h.states.show("log", "/w/book");
  await h.asked[0].answer([row()]);
  h.states.changed(["/w/book-2/03.gm"], ["/w/other"]);
  h.states.exported("/w/other");
  assert.deepEqual(h.states.look("/w/book"), [row()]);
  assert.equal(h.asked.length, 1);
});

test("ADR 0378 I4: a view is looked for when it opens, not when it is drawn again, and both views say the same", async () => {
  const h = harness();
  h.states.show("log", "/w/book");
  h.states.show("log", "/w/book");
  assert.equal(h.asked.length, 1);
  await h.asked[0].answer([row()]);
  h.states.show("popup", "/w/book");
  assert.equal(h.asked.length, 2);
  await h.asked[1].answer([]);
  assert.deepEqual(h.drawn.slice(-2), [["log", []], ["popup", []]]);
  h.states.show("popup", null);
  assert.deepEqual(h.states.look("/w/book"), []);
  h.states.show("log", null);
  assert.equal(h.states.look("/w/book"), null);
  h.states.show("log", "/w/book");
  assert.equal(h.asked.length, 3);
});

test("ADR 0378 I2: a refusal is shown with its reason", async () => {
  const h = harness();
  h.states.show("popup", "/w/book");
  await h.asked[0].refuse(new Error("読めません"));
  assert.deepEqual(h.drawn.at(-1), ["popup", { reason: "読めません" }]);
});
