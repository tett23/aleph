// Tests of scripts/bundle-tools.sh with fake releases served from file://
// (docs/adr/0008, and llama.cpp and the Golem manual of docs/adr/0081; the
// SHA-256 in tools.versions of the tools' rows is docs/adr/0206).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runExecutable } from "./run-executable.ts";

const script = join(dirname(fileURLToPath(import.meta.url)), "bundle-tools.sh");
const tauriMacConfig = join(dirname(fileURLToPath(import.meta.url)), "..", "src-tauri", "tauri.macos.conf.json");

/** The license documents that an archive of `name` holds; the script requires them. */
const releaseDocuments = (name: string) =>
  name === "shem" ? ["LICENSE", "LICENSE-Adobe-AGL.md", "LICENSE-Adobe-CMaps.md"] : ["LICENSE"];

/**
 * A fake release of `name` with an archive holding an executable that prints
 * `out`. The row pins the archive's SHA-256, or `pin` when given (ADR 0206).
 * `grammars` are the files of its share/golem/grammars/ (ADR 0373).
 */
const release = (base: string, name: string, tag: string, out: string, tamper = false, pin?: string, documents = releaseDocuments(name), grammars: Record<string, string> = {}) => {
  const top = `${name}-${tag}-test`;
  const build = mkdtempSync(join(tmpdir(), "aleph-rel-"));
  mkdirSync(join(build, top), { recursive: true });
  writeFileSync(join(build, top, name), `#!/bin/sh\necho ${out}\n`);
  chmodSync(join(build, top, name), 0o755);
  for (const file of documents) writeFileSync(join(build, top, file), `${file} of ${name}\n`);
  for (const [file, text] of Object.entries(grammars)) {
    mkdirSync(join(build, top, "share", "golem", "grammars"), { recursive: true });
    writeFileSync(join(build, top, "share", "golem", "grammars", file), text);
  }
  const dl = join(base, name, "releases", "download", tag);
  mkdirSync(dl, { recursive: true });
  execFileSync("tar", ["-czf", join(dl, `${top}.tar.gz`), "-C", build, top]);
  const sum = createHash("sha256").update(readFileSync(join(dl, `${top}.tar.gz`))).digest("hex");
  writeFileSync(join(dl, "SHA256SUMS"), `${tamper ? "0".repeat(64) : sum}  ${top}.tar.gz\n`);
  return `${name} ${tag} ${name}-{tag}-test.tar.gz ${pin ?? sum}\n`;
};

const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

/**
 * A fake llama.cpp release under `base` (as github.com): an archive with no
 * SHA256SUMS, holding llama-server printing `out`, a dynamic library reached
 * through a symbolic link, LICENSE and a tool that is not copied.
 */
const llama = (base: string, tag: string, out: string, tamper = false) => {
  const top = `llama-${tag}`;
  const build = mkdtempSync(join(tmpdir(), "aleph-llama-"));
  mkdirSync(join(build, top));
  writeFileSync(join(build, top, "llama-server"), `#!/bin/sh\necho ${out}\n`);
  chmodSync(join(build, top, "llama-server"), 0o755);
  writeFileSync(join(build, top, "llama-cli"), "#!/bin/sh\n");
  writeFileSync(join(build, top, "libfoo.1.0.0.dylib"), "lib\n");
  symlinkSync("libfoo.1.0.0.dylib", join(build, top, "libfoo.1.dylib"));
  writeFileSync(join(build, top, "LICENSE"), "MIT llama\n");
  const dl = join(base, "test", "llama.cpp", "releases", "download", tag);
  mkdirSync(dl, { recursive: true });
  const archive = join(dl, `${top}-bin-test.tar.gz`);
  execFileSync("tar", ["-czf", archive, "-C", build, top]);
  const sum = tamper ? "0".repeat(64) : sha256(archive);
  return `llama.cpp ${tag} llama-{tag}-bin-test.tar.gz test/llama.cpp ${sum} llama-server libfoo.1.dylib LICENSE\n`;
};

/** A fake chapter of the Golem manual under `raw` (as raw.githubusercontent.com) at the tag `tag`. */
const chapter = (raw: string, tag: string, file: string, body: string, tamper = false) => {
  const dir = join(raw, "tett23", "golem", tag, "manual", "chapters");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), body);
  return `manual ${file} tett23/golem ${tamper ? "0".repeat(64) : sha256(join(dir, file))}\n`;
};

