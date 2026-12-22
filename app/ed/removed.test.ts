import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// the regular editor's modules that ADR 0236 removes
const REMOVED = ["change", "control", "core", "dompos", "heights", "history", "input", "recorder", "selection-decoration", "update", "view", "editor"];
const root = fileURLToPath(new URL("../", import.meta.url));

const sources = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return sources(path);
  return /\.(ts|mjs)$/.test(name) && !name.endsWith(".test.ts") ? [path] : [];
});

test("ADR 0236 I12: no module but the tests imports the removed modules of the regular editor, and their files are gone", () => {
  for (const name of REMOVED) assert.equal(existsSync(join(root, "ed", name + ".ts")), false, name);
  const imports = sources(root).flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)]
      .map((m) => [file, m[1]] as const));
  for (const [file, spec] of imports) {
    const target = spec.startsWith(".") ? join(file, "..", spec) : spec;
    for (const name of REMOVED) assert.notEqual(target, join(root, "ed", name + ".ts"), `${file} imports ${spec}`);
  }
  assert.ok(imports.length > 100);
});
