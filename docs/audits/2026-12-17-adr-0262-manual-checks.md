# [ADR 0262](../adr/0262-stage-problem-row-navigation-and-tool-diagnostics.md) の受けいれ条件の確かめ

macOS で、`main`（コミット `0e56acd`）の隔離デバッグ版（`dev.tett23.aleph.accept`）を起動して確かめた。
[ADR 0262](../adr/0262-stage-problem-row-navigation-and-tool-diagnostics.md) の A1（[ADR 0239](../adr/0239-open-editor-locations-from-problem-rows.md) の A1 と A2）を満たしたため、同 ADR のステータスを `accepted` にする。

## 環境

- アプリ識別子を一時識別子（`dev.tett23.aleph.accept`）に分け、普段の設定やワークスペースと隔離したデバッグ版で起動した。
- 外部ツールは各リポジトリのローカル HEAD からビルドしたバイナリを設定に指定した（`golem` `38116c49a`、`shem` `9eb06bc`、`panini-lint` `f31bdad`、`ktav` `bb199f3`）。

## 結果

| 条件 | 操作 | 結果 |
| --- | --- | --- |
| A1（[ADR 0239](../adr/0239-open-editor-locations-from-problem-rows.md) A1） | 横書きの `sample-book/notes.txt` を開いた状態で「問題」パネルの panini 診断行（`ら抜き言葉：見れる → 見られる proofread [1, 7]`）をクリックした | 対象行（行 1, 列 7）へ移動して表示された |
| A1（[ADR 0239](../adr/0239-open-editor-locations-from-problem-rows.md) A1） | `sample-book/chapters/03.gm`（設定上は縦組み）で「問題」パネルの panini 診断行（`ら抜き言葉：見れる → 見られる proofread [5, 4]`）をクリックした | 対象行（行 5, 列 4）までスクロールして表示された |
| A1（[ADR 0239](../adr/0239-open-editor-locations-from-problem-rows.md) A2） | 「問題」パネルの診断文をドラッグ選択して `Cmd+C` でコピーし、`Tab` と `Enter` で移動ボタン（`↗`）を操作した | クリップボードに診断文が取得でき、移動ボタンから対象行（行 6, 列 1）へ移動できた |
