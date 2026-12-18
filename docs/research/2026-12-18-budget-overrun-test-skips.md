# 予算超過調査：テストのスキップ 3 件の原因と解消経路

## 概要

[予算一覧](../budgets.md) に定めた `テストのスキップ <= 0`（[ADR 0297](../adr/0297-zero-test-skip-budget.md)）に対し、計測対象である `node --test` の実行結果では 3 件のテストがスキップされている。3 件はいずれも [app/preview/proof/shem.test.ts](../../app/preview/proof/shem.test.ts) にあり、環境変数 `ALEPH_TEST_SHEM_WASM` が未設定のときにスキップされる構成となっている。

一次資料の照合により、スキップ理由を示す同ファイル冒頭のコメント「`tett23/shem` のどのリリースにも [shem ADR 0086](https://github.com/tett23/shem/blob/main/docs/adr/0086-webgl2-separation-preview-and-soft-proof.md) の API がまだ無い」は、`v0.1.0-rc12`（公開リリース最新）時点の事実と一致していることが確認できた。一方、`tett23/shem` の `main`（`HEAD`）には `shem_proof_prepare`、`shem_proof_render_paper_xyz`、`shem_open_book` がすでに実装されており、次のリリースまたは `shem.wasm` の直接参照で 3 件のスキップを解消できる状態にある。なお、調査時点の `main` では `node --test` に 2 件の失敗（`ADR 0189 I1`、`ADR 0082 I4`）があり、`scripts/count-test-skips.sh` 自体は非 0 で終了する。

## 範囲と方法

本調査の対象は Aleph リポジトリ `main`（コミット `772a87e`）および依存先 `tett23/shem`（リリース `v0.1.0-rc11`・`v0.1.0-rc12`、ローカル clone `HEAD` `0f9a8a6`）である。予算項目は [docs/budgets.md](../budgets.md) と [docs/adr/0297-zero-test-skip-budget.md](../adr/0297-zero-test-skip-budget.md) を参照し、計測経路は [scripts/count-test-skips.sh](../../scripts/count-test-skips.sh) と [.github/workflows/ci.yml](../../.github/workflows/ci.yml) を確認した。`tett23/shem` 側は GitHub Release API（`gh release list` / `gh release view`）とローカル `git show` / `git grep` で `src/wasm.rs` の公開シンボルを照合した。

```mermaid
flowchart TD
  Start["scripts/count-test-skips.sh"] --> NodeTest["node --test app/ bench/ scripts/"]
  NodeTest --> EnvCheck{"ALEPH_TEST_SHEM_WASM は設定済みか"}
  EnvCheck -- "未設定（既定）" --> Skip3["app/preview/proof/shem.test.ts で 3 件スキップ"]
  EnvCheck -- "設定済み" --> Run3["shem.wasm の実体で 3 件実行"]
  NodeTest --> FailCheck["失敗 2 件のため script 自体は exit 1"]
  Skip3 --> Overrun["合計 skipped 3 > 予算 0（超過）"]
```

## 詳細

| 確認項目 | 確認した事実 | 根拠 | 限界 |
| --- | --- | --- | --- |
| 予算の上限と計測方法 | `テストのスキップ <= 0`、`sh scripts/count-test-skips.sh` で `node --test` と `canvas-engine` の `cargo test` を合算する | `docs/budgets.md` L15、`scripts/count-test-skips.sh` L2-70 | CI の `.github/workflows/ci.yml` は各ジョブで個別にテストを走らせており、`ALEPH_TEST_SHEM_WASM` を渡していない |
| スキップされている 3 件 | `adr0243_i1_spots`（L32）、`adr0243_i1_planes`（L52）、`adr0243_a1_png`（L72）の 3 件が `ALEPH_TEST_SHEM_WASM` 未設定時に `{ skip }` でスキップされる | `app/preview/proof/shem.test.ts` L13-14, L32, L52, L72 | 実際に `ALEPH_TEST_SHEM_WASM` へ `shem` HEAD ビルド済み `shem.wasm` を渡した実行は本調査では行っていない |
| `tools.versions` とリリース資産 | Aleph は `shem v0.1.0-rc11` を固定している。`v0.1.0-rc11` と `v0.1.0-rc12`（2026-12-10 公開）の GitHub Release には `shem.wasm` 資産が含まれる | `tools.versions`、`gh release view v0.1.0-rc11`、`gh release view v0.1.0-rc12` | `scripts/bundle-tools.sh` はネイティブアーカイブのみを取得しており、`shem.wasm` 資産は取得していない |
| `shem` リリースのエクスポート関数 | `v0.1.0-rc11` の `src/wasm.rs` は `shem_open` 等の従来 API のみを含み、`v0.1.0-rc12` にも `shem_proof_prepare`、`shem_proof_render_paper_xyz`、`shem_open_book` は存在しない | `tett23/shem` `v0.1.0-rc11:src/wasm.rs`、`git grep ... v0.1.0-rc12` | なし |
| `shem` `HEAD` のエクスポート関数 | `v0.1.0-rc12` 以降の `86cb492`（2026-12-13）などで `shem_open_book`、`shem_proof_prepare`、`shem_proof_render_paper_xyz` が `src/wasm.rs` に追加され、`HEAD`（`0f9a8a6`）にも含まれる | `tett23/shem` `HEAD:src/wasm.rs` L286, L368, L399 | なし |
| 解消の道筋 | `tett23/shem` で `shem_proof_*` を含む新しいリリースを切り、Aleph の `tools.versions` 更新と CI / テスト取得経路で `shem.wasm` を用意して `ALEPH_TEST_SHEM_WASM`（または既定パス）を解決すれば、環境変数依存のスキップを撤去できる | `app/preview/proof/shem.test.ts` L1-14、`app/preview/proof/wasm.ts` L10-46、`tett23/shem` `HEAD:src/wasm.rs` | `tett23/shem` 側のリリース作成が前提となる |

## 再現と残る問い

Aleph ルート（`772a87e`）で `sh scripts/count-test-skips.sh` を実行すると、`node --test` が `tests 2040`、`pass 2035`、`fail 2`、`skipped 3` を出力したうえで終了コード 1 で停止した（失敗は `ADR 0189 I1` と `ADR 0082 I4`）。このため、スクリプトの最終行である合計値出力には到達せず、`node --test` の TAP サマリからスキップ 3 件を確認している。

残る問いは、`tett23/shem` の次期リリース（`v0.1.0-rc12` 以降）公開後に `shem.wasm` を `tools.versions` と `scripts/bundle-tools.sh`（またはテスト専用取得スクリプト）で取得し、実物テスト 3 件を常時実行へ切り替える際に既存のテスト契約（[ADR 0243](../adr/0243-soft-proof-controls.md)）と完全に噛み合うかの実機確認である。

## 参考文献

- [P1] Aleph リポジトリ `docs/budgets.md` L15（コミット `772a87e`、2026-12-18 参照）。
- [P2] Aleph リポジトリ `docs/adr/0297-zero-test-skip-budget.md`（コミット `772a87e`、2026-12-18 参照）。
- [P3] Aleph リポジトリ `app/preview/proof/shem.test.ts` L1-85（コミット `772a87e`、2026-12-18 参照）。
- [P4] Aleph リポジトリ `scripts/count-test-skips.sh` L1-70、`tools.versions`、`scripts/bundle-tools.sh` L260-291、`.github/workflows/ci.yml`（コミット `772a87e`、2026-12-18 参照）。
- [P5] `tett23/shem` GitHub Releases `v0.1.0-rc11`（`86d58ff`）および `v0.1.0-rc12`（`e58a86d`、2026-12-10 公開）、`gh release view` により 2026-12-18 参照。
- [P6] `tett23/shem` ローカル clone `src/wasm.rs`（`v0.1.0-rc11`、`v0.1.0-rc12`、`86cb492`、`HEAD` `0f9a8a6`、2026-12-18 参照）。
