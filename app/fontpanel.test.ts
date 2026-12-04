import assert from "node:assert/strict";
import test from "node:test";
import { defaultSample, specimenLanguage, specimenProject } from "./font-specimens.ts";

test("ADR 0125 A2: samples follow the project language and Chinese script", () => {
  assert.equal(specimenLanguage("ja-JP"), "ja");
  assert.equal(specimenLanguage("EN-us"), "en");
  assert.equal(specimenLanguage("zh-HK"), "zh-Hant");
  assert.equal(specimenLanguage("zh-Hans-TW"), "zh-Hans");
  assert.equal(specimenLanguage("zh-CN"), "zh-Hans");
  assert.equal(specimenLanguage("xx"), "ja");
  assert.match(defaultSample("ja"), /^いろは/);
  assert.match(defaultSample("en"), /^The quick brown fox/);
});

test("ADR 0125 A1: prefer the shown project, then the only project", () => {
  assert.equal(specimenProject(["/w/a", "/w/b"], "/w/b"), "/w/b");
  assert.equal(specimenProject(["/w/a"], "/other"), "/w/a");
  assert.equal(specimenProject(["/w/a", "/w/b"], "/other"), null);
  assert.equal(specimenProject([], null), null);
});
