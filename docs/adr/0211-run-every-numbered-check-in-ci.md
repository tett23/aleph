# ADR 0211: 番号の付いた確かめをすべて CI で動かす

Status: superseded-pending [{"part":"app/ed/fixtures/ を確かめの対象にすること","by":["docs/adr/0236-make-the-canvas-editor-the-only-editor.md"]}]

## 文脈

Aleph の不変条件と受けいれ条件の確かめは、三つの形で書かれている。
node のテストと cargo test、WebKit で動かす確かめのページ (`app/fixtures/`)、環境を用意したときだけ動く `#[ignore]` の Rust のテストである。
CI の `app` ジョブが動かすのは、一つめの形 (node のテストと cargo test) のうち、`#[ignore]` でないものだけである。

2026-12-08 の ADR 違反の監査 ([docs/audits/2026-12-08-conformance-audit.md](../audits/2026-12-08-conformance-audit.md) の指摘 4) は、残りの二つの形の確かめが、どこでも機械で動いていないと指摘した。
[ADR 0105](0105-use-libgit2-without-git-executable.md) A3 は、`#[ignore]` のテストにしか無い。
[ADR 0105](0105-use-libgit2-without-git-executable.md) I6、I7 と [ADR 0101](0101-initialize-workspace-root-as-golem-project.md) I1、I3 は、ほかのテストも持つが、同梱の道具や実際の接続を使う確かめは `#[ignore]` のテストにしか無い。
[ADR 0164](0164-refine-the-catalog-font-specimen-panel.md)、[0180](0180-preview-imported-fonts.md)、[0181](0181-select-font-search-sources.md)、[0183](0183-steady-canvas-editor-display.md)、[0188](0188-keep-the-toolbar-clear-of-window-buttons.md) などの番号は、確かめのページにしか無い。
動かす場が無いと、実装が変わって確かめが落ちても誰も気付かない。

この ADR は、ADR の番号を持つ確かめを、すべて CI で動かす。

## 調査した事項

