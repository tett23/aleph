import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_EXAGGERATION,
  HEIGHT_3D_DISCLAIMER,
  canEnableHeight3d,
  heightGridVertices,
} from "./height3d.ts";

test("ADR 0259 I1: 3D 高さプレビュー — requires HeightMap and maxUm, maps 0/32768/65535 to 0..maxUm, and keeps default exaggeration 1", () => {
  assert.equal(DEFAULT_EXAGGERATION, 1);
  assert.match(HEIGHT_3D_DISCLAIMER, /加工の概算/);

  const missing = canEnableHeight3d(null, null);
  assert.equal(missing.enabled, false);
  assert.ok(missing.reason);

  const ready = canEnableHeight3d(Uint16Array.of(0, 32768, 65535), 40);
  assert.equal(ready.enabled, true);
  assert.equal(ready.reason, null);

  const grid = heightGridVertices({
    widthMm: 148,
    heightMm: 210,
    cols: 3,
    rows: 1,
    samples: Uint16Array.of(0, 32768, 65535),
    widthPx: 3,
    heightPx: 1,
    maxUm: 60,
    exaggeration: 1,
  });
  // 3 vertices * 3 floats (x, y, z in mm)
  assert.equal(grid.positions.length, 9);
  assert.equal(grid.positions[2], 0);
  assert.ok(Math.abs(grid.positions[5] - (60 * (32768 / 65535)) / 1000) < 1e-6);
  assert.ok(Math.abs(grid.positions[8] - 60 / 1000) < 1e-6);

  // Exaggeration scales Z visually without mutating input samples
  const samples = Uint16Array.of(0, 32768, 65535);
  const exag = heightGridVertices({
    widthMm: 148,
    heightMm: 210,
    cols: 3,
    rows: 1,
    samples,
    widthPx: 3,
    heightPx: 1,
    maxUm: 60,
    exaggeration: 5,
  });
  assert.ok(Math.abs(exag.positions[8] - (60 * 5) / 1000) < 1e-6);
  assert.deepEqual([...samples], [0, 32768, 65535]);
});
