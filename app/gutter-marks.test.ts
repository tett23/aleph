import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const css = readFileSync(new URL("./style.css", import.meta.url), "utf8");
const rule = (selector: string) => css.match(new RegExp(`^\\${selector} \\{([^}]*)\\}`, "m"))?.[1] ?? "";

test("the added and modified gutter marks start at the same inline position", () => {
  for (const selector of [".chg-add", ".chg-mod"]) {
    assert.ok(rule(selector), `${selector} has a rule`);
    assert.doesNotMatch(rule(selector), /margin/, `${selector} has no margin`);
  }
});
