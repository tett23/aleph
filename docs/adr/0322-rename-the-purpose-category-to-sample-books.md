# ADR 0322: ライブラリの「用途別」を「見本の本」と呼ぶ

Status: accepted-pending

## 文脈

[ADR 0318](0318-redesign-library-information-architecture-and-3-pane-layout.md) は、ライブラリの左サイドバーの統一カテゴリツリーの最後の項目を「用途別」と定めた。
この項目が出すのは、[ADR 0247](0247-publication-library.md) の、用途ごとに同梱した見本の本の一覧である。
「用途別」は並べ方の名前で、何が並ぶかを言わない。ほかの項目（「Emet」「プラグイン」「画像」「プロジェクトテンプレート」）は並ぶものの名前である。

PR #567 は、項目の名前を「見本の本」に変え、仕様書を直した（[docs/specifications.md](https://github.com/tett23/aleph/blob/782d8baa/docs/specifications.md)）。
これは [ADR 0318](0318-redesign-library-information-architecture-and-3-pane-layout.md) の決めた名前を変えるが、ADR が無い。本 ADR はその決定を記録する。

## 実装すること

- 左サイドバーの項目の名前を「見本の本」とする。[ADR 0318](0318-redesign-library-information-architecture-and-3-pane-layout.md) の「用途別」の項目の名前は、この ADR で置き換える。
- 項目の中の絞り込み（6 用途とすべて）は変えない。
- [docs/glossary.md](../glossary.md) に、UI の名前「見本の本」と、退けた名前「用途別」を足す（[ADR 0082](0082-ui-names-and-glossary.md)）。
- [ADR 0318](0318-redesign-library-information-architecture-and-3-pane-layout.md) のステータスを、カテゴリツリーの項目の名前の部分をこの ADR で置き換える `superseded` にする。

## 実装しないこと

- 見本の本の中身、並べ方、絞り込みを変えること。

## 不変条件

- I1: ライブラリの左サイドバーの、見本の本を出す項目の名前は「見本の本」であり、`app/` の UI の文字列に「用途別」は無い。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| ライブラリを開く | 左サイドバーの最後の項目が「見本の本」 | I1 |
| `app/` の UI の文字列 | 「用途別」が無い | I1 |

## 受けいれ条件

- A1: macOS の Aleph でライブラリを開き、左サイドバーに「見本の本」があり、押すと用途で絞り込める見本の本の一覧が出ることを確かめる。

## テスト設計

- I1 は `app/library-view-model.test.ts` で項目の名前を確かめ、`app/glossary.test.ts` の退けた名前の検査で「用途別」が UI に無いことを確かめる（名前は `ADR 0322 I1: …`）。
- A1 は手で確かめ、結果を PR か `docs/audits/` に記録する。

## トレードオフ

- 「用途別」に慣れた書き手は、名前の変更に一度戸惑う。代わりに、項目の名前がほかの項目と同じく並ぶものを指す。

## 参考文献

- [ADR 0082](0082-ui-names-and-glossary.md)
- [ADR 0247](0247-publication-library.md)
- [ADR 0318](0318-redesign-library-information-architecture-and-3-pane-layout.md)
- PR #567: https://github.com/tett23/aleph/pull/567
