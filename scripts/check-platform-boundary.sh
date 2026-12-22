#!/bin/sh
# Checks that the code that depends on the operating system stays in
# src-tauri/src/platform/ (docs/adr/0336 I1).
#
#   sh scripts/check-platform-boundary.sh [ROOT] [BASE_LIST]
#
# ROOT defaults to the repository. The script fails when
#   - a Rust source of ROOT/src-tauri/src outside platform/ contains
#     std::os::unix, std::os::fd, std::os::windows, libc::, windows_sys::,
#     extern "C" or extern "system", and ROOT/scripts/check-platform-boundary.allow
#     does not list it,
#   - the list names a file that is gone or contains none of them any more, or
#   - BASE_LIST, the list of the commit that a change starts from, is given and
#     does not have an entry of the list: the list only shrinks.
# Exits 1 when it finds one, 0 otherwise. Runs with the BSD tools of macOS and
# the GNU tools of Linux.
set -u

root=${1:-$(cd "$(dirname "$0")/.." && pwd)}
base=${2:-}
cd "$root" || exit 2
[ -d src-tauri/src ] || { echo "no src-tauri/src in $root" >&2; exit 2; }

work=$(mktemp -d "${TMPDIR:-/tmp}/check-platform-boundary.XXXXXX") || exit 2
trap 'rm -rf "$work"' EXIT

# The entries of a list, without comments and empty lines
entries() {
  sed 's/#.*//; s/[[:space:]]*$//; /^$/d' "$1" | LC_ALL=C sort -u
}

# A grouped import (std::{os::unix::…}, std::os::{unix::…}) counts as well.
words='(^|[^A-Za-z0-9_])(os::(unix|fd|windows)|std::os::\{|libc::|windows_sys::)|extern[[:space:]]+"(C|system)"'
find src-tauri/src -path src-tauri/src/platform -prune -o -type f -name '*.rs' \
  -exec grep -lE "$words" {} + | LC_ALL=C sort > "$work/found"

if [ -f scripts/check-platform-boundary.allow ]; then
  entries scripts/check-platform-boundary.allow > "$work/allowed"
else
  : > "$work/allowed"
fi

status=0
# report <message> <file of names>
report() {
  [ -s "$2" ] || return 0
  echo "$1" >&2
  sed 's/^/  /' "$2" >&2
  status=1
}

LC_ALL=C comm -23 "$work/found" "$work/allowed" > "$work/outside"
report "code of one operating system outside src-tauri/src/platform/ (docs/adr/0336); move it there:" "$work/outside"
LC_ALL=C comm -13 "$work/found" "$work/allowed" > "$work/stale"
report "remove from scripts/check-platform-boundary.allow what no longer needs it:" "$work/stale"
if [ -n "$base" ]; then
  entries "$base" > "$work/base" || exit 2
  LC_ALL=C comm -13 "$work/base" "$work/allowed" > "$work/added"
  report "scripts/check-platform-boundary.allow only shrinks (docs/adr/0336); added:" "$work/added"
fi
exit $status
