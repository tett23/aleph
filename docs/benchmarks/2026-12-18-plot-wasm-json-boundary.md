# プロットデータの WebAssembly 境界高速化後の計測（2026-12-18）

[ADR 0294](../adr/0294-speed-up-plot-wasm-json-boundary.md) に基づき、`canvas-engine` の `HashMap<String, String>` 確保と `serde_json` 変換を直接 JSON 読み書きへ置き換えた状態で `./bench/plot/run` を実行して計測した記録である。
詳細な数値は [2026-12-18-plot-wasm-json-boundary.json](2026-12-18-plot-wasm-json-boundary.json) にある。

## 計測条件

- コマンド：`./bench/plot/run`
- 実行環境：macOS、Node.js v26.15.0
- 行数：10 行（`small`）および 1000 行（`large`）、各 21 回計測の中央値

## 結果（1000 行）

| 指標 | 予算 | [ADR 0294](../adr/0294-speed-up-plot-wasm-json-boundary.md) 目標 | 実装前（再計測） | 実装後 | 判定 |
| --- | --- | --- | --- | --- | --- |
| プロットの描き直し（`redrawMsMedian`） | `<= 16` ms | — | 1.082 ms | 1.113 ms | 適合 |
| プロットの読み込み（`parseMsMedian`） | `<= 50` ms | `<= 20` ms | 47.607 ms | 9.812 ms | 適合 |
| プロットの保存（`writeMsMedian`） | `<= 50` ms | — | 13.757 ms | 4.702 ms | 適合 |
| プロットの IPC（`ipcCalls`） | `<= 0` 回 | — | 0 回 | 0 回 | 適合 |

## 結果（10 行）

| 指標 | 実装前（再計測） | 実装後 |
| --- | --- | --- |
| プロットの描き直し（`redrawMsMedian`） | 0.036 ms | 0.033 ms |
| プロットの読み込み（`parseMsMedian`） | 0.123 ms | 0.087 ms |
| プロットの保存（`writeMsMedian`） | 0.081 ms | 0.058 ms |
| プロットの IPC（`ipcCalls`） | 0 回 | 0 回 |
