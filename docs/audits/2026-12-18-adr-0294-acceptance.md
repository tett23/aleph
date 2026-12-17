# [ADR 0294](../adr/0294-speed-up-plot-wasm-json-boundary.md) 受け入れ監査記録

[ADR 0294](../adr/0294-speed-up-plot-wasm-json-boundary.md) の実装（PR `#471`、`83a668c`）について、`main` 上でビルド・自動テスト・`./bench/plot/run` の計測結果を確認した。受け入れ条件 A1・A2 をすべて満たしているため、同 ADR の `Status: accepted` を確定する。

## 環境とコマンド

- macOS arm64、リポジトリ `main` (`83a668c`)
- `sh scripts/build-canvas.sh`
- `cargo test --manifest-path canvas-engine/Cargo.toml --locked`
- `npx tsc --noEmit`
- `node --test app/plot/*.test.ts app/editor/canvas-trial/*.test.ts app/csv.test.ts app/keywords.test.ts`
- `./bench/plot/run`
- `adr-guard check-status && adr-guard check-numbers && adr-guard links`

## 確認結果

| 項目 | 結果 | 基準 | 判定 |
| --- | --- | --- | --- |
| `cargo test` (`canvas-engine`) | 38 passed, 0 failed | 全通過（`adr0294_i1_*`–`i3_*` 含む） | 合格 |
| `npx tsc --noEmit` + `node --test` | 144 passed, 0 failed | 型検査・全テスト通過 | 合格 |
| `./bench/plot/run` (`large`, 1000 行) `parseMsMedian` | **3.14 ms** | `<= 20 ms` ([ADR 0294](../adr/0294-speed-up-plot-wasm-json-boundary.md) A1)、`<= 50 ms` (予算) | 合格 |
| `./bench/plot/run` (`large`, 1000 行) `writeMsMedian` | **3.218 ms** | `<= 50 ms` (予算) | 合格 |
| `./bench/plot/run` (`large`, 1000 行) `redrawMsMedian` | **0.85 ms** | `<= 16 ms` (予算) | 合格 |
| `./bench/plot/run` (`large`, 1000 行) `ipcCalls` | **0** | `<= 0` (予算) | 合格 |
| `wasm32-unknown-unknown` 互換と依存固定 | `serde` / `serde_json` を本番 `engine.wasm` から除去し、外部クレート追加なし | `wasm32-unknown-unknown` ビルド成功、`=x.y.z` 固定維持 (A2) | 合格 |
