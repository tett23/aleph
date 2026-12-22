// The code of one operating system stays in src-tauri/src/platform/ (docs/adr/0336).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

const root = join(import.meta.dirname, "..");
const list = "scripts/check-platform-boundary.allow";

/** Runs a script of scripts/ on a directory that holds only the given files. */
const runOn = (script: string, files: Record<string, string>, ...args: string[]) => {
  const dir = mkdtempSync(join(tmpdir(), "platform-boundary-"));
  try {
    mkdirSync(join(dir, "src-tauri/src"), { recursive: true });
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    const run = spawnSync("sh", [join(root, "scripts", script), dir, ...args.map((path) => join(dir, path))], { encoding: "utf8" });
    return { status: run.status, stdout: run.stdout, stderr: run.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
const check = (files: Record<string, string>, ...args: string[]) => runOn("check-platform-boundary.sh", files, ...args);

const UNIX = "use std::os::unix::fs::PermissionsExt;\n";

test("ADR 0336 I1: every form of code of one operating system fails outside platform/", () => {
  const sources = [
    UNIX,
    "use std::os::fd::AsRawFd;\n",
    "fn f() { std::os::windows::fs::symlink_file(a, b); }\n",
    "use std::{fs, os::unix::fs::MetadataExt};\n",
    "use std::os::{raw::c_int, unix::fs::MetadataExt};\n",
    "const A: i32 = libc::O_NOFOLLOW;\n",
    "use windows_sys::Win32::Foundation::HANDLE;\n",
    'extern "C" {\n    fn kill(pid: i32, signal: i32) -> i32;\n}\n',
    'extern "system" fn f() {}\n',
  ];
  for (const source of sources) {
    const run = check({ "src-tauri/src/a/b.rs": source });
    assert.equal(run.status, 1, source);
    assert.match(run.stderr, /src-tauri\/src\/a\/b\.rs/, source);
  }
});

test("ADR 0336 I1: platform/, listed files and code of no operating system pass", () => {
  const cases: Record<string, string>[] = [
    {},
    { "src-tauri/src/platform/mod.rs": UNIX, "src-tauri/src/platform/relative/unix.rs": UNIX },
    { "src-tauri/src/a.rs": UNIX, [list]: "# a reason\nsrc-tauri/src/a.rs # another\n\n" },
    { "src-tauri/src/a.rs": 'use std::os::raw::c_int;\nuse crate::platform;\nfn mylibc() {}\nmylibc::f();\nextern crate std;\n' },
  ];
  for (const files of cases) {
    const run = check(files);
    assert.equal(run.status, 0, `${JSON.stringify(files)}: ${run.stderr}`);
  }
});

test("ADR 0336 I1: only the folder platform/ itself is free", () => {
  const run = check({ "src-tauri/src/platform.rs": UNIX, "src-tauri/src/a/platform/b.rs": UNIX, "src-tauri/src/platform_x.rs": UNIX });
  assert.equal(run.status, 1);
  assert.deepEqual(run.stderr.match(/src-tauri\/src\/\S+\.rs/g), [
    "src-tauri/src/a/platform/b.rs",
    "src-tauri/src/platform.rs",
    "src-tauri/src/platform_x.rs",
  ]);
});

test("ADR 0336 I1: a listed file that is gone or needs no entry fails", () => {
  for (const files of [{ "src-tauri/src/a.rs": "fn f() {}\n" }, {}] as Record<string, string>[]) {
    const run = check({ ...files, [list]: "src-tauri/src/a.rs\n" });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /remove from .*\n {2}src-tauri\/src\/a\.rs\n/);
  }
});

test("ADR 0336 I1: the list loses entries but gains none against its base", () => {
  const files = { "src-tauri/src/a.rs": UNIX, [list]: "src-tauri/src/a.rs\n" };
  assert.equal(check({ ...files, base: "src-tauri/src/a.rs\nsrc-tauri/src/b.rs\n" }, "base").status, 0);
  const run = check({ ...files, base: "src-tauri/src/b.rs\n" }, "base");
  assert.equal(run.status, 1);
  assert.match(run.stderr, /only shrinks .*\n {2}src-tauri\/src\/a\.rs\n/);
});

test("ADR 0336 I1: the repository keeps the boundary, and CI checks it against the base commit", () => {
  const run = spawnSync("sh", [join(root, "scripts/check-platform-boundary.sh")], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  assert.match(ci, /^ +sh scripts\/check-platform-boundary\.sh \. "\$base"$/m);
});

// ADR 0336
test("count-windows-pending counts the marks and the refusals, not their definition or prose", () => {
  const count = (files: Record<string, string>) => {
    const run = runOn("count-windows-pending.sh", files);
    assert.equal(run.status, 0, run.stderr);
    return run.stdout;
  };
  // apart, so that scripts/check-test-names.sh does not read the mark as a name
  const mark = ["// windows-pending: ADR", "0336 links"].join(" ");
  assert.equal(count({}), "0\n");
  assert.equal(
    count({
      "src-tauri/src/platform/mod.rs": "pub fn unsupported(feature: &str) {}\n/// platform::unsupported(\"x\")\n",
      "src-tauri/src/platform/windows.rs": 'fn f() { super::unsupported("a"); }\nfn g() { super::super::unsupported("b"); }\n',
      "src-tauri/src/a.rs":
        `    ${mark}\n` +
        '    #[cfg(unix)]\n    #[test]\n    fn t() {}\n// unix-only: modes\n// a windows-pending: test\nfn f() { crate::platform::unsupported("c"); platform::unsupported("d"); }\n',
    }),
    "5\n",
  );
});
