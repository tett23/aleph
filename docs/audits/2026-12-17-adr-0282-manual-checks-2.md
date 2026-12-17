# [ADR 0282](../adr/0282-syntax-highlight-hover-excerpts.md) の受けいれ条件 A2 の確かめ

macOS で、`impl/adr-0282-hover-syntax-highlight` の開発版を作り、自動操作（`CGEvent` によるマウス操作、System Events のキーボード操作、およびスクリーンショットの目視確認）で、残っていた受けいれ条件 A2 を確かめた。
[ADR 0282](../adr/0282-syntax-highlight-hover-excerpts.md) の A1（[前回の記録](2026-12-17-adr-0282-manual-checks.md)）と A2 の双方を満たしたため、同 ADR のステータスを `accepted` にする。

## 環境

- アプリ識別子・外部ツールの条件は[前回の記録](2026-12-17-adr-0282-manual-checks.md)と同じである。
- ワークスペースには Golem の `examples/driver/book-filters` をコピーし、`style-check.gm`（先頭行に `@style-def character em`）を `manifest.toml` の章に加えたものを使った。

## 結果

| 条件 | 操作 | 結果 |
| --- | --- | --- |
| A2 | `style-check.gm` の 3 行目 `本文[style em: 強調]。` の `em` にキャレットを置いて `⇧⌘I` でホバーを開いた | `em :: 文字スタイル` と `style-check.gm:1` の下に、Golem のレキシカルハイライトの色が付いた抜き書き `@style-def character em` が出た |
