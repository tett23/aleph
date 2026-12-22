import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runExecutable } from "./run-executable.ts";

const script = fileURLToPath(new URL("./check-golem-specimen.sh", import.meta.url));
const fixture = (t: { after: (cleanup: () => void) => void }, supportsIvs: boolean) => {
  const directory = mkdtempSync(join(tmpdir(), "aleph-golem-specimen-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const tag = "v0.1.0-test";
  const archiveRoot = `golem-${tag}-aarch64-macos`;
  const release = join(directory, "golem", "releases", "download", tag);
  const bin = join(directory, archiveRoot, "golem");
  mkdirSync(release, { recursive: true });
  mkdirSync(join(directory, archiveRoot));
  writeFileSync(join(directory, archiveRoot, "LICENSE"), "Test fixture\n");
  writeFileSync(join(directory, "outside.txt"), "private sentinel\n");
  writeFileSync(bin, `#!/bin/sh
set -eu
case "$1" in
  --version) printf '%s\\n' 'golem 0.1.0-test' ;;
  --read) cat "$2" ;;
  build)
    [ "$*" = "build --target text --format json" ]
    if grep -F '[ivs' chapters/01.gm >/dev/null; then
      grep -F '葛󠄀' chapters/01.gm >/dev/null
      grep -F '[cid' chapters/01.gm >/dev/null
      grep -F '[ot-features' chapters/01.gm >/dev/null
      grep -F '[font-axes' chapters/01.gm >/dev/null
      if [ "${supportsIvs}" = false ]; then
        printf '%s\\n' '[{"code":"G02022","message":"unknown command: ivs"}]' >&2
        exit 1
      fi
    fi
    mkdir -p build/text
    printf '%s\\n' 'rendered fixture' > build/text/specimen.txt
    printf '%s\\n' '[]'
    ;;
  *) exit 64 ;;
esac
`, { mode: 0o755 });
  const archive = `${archiveRoot}.tar.gz`;
  const archivePath = join(release, archive);
  execFileSync("tar", ["-czf", archivePath, "-C", directory, archiveRoot]);
  const digest = createHash("sha256").update(readFileSync(archivePath)).digest("hex");
  writeFileSync(join(release, "SHA256SUMS"), `${digest}  ${archive}\n`);
  const versions = join(directory, "tools.versions");
  writeFileSync(versions, `golem ${tag} golem-{tag}-aarch64-macos.tar.gz ${digest}\n`);
  const report = join(directory, "report");
  const run = () => spawnSync("sh", [script, report, versions], {
    env: { ...process.env, ALEPH_RELEASES_URL: pathToFileURL(directory).href },
    encoding: "utf8",
  });
  return { run, read: (file: string) => readFileSync(join(report, file), "utf8"), bin, directory, versions };
};

test("ADR 0267 I1: an unknown ivs prevents the bundled command from qualifying", (t) => {
  const f = fixture(t, false);
  const result = f.run();
  assert.equal(result.status, 1, result.stderr);
  assert.equal(f.read("plain.exit").trim(), "0");
  assert.equal(f.read("font-controls.exit").trim(), "1");
  assert.match(f.read("font-controls.stderr"), /G02022/);
  assert.match(f.read("summary.txt"), /^isolated-rendering=unverified$/m);
});

test("ADR 0267 I1: recognized font directives do not qualify an unrestricted binary", (t) => {
  const f = fixture(t, true);
  assert.equal(runExecutable(f.bin, "--read", join(f.directory, "outside.txt")), "private sentinel\n");
  const result = f.run();
  assert.equal(result.status, 1, result.stderr);
  assert.equal(f.read("font-controls.exit").trim(), "0");
  assert.equal(f.read("font-controls-text/specimen.txt"), "rendered fixture\n");
  assert.match(f.read("summary.txt"), /^isolated-rendering=unverified$/m);
});

test("ADR 0267 A1: the archive must match the pin before any command runs", (t) => {
  const f = fixture(t, true);
  writeFileSync(f.versions, readFileSync(f.versions, "utf8").replace(/[0-9a-f]{64}/, "0".repeat(64)));
  const result = f.run();
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /does not match its SHA-256 in tools.versions/);
  assert.throws(() => f.read("golem.version"));
});
