# ADR 0297: テストのスキップ件数を 0 件以下の予算として管理する

Status: accepted-pending

## 文脈

Aleph では、守るべき数値の上限や下限を予算として [docs/budgets.md](../budgets.md) に登録し、`tett23/dotfiles` の `bin/budget-check` で継続的に計測して違反を Issue に記録している（[ADR 0081](0081-assistant-with-local-llm-and-connectors.md)、[ADR 0085](0085-run-assistant-benchmark-nightly.md)、[ADR 0280](0280-run-plot-data-rules-in-the-webview-rust-core.md)）。
しかし、自動テストの実行において環境変数や外部成果物の不在を理由にテストがスキップされても、テストランナーは終了コード 0 で成功を返すため、未検証の項目が CI 上で見過ごされる。

実際、現在の [app/preview/proof/shem.test.ts](../../app/preview/proof/shem.test.ts) では、環境変数 `ALEPH_TEST_SHEM_WASM` が未設定のときに 3 件のテストがスキップされている。
そのため、決定論的に計測できる自動テストのスキップ件数を 0 件以下の予算として定義し、未検証のまま残っているテストを `bin/budget-check` で機械的に検出して記録する仕組みが必要である。

## 調査した事項

現在のリポジトリでスキップされているテストと、予算計測の仕組みを調査した結果は次のとおりである。

- **`node --test` におけるスキップの実態**: `rg` で `app/`、`bench/`、`scripts/` 配下の `*.test.ts` を検索したところ、テストをスキップする記述は [app/preview/proof/shem.test.ts](../../app/preview/proof/shem.test.ts) のみに存在した。
  環境変数 `ALEPH_TEST_SHEM_WASM` を設定せずに `node --test app/preview/proof/shem.test.ts` を実行すると、8 件のテストのうち 3 件（`adr0243_i1_spots`、`adr0243_i1_planes`、`adr0243_a1_png`）が `{ skip }` によりスキップされ、`tests 8`、`pass 5`、`fail 0`、`skipped 3`、`todo 0` と出力される。
  また、`app/preview/`、`bench/`、`scripts/` 配下の `*.test.ts` を `node --test --test-reporter=tap` で実行した結果は `tests 249`、`pass 246`、`fail 0`、`skipped 3`、`todo 0` であった。
- **`canvas-engine` の `#[ignore]` の実態**: `cargo test --manifest-path canvas-engine/Cargo.toml --locked` を実行したところ、`38 passed; 0 failed; 0 ignored` であり、スキップされるテストは 0 件であった。
- **`src-tauri` の `#[ignore]` と [scripts/run-ignored-adr-tests.sh](../../scripts/run-ignored-adr-tests.sh) の関係**: `rg` で `src-tauri/` を検索したところ、`#[ignore]` の付いたテストは 7 件存在した。
  内訳は、`src-tauri/src/git/remote/transport_tests.rs` に 3 件、`src-tauri/src/project_init/tests.rs` に 2 件、`src-tauri/src/assistant_trial.rs` に 1 件、`src-tauri/src/llama.rs` に 1 件である。
  このうち ADR 番号を名前に持つ 5 件は、[ADR 0211](0211-run-every-numbered-check-in-ci.md) に基づいて [scripts/run-ignored-adr-tests.sh](../../scripts/run-ignored-adr-tests.sh) がローカルの SSH と HTTPS のテストサーバおよび同梱 Golem を用意して CI の `checks-macos` ジョブで実行しており、[scripts/check-ci-coverage.test.ts](../../scripts/check-ci-coverage.test.ts) が実行漏れを検査している。
  残る 2 件（`assistant_trial.rs` と `llama.rs`）は ADR 番号を持たず、同梱の `llama-server` と数 GB のモデルを要するため、[ADR 0211](0211-run-every-numbered-check-in-ci.md) で対象外とされている。
- **予算の一覧と `bin/budget-check` の仕様**: [docs/budgets.md](../budgets.md) は `| 名前 | 指標と単位 | 比較 | 値 | 計測のコマンド | ADR |` の形式の表を持ち、`計測のコマンド` にはリポジトリのルートで実行したときに標準出力の最後の行へ一つの数値を出力するコマンドを書く。
  CI では `.github/workflows/assistant-bench.yml` の `budget-measure` ジョブが `.dotfiles/bin/budget-check --measure-to` を実行し、`budget-report` ジョブが `--report-from` で違反を Issue に記録する。