const run = (versions: string, base: string, more: { github?: string; raw?: string; res?: string } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "aleph-bundle-"));
  writeFileSync(join(dir, "tools.versions"), versions);
  const res = more.res ?? join(dir, "resources");
  const env = {
    ...process.env,
    ALEPH_RELEASES_URL: `file://${base}`,
    ALEPH_GITHUB_URL: `file://${more.github ?? base}`,
    ALEPH_RAW_URL: `file://${more.raw ?? base}`,
  };
  const r = spawnSync("sh", [script, join(dir, "tools.versions"), res], { env, encoding: "utf8" });
  return { ...r, res };
};

test("archives that match SHA256SUMS are unpacked into the resources with their licenses", () => {
  const base = mkdtempSync(join(tmpdir(), "aleph-base-"));
  const v = "# comment\n\n" + release(base, "golem", "v1", "golem-1") + release(base, "shem", "v2", "shem-2");
  const r = run(v, base);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(runExecutable(join(r.res, "golem")), "golem-1\n");
  assert.equal(runExecutable(join(r.res, "shem")), "shem-2\n");
  assert.ok(existsSync(join(r.res, "licenses", "golem", "LICENSE")));
});

test("every license document of shem's archive is bundled, and other files are not", () => {
  const base = mkdtempSync(join(tmpdir(), "aleph-base-"));
  const documents = [...releaseDocuments("shem"), "NOTICE"];
  const r = run(release(base, "shem", "v2", "shem-2", false, undefined, [...documents, "BUILDINFO"]), base);
  assert.equal(r.status, 0, r.stderr);
  const dir = join(r.res, "licenses", "shem");
  assert.deepEqual(readdirSync(dir).sort(), [...documents].sort());
  for (const file of documents) assert.equal(readFileSync(join(dir, file), "utf8"), `${file} of shem\n`);
});

test("a shem archive without one of its license documents stops the script and installs nothing", () => {
  for (const missing of releaseDocuments("shem")) {
    const base = mkdtempSync(join(tmpdir(), "aleph-base-"));
    const documents = releaseDocuments("shem").filter((file) => file !== missing);
    const r = run(release(base, "shem", "v2", "shem-2", false, undefined, documents), base);
    assert.equal(r.status, 1, missing);
    assert.ok(r.stderr.includes(`no ${missing} in shem-v2-test.tar.gz`), r.stderr);
    assert.ok(!existsSync(join(r.res, "shem")));
  }
});

test("ADR 0373 I4: the grammars of golem's archive are bundled byte for byte, with their license", () => {
  const base = mkdtempSync(join(tmpdir(), "aleph-base-"));
  const grammars = { "nim.hpeg": "# Nim\r\n%module Nim\nToks <- .*", "zig.hpeg": "%module Zig\n", LICENSE: "MIT golem\n" };
  const r = run(release(base, "golem", "v1", "golem-1", false, undefined, undefined, grammars), base);
  assert.equal(r.status, 0, r.stderr);
  const dir = join(r.res, "golem-grammars");
  assert.deepEqual(readdirSync(dir).sort(), Object.keys(grammars).sort());
  for (const [file, text] of Object.entries(grammars)) assert.equal(readFileSync(join(dir, file), "utf8"), text);
});

test("ADR 0373 I3: a golem archive without grammars is bundled with none, and drops those of the golem before it", () => {
  const base = mkdtempSync(join(tmpdir(), "aleph-base-"));
  const first = run(release(base, "golem", "v1", "golem-1", false, undefined, undefined, { "nim.hpeg": "%module Nim\n", LICENSE: "MIT golem\n" }), base);
  assert.equal(first.status, 0, first.stderr);
  assert.ok(existsSync(join(first.res, "golem-grammars", "nim.hpeg")));
  const r = run(release(base, "golem", "v0", "golem-0"), base, { res: first.res });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(runExecutable(join(r.res, "golem")), "golem-0\n");
  assert.deepEqual(readdirSync(join(r.res, "golem-grammars")), []);
});

test("ADR 0373 I4: grammars without a license stop the script and install nothing", () => {
  const base = mkdtempSync(join(tmpdir(), "aleph-base-"));
  const r = run(release(base, "golem", "v1", "golem-1", false, undefined, undefined, { "nim.hpeg": "%module Nim\n" }), base);
  assert.equal(r.status, 1);
  assert.ok(r.stderr.includes("no share/golem/grammars/LICENSE in golem-v1-test.tar.gz"), r.stderr);
  assert.ok(!existsSync(join(r.res, "golem")));
});

