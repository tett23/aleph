# [ADR 0282](../adr/0282-syntax-highlight-hover-excerpts.md) の受けいれ条件の確かめ（一部）

macOS で、[ADR 0282](../adr/0282-syntax-highlight-hover-excerpts.md) を実装したコミット前の開発版（`impl/adr-0282-hover-syntax-highlight`）を作り、自動操作（`CGEvent` によるマウス移動とスクリーンショットの目視確認）で確かめた。
A1 は満たした。A2 は未確認のため、同 ADR のステータスは `accepted-pending` のままにする。

## 環境

- アプリ識別子を一時識別子（`dev.tett23.aleph.accept`）に分け、普段の設定やワークスペースと隔離したデバッグ版で起動した。
- 外部ツールは各リポジトリのローカル HEAD からビルドしたバイナリを設定と `PATH` に指定した（`golem` `38116c49a`、`shem` `9eb06bc`、`panini-lint` `f31bdad`、`emet` `b9615fc`、`ktav` `bb199f3`）。
- ワークスペースには Golem の `examples/driver/book-filters` をコピーしたものを使った。

## 結果

| 条件 | 操作 | 結果 |
| --- | --- | --- |
| A1 | `fn/book.emet` を開き、13 行目の `pairs` にポインターを重ねた | ホバーの `pairs :: String -> List (String, String)` と定義の抜き書き `pub pairs :: String -> List (String, String)` / `pairs text = List.concatMap pair (tsv text)` にキーワード（`pub`）・演算子（`::`, `->`, `=`）・型（`String`, `List`）の色が付いた |

## 確かめていないこと

- A2（`.gm` の `@style-def` 抜き書きのホバー色付け）: テスト用に書いた `@style-def character em` に対して Golem HEAD が構文エラーを返し定義応答が得られなかったため、実機ホバーでは未確認（単体テストでレキシカルハイライト自体は検証済み）。
