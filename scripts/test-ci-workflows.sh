#!/bin/sh
# Tests of the shape of the CI workflows (docs/adr/0207): actions pinned by
# commit SHA, the Rust version fixed by rust-toolchain.toml, and the checks of
# docs-only changes and of translations read from the base commit.
# Runs with the BSD tools of macOS and the GNU tools of Linux.
set -u

root=$(cd "$(dirname "$0")/.." && pwd)
failures=0
cases=0

nl='
'

# expect <name> <expected: pass|fail> <got: pass|fail>
expect() {
  cases=$((cases + 1))
  if [ "$2" != "$3" ]; then
    echo "FAIL: $1: expected $2, got $3"
    failures=$((failures + 1))
  fi
}

# I1: every `uses:` of a remote action ends in a 40-digit lowercase hex SHA.
# Reads YAML on stdin and prints the offending lines.
unpinned_uses() {
  sed -n 's/^[[:space:]]*-\{0,1\}[[:space:]]*uses:[[:space:]]*//p' |
    sed 's/[[:space:]]#.*$//; s/[[:space:]]*$//; s/^["'\'']//; s/["'\'']$//' |
    grep -v '^\./' |
    grep -v -E '^[^@[:space:]]+@[0-9a-f]{40}$'
}

check_uses() {
  if printf '%s\n' "$1" | unpinned_uses >/dev/null; then echo fail; else echo pass; fi
}

# I2: <toolchain version> is at least <rust-version>, compared by numbers.
version_at_least() {
  awk -v a="$1" -v b="$2" 'BEGIN {
    na = split(a, x, "."); nb = split(b, y, ".")
    n = na > nb ? na : nb
    for (i = 1; i <= n; i++) {
      p = (i <= na) ? x[i] + 0 : 0; q = (i <= nb) ? y[i] + 0 : 0
      if (p > q) exit 0
      if (p < q) exit 1
    }
    exit 0
  }'
}

check_version() {
  if version_at_least "$1" "$2"; then echo pass; else echo fail; fi
}

# The lines of one job (<name>) of a workflow read on stdin.
job_lines() {
  awk -v name="$1" '
    /^[^[:space:]#]/ { injobs = ($0 ~ /^jobs:/); injob = 0; next }
    injobs && /^  [A-Za-z0-9_-]+:/ { injob = ($0 ~ "^  " name ":") ; next }
    injob { print }
  '
}

# I3: a Rust job installs Rust by no channel name.
check_job_rust() {
  if printf '%s\n' "$1" | job_lines "$2" | grep -E 'rustup.*(stable|nightly)|\+(stable|nightly)' >/dev/null; then
    echo fail
  else
    echo pass
  fi
}

check_app_rust() {
  check_job_rust "$1" app
}

# I4: a job runs no <script> of the checkout of the pull request. The path read
# from a commit (`git show "$BASE_SHA:scripts/x.sh"`) follows a colon.
check_runs_no_script() {
  if printf '%s\n' "$1" | job_lines "$2" | grep -E "(^|[^:])scripts/$3" >/dev/null; then
    echo fail
  else
    echo pass
  fi
}

sha=ab55769152ed0f8a3465ee3435a2df43ab9d067f

# The boundary inputs of the ADR
expect "ADR 0207 I1: a tag reference is a violation" fail \
  "$(check_uses "      - uses: owner/action@v1")"
expect "ADR 0207 I1: a SHA reference with its tag noted passes" pass \
  "$(check_uses "      - uses: owner/action@$sha # v1")"
expect "ADR 0207 I1: a local action is out of scope" pass \
  "$(check_uses "      - uses: ./local-action")"
expect "ADR 0207 I1: an uppercase SHA is a violation" fail \
  "$(check_uses "      - uses: owner/action@AB55769152ED0F8A3465EE3435A2DF43AB9D067F")"
expect "ADR 0207 I1: a short SHA is a violation" fail \
  "$(check_uses "      - uses: owner/action@ab55769")"
expect "ADR 0207 I1: a quoted SHA reference passes" pass \
  "$(check_uses "        uses: 'owner/action@$sha'")"
expect "ADR 0207 I2: 1.98.0 against rust-version 1.99 is a violation" fail \
  "$(check_version 1.98.0 1.99)"
expect "ADR 0207 I2: 1.99.0 against rust-version 1.99 passes" pass \
  "$(check_version 1.99.0 1.99)"
expect "ADR 0207 I2: 1.100.1 against rust-version 1.99 passes" pass \
  "$(check_version 1.100.1 1.99)"

app_job='jobs:
  app:
    steps:
      - name: Install Rust
        run: |'
expect "ADR 0207 I3: rustup toolchain install stable in the app job is a violation" fail \
  "$(check_app_rust "$app_job${nl}          rustup toolchain install stable --profile minimal")"
expect "ADR 0207 I3: rustup default stable in the app job is a violation" fail \
  "$(check_app_rust "$app_job${nl}          rustup default stable")"
expect "ADR 0207 I3: rustup toolchain install from the file passes" pass \
  "$(check_app_rust "$app_job${nl}          rustup toolchain install")"
expect "ADR 0207 I3: stable in another job is out of scope" pass \
  "$(check_app_rust "jobs:${nl}  other:${nl}    steps:${nl}      - run: rustup default stable$nl  app:${nl}    steps: []")"

expect "ADR 0207 I4: sh scripts/docs-only.sh in the changes job is a violation" fail \
  "$(check_runs_no_script "jobs:${nl}  changes:${nl}    steps:${nl}      - run: printf x | sh scripts/docs-only.sh" changes docs-only.sh)"
expect "ADR 0207 I4: sh scripts/check-translations.sh in the translations job is a violation" fail \
  "$(check_runs_no_script "jobs:${nl}  translations:${nl}    steps:${nl}      - run: sh scripts/check-translations.sh range a b" translations check-translations.sh)"
expect "ADR 0207 I4: the script read from the base commit passes" pass \
  "$(check_runs_no_script "jobs:${nl}  changes:${nl}    steps:${nl}      - run: git show \"\$BASE_SHA:scripts/docs-only.sh\" > \"\$f\"" changes docs-only.sh)"
