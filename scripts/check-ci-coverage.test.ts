// Every numbered check runs in CI (docs/adr/0211): the fixture pages with ADR numbers are targets
// of scripts/check-fixtures-webkit.sh, and the #[ignore] Rust tests with ADR numbers in their
// names run in scripts/run-ignored-adr-tests.sh.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import test from "node:test";

const root = join(import.meta.dirname, "..");

/** Whether a page's source has a string literal that starts with "ADR" and a four-digit number. */
export const hasAdrLiteral = (src: string) => /["'`]ADR \d{4}/.test(src);

/** The names of the test functions under #[ignore] in a Rust source (other attributes may sit between). */
export const ignoredTests = (src: string): string[] =>
  [...src.matchAll(/#\[ignore\b[^\]]*\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z0-9_]+)/g)].map((m) => m[1]);

/** Whether a test's name carries an ADR number (adrNNNN_…). */
export const adrNamed = (name: string) => /^adr\d{4}_/.test(name);

/** The ADR-named tests of `ignored` that no full name of `listed` ends with. */
export const unrun = (ignored: string[], listed: string[]) =>
  ignored.filter(adrNamed).filter((name) => !listed.some((full) => full === name || full.endsWith("::" + name)));

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules" || name === "target") return [];
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

const lines = (text: string) => text.split("\n").filter(Boolean);

/** A path that sh printed, as Node reads it: the sh of Git for Windows prints D:\\a as /d/a. */
const nativePath = (path: string) => (process.platform === "win32" ? path.replace(/^\/([a-z])\//i, "$1:/") : path);

const fixturesList = (...dirs: string[]) => {
  const run = spawnSync("sh", [join(root, "scripts/check-fixtures-webkit.sh"), "--list", ...dirs], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return lines(run.stdout).map((path) => relative(root, nativePath(path)));
};

const withPages = (pages: Record<string, string>, body: (dir: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), "aleph-coverage-"));
  try {
    for (const [name, src] of Object.entries(pages)) writeFileSync(join(dir, name), src);
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("ADR 0211 I1: a page with check(\"ADR …\") or run(\"ADR …\", …) is a target; a page without is not", () => {
  withPages({
    "checked.ts": 'check("ADR 0001 I1: x");\n',
    "ran.ts": 'run("ADR 0001 I1: x", () => {});\n',
    "driven.mjs": "console.log('ADR 0001 A1: x');\n",
    "plain.ts": "// Checks ADR 0001 in a comment only\nconst name = \"page\";\n",
    "unit.test.ts": 'test("ADR 0001 I1: x", () => {});\n',
  }, (dir) => {
    assert.deepEqual(fixturesList(dir).map((path) => basename(path)).sort(), ["checked.ts", "driven.mjs", "ran.ts"]);
  });
  assert.equal(hasAdrLiteral('check("ADR 0001 I1: x")'), true);
  assert.equal(hasAdrLiteral("run(`ADR 0001 I1: x`, f)"), true);
  assert.equal(hasAdrLiteral("// ADR 0001 I1\nconst x = 1;"), false);
});

test("ADR 0211 I1: every fixture page with an ADR literal is a target of check-fixtures-webkit.sh, and has its .html", () => {
  const listed = new Set(fixturesList());
  const pages = walk(join(root, "app"))
    .filter((path) => basename(join(path, "..")) === "fixtures" && /\.(ts|mjs)$/.test(path) && !path.endsWith(".test.ts"))
    .filter((path) => hasAdrLiteral(readFileSync(path, "utf8")))
    .map((path) => relative(root, path));
  assert.ok(pages.length > 0, "no fixture page found");
  assert.deepEqual(pages.filter((page) => !listed.has(page)), [], "pages that check-fixtures-webkit.sh leaves out");
  assert.deepEqual([...listed].filter((page) => !existsSync(join(root, page.replace(/\.(ts|mjs)$/, ".html")))), [],
    "targets without an .html page");
});

test("ADR 0211 I2: an ADR-named #[ignore] test not in the script is reported; an unnumbered one is out of scope", () => {
  const src = `
#[test]
#[ignore = "needs a fixture"]
fn adr0001_i1_x() {}

#[test]
#[ignore]
fn a_real_answer_from_the_bundled_server_and_model() {}

#[test]
fn adr0001_i2_runs_everywhere() {}
`;
  assert.deepEqual(ignoredTests(src), ["adr0001_i1_x", "a_real_answer_from_the_bundled_server_and_model"]);
  assert.deepEqual(unrun(ignoredTests(src), []), ["adr0001_i1_x"]);
  assert.deepEqual(unrun(ignoredTests(src), ["module::tests::adr0001_i1_x"]), []);
  assert.deepEqual(unrun(ignoredTests(src), ["module::tests::adr0001_i1_x_longer"]), ["adr0001_i1_x"]);
});

test("ADR 0211 I2: every ADR-named #[ignore] test runs in run-ignored-adr-tests.sh", () => {
  const ignored = walk(join(root, "src-tauri/src"))
    .filter((path) => path.endsWith(".rs"))
    .flatMap((path) => ignoredTests(readFileSync(path, "utf8")));
  assert.ok(ignored.filter(adrNamed).length > 0, "no ADR-named #[ignore] test found");
  const run = spawnSync("sh", [join(root, "scripts/run-ignored-adr-tests.sh"), "--list"], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(unrun(ignored, lines(run.stdout)), [], "ADR-named #[ignore] tests that the script does not run");
});
