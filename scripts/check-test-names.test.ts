// The names of tests follow the shared rule (docs/adr/0209). The cases build
// "ADR" and the number apart, so that the check does not read them in this file.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

const root = join(import.meta.dirname, "..");
const script = join(root, "scripts/check-test-names.sh");

/** "ADR NNNN", written so that this file does not contain it. */
const adr = (n: string) => ["ADR", n].join(" ");

type Run = { status: number | null; stderr: string };

/** Runs the check on a directory that holds only the given files. */
const runOn = (files: Record<string, string>): Run => {
  const dir = mkdtempSync(join(tmpdir(), "check-test-names-"));
  try {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    const r = spawnSync("sh", [script, dir], { encoding: "utf8" });
    return { status: r.status, stderr: r.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const tsTest = (src: string) => ({ "app/x.test.ts": `import test from "node:test";\n${src}\n` });
const rsTest = (name: string) => ({ "src-tauri/src/x.rs": `#[cfg(test)]\nmod tests {\n    #[test]\n    fn ${name}() {}\n}\n` });

test("ADR 0209 I1: the invariants of ADRs 0065 to 0075 are numbered I1, I2, …", () => {
  const dir = join(root, "docs/adr");
  const adrs = readdirSync(dir).filter((f) => /^00(6[5-9]|7[0-5])-.*\.md$/.test(f));
  assert.equal(adrs.length, 11);
  for (const f of adrs) {
    const text = readFileSync(join(dir, f), "utf8");
    const section = text.split(/^## /m).find((s) => s.startsWith("不変条件"));
    assert.ok(section, `${f} has an invariant section`);
    const items = section.split("\n").filter((l) => /^(- |[0-9]+\. )/.test(l));
    assert.ok(items.length > 0, `${f} lists its invariants`);
    items.forEach((l, i) => assert.ok(l.startsWith(`- I${i + 1}: `), `${f}: ${l}`));
  }
});

test("ADR 0209 I3: names that follow the rule, Golem's, ${…} numbers, allowed and ADR-free names pass", () => {
  const cases: Record<string, string>[] = [
    {},
    tsTest(`test("${adr("0124")} I1: x", () => {});`),
    tsTest(`test("${adr("0122")} I1, ${adr("0124")} I2, I3: x", () => {});`),
    rsTest("adr0124_i1_x"),
    tsTest(`test("Golem ${adr("0338")} R2: x", () => {});`),
    tsTest("test(`" + adr("0109") + " ${c.numbers}: x`, () => {});"),
    { "app/fixtures/x.ts": "check(c, `" + adr("0195") + " I1: (${name}) x`);\n" },
    {
      ...tsTest(`test("${adr("0081")}: x", () => {});`),
      "scripts/check-test-names.allow": `app/x.test.ts:${adr("0081")}: x\n`,
    },
    tsTest(`test("no number here", () => {}); // ${adr("0081")}: a comment`),
    rsTest("parses_the_table"),
  ];
  for (const files of cases) {
    const r = runOn(files);
    assert.equal(r.status, 0, `${JSON.stringify(files)}\n${r.stderr}`);
  }
});

test("ADR 0209 I2: a name that names an ADR without the rule's form fails with its file and line", () => {
  const cases: Record<string, string>[] = [
    { "app/fixtures/x.ts": "check(c, `" + adr("0195") + " I1 (${name}): x`);\n" },
    { "app/fixtures/x.ts": `check(c, "${adr("0169")}: x");\n` },
    tsTest(`assert.ok(x, "Aleph ${adr("0163")} A1");`),
    tsTest(`test("${adr("0124")}: x", () => {});`),
    tsTest(`test("${adr("0073")} invariant 2: x", () => {});`),
    tsTest(`test("Aleph ${adr("0136")} I1: x", () => {});`),
    tsTest(`test("${adr("0123")} I1/${adr("0123")} I2: x", () => {});`),
    tsTest(`test("x (docs/adr/${"0019"})", () => {});`),
    { "app/x.test.mjs": `test("${adr("0124")}: x", () => {});\n` },
    rsTest("adr_0070_1_x"),
    rsTest("adr0081_x"),
  ];
  for (const files of cases) {
    const r = runOn(files);
    assert.equal(r.status, 1, JSON.stringify(files));
    const [path] = Object.keys(files);
    assert.match(r.stderr, new RegExp(`${path.replace(".", "\\.")}:[0-9]+: `), r.stderr);
  }
  const r = runOn(tsTest(`test("${adr("0124")}: x", () => {});`));
  assert.match(r.stderr, /app\/x\.test\.ts:2: /);
});

test("ADR 0209 I4: the tests of the repository follow the rule", () => {
  const r = spawnSync("sh", [script], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});

const sources = (dir: string): string[] =>
  readdirSync(join(root, dir)).flatMap((f) => {
    const p = `${dir}/${f}`;
    if (f === "node_modules" || f === "target") return [];
    if (statSync(join(root, p)).isDirectory()) return sources(p);
    return /\.(ts|mjs|rs)$/.test(f) ? [p] : [];
  });

test("ADR 0209 I5: no test names the superseded invariant 0169 I5", () => {
  const superseded = [`${adr("0169")} I5`, ["adr0169", "i5"].join("_")];
  const files = ["app", "src-tauri/src", "canvas-engine/src"].flatMap(sources);
  assert.ok(files.length > 0);
  for (const f of files) {
    const text = readFileSync(join(root, f), "utf8");
    for (const s of superseded) assert.ok(!text.includes(s), `${f} names ${s}`);
  }
});