test("ADR 0206 I2, I5: the flat ktav release uses its own checksum and includes the license", () => {
  const base = mkdtempSync(join(tmpdir(), "aleph-ktav-release-"));
  const build = mkdtempSync(join(tmpdir(), "aleph-ktav-archive-"));
  const dl = join(base, "ktav", "releases", "download", "v1.0.0-rc1");
  mkdirSync(dl, {recursive: true});
  writeFileSync(join(build, "ktav"), "#!/bin/sh\necho ktav 1.0.0-rc1\n", {mode: 0o755});
  writeFileSync(join(build, "LICENSE"), "MIT\n");
  const leaf = "ktav-v1.0.0-rc1-aarch64-apple-darwin.tar.gz";
  const archive = join(dl, leaf);
  execFileSync("tar", ["-czf", archive, "-C", build, "ktav", "LICENSE"]);
  const checksum = archive + ".sha256";
  const versions = `ktav v1.0.0-rc1 ktav-{tag}-aarch64-apple-darwin.tar.gz ${sha256(archive)}\n`;
  writeFileSync(checksum, `${sha256(archive)}  ${leaf}\n`);
  const ok = run(versions, base);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(runExecutable(join(ok.res, "ktav")), "ktav 1.0.0-rc1\n");
  assert.equal(readFileSync(join(ok.res, "licenses", "ktav", "LICENSE"), "utf8"), "MIT\n");
  writeFileSync(checksum, `${"0".repeat(64)}  ${leaf}\n`);
  const bad = run(versions, base);
  assert.equal(bad.status, 1);
  assert.ok(!existsSync(join(bad.res, "ktav")));
});

test("ADR 0157 I1, ADR 0160 I1: the macOS hook runs the pinned tool installer", () => {
  const config = JSON.parse(readFileSync(tauriMacConfig, "utf8")) as {build: {beforeBundleCommand: {cwd: string; script: string}}};
  assert.deepEqual(config.build.beforeBundleCommand, {cwd: "..", script: "sh scripts/bundle-tools.sh --macos"});
});

/** Fake ktav and Sofel releases and a four-field tools.versions for --macos (ADR 0160, ADR 0206). */
const macosFixture = () => {
  const base = mkdtempSync(join(tmpdir(), "aleph-sofel-hook-"));
  const dir = mkdtempSync(join(tmpdir(), "aleph-sofel-fixture-"));
  const resources = join(dir, "resources");
  const versions = join(dir, "tools.versions");
  const ktavBuild = join(dir, "ktav-build");
  const sofelBuild = join(dir, "sofel-build");
  const ktavDl = join(base, "ktav", "releases", "download", "v1");
  const sofelDl = join(base, "sofel", "releases", "download", "v1");
  mkdirSync(ktavBuild); mkdirSync(sofelBuild);
  mkdirSync(ktavDl, {recursive: true}); mkdirSync(sofelDl, {recursive: true});
  writeFileSync(join(ktavBuild, "ktav"), "#!/bin/sh\necho ktav\n", {mode: 0o755});
  writeFileSync(join(ktavBuild, "LICENSE"), "ktav license\n");
  const ktavArchive = "ktav-v1-aarch64-apple-darwin.tar.gz";
  execFileSync("tar", ["-czf", join(ktavDl, ktavArchive), "-C", ktavBuild, "ktav", "LICENSE"]);
  writeFileSync(join(ktavDl, ktavArchive + ".sha256"), `${sha256(join(ktavDl, ktavArchive))}  ${ktavArchive}\n`);
  const sofelTop = "sofel-v1-aarch64-apple-darwin";
  mkdirSync(join(sofelBuild, sofelTop, "bin"), {recursive: true});
  writeFileSync(join(sofelBuild, sofelTop, "bin", "sofel"), "#!/bin/sh\necho sofel\n", {mode: 0o755});
  writeFileSync(join(sofelBuild, sofelTop, "LICENSE"), "sofel license\n");
  writeFileSync(join(sofelBuild, sofelTop, "THIRD_PARTY_NOTICES.md"), "notices\n");
  const sofelArchive = `${sofelTop}.tar.gz`;
  execFileSync("tar", ["-czf", join(sofelDl, sofelArchive), "-C", sofelBuild, sofelTop]);
  const sum = sha256(join(sofelDl, sofelArchive));
  const checksum = join(sofelDl, "SHA256SUMS");
  writeFileSync(checksum, `${sum}  ${sofelArchive}\n`);
  const ktavSum = sha256(join(ktavDl, ktavArchive));
  writeFileSync(versions, `ktav v1 ktav-{tag}-aarch64-apple-darwin.tar.gz ${ktavSum}\nsofel v1 sofel-{tag}-aarch64-apple-darwin.tar.gz ${sum}\n`);
  const runMac = () => spawnSync("sh", [script, "--macos", versions, resources], {env: {...process.env, ALEPH_RELEASES_URL: `file://${base}`, TAURI_ENV_ARCH: "aarch64"}, encoding: "utf8"});
  return {base, versions, resources, checksum, sofelArchive, runMac};
};

