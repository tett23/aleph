// Tests of scripts/variant-table.sh (docs/adr/0192): the table from small
// extracts of IVD_Sequences.txt and Unihan_Variants.txt, and the pinned
// downloads checked against their SHA-256.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "variant-table.sh");

const IVD = `# IVD_Sequences
#
845B E0100; Adobe-Japan1; CID+1481
845B E0101; Adobe-Japan1; CID+7652
845B E0102; Hanyo-Denshi; JA1975
845B E0102; Moji_Joho; MJ022335
9F8D E0100; Adobe-Japan1; CID+4799
2000B E0100; Hanyo-Denshi; JMJ000017
`;

const UNIHAN = `# Unihan_Variants.txt
U+4E00\tkTraditionalVariant\tU+4E00
U+5F0C\tkSemanticVariant\tU+4E00<kMatthews
U+9F8D\tkJapaneseNewVariant\tU+7ADC
U+9F8D\tkSemanticVariant\tU+2028B<kMeyerWempe U+9F92<kLau,kMatthews
U+9F8D\tkSimplifiedVariant\tU+9F99
U+9F8D\tkZVariant\tU+9F92
U+340A\tkSpoofingVariant\tU+340B
`;

const fixtures = () => {
  const dir = mkdtempSync(join(tmpdir(), "aleph-variants-"));
  writeFileSync(join(dir, "IVD_Sequences.txt"), IVD);
  writeFileSync(join(dir, "Unihan_Variants.txt"), UNIHAN);
  return dir;
};

// ADR 0192
test("the table from small extracts of IVD and Unihan", () => {
  const dir = fixtures();
  const run = spawnSync("sh", [script, "build", join(dir, "IVD_Sequences.txt"), join(dir, "Unihan_Variants.txt")], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const rows = run.stdout.split("\n").filter(line => line && !line.startsWith("#"));
  assert.deepEqual(rows, [
    "2000B\tE0100\t",
    "5F0C\t\t4E00",
    "845B\tE0100 E0101 E0102\t",
    "9F8D\tE0100\t7ADC 2028B 9F92 9F99",
  ]);
  assert.match(run.stdout, /^# .*IVD_Sequences\.txt 2026-08-03, Unihan_Variants\.txt 18\.0\.0; Unicode License v3\./m);
});

// ADR 0192
test("a download that does not match the pinned SHA-256 is refused", () => {
  const site = mkdtempSync(join(tmpdir(), "aleph-unicode-"));
  mkdirSync(join(site, "ivd", "data", "2026-08-03"), { recursive: true });
  writeFileSync(join(site, "ivd", "data", "2026-08-03", "IVD_Sequences.txt"), IVD);
  const out = mkdtempSync(join(tmpdir(), "aleph-variants-out-"));
  const run = spawnSync("sh", [script, "fetch", out], { encoding: "utf8", env: { ...process.env, ALEPH_UNICODE_URL: `file://${site}` } });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /SHA-256/);
});
