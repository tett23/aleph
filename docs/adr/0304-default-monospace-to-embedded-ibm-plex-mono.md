# ADR 0304: コード表示用の `--mono` の既定フォントを埋め込み可能な Aleph IBM Plex Mono にする

Status: accepted-pending

## 文脈

コード表示に使う CSS 変数 `--mono` は現在システムフォントの `"SF Mono"` を先頭に置いており、実行環境や埋め込みフォントの基準と揃っていない。
同梱・埋め込みできる `"Aleph IBM Plex Mono"` をコード表示の既定フォントにしたい。

## 調査した事項

- [style.css](../../app/style.css) L1-7 では `./fonts/IBMPlexMono-Regular.woff2` を `"Aleph IBM Plex Mono"` として `@font-face` 登録している。
- 同 L32 の `--code-block-font` は `"Aleph IBM Plex Mono"` を先頭にしている一方、L31 の `--mono` は `"SF Mono", Menlo, "Hiragino Sans", monospace` となっており、コードエディタ（`.ed.code`）、ホバー抜粋（`.hover-excerpt`）、差分・端末表示など `--mono` を参照する箇所で `"Aleph IBM Plex Mono"` が使われていない。

## 実装すること

1. [style.css](../../app/style.css) L31 の `--mono` の先頭に `"Aleph IBM Plex Mono"` を置き、`--mono: "Aleph IBM Plex Mono", "SF Mono", Menlo, "Hiragino Sans", monospace;` とする。
2. 実装と同時に [仕様書](../specifications.md) を更新する（[ADR 0272](0272-keep-the-specification-out-of-the-readme.md) に従い README は変更しない）。

## 実装しないこと

- ユーザー設定で別フォントを選べる機能の追加や、本文用セリフ／UI フォントの変更。

## 不変条件

- I1: [style.css](../../app/style.css) の `:root` における `--mono` は先頭フォントとして `"Aleph IBM Plex Mono"` を指定する。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `--mono` の定義を読み取る | 先頭に `"Aleph IBM Plex Mono"` があり、フォールバックとして `"SF Mono", Menlo, "Hiragino Sans", monospace` が続く | I1 |

## 受けいれ条件

- A1: `.ed.code` や差分・ホバーなど `--mono` を使うコード表示が `"Aleph IBM Plex Mono"` で描画されること。

## テスト設計

- I1 は `node --test` で [style.css](../../app/style.css) の `--mono` 定義が `"Aleph IBM Plex Mono"` で始まることを検証する。

## トレードオフ

`"Aleph IBM Plex Mono"` には日本語グリフが含まれないため、和文部分はフォールバック列の `"Hiragino Sans"` 等で補われる。

## 参考文献

- なし
