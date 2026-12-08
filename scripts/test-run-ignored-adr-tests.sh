#!/bin/sh
# Tests of how scripts/run-ignored-adr-tests.sh counts the tests a stage ran (docs/adr/0211 I5).
# The last case builds the Rust test executable, so the test runs in the checks-macos job of CI.
set -u
root=$(cd "$(dirname "$0")/.." && pwd)
script="$root/scripts/run-ignored-adr-tests.sh"
failures=0
cases=0

# expect <name> <expected: zero|nonzero> <command>...
expect() {
  name=$1
  want=$2
  shift 2
  cases=$((cases + 1))
  out=$("$@" 2>&1)
  status=$?
  got=zero
  [ "$status" -eq 0 ] || got=nonzero
  if [ "$got" != "$want" ]; then
    echo "FAIL: $name: expected a $want exit code, got $status"
    printf '%s\n' "$out" | sed 's/^/  | /' | tail -20
    failures=$((failures + 1))
  fi
}

ok1='test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s'
ok0='test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 900 filtered out; finished in 0.00s'

expect "ADR 0211 I5: a result of one passed test passes the stage" zero \
  sh "$script" --stage one printf '%s\n' "$ok1"
expect "ADR 0211 I5: a result of no test fails the stage" nonzero \
  sh "$script" --stage none printf '%s\n' "$ok0"
expect "ADR 0211 I5: a stage of two runs fails when one of them ran no test" nonzero \
  sh "$script" --stage mixed printf '%s\n%s\n' "$ok1" "$ok0"
expect "ADR 0211 I5: output without a result fails the stage" nonzero \
  sh "$script" --stage silent true
expect "ADR 0211 I5: a failing command fails the stage" nonzero \
  sh "$script" --stage failing sh -c "printf '%s\n' '$ok1'; exit 101"

binary=$(sh "$script" --binary)
if [ -x "$binary" ]; then
  expect "ADR 0211 I5: a name that no test has, with --exact, fails the stage" nonzero \
    sh "$script" --stage missing "$binary" project_init::tests::adr0101_no_such_test --ignored --exact
else
  cases=$((cases + 1))
  echo "FAIL: ADR 0211 I5: no test executable to run ('$binary')"
  failures=$((failures + 1))
fi

echo "$cases cases, $failures failures"
[ "$failures" -eq 0 ]
