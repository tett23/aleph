// Tests of scripts/dictionary-index.sh (docs/adr/0256): the indexes from small
// extracts of Japanese WordNet and Princeton WordNet, the same bytes from
// the input in any order, the refusal of a dictionary without its license
// text, and the pinned downloads checked against their SHA-256.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "dictionary-index.sh");

const OK = [
  "02084071-n\t犬\thand",
  "02084071-n\tイヌ\thand",
  "10641755-n\t犬\thand",
  "10641755-n\tスパイ\tmono ",
  "02084071-n\t犬\tmulti",
  "",
  "07679356-n\tパン\thand",
].join("\n") + "\n";

const DEF = [
  "02084071-n\t1 \tsecond\t多数の品種がある",
  "02084071-n\t0 \tfirst\tイヌ属の動物",
  "10641755-n\t0 \tspy\t秘密諜報部員",
].join("\n") + "\n";

const NOUN = [
  "  1 This software and database is being provided to you, the LICENSEE, by  ",
  "02084071 05 n 03 dog 0 domestic_dog 0 Canis_familiaris 0 001 @ 02083346 n 0000 | a member of the genus Canis; \"the dog barked all night\"  ",
  "10641755 18 n 03 spy 0 undercover_agent 0 dog 1 000 | a secret agent  ",
].join("\n") + "\n";
const ADJ = "00001740 00 a 01 able 0 000 | having the means  \n00003356 00 s 02 unable(a) 0 ineffectual 0 000 | lacking  \n";

const run = (...args: string[]) => spawnSync("sh", [script, ...args], { encoding: "utf8" });

const reversed = (text: string) => text.split("\n").filter(Boolean).reverse().join("\n") + "\n";

/** A directory laid out as fetch leaves it; `reverse` turns every input upside down. */
const fetched = (reverse = false, license = true) => {
  const dir = mkdtempSync(join(tmpdir(), "aleph-dictionary-"));
  const put = (name: string, text: string) => {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), reverse ? reversed(text) : text);
  };
  put("wnjpn-ok.tab", OK);
  put("wnjpn-def.tab", DEF);
  if (license) put("license.txt", "Copyright: 2009-2011 NICT\nJapanese WordNet\n");
  put("WordNet-3.0/LICENSE", "WordNet Release 3.0\n");
  put("WordNet-3.0/dict/data.noun", NOUN);
  put("WordNet-3.0/dict/data.adj", ADJ);
  put("WordNet-3.0/dict/data.verb", "  1 header\n");
  put("WordNet-3.0/dict/data.adv", "");
  return dir;
};

// ADR 0256
test("the Japanese index from small extracts of wnjpn-ok.tab and wnjpn-def.tab", () => {
  const dir = fetched();
  const out = run("build-ja", join(dir, "wnjpn-ok.tab"), join(dir, "wnjpn-def.tab"));
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(out.stdout.split("\n").filter(Boolean), [
    "イヌ\tn\t02084071-n\tイヌ属の動物；多数の品種がある\t犬",
    "スパイ\tn\t10641755-n\t秘密諜報部員\t犬",
    "パン\tn\t07679356-n\t\t",
    "犬\tn\t02084071-n\tイヌ属の動物；多数の品種がある\tイヌ",
    "犬\tn\t10641755-n\t秘密諜報部員\tスパイ",
  ]);
});

// ADR 0256
test("the English index from small extracts of the data files of WordNet 3.0", () => {
  const dir = fetched();
  const out = run("build-en", join(dir, "WordNet-3.0", "dict"));
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(out.stdout.split("\n").filter(Boolean), [
    "Canis familiaris\tn\t02084071-n\ta member of the genus Canis; \"the dog barked all night\"\tdog; domestic dog",
    "able\ta\t00001740-a\thaving the means\t",
    "dog\tn\t02084071-n\ta member of the genus Canis; \"the dog barked all night\"\tdomestic dog; Canis familiaris",
    "dog\tn\t10641755-n\ta secret agent\tspy; undercover agent",
    "domestic dog\tn\t02084071-n\ta member of the genus Canis; \"the dog barked all night\"\tdog; Canis familiaris",
    "ineffectual\ta\t00003356-a\tlacking\tunable",
    "spy\tn\t10641755-n\ta secret agent\tundercover agent; dog",
    "unable\ta\t00003356-a\tlacking\tineffectual",
    "undercover agent\tn\t10641755-n\ta secret agent\tspy; dog",
  ]);
});