## 実装すること

本 ADR では、対象とするテスト実行におけるスキップ件数の合計（以下「テストスキップ件数」と呼ぶ）を 0 件以下の予算として定める。

### 対象とするテスト実行

CI と `bin/budget-check` の両環境で外部サーバや数 GB のモデルに依存せず決定論的に計測できる次の 2 系統を対象とする。

1. `node --test` 全体（`app/`、`bench/`、`scripts/` 配下の `*.test.ts`）における `skipped` 件数。
2. `cargo test --manifest-path canvas-engine/Cargo.toml --locked` における `ignored` 件数。

### 計測コマンドとスクリプト

リポジトリのルートで実行する計測コマンドとして `sh scripts/count-test-skips.sh` を追加する。
このスクリプトは、必要に応じて `sh scripts/build-canvas.sh` を実行したうえで、対象とする 2 系統のテストを順に実行し、`node --test` の `skipped` 件数と `canvas-engine` の `cargo test` の `ignored` 件数を合算して、非負の整数値のみを標準出力の最終行に出力する。
テストの実行自体が失敗した場合、またはスキップ件数を示す集計行を解析できなかった場合は、誤って `0` を出力せずに 0 でない終了コードで終了する。

### 予算の一覧への追記と `bin/budget-check` 連携

[docs/budgets.md](../budgets.md) への追記は、本 ADR が採択されて `accepted-pending` となった後の実装 PR において、`scripts/count-test-skips.sh` の追加と同時に同じ変更で行う。
そのため、`Status: proposed` の時点では [docs/budgets.md](../budgets.md) を変更しない。
実装時に [docs/budgets.md](../budgets.md) へ追加する行は次の形式とする。

```markdown
| テストのスキップ | node --test の skipped と canvas-engine の cargo test の ignored の合計 (件) | <= | 0 | `sh scripts/count-test-skips.sh` | [ADR 0297](adr/0297-zero-test-skip-budget.md) A1 |
```

`bin/budget-check` はこの行を読み取って `sh scripts/count-test-skips.sh` を実行し、`<= 0` と照合する。
これにより、現状の [app/preview/proof/shem.test.ts](../../app/preview/proof/shem.test.ts) における `ALEPH_TEST_SHEM_WASM` 未設定時の 3 件の `skip` は合計 `3` 件として計測され、予算違反として Issue に検出して記録される。
あわせて、`.github/workflows/assistant-bench.yml` の `budget-measure` ジョブで `cargo test --manifest-path canvas-engine/Cargo.toml --locked` が実行できるよう、実装 PR で Rust ツールチェーンの利用可否を確認して必要な設定を整える。

## 実装しないこと

- `src-tauri` の `#[ignore]` テスト 7 件を今回の予算の計測対象に含めること。
  ADR 番号を持つ 5 件は [scripts/run-ignored-adr-tests.sh](../../scripts/run-ignored-adr-tests.sh) で実行されており、残る 2 件は数 GB のモデルに依存するため [ADR 0211](0211-run-every-numbered-check-in-ci.md) で対象外とされているためである。
  将来 `src-tauri` 側で無許可の `#[ignore]` を禁止する場合は、別の ADR で扱う。
- [app/preview/proof/shem.test.ts](../../app/preview/proof/shem.test.ts) の 3 件のスキップ自体を本 ADR の実装で解消すること。
  これらは `shem.wasm` のソフトプルーフ API 対応後に別変更で解消し、それまでのあいだ本予算によって未検証状態を可視化する。
- `Status: proposed` の時点で [docs/budgets.md](../budgets.md) またはワークフローファイルを変更すること。

## CLI の呼び出しとヘルプ

`scripts/count-test-skips.sh` は引数なしで呼び出す。
オプション解析や `--help` 表示は持たず、標準出力の最終行に整数値のみを出力する契約とする。

```sh
$ sh scripts/count-test-skips.sh
3
```

## 不変条件

