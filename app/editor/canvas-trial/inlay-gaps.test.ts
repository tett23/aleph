// The gaps of the inlay hints in the Canvas editor's engine (docs/adr/0277), loaded from the
// engine.wasm that `npm test` builds first.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { loadCore } from "./core.ts";
import { selectedText } from "./editing-keys.ts";
import { searchMarks } from "./search.ts";

type State = { text?: string; selection: { anchor: number; head: number }; revision: number };
type Frame = { lines: { stops: { x: number; y: number; offset: number }[] }[] };

const text = "let x = 1\nlet yy = x\n";
const label = ": Int";
const port = { x: 0, y: 0, width: 800, height: 400, affinity: null };

/** An engine with the text open and every character 10 px wide; with the hints' gaps when `gaps` is given. */
const engine = async (gaps?: [number, number][]) => {
  const core = await loadCore(await readFile(new URL("./engine.wasm", import.meta.url)));
  let state = core.request<State>("open", { text });
  core.request("options", { options: { vertical: false, inline_limit: 800, horizontal_reference_width: null, strict: true, hanging: false, font_size: 16, line_step: 26, block_tail: 0 } });
  core.request("metrics", { widths: Object.fromEntries([...new Set(text.replace(/\n/g, ""))].map((c) => [c, 10])) });
  if (gaps) core.request("gaps", { widths: gaps });
  const run = (op: string, fields: Record<string, unknown> = {}) => {
    const next = core.request<State>(op, fields);
    state = { ...state, ...next, text: next.text ?? state.text };
    return state;
  };
  return { core, run, text: () => state.text ?? text, frame: () => core.request<Frame>("view", port) };
};

test("ADR 0277 I6: copying a line that has hints copies the text of its range alone", async () => {
  for (const gaps of [undefined, [[5, 48], [9, 40]] as [number, number][]]) {
    const { core, text: now } = await engine(gaps);
    const line = core.request<{ anchor: number; head: number }>("line_selection", { at: 2 });
    const chosen = core.request<{ anchor: number; head: number }>("select", { selection: line });
    assert.equal(selectedText(now(), chosen), "let x = 1");
    assert.equal(selectedText(now(), chosen), now().slice(0, 9));
  }
});

test("ADR 0277 I6: searching for a hint's label finds what the text without hints finds", async () => {
  const plain = await engine();
  const hinted = await engine([[5, 48], [16, 48]]);
  assert.equal(hinted.text(), plain.text());
  for (const search of [label, "Int", "x"]) {
    assert.deepEqual(searchMarks(hinted.text(), { search }, { anchor: 0, head: 0 }), searchMarks(plain.text(), { search }, { anchor: 0, head: 0 }));
  }
  assert.deepEqual(searchMarks(hinted.text(), { search: label }, { anchor: 0, head: 0 }).matches, []);
});

test("ADR 0277 I6: a character typed and taken back gives the same text and history with gaps as without", async () => {
  const steps = async (gaps?: [number, number][]) => {
    const { run, frame } = await engine(gaps);
    run("select", { selection: { anchor: 3, head: 3 } });
    const typed = run("insert", { text: "z" });
    // the engine drops the gaps at the edit: the stops are those of the text alone
    const afterTyping = frame().lines.map((line) => line.stops.map((stop) => stop.x));
    const undone = run("undo");
    const redone = run("redo");
    return { typed: typed.text, undone: undone.text, redone: redone.text, revisions: [typed.revision, undone.revision, redone.revision], afterTyping };
  };
  assert.deepEqual(await steps([[5, 48], [9, 40]]), await steps());
});

// ADR 0277: the gaps move the stops after them along, and no stop is added for them
test("the gaps sent move the stops after them and add none", async () => {
  const plain = await engine();
  const hinted = await engine([[5, 48]]);
  const stops = (frame: Frame) => frame.lines[0].stops;
  assert.deepEqual(stops(hinted.frame()).map((s) => s.offset), stops(plain.frame()).map((s) => s.offset));
  const x = (frame: Frame, offset: number) => stops(frame).find((s) => s.offset === offset)!.x;
  assert.equal(x(hinted.frame(), 5), x(plain.frame(), 5));
  assert.equal(x(hinted.frame(), 6), x(plain.frame(), 6) + 48);
});
