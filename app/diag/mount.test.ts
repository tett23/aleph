import { test } from "node:test";
import assert from "node:assert/strict";
import { addedErrorHtml, diagItemHtml } from "./item.ts";
import { parseDiagnostics } from "./parse.ts";

// The names of the elements and attributes in the HTML, read with a small tag reader (as in xhtml.test.ts).
const names = (html: string) =>
  [...html.matchAll(/<([a-zA-Z][\w:-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>/g)]
    .flatMap((m) => [`<${m[1]}>`, ...[...m[2].matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/g)].map((a) => `@${a[1]}`)])
    .sort();

const icon = (name: string, size: number) => `<svg data-icon="${name}" width="${size}"></svg>`;
const html = (x: unknown) => {
  const items = parseDiagnostics(JSON.stringify([x])).items;
  return items.map((d, i) => diagItemHtml(d, i, icon) + addedErrorHtml(d)).join("");
};

const harmless = {
  code: "G0", severity: "error", message: "m", span: { file: "a.gm", line: 1, column: 1 },
  facts: { k: "v" }, related: [{ message: "r", span: { file: "b.gm", line: 2, column: 1 } }],
};
const harmlessNoSpan = { ...harmless, span: undefined, related: [{ message: "r" }] };

test("ADR 0208 I2: values with <, > and \" do not add elements or attributes to the panel and the assistant", () => {
  const evil = {
    code: '"><b x="1">', severity: 'x" onmouseover="y', message: "<img src=x onerror=y>",
    span: { file: '"><i>', line: 1, column: 1 }, facts: { '"><u>': '<s onclick="z">' },
    related: [{ message: '"><em>', span: { file: "<q>", line: 2, column: 1 } }],
  };
  assert.deepEqual(names(html(evil)), names(html(harmless)));
  assert.doesNotMatch(html(evil), /onmouseover|<b |<img|<s |<em>/);
});

test("ADR 0208 I2: a line that is markup takes the span away, and no b element appears", () => {
  const h = html({ ...harmless, span: { file: "a.gm", line: "<b>1</b>", column: 1 }, related: [{ message: "r", span: { file: "b.gm", line: "<b>2</b>", column: 1 } }] });
  assert.doesNotMatch(h, /<b>/);
  assert.deepEqual(names(h), names(html(harmlessNoSpan)));
});

test("ADR 0208 I2: values that are not strings do not throw and add nothing", () => {
  const odd = { ...harmless, code: 7, message: { a: 1 }, facts: { k: "v", n: 3, z: null }, related: [{ message: null, span: { file: "b.gm", line: 2, column: 1 } }] };
  assert.doesNotThrow(() => html(odd));
  assert.deepEqual(names(html(odd)), names(html(harmless)));
});