test("ADR 0160 I1: macOS hook checks Sofel and ktav before installing either", () => {
  const {base, versions, resources, checksum, sofelArchive, runMac} = macosFixture();
  assert.equal(runMac().status, 0);
  assert.equal(runExecutable(join(resources, "sofel")), "sofel\n");
  assert.equal(readFileSync(join(resources, "licenses", "sofel", "LICENSE"), "utf8"), "sofel license\n");
  assert.equal(readFileSync(join(resources, "licenses", "sofel", "THIRD_PARTY_NOTICES.md"), "utf8"), "notices\n");
  assert.equal(runExecutable(join(resources, "ktav")), "ktav\n");
  writeFileSync(checksum, `${"0".repeat(64)}  ${sofelArchive}\n`);
  assert.equal(runMac().status, 1);
  assert.equal(readFileSync(join(resources, "sofel"), "utf8"), "#!/bin/sh\necho sofel\n");
  const wrongArch = spawnSync("sh", [script, "--macos", versions, resources], {env: {...process.env, ALEPH_RELEASES_URL: `file://${base}`, TAURI_ENV_ARCH: "x86_64"}, encoding: "utf8"});
  assert.equal(wrongArch.status, 1);
  assert.match(wrongArch.stderr, /Apple Silicon/);
});

test("ADR 0157 I1, I2: --ktav leaves other tools alone and fails without changing installed files", () => {
  const base = mkdtempSync(join(tmpdir(), "aleph-ktav-hook-"));
  const build = mkdtempSync(join(tmpdir(), "aleph-ktav-build-"));
  const dl = join(base, "ktav", "releases", "download", "v1.0.0-rc1");
  mkdirSync(dl, {recursive: true});
  writeFileSync(join(build, "ktav"), "#!/bin/sh\necho ktav 1.0.0-rc1\n", {mode: 0o755});
  writeFileSync(join(build, "LICENSE"), "ktav license\n");
  const leaf = "ktav-v1.0.0-rc1-aarch64-apple-darwin.tar.gz";
  const archive = join(dl, leaf);
  execFileSync("tar", ["-czf", archive, "-C", build, "ktav", "LICENSE"]);
  const checksum = archive + ".sha256";
  writeFileSync(checksum, `${sha256(archive)}  ${leaf}\n`);
  const dir = mkdtempSync(join(tmpdir(), "aleph-ktav-only-"));
  const versions = join(dir, "tools.versions");
  const resources = join(dir, "resources");
  writeFileSync(versions, `golem v9 missing.tar.gz ${"0".repeat(64)}\nktav v1.0.0-rc1 ktav-{tag}-aarch64-apple-darwin.tar.gz ${sha256(archive)}\n`);
  mkdirSync(resources);
  writeFileSync(join(resources, "golem"), "keep golem");
  const runKtav = () => spawnSync("sh", [script, "--ktav", versions, resources], {
    env: {...process.env, ALEPH_RELEASES_URL: `file://${base}`, TAURI_ENV_ARCH: "aarch64"}, encoding: "utf8",
  });
  const success = runKtav();
  assert.equal(success.status, 0, success.stderr);
  assert.equal(runExecutable(join(resources, "ktav")), "ktav 1.0.0-rc1\n");
  assert.equal(readFileSync(join(resources, "licenses", "ktav", "LICENSE"), "utf8"), "ktav license\n");
  assert.equal(readFileSync(join(resources, "golem"), "utf8"), "keep golem");
  const wrongArch = spawnSync("sh", [script, "--ktav", versions, resources], {
    env: {...process.env, ALEPH_RELEASES_URL: `file://${base}`, TAURI_ENV_ARCH: "x86_64"}, encoding: "utf8",
  });
  assert.equal(wrongArch.status, 1);
  assert.match(wrongArch.stderr, /Apple Silicon/);
  writeFileSync(checksum, `${"0".repeat(64)}  ${leaf}\n`);
  assert.equal(runKtav().status, 1);
  assert.equal(readFileSync(join(resources, "ktav"), "utf8"), "#!/bin/sh\necho ktav 1.0.0-rc1\n");
  writeFileSync(checksum, `${sha256(archive)}  ${leaf}\n`);
  assert.equal(spawnSync("sh", [script, "--ktav", versions, resources], {
    env: {...process.env, ALEPH_RELEASES_URL: "file:///nonexistent", TAURI_ENV_ARCH: "aarch64"}, encoding: "utf8",
  }).status, 1);
  assert.equal(readFileSync(join(resources, "golem"), "utf8"), "keep golem");
});

