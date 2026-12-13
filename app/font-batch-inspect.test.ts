import assert from "node:assert/strict";
import { test } from "node:test";
import { createFontBatchInspector, outlineCommands, type FontBatchView } from "./font-batch-inspect.ts";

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
