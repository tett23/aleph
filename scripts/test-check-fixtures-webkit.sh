#!/bin/sh
# Tests of scripts/check-fixtures-webkit.sh (docs/adr/0211 I3, I4): small pages that report
# success, report a failure, or report nothing, in a temporary directory. Needs macOS, swiftc and
# the npm packages (Vite), so it runs in the checks-macos job of CI.
set -u
root=$(cd "$(dirname "$0")/.." && pwd)
# Inside the repository: Vite does not emit a page from outside its root.
work=$(mktemp -d "$root/.check-fixtures-test.XXXXXX")
trap 'rm -rf "$work"' EXIT HUP INT TERM
failures=0
cases=0

# page <dir> <name> <body of the module>
page() {
  mkdir -p "$1"
  printf '<!doctype html>\n<meta charset="utf-8">\n<script type="module" src="./%s.ts"></script>\n' "$2" > "$1/$2.html"
  printf '%s\n' "$3" > "$1/$2.ts"
}
report='const report = (r: object) => (window as unknown as { webkit: { messageHandlers: { report: { postMessage(s: string): void } } } }).webkit.messageHandlers.report.postMessage(JSON.stringify(r));'
pass="$report
report({ ok: true, checks: [\"ADR 0001 I1: x\"] });"
fail="$report
report({ ok: false, checks: [], error: \"ADR 0001 I1: x\" });"
silent='const name = "ADR 0001 I1: x";
void name;'

page "$work/pass" pass "$pass"
page "$work/fail" pass "$pass"
page "$work/fail" fail "$fail"
page "$work/silent" pass "$pass"
page "$work/silent" silent "$silent"

# expect <name> <expected: zero|nonzero> <directory> <line the output must have>
expect() {
  cases=$((cases + 1))
  sh "$root/scripts/check-fixtures-webkit.sh" "$3" > "$work/out" 2>&1
  status=$?
  got=zero
  [ "$status" -eq 0 ] || got=nonzero
  if [ "$got" != "$2" ] || ! grep -F -x -- "$4" "$work/out" > /dev/null; then
    echo "FAIL: $1: expected a $2 exit code and the line '$4', got $status"
    sed 's/^/  | /' "$work/out" | tail -20
    failures=$((failures + 1))
  fi
}

expect "ADR 0211 I3: a page that reports a failure fails the run" nonzero "$work/fail" \
  "FAIL (1): $work/fail/fail.html"
expect "ADR 0211 I3: a page that reports nothing (time-out) fails the run" nonzero "$work/silent" \
  "FAIL (2): $work/silent/silent.html"
expect "ADR 0211 I4: pages that all succeed pass the run" zero "$work/pass" "1 passed"

echo "$cases cases, $failures failures"
[ "$failures" -eq 0 ]