test("an archive that does not match stops the script and is not installed", () => {
  const base = mkdtempSync(join(tmpdir(), "aleph-base-"));
  const r = run(release(base, "golem", "v1", "bad", true), base);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /does not match SHA256SUMS/);
  assert.ok(!existsSync(join(r.res, "golem")));
});

test("a missing release stops the script", () => {
  const base = mkdtempSync(join(tmpdir(), "aleph-base-"));
  const r = run(`golem v9 golem-{tag}-test.tar.gz ${"0".repeat(64)}\n`, base);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /cannot fetch/);
});

test("a later archive that does not match leaves nothing installed, not even the earlier one", () => {
  const base = mkdtempSync(join(tmpdir(), "aleph-base-"));
  const r = run(release(base, "golem", "v1", "golem-1") + release(base, "shem", "v2", "bad", true), base);
  assert.equal(r.status, 1);
  assert.ok(!existsSync(join(r.res, "golem")));
  assert.ok(!existsSync(join(r.res, "shem")));
});

test("ADR 0206 I1: a release whose archive and SHA256SUMS were replaced together stops and installs nothing", () => {
  const base = mkdtempSync(join(tmpdir(), "aleph-base-"));
  const r = run(release(base, "golem", "v1", "golem-1") + release(base, "shem", "v2", "replaced", false, "a".repeat(64)), base);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /shem-v2-test\.tar\.gz does not match its SHA-256 in tools\.versions/);
  assert.ok(!existsSync(join(r.res, "golem")));
  assert.ok(!existsSync(join(r.res, "shem")));
});

test("ADR 0206 I2: an archive matching tools.versions and SHA256SUMS is installed and reported", () => {
  const base = mkdtempSync(join(tmpdir(), "aleph-base-"));
  const r = run(release(base, "golem", "v1", "golem-1") + release(base, "shem", "v2", "shem-2"), base);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^checked golem v1 against tools\.versions$/m);
  assert.match(r.stdout, /^checked shem v2 against tools\.versions$/m);
  assert.equal(runExecutable(join(r.res, "shem")), "shem-2\n");
});

test("ADR 0206 I5: an archive matching tools.versions but not SHA256SUMS stops and installs nothing", () => {
  const base = mkdtempSync(join(tmpdir(), "aleph-base-"));
  const r = run(release(base, "golem", "v1", "golem-1", true), base);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /does not match SHA256SUMS/);
  assert.ok(!existsSync(join(r.res, "golem")));
});

test("ADR 0206 I3: a tool row without a lowercase 64-digit SHA-256 is a usage error before any fetch", () => {
  const base = mkdtempSync(join(tmpdir(), "aleph-base-"));
  const sum = release(base, "golem", "v1", "golem-1").trim().split(" ")[3];
  // releases at a missing place: a fetch would stop with 1, not 64
  const missing = join(base, "nothing-here");
  const cases = [
    "golem v1 golem-{tag}-test.tar.gz\n",
    `golem v1 golem-{tag}-test.tar.gz ${sum}\nshem v2 shem-{tag}-test.tar.gz\n`,
    `golem v1 golem-{tag}-test.tar.gz ${sum.slice(1)}\n`,
    `golem v1 golem-{tag}-test.tar.gz ${sum.slice(1)}A\n`,
    `golem v1 golem-{tag}-test.tar.gz ${sum} extra\n`,
  ];
  for (const v of cases) {
    const r = run(v, missing);
    assert.equal(r.status, 64, `${v}: ${r.stderr}`);
    assert.match(r.stderr, /SHA-256/);
    assert.doesNotMatch(r.stderr, /cannot fetch/);
  }
});

