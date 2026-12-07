import assert from "node:assert/strict";
import { test } from "node:test";
import { createSpecimenRenderer } from "./font-specimen-canvas.ts";
import { bindSampleInput, catalogSampleDelayMs, createCatalogSpecimenLoader, isKtavFontDrop, ktavLicenseText, ktavSearch } from "./library-ktav.ts";

test("ADR 0154 I3: only font files enter the managed import route, and unknown license stays visible", () => {
  for (const path of ["Font.TTC", "/tmp/A.otf", "/tmp/A.ttf", "/tmp/A.otc"]) {
    assert.equal(isKtavFontDrop(path), true, path);
  }
  assert.equal(isKtavFontDrop("/tmp/LICENSE.txt"), false);
  assert.equal(isKtavFontDrop("/tmp/A.woff2"), false);
  assert.equal(ktavLicenseText({license_unconfirmed: true, license_kind: "OFL-1.1"}), "未確認");
  assert.equal(ktavLicenseText({license_unconfirmed: false, license_kind: "OFL-1.1"}), "OFL-1.1");
});

test("ADR 0154 A1: catalog search sends the query and source to the typed command", async () => {
  const calls: unknown[] = [];
  const search = ktavSearch(async (command, args) => { calls.push([command,args]); return {fonts:[],catalog_available:true}; });
  assert.deepEqual(await search("  Andika ", "catalog"), {fonts:[],catalog_available:true});
  assert.deepEqual(calls, [["library_ktav_search",{query:"Andika",source:"catalog"}]]);
});

test("ADR 0162 I2: only the current edition publishes a specimen", async () => {
  const pending = new Map<string, (value: {path: string; face: number}) => void>();
  const shown: unknown[] = [];
  const loader = createCatalogSpecimenLoader(id => new Promise(resolve => pending.set(id, resolve)), state => shown.push(state));
  const old = loader.load("first");
  loader.reset();
  const current = loader.load("second");
  pending.get("second")!({path:"/second.ttc", face:2});
  await current;
  pending.get("first")!({path:"/first.ttf", face:0});
  await old;
  assert.deepEqual(shown, [
    {kind:"busy"}, {kind:"idle"}, {kind:"busy"}, {kind:"ready", path:"/second.ttc", face:2},
  ]);
});

const fakeSample = () => {
  const listeners = new Map<string, (event: {isComposing?: boolean}) => void>();
  return {
    value: "",
    addEventListener: (type: string, listener: (event: {isComposing?: boolean}) => void) => listeners.set(type, listener),
    oninput: (event: {isComposing: boolean}) => listeners.get("input")!(event),
    oncompositionstart: () => listeners.get("compositionstart")!({}),
    oncompositionend: () => listeners.get("compositionend")!({}),
  };
};

test("ADR 0166 I1, I2: edits and committed compositions wait 1,000 ms; composing text never draws", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const requests: string[] = [];
  const view = createSpecimenRenderer(async text => { requests.push(text); return []; }, () => {}, catalogSampleDelayMs);
  t.after(view.destroy);
  const input = fakeSample();
  const texts: string[] = [];
  bindSampleInput(input as unknown as HTMLTextAreaElement, view, text => texts.push(text));
  const edit = (value: string, isComposing = false) => {
    input.value = value;
    input.oninput({ isComposing });
  };
  assert.equal(catalogSampleDelayMs, 1000);
  edit("A");
  t.mock.timers.tick(999);
  assert.deepEqual(requests, []);
  edit("AV");
  t.mock.timers.tick(999);
  assert.deepEqual(requests, [], "each edit restarts the wait");
  t.mock.timers.tick(1);
  assert.deepEqual(requests, ["AV"]);

  input.oncompositionstart();
  edit("AVか", true);
  edit("AVかな", true);
  t.mock.timers.tick(5000);
  assert.deepEqual(requests, ["AV"], "no request while composing");
  input.value = "AV仮名";
  input.oncompositionend();
  edit("AV仮名");
  t.mock.timers.tick(999);
  assert.deepEqual(requests, ["AV"]);
  t.mock.timers.tick(1);
  assert.deepEqual(requests, ["AV", "AV仮名"]);
  assert.equal(texts.at(-1), "AV仮名");
});

test("ADR 0166 I2, I3: starting a composition discards the waiting and the in-flight drawing", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending: ((rows: (string | null)[]) => void)[] = [];
  const frames: string[] = [];
  const view = createSpecimenRenderer(() => new Promise(resolve => { pending.push(resolve); }),
    frame => frames.push(frame.kind), catalogSampleDelayMs);
  t.after(view.destroy);
  const input = fakeSample();
  bindSampleInput(input as unknown as HTMLTextAreaElement, view, () => {});
  input.value = "old";
  input.oninput({ isComposing: false });
  t.mock.timers.tick(1000);
  await new Promise(setImmediate);
  assert.equal(pending.length, 1);
  input.oncompositionstart();
  pending[0]([]);
  await new Promise(setImmediate);
  assert.ok(!frames.includes("ready"), "a result that arrives after the composition started is not shown");
  input.value = "waiting";
  input.oninput({ isComposing: false });
  input.oncompositionstart();
  t.mock.timers.tick(2000);
  await new Promise(setImmediate);
  assert.equal(pending.length, 1, "the waiting drawing is discarded");
});

test("ADR 0166 I3, I4: the first specimen and clearing do not wait, and a stale result is dropped", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = new Map<string, (rows: (string | null)[]) => void>();
  const frames: string[] = [];
  const view = createSpecimenRenderer(text => new Promise(resolve => { pending.set(text, resolve); }),
    frame => frames.push(frame.kind), catalogSampleDelayMs);
  t.after(view.destroy);
  void view.draw("first", true);
  await new Promise(setImmediate);
  assert.deepEqual([...pending.keys()], ["first"], "the first specimen is requested at once");
  view.draw("next");
  pending.get("first")!([]);
  await new Promise(setImmediate);
  assert.ok(!frames.includes("ready"), "the result made stale by the next edit is not shown");
  view.draw("");
  assert.equal(frames.at(-1), "empty", "clearing does not wait");
  t.mock.timers.tick(1000);
  assert.deepEqual([...pending.keys()], ["first"]);
});
