import { test } from "node:test";
import assert from "node:assert/strict";
import { separatorFrom, separatorsOf } from "./separator.ts";

// Rust gives the manifest's part (src-tauri/src/project_settings/tests.rs); the file's own @manifest stays here.
test("ADR 0116 I2: a file's own @manifest comes before its item in chapters and [source]", () => {
  const manifest = separatorsOf({ chapters: ["chapters/01.gm", "chapters/02.gm"], separators: [{ file: "chapters/02.gm", separator: "blank-line" }], fallback: "line" });
  assert.equal(separatorFrom(manifest, "chapters/01.gm", "本文"), "line");
  assert.equal(separatorFrom(manifest, "chapters/02.gm", "本文"), "blank-line");
  assert.equal(separatorFrom(manifest, "chapters/01.gm", "@manifest paragraph-separator=blank-line\n本文"), "blank-line");
  assert.equal(separatorFrom(manifest, "chapters/02.gm", '@manifest paragraph-separator = "line"\n'), "line");
  assert.equal(separatorFrom(manifest, "chapters/01.gm", `${"\n".repeat(20)}@manifest paragraph-separator=blank-line\n`), "line");
  assert.equal(separatorFrom(undefined, "a.gm", ""), "blank-line");
  assert.equal(separatorFrom(undefined, "a.gm", "@manifest paragraph-separator=line"), "line");
});

test("ADR 0116 I2: a chapter named like a property of an object takes the fallback", () => {
  const manifest = separatorsOf({ chapters: ["constructor"], separators: [], fallback: "line" });
  assert.equal(separatorFrom(manifest, "constructor", ""), "line");
  assert.equal(separatorFrom(manifest, "__proto__", ""), "line");
});