test("ADR 0206 I3: --ktav and --macos reject a ktav row without its SHA-256", () => {
  const dir = mkdtempSync(join(tmpdir(), "aleph-ktav-pin-"));
  const versions = join(dir, "tools.versions");
  writeFileSync(versions, `ktav v1 ktav-{tag}-aarch64-apple-darwin.tar.gz\nsofel v1 sofel-{tag}-aarch64-apple-darwin.tar.gz ${"0".repeat(64)}\n`);
  for (const mode of ["--ktav", "--macos"]) {
    const r = spawnSync("sh", [script, mode, versions, join(dir, "resources")], {
      env: {...process.env, ALEPH_RELEASES_URL: "file:///nonexistent", TAURI_ENV_ARCH: "aarch64"}, encoding: "utf8",
    });
    assert.equal(r.status, 64, `${mode}: ${r.stderr}`);
  }
});

test("ADR 0206 I2: --macos installs four-field ktav and sofel rows and reports both checks", () => {
  const {resources, runMac} = macosFixture();
  const r = runMac();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^checked ktav v1 against tools\.versions$/m);
  assert.match(r.stdout, /^checked sofel v1 against tools\.versions$/m);
  assert.equal(runExecutable(join(resources, "sofel")), "sofel\n");
  assert.equal(runExecutable(join(resources, "ktav")), "ktav\n");
});

test("ADR 0206 I4: the tool rows of tools.versions each pin a SHA-256", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const rows = readFileSync(join(root, "tools.versions"), "utf8").split("\n")
    .map((l) => l.trim().split(/\s+/))
    .filter((f) => ["golem", "shem", "ktav", "sofel"].includes(f[0]));
  assert.deepEqual(rows.map((f) => f[0]).sort(), ["golem", "ktav", "shem", "sofel"]);
  for (const f of rows) {
    assert.equal(f.length, 4, f.join(" "));
    assert.match(f[3], /^[0-9a-f]{64}$/);
  }
});

/** golem and shem releases, a llama.cpp archive and the three chapters, all good. */
const fullSet = () => {
  const base = mkdtempSync(join(tmpdir(), "aleph-base-"));
  const github = mkdtempSync(join(tmpdir(), "aleph-github-"));
  const raw = mkdtempSync(join(tmpdir(), "aleph-raw-"));
  const head = release(base, "golem", "v1", "golem-1") + release(base, "shem", "v2", "shem-2") + llama(github, "b7", "llama-7");
  const chapters = ["03-markup.gm", "04-manifest.gm", "05-style.gm"].map((f) => chapter(raw, "v1", f, `# ${f}\n`)).join("");
  return { base, github, raw, head, chapters };
};

test("a llama.cpp archive and manual chapters that match tools.versions are installed with golem and shem", () => {
  const s = fullSet();
  const r = run(s.head + s.chapters, s.base, s);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(runExecutable(join(r.res, "golem")), "golem-1\n");
  assert.equal(runExecutable(join(r.res, "shem")), "shem-2\n");
  assert.equal(runExecutable(join(r.res, "llama.cpp", "llama-server")), "llama-7\n");
  // the library is copied as a file under the name llama-server loads it by
  const lib = join(r.res, "llama.cpp", "libfoo.1.dylib");
  assert.ok(lstatSync(lib).isFile());
  assert.equal(readFileSync(lib, "utf8"), "lib\n");
  assert.ok(!existsSync(join(r.res, "llama.cpp", "llama-cli")));
  assert.ok(!existsSync(join(r.res, "llama.cpp", "LICENSE")));
  assert.equal(readFileSync(join(r.res, "licenses", "llama.cpp", "LICENSE"), "utf8"), "MIT llama\n");
  for (const f of ["03-markup.gm", "04-manifest.gm", "05-style.gm"]) {
    assert.equal(readFileSync(join(r.res, "manual", f), "utf8"), `# ${f}\n`);
  }
});

test("a llama.cpp archive that does not match its SHA-256 leaves the resources untouched", () => {
  const s = fullSet();
  const r = run(release(s.base, "golem", "v1", "golem-1") + llama(s.github, "b7", "bad", true) + s.chapters, s.base, s);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /llama-b7-bin-test\.tar\.gz does not match its SHA-256/);
  assert.ok(!existsSync(join(r.res, "golem")));
  assert.ok(!existsSync(join(r.res, "llama.cpp")));
  assert.ok(!existsSync(join(r.res, "manual")));
});

test("a manual chapter that does not match its SHA-256 leaves the resources untouched", () => {
  const s = fullSet();
  const bad = chapter(s.raw, "v1", "05-style.gm", "# changed\n", true);
  const r = run(s.head + chapter(s.raw, "v1", "03-markup.gm", "# 03\n") + bad, s.base, s);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /05-style\.gm does not match its SHA-256/);
  assert.ok(!existsSync(join(r.res, "golem")));
  assert.ok(!existsSync(join(r.res, "llama.cpp")));
  assert.ok(!existsSync(join(r.res, "manual")));
});

