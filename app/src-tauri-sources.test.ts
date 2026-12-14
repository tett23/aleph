import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

test("ADR 0273 I2: the Rust backend has no emoji render command and no core-text backend", () => {
  const directory = new URL("../src-tauri/src/", import.meta.url);
  const sources = readdirSync(directory, { recursive: true, encoding: "utf8" })
    .filter(name => name.endsWith(".rs"));
  assert.ok(sources.length > 0);
  for (const name of sources) {
    const text = readFileSync(new URL(name, directory), "utf8");
    assert.ok(!text.includes("library_ktav_emoji_render"), `${name} registers the render command`);
    assert.ok(!text.includes("core-text"), `${name} mentions core-text`);
  }
});
