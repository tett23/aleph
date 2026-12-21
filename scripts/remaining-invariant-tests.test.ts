// Every invariant that the 2026-12-08 conformance audit found without a test carries one now
// (docs/adr/0210): a test, a check of a fixture page, or a case of a sh test whose name holds the
// number, in a file that CI runs.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";

const root = join(import.meta.dirname, "..");

/** "ADR", kept apart so that the numbers below are not read as names of tests (docs/adr/0209). */
const ADR = "ADR";
/** The 26 invariants of the table of ADR 0210. ADR 0125 I2 and I4 are replaced by ADR 0127, ADR 0126 I2 and ADR 0133 I2 by ADR 0236, and ADR 0161 I2 by ADR 0318, so they are not here. */
export const remaining = [
  "0137 I3",
  "0148 I1", "0148 I2", "0148 I3",
  "0161 I3",
  "0131 I1", "0131 I2",
  "0169 I1", "0169 I2", "0169 I4",
  "0096 I2", "0096 I3",
  "0136 I2", "0136 I5", "0136 I7",
  "0121 I4",
  "0126 I1", "0126 I3",
  "0125 I3",
  "0080 I3", "0080 I4",
  "0135 I4",
  "0139 I1",
  "0141 I1", "0141 I2",
  "0142 I3",
].map((number) => `${ADR} ${number}`);

/** The numbers a name in the form "ADR 0198 I1, I2, ADR 0169 I1: …" gives, as "ADR NNNN IN". */
export const stringNumbers = (name: string): string[] => {
  const head = /^((?:ADR \d{4} [IA]\d+(?:, (?:ADR \d{4} )?[IA]\d+)*)):/.exec(name);
  if (!head) return [];
  let adr = "";
  return head[1].split(", ").map((part) => {
    const m = /^(?:ADR (\d{4}) )?([IA]\d+)$/.exec(part)!;
    if (m[1]) adr = m[1];
    return `ADR ${adr} ${m[2]}`;
  });
};

/** The numbers a Rust name in the form adr0137_i3_adr0210_i1_… gives. */
export const identifierNumbers = (name: string): string[] => {
  const out: string[] = [];
  let adr = "";
  for (const token of name.split("_")) {
    const a = /^adr(\d{4})$/.exec(token);
    const i = /^([ia])(\d+)$/.exec(token);
    if (a) adr = a[1];
    else if (i && adr) out.push(`ADR ${adr} ${i[1].toUpperCase()}${i[2]}`);
    else break;
  }
  return out;
};

/** The names of tests and checks in a source: string literals passed to test(, it(, check(, run( or a sh
 * check, and Rust fn names that start with adrNNNN. */
export const namesIn = (src: string): string[] => [
  ...[...src.matchAll(/\b(?:test|it|check|run)(?:\s*\(\s*|\s+)["'`](ADR \d{4}[^"'`\n]*)/g)].map((m) => m[1]),
  ...[...src.matchAll(/\bfn\s+(adr\d{4}_[A-Za-z0-9_]+)/g)].map((m) => m[1]),
];

export const numbersOf = (name: string) => (name.startsWith("ADR ") ? stringNumbers(name) : identifierNumbers(name));

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules" || name === "target" || name === "dist") return [];
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");

/** The files whose tests and checks CI runs: node --test files, Rust sources, the fixture pages, and the
 * sh tests named in ci.yml. */
const runInCi = (path: string) => {
  const rel = relative(root, path).replaceAll("\\", "/");
  if (/\.test\.ts$/.test(rel) || /\.rs$/.test(rel)) return true;
  if (/^app\/(?:ed\/)?fixtures\/[^/]+\.(?:ts|mjs)$/.test(rel)) return true;
  if (/^scripts\/[^/]+\.sh$/.test(rel)) return ci.includes(rel);
  return false;
};

test("ADR 0210 I1: names give their numbers, with the ADR carried to the numbers after it", () => {
  const n = (...numbers: string[]) => numbers.map((number) => `${ADR} ${number}`);
  assert.deepEqual(stringNumbers(`${ADR} 0198 I2, I3, I9, ${ADR} 0169 I2: the request follows`), n("0198 I2", "0198 I3", "0198 I9", "0169 I2"));
  assert.deepEqual(stringNumbers(`${ADR} 0080 I4: x`), n("0080 I4"));
  assert.deepEqual(stringNumbers(`Checks ${ADR} 0080 I4`), []);
  assert.deepEqual(identifierNumbers("adr0135_i4_adr0210_i1_reload_reaches_main_only"), n("0135 I4", "0210 I1"));
  assert.deepEqual(identifierNumbers("adr0137_i3_i1_x"), n("0137 I3", "0137 I1"));
  assert.deepEqual(namesIn(`test("${ADR} 0001 I1: a", () => {});\ncheck "${ADR} 0002 I2: b" true ""\nfn adr0003_i3_c() {}\n`), [
    `${ADR} 0001 I1: a`, `${ADR} 0002 I2: b`, "adr0003_i3_c",
  ]);
});

test("ADR 0210 I1: the table has 26 numbers, without ADR 0125 I2, ADR 0126 I2, ADR 0133 I2 and ADR 0161 I2", () => {
  assert.equal(new Set(remaining).size, 26);
  assert.equal(remaining.includes(`${ADR} 0125 I2`), false);
  assert.equal(remaining.includes(`${ADR} 0161 I2`), false);
});

test("ADR 0210 I1: every number of the table names a test or a check that CI runs", () => {
  const found = new Set(
    ["app", "src-tauri/src", "canvas-engine/src", "scripts"]
      .flatMap((dir) => walk(join(root, dir)))
      .filter(runInCi)
      .flatMap((path) => namesIn(readFileSync(path, "utf8")))
      .flatMap(numbersOf),
  );
  assert.deepEqual(remaining.filter((number) => !found.has(number)), []);
});
