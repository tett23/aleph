# ADR 0320: プロジェクトのライセンス文書で ktav が認めたフォントを、版を選ばずに出力に使う

Status: accepted-pending

## 文脈

[ADR 0178](0178-check-font-licenses-and-digests-before-output.md) は、出力に使うフォントとフェイスが「確定した選択」に対応することを求める（[ADR 0178](0178-check-font-licenses-and-digests-before-output.md) I3）。
版を確定していないフォントは、「出力に使うフォントの版が決まっていません。「出力フォントを確認…」で版を選んでください」で止める。

ktav は [tett23/ktav ADR 0084](https://github.com/tett23/ktav/blob/main/docs/adr/0084-embedded-ofl-short-notice-and-project-license-documents.md) から、プロジェクトのフォントの隣に置いたライセンス文書で使用を認める判定（`selection_basis: "project_document"`、ID は `project:` で始まる）を返す。
この ID は `ktav search` の結果に出ないため、「出力フォントを確認…」で選べない。
そのため、ktav が使用を認めたのに、Aleph は版が決まっていないとしてビルドを止め、書き手は先へ進めなかった。

PR #569（[782d8ba](https://github.com/tett23/aleph/blob/782d8baa/src-tauri/src/font_output.rs)）は、この場合に版の選択を求めず、根拠の文書の SHA-256 を確かめて出力を許すよう実装した。
本 ADR は、その実装を [ADR 0178](0178-check-font-licenses-and-digests-before-output.md) I3 の例外として記録する。

## 調査した事項

- [src-tauri/src/font_output.rs](https://github.com/tett23/aleph/blob/782d8baa/src-tauri/src/font_output.rs) の `is_project_document_verified` は、`selection_basis` が `project_document`、ID が `project:` で始まる、ktav が確かめたパスが出力に使うフォントのパスと同じ、根拠の文書が一つ以上あり、どれも SHA-256 が空でなくプロジェクトの中の相対パスである、のすべてを満たすときに真を返す。
- `verify_evidence` は、根拠の文書の SHA-256 を、ステージングしたビルドを認める前と、成果物を公開する前の 2 回確かめる。違えば「<パス> の SHA-256 が、ktav で確かめたときと違います。元のファイルに戻してから、もう一度ビルドしてください」で止める。
- 個別許可（`manual_permission_id`）がある場合と、`project:` でない ID の場合は、従来どおり版の確定を求める。
- テストは [src-tauri/src/font_output/tests.rs](https://github.com/tett23/aleph/blob/782d8baa/src-tauri/src/font_output/tests.rs) の `project_document_verified_font_builds_without_manual_selection_and_rejects_tampered_evidence` が一つある。

## 実装すること

- ktav の判定が上の条件をすべて満たすフォントは、「出力フォントを確認…」での版の確定が無くても出力に使う。[ADR 0178](0178-check-font-licenses-and-digests-before-output.md) I3 の「確定した選択に対応する」は、このフォントでは「ktav がプロジェクトの文書で認めた判定に対応する」に置き換える。
- 根拠の文書の SHA-256 を、ビルドを認める前と成果物を公開する前に確かめ、違えば成果物を公開しない（[ADR 0178](0178-check-font-licenses-and-digests-before-output.md) I2、I4 を保つ）。
- 仕様書のフォントの出力の節に、この例外と止まるときの文を書く。
- [ADR 0178](0178-check-font-licenses-and-digests-before-output.md) のステータスを、I3 の部分をこの ADR で補う `superseded`（`kind: "supplement"`）にする。

## 実装しないこと

- `project:` の ID を「出力フォントを確認…」の候補に出すこと。ktav の `search` が返さないものを Aleph が作らない。
- 根拠の文書の中身を Aleph が読んで判定すること。判定は ktav に任せる。

## 不変条件

- I1: 版の確定が無いフォントを出力に使うのは、ktav の判定が `project_document`、`project:` の ID、同じパス、空でない SHA-256 とプロジェクトの中の相対パスを持つ根拠の文書一つ以上、をすべて満たすときに限る。
- I2: 根拠の文書のどれかの SHA-256 が、ビルドを認める前か成果物を公開する前に ktav の記録と違えば、成果物を公開せず、既存の出力をビルド前のまま残す。
- I3: 個別許可のある判定と、`project:` でない ID の判定は、従来どおり版の確定を求める。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `project_document`、`project:a`、同じパス、文書 1 件 | 版の確定なしで出力する | I1 |
| `project_document`、文書 0 件 | 版が決まっていないとして止める | I1 |
| `project_document`、文書の SHA-256 が空 | 版が決まっていないとして止める | I1 |
| `project_document`、文書のパスがプロジェクトの外 | 版が決まっていないとして止める | I1 |
| `project_document`、ID が `system:a` | 版が決まっていないとして止める | I1, I3 |
| 公開の前に文書を書き換えた | SHA-256 の文で止め、既存の出力を残す | I2 |
| 個別許可あり、`project:a` | 個別許可の照合を従来どおり行う | I3 |

## 受けいれ条件

- A1: [tett23/ktav ADR 0084](https://github.com/tett23/ktav/blob/main/docs/adr/0084-embedded-ofl-short-notice-and-project-license-documents.md) の形でライセンス文書を置いた Golem のプロジェクトを、macOS の Aleph で PDF に書き出し、「出力フォントを確認…」を開かずに PDF ができることを確かめる。
- A2: A1 の後で文書を 1 文字書き換えて書き出し、SHA-256 の文で止まり、前の PDF が残ることを確かめる。

## テスト設計

- I1、I3 は `src-tauri/src/font_output/tests.rs` で、境界の表の各行を `adr0320_i1_…`、`adr0320_i3_…` の名前の単体テストにする。
- I2 は、ビルドを認める前と公開する前のそれぞれで文書を書き換える単体テストにする。
- A1、A2 は手で確かめ、結果を PR か `docs/audits/` に記録する。

## トレードオフ

- 書き手が版を明示しないフォントが出力に入る。代わりに、ktav の判定と根拠の文書の SHA-256 の 2 回の照合で、検査後の差し替えを止める。
- ktav の `search` が `project:` の ID を返すようになれば、この例外は不要になる。そのときは本 ADR を置き換える。

## 参考文献

- [ADR 0178](0178-check-font-licenses-and-digests-before-output.md)
- [ADR 0189](0189-say-what-to-do-next-in-error-messages.md)
- [tett23/ktav ADR 0084](https://github.com/tett23/ktav/blob/main/docs/adr/0084-embedded-ofl-short-notice-and-project-license-documents.md)
- PR #569: https://github.com/tett23/aleph/pull/569
