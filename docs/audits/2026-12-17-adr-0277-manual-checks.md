# [ADR 0277](../adr/0277-show-definitions-in-symbol-hovers-and-emet-inlay-hints.md) の受けいれ条件の確かめ（一部）

macOS で、[ADR 0277](../adr/0277-show-definitions-in-symbol-hovers-and-emet-inlay-hints.md) の受けいれ条件の一部を確かめた。
A1・A2 と A3 の一部は確認したが、A3 の一部と A4 は未確認のため、同 ADR のステータスは `accepted-pending` のままにする。

## 環境

- macOS、隔離識別子 `dev.tett23.aleph.accept` のデバッグ版。
- ローカル HEAD バイナリ（`golem` `38116c49a`、`shem` `9eb06bc`、`panini-lint` `f31bdad`、`emet` `b9615fc`、`ktav` `bb199f3`）。

## 結果

| 条件 | 操作 | 結果 |
| --- | --- | --- |
| A1 | `fn/book.emet` の 13 行目 `pairs` でホバーした | ホバーにシグネチャと定義抜き書きが表示された |
| A2 | `fn/book.emet` の 13 行目 `pairs` を `Cmd+クリック` した | 定義元の `fn/lib.emet:18` へ移動した |
| A3（一部） | `chapters/style-check.gm` で `[style em: 強調]` の `em` にホバーした | `em :: 文字スタイル` と `chapters/style-check.gm:1` の `@style-def character em` が表示された |
| A3（一部） | `chapters/style-check.gm` で `@style box` の `box` にホバーした | `box :: 段落スタイル` と `style.toml:26` の `[paragraph-styles.box]` が表示された |

## 確かめていないこと

- A3 の `@style box` からの `Cmd+クリック` 遷移および `style.toml` 単体でのホバー。
- A4（Emet のインレイヒント表示）: 検証に使用した Golem HEAD (`38116c49a`) が `inlayHintProvider` をまだ中継しないため未確認。
