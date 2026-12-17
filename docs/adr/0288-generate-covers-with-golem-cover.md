# ADR 0288: `golem cover` で本体表紙とブックカバーの PDF と `finishing.json` を生成する

Status: accepted-pending

## 文脈

[ADR 0286](0286-preview-cover-finishing.md) は `shem cover-preview` を呼び出し、`finishing.json` が付随する本体表紙およびブックカバーの PDF をプレビューする仕組みを定めた。
しかし、現在の Aleph には `golem cover` を実行して表紙やブックカバーの PDF と `finishing.json` を生成したり、生成前に背幅や断裁寸法の計算結果を確認したりする経路がない。

そのため、利用者は Aleph の外で `golem cover` を手実行してから成果物を読み込む必要がある。
本 ADR では、コマンドガードに `golem cover` を追加し、表紙設定 JSON から寸法確認と生成を行えるようにする。

## 調査した事項

Golem コミット `6ba6ce1fd` の [modules/golem-cli/app/Main.hs](https://github.com/tett23/golem/blob/6ba6ce1fd/modules/golem-cli/app/Main.hs#L304,L358-L364) と [仕様書](https://github.com/tett23/golem/blob/6ba6ce1fd/docs/specifications.md#L15369-L15386) は、`golem cover <CONFIG> (--plan | --output <DIR>)` を実装している。
`--plan` を渡すと、設定 JSON から求めた仕上がり寸法や背幅を JSON として標準出力へ返す。
`--output <DIR>` を渡すと、新しい出力ディレクトリに `cover.pdf` または `jacket.pdf` と `finishing.json` を書き出す。

一方、Aleph の [src-tauri/src/guard.rs](../../src-tauri/src/guard.rs#L274-L314) にある `shape` 関数は `("golem", "cover")` を許可していない。
また、[ADR 0286](0286-preview-cover-finishing.md) では `Takes::Path(Access)` を導入する設計を示しているが、これは `shem cover-preview --finishing` 向けであり、`golem cover` の入出力検証は含まれていない。

## 実装すること

### コマンドガードでの `golem cover` 許可

`src-tauri/src/guard.rs` の `shape` 関数に `("golem", "cover")` を追加する。
許可する引数は、読み取り可能な設定ファイル（`Positional::Path(Access::Read)`）一つと、オプション `--plan`（`Takes::Nothing`）または `--output <DIR>`（`Takes::Path(Access::Write)`）のどちらか一方のみとする。
`--plan` と `--output` の同時指定、およびどちらも指定しない呼び出しは拒否する。

### 寸法の確認と表紙の生成

プロジェクト内の表紙設定 JSON ファイル（またはコマンドパレット／ファイル操作の「表紙を生成…」）から、`golem cover <config> --plan` を実行して計算済みの寸法（種別、綴じ方向、背幅、用紙収まり）を確認できるようにする。
続いて、出力先ディレクトリを指定して `golem cover <config> --output <dir>` を実行し、`cover.pdf` または `jacket.pdf` と `finishing.json` を生成する。

生成したディレクトリに既存のファイルがある場合や Golem が非ゼロ終了した場合は、既存の成果物を上書きせず、Golem のエラー診断をそのまま通知する。
生成に成功したら、出力された PDF を [ADR 0286](0286-preview-cover-finishing.md) の加工確認付きプレビューで開けるようにする。

## 実装しないこと

表紙設定 JSON 用の専用 GUI フォームの新設、本文ビルド時の自動表紙生成、および `golem cover` 実行時の入力設定 JSON の自動書き換えは行わない。

## 型とデータ構造

`src-tauri/src/guard.rs` での `("golem", "cover")` の定義は次のとおりである。

```rust
("golem", "cover") => Some((
    &[
        ("--plan", Takes::Nothing),
        ("--output", Takes::Path(Access::Write)),
    ],
    &[Positional::Path(Access::Read)],
)),
```

加えて、`cover` 固有の検証として `--plan` と `--output` が排他かつ必須であることを確認する。

## CLI の呼び出しとヘルプ

Aleph が呼び出す `golem cover` の構文は次の二種類に限定する。

```text
golem cover <config.json> --plan
golem cover <config.json> --output <dir>
```

## 不変条件

- I1: `guard.rs` は `golem cover` に対して、到達範囲内の読み取り可能な設定ファイル一つと、`--plan` または到達範囲内の書き込み可能な `--output <dir>` の片方だけを許可し、両方の同時指定や無指定を拒否する。
- I2: `golem cover --plan` の実行はプロジェクト内のどのファイルも作成または変更しない。
- I3: `golem cover --output <dir>` が非ゼロ終了した場合、エラーを表示してプレビューを開かない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `golem cover cover.json --plan` | `guard.rs` が許可し、ファイルを変更しない | I1, I2 |
| `golem cover cover.json --output build/cover` | `guard.rs` が許可する | I1 |
| `golem cover cover.json --plan --output build/cover` またはオプションなし | `guard.rs` が拒否する | I1 |
| `golem cover /etc/passwd --plan` または `--output ../../out` | `guard.rs` が拒否する | I1 |
| 不正な用紙寸法で `golem cover --output` が失敗 | エラーを通知し、プレビューを開かない | I3 |

## 受けいれ条件

- A1: プロジェクト内の表紙設定 JSON から `golem cover --plan` で背幅などの寸法を確認し、`golem cover --output` で生成した `cover.pdf`（または `jacket.pdf`）と `finishing.json` を [ADR 0286](0286-preview-cover-finishing.md) のプレビューで開ける。

## テスト設計

`src-tauri/src/guard.rs` の単体テストとして、`--plan` と `--output` の正常系、両指定と無指定の拒否、到達範囲外パスの拒否を検証する。
フロントエンドの単体テストで、`--plan` 結果の読み取りと、`--output` 失敗時にプレビュー遷移しないことを検証する。

## トレードオフ

設定 JSON を直接編集する前提としたため、GUI 上で表紙サイズや紙質を入力する手間は省けない。
しかし、Golem の設定スキーマ変更に即座に追従でき、`--plan` による事前検証と [ADR 0286](0286-preview-cover-finishing.md) のプレビューを最小の実装で接続できる。

## 参考文献

- [Golem root ADR 0697: 本体表紙とブックカバーの生成](https://github.com/tett23/golem/blob/6ba6ce1fd/docs/adr/0697-build-book-covers-and-dust-jackets.md)
- [ADR 0286: 表紙とブックカバーの断裁と折り線と PP 加工を確認する](0286-preview-cover-finishing.md)