確かめたのは、コミット [626bca1](https://github.com/tett23/aleph/tree/626bca1) である。

### CI

- `app` ジョブは `macos-15` で、型の検査、node のテスト、`npm run build`、rustfmt、clippy、`cargo test --locked`、Canvas のエンジンのテストを動かす ([.github/workflows/ci.yml:93-175](https://github.com/tett23/aleph/blob/626bca1/.github/workflows/ci.yml#L93-L175))。
- ワークフローに、`--ignored`、`ALEPH_TEST_GOLEM`、`git-transport-fixtures`、`fixtures`、`check-*-webkit` は無い (監査の指摘 4)。

### `#[ignore]` のテスト

`rg -n "#\[ignore" src-tauri/src` は七件を返した。

| テスト | 要るもの | ADR の番号 |
| --- | --- | --- |
| [src-tauri/src/git/remote/transport_tests.rs:106](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/git/remote/transport_tests.rs#L106) | 127.0.0.1 の SSH のサーバー | [ADR 0105](0105-use-libgit2-without-git-executable.md) A3、I6、I7 |
| [src-tauri/src/git/remote/transport_tests.rs:163](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/git/remote/transport_tests.rs#L163) | 信頼しない証明書の HTTPS のサーバー | [ADR 0105](0105-use-libgit2-without-git-executable.md) I6 |
| [src-tauri/src/git/remote/transport_tests.rs:181](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/git/remote/transport_tests.rs#L181) | 信頼する証明書の HTTPS のサーバー | [ADR 0105](0105-use-libgit2-without-git-executable.md) A3、I6、I7 |
| [src-tauri/src/project_init/tests.rs:206](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/project_init/tests.rs#L206) | 同梱の Golem (`ALEPH_TEST_GOLEM`) | [ADR 0101](0101-initialize-workspace-root-as-golem-project.md) I1 |
| [src-tauri/src/project_init/tests.rs:262](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/project_init/tests.rs#L262) | 同梱の Golem (`ALEPH_TEST_GOLEM`) | [ADR 0101](0101-initialize-workspace-root-as-golem-project.md) I3 |
| [src-tauri/src/llama.rs:1064](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/llama.rs#L1064) | 同梱の llama-server とモデル | 無し |
| [src-tauri/src/assistant_trial.rs:18](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/assistant_trial.rs#L18) | 同梱の llama-server とモデル | 無し |

- SSH と HTTPS のサーバーを作って `#[ignore]` のテストを動かすスクリプトは、`scripts/git-transport-fixtures/` にある。
  要るものは、macOS、Git、Ruby と WEBrick と OpenSSL、OpenSSH、Clang、Security framework である ([scripts/git-transport-fixtures/README.md](https://github.com/tett23/aleph/blob/626bca1/scripts/git-transport-fixtures/README.md))。
- `#[ignore]` でないテストで同じ番号を持つものは、[ADR 0105](0105-use-libgit2-without-git-executable.md) I6 ([app/git-workflow.test.ts:21](https://github.com/tett23/aleph/blob/626bca1/app/git-workflow.test.ts#L21)、`:31`)、I7 ([src-tauri/src/git/remote.rs:442](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/git/remote.rs#L442))、[ADR 0101](0101-initialize-workspace-root-as-golem-project.md) I1 ([src-tauri/src/project_init/tests.rs:25](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/project_init/tests.rs#L25)、`:151`)、I3 ([src-tauri/src/project_init/tests.rs:57](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/project_init/tests.rs#L57) など) である。
  [ADR 0105](0105-use-libgit2-without-git-executable.md) A3 を名前に持つテストは、`transport_tests.rs:107` と `:182` の `#[ignore]` の二つだけである。
- 同梱の Golem は、`scripts/bundle-tools.sh` が `src-tauri/resources/` に入れる。

### 確かめのページ

`rg -c "ADR [0-9]{4}" app/fixtures app/ed/fixtures` の結果は次のとおりである。

| ページ | ADR を含む行 | 動かし方 |
| --- | --- | --- |
| `app/fixtures/catalog-specimen.ts` | 42 | `scripts/check-catalog-specimen-webkit.sh` |
| `app/fixtures/diff-hover.ts` | 34 | `scripts/check-diff-hover-webkit.sh` |
| `app/ed/fixtures/selection-decoration.ts` | 25 | WebKit の probe (起動の書き方の記載が無い) |
| `app/fixtures/page-preview.ts` | 13 | WebKit の probe (起動の書き方の記載が無い) |
| `app/fixtures/canvas-gutter.ts` | 8 | `scripts/check-diff-hover-webkit.sh` にページを渡す。先に `scripts/build-canvas.sh` |
| `app/fixtures/canvas-steady.ts` | 7 | 同上 |
| `app/fixtures/tree-drag.ts` | 7 | `scripts/check-tree-drag-webkit.sh` |
| `app/fixtures/notice-fold.ts` | 5 | Vite の開発のサーバーとブラウザ |
| `app/fixtures/window-buttons.ts` | 5 | `scripts/check-diff-hover-webkit.sh` か、Vite の開発のサーバーとブラウザ |
| `app/fixtures/file-preview-scroll.ts` | 1 | WebKit の probe (起動の書き方の記載が無い) |
| `app/fixtures/git-project-settings.ts` | 1 (`.html` と `check-git-project-settings.mjs`) | リモートデバッグを付けた Chrome |

- `scripts/check-diff-hover-webkit.sh` は、Vite でページを一つの HTML にまとめ、`swiftc` で WKWebView を持つ probe を作って動かす ([scripts/check-diff-hover-webkit.sh:1-20](https://github.com/tett23/aleph/blob/626bca1/scripts/check-diff-hover-webkit.sh#L1-L20))。
  probe は `report` のメッセージで結果を受け、`"ok":true` を含めば終了コード 0、含まなければ 1、20 秒の時間切れで 2 を返す ([scripts/check-diff-hover-webkit.sh:89](https://github.com/tett23/aleph/blob/626bca1/scripts/check-diff-hover-webkit.sh#L89)、[:98-100](https://github.com/tett23/aleph/blob/626bca1/scripts/check-diff-hover-webkit.sh#L98-L100))。
- GitHub の `macos-15` のランナーで WKWebView のウィンドウを作れるかは、確かめていない (未確認)。

## 実装すること

### 確かめのページを一つのスクリプトで動かす

`scripts/check-fixtures-webkit.sh` を足す。
スクリプトは、`app/fixtures/` と `app/ed/fixtures/` のページのうち、対象のページを順に WebKit の probe で動かし、どれか一つでも失敗か時間切れなら 0 でない終了コードで終わる。
Canvas のページの前には `scripts/build-canvas.sh` を一度だけ動かす。

対象のページは、ページの `.ts` か `.mjs` に、`ADR` と四桁の数で始まる文字列のリテラルを持つものとする。
検査の関数の名前は、ページによって `check(`、`run(`、`expect(` と違うので、関数の名前では選ばない。

Chrome や Vite の開発のサーバーで動かすページ (`notice-fold`、`git-project-settings`) は、WebKit の probe の `report` のメッセージで結果を渡す形に直す。
`window-buttons` も、probe の形で動くことをこのスクリプトで確かめる。

`catalog-specimen` の Andika と Sofel を使う検査は、今のとおり引数を渡したときだけ動かす。
CI では引数を渡さない。
引数が要る検査の番号には、引数なしで動く検査を一つ以上足す。

### `#[ignore]` の ADR のテストを動かす

`scripts/run-ignored-adr-tests.sh` を足す。
スクリプトは次を順に動かす。

1. `cargo test --manifest-path src-tauri/Cargo.toml --lib --no-run` でテストの実行ファイルを作る。
2. `scripts/git-transport-fixtures/run-ssh.sh` と `run-https.sh` に実行ファイルを渡す。
3. `scripts/bundle-tools.sh` で入れた Golem を `ALEPH_TEST_GOLEM` にして、`project_init::tests::adr0101_i1_bundled_golem_generates_the_manifest_for_the_registered_directory_name` と `project_init::tests::adr0101_i3_malformed_generated_manifest_never_reaches_the_root` を、テストのパスの全体と `--ignored --exact` で動かす。

どの段も、動いたテストの数を出力から読み、0 なら失敗として終わる。
名前の誤りで何も動かずに成功することを防ぐためである。

`llama.rs` と `assistant_trial.rs` の二つは、ADR の番号を持たないので、このスクリプトに入れない。

### CI のジョブを足す

`.github/workflows/ci.yml` に `checks-macos` のジョブを足す。
ジョブは `app` と同じく `changes` の後に、文書だけの変更でないときに `macos-15` で動き、`scripts/check-fixtures-webkit.sh` と `scripts/run-ignored-adr-tests.sh` を動かす。
Ruby の WEBrick が無ければ、ジョブの中で `gem install webrick` で入れる。
`app` ジョブとは別のジョブにし、二つを並べて動かす。

### 漏れを確かめる

`scripts/check-ci-coverage.test.ts` を足し、CI の `app` ジョブの node のテストとして動かす。
テストは、ADR の番号を持つ文字列のリテラルを含むページがすべて `check-fixtures-webkit.sh` の対象になること、ADR の番号を名前に持つ `#[ignore]` のテストがすべて `run-ignored-adr-tests.sh` で動くことを確かめる。

## 実装しないこと

- llama.cpp とモデルを使う二つの `#[ignore]` のテストを CI で動かすこと。
  ADR の番号を持たず、モデルの取得に数 GB の通信が要る。
  夜の計測のワークフロー (`assistant-bench.yml`) がアシスタントを見ている。
- 確かめのページを node のテストに移すこと。
  ページの検査は、WebKit の配置と描画を見るためにある。
- Linux のランナーで動かすこと。
  WKWebView と Security framework は macOS にしか無い。

## 不変条件

- I1: `.ts` か `.mjs` に、`ADR` と四桁の数で始まる文字列のリテラルを持つ確かめのページは、どれも `scripts/check-fixtures-webkit.sh` の対象になる。
- I2: ADR の番号を名前に持つ `#[ignore]` のテストは、どれも `scripts/run-ignored-adr-tests.sh` で動く。
- I3: `scripts/check-fixtures-webkit.sh` は、対象のページの一つでも失敗するか時間切れになると、0 でない終了コードで終わる。
- I4: `scripts/check-fixtures-webkit.sh` は、対象のページがすべて成功すると、終了コード 0 で終わる。
- I5: `scripts/run-ignored-adr-tests.sh` は、どれかの段で動いたテストの数が 0 のとき、0 でない終了コードで終わる。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `check("ADR 0001 I1: x")` を含む新しいページ | 対象に入る | I1 |
| `run("ADR 0001 I1: x", …)` を含む新しいページ | 対象に入る | I1 |
| ADR の番号で始まる文字列を含まないページ | 対象に入らない | I1 |
| `#[ignore]` の `adr0001_i1_x` を足す | スクリプトで動かないとテストが落ちる | I2 |
| `#[ignore]` の `a_real_answer_…` (番号なし) | 対象に入らない | I2 |
| 失敗を報告するページを一つ混ぜる | 0 でない終了コード | I3 |
| 何も報告しないページ (時間切れ) | 0 でない終了コード | I3 |
| すべて成功するページだけ | 終了コード 0 | I4 |
| 存在しないテストの名前を `--exact` で渡す | 0 でない終了コード | I5 |

## 受けいれ条件

- A1: この ADR を実装したプルリクエストで、CI の `checks-macos` のジョブが成功する。
- A2: 確かめのページの検査を一つわざと失敗させたコミットで、`checks-macos` のジョブが失敗する。

## テスト設計

I1 と I2 は `scripts/check-ci-coverage.test.ts` で確かめる (`ADR 0211 I1: …`)。
I3 と I4 は、成功、失敗、時間切れを報告する三つの小さなページを一時のディレクトリに置き、`scripts/check-fixtures-webkit.sh` にそのディレクトリを渡す sh のテストで確かめる。
このテストは WKWebView が要るので、`checks-macos` のジョブで動かす。
I5 は、存在しないテストの名前を渡す形でスクリプトの数え方の関数を動かす sh のテストで確かめ、`checks-macos` のジョブで動かす。

A1 と A2 は手で確かめる。

1. 実装のプルリクエストの CI で、`checks-macos` のジョブが成功したことを確かめる (A1)。
2. 下書きのプルリクエストで、`app/fixtures/window-buttons.ts` の検査の期待を一つ逆にしたコミットを積み、`checks-macos` が失敗することを確かめる。確かめたらプルリクエストを閉じる (A2)。

## トレードオフ

- macOS のランナーの時間が、ジョブ一つ分増える。
  `app` と並べて動かすので、待つ時間はどちらか長い方で決まる。
- GitHub のランナーで WKWebView のウィンドウを作れないと、確かめのページは CI で動かない。
  そのときは A1 で分かるので、この ADR を直す新しい ADR で、自前のランナーか別の手段を決める。
- `#[ignore]` のテストのために、CI が Golem のリリースを取りに行く。
  取る配布物は [ADR 0206](0206-pin-bundled-tools-by-sha256.md) の SHA-256 で照らす。
- GitHub の `macos-15` のランナーで、`scripts/git-transport-fixtures/` の SSH と HTTPS のサーバーが動くかは確かめていない (未確認)。
  動かないときも A1 で分かるので、WKWebView と同じく新しい ADR で手段を決める。

## 参考文献

- [docs/audits/2026-12-08-conformance-audit.md](../audits/2026-12-08-conformance-audit.md)
- [ADR 0101: ワークスペースのルートを Golem プロジェクトに初期化する](0101-initialize-workspace-root-as-golem-project.md)
- [ADR 0105: Git コマンドに依存せず libgit2 を使う](0105-use-libgit2-without-git-executable.md)
- [ADR 0206: 同梱する golem、shem、ktav、Sofel を SHA-256 で固定する](0206-pin-bundled-tools-by-sha256.md)
