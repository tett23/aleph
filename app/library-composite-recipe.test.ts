import assert from "node:assert/strict";
import { test } from "node:test";
import { isCompositeFont, renderCompositeRecipe } from "./library-composite-recipe.ts";
import type { Recipe } from "./library-ktav-compose.ts";

const input = { font: "catalog:&<font>", size: 95, baseline: -2, "vertical-scale": 110, "horizontal-scale": 90, "scale-from-center": false };
const recipe: Recipe = {
  family: "Family <A>",
  kanji: input, kana: input, "fullwidth-punctuation": input, "fullwidth-symbols": input,
  "halfwidth-latin": input, "halfwidth-digits": input,
  special: [{ ...input, characters: "「<」", "scale-from-center": true }],
};

test("ADR 0158 I2: only generated font names under fonts/composites have recipes", () => {
  assert.equal(isCompositeFont("fonts/composites/Family A/font.ttf"), true);
  assert.equal(isCompositeFont("fonts/composites/Family B/font.otf"), true);
  assert.equal(isCompositeFont("fonts/合成フォント/Family B/font.otf"), false);
  assert.equal(isCompositeFont("fonts/composites/Family A/custom.ttf"), false);
  assert.equal(isCompositeFont("fonts/composites/Family A/sub/font.ttf"), false);
  assert.equal(isCompositeFont("fonts/composites/../font.ttf"), false);
  assert.equal(isCompositeFont("fonts/regular/font.ttf"), false);
});

test("ADR 0295 I4: isCompositeFont accepts virtual-composite.toml under fonts/composites", () => {
  assert.equal(isCompositeFont("fonts/composites/Virtual A/virtual-composite.toml"), true);
  assert.equal(isCompositeFont("fonts/composites/Virtual A/other.toml"), false);
  assert.equal(isCompositeFont("fonts/regular/virtual-composite.toml"), false);
});

test("ADR 0158 A1: the saved family, all role adjustments and special characters are displayed as text", () => {
  const html = renderCompositeRecipe(recipe);
  for (const part of [
    "Family &lt;A&gt;", "漢字", "かな", "全角約物", "全角記号", "半角欧文", "半角数字",
    "catalog:&amp;&lt;font&gt;", "95%", "-2%", "110%", "90%", "特例文字", "「&lt;」", "中央を基準に伸縮",
  ]) assert.ok(html.includes(part), part);
  assert.doesNotMatch(html, /<font>/);
});

test("ADR 0268 I1: the recipe view displays the optional monochrome emoji selection", () => {
  assert.doesNotMatch(renderCompositeRecipe(recipe), /<dt>絵文字<\/dt>/);
  const html = renderCompositeRecipe({ ...recipe, emoji: { ...input, font: "import:mono-emoji" } });
  assert.match(html, /<dt>絵文字<\/dt><dd><code>import:mono-emoji<\/code>/);
});
