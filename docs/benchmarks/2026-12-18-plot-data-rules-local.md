# プロットデータ規則の WebAssembly 移行前後の計測（2026-12-18）

[ADR 0280](../adr/0280-run-plot-data-rules-in-the-webview-rust-core.md) に基づき、移行前の TypeScript 実装と移行後の WebView 内 Rust WebAssembly 実装（セル一括分割を含む）で `./bench/plot/run` を実行して計測した記録である。
詳細な数値は [2026-12-18-plot-data-rules-local.json](2026-12-18-plot-data-rules-local.json) にある。

## 計測条件

- コマンド：`./bench/plot/run`
- 実行環境：macOS、Node.js v26.15.0
- 行数：10 行（`small`）および 1000 行（`large`）、各 21 回計測の中央値

## 結果（1000 行）

| 指標 | 予算 | 移行前 | 移行後 | 判定 |
| --- | --- | --- | --- | --- |
| プロットの描き直し（`redrawMsMedian`） | `<= 16` ms | 2.257 ms | 61.704 ms | 超過 |
| プロットの読み込み（`parseMsMedian`） | `<= 50` ms | 140.036 ms | 302.396 ms | 超過 |
| プロットの保存（`writeMsMedian`） | `<= 50` ms | 4.203 ms | 179.818 ms | 超過 |
| プロットの IPC（`ipcCalls`） | `<= 0` 回 | 0 回 | 0 回 | 適合 |

## 結果（10 行）

| 指標 | 移行前 | 移行後 |
| --- | --- | --- |
| プロットの描き直し（`redrawMsMedian`） | 0.045 ms | 0.063 ms |
| プロットの読み込み（`parseMsMedian`） | 0.1 ms | 0.511 ms |
| プロットの保存（`writeMsMedian`） | 0.065 ms | 0.271 ms |
| プロットの IPC（`ipcCalls`） | 0 回 | 0 回 |
