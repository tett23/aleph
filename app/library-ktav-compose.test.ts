import assert from "node:assert/strict";
import test from "node:test";
import { buildRecipe, mountKtavCompose, type AdjustmentSelection } from "./library-ktav-compose.ts";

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

test("ADR 0273 I1: the compose form has no color emoji preview and keeps the monochrome emoji row", () => {
  let markup = "";
  const root = {
    classList: { add() {} },
    set innerHTML(value: string) { markup = value; },
    querySelector() { throw new Error("stop after rendering"); },
  };
  const reject = async () => [];
  assert.throws(() => mountKtavCompose(root as unknown as HTMLElement, {
    search: reject, searchEmoji: reject,
    compose: async () => ({ font: "" }), onCreated() {},
  }), /stop after rendering/);
  assert.ok(markup.includes("合成用の単色書体"));
  assert.ok(markup.includes('data-role="emoji"'));
  assert.ok(!markup.includes("data-emoji-preview"));
});