- I1: `count-test-skips.sh` の集計処理は、`node --test` の `skipped` 件数と `canvas-engine` の `cargo test` の `ignored` 件数を非負整数として加算し、その合計を標準出力の最終行に出力する。
- I2: いずれかのテスト実行コマンドが 0 以外の終了コードで終了した場合、または集計行から件数を取得できなかった場合、`count-test-skips.sh` は 0 以外の終了コードで終了する。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `skipped=0` かつ `ignored=0` | 最終行に `0` を出力して終了コード 0 で終わる | I1 |
| `skipped=3` かつ `ignored=0` | 最終行に `3` を出力して終了コード 0 で終わる | I1 |
| `skipped=0` かつ `ignored=2` | 最終行に `2` を出力して終了コード 0 で終わる | I1 |
| テスト実行が非ゼロ終了、または集計行が欠落 | 終了コード非ゼロで終わり、`0` を出力しない | I2 |

## 受けいれ条件

- A1: `sh scripts/count-test-skips.sh` が標準出力の最終行に出力するテストスキップ件数が `0` 以下（`<= 0`）である。
  この条件は [docs/budgets.md](../budgets.md) に登録して `bin/budget-check` で計測して記録し、現状の [app/preview/proof/shem.test.ts](../../app/preview/proof/shem.test.ts) の 3 件のスキップは `3` として予算違反に検出される。
- A2: [docs/budgets.md](../budgets.md) に追加する行が `| 名前 | 指標と単位 | 比較 | 値 | 計測のコマンド | ADR |` の形式と `[ADR 0297](adr/0297-zero-test-skip-budget.md) A1` 参照を満たし、`bin/budget-check --measure-to` で計測と判定が動作する。

## テスト設計

- I1 と I2 を確かめる単体テスト（`scripts/count-test-skips.test.ts`）を追加し、集計ロジックに対して境界の入力の表にある各組み合わせ（`0 + 0`、`3 + 0`、`0 + 2`、集計行欠落、コマンド失敗）を検証する。
- A1 と A2 は、実装 PR においてリポジトリのルートで `sh scripts/count-test-skips.sh` を実行し、現状の `shem.test.ts` のスキップ 3 件を反映した `3` が標準出力の最終行に出力されることと、`bin/budget-check --measure-to` がこの予算を計測して `3 <= 0` の違反として記録できることを確かめる。

## トレードオフ

現状で [app/preview/proof/shem.test.ts](../../app/preview/proof/shem.test.ts) に 3 件のスキップが存在するため、本予算の実装直後から `shem.wasm` がソフトプルーフ API を備えるまでのあいだ、`bin/budget-check` は `budget-violation` の Issue で違反を報告し続ける。
しかし、未検証のテストが暗黙に放置される状態を可視化することが本予算の目的であるため、この挙動を許容する。

また、`src-tauri` の `#[ignore]` を計測対象から外したため、`src-tauri` 側に新しい `#[ignore]` が追加されても本予算では直接検出できない。
ただし、ADR 番号を持つ `#[ignore]` テストの実行漏れは [ADR 0211](0211-run-every-numbered-check-in-ci.md) と [scripts/check-ci-coverage.test.ts](../../scripts/check-ci-coverage.test.ts) が既に防いでいる。

## 参考文献

- [ADR 0081: 下部パネルに、ローカル LLM で動くアシスタントを置く](0081-assistant-with-local-llm-and-connectors.md)
- [ADR 0085: アシスタントの計測と予算の確かめを、毎晩一度にする](0085-run-assistant-benchmark-nightly.md)
- [ADR 0211: 番号の付いた確かめをすべて CI で動かす](0211-run-every-numbered-check-in-ci.md)
- [ADR 0243: 本組プレビューで版と印刷条件を選ぶ](0243-soft-proof-controls.md)
- [ADR 0280: プロットのデータの規則を WebView の Rust の実装で行う](0280-run-plot-data-rules-in-the-webview-rust-core.md)
- [tett23/dotfiles ADR 0128: CI で予算を確かめる](https://github.com/tett23/dotfiles/blob/c4afd3b2dfeaaed088398a75f98e0334cf2a4c39/docs/adr/0128-budget-check-in-ci.md)
