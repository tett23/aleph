#!/bin/sh
# Run the #[ignore] Rust tests that carry ADR numbers (docs/adr/0211).
#
#   run-ignored-adr-tests.sh            build the tests and run every stage
#   run-ignored-adr-tests.sh --list     print the full names of the tests the stages run
#   run-ignored-adr-tests.sh --stage <label> <command>...
#                                       run one command as a stage
#
# The stages: the SSH and HTTPS servers of scripts/git-transport-fixtures/ with the test
# executable, and the bundled Golem (fetched by scripts/bundle-tools.sh) as ALEPH_TEST_GOLEM.
# A stage fails when its command fails, when its output has no libtest result, or when any
# result of it ran no test, so a misspelt name cannot pass by running nothing.
# Needs macOS, Git, Ruby with WEBrick, OpenSSH, Clang and network access to the Golem release.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
transport="$root/scripts/git-transport-fixtures"

# The Golem tests of docs/adr/0101, 0326, 0331, 0332, 0333 and 0335, run with --ignored --exact.
golem_tests="project_init::tests::adr0101_i1_bundled_golem_generates_the_manifest_for_the_registered_directory_name
project_init::tests::adr0101_i3_malformed_generated_manifest_never_reaches_the_root
publication_library::tests::adr0326_i1_bundled_golem_builds_every_sample_book
publication_library::tests::adr0331_i1_bundled_golem_preflight_passes_every_sample_book
publication_library::tests::adr0331_i2_bundled_golem_preflight_rejects_an_overfull_line
publication_library::tests::adr0335_i3_bundled_golem_reports_g09014_exactly_when_pdf_x_is_checked
font_output::tests::adr0332_a1_golem_builds_two_named_pdfs_one_after_the_other
font_output::tests::adr0332_a2_golem_makes_no_named_pdf_with_a_disabled_font
font_output::tests::adr0333_i1_golem_writes_nothing_in_a_trial
font_output::tests::adr0333_i3_golem_answers_a_trial_the_same_with_and_without_output"

# The full names of the tests the transport runners pass to --exact.
transport_tests() {
  sed -n 's/.*--exact \([^ ]*\).*/\1/p' "$transport/run-ssh.sh" "$transport/run-https.sh"
}

# Reads libtest output on stdin; fails unless there is a result and every result passed a test.
ran_tests() {
  awk '
    /^test result: / {
      results++; passed = 0
      for (i = 1; i <= NF; i++) if ($(i + 1) ~ /^passed;?$/) passed = $i + 0
      if (passed == 0) zero++
    }
    END { exit (results == 0 || zero > 0) ? 1 : 0 }
  '
}

# stage <label> <command>...
stage() {
  label=$1
  shift
  out=$(mktemp "${TMPDIR:-/tmp}/aleph-ignored.XXXXXX")
  echo "== $label"
  status=0
  "$@" > "$out" 2>&1 || status=$?
  cat "$out"
  if [ "$status" -ne 0 ]; then
    rm -f "$out"
    echo "FAIL: $label exited with $status"
    return 1
  fi
  if ! ran_tests < "$out"; then
    rm -f "$out"
    echo "FAIL: $label ran no test"
    return 1
  fi
  rm -f "$out"
}

# The path of the test executable of the library, built if needed.
test_binary() {
  cargo test --manifest-path "$root/src-tauri/Cargo.toml" --lib --locked --no-run --message-format=json |
    sed -n 's/.*"executable":"\([^"]*\)".*/\1/p' | tail -n 1
}

case "${1:-}" in
  --list)
    transport_tests
    printf '%s\n' "$golem_tests"
    exit 0
    ;;
  --stage)
    shift
    stage "$@"
    exit
    ;;
  --binary)
    test_binary
    exit 0
    ;;
esac

binary=$(test_binary)
[ -x "$binary" ] || { echo "no test executable: '$binary'"; exit 1; }

stage "SSH transport" sh "$transport/run-ssh.sh" "$binary"
stage "HTTPS transport" sh "$transport/run-https.sh" "$binary"

resources=$(mktemp -d "${TMPDIR:-/tmp}/aleph-golem.XXXXXX")
trap 'rm -rf "$resources"' EXIT HUP INT TERM
grep '^golem ' "$root/tools.versions" > "$resources/versions"
sh "$root/scripts/bundle-tools.sh" "$resources/versions" "$resources/bundle"
[ -x "$resources/bundle/golem" ] || { echo "bundle-tools.sh did not install golem"; exit 1; }
for name in $golem_tests; do
  stage "$name" env ALEPH_TEST_GOLEM="$resources/bundle/golem" "$binary" "$name" --ignored --exact
done
echo "every stage ran its tests"
