#!/bin/sh
# Record preliminary font-command diagnostics for the exact bundled Golem (docs/adr/0267).
# Usage: sh scripts/check-golem-specimen.sh NEW_REPORT_DIRECTORY [tools.versions]
# A regular text build cannot verify font shaping or isolation. Until Golem
# supplies the isolated specimen build, this command reports unverified and exits 1.
set -eu
umask 077

if [ "$#" -lt 1 ] || [ "$#" -gt 2 ]; then
  echo "usage: sh scripts/check-golem-specimen.sh NEW_REPORT_DIRECTORY [tools.versions]" >&2
  exit 64
fi

root=$(cd "$(dirname "$0")/.." && pwd)
versions=${2:-$root/tools.versions}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

mkdir -- "$1"
report=$(cd -- "$1" && pwd)
awk '
  $1 == "golem" { print; found++ }
  END { if (found != 1) exit 1 }
' "$versions" > "$report/tools.versions" || {
  echo "check-golem-specimen: exactly one Golem pin is required" >&2
  exit 1
}
sh "$root/scripts/bundle-tools.sh" "$report/tools.versions" "$work/bundle" > "$report/bundle.log"
golem="$work/bundle/golem"
"$golem" --version > "$report/golem.version"

project="$work/specimen"
mkdir -p "$project/chapters"
: > "$project/style.toml"
cat > "$project/manifest.toml" <<'TOML'
chapters = ["chapters/01.gm"]

[metadata]
id = "urn:uuid:11111111-2222-4333-8444-555555555555"
title = "Font specimen capability probe"
language = "ja"
date = 2026-01-01

[targets.text]
variants = ["horizontal"]

[source]
paragraph-separator = "line"
TOML

probe() (
  name=$1
  cd "$project"
  cp "chapters/01.gm" "$report/$name.gm"
  run_exit=0
  "$golem" build --target text --format json > "$report/$name.stdout" 2> "$report/$name.stderr" || run_exit=$?
  printf '%s\n' "$run_exit" > "$report/$name.exit"
  if [ -d build/text ]; then mv build/text "$report/$name-text"; fi
)

cat > "$project/chapters/01.gm" <<'GM'
# 見本

[ruby: 見本 | みほん] [strong: office]
GM
probe plain

cat >> "$project/chapters/01.gm" <<'GM'

葛󠄀

[ivs "U+E0100": 葛]

[cid 1234 font="body" collection="Adobe-Japan1": 葛]

Outside office [ot-features "liga": office] [ot-features "-liga": office] outside office.

[font-axes axes="wght=650": Example]
GM
probe font-controls

cat > "$report/summary.txt" <<SUMMARY
plain-text-build-exit=$(cat "$report/plain.exit")
font-controls-text-build-exit=$(cat "$report/font-controls.exit")
font-shaping=unverified
isolated-rendering=unverified
SUMMARY
cat "$report/summary.txt"
echo "check-golem-specimen: an isolated Golem specimen build is required to qualify" >&2
exit 1
