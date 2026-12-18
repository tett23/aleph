#!/bin/sh
# Checks that the names of tests that name an ADR follow the shared rule
# (docs/adr/0209, tett23/dotfiles ADR 0124).
#
#   sh scripts/check-test-names.sh [ROOT]
#
# ROOT defaults to the repository. The script reads
#   - the string literals of test files (*.test.ts, *.test.mjs) and of the
#     check pages (app/fixtures/*.ts, app/fixtures/*.mjs) that contain
#     "ADR NNNN" or "(docs/adr/NNNN)", assert messages included, and
#   - the names of Rust #[test] functions that contain "adr" and four digits,
# and prints FILE:LINE: NAME for each one that does not begin with
#   ADR NNNN I1[, I2…][, ADR NNNN A1…]: …      (strings)
#   adrNNNN_i1[_i2…][_adrNNNN_a1…]_…           (identifiers)
# Names that begin with "Golem ADR NNNN", template literals with ${…} in the
# place of the numbers ("ADR 0109 ${c.numbers}: …"), and the entries
# FILE:NAME of ROOT/scripts/check-test-names.allow are not checked.
# Exits 1 when it prints a name, 0 otherwise. Runs with the BSD tools of
# macOS and the GNU tools of Linux.
set -u

root=${1:-$(cd "$(dirname "$0")/.." && pwd)}
allow="$root/scripts/check-test-names.allow"
out=$(mktemp "${TMPDIR:-/tmp}/check-test-names.XXXXXX")
trap 'rm -f "$out"' EXIT

cd "$root" || exit 2

prune='-name node_modules -o -name target -o -name dist -o -name .git -o -name .worktrees -o -name .claude'

# The string literals that name an ADR, as FILE<TAB>LINE<TAB>LITERAL.
# A small tokenizer: it skips // and /* */ comments, and follows strings,
# including template literals that span lines and the ${…} inside them.
strings() {
  awk '
    function flush() {
      if (lit ~ /ADR [0-9][0-9][0-9][0-9]/ || lit ~ /\(docs\/adr\/[0-9][0-9][0-9][0-9]\)/)
      {
        out = lit; gsub(/\n/, "\\n", out); gsub(/\t/, " ", out)
        printf "%s\t%d\t%s\n", FILENAME, start, out
      }
    }
    FNR == 1 { mode = "code"; lit = "" }
    {
      line = $0; n = length(line); i = 1
      if (mode == "str") { lit = lit "\n" }
      while (i <= n) {
        c = substr(line, i, 1); d = substr(line, i, 2)
        if (mode == "block") {
          if (d == "*/") { mode = "code"; i += 2 } else i++
          continue
        }
        if (mode == "str") {
          if (c == "\\") { lit = lit substr(line, i, 2); i += 2; continue }
          if (q == "`" && d == "${") {
            # copy the expression as it is, up to its closing brace
            depth = 0
            while (i <= n) {
              c = substr(line, i, 1); lit = lit c; i++
              if (c == "{") depth++
              else if (c == "}") { depth--; if (depth == 0) break }
            }
            continue
          }
          if (c == q) { flush(); mode = "code"; i++; continue }
          lit = lit c; i++
          continue
        }
        if (d == "//") break
        if (d == "/*") { mode = "block"; i += 2; continue }
        if (c == "\"" || c == "'\''" || c == "`") {
          mode = "str"; q = c; lit = ""; start = FNR; i++
          continue
        }
        i++
      }
      # a quote that is not a template literal ends with its line
      if (mode == "str" && q != "`") mode = "code"
    }
  ' "$@"
}

# The #[test] functions whose names contain adr and four digits, as
# FILE<TAB>LINE<TAB>NAME.
rust_tests() {
  awk '
    /^[ \t]*#\[test\]/ { pending = 1; next }
    pending && /^[ \t]*#\[/ { next }
    pending {
      pending = 0
      if (match($0, /fn [A-Za-z0-9_]+/)) {
        name = substr($0, RSTART + 3, RLENGTH - 3)
        if (tolower(name) ~ /adr_?[0-9][0-9][0-9][0-9]/)
          printf "%s\t%d\t%s\n", FILENAME, FNR, name
      }
    }
  ' "$@"
}

ts_files=$(find . \( $prune \) -prune -o -type f \( -name '*.test.ts' -o -name '*.test.mjs' \) -print
  if [ -d app/fixtures ]; then find app/fixtures -type f \( -name '*.ts' -o -name '*.mjs' \) ! -name '*.test.ts' ! -name '*.test.mjs'; fi)
rs_files=$(find . \( $prune \) -prune -o -type f -name '*.rs' -print)

d='[0-9][0-9][0-9][0-9]'
string_form="^ADR $d [IA][0-9]+(, [IA][0-9]+)*(, ADR $d [IA][0-9]+(, [IA][0-9]+)*)*: "
ident_form="^adr$d(_[ia][0-9]+)+(_adr$d(_[ia][0-9]+)+)*_"

# Keeps the names that do not begin with FORM and are not left out, as
# FILE:LINE: NAME. One awk reads every name: a process per name is too slow.
check() {
  list=$allow
  [ -f "$list" ] || list=/dev/null
  awk -v form="$1" -v d="$d" '
    FILENAME != "-" { allowed[$0] = 1; next }
    {
      tab = index($0, "\t"); file = substr($0, 1, tab - 1); rest = substr($0, tab + 1)
      tab = index(rest, "\t"); line = substr(rest, 1, tab - 1); name = substr(rest, tab + 1)
      sub(/^\.\//, "", file)
      if (name ~ ("^Golem ADR " d)) next
      if (substr(name, 1, 4) == "ADR " && substr(name, 9, 3) == " ${" && substr(name, 5, 4) ~ ("^" d "$")) next
      if (name ~ form) next
      if ((file ":" name) in allowed) next
      printf "%s:%s: %s\n", file, line, name
    }
  ' "$list" - >> "$out"
}

# shellcheck disable=SC2086 # the file lists are split on purpose
{
  if [ -n "$ts_files" ]; then strings $ts_files; fi
} | check "$string_form"
{
  if [ -n "$rs_files" ]; then rust_tests $rs_files; fi
} | check "$ident_form"

if [ -s "$out" ]; then
  echo "test names that do not follow the rule (docs/adr/0209):" >&2
  cat "$out" >&2
  exit 1
fi
exit 0
