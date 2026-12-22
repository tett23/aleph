#!/bin/sh
# Builds the indexes of the bundled dictionaries (docs/adr/0256).
#
#   dictionary-index.sh fetch <dir>
#       downloads the pinned Japanese WordNet 1.1 files, its license and
#       Princeton WordNet 3.0 into <dir>, checks them against the SHA-256
#       below and unpacks the data files of WordNet 3.0.
#   dictionary-index.sh build-ja <wnjpn-ok.tab> <wnjpn-def.tab>
#   dictionary-index.sh build-en <WordNet-3.0/dict>
#       write an index to standard output.
#   dictionary-index.sh install <dir> [resources dir]
#       builds both indexes from the files fetch put in <dir> and installs
#       them, each with its dictionary.toml and LICENSE, into
#       <resources dir>/dictionaries/<id>/ (src-tauri/resources by default).
#       A dictionary whose license text is missing is refused.
#
# A line of an index is
#
#   <lemma>\t<part of speech>\t<synset>\t<gloss>\t<synonyms>
#
# The part of speech is n, v, a or r, and the synset is the WordNet 3.0
# offset and the part of speech (00001740-n). The synonyms are the other
# lemmas of the synset, joined by "; ". Lines are sorted by the bytes of the
# lemma, then the part of speech, then the synset, and each triple appears
# once, so the same input gives the same bytes in any order of its lines.
#
# The Japanese index takes the Japanese lemmas of wnjpn-ok.tab and the
# Japanese definitions of wnjpn-def.tab (joined by "；" in their order); the
# English index takes the lemmas and glosses of data.noun, data.verb,
# data.adj and data.adv, with their underscores as spaces.
#
# ALEPH_WNJA_URL replaces https://github.com/bond-lab/wnja/releases/download,
# ALEPH_WNJA_SITE_URL https://bond-lab.github.io/wnja and ALEPH_WORDNET_URL
# https://wordnetcode.princeton.edu (for tests).

set -eu

WNJA_VERSION=1.1
WNJA_OK_SHA256=770a3779425b8565d52db9900b49f2ded6526f71b3b996b8f78fb58b5cf52459
WNJA_DEF_SHA256=e55f322ed5ac203b134dbe6e056163b98de9264a9d025b02c876b966ac4d8713
WNJA_LICENSE_SHA256=6db402a0e02a4f28313d5e49af791ba1a1a80f70c175ac3310aeefd3c3e8c761
WORDNET_VERSION=3.0
WORDNET_SHA256=640db279c949a88f61f851dd54ebbb22d003f8b90b85267042ef85a3781d3a52

root=$(cd "$(dirname "$0")/.." && pwd)
tab=$(printf '\t')

usage() {
  echo "usage: dictionary-index.sh fetch <dir> | build-ja <wnjpn-ok.tab> <wnjpn-def.tab> | build-en <dict dir> | install <dir> [resources dir]" >&2
  exit 2
}

# From standard input: sha256sum escapes a file name that has a backslash.
sum() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum < "$1" | cut -d' ' -f1
  else shasum -a 256 < "$1" | cut -d' ' -f1; fi
}

check() {
  got=$(sum "$1")
  if [ "$got" != "$2" ]; then
    echo "dictionary-index.sh: $1: SHA-256 $got, expected $2" >&2
    exit 1
  fi
}

