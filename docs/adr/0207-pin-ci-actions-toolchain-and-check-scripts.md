# ADR 0207: CI の adr-guard と Rust を固定し、判定のスクリプトをベースの側から読む

Status: superseded-pending [{"part":"adr-guard の参照で指定するコミット SHA","by":["docs/adr/0258-update-adr-guard-to-v0.14.0.md"],"kind":"replace"}]

## 文脈

2026-12-08 のセキュリティの監査 ([docs/audits/2026-12-08-security-audit.md](../audits/2026-12-08-security-audit.md)) は、CI について三つを指摘した。

- 指摘 6: `tett23/adr-guard` の action だけを、コミットの SHA でなくタグで参照している。
- 指摘 7: Node と Rust の版を固定していない。
- 指摘 8: ビルドとテストを省くかの判定と、訳の検査を、プルリクエストの側のスクリプトが決める。

この ADR は、この三つへの扱いを決める。
adr-guard はコミットの SHA で参照し、Rust は版を固定し、判定と訳の検査のスクリプトはベースのコミットから読む。
Node は、メンテナーの決まりに従い、最新の LTS のままとする。

## 調査した事項

確かめたのは、コミット [626bca1](https://github.com/tett23/aleph/tree/626bca1) のワークフローとスクリプトである。

### action の参照

- `adr` のジョブは `uses: tett23/adr-guard@v0.13.1` でタグを参照する ([.github/workflows/ci.yml:26](https://github.com/tett23/aleph/blob/626bca1/.github/workflows/ci.yml#L26))。
- ほかの `uses:` は、どれもコミットの SHA で参照する (`grep -n "uses:" .github/workflows/*.yml` の結果で、40 桁の SHA を持たない行は `ci.yml:26` だけ)。
- `git ls-remote https://github.com/tett23/adr-guard 'refs/tags/v0.13.1*'` は `ab55769152ed0f8a3465ee3435a2df43ab9d067f refs/tags/v0.13.1` の一行だけを返した。
  `^{}` の行が無いので、このタグは軽量のタグで、この SHA がコミットを指す。

### 道具の版

- `app` のジョブは `rustup toolchain install stable --profile minimal --component rustfmt,clippy` で、その日の stable を入れる ([.github/workflows/ci.yml:133](https://github.com/tett23/aleph/blob/626bca1/.github/workflows/ci.yml#L133))。
  続けて `rustup default stable` と `rustup target add wasm32-unknown-unknown` を動かす ([.github/workflows/ci.yml:133-135](https://github.com/tett23/aleph/blob/626bca1/.github/workflows/ci.yml#L133-L135))。
- `canvas-engine/Cargo.toml` は `rust-version = "1.99"` を持つ ([canvas-engine/Cargo.toml:5](https://github.com/tett23/aleph/blob/626bca1/canvas-engine/Cargo.toml#L5))。
  `src-tauri/Cargo.toml` は `rust-version` を持たない。
- リポジトリに `rust-toolchain.toml` も `rust-toolchain` も無い (`ls rust-toolchain*` は一致なし)。
- 三つのワークフローの `actions/setup-node` は、`node-version: lts/*` を渡す (`ci.yml:111`、`audit.yml:31`、`assistant-bench.yml:61,94,168,249`)。
- メンテナーの全リポジトリの決まり (`~/.claude/CLAUDE.md` の「GitHub actions」) は、「Nodeは常に最新LTSを使用する。」と定める。

### 判定と訳の検査のスクリプト

- `changes` のジョブは、プルリクエストの変更を含むコミット (`actions/checkout` の既定では、マージのコミット) を checkout し、変更の一覧をその checkout の `scripts/docs-only.sh` に渡す ([.github/workflows/ci.yml:66-87](https://github.com/tett23/aleph/blob/626bca1/.github/workflows/ci.yml#L66-L87))。
  出力が `true` なら、`app` のジョブを省く ([.github/workflows/ci.yml:95](https://github.com/tett23/aleph/blob/626bca1/.github/workflows/ci.yml#L95))。
- `translations` のジョブは、同じくプルリクエストの側の checkout の `scripts/check-translations.sh` で、ベースからヘッドまでのコミットを検査する ([.github/workflows/ci.yml:53-57](https://github.com/tett23/aleph/blob/626bca1/.github/workflows/ci.yml#L53-L57))。
  同じジョブは、スクリプト自身のテスト (`test-check-translations.sh`、`test-docs-only.sh`) もプルリクエストの側で動かす ([.github/workflows/ci.yml:48-52](https://github.com/tett23/aleph/blob/626bca1/.github/workflows/ci.yml#L48-L52))。
- `docs-only.sh` の決まりは [ADR 0080](0080-skip-app-checks-for-docs-only-changes.md) が決めた。
  `scripts/` の下のファイルは文書ではないので、`docs-only.sh` を変えるプルリクエストは、ベースの判定では docs-only にならない。
  `scripts/docs-only.sh` の `case` は `scripts/` に合う枝を持たず、`*) echo false` に落ちる ([scripts/docs-only.sh:12](https://github.com/tett23/aleph/blob/626bca1/scripts/docs-only.sh#L12))。
- ワークフローの権限は `contents: read` で、checkout は `persist-credentials: false` である ([.github/workflows/ci.yml:8-9](https://github.com/tett23/aleph/blob/626bca1/.github/workflows/ci.yml#L8-L9))。

## 実装すること

### adr-guard の参照

`ci.yml` の `adr` のジョブは、`tett23/adr-guard@ab55769152ed0f8a3465ee3435a2df43ab9d067f # v0.13.1` で参照する。
版を上げるときは、タグの指すコミットの SHA を `git ls-remote` で引き、SHA とタグの注記を同じ変更で書き換える。

### Rust の版

リポジトリのルートに `rust-toolchain.toml` を置き、Rust の版を `1.100.1` に固定する。
同じファイルに、`profile = "minimal"`、`rustfmt` と `clippy` の component、`wasm32-unknown-unknown` の target を書く。
`app` のジョブの「Install Rust」の段は、`rustup self update` の後に、版を渡さない `rustup toolchain install` でこのファイルの版を入れる。
版を渡さない `rustup toolchain install` がファイルを読むのは rustup 1.28 からなので、先に `rustup self update` で rustup を新しくする。
いまの `rustup toolchain install stable …`、`rustup default stable`、`rustup target add wasm32-unknown-unknown` の三行は消す。
手元のビルドも、このファイルの版を使う。
版を上げるときは、このファイルを書き換えるプルリクエストを出し、CI で確かめる。

`1.100.1` は、2026-12-08 の stable の版であり ([docs/audits/2026-12-08-conformance-audit.md](../audits/2026-12-08-conformance-audit.md) の「stable (1.100.1)」)、`canvas-engine` の `rust-version = "1.99"` を満たす。

ルートのファイルは、`audit.yml` の `cargo install cargo-audit` と `cargo audit` にも当たる ([.github/workflows/audit.yml:43-47](https://github.com/tett23/aleph/blob/626bca1/.github/workflows/audit.yml#L43-L47))。
そのジョブも同じ版を入れて動くことを、A1 で確かめる。

### 文書

同じ変更で、仕様書の `changes` のジョブの記述 ([docs/specifications.md:109](https://github.com/tett23/aleph/blob/626bca1/docs/specifications.md#L109)) に、判定のスクリプトをベースのコミットから読むことを書く。
README.md と README.ja.md の開発の手順の `rustup target add wasm32-unknown-unknown` (`README.md:205`、`README.ja.md:219`) は、`rust-toolchain.toml` が入れることに書き換える。

### [ADR 0076](0076-update-adr-guard-to-v0.13.1.md) の扱い

この ADR を採択するとき、[ADR 0076](0076-update-adr-guard-to-v0.13.1.md) のステータスに、`{"part":"実装すること の adr ジョブの action の参照","by":["docs/adr/0207-pin-ci-actions-toolchain-and-check-scripts.md"],"kind":"replace"}` を足す。
[ADR 0076](0076-update-adr-guard-to-v0.13.1.md) は、参照を `uses: tett23/adr-guard@v0.13.1` と決めた ([docs/adr/0076-update-adr-guard-to-v0.13.1.md:56](https://github.com/tett23/aleph/blob/626bca1/docs/adr/0076-update-adr-guard-to-v0.13.1.md#L56))。

### 判定と訳の検査のスクリプト

`changes` のジョブは、`scripts/docs-only.sh` をベースのコミットから読んで動かす (`git show "$BASE_SHA:scripts/docs-only.sh"` を一時のファイルに書き、`sh` で動かす)。
ベースのコミットにそのファイルが無いとき、または読めないときは、いまの「差分を作れないとき」と同じく docs-only でないとする。

`translations` のジョブの「コミットの訳の検査」は、`scripts/check-translations.sh` をベースのコミットから読んで動かす。
ベースのコミットにそのファイルが無いとき、または読めないときは、ジョブを失敗させる。
スクリプト自身のテスト (`test-check-translations.sh`、`test-docs-only.sh`) は、いまのとおりプルリクエストの側で動かす。
スクリプトを変えるプルリクエストは、プルリクエストの側のテストで新しいスクリプトを確かめ、ベースのスクリプトで判定される。

### Node の版

Node は、メンテナーの決まりに従い、`lts/*` のままとする。

## 実装しないこと

- Node の版を固定すること。
  メンテナーの決まりが最新の LTS を求めるためである。
  依存のパッケージは `package-lock.json` と `npm ci` で固定している。
- ほかの action の参照を変えること。どれもコミットの SHA で参照している。
- `pull_request_target` に移ること。権限の広いイベントで、プルリクエストのコードを扱う危険が増える。
- ワークフローの定義そのものを変えるプルリクエストを防ぐこと。
  `pull_request` では `ci.yml` もプルリクエストの側から読むので、`ci.yml` を書き換えれば、ベースから読む手順も外せる。
  `ci.yml` の変更は docs-only にならず `app` のジョブは動くので、外せるのは訳の検査である。
  この変更はレビューで見る。
- commit-msg の hook (`.githooks/commit-msg`) を変えること。hook は書き手の手元で、書き手のスクリプトを動かすものである。

## 不変条件

- I1: `.github/workflows/` の `uses:` は、どれも 40 桁の小文字の 16 進数のコミットの SHA で参照する (ローカルの action を除く)。
- I2: `rust-toolchain.toml` の版は、`canvas-engine/Cargo.toml` の `rust-version` 以上である。
- I3: `app` のジョブは、`stable` や `nightly` の名前で Rust を入れない。
- I4: `changes` のジョブと、`translations` のジョブの訳の検査は、プルリクエストの側の checkout の `scripts/docs-only.sh` と `scripts/check-translations.sh` を動かさない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `uses: owner/action@v1` の行 | 違反 | I1 |
| `uses: owner/action@<40 桁の SHA> # v1` の行 | 通る | I1 |
| `uses: ./local-action` の行 | 対象外 | I1 |
| `rust-toolchain.toml` が `1.98.0`、`rust-version` が `1.99` | 違反 | I2 |
| `rust-toolchain.toml` が `1.99.0`、`rust-version` が `1.99` | 通る | I2 |
| `run:` に `rustup toolchain install stable` を含む `app` のジョブ | 違反 | I3 |
| `run:` に `rustup default stable` を含む `app` のジョブ | 違反 | I3 |
| `changes` のジョブの `run:` が `sh scripts/docs-only.sh` を含む | 違反 | I4 |
| `translations` のジョブの `run:` が `sh scripts/check-translations.sh` を含む | 違反 | I4 |

## 受けいれ条件

- A1: この ADR を実装するプルリクエストの CI で、`adr`、`translations`、`changes`、`app` のジョブが通り、`main` に入れた後の `audit.yml` のジョブも通る。`app` のジョブの記録に、`rust-toolchain.toml` の版の Rust が入ったことが出る。
- A2: `scripts/docs-only.sh` を「いつも `true` を出す」形に変えたプルリクエストを下書きで出すと、`changes` のジョブの出力は `docs-only=false` で、`app` のジョブが動く。確かめた後に、そのプルリクエストを閉じる。

## テスト設計

ワークフローの形を確かめるテストを `scripts/` に足し、`translations` のジョブで動かす。
テストは `.github/workflows/*.yml` と `rust-toolchain.toml` と `canvas-engine/Cargo.toml` を読み、I1 から I4 を確かめる。
境界の表の違反の行は、テストの中に書いた YAML の断片で確かめる。
テストの名前は `ADR 0207 I1: …` の形にする。
テストは BSD と GNU の道具の両方で動くシェルスクリプトで書く (`translations` のジョブは ubuntu と macOS で動く)。

A1 と A2 は手で確かめる。

1. この ADR を実装するプルリクエストの CI の結果を見て、四つのジョブが通り、`app` のジョブの Rust の版が `rust-toolchain.toml` の版であることを確かめる (A1)。
2. `scripts/docs-only.sh` を `echo true` だけにした下書きのプルリクエストを出し、`changes` のジョブの出力と `app` のジョブが動いたことを確かめ、プルリクエストを閉じる (A2)。

## トレードオフ

- Rust の版を固定すると、新しい版の警告や不具合の直しを、版を上げるまで受けない。
  しかし、同じコミットの CI の結果が日によって変わらなくなり、clippy の新しい警告で CI が突然落ちることも無くなる。
- 判定のスクリプトをベースから読むと、スクリプトを直すプルリクエストでは、直す前のスクリプトで判定される。
  `scripts/` の変更は docs-only にならないので、判定が誤って `app` を省くことは無い。

## 参考文献

- [docs/audits/2026-12-08-security-audit.md](../audits/2026-12-08-security-audit.md)
- [ADR 0076: adr-guard を v0.13.1 に上げ、ADR のステータスの行を新形式に移す](0076-update-adr-guard-to-v0.13.1.md)
- [ADR 0080: 文書だけの変更では CI のビルドとテストを省く](0080-skip-app-checks-for-docs-only-changes.md)
- [rustup: Overrides (the toolchain file)](https://rust-lang.github.io/rustup/overrides.html#the-toolchain-file)
