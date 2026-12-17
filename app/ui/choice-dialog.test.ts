import assert from "node:assert/strict";
import test from "node:test";
import { choiceDialogHtml, closeOnEscape } from "./choice-dialog.ts";

const key = (name: string, init: Record<string, unknown> = {}) =>
  Object.assign(new Event("keydown", { cancelable: true }), { key: name, isComposing: false, keyCode: name === "Escape" ? 27 : 0, ...init });

test("ADR 0278 I5: Esc closes the dialog once and goes no further", () => {
  const target = new EventTarget();
  let closed = 0;
  let reached = 0;
  const stop = closeOnEscape(target, () => (closed++, stop()));
  // the key bindings listen after the dialog (the bubbling phase of the window)
  target.addEventListener("keydown", () => reached++);
  const first = key("Escape");
  target.dispatchEvent(first);
  assert.equal(closed, 1);
  assert.equal(reached, 0);
  assert.ok(first.defaultPrevented);
  target.dispatchEvent(key("Escape"));
  assert.equal(closed, 1, "the listener is gone once the dialog is closed");
  assert.equal(reached, 1);
});

test("ADR 0278 I5: other keys and an Esc that ends a composition do not close", () => {
  const target = new EventTarget();
  let closed = 0;
  closeOnEscape(target, () => closed++);
  target.dispatchEvent(key("Enter"));
  target.dispatchEvent(key("Escape", { isComposing: true }));
  target.dispatchEvent(key("Escape", { keyCode: 229 }));
  assert.equal(closed, 0);
});

const rows = (html: string) => Array.from(html.matchAll(/<div class="mbuttons[^"]*">(.*?)<\/div>/gs), ([, row]) => row);

const cases: [string, string[]][] = [
  ["one option", ["足す"]],
  ["two options", ["Markdown (.md)", "Golem (.gm)"]],
  ["thirteen options", ["gm", "md", "emet", "txt", "toml", "csv", "tsv", "svg", "mmd", "json", "jsonc", "json5", "jsonl"]],
];

for (const [name, options] of cases) {
  test(`ADR 0278 I1: the dialog has exactly one cancel button (${name})`, () => {
    const html = choiceDialogHtml("題", "", options);
    assert.equal(html.match(/data-x/g)?.length, 1, html);
    assert.equal(html.match(/>やめる</g)?.length, 1, html);
  });

  test(`ADR 0278 I2: the cancel button is in a row apart from the options (${name})`, () => {
    const html = choiceDialogHtml("題", "", options);
    const found = rows(html);
    const cancel = found.filter((row) => row.includes("data-x"));
    const choices = found.filter((row) => row.includes("data-i"));
    assert.equal(cancel.length, 1, html);
    assert.equal(choices.length, 1, html);
    assert.notEqual(cancel[0], choices[0]);
    assert.ok(!cancel[0].includes("data-i"), html);
    assert.equal(choices[0].match(/data-i=/g)?.length, options.length, html);
  });

  test(`ADR 0278 I3: only a lone option is drawn as the main button (${name})`, () => {
    const html = choiceDialogHtml("題", "", options);
    const main = html.match(/class="btn pri"[^>]*>([^<]*)</g) ?? [];
    assert.equal(main.length, options.length === 1 ? 1 : 0, html);
    if (options.length === 1) assert.match(main[0] ?? "", /data-i="0"/);
  });
}
