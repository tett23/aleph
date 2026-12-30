import { test } from "node:test";
import assert from "node:assert/strict";
import { densityAt, hatched, inkWarnings, overLimit, parseLimit } from "./ink.ts";

test("ADR 0243 I1: a limit is a percentage from 0 to 400, or none", () => {
  assert.deepEqual(parseLimit(""), { limit: null });
  assert.deepEqual(parseLimit("300"), { limit: { num: 300, den: 1 } });
  assert.deepEqual(parseLimit("287.5"), { limit: { num: 2875, den: 10 } });
  assert.deepEqual(parseLimit("0"), { limit: { num: 0, den: 1 } });
  assert.deepEqual(parseLimit("400"), { limit: { num: 400, den: 1 } });
  for (const bad of ["400.1", "-1", "abc", "1e2", "3,0"]) assert.ok("error" in parseLimit(bad), bad);
});

test("ADR 0243 I1: adr0243_i1_planes hatches only the pixel one unit over the limit", () => {
  const limit = { num: 300, den: 1 };
  // 300 % of 65535 is 196605: the sum just at the limit is not over, one unit more is
  assert.equal(overLimit(196605, limit), false);
  assert.equal(overLimit(196606, limit), true);
  const fractional = { num: 2875, den: 10 };
  assert.equal(overLimit(188413, fractional), false); // 188413 * 100 * 10 = 188413000 ≤ 2875 * 65535 = 188413125
  assert.equal(overLimit(188414, fractional), true);
  const c = Uint16Array.of(65535, 65535), m = Uint16Array.of(65535, 65535), y = Uint16Array.of(65535, 65535);
  const k = Uint16Array.of(0, 1);
  assert.deepEqual([...inkWarnings([c, m, y, k], 2, 1, limit)], [0, 1]);
  assert.deepEqual([...inkWarnings([c, m, y, k], 2, 1, null)], [0, 0], "no limit shows only the densities");
});

test("ADR 0243 I1: the warning reads the plates themselves, not what the display hides", () => {
  const full = Uint16Array.of(65535);
  const planes = [full, full, full, full, Uint16Array.of(65535)];
  // the visible list never reaches the warning: only the four process plates count, spots are apart
  assert.deepEqual([...inkWarnings(planes, 1, 1, { num: 399, den: 1 })], [1]);
  assert.deepEqual([...inkWarnings(planes, 1, 1, { num: 400, den: 1 })], [0]);
});

test("ADR 0243 I1: the pointed pixel shows process, spot and finishing densities apart", () => {
  const planes = [Uint16Array.of(0, 65535), Uint16Array.of(0, 32768), Uint16Array.of(0, 0), Uint16Array.of(0, 13107), Uint16Array.of(0, 65535), Uint16Array.of(0, 6554)];
  const roles = [null, null, null, null, "spot", "varnish"] as const;
  const d = densityAt(planes, [...roles], 1);
  assert.deepEqual(d.process, [100, 50, 0, 20]);
  assert.equal(d.total, 170);
  assert.deepEqual(d.spots, [{ plate: 4, percent: 100 }]);
  assert.deepEqual(d.finishing, [{ plate: 5, percent: 10 }]);
});

test("ADR 0243 I1: the hatch is a diagonal of two pixels in eight", () => {
  const row = Array.from({ length: 8 }, (_, x) => hatched(x, 0));
  assert.deepEqual(row, [true, true, false, false, false, false, false, false]);
  assert.equal(hatched(7, 1), true);
});

test("ADR 0367 I2, I3: the densities of the new roles are finishing, and an unknown role has its own", () => {
  const planes = [0, 0, 0, 0, 65535, 65535, 65535, 65535, 65535, 65535, 65535].map((v) => Uint16Array.of(v));
  const d = densityAt(planes, [null, null, null, null, "spot", "white", "deboss", "cut", "crease", "perforate", "unknown"], 0);
  assert.deepEqual(d.spots.map((s) => s.plate), [4, 5]);
  assert.deepEqual(d.finishing.map((s) => s.plate), [6, 7, 8, 9]);
  assert.deepEqual(d.unknown, [{ plate: 10, percent: 100 }]);
  assert.equal(d.total, 0);
  assert.deepEqual([...inkWarnings(planes, 1, 1, { num: 1, den: 1 })], [0], "no finishing plate counts for the warning");
});
