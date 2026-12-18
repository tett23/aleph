# 予算

Aleph の性能の予算の一覧である。
予算を決めるのは ADR で、この一覧と ADR が食い違うときは ADR が正である。
値を変えるときは、ADR と同じ変更でこの一覧も変える。

| 名前 | 指標と単位 | 比較 | 値 | 計測のコマンド | ADR |
| --- | --- | --- | --- | --- | --- |
| アシスタントの起動からの答え | 起動からの最初の答えまでの時間の p95 (ミリ秒) | `<=` | 320000 | `bench/assistant/run --metric first-answer-ms-p95` | [ADR 0081](adr/0081-assistant-with-local-llm-and-connectors.md) A7、[ADR 0086](adr/0086-qwen3-5-4b-as-provisional-default-model.md) I5 |
| アシスタントの答え | 起動した後の答えまでの時間の p95 (ミリ秒) | `<=` | 200000 | `bench/assistant/run --metric answer-ms-p95` | [ADR 0081](adr/0081-assistant-with-local-llm-and-connectors.md) A7、[ADR 0086](adr/0086-qwen3-5-4b-as-provisional-default-model.md) I5 |
| アシスタントのメモリ | `llama-server` の最大の RSS (MB) | `<=` | 5300 | `bench/assistant/run --metric peak-rss-mb` | [ADR 0081](adr/0081-assistant-with-local-llm-and-connectors.md) A7、[ADR 0086](adr/0086-qwen3-5-4b-as-provisional-default-model.md) I5 |
| プロットの描き直し | 行が 1000 のプロットで、セルを一つ編集してから表を描き直すまでの時間の中央値 (ミリ秒) | `<=` | 16 | `bench/plot/run --metric redraw-ms-median` | [ADR 0280](adr/0280-run-plot-data-rules-in-the-webview-rust-core.md) A2 |
| プロットの読み込み | 行が 1000 の CSV に `parsePlot` をかける時間の中央値 (ミリ秒) | `<=` | 50 | `bench/plot/run --metric parse-ms-median` | [ADR 0280](adr/0280-run-plot-data-rules-in-the-webview-rust-core.md) A2 |
| プロットの保存 | 行が 1000 のプロットに `writePlot` をかける時間の中央値 (ミリ秒) | `<=` | 50 | `bench/plot/run --metric write-ms-median` | [ADR 0280](adr/0280-run-plot-data-rules-in-the-webview-rust-core.md) A2 |
| プロットの IPC | 表を開いてからセルを一つ編集して保存するまでに、規則のために増える app コマンドの呼び出しの回数 | `<=` | 0 | `bench/plot/run --metric ipc-calls` | [ADR 0280](adr/0280-run-plot-data-rules-in-the-webview-rust-core.md) A2 |
| テストのスキップ | node --test の skipped と canvas-engine の cargo test の ignored の合計 (件) | `<=` | 0 | `sh scripts/count-test-skips.sh` | [ADR 0297](adr/0297-zero-test-skip-budget.md) A1 |
