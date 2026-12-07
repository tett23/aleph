import assert from "node:assert/strict";
import test from "node:test";
import { createSpecimenRenderer, type SpecimenFrame } from "./font-specimen-canvas.ts";
import { createSpecimenSamples } from "./font-specimens.ts";
import { initialState, reduce, writeTabs } from "./store.ts";

test("ADR 0127 I1, A1: distinct relative paths open distinct temporary tabs, and reselection follows a moved tab", () => {
  const a = { project: "/w/a", path: "body/Test.otf" };
  let state = reduce(initialState(), { type: "showFontSpecimen", font: a });
  const first = state.panes[0].tabs[0].id;
  state = reduce(state, { type: "showFontSpecimen", font: { ...a, path: "notes/Test.otf" } });
  state = reduce(state, { type: "split" });
  state = reduce(state, { type: "showFontSpecimen", font: a });
  assert.equal(state.panes[state.pane].tabs[state.panes[state.pane].active].id, first);
  assert.equal(state.panes.flatMap(p => p.tabs).length, 2);
  assert.deepEqual(writeTabs(state).panes.flatMap(p => p.tabs), []);
});

test("ADR 0127 I2, A2: a project updates its open views together and retains its draft", () => {
  const samples = createSpecimenSamples();
  samples.ensure("/a", "ja");
  samples.ensure("/b", "en");
  const updates: string[] = [];
  const off = samples.watch("/a", sample => updates.push(sample.text));
  const offSecond = samples.watch("/a", sample => updates.push(sample.text));
  samples.set("/a", { language: "ja", text: "雪\n\n朝" });
  samples.set("/a", { language: "ja", text: "" });
  off();
  offSecond();
  assert.deepEqual(updates.slice(-4), ["雪\n\n朝", "雪\n\n朝", "", ""]);
  assert.equal(samples.ensure("/a", "en").text, "");
  assert.match(samples.ensure("/b", "en").text, /^The quick brown fox/);
});

test("ADR 0127 I3: closing a tab ignores its unfinished render", async () => {
  const frames: SpecimenFrame[] = [];
  let finish!: (lines: (string | null)[]) => void;
  const renderer = createSpecimenRenderer(() => new Promise(resolve => { finish = resolve; }), frame => frames.push(frame), 0);
  const pending = renderer.draw("AV");
  renderer.destroy();
  finish([null]);
  await pending;
  assert.deepEqual(frames, [{ kind: "busy" }]);
});

test("ADR 0130 I1: one all-fonts tab per project, apart from the per-file tabs", () => {
  let state = reduce(initialState(), { type: "showFontSpecimen", font: { project: "/w/a", path: null } });
  const all = state.panes[0].tabs[0].id;
  state = reduce(state, { type: "showFontSpecimen", font: { project: "/w/a", path: "body/Test.otf" } });
  state = reduce(state, { type: "showFontSpecimen", font: { project: "/w/b", path: null } });
  state = reduce(state, { type: "showFontSpecimen", font: { project: "/w/a", path: null } });
  const pane = state.panes[state.pane];
  assert.equal(pane.tabs[pane.active].id, all);
  assert.deepEqual(state.panes.flatMap(p => p.tabs).map(t => t.fontSpecimen),
    [{ project: "/w/a", path: null }, { project: "/w/a", path: "body/Test.otf" }, { project: "/w/b", path: null }]);
  assert.deepEqual(writeTabs(state).panes.flatMap(p => p.tabs), []);
});
