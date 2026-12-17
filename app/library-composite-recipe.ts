import { esc } from "./esc.ts";
import { ktavCompositionRoles, type Recipe } from "./library-ktav-compose.ts";

export function isCompositeFont(relative: string): boolean {
  const [fonts, category, family, file, extra] = relative.split("/");
  return fonts === "fonts"
    && category === "composites"
    && !!family && family !== "." && family !== ".."
    && (file === "font.ttf" || file === "font.otf" || file === "virtual-composite.toml")
    && extra === undefined;
}

function adjustmentHtml(value: Recipe["kanji"]): string {
  const axes = value.axes && Object.keys(value.axes).length > 0
    ? ` · 可変軸 ${Object.entries(value.axes).map(([tag, val]) => `${esc(tag)}=${val}`).join(", ")}`
    : "";
  return `<code>${esc(value.font)}</code>
    <small>サイズ ${value.size}% · ベースライン ${value.baseline}% ·
    垂直比率 ${value["vertical-scale"]}% · 水平比率 ${value["horizontal-scale"]}% ·
    中央を基準に伸縮 ${value["scale-from-center"] ? "あり" : "なし"}${axes}</small>`;
}

export function renderCompositeRecipe(recipe: Recipe): string {
  return `<p>ファミリー名 <strong>${esc(recipe.family)}</strong></p>
    <dl>${ktavCompositionRoles.map(([role, name]) => `<dt>${name}</dt><dd>${adjustmentHtml(recipe[role])}</dd>`).join("")}
    ${recipe.emoji ? `<dt>絵文字</dt><dd>${adjustmentHtml(recipe.emoji)}</dd>` : ""}</dl>
    <h4>特例文字</h4>
    ${recipe.special.length
      ? `<dl>${recipe.special.map(entry => `<dt>${esc(entry.characters)}</dt><dd>${adjustmentHtml(entry)}</dd>`).join("")}</dl>`
      : "<p>指定はありません。</p>"}`;
}
