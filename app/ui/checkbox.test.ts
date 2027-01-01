import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");

test("the hover of a checkbox or a radio button leaves the look of a checked one", () => {
  for (const type of ["checkbox", "radio"]) {
    const hovers = css.match(new RegExp(`input\\[type="${type}"\\]:hover(?::not\\([^)]*\\))?`, "g")) ?? [];
    assert.ok(hovers.length > 0);
    for (const hover of hovers) assert.match(hover, /:not\([^)]*:checked/);
  }
});
