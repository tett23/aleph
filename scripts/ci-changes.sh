#!/bin/sh
# Whether a change touches documentation only (docs/adr/0080), for the changes
# job of CI. The job reads this script from the base commit (docs/adr/0207).
#
#   sh scripts/ci-changes.sh EVENT BASE_SHA HEAD_SHA
#
# Lists the files changed from BASE_SHA to HEAD_SHA (BASE...HEAD for a
# pull_request, BASE..HEAD otherwise), gives them to scripts/docs-only.sh of
# BASE_SHA, and prints "changed: FILE" for each and "docs-only: true|false".
# When GITHUB_OUTPUT is set, appends docs-only=true|false to it.
# The answer is false when the list cannot be made (no base, a base of zeros,
# a failing git diff), when the base has no scripts/docs-only.sh, and when
# docs-only.sh gives anything but true (docs/adr/0080 I4). Always exits 0.
# Runs with the BSD tools of macOS and the GNU tools of Linux.
set -u

event=${1:-}
base=${2:-}
head=${3:-}
case "$base" in ''|*[!0]*) ;; *) base= ;; esac
if [ "$event" = pull_request ]; then range="$base...$head"; else range="$base..$head"; fi

files=
only=false
check=$(mktemp "${TMPDIR:-/tmp}/docs-only.XXXXXX")
trap 'rm -f "$check"' EXIT
if [ -n "$base" ] && [ -n "$head" ] && files=$(git diff --name-only "$range" 2>/dev/null) &&
  git show "$base:scripts/docs-only.sh" > "$check" 2>/dev/null; then
  only=$(printf '%s\n' "$files" | sh "$check")
  [ "$only" = true ] || only=false
fi

[ -n "$files" ] && printf '%s\n' "$files" | sed 's/^/changed: /'
echo "docs-only: $only"
if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "docs-only=$only" >> "$GITHUB_OUTPUT"; fi
exit 0
