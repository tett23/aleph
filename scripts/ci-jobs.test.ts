// The jobs of .github/workflows/ci.yml that run whatever files a change touches (docs/adr/0080).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const ci = readFileSync(join(import.meta.dirname, "../.github/workflows/ci.yml"), "utf8");

/** The raw lines of the job `name` in a workflow's text, or null if absent. */
const jobLines = (workflow: string, name: string): string[] | null => {
  const lines = workflow.split("\n");
  const jobs = lines.findIndex(line => /^jobs:\s*$/.test(line));
  if (jobs < 0) return null;
  const start = lines.findIndex((line, i) => i > jobs && line === `  ${name}:`);
  if (start < 0) return null;
  const body = lines.slice(start + 1);
  const end = body.findIndex(line => /^ {0,2}\S/.test(line));
  return end < 0 ? body : body.slice(0, end);
};

/** The keys of the job `name` itself (two spaces deeper than the job), in a workflow's text. */
export const jobKeys = (workflow: string, name: string): string[] | null =>
  jobLines(workflow, name)?.flatMap(line => /^ {4}([A-Za-z0-9_-]+):/.exec(line)?.[1] ?? []) ?? null;

test("ADR 0080 I3: the job keys are read from the job, not from its steps", () => {
  const workflow = "jobs:\n  a:\n    runs-on: x\n    steps:\n      - if: always()\n        run: y\n  b:\n    needs: a\n    if: z\n";
  assert.deepEqual(jobKeys(workflow, "a"), ["runs-on", "steps"]);
  assert.deepEqual(jobKeys(workflow, "b"), ["needs", "if"]);
  assert.equal(jobKeys(workflow, "c"), null);
});

test("ADR 0080 I3: the adr and translations jobs have neither needs nor if, so they run on every change", () => {
  for (const name of ["adr", "translations"]) {
    const keys = jobKeys(ci, name);
    assert.ok(keys, `${name} is a job of ci.yml`);
    assert.ok(keys.includes("steps"), `${name} has its steps`);
    assert.deepEqual(keys.filter(key => key === "needs" || key === "if"), [], name);
  }
});

test("ADR 0250 I1: app-windows runs on windows-latest with pwsh, x86_64-pc-windows-msvc, and skips docs-only changes", () => {
  const lines = jobLines(ci, "app-windows");
  assert.ok(lines, "app-windows is a job of ci.yml");
  const text = lines.join("\n");
  assert.match(text, /^ {4}needs:\s*changes$/m);
  assert.match(text, /^ {4}if:\s*needs\.changes\.outputs\.docs-only != 'true'$/m);
  assert.match(text, /^ {4}runs-on:\s*windows-latest$/m);
  assert.match(text, /^ {8}shell:\s*pwsh$/m);
  assert.match(text, /x86_64-pc-windows-msvc/);
  assert.match(text, /\$\{\{ runner\.os \}\}-\$\{\{ runner\.arch \}\}-cargo-\$\{\{ hashFiles\('rust-toolchain\.toml'\) \}\}-\$\{\{ hashFiles\('src-tauri\/Cargo\.lock', 'canvas-engine\/Cargo\.lock'\) \}\}/);
  assert.doesNotMatch(text, /\bwsl\b/i);
});
