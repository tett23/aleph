#!/bin/sh
# Counts what Aleph on Windows still lacks (docs/adr/0336): the tests marked
#   // windows-pending: ADR 0336 <reason>
# and the calls of platform::unsupported( (super::unsupported( inside
# platform/) in the Rust sources. Prints only the sum.
#
#   sh scripts/count-windows-pending.sh [ROOT]
#
# ROOT defaults to the repository. Runs with the BSD tools of macOS and the GNU
# tools of Linux.
set -eu

root=${1:-$(cd "$(dirname "$0")/.." && pwd)}
cd "$root"
[ -d src-tauri/src ] || { echo "no src-tauri/src in $root" >&2; exit 2; }

find src-tauri/src -type f -name '*.rs' -exec cat {} + | awk '
  /^[[:space:]]*\/\/ windows-pending: / { count++; next }
  /^[[:space:]]*\/\// { next }
  { count += gsub(/(platform|super)::unsupported\(/, "") }
  END { print count + 0 }
'
