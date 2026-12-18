import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

test("ADR 0304 I1: --mono in :root starts with Aleph IBM Plex Mono", () => {
  const css = readFileSync(join(import.meta.dirname, "style.css"), "utf8");
  const rootMatch = css.match(/:root\s*\{([^}]*)\}/);
  assert.ok(rootMatch, ":root rule must exist in app/style.css");
  const monoMatch = rootMatch[1].match(/--mono:\s*([^;]+);/);
  assert.ok(monoMatch, "--mono custom property must exist in :root");
  const value = monoMatch[1].trim();
  assert.ok(
    value.startsWith('"Aleph IBM Plex Mono"'),
    `expected --mono to start with "Aleph IBM Plex Mono", got: ${value}`,
  );
  assert.equal(
    value,
    '"Aleph IBM Plex Mono", "SF Mono", Menlo, "Hiragino Sans", monospace',
  );
});
