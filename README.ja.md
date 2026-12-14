# Aleph

[![CI](https://github.com/tett23/aleph/actions/workflows/ci.yml/badge.svg)](https://github.com/tett23/aleph/actions/workflows/ci.yml)

Aleph は、組版システム [Golem](https://github.com/tett23/golem) のための、開発中のエディタとプレビューの環境です。

[English README](README.md)

英語版が正です。
README.ja.md はその機械翻訳です。

## 概要

Aleph は [Tauri](https://tauri.app/) で作るデスクトップアプリケーションです。
Golem の原稿を書き、それがどう組まれるかを見て、作品のプロットを管理するためのものです。

編集できる形式や画面の各部の振る舞いなど、Aleph の今の振る舞いは [docs/specifications.md](docs/specifications.md) にあります。
決定はそれぞれ [docs/adr/](docs/adr/) の ADR（Architecture Decision Record）にあります。
サイドバー、右サイドバー、下部パネルなど、画面の要素の名前は [docs/glossary.md](docs/glossary.md) にあります。

## 状態

Aleph は開発中で、まず Apple Silicon の macOS を対象にしています。
どの ADR を実装したかは、[docs/specifications.md](docs/specifications.md) の「状態」の節にあります。
Aleph のプラグインは**実験的な機能**で、将来のリリースで廃止する場合があります。

## 動かし方

Node.js（最新の LTS）、Rust、[Golem](https://github.com/tett23/golem) と [shem](https://github.com/tett23/shem) を入れます（または `scripts/bundle-tools.sh` で同梱したものを Aleph に使わせます）。
リポジトリのルートの `rust-toolchain.toml` が Rust の版を固定し、rustup はその版を、rustfmt、clippy、`wasm32-unknown-unknown` ターゲットとともに入れます。

```sh
npm ci
npx tauri dev
```

Apple Silicon の Mac 向けの配布物を作るとき、Tauri は ktav と Sofel の配布物を取得し、照合してから実行ファイルとライセンス文書を同梱します。

golem、shem、アシスタントの llama-server と既定のモデル（Qwen3.5-4B、ダウンロードは約 2.7 GB）、Golem のマニュアルを中に入れてアプリを作るには、次のようにします。

```sh
sh scripts/bundle-tools.sh
npx tauri build
```

同梱辞書（日本語 WordNet と Princeton WordNet、索引は約 55 MB）はリポジトリに入っていません。アプリの中に入れるには、`npx tauri build` の前に取得して置きます。

```sh
sh scripts/dictionary-index.sh fetch /tmp/aleph-wordnet
sh scripts/dictionary-index.sh install /tmp/aleph-wordnet
```

Apple Silicon の Mac で同梱する Golem を更新するときは、新しい出力先を指定して `sh scripts/check-golem-specimen.sh /tmp/aleph-specimen-report` を実行します。固定した版の終了コード、診断、テキスト出力が出力先に残ります。Golem の原稿モードには、組版結果の確認と隔離された組版経路が要ります。[ADR 0267](docs/adr/0267-probe-golem-capabilities-for-font-specimens.md)

デバッグのビルド（`npx tauri dev` または `npx tauri build --debug`）は、ツールバーの左に `dev` の印を出します。
どのビルドも同じ設定を読みます。

## 開発

CI が実行する検査は次のとおりです。

```sh
npx tsc --noEmit
npm test
(cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test)
```

CI は macOS で、WKWebView での確かめのページと、Git の転送のサーバーか同梱の Golem が要る無視された Rust のテストも実行します。

```sh
sh scripts/check-fixtures-webkit.sh
sh scripts/run-ignored-adr-tests.sh
```

変更が文書（README、CONTRIBUTING、ADR、仕様書と、`scripts/docs-only.sh` が挙げる `docs/` のほかのファイル）だけのときは、CI はこれらの検査を省きます。ADR と翻訳の検査は、どの変更でも走ります。

[adr-guard](https://github.com/tett23/adr-guard) v0.14.0 以降を入れ、clone ごとに git の hook を有効にします。

```sh
cargo install --git https://github.com/tett23/adr-guard --tag v0.14.0
git config core.hooksPath .githooks
```

変更の進め方は [CONTRIBUTING.ja.md](CONTRIBUTING.ja.md) を見てください。

`npm run dev` と `npm run build` は、先に `sh scripts/build-canvas.sh` で Canvas のエンジンの Wasm を作るので、どのビルドにもエディタが入ります。

macOS で Canvas と試作を比べるには、`sh scripts/build-canvas.sh` と `sh scripts/build-canvas-prototype.sh` で両方のエンジンをビルドします。
続けて `sh scripts/bench-editor-webkit.sh` を実行すると、WKWebView の計測値を JSON で取得できます。
macOS の CI も同じ報告を出します。[ADR 0260](docs/adr/0260-compare-prototype-against-the-production-canvas.md)

### macOS でフォントライブラリを受けいれ試験する

リポジトリのルートで、検証用ライブラリと、絵文字のプレビュー、フォントの合成、`font batch inspect` に対応した ktav を指定して、フォント検証タブを開きます。
ライブラリのカタログには、合成できる単色の絵文字書体と、グリフ ID が分かっている管理済み書体を用意します。

```sh
npm run qa:fonts -- /path/to/test-library /path/to/ktav
```

ランチャはカタログを一時ライブラリにコピーし、その実行用に Aleph のプロファイルを新しく作ります。
両方のパスを表示するので、合成結果を確認し、後でプロファイルとライブラリを削除できます。
[ADR 0270](docs/adr/0270-isolate-the-font-library-acceptance-fixture.md)

## ライセンス

[MIT](LICENSE)
