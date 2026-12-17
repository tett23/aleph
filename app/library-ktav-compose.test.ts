import assert from "node:assert/strict";
import test from "node:test";
import {
  buildRecipe,
  composeSourceOptions,
  parseAxesInput,
  type AdjustmentSelection,
} from "./library-ktav-compose.ts";

const chosen = (font: string, changes: Partial<AdjustmentSelection> = {}): AdjustmentSelection => ({
  font, size: 100, baseline: 0, verticalScale: 100, horizontalScale: 100, scaleFromCenter: false, ...changes,
});

test("ADR 0155 I1: six edition IDs and explicit adjustments use ktav rc1 kebab-case fields", () => {
  const recipe = buildRecipe("灯台 合成", {
    kanji: chosen("catalog:andika@1"),
    kana: chosen("catalog:andika@1", { size: 95, scaleFromCenter: true }),
    "fullwidth-punctuation": chosen("local:punctuation@2", { horizontalScale: 97 }),
    "fullwidth-symbols": chosen("catalog:symbols@3"),
    "halfwidth-latin": chosen("catalog:latin@4", { baseline: 2 }),
    "halfwidth-digits": chosen("catalog:digits@5"),
  }, [{ ...chosen("local:quote@6", { horizontalScale: 95 }), characters: "「」" }]);
  assert.equal(recipe.family, "灯台 合成");
  assert.deepEqual(recipe.kana, { font: "catalog:andika@1", size: 95, baseline: 0,
    "vertical-scale": 100, "horizontal-scale": 100, "scale-from-center": true });
  assert.equal(recipe["halfwidth-latin"].baseline, 2);
  assert.deepEqual(recipe.special, [{ characters: "「」", font: "local:quote@6", size: 100, baseline: 0,
    "vertical-scale": 100, "horizontal-scale": 95, "scale-from-center": false }]);
});

test("ADR 0155 I1: incomplete IDs, empty special characters and invalid center baseline are rejected", () => {
  const roles = {
    kanji: chosen("a"), kana: chosen("a"), "fullwidth-punctuation": chosen("a"),
    "fullwidth-symbols": chosen("a"), "halfwidth-latin": chosen("a"), "halfwidth-digits": chosen("a"),
  };
  assert.throws(() => buildRecipe("", roles, []), /ファミリー/);
  assert.throws(() => buildRecipe("Family", { ...roles, kanji: chosen("") }, []), /フォント/);
  assert.throws(() => buildRecipe("Family", roles, [{ ...chosen("a"), characters: "" }]), /文字/);
  assert.throws(() => buildRecipe("Family", { ...roles, kana: chosen("a", { baseline: 2, scaleFromCenter: true }) }, []), /ベースライン/);
});

test("ADR 0268 I1: only the optional composition selection adds an emoji recipe row", () => {
  const roles = {
    kanji: chosen("a"), kana: chosen("a"), "fullwidth-punctuation": chosen("a"),
    "fullwidth-symbols": chosen("a"), "halfwidth-latin": chosen("a"), "halfwidth-digits": chosen("a"),
  };
  const original = buildRecipe("Family", roles, []);
  assert.equal(Object.hasOwn(original, "emoji"), false);
  const emoji = chosen("import-monochrome:0", {baseline: 2});
  assert.deepEqual(buildRecipe("Family", roles, [], emoji), {
    ...original,
    emoji: {
      font: emoji.font, size: 100, baseline: 2, "vertical-scale": 100,
      "horizontal-scale": 100, "scale-from-center": false,
    },
  });
});

test("ADR 0295 I1: buildRecipe omits empty axes and includes given variable axes", () => {
  const roles = {
    kanji: chosen("a", { axes: { wght: 600, wdth: 100 } }),
    kana: chosen("a", { axes: {} }),
    "fullwidth-punctuation": chosen("a"),
    "fullwidth-symbols": chosen("a"),
    "halfwidth-latin": chosen("a"),
    "halfwidth-digits": chosen("a"),
  };
  const recipe = buildRecipe("Variable", roles, []);
  assert.deepEqual(recipe.kanji.axes, { wght: 600, wdth: 100 });
  assert.equal(Object.hasOwn(recipe.kana, "axes"), false);
  assert.equal(Object.hasOwn(recipe["fullwidth-punctuation"], "axes"), false);
  assert.deepEqual(parseAxesInput("wght=600, wdth=100"), { wght: 600, wdth: 100 });
  assert.equal(parseAxesInput("   "), undefined);
  assert.throws(() => parseAxesInput("wght=abc"), /軸/);
});

test("ADR 0295 I2: composeSourceOptions exposes system source only in virtual mode", () => {
  assert.deepEqual(
    composeSourceOptions(false).map(option => option.value),
    ["catalog", "local"],
  );
  assert.deepEqual(
    composeSourceOptions(true).map(option => option.value),
    ["catalog", "local", "system"],
  );
});
