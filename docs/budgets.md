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
| フォントの検索の待ち | ライブラリのフォントの検索を始めてから、終わらない検索を打ち切るまでの上限 (秒) | `<=` | 10 | `sed -n 's/^pub(crate) const SEARCH_LIMIT_SECONDS: u64 = \([0-9]*\);$/\1/p' src-tauri/src/ktav_library.rs` | [ADR 0327](adr/0327-never-leave-the-font-search-waiting-without-end.md) |
| Windows で保留の機能とテスト | `windows-pending` の印を付けたテストと `platform::unsupported(` の呼び出しの合計 (件) | `<=` | 72 | `sh scripts/count-windows-pending.sh` | [ADR 0336](adr/0336-confine-os-differences-and-refuse-what-windows-cannot-keep.md) |

## 値の理由

フォントの検索の待ちの上限は、ロックの待ちと ktav の実行を合わせた全体にかかる。
値は、ふつうの検索の時間を測って決めた。
2026-12-22 に macOS で、`~/.local/bin/ktav`（1.0.0-rc9）を、使い捨ての `--state-dir` と `--catalog-dir`、カタログ 1（3 件）、システムフォント 689 件で、検索対象ごとに 7 回動かした。
計測の終わりの 1 分間のロードアベレージは 162 で、ほかのビルドが CPU を使い切っていた。

| 検索対象 | 最短 (秒) | 最長 (秒) |
| --- | --- | --- |
| カタログ | 0.007 | 0.010 |
| 手元のフォント | 0.008 | 0.020 |
| 取り込み済み | 0.009 | 0.019 |
| システムフォント | 0.063 | 0.088 |
| すべて | 0.067 | 0.133 |

カタログが空のときの最長は、システムフォントの 0.149 秒だった。
写したばかりの ktav の最初の実行は 0.493 秒かかり、二回目は 0.010 秒だった。
Aleph の一回の検索は、ktav を多くても 2 回動かす。
そのため 10 秒は、測った中でいちばん遅い実行を 2 回続けた時間（約 1 秒）の約 10 倍で、遅い機械の正しい検索を打ち切りにくい。
一方、10 秒より長くすると、止まった検索に気づくのがそのぶん遅れる。

## 手動のアクセシビリティ検査

この表は検査を指示されたときに、行にある計測コマンドで確かめる。定期 CI が読む先頭の表から分けて記録する。

| 名前 | 指標と単位 | 比較 | 値 | 計測のコマンド | ADR |
| --- | --- | --- | --- | --- | --- |
| 直接 PDF のページ番号 | 4.5:1 未満のページ番号のコントラスト不足（件） | `<=` | 0 | `node scripts/measure-direct-pdf-accessibility.mjs --metric caption-contrast-failures` | [ADR 0358](adr/0358-make-direct-pdf-preview-readable-and-keep-focus.md) A2 |
| 直接 PDF の操作と描画の切り替え | 直接 PDF 操作中のフォーカス喪失（件） | `<=` | 0 | `node scripts/measure-direct-pdf-accessibility.mjs --metric focus-losses` | [ADR 0358](adr/0358-make-direct-pdf-preview-readable-and-keep-focus.md) A3 |

## 手元のマシンで測る予算

次の予算は、空いた M1 Max の壁時計で決めたので、CI では確かめない。
シートのプレビューを速さに関わる形で変えたときに、手元で測る。
手順とスクリプトは、最後の計測の記録にある。

| 名前 | 上限 | ADR | 最後の計測 |
| --- | --- | --- | --- |
| 開いているシートのプレビュー | 30 ページまでのシートで、打ち終わってから新しいページが見えるまでが、5 回の中央値で 3 秒 | [ADR 0361](adr/0361-preview-only-the-open-sheet.md) A1 | [2026-12-31](benchmarks/2026-12-31-sheet-preview-on-a-free-machine.md)：画像の差し替えを除いて 1.1 秒から 1.5 秒 |
