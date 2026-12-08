#!/bin/sh
# Tests of scripts/ci-changes.sh (docs/adr/0080 I4, docs/adr/0210): a list of
# changed files that cannot be made never gives docs only.
# Runs with the BSD tools of macOS and the GNU tools of Linux.
set -u

here=$(cd "$(dirname "$0")" && pwd)
script=$here/ci-changes.sh
work=$(mktemp -d "${TMPDIR:-/tmp}/ci-changes.XXXXXX")
trap 'rm -rf "$work"' EXIT
failures=0
cases=0

# A repository with a base that has scripts/docs-only.sh, a docs change after
# it, a code change after that, and a base without the script.
repo=$work/repo
mkdir -p "$repo/scripts" "$repo/docs/adr"
g() { git -C "$repo" -c user.name=test -c user.email=test@example.invalid -c commit.gpgsign=false "$@"; }
g init -q
cp "$here/docs-only.sh" "$repo/scripts/docs-only.sh"
echo app > "$repo/app.ts"
g add -A && g commit -q -m base
base=$(g rev-parse HEAD)
echo adr > "$repo/docs/adr/0001-x.md"
g add -A && g commit -q -m docs
docs=$(g rev-parse HEAD)
echo changed > "$repo/app.ts"
g add -A && g commit -q -m code
code=$(g rev-parse HEAD)
g rm -q scripts/docs-only.sh && g commit -q -m "no check"
bare=$(g rev-parse HEAD)
echo adr2 > "$repo/docs/adr/0002-y.md"
g add -A && g commit -q -m "docs after a base without the check"
after_bare=$(g rev-parse HEAD)

# check <name> <expected> <directory> <event> <base> <head>
check() {
  cases=$((cases + 1))
  out=$work/output
  : > "$out"
  printed=$(cd "$3" && GITHUB_OUTPUT=$out sh "$script" "$4" "$5" "$6")
  status=$?
  said=$(printf '%s\n' "$printed" | sed -n 's/^docs-only: //p')
  written=$(sed -n 's/^docs-only=//p' "$out")
  if [ "$status" -ne 0 ] || [ "$said" != "$2" ] || [ "$written" != "$2" ]; then
    echo "FAIL: $1: expected $2, printed '$said', wrote '$written', exit $status"
    failures=$((failures + 1))
  fi
}

zeros=0000000000000000000000000000000000000000
missing=1111111111111111111111111111111111111111

check "ADR 0080 I1: a docs change after a base with the check is docs only" true "$repo" push "$base" "$docs"
check "ADR 0080 I1: a docs change of a pull request is docs only" true "$repo" pull_request "$base" "$docs"
check "ADR 0080 I1, I2: a code change is not docs only" false "$repo" push "$docs" "$code"
check "ADR 0080 I4: a base not in the repository is not docs only" false "$repo" push "$missing" "$docs"
check "ADR 0080 I4: a head not in the repository is not docs only" false "$repo" pull_request "$base" "$missing"
check "ADR 0080 I4: a base of zeros (a new branch) is not docs only" false "$repo" push "$zeros" "$docs"
check "ADR 0080 I4: no base is not docs only" false "$repo" push "" "$docs"
check "ADR 0080 I4: no head is not docs only" false "$repo" push "$base" ""
check "ADR 0080 I4: outside a repository git diff fails, and it is not docs only" false "$work" push "$base" "$docs"
check "ADR 0080 I4: a base without scripts/docs-only.sh is not docs only" false "$repo" push "$bare" "$after_bare"

echo "$cases cases, $failures failures"
[ "$failures" -eq 0 ]
