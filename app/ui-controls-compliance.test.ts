import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");

const collectFiles = (dir: string, exts: string[]): string[] => {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
};

test("ADR 0291 I1: production UI sources contain no native <select> elements", () => {
  const files = collectFiles(path.join(root, "app"), [".ts", ".html"]).filter((f) => {
    const rel = path.relative(root, f).replaceAll("\\", "/");
    if (rel.endsWith(".test.ts")) return false;
    if (rel === "app/editor/prototype-engine/demo.html") return false;
    return true;
  });

  const violations: string[] = [];
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    const lines = text.split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (/<select[\s>]/.test(line) || /createElement\(\s*["']select["']\s*\)/.test(line)) {
        violations.push(`${path.relative(root, file)}:${idx + 1}: ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(violations, [], `Found native <select> in production UI:\n${violations.join("\n")}`);
});

test("ADR 0291 I1, I2, I3, I4: app/style.css defines unified control styles, minimum 24px targets, and >= 11px labels", () => {
  const css = fs.readFileSync(path.join(root, "app/style.css"), "utf8");

  // Appearance reset & custom controls
  assert.match(css, /appearance:\s*none/, "style.css must reset native appearance");
  assert.match(css, /\.select-trigger\b/, "style.css must style .select-trigger");
  assert.match(css, /\.menu\.select-menu\b|\[role="listbox"\]/, "style.css must style custom select listbox");
  assert.match(css, /input\[type="checkbox"\]/, "style.css must style checkbox");
  assert.match(css, /input\[type="radio"\]/, "style.css must style radio");
  assert.match(css, /input\[type="range"\]/, "style.css must style range");
  assert.match(css, /:focus-visible/, "style.css must define :focus-visible");

  // Specific components required by ADR 0291
  assert.match(css, /\.proof-side\b/, "style.css must define .proof-side");
  assert.match(css, /\.book-controls\b/, "style.css must define .book-controls");

  // Minimum target size >= 24px for .toggle, .insline .insplus, .btn.small, .seg span
  const toggleBlock = /(?:^|\n)\.toggle\s*\{[^}]*\}/.exec(css)?.[0] ?? "";
  assert.match(toggleBlock, /(min-)?height:\s*(2[4-9]|[3-9]\d)px/, `.toggle must be >= 24px tall: ${toggleBlock}`);

  const insplusBlock = /\.insline\s+\.insplus\s*\{[^}]*\}/.exec(css)?.[0] ?? "";
  assert.match(insplusBlock, /(min-)?height:\s*(2[4-9]|[3-9]\d)px/, `.insplus must be >= 24px tall: ${insplusBlock}`);
  assert.match(insplusBlock, /(min-)?width:\s*(2[4-9]|[3-9]\d)px/, `.insplus must be >= 24px wide: ${insplusBlock}`);

  const smallBtnBlock = /\.btn\.small\s*\{[^}]*\}/.exec(css)?.[0] ?? "";
  assert.match(smallBtnBlock, /min-height:\s*(2[4-9]|[3-9]\d)px/, `.btn.small must have min-height >= 24px: ${smallBtnBlock}`);

  const segSpanBlock = /\.seg\s+span\s*\{[^}]*\}/.exec(css)?.[0] ?? "";
  assert.match(segSpanBlock, /min-height:\s*(2[4-9]|[3-9]\d)px/, `.seg span must have min-height >= 24px: ${segSpanBlock}`);

  // Font sizes < 11px must not appear on UI labels/notes (.variant-note, .toolbar .devmark, .tab .dirty)
  const devmarkBlock = /\.toolbar\s+\.devmark\s*\{[^}]*\}/.exec(css)?.[0] ?? "";
  assert.doesNotMatch(devmarkBlock, /font-size:\s*(9|10)(\.\d+)?px/, `.devmark must be >= 11px: ${devmarkBlock}`);

  const variantNoteBlock = /\.variant-note\s*\{[^}]*\}/.exec(css)?.[0] ?? "";
  assert.doesNotMatch(variantNoteBlock, /font-size:\s*(9|10)(\.\d+)?px/, `.variant-note must be >= 11px: ${variantNoteBlock}`);

  const dirtyBlock = /\.tab\s+\.dirty\s*\{[^}]*\}/.exec(css)?.[0] ?? "";
  assert.doesNotMatch(dirtyBlock, /font-size:\s*(9|10)(\.\d+)?px/, `.tab .dirty must be >= 11px: ${dirtyBlock}`);
});