test("the manual is taken from the source at the tag of the golem row", () => {
  const base = mkdtempSync(join(tmpdir(), "aleph-base-"));
  const raw = mkdtempSync(join(tmpdir(), "aleph-raw-"));
  // the chapter exists only at another tag
  const r = run(release(base, "golem", "v1", "golem-1") + chapter(raw, "v0", "03-markup.gm", "# old\n"), base, { raw });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /cannot fetch .*\/v1\/manual\/chapters\/03-markup\.gm/);
});

test("manual rows without a golem row are a usage error", () => {
  const s = fullSet();
  const r = run(chapter(s.raw, "v1", "03-markup.gm", "# 03\n"), s.base, s);
  assert.equal(r.status, 64);
  assert.match(r.stderr, /golem row/);
});

const labeledManual = (base: string, files: Record<string, string>, entries: string[]) => {
  const folder = join(base, "tett23", "golem", "v1", "manual");
  mkdirSync(folder, { recursive: true });
  const manifest = join(folder, "manifest.toml");
  writeFileSync(manifest, `chapters = [${entries.map((entry) => JSON.stringify(entry)).join(",\n")}] # manual\n`);
  for (const [name, body] of Object.entries(files)) {
    const file = join(folder, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
  }
  return `manual-manifest tett23/golem ${sha256(manifest)}\n`;
};

test("ADR 0121 I6: the pinned manual is selected by label after moving and renaming a chapter", () => {
  const base = mkdtempSync(join(tmpdir(), "aleph-base-"));
  const raw = mkdtempSync(join(tmpdir(), "aleph-raw-"));
  const wanted = "@nonumber\n@label app-emet\n# Emet\n";
  const digest = createHash("sha256").update(wanted).digest("hex");
  const manifest = labeledManual(raw, {
    "moved/other-name.gm": wanted,
    "first.gm": "@label another\n# First\n```text\n```not-a-closing-fence\n@label app-emet\n# Not a manual heading\n```\n",
    "unlisted.gm": "@label app-emet\n# Unlisted\n",
  }, ["first.gm", "moved/other-name.gm"]);
  const result = run(release(base, "golem", "v1", "golem-1") + manifest + `manual-label app-emet ${digest} 03-emet.gm\n`, base, { raw });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(result.res, "manual", "labels", "app-emet.gm"), "utf8"), wanted);
  assert.equal(readFileSync(join(result.res, "manual", "03-emet.gm"), "utf8"), wanted);
});

test("ADR 0121 I6: an absent or duplicate label aborts the entire bundle with its name", () => {
  for (const multiplicity of [0, 2]) {
    const base = mkdtempSync(join(tmpdir(), "aleph-base-"));
    const raw = mkdtempSync(join(tmpdir(), "aleph-raw-"));
    const names = ["a.gm", "b.gm"];
    const body = `@label ${multiplicity ? "app-emet" : "another"}\n# Testing\n`;
    const manifest = labeledManual(raw, Object.fromEntries(names.map((name) => [name, body])), names);
    const result = run(release(base, "golem", "v1", "golem-1") + manifest + `manual-label app-emet ${"0".repeat(64)}\n`, base, { raw });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /app-emet.*(?:missing|multiple)/);
    assert.ok(!existsSync(join(result.res, "golem")));
  }
});

test("ADR 0121 I6: both the chapter map and selected text must match their pins", () => {
  const base = mkdtempSync(join(tmpdir(), "aleph-base-"));
  const raw = mkdtempSync(join(tmpdir(), "aleph-raw-"));
  const manifest = labeledManual(raw, { "x.gm": "@label app-emet\n# Emet\n" }, ["x.gm"]);
  const releaseRow = release(base, "golem", "v1", "golem-1");
  const labelRow = `manual-label app-emet ${"0".repeat(64)}\n`;
  assert.match(run(releaseRow + manifest + labelRow, base, { raw }).stderr, /app-emet.*does not match its SHA-256/);
  assert.match(run(releaseRow + manifest.replace(/[a-f0-9]{64}/, "0".repeat(64)) + labelRow, base, { raw }).stderr, /manifest\.toml.*does not match its SHA-256/);
});

