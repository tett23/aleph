import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { canScrollHoverRegion } from "./hover.ts";

const css = readFileSync(new URL("../../style.css", import.meta.url), "utf8");

test("ADR 0301 I1: .editor-hover-content constrains height with flex and --hover-content-height", () => {
  const rule = /^\.editor-hover-content\s*\{([^}]*)\}/m.exec(css);
  assert.ok(rule, ".editor-hover-content rule exists in app/style.css");
  assert.match(rule[1], /\bflex:\s*1 1 auto\b/);
  assert.match(rule[1], /\bmax-height:\s*var\(--hover-content-height\)/);
  assert.match(rule[1], /\boverflow:\s*auto\b/);
  assert.match(rule[1], /\boverscroll-behavior:\s*contain\b/);
});

test("ADR 0301 I2: .editor-hover and .editor-hover-content contain overscroll", () => {
  const hoverRule = /^\.editor-hover\s*\{([^}]*)\}/m.exec(css);
  assert.ok(hoverRule, ".editor-hover rule exists in app/style.css");
  assert.match(hoverRule[1], /\boverscroll-behavior:\s*contain\b/);
  const contentRule = /^\.editor-hover-content\s*\{([^}]*)\}/m.exec(css);
  assert.ok(contentRule, ".editor-hover-content rule exists in app/style.css");
  assert.match(contentRule[1], /\boverscroll-behavior:\s*contain\b/);
});

test("ADR 0301 I3: .ed-popup .hover and .hover-excerpt wrap long lines within hover width", () => {
  const excerptRule = /^\.ed-popup \.hover-excerpt\s*\{([^}]*)\}/m.exec(css);
  assert.ok(excerptRule, ".ed-popup .hover-excerpt rule exists in app/style.css");
  assert.match(excerptRule[1], /\bwhite-space:\s*pre-wrap\b/);
  assert.match(excerptRule[1], /\boverflow-wrap:\s*anywhere\b/);
  assert.doesNotMatch(excerptRule[1], /\bwhite-space:\s*pre\s*;/);

  const hoverRules = [...css.matchAll(/^\.ed-popup \.hover(?:,\s*\.ed-popup \.hover-diag)?\s*\{([^}]*)\}/gm)]
    .map(m => m[1])
    .join(" ");
  assert.match(hoverRules, /\boverflow-wrap:\s*anywhere\b/);
});

test("ADR 0301 I1, I2: canScrollHoverRegion allows scrolling within 0.5px subpixel margin and blocks at edges", () => {
  const scrollable = { scrollTop: 10, clientHeight: 200, scrollHeight: 300 };
  assert.equal(canScrollHoverRegion(scrollable, 16), true);
  assert.equal(canScrollHoverRegion(scrollable, -16), true);
  assert.equal(canScrollHoverRegion(scrollable, 0), false);

  // Within 0.5px of bottom edge
  assert.equal(canScrollHoverRegion({ scrollTop: 99.4, clientHeight: 200, scrollHeight: 300 }, 16), true);
  assert.equal(canScrollHoverRegion({ scrollTop: 99.5, clientHeight: 200, scrollHeight: 300 }, 16), false);
  assert.equal(canScrollHoverRegion({ scrollTop: 100, clientHeight: 200, scrollHeight: 300 }, 16), false);

  // Within 0.5px of top edge
  assert.equal(canScrollHoverRegion({ scrollTop: 0.6, clientHeight: 200, scrollHeight: 300 }, -16), true);
  assert.equal(canScrollHoverRegion({ scrollTop: 0.5, clientHeight: 200, scrollHeight: 300 }, -16), false);
  assert.equal(canScrollHoverRegion({ scrollTop: 0, clientHeight: 200, scrollHeight: 300 }, -16), false);

  // Non-overflowing content
  assert.equal(canScrollHoverRegion({ scrollTop: 0, clientHeight: 200, scrollHeight: 200 }, 16), false);
  assert.equal(canScrollHoverRegion({ scrollTop: 0, clientHeight: 200, scrollHeight: 200 }, -16), false);
});
