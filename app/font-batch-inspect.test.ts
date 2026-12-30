import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { axesMarkup, createFontBatchInspector, editorMarkup, outlineCommands, type FontBatchView } from "./font-batch-inspect.ts";

const font = (face: number): FontBatchView => ({
  sha256: "c".repeat(64), face, units_per_em: 1000, characters: {"65": 1},
  glyphs: [{id: 1, name: "A", advance: 460, left_side_bearing: 10, outline: {kind: "empty"}}],
  pairs: [], conditional_pairs: [], positioning_unavailable: null,
});

test("ADR 0269 I2: opening the read-only viewer inspects the selected ID and discards closed or stale responses", async () => {
  const outstanding = new Map<string, (view: FontBatchView) => void>();
  const drawn: number[] = [];
  const inspector = createFontBatchInspector(
    id => new Promise(resolve => outstanding.set(id, resolve)),
    frame => { if (frame.kind === "ready") drawn.push(frame.view.face); },
  );
  const first = inspector.open("first");
  const second = inspector.open("second");
  outstanding.get("second")!(font(2));
  outstanding.get("first")!(font(1));
  await Promise.all([first, second]);
  const closed = inspector.open("closed");
  inspector.close();
  outstanding.get("closed")!(font(3));
  await closed;
  assert.deepEqual([...outstanding.keys()], ["first", "second", "closed"]);
  assert.deepEqual(drawn, [2]);
});

test("ADR 0269 I3: a rejected inspect shows the full diagnostic and no glyph view", async () => {
  const frames: unknown[] = [];
  const inspector = createFontBatchInspector(
    async () => { throw "ktav: Operation 3: Invalid pair."; },
    frame => frames.push(frame),
  );
  await inspector.open("missing");
  assert.deepEqual(frames, [
    {kind: "loading"}, {kind: "failed", message: "ktav: Operation 3: Invalid pair."},
  ]);
});

test("ADR 0251 I1: consecutive off-curve points expand to a midpoint in font coordinates", () => {
  assert.deepEqual(outlineCommands({kind: "quadratic", contours: [[
    {x: 40, y: 60, on_curve: false}, {x: 80, y: 20, on_curve: false},
    {x: 0, y: 0, on_curve: true},
  ]]}), [
    {op: "move", to: [0, 0]},
    {op: "quad", control: [40, 60], to: [60, 40]},
    {op: "quad", control: [80, 20], to: [0, 0]},
    {op: "close"},
  ]);
});

test("ADR 0251 I1, ADR 0269 I1: editor markup exposes advance, pair, trial, undo/redo, and save-as controls with >= 24px CSS", () => {
  const html = editorMarkup();
  for (const attr of [
    "data-glyph-advance-input",
    "data-glyph-advance-apply",
    "data-glyph-pair-right-input",
    "data-glyph-pair-value-input",
    "data-glyph-pair-apply",
    "data-glyph-undo",
    "data-glyph-redo",
    "data-glyph-trial",
    "data-glyph-trial-text",
    "data-glyph-trial-output",
    "data-glyph-save-to",
    "data-glyph-save",
    "data-glyph-save-status",
  ]) {
    assert.ok(html.includes(attr), `missing ${attr}`);
  }
  assert.doesNotMatch(html, /<select[\s>]/);
  const css = fs.readFileSync(path.resolve(import.meta.dirname, "library-view.css"), "utf8");
  const editorControlBlock = /\.ktav-glyph-editor[\s\S]*?min-height:\s*(2[4-9]|[3-9]\d)px/.exec(css)?.[0] ?? "";
  assert.ok(editorControlBlock.length > 0, ".ktav-glyph-editor controls must have min-height >= 24px");
  assert.match(css, /\.ktav-glyph-editor[\s\S]*?appearance:\s*none/, ".ktav-glyph-editor controls must reset native appearance");
});

test("ADR 0364 I8: the axes of a ktav that takes no axis values are disabled at the defaults, with the reason", () => {
  const axes = [{tag: "wght", min: 100, default: 400, max: 900}, {tag: "wdth", min: 75, default: 100, max: 125}];
  const off = axesMarkup(axes, false), on = axesMarkup(axes, true);
  assert.equal(off.match(/<input[^>]* disabled/g)?.length, 4);
  assert.match(off, /data-glyph-axes-reset disabled/);
  assert.match(off, /この ktav は軸の値を受けないので、既定の軸の値で表示しています/);
  assert.match(off, /value="400"[\s\S]*value="100"/);
  assert.doesNotMatch(on, /disabled|この ktav/);
});

test("ADR 0318 I3: sidebar, toolbar, and manage popover controls enforce min-height >= 24px and appearance: none", () => {
  const css = fs.readFileSync(path.resolve(import.meta.dirname, "library-view.css"), "utf8");
  for (const selector of [
    ".resource-library-sidebar",
    ".resource-library-toolbar",
    ".resource-library-manage-popover",
  ]) {
    assert.ok(css.includes(selector), `library-view.css must define ${selector}`);
  }
  assert.match(css, /\.resource-library-toolbar[\s\S]*?min-height:\s*(2[4-9]|[3-9]\d)px/);
  assert.match(css, /\.resource-library-sidebar[\s\S]*?min-height:\s*(2[4-9]|[3-9]\d)px/);
  assert.match(css, /\.resource-library-manage-popover[\s\S]*?min-height:\s*(2[4-9]|[3-9]\d)px/);
  assert.match(css, /appearance:\s*none/);
  assert.doesNotMatch(css, /\.resource-library-kinds\b/);
  assert.doesNotMatch(css, /\.ktav-font-nav\b/);
  assert.doesNotMatch(css, /\.resource-library-drop\b\s*\{/);
});

test("ADR 0364 I5: the chosen display of the glyph view outlives a reload of the page", async () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const items = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", {configurable: true, value: {
    getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value),
  }});
  // A query makes Node load the module again, as a reload of the page does.
  const load = (at: string): Promise<typeof import("./font-batch-inspect.ts")> => import(`./font-batch-inspect.ts?${at}`);
  try {
    const chosen = {layers: {handles: false}, details: true};
    (await load("before")).setGlyphDisplay(chosen);
    assert.deepEqual((await load("after")).glyphDisplay(), chosen);
    items.clear();
    assert.deepEqual((await load("quit")).glyphDisplay(), {layers: {}, details: false});
  } finally {
    if (before) Object.defineProperty(globalThis, "sessionStorage", before);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  }
});
