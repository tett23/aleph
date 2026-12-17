import { test } from "node:test";
import assert from "node:assert/strict";
import { finishLayer, gloss, gradients, heightsUm, lightVector, normal, pitchUm, shade } from "./finish.ts";

const near = (a: number, b: number, what = "") => assert.ok(Math.abs(a - b) < 1e-9, `${what} ${a} ≈ ${b}`);

test("ADR 0243 I1: adr0243_i1_planes turns the height plate into micrometres with maxUm", () => {
  const h = heightsUm(Uint16Array.of(0, 32768, 65535), 30);
  near(h[0], 0);
  near(h[1], 30 * 32768 / 65535);
  near(h[2], 30);
  near(pitchUm(254), 100);
});

test("ADR 0243 I1: a flat surface has the normal (0, 0, 1)", () => {
  const { dx, dy } = gradients(new Float64Array(9).fill(5), 3, 3, 100);
  for (let i = 0; i < 9; i++) normal(dx[i], dy[i]).forEach((v, axis) => near(v, axis === 2 ? 1 : 0));
});

test("ADR 0243 I1: a constant slope gives the same gradient inside and at both edges", () => {
  // h = 10 µm per pixel along x, pixels 100 µm apart: ∂h/∂x = 0.1 everywhere
  const w = 4, ht = 2;
  const h = Float64Array.from({ length: w * ht }, (_, i) => (i % w) * 10);
  const { dx, dy } = gradients(h, w, ht, 100);
  for (let i = 0; i < w * ht; i++) {
    near(dx[i], 0.1, `dx[${i}]`);
    near(dy[i], 0, `dy[${i}]`);
  }
  const n = normal(dx[0], dy[0]);
  const len = Math.hypot(-0.1, 0, 1);
  near(n[0], -0.1 / len);
  near(n[2], 1 / len);
});

test("ADR 0243 I1: a single pixel has no slope", () => {
  const { dx, dy } = gradients(Float64Array.of(42), 1, 1, 100);
  assert.equal(dx[0], 0);
  assert.equal(dy[0], 0);
});

test("ADR 0243 I1: the gloss follows the varnish density at both ends, and the shade follows the light", () => {
  const up: [number, number, number] = [0, 0, 1];
  const overhead = lightVector(0, 90);
  near(gloss(up, overhead, 0), 0);
  near(gloss(up, overhead, 1), 1);
  near(gloss(up, overhead, 0.5), 0.5);
  const tilted = lightVector(0, 30);
  assert.ok(gloss(up, tilted, 1) < 1 && gloss(up, tilted, 1) > 0);
  near(shade(up, overhead), 1);
  near(shade([1, 0, 0], lightVector(180, 0)), 0, "a face turned away is dark, not negative");
});

test("ADR 0243 I1: the finish layer is apart from the proof pixels", () => {
  const varnish = Uint16Array.of(0, 65535);
  const layer = finishLayer({ width: 2, height: 1, dpi: 254, relief: null, varnish: [varnish], light: lightVector(0, 90) });
  assert.equal(layer.length, 8);
  assert.equal(layer[3], 0, "no varnish, no gloss");
  assert.equal(layer[7], 255, "full varnish under the overhead light is full gloss");
});
