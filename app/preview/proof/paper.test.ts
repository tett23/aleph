import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PAPER_COLOR_SOURCE_LABEL,
  PAPER_THICKNESS_SOURCE_LABEL,
  initialPaperForm,
  paperColorStatus,
  parsePaperXyz,
  resolvePaperThickness,
  validatePaperColorXyz,
  validatePaperForm,
} from "./paper.ts";

test("ADR 0284 I3, I4: resolvePaperThickness prioritizes measured/manufacturer and falls back to bulk or default bulk", () => {
  assert.deepEqual(resolvePaperThickness(), { micrometers: null, source: "unset" });
  assert.deepEqual(resolvePaperThickness({}), { micrometers: null, source: "unset" });

  // 坪量 80 g/m²、かさ 1.5 cm³/g -> 120 µm (estimated-from-bulk)
  assert.deepEqual(
    resolvePaperThickness({ grammageGsm: 80, bulkCm3PerG: 1.5 }),
    { micrometers: 120, source: "estimated-from-bulk" },
  );

  // 坪量 80 g/m²、かさ 1.5 cm³/g、製品仕様紙厚 144 µm -> 144 µm (manufacturer)
  assert.deepEqual(
    resolvePaperThickness({
      grammageGsm: 80,
      bulkCm3PerG: 1.5,
      thickness: { micrometers: 144, source: "manufacturer" },
    }),
    { micrometers: 144, source: "manufacturer" },
  );

  // 実測値優先
  assert.deepEqual(
    resolvePaperThickness({
      grammageGsm: 80,
      bulkCm3PerG: 1.5,
      thickness: { micrometers: 141, source: "measured" },
    }),
    { micrometers: 141, source: "measured" },
  );

  // 坪量 80 g/m² のみ -> 80 µm (estimated-default-bulk)
  assert.deepEqual(
    resolvePaperThickness({ grammageGsm: 80 }),
    { micrometers: 80, source: "estimated-default-bulk" },
  );
});

test("ADR 0284 I3, I4: resolvePaperThickness converts ream weight and parent sheet dimensions to grammage", () => {
  // 菊判 (636 x 939 mm) 連量 62.5 kg -> 坪量約 104.654 g/m²
  const resolved = resolvePaperThickness({
    reamWeight: { kilograms: 62.5, widthMm: 636, heightMm: 939 },
  });
  assert.equal(resolved.source, "estimated-default-bulk");
  assert.ok(resolved.micrometers !== null);
  assert.ok(Math.abs(resolved.micrometers - 62.5 / (0.636 * 0.939)) < 1e-9);

  // 連量 + かさ
  const withBulk = resolvePaperThickness({
    reamWeight: { kilograms: 70, widthMm: 1000, heightMm: 1000 },
    bulkCm3PerG: 1.2,
  });
  assert.equal(withBulk.source, "estimated-from-bulk");
  assert.ok(withBulk.micrometers !== null);
  assert.ok(Math.abs(withBulk.micrometers - 84) < 1e-9);
});

test("ADR 0284 I3, I4: resolvePaperThickness rejects non-finite or non-positive values", () => {
  const invalidStocks = [
    { thickness: { micrometers: 0, source: "measured" as const } },
    { thickness: { micrometers: -10, source: "manufacturer" as const } },
    { thickness: { micrometers: Number.NaN, source: "measured" as const } },
    { grammageGsm: 0 },
    { grammageGsm: -80 },
    { grammageGsm: Number.POSITIVE_INFINITY },
    { grammageGsm: 80, bulkCm3PerG: 0 },
    { grammageGsm: 80, bulkCm3PerG: -1.5 },
    { grammageGsm: 80, bulkCm3PerG: Number.NaN },
    { reamWeight: { kilograms: 0, widthMm: 636, heightMm: 939 } },
    { reamWeight: { kilograms: 62.5, widthMm: 0, heightMm: 939 } },
    { reamWeight: { kilograms: 62.5, widthMm: 636, heightMm: -939 } },
    { reamWeight: { kilograms: Number.NaN, widthMm: 636, heightMm: 939 } },
  ];
  for (const stock of invalidStocks) {
    assert.throws(() => resolvePaperThickness(stock), RangeError);
  }
});

test("ADR 0284 I4: validatePaperColorXyz and parsePaperXyz reject non-finite or non-positive XYZ", () => {
  assert.deepEqual(validatePaperColorXyz([0.95, 0.92, 0.72]), [
    Math.round(0.95 * 2 ** 32) / 2 ** 32,
    Math.round(0.92 * 2 ** 32) / 2 ** 32,
    Math.round(0.72 * 2 ** 32) / 2 ** 32,
  ]);
  for (const bad of [
    [0, 1, 1],
    [1, -0.1, 1],
    [1, 1, Number.NaN],
    [1, Number.POSITIVE_INFINITY, 1],
    [1, 1],
  ]) {
    assert.throws(() => validatePaperColorXyz(bad), RangeError);
  }

  const parsed = parsePaperXyz("0.95", "0.92", "0.72");
  assert.ok("xyz" in parsed);
  const badParsed = parsePaperXyz("0", "0.92", "0.72");
  assert.ok("error" in badParsed);
  const nanParsed = parsePaperXyz("abc", "0.92", "0.72");
  assert.ok("error" in nanParsed);
});

test("ADR 0284 I1, A1: paperColorStatus reports profile, explicit, unset, and disabled", () => {
  assert.deepEqual(paperColorStatus(false, null, true), { source: "disabled", approximate: false });
  assert.deepEqual(paperColorStatus(false, [0.95, 0.92, 0.72], true), { source: "disabled", approximate: false });
  assert.deepEqual(paperColorStatus(true, null, true), { source: "profile", approximate: false });
  assert.deepEqual(paperColorStatus(true, null, false), { source: "unset", approximate: false });
  assert.deepEqual(paperColorStatus(true, [0.95, 0.92, 0.72], false), { source: "explicit", approximate: true });
  assert.equal(PAPER_COLOR_SOURCE_LABEL.explicit, "明示色（近似）");
  assert.equal(PAPER_THICKNESS_SOURCE_LABEL.unset, "未設定");
});

test("ADR 0284 I3, I4: validatePaperForm validates inputs and rejects partial or non-positive values", () => {
  const base = initialPaperForm();
  const ok = validatePaperForm({ ...base, name: "クリーム上質", grammageGsm: "80", bulkCm3PerG: "1.5" });
  assert.ok("stock" in ok);
  assert.equal(ok.stock.name, "クリーム上質");
  assert.deepEqual(ok.thickness, { micrometers: 120, source: "estimated-from-bulk" });

  const badZero = validatePaperForm({ ...base, thicknessUm: "0" });
  assert.ok("error" in badZero);

  const badPartialReam = validatePaperForm({ ...base, reamKg: "62.5", reamWidthMm: "636" });
  assert.ok("error" in badPartialReam);

  const badXyz = validatePaperForm({ ...base, colorMode: "explicit", xyzX: "0", xyzY: "1", xyzZ: "1" });
  assert.ok("error" in badXyz);
});