test("ADR 0256 I3: the indexes from inputs in reversed order are the same bytes", () => {
  const forward = fetched(), backward = fetched(true);
  for (const [a, b] of [
    [["build-ja", join(forward, "wnjpn-ok.tab"), join(forward, "wnjpn-def.tab")], ["build-ja", join(backward, "wnjpn-ok.tab"), join(backward, "wnjpn-def.tab")]],
    [["build-en", join(forward, "WordNet-3.0", "dict")], ["build-en", join(backward, "WordNet-3.0", "dict")]],
  ]) {
    const x = run(...a), y = run(...b);
    assert.equal(x.status, 0, x.stderr);
    assert.ok(x.stdout.length > 0);
    assert.equal(y.stdout, x.stdout);
  }
});

test("ADR 0256 I3: install writes each index with its license, source and SHA-256", () => {
  const dir = fetched();
  const resources = mkdtempSync(join(tmpdir(), "aleph-resources-"));
  const out = run("install", dir, resources);
  assert.equal(out.status, 0, out.stderr);
  for (const [id, language, rule, license] of [
    ["wordnet-ja", "ja", "exact", "license.txt"],
    ["wordnet-en", "en", "ascii-case-insensitive", "WordNet-3.0/LICENSE"],
  ]) {
    const target = join(resources, "dictionaries", id);
    const index = readFileSync(join(target, "index.tsv"));
    const manifest = readFileSync(join(target, "dictionary.toml"), "utf8");
    assert.equal(readFileSync(join(target, "LICENSE"), "utf8"), readFileSync(join(dir, license), "utf8"));
    assert.match(manifest, new RegExp(`^language = "${language}"$`, "m"));
    assert.match(manifest, new RegExp(`^match_rule = "${rule}"$`, "m"));
    assert.match(manifest, new RegExp(`^index_sha256 = "${createHash("sha256").update(index).digest("hex")}"$`, "m"));
    assert.match(manifest, /^source = "https:\/\/.+"$/m);
    assert.match(manifest, /^inputs = ".*[0-9a-f]{64}.*"$/m);
    assert.match(manifest, /^attribution = ".+"$/m);
  }
});

test("ADR 0256 I3: a dictionary without its license text is not installed", () => {
  const dir = fetched(false, false);
  const resources = mkdtempSync(join(tmpdir(), "aleph-resources-"));
  const out = run("install", dir, resources);
  assert.notEqual(out.status, 0);
  assert.match(out.stderr, /license/);
  assert.equal(existsSync(join(resources, "dictionaries", "wordnet-ja")), false);
});

// ADR 0256
test("a download that does not match the pinned SHA-256 is refused", () => {
  const site = mkdtempSync(join(tmpdir(), "aleph-wnja-"));
  mkdirSync(join(site, "v1.1"), { recursive: true });
  writeFileSync(join(site, "v1.1", "wnjpn-ok.tab.gz"), "not the release");
  const out = mkdtempSync(join(tmpdir(), "aleph-dictionary-out-"));
  const fetch = spawnSync("sh", [script, "fetch", out], { encoding: "utf8", env: { ...process.env, ALEPH_WNJA_URL: `file://${site}` } });
  assert.notEqual(fetch.status, 0);
  const got = createHash("sha256").update("not the release").digest("hex");
  assert.ok(fetch.stderr.includes(`SHA-256 ${got}, expected `), fetch.stderr);
});
