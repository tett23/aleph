#!/bin/sh
# Builds the table of variant characters that Aleph bundles (docs/adr/0192).
#
#   variant-table.sh fetch <dir>
#       downloads the pinned IVD_Sequences.txt and Unihan.zip into <dir>,
#       checks them against the SHA-256 below and unpacks Unihan_Variants.txt.
#   variant-table.sh build <IVD_Sequences.txt> <Unihan_Variants.txt>
#       writes the table to standard output.
#
# A line of the table is
#
#   <base>\t<selectors>\t<variants>
#
# in upper-case hexadecimal code points without U+: the base character, the
# variation selectors IVD registers for it (each once, in order), and the
# other characters Unihan relates to it as variants (each once, in order,
# without the base itself). A list may be empty. Bases are in byte order.
#
# The Unihan fields are those of Unihan_Variants.txt except kSpoofingVariant,
# which relates characters that only look alike.
#
# ALEPH_UNICODE_URL replaces https://www.unicode.org (for tests).

set -eu

IVD_VERSION=2026-08-03
IVD_SHA256=2b466659c2bfde1c52e60bd9fc883ab14dfa5c583df024b80352420265d2cd87
UNIHAN_VERSION=18.0.0
UNIHAN_SHA256=4c93ea9c1f636451729a840978f1667a53886af37ba854fdcce109721c63d43e

usage() {
  echo "usage: variant-table.sh fetch <dir> | build <IVD_Sequences.txt> <Unihan_Variants.txt>" >&2
  exit 2
}

check() {
  sum=$(shasum -a 256 "$1" | cut -d' ' -f1)
  if [ "$sum" != "$2" ]; then
    echo "variant-table.sh: $1: SHA-256 $sum, expected $2" >&2
    exit 1
  fi
}

fetch() {
  base=${ALEPH_UNICODE_URL:-https://www.unicode.org}
  mkdir -p "$1"
  curl -sSfL -o "$1/IVD_Sequences.txt" "$base/ivd/data/$IVD_VERSION/IVD_Sequences.txt"
  check "$1/IVD_Sequences.txt" "$IVD_SHA256"
  curl -sSfL -o "$1/Unihan.zip" "$base/Public/$UNIHAN_VERSION/ucd/Unihan.zip"
  check "$1/Unihan.zip" "$UNIHAN_SHA256"
  unzip -o -q "$1/Unihan.zip" Unihan_Variants.txt -d "$1"
}

build() {
  [ -f "$1" ] && [ -f "$2" ] || usage
  echo "# Variant characters for Aleph (docs/adr/0192), built by scripts/variant-table.sh."
  echo "# IVD_Sequences.txt $IVD_VERSION, Unihan_Variants.txt $UNIHAN_VERSION; Unicode License v3."
  echo "# base<TAB>IVD selectors<TAB>Unihan variants"
  {
    # IVD: "845B E0100; Adobe-Japan1; CID+1481"
    awk '!/^#/ && NF > 0 {
      split($0, f, ";"); n = split(f[1], cp, " ")
      if (n == 2) print "I\t" cp[1] "\t" cp[2]
    }' "$1"
    # Unihan: "U+3405<TAB>kSemanticVariant<TAB>U+4E94<kMatthews U+..."
    awk -F '\t' '!/^#/ && NF >= 3 && $2 != "kSpoofingVariant" {
      base = substr($1, 3); n = split($3, v, " ")
      for (i = 1; i <= n; i++) {
        c = v[i]; sub(/<.*/, "", c); sub(/^U\+/, "", c)
        if (c != base) print "U\t" base "\t" c
      }
    }' "$2"
  } | awk -F '\t' '
    !(($1, $2, $3) in seen) {
      seen[$1, $2, $3] = 1
      if (!($2 in known)) { known[$2] = 1; order[++count] = $2 }
      if ($1 == "I") ivs[$2] = ivs[$2] (ivs[$2] == "" ? "" : " ") $3
      else uni[$2] = uni[$2] (uni[$2] == "" ? "" : " ") $3
    }
    END { for (i = 1; i <= count; i++) print order[i] "\t" ivs[order[i]] "\t" uni[order[i]] }
  ' | LC_ALL=C sort -t "$(printf '\t')" -k1,1
}

[ $# -ge 1 ] || usage
case $1 in
  fetch) [ $# -eq 2 ] || usage; fetch "$2" ;;
  build) [ $# -eq 3 ] || usage; build "$2" "$3" ;;
  *) usage ;;
esac
