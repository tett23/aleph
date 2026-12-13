#!/bin/sh
# Checks that a production build of the frontend carries the Canvas editor
# (docs/adr/0139 I1): the Canvas engine's Wasm and a script that loads it. The
# setting that switched the editor is gone with the regular editor (docs/adr/0236).
#
#   sh scripts/check-production-build.sh [DIST]
#
# Run after `npm run build`. DIST defaults to dist/ of the repository.
# Exits 1 when a check fails. Runs with the BSD tools of macOS and the GNU
# tools of Linux.
set -u

dist=${1:-$(cd "$(dirname "$0")/.." && pwd)/dist}
failures=0
cases=0

# check <name> <command…>: the command succeeds
check() {
  name=$1
  shift
  cases=$((cases + 1))
  if ! "$@" > /dev/null 2>&1; then
    echo "FAIL: $name"
    failures=$((failures + 1))
  fi
}

wasm=$(find "$dist" -type f -name '*.wasm' 2>/dev/null | sort | head -n 1)
scripts() { find "$dist" -type f -name '*.js' 2>/dev/null; }
# a script of the build that holds <text>
holds() { scripts | while IFS= read -r f; do if grep -F -q -- "$1" "$f"; then echo "$f"; break; fi; done | grep . ; }

check "ADR 0139 I1: the build has the Canvas engine's Wasm" test -n "$wasm" -a -s "$wasm"
check "ADR 0139 I1: a script of the build loads the Wasm" holds "$(basename "${wasm:-none.wasm}")"

omits_font_acceptance() {
  [ -z "$(find "$dist" -type f -name "*font-acceptance*")" ] && ! holds "__aleph_font_acceptance_panel.js"
}
check "ADR 0270 I2: the distribution omits the font acceptance fixture" omits_font_acceptance

echo "$cases cases, $failures failures"
[ "$failures" -eq 0 ]
