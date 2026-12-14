Aleph bundles an index of Princeton WordNet (docs/adr/0256) built by
scripts/dictionary-index.sh into resources/dictionaries/wordnet-en/. It takes
the lemmas, parts of speech, glosses and synonyms of data.noun, data.verb,
data.adj and data.adv:

  source   https://wordnetcode.princeton.edu/3.0/WordNet-3.0.tar.gz
           (https://wordnet.princeton.edu/license-and-commercial-use)
  version  3.0
  SHA-256  640db279c949a88f61f851dd54ebbb22d003f8b90b85267042ef85a3781d3a52
  terms    the LICENSE file of WordNet-3.0.tar.gz (in LICENSE)
           SHA-256 7731175a77952e259390b496fab905e57118b8d19ad3a8383c67eee724ff443f

The same LICENSE is installed next to the index. Attribution:

  WordNet 3.0 Copyright 2006 by Princeton University.
  https://wordnet.princeton.edu/