expect "ADR 0207 I4: the tests of the scripts in the translations job pass" pass \
  "$(check_runs_no_script "jobs:${nl}  translations:${nl}    steps:${nl}      - run: sh scripts/test-check-translations.sh" translations check-translations.sh)"

# The workflows and files of the repository
for f in "$root"/.github/workflows/*.yml; do
  bad=$(unpinned_uses < "$f")
  cases=$((cases + 1))
  if [ -n "$bad" ]; then
    echo "FAIL: ADR 0207 I1: $(basename "$f") has unpinned actions: $bad"
    failures=$((failures + 1))
  fi
done

channel=$(sed -n 's/^[[:space:]]*channel[[:space:]]*=[[:space:]]*"\([^"]*\)".*/\1/p' "$root/rust-toolchain.toml" 2>/dev/null)
msrv=$(sed -n 's/^[[:space:]]*rust-version[[:space:]]*=[[:space:]]*"\([^"]*\)".*/\1/p' "$root/canvas-engine/Cargo.toml")
cases=$((cases + 1))
if ! printf '%s' "$channel" | grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' >/dev/null; then
  echo "FAIL: ADR 0207 I2: rust-toolchain.toml has no numbered channel (got '$channel')"
  failures=$((failures + 1))
elif ! version_at_least "$channel" "$msrv"; then
  echo "FAIL: ADR 0207 I2: rust-toolchain.toml $channel is below rust-version $msrv"
  failures=$((failures + 1))
fi

ci=$(cat "$root/.github/workflows/ci.yml")
expect "ADR 0207 I3: the app job of ci.yml installs Rust by no channel name" pass \
  "$(check_app_rust "$ci")"
expect "ADR 0250 I1: the app-windows job of ci.yml installs Rust by no channel name" pass \
  "$(check_job_rust "$ci" app-windows)"
expect "ADR 0207 I4: the changes job of ci.yml runs no docs-only.sh of the checkout" pass \
  "$(check_runs_no_script "$ci" changes docs-only.sh)"
expect "ADR 0207 I4: the changes job of ci.yml runs no ci-changes.sh of the checkout" pass \
  "$(check_runs_no_script "$ci" changes ci-changes.sh)"
expect "ADR 0207 I4: the translations job of ci.yml runs no check-translations.sh of the checkout" pass \
  "$(check_runs_no_script "$ci" translations check-translations.sh)"

echo "$cases cases, $failures failures"
[ "$failures" -eq 0 ]
