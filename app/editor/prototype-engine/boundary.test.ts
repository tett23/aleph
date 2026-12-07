// ADR 0194 I5: the wrapper of the prototype engine reads no other module of
// Aleph and no @tauri-apps, and the Rust source of the engine does not depend
// on the src-tauri crate.
import { strict as assert } from "node:assert";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const wrapper = dirname(fileURLToPath(import.meta.url));
const root = resolve(wrapper, "../../..");

const specifiers = (source: string): string[] =>
  [...source.matchAll(/(?:import|export)\s[^'"`;]*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|import\s+["']([^"']+)["']/g)]
    .map((match) => match[1] ?? match[2] ?? match[3]);

/** The imports of a wrapper file that leave the wrapper. */
export const forbiddenImports = (file: string, source: string): string[] =>
  specifiers(source).filter((specifier) => {
    if (!specifier.startsWith(".")) return true;
    const target = relative(wrapper, resolve(dirname(file), specifier));
    return target.startsWith("..");
  });

const wrapperFiles = (): string[] =>
  readdirSync(wrapper)
    .filter((name) => /\.(ts|html)$/.test(name) && !name.endsWith(".test.ts"))
    .map((name) => join(wrapper, name));

test("ADR 0194 I5: the wrapper files import only each other", () => {
  const files = wrapperFiles();
  assert.ok(files.some((file) => file.endsWith("engine.ts")));
  for (const file of files) {
    assert.deepEqual(forbiddenImports(file, readFileSync(file, "utf8")), [], file);
  }
});

test("ADR 0194 I5: an import of an Aleph module or of @tauri-apps fails the check", () => {
  const file = join(wrapper, "editor.ts");
  assert.deepEqual(forbiddenImports(file, 'import { x } from "../../ed/model.ts";'), ["../../ed/model.ts"]);
  assert.deepEqual(forbiddenImports(file, 'import { invoke } from "@tauri-apps/api/core";'), ["@tauri-apps/api/core"]);
  assert.deepEqual(forbiddenImports(file, 'const m = await import("../view.ts");'), ["../view.ts"]);
  assert.deepEqual(forbiddenImports(file, 'import type { Frame } from "./engine.ts";'), []);
});

test("ADR 0194 I5: the Rust engine depends on no crate of Aleph", () => {
  const manifest = readFileSync(join(root, "canvas-engine/Cargo.toml"), "utf8");
  const dependencies = manifest.split(/^\[dependencies\]$/m)[1].split(/^\[/m)[0];
  const names = [...dependencies.matchAll(/^([A-Za-z0-9_-]+)\s*=/gm)].map((match) => match[1]);
  assert.deepEqual(names.sort(), ["serde", "serde_json", "unicode-segmentation"]);
  assert.doesNotMatch(dependencies, /path\s*=/);
  const sources = join(root, "canvas-engine/src/prototype");
  for (const name of readdirSync(sources)) {
    const source = readFileSync(join(sources, name), "utf8");
    const crateUses = [...source.matchAll(/crate::([A-Za-z_]+)/g)].map((match) => match[1]);
    assert.ok(crateUses.every((module) => module === "prototype"), `${name}: ${crateUses}`);
    assert.doesNotMatch(source, /^\s*(?:pub\s+)?(?:use|extern\s+crate)\s+[^;]*(?:tauri|aleph)/im, name);
  }
});
