# AGENTS.md

Aleph の変更の進め方と約束ごとは [CONTRIBUTING.md](./CONTRIBUTING.md) にある。

## README

- README.md と README.ja.md には、Aleph の短い説明、開発の段階、動かし方、開発の手順だけを書く。
- 扱う形式、画面の各部の振る舞い、操作、設定、エラーと警告の文のような、docs/specifications.md が書く内容は README に書かず、仕様書へリンクする。
- 振る舞いを変える ADR を実装するときは、docs/specifications.md を更新し、README は直さない（[ADR 0272](docs/adr/0272-keep-the-specification-out-of-the-readme.md)）。
