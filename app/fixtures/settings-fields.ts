// The selects and number fields of the settings dialog (docs/adr/0141 I1, I2), in a WKWebView: the
// items as the dialog shows them, in its .dialog > .mbody > .msec.
import { modelsHtml, type ModelInfo } from "../assistant/models.ts";
import { rendererItem } from "../editor/canvas-trial/availability.ts";
import { item } from "../ui/item.ts";

const output = document.querySelector<HTMLOutputElement>("output")!;
const checks: string[] = [];
const native = window as typeof window & {webkit?: {messageHandlers: Record<string, {postMessage: (value: string) => void}>}};
function check(name: string, pass: boolean, detail?: unknown) {
  if (!pass) throw new Error(`${name} ${JSON.stringify(detail) ?? ""}`);
  checks.push(name);
}
const report = (result: object) => {
  const json = JSON.stringify(result);
  output.textContent = json;
  native.webkit?.messageHandlers.report.postMessage(json);
};

const model = (id: string, name: string, inUse = false): ModelInfo =>
  ({id, name, size: 2.7e9, license: "Apache-2.0", default: inUse, installed: true, inUse, downloading: false});
const number = (key: string, value: number) =>
  `<input class="field num" type="number" min="5" max="200" data-num="${key}" value="${value}">`;

document.querySelector("#settings")!.innerHTML = `<div class="dim"><div class="dialog"><div class="mbody"><div class="msec">
  ${rendererItem(false)}
  ${item("1 行の字数", "空なら style.toml の [page.grid] characters", number("charsOverride", 40))}
  ${item("本文の文字サイズ", "gm、md、txt のエディタ", number("fontSize", 16) + " px")}
  ${item("短い選択肢", "一字の選択肢だけのセレクト", '<select class="field" data-short><option>A</option><option>B</option></select>')}
</div><div class="msec">
  ${modelsHtml([
    model("q", "Qwen3.5-4B", true),
    model("l", "とても長い名前のローカルのモデル Instruct 128K コンテキスト 量子化 Q4_K_M 版"),
  ])}
</div></div></div></div>`;

const fields = [...document.querySelectorAll<HTMLElement>(".msec .item > select.field, .msec .item > input.field[type=number]")];
const selects = fields.filter((el): el is HTMLSelectElement => el instanceof HTMLSelectElement);
const numbers = fields.filter(el => el instanceof HTMLInputElement);
const box = (el: HTMLElement) => el.getBoundingClientRect();

check("the page has the settings' selects and number fields", selects.length >= 4 && numbers.length >= 2, [selects.length, numbers.length]);
check("the renderer switch offers 通常 and Canvas",
  [...document.querySelector<HTMLSelectElement>("[data-editor-renderer]")!.options].map(o => o.text).join() === "通常,Canvas");
for (const el of fields) {
  const name = el.dataset.num ?? Object.keys(el.dataset)[0] ?? el.tagName;
  check(`ADR 0141 I1: the outer height of ${el.tagName.toLowerCase()} ${name} is 24 CSS px`, Math.abs(box(el).height - 24) < 0.01, box(el).height);
}
for (const el of selects) {
  check(`ADR 0141 I2: the select ${Object.keys(el.dataset)[0] ?? ""} is at least 120 CSS px wide`, box(el).width >= 120 - 0.01, box(el).width);
}
const short = document.querySelector<HTMLSelectElement>("[data-short]")!;
check("ADR 0141 I2: a select of one-letter options keeps 120 CSS px", Math.abs(box(short).width - 120) < 1, box(short).width);
const long = document.querySelector<HTMLSelectElement>("[data-model]")!;
long.value = "l";
check("ADR 0141 I2: a select with a long option may take more than 120 CSS px", box(long).width > 120, box(long).width);
report({ok: true, checks});