test("a file that tools.versions lists but the llama.cpp archive lacks stops the script", () => {
  const s = fullSet();
  const row = llama(s.github, "b8", "llama-8").replace("LICENSE", "libmissing.dylib LICENSE");
  const r = run(row, s.base, s);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no libmissing\.dylib in llama-b8-bin-test\.tar\.gz/);
  assert.ok(!existsSync(join(r.res, "llama.cpp")));
});

test("bundling again replaces the llama.cpp and manual directories, not leaving old files", () => {
  const s = fullSet();
  const res = join(mkdtempSync(join(tmpdir(), "aleph-res-")), "resources");
  mkdirSync(join(res, "llama.cpp"), { recursive: true });
  mkdirSync(join(res, "manual"), { recursive: true });
  writeFileSync(join(res, "llama.cpp", "libold.dylib"), "old\n");
  writeFileSync(join(res, "manual", "99-old.gm"), "old\n");
  const r = run(s.head + s.chapters, s.base, { ...s, res });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(res, "llama.cpp", "llama-server")));
  assert.ok(!existsSync(join(res, "llama.cpp", "libold.dylib")));
  assert.ok(!existsSync(join(res, "manual", "99-old.gm")));
});

/** A fake model file under `hf` (as huggingface.co) at `<repo>/resolve/<revision>/<file>`. */
const model = (hf: string, file: string, body: string, tamper = false) => {
  const repo = "test/model-GGUF";
  const revision = "0123456789abcdef0123456789abcdef01234567";
  const dir = join(hf, repo, "resolve", revision);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), body);
  return `model ${file} ${repo} ${revision} ${tamper ? "0".repeat(64) : sha256(join(dir, file))}\n`;
};

test("ADR 0298 I1: bundle-tools.sh does not bundle models into resources/models/ while bundling llama.cpp/llama-server", () => {
  const s = fullSet();
  const hf = mkdtempSync(join(tmpdir(), "aleph-hf-"));
  const res = join(mkdtempSync(join(tmpdir(), "aleph-res-")), "resources");
  mkdirSync(join(res, "models"), { recursive: true });
  writeFileSync(join(res, "models", "Stale-Q4_K_M.gguf"), "stale\n");
  const v = s.head + model(hf, "Fake-Q4_K_M.gguf", "weights\n");
  const dir = mkdtempSync(join(tmpdir(), "aleph-bundle-"));
  writeFileSync(join(dir, "tools.versions"), v);
  const env = {
    ...process.env,
    ALEPH_RELEASES_URL: `file://${s.base}`,
    ALEPH_GITHUB_URL: `file://${s.github}`,
    ALEPH_RAW_URL: `file://${s.raw}`,
    // a fetch from here would fail if bundle-tools tried to download the model
    ALEPH_HF_URL: "file:///nonexistent",
  };
  const r = spawnSync("sh", [script, join(dir, "tools.versions"), res], { env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(res, "llama.cpp", "llama-server")));
  assert.ok(!existsSync(join(res, "models", "Fake-Q4_K_M.gguf")));
  assert.ok(!existsSync(join(res, "models", "Stale-Q4_K_M.gguf")));
  assert.ok(!existsSync(join(res, "models")));
  assert.match(r.stdout, /skipped model Fake-Q4_K_M\.gguf/);
});

// ADR 0081, ADR 0298, ADR 0312
test("the model row of tools.versions is the default model of the list", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const rows = readFileSync(join(root, "tools.versions"), "utf8")
    .split("\n")
    .filter((l) => l.startsWith("model "))
    .map((l) => l.split(/\s+/));
  const list = JSON.parse(readFileSync(join(root, "bench", "assistant", "models.json"), "utf8")) as {
    models: {
      id: string;
      repo: string;
      revision: string;
      file: string;
      size: number;
      sha256: string;
      files?: { file: string; size: number; sha256: string }[];
      default: boolean;
      recommended?: boolean;
    }[];
  };
  const d = list.models.filter((m) => m.default);
  assert.equal(d.length, 1);
  assert.equal(d[0].id, "qwen3.5-4b");
  const expected = list.models
    .filter((m) => m.default || m.recommended)
    .flatMap((m) =>
      (m.files && m.files.length > 0 ? m.files : [{ file: m.file, size: m.size, sha256: m.sha256 }]).map((s) => [
        "model",
        s.file,
        m.repo,
        m.revision,
        s.sha256,
      ]),
    );
  assert.equal(rows.length, 7);
  assert.deepEqual(
    rows.map((r) => r.join(" ")).sort(),
    expected.map((r) => r.join(" ")).sort(),
  );
});
