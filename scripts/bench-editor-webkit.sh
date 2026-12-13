#!/bin/sh
# Compare the production Canvas and prototype editor (ADR 0260). Print JSON only.
set -eu
cd "$(dirname "$0")/.."
scratch=$(mktemp -d "${TMPDIR:-/tmp}/aleph-editor-bench.XXXXXX")
trap 'rm -rf "$scratch"' EXIT HUP INT TERM

# CI checks out the tested source SHA. Locally, allow an explicit label for scratch builds.
export ALEPH_EDITOR_BENCH_COMMIT="${ALEPH_EDITOR_BENCH_COMMIT:-$(git rev-parse HEAD)}"
export ALEPH_EDITOR_BENCH_RUNNER="${ALEPH_EDITOR_BENCH_RUNNER:-local}"
export ALEPH_EDITOR_BENCH_PLATFORM="$(uname -sm)"
if ! sh scripts/check-diff-hover-webkit.sh bench/editor/webkit.html > "$scratch/probe.log"; then
  cat "$scratch/probe.log" >&2
  exit 1
fi
tail -n 1 "$scratch/probe.log"
