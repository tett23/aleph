import { test } from "node:test";
import assert from "node:assert/strict";
import { createTextRuns } from "./text-runs.ts";

test("ADR 0148 I3: loaded font invalidates cached glyph widths for the same font string", () => {
  let width = 8;
  let measured = 0;
  const canvas = {
    font: "",
    fontKerning: "auto",
    measureText(text: string) { measured++; return { width: text.length * width }; },
  } as unknown as CanvasRenderingContext2D;
  const runs = createTextRuns(canvas);
  const line = [{ glyphs: [{ offset: 0, text: "a", x: 0, y: 0, sideways: false }] }];
  const render = () => runs(line, false, () => ({ font: '400 16px "Aleph IBM Plex Mono"' }), "16px serif", "black")[0].advances[1];
  assert.equal(render(), 8);
  width = 12;
  assert.equal(render(), 8);
  assert.equal(measured, 1);
  runs.clear();
  assert.equal(render(), 12);
  assert.equal(measured, 2);
});
