// The places that read a path as absolute or take one from a tool, in a Windows folder (docs/adr/0334).
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveInDir } from "./cover.ts";
import { parseDiagnostics } from "./diag/parse.ts";
import { parsePagesJson } from "./editor/page-breaks.ts";
import { applyMigration, parseMigrateDiagnostics, type MigrateApplyDeps } from "./migrate.ts";
import { parseTags } from "./preview/test-tags.ts";
import { resanitize } from "./preview/xhtml.ts";
import { fromGolem } from "./problems.ts";
import type { Doc } from "./store.ts";

const span = (file: string) => ({ file, line: 1, column: 1 });

test("golem's diagnostics name the screen's paths", () => {
  const json = JSON.stringify([{ code: "G1", severity: "error", message: "m", span: span("chapters\\01.gm") }]);
  const file = (root: string) => fromGolem(root, "check", parseDiagnostics(json, root).items)[0].file;
  assert.equal(file("C:/w"), "C:/w/chapters/01.gm");
  assert.equal(file("/w"), "/w/chapters\\01.gm");
  assert.equal(parseMigrateDiagnostics("chapters\\01.gm:1:2: error[G1]: m", "C:/w")[0].span?.file, "chapters/01.gm");
  const page = JSON.stringify([{ page: 1, file: "a\\b.gm", line: 0, character: 0 }]);
  assert.equal(parsePagesJson(page, "C:/w/build/pdf")[0].file, "a/b.gm");
  assert.equal(parsePagesJson(page, "/w/build/pdf")[0].file, "a\\b.gm");
});

test("a migrated file is reloaded by its absolute path or its path in the project", async () => {
  const project = "C:/w/p";
  const doc = (path: string): Doc => ({
    path, kind: "gm", project, workspace: "C:/w", grid: { chars: 40, lines: 20, vertical: false }, text: "a", saved: "a",
  });
  const reloaded: string[] = [];
  const deps: MigrateApplyDeps = {
    docs: () => [doc("C:/w/p/a/1.gm"), doc("C:/w/p/a/2.gm"), doc("C:/w/p/a/3.gm")],
    promptSave: async () => true,
    runGolem: async () => ({ code: 0, stdout: "a\\1.gm\r\nC:\\w\\p\\a\\2.gm\r\n", stderr: "" }),
    readText: async () => "b",
    reloadDoc: (path) => void reloaded.push(path),
    setProblems: () => {}, openProblems: () => {}, notify: () => {}, reloadTree: async () => {},
  };
  assert.equal(await applyMigration(deps, project, []), true);
  assert.deepEqual(reloaded, ["C:/w/p/a/1.gm", "C:/w/p/a/2.gm"]);
});

test("a folder typed for the cover is absolute with a drive or a share", () => {
  assert.equal(resolveInDir("C:/w", "D:\\out"), "D:/out");
  assert.equal(resolveInDir("C:/w", "//srv/share/out"), "//srv/share/out");
  assert.equal(resolveInDir("C:/w/", ".\\out"), "C:/w/out");
  assert.equal(resolveInDir("/w", "C:/out"), "/w/C:/out");
});

test("an image from another window stays under a Windows workspace", () => {
  const src = (path: string, workspace: string) => /data-src="([^"]*)"/.exec(resanitize(parseTags(`<img data-src="${path}">`), workspace))?.[1];
  assert.equal(src("C:/w/a/../b.png", "C:/w"), "C:/w/b.png");
  assert.equal(src("//srv/share/w/b.png", "//srv/share/w"), "//srv/share/w/b.png");
  for (const bad of ["C:/w/../x.png", "D:/w/b.png", "/w/b.png", "C:/w/..\\x.png", "C:/w/b.png:s"]) assert.equal(src(bad, "C:/w"), undefined, bad);
  assert.equal(src("/w/a\\b:c.png", "/w"), "/w/a\\b:c.png");
});
