#!/bin/sh
# Tests of scripts/dev-canvas.sh --print-config (docs/adr/0126 I2, docs/adr/0210):
# the development trial writes its settings and caches inside its own profile.
# Needs node. Runs with the BSD tools of macOS and the GNU tools of Linux.
set -u

here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/dev-canvas-test.XXXXXX")
trap 'rm -rf "$work"' EXIT
failures=0
cases=0

# check <name> <command…>: the command succeeds
check() {
  name=$1
  shift
  cases=$((cases + 1))
  if ! "$@"; then
    echo "FAIL: $name"
    failures=$((failures + 1))
  fi
}

TMPDIR=$work sh "$here/dev-canvas.sh" --print-config > "$work/tauri.json" 2> "$work/err"
status=$?
profile=$(sed -n 's/^Aleph Canvas Dev profile: //p' "$work/err")

check "ADR 0126 I2: --print-config ends without starting the app" test "$status" -eq 0
check "ADR 0126 I2: --print-config names a profile that exists" test -n "$profile" -a -d "$profile"

# Every path of the settings, and every directory of appDirectoriesOverride, is
# under the profile; config, data, localData, cache and log are all overridden.
paths_under_profile() {
  node --input-type=module - "$work/tauri.json" "$profile" <<'JS'
import fs from "node:fs";
const [file, profile] = process.argv.slice(2);
const tauri = JSON.parse(fs.readFileSync(file, "utf8"));
const dirs = tauri.app?.appDirectoriesOverride ?? {};
const want = ["config", "data", "localData", "cache", "log"];
const missing = want.filter(name => typeof dirs[name] !== "string");
const paths = [];
const walk = value => {
  if (typeof value === "string" && value.startsWith("/")) paths.push(value);
  else if (value && typeof value === "object") Object.values(value).forEach(walk);
};
walk(tauri);
const outside = paths.filter(path => !path.startsWith(profile + "/"));
if (missing.length || outside.length || !paths.length) {
  console.error({ missing, outside });
  process.exit(1);
}
JS
}
check "ADR 0126 I2: the settings, caches, data and logs go under the profile" paths_under_profile

# Writes nothing but the empty profile
check "ADR 0126 I2: --print-config writes nothing into the profile" test -z "$(ls -A "$profile" 2>/dev/null)"

# Another run takes another profile
TMPDIR=$work sh "$here/dev-canvas.sh" --print-config > /dev/null 2> "$work/err2"
other=$(sed -n 's/^Aleph Canvas Dev profile: //p' "$work/err2")
check "ADR 0126 I2: each run takes a new profile" test -n "$other" -a "$other" != "$profile"

check "ADR 0126 I2: an unknown argument starts nothing" sh -c "! TMPDIR='$work' sh '$here/dev-canvas.sh' --start-now 2>/dev/null"

echo "$cases cases, $failures failures"
[ "$failures" -eq 0 ]