fetch() {
  wnja=${ALEPH_WNJA_URL:-https://github.com/bond-lab/wnja/releases/download}
  site=${ALEPH_WNJA_SITE_URL:-https://bond-lab.github.io/wnja}
  wordnet=${ALEPH_WORDNET_URL:-https://wordnetcode.princeton.edu}
  mkdir -p "$1"
  curl -sSfL -o "$1/wnjpn-ok.tab.gz" "$wnja/v$WNJA_VERSION/wnjpn-ok.tab.gz"
  check "$1/wnjpn-ok.tab.gz" "$WNJA_OK_SHA256"
  curl -sSfL -o "$1/wnjpn-def.tab.gz" "$wnja/v$WNJA_VERSION/wnjpn-def.tab.gz"
  check "$1/wnjpn-def.tab.gz" "$WNJA_DEF_SHA256"
  curl -sSfL -o "$1/license.txt" "$site/license.txt"
  check "$1/license.txt" "$WNJA_LICENSE_SHA256"
  curl -sSfL -o "$1/WordNet-3.0.tar.gz" "$wordnet/$WORDNET_VERSION/WordNet-3.0.tar.gz"
  check "$1/WordNet-3.0.tar.gz" "$WORDNET_SHA256"
  gzip -dc "$1/wnjpn-ok.tab.gz" > "$1/wnjpn-ok.tab"
  gzip -dc "$1/wnjpn-def.tab.gz" > "$1/wnjpn-def.tab"
  tar -xzf "$1/WordNet-3.0.tar.gz" -C "$1" WordNet-3.0/LICENSE \
    WordNet-3.0/dict/data.noun WordNet-3.0/dict/data.verb WordNet-3.0/dict/data.adj WordNet-3.0/dict/data.adv
}

# Sorts the index lines and keeps each (lemma, part of speech, synset) once.
order() {
  LC_ALL=C sort -u -t "$tab" -k1,1 -k2,2 -k3,3
}

build_ja() {
  [ -f "$1" ] && [ -f "$2" ] || usage
  # synset<TAB>lemma, each pair once, in byte order
  LC_ALL=C awk -F '\t' '{
      gsub(/\r/, ""); s = $1; l = $2; sub(/[ ]+$/, "", s); sub(/^[ ]+/, "", l); sub(/[ ]+$/, "", l)
      if (s ~ /^[0-9]+-[nvar]$/ && l != "") print s "\t" l
    }' "$1" | LC_ALL=C sort -u |
  # through the environment: awk -v reads the backslashes of a Windows path as escapes
  LC_ALL=C defs="$2" awk -F '\t' '
    BEGIN {
      defs = ENVIRON["defs"]
      while ((getline line < defs) > 0) {
        gsub(/\r/, "", line); n = split(line, f, "\t")
        if (n < 4 || f[4] == "") continue
        i = f[2] + 0; gloss[f[1], i] = f[4]; if (!((f[1]) in top) || i > top[f[1]]) top[f[1]] = i
      }
    }
    function flush(   i, j, g, syn) {
      if (count == 0) return
      g = ""
      if (synset in top) for (i = 0; i <= top[synset]; i++) if ((synset, i) in gloss) g = g (g == "" ? "" : "；") gloss[synset, i]
      for (i = 1; i <= count; i++) {
        syn = ""
        for (j = 1; j <= count; j++) if (j != i) syn = syn (syn == "" ? "" : "; ") lemma[j]
        print lemma[i] "\t" substr(synset, length(synset)) "\t" synset "\t" g "\t" syn
      }
      count = 0
    }
    $1 != synset { flush(); synset = $1 }
    { lemma[++count] = $2 }
    END { flush() }
  ' | order
}

build_en() {
  [ -d "$1" ] || usage
  for pos in noun verb adj adv; do [ -f "$1/data.$pos" ] || usage; done
  LC_ALL=C awk '
    /^  / { next }
    {
      bar = index($0, " | "); head = bar ? substr($0, 1, bar - 1) : $0
      gloss = bar ? substr($0, bar + 3) : ""; sub(/[ ]+$/, "", gloss)
      split(head, f, " "); p = f[3]; if (p == "s") p = "a"
      # the word count is hexadecimal
      n = 0; count = 0; hex = f[4]
      for (k = 1; k <= length(hex); k++) count = count * 16 + index("0123456789abcdef", tolower(substr(hex, k, 1))) - 1
      for (k = 0; k < count; k++) {
        w = f[5 + 2 * k]; sub(/\([a-z]+\)$/, "", w); gsub(/_/, " ", w)
        seen = 0; for (m = 1; m <= n; m++) if (word[m] == w) seen = 1
        if (!seen) word[++n] = w
      }
      for (i = 1; i <= n; i++) {
        syn = ""
        for (j = 1; j <= n; j++) if (j != i) syn = syn (syn == "" ? "" : "; ") word[j]
        print word[i] "\t" p "\t" f[1] "-" p "\t" gloss "\t" syn
      }
    }
  ' "$1/data.noun" "$1/data.verb" "$1/data.adj" "$1/data.adv" | order
}

# install_one <id> <language> <version> <index> <license> <source> <inputs> <attribution> <dir>
install_one() {
  if [ ! -s "$5" ]; then
    echo "dictionary-index.sh: $1: no license text at $5; the dictionary is not installed" >&2
    exit 1
  fi
  target=$9/dictionaries/$1
  rm -rf "$target.new"
  mkdir -p "$target.new"
  cp "$4" "$target.new/index.tsv"
  cp "$5" "$target.new/LICENSE"
  chmod 644 "$target.new/index.tsv" "$target.new/LICENSE"
  {
    echo "# Built by scripts/dictionary-index.sh (docs/adr/0256)."
    echo "id = \"$1\""
    echo "version = \"$3\""
    echo "language = \"$2\""
    echo "index_sha256 = \"$(sum "$4")\""
    echo "match_rule = \"$( [ "$2" = en ] && echo ascii-case-insensitive || echo exact )\""
    echo "license = \"LICENSE\""
    echo "source = \"$6\""
    echo "inputs = \"$7\""
    echo "attribution = \"$8\""
  } > "$target.new/dictionary.toml"
  rm -rf "$target"
  mv "$target.new" "$target"
}

install() {
  src=$1
  resources=${2:-$root/src-tauri/resources}
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  build_ja "$src/wnjpn-ok.tab" "$src/wnjpn-def.tab" > "$work/ja.tsv"
  build_en "$src/WordNet-3.0/dict" > "$work/en.tsv"
  install_one wordnet-ja ja "$WNJA_VERSION" "$work/ja.tsv" "$src/license.txt" \
    "https://github.com/bond-lab/wnja/releases/tag/v$WNJA_VERSION" \
    "wnjpn-ok.tab.gz $WNJA_OK_SHA256, wnjpn-def.tab.gz $WNJA_DEF_SHA256, license.txt $WNJA_LICENSE_SHA256" \
    "日本語ワードネット（$WNJA_VERSION 版）© 2009-2011 NICT, 2012-2015 Francis Bond and 2016-2024 Francis Bond, Takayuki Kuribayashi https://bond-lab.github.io/wnja/index.ja.html" \
    "$resources"
  install_one wordnet-en en "$WORDNET_VERSION" "$work/en.tsv" "$src/WordNet-3.0/LICENSE" \
    "https://wordnetcode.princeton.edu/$WORDNET_VERSION/WordNet-3.0.tar.gz" \
    "WordNet-3.0.tar.gz $WORDNET_SHA256" \
    "WordNet 3.0 Copyright 2006 by Princeton University. https://wordnet.princeton.edu/" \
    "$resources"
}

[ $# -ge 1 ] || usage
case $1 in
  fetch) [ $# -eq 2 ] || usage; fetch "$2" ;;
  build-ja) [ $# -eq 3 ] || usage; build_ja "$2" "$3" ;;
  build-en) [ $# -eq 2 ] || usage; build_en "$2" ;;
  install) [ $# -eq 2 ] || [ $# -eq 3 ] || usage; install "$2" "${3:-}" ;;
  *) usage ;;
esac
