#!/bin/sh
# Run every fixture page that carries ADR numbers in a macOS WKWebView (docs/adr/0211).
#
#   check-fixtures-webkit.sh [--list] [directory...]
#
# The directories default to app/fixtures and app/ed/fixtures. A page is a target when its .ts or
# .mjs has a string literal that starts with "ADR" and a four-digit number. The target x.ts (or
# x.mjs) runs as x.html of the same directory: through scripts/check-x-webkit.sh when that
# script exists (the pages with a probe of their own), otherwise through
# scripts/check-diff-hover-webkit.sh, whose probe takes the result from the `report` message.
# scripts/build-canvas.sh runs once before the first page that loads the Canvas engine.
# The script ends with a nonzero exit code when any page fails, times out or has no .html, and
# when there is no page to check.
# --list prints the targets and runs nothing.
set -u
root=$(cd "$(dirname "$0")/.." && pwd)

list=false
if [ "${1:-}" = --list ]; then
  list=true
  shift
fi
[ "$#" -gt 0 ] || set -- "$root/app/fixtures" "$root/app/ed/fixtures"

# The .ts and .mjs files of <directory> with a string literal that starts with ADR NNNN.
targets() {
  abs=$(cd "$1" && pwd) || return 1
  for file in "$abs"/*.ts "$abs"/*.mjs; do
    [ -f "$file" ] || continue
    case "$file" in *.test.ts) continue ;; esac
    if grep -E "[\"'\`]ADR [0-9]{4}" "$file" > /dev/null; then printf '%s\n' "$file"; fi
  done
}

if [ "$list" = true ]; then
  for dir in "$@"; do targets "$dir"; done
  exit 0
fi

canvas_built=false
failed=
passed=0
for dir in "$@"; do
  for file in $(targets "$dir"); do
    name=$(basename "$file")
    name=${name%.*}
    page="${file%.*}.html"
    echo "== $page"
    if [ ! -f "$page" ]; then
      echo "no page for $file"
      failed="$failed $page"
      continue
    fi
    if [ "$canvas_built" = false ] && grep -F "engine.wasm" "$file" > /dev/null; then
      sh "$root/scripts/build-canvas.sh" || { echo "build-canvas.sh failed"; exit 1; }
      canvas_built=true
    fi
    runner="$root/scripts/check-$name-webkit.sh"
    case "$(cd "$dir" && pwd)" in
      "$root/app/fixtures"|"$root/app/ed/fixtures") ;;
      *) runner= ;;
    esac
    if [ -n "$runner" ] && [ -f "$runner" ]; then
      sh "$runner"
    else
      sh "$root/scripts/check-diff-hover-webkit.sh" "$page"
    fi
    status=$?
    if [ "$status" -eq 0 ]; then
      passed=$((passed + 1))
    else
      echo "FAIL ($status): $page"
      failed="$failed $page"
    fi
  done
done

if [ -n "$failed" ]; then
  echo "$passed passed; failed:$failed"
  exit 1
fi
if [ "$passed" -eq 0 ]; then
  echo "no pages to check in: $*"
  exit 1
fi
echo "$passed passed"
