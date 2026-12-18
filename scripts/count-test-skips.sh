#!/bin/sh
# Counts skipped tests across node --test (app/, bench/, scripts/) and
# canvas-engine cargo test (docs/adr/0297). Prints only the integer sum.
set -eu

cd "$(dirname "$0")/.."

if [ ! -f app/editor/canvas-trial/engine.wasm ]; then
  sh scripts/build-canvas.sh >&2
fi

node_out=$(mktemp "${TMPDIR:-/tmp}/count-test-skips-node.XXXXXX")
cargo_out=$(mktemp "${TMPDIR:-/tmp}/count-test-skips-cargo.XXXXXX")
shem_dir=""
trap 'rm -f "$node_out" "$cargo_out"; [ -n "$shem_dir" ] && rm -rf "$shem_dir"' EXIT

if [ -z "${ALEPH_TEST_SHEM_WASM:-}" ] && [ ! -f src-tauri/resources/shem.wasm ] && [ -f tools.versions ]; then
  shem_dir=$(mktemp -d "${TMPDIR:-/tmp}/count-test-skips-shem.XXXXXX")
  grep '^shem ' tools.versions > "$shem_dir/versions"
  sh scripts/bundle-tools.sh "$shem_dir/versions" "$shem_dir/resources" >&2
  ALEPH_TEST_SHEM_WASM="$shem_dir/resources/shem.wasm"
  export ALEPH_TEST_SHEM_WASM
fi

search_dirs=""
for dir in app bench scripts; do
  [ -d "$dir" ] && search_dirs="$search_dirs $dir"
done
if [ -z "$search_dirs" ]; then
  echo "count-test-skips: no test directories found" >&2
  exit 1
fi

# shellcheck disable=SC2086
test_files=$(find $search_dirs -type f \( -name '*.test.ts' -o -name '*.test.mjs' \) | sort)
if [ -z "$test_files" ]; then
  echo "count-test-skips: no test files found" >&2
  exit 1
fi

# shellcheck disable=SC2086
if ! node --test --test-reporter=tap $test_files >"$node_out" 2>&1; then
  cat "$node_out" >&2
  exit 1
fi

node_skipped=$(awk '
  /^# skipped [0-9]+[[:space:]]*$/ { val = $3; found = 1 }
  END { if (found) print val }
' "$node_out")
if [ -z "$node_skipped" ]; then
  echo "count-test-skips: failed to parse node --test skipped count" >&2
  cat "$node_out" >&2
  exit 1
fi

if ! cargo test --manifest-path canvas-engine/Cargo.toml --locked >"$cargo_out" 2>&1; then
  cat "$cargo_out" >&2
  exit 1
fi

cargo_ignored=$(awk '
  /^test result: / {
    for (i = 2; i <= NF; i++) {
      if ($i ~ /^ignored;?$/ && $(i - 1) ~ /^[0-9]+$/) {
        sum += $(i - 1) + 0
        found = 1
      }
    }
  }
  END { if (found) print sum }
' "$cargo_out")
if [ -z "$cargo_ignored" ]; then
  echo "count-test-skips: failed to parse cargo test ignored count" >&2
  cat "$cargo_out" >&2
  exit 1
fi

printf '%d\n' "$((node_skipped + cargo_ignored))"
