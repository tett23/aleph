# プロットデータ規則のクリーン環境での再計測と内訳調査（2026-12-18）

[前回の計測](2026-12-18-plot-data-rules-local.md) で報告された [ADR 0280](../adr/0280-run-plot-data-rules-in-the-webview-rust-core.md) の予算超過について、並列ビルド等の高負荷がないクリーンな状態で `./bench/plot/run` および処理段階別の内訳を再計測した。
詳細数値は [2026-12-18-plot-data-rules-clean-recheck.json](2026-12-18-plot-data-rules-clean-recheck.json) にある。

## 計測条件

- コマンド：`./bench/plot/run`（および段階別 `performance.now()` 計測）
- 実行環境：macOS、Node.js v26.15.0
- 行数：10 行（`small`）および 1000 行（`large`）、各 21 回計測の中央値

## 結果（1000 行）

| 指標 | 予算 | 前回計測 | 今回の再計測 | 判定 |
| --- | --- | ---: | ---: | --- |
| プロットの描き直し（`redrawMsMedian`） | `<= 16` ms | 61.704 ms | 1.082 ms | 適合 |
| プロットの読み込み（`parseMsMedian`） | `<= 50` ms | 302.396 ms | 47.607 ms | 適合 |
| プロットの保存（`writeMsMedian`） | `<= 50` ms | 179.818 ms | 13.757 ms | 適合 |
| プロットの IPC（`ipcCalls`） | `<= 0` 回 | 0 回 | 0 回 | 適合 |

## 内訳と考察

- 段階別計測（1000 行、中央値）では、`parsePlot` 全体が 43.845 ms（別回 17.597 ms）に対し、JS 側の `JSON.stringify` は 0.250 ms、`JSON.parse` は 2.937 ms であった。
- `redrawMsMedian`（`namesCells` を含む）は 1.082 ms、`writeMsMedian` は 13.757 ms で十分な余裕がある一方、`parseMsMedian` は 17.6〜47.6 ms と予算上限 50 ms に近く、並列ビルドなど CPU 競合下では前回のように超過しやすい。
- `parsePlot` の主な時間は Wasm 境界の `canvas-engine/src/plot.rs` における 1000 行×14 列分の `HashMap<String, String>` 生成と `serde_json` 往復が占めており、今後の余裕確保では行ごとの `HashMap` 割り当て削減（列配列での受け渡しなど）が有効である。
