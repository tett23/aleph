import assert from "node:assert/strict";
import test from "node:test";
import { createSpecimenSamples, loadSpecimenFace } from "./font-specimens.ts";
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

test("ADR 0127 I3: closing while a face loads discards that result", async () => {
  const closed = new AbortController();
  let finish!: (value: string) => void;
  const pending = loadSpecimenFace(closed.signal, () => new Promise<string>(resolve => { finish = resolve; }));
  closed.abort();
  finish("old");
  assert.equal(await pending, undefined);
  assert.equal(await loadSpecimenFace(new AbortController().signal, async () => "new"), "new");
});
