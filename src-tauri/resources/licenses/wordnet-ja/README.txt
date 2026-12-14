Aleph bundles an index of Japanese WordNet (docs/adr/0256) built by
scripts/dictionary-index.sh into resources/dictionaries/wordnet-ja/. It takes
the Japanese lemmas of wnjpn-ok.tab and the Japanese definitions of
wnjpn-def.tab, and no English data:

  source   https://github.com/bond-lab/wnja/releases/tag/v1.1
           (https://bond-lab.github.io/wnja/jpn/downloads.html)
  version  1.1
  SHA-256  770a3779425b8565d52db9900b49f2ded6526f71b3b996b8f78fb58b5cf52459 (wnjpn-ok.tab.gz)
           e55f322ed5ac203b134dbe6e056163b98de9264a9d025b02c876b966ac4d8713 (wnjpn-def.tab.gz)
  terms    https://bond-lab.github.io/wnja/license.txt (in LICENSE)
           SHA-256 6db402a0e02a4f28313d5e49af791ba1a1a80f70c175ac3310aeefd3c3e8c761

The same LICENSE is installed next to the index. Attribution:

  日本語ワードネット（1.1 版）© 2009-2011 NICT, 2012-2015 Francis Bond and
  2016-2024 Francis Bond, Takayuki Kuribayashi
  https://bond-lab.github.io/wnja/index.ja.html
