# ADR 0287: 名前付き PDF 出力（`--target pdf:<name>`）をビルド、プリフライト、プレビューで扱う

Status: superseded-pending [{"part":"I2 と A1 の、名前付き PDF のプレビューが読む場所","by":["docs/adr/0377-keep-previews-out-of-the-build-folder.md"]}]

## 文脈

Golem は `manifest.toml` の `[pdf-outputs.<name>]` により、同じ本から版面や規格の異なる複数の名前付き PDF（例: 文庫版、新書版、見本など）を生成する機能を追加した（[Golem root ADR 0689](https://github.com/tett23/golem/blob/6ba6ce1fd/docs/adr/0689-build-multiple-named-pdf-outputs.md)）。
この出力を作るには `golem build --target pdf:<name>` を呼び、入稿前検査には `golem preflight --target pdf:<name>` を使う。

しかし、現在の Aleph は固定のターゲット名しか受け付けないため、名前付き PDF をビルドも検査もできない。
本 ADR では、コマンドガード、ビルド設定、およびページプレビューを拡張し、名前付き PDF 出力を Aleph から扱えるようにする。

## 調査した事項

Aleph の [src-tauri/src/guard.rs](../../src-tauri/src/guard.rs#L274-L314) にある `shape` 関数は、`("golem", "build")` の `--target` に対して `Takes::OneOf(&["html", "epub", "text", "pdf", "pdf-screen"])` だけを許可している。
同関数の `("golem", "preflight")` は `--format json` だけを許可し、`--target` オプションを受け付けない。

また、[app/projectbuild.ts](../../app/projectbuild.ts#L6-L30) の `TARGETS` は `["all", "pdf", "html", "epub", "text"]` に固定されている。
[app/preview/mount.ts](../../app/preview/mount.ts#L262-L263) のページプレビューは `build/pdf` の下にある PDF だけを探し、`build/pdf-outputs/<name>/` を参照しない。

一方、Golem コミット `6ba6ce1fd` の [modules/golem-cli/app/Main.hs](https://github.com/tett23/golem/blob/6ba6ce1fd/modules/golem-cli/app/Main.hs#L176-L188) と [仕様書](https://github.com/tett23/golem/blob/6ba6ce1fd/docs/specifications.md#L315-L343) では、`--target pdf:<name>` の `<name>` を小文字の英字で始まる英小文字、数字、ハイフンの並びとし、`con`、`prn`、`aux`、`nul`、`com1` から `com9`、`lpt1` から `lpt9` の予約名を禁止している。

## 実装すること

### コマンドガードでの `pdf:<name>` 許可

`src-tauri/src/guard.rs` の `Takes` に名前付き PDF ターゲットを検証するバリアント `TargetOrNamedPdf` を追加し、`("golem", "build")` と `("golem", "preflight")` の `--target` で使用する。
このバリアントは `("golem", "build")` に対して既存の `html`、`epub`、`text`、`pdf`、`pdf-screen` に加えて `pdf:<name>` 形式を許可する。
`("golem", "preflight")` に対しては `pdf:<name>` 形式だけを許可する。

`<name>` の検証では、空文字列でなく小文字の ASCII 英字で始まり、残りが小文字の ASCII 英字、数字、ハイフンだけから成り、Windows の予約名（`con`、`prn`、`aux`、`nul`、`com1` から `com9`、`lpt1` から `lpt9`）に一致しないことを確かめる。
これらの条件を満たさない値、またはパスの区切り文字や `..` を含む値は拒否する。

### ビルド設定とプリフライトからの選択

プロジェクトの `manifest.toml` に `[pdf-outputs.<name>]` が定義されている場合、ビルドの対象およびプリフライトの対象として `pdf:<name>` を選べるようにする。
`app/projectbuild.ts` の `BuildOptions.target` は、固定の 5 種に加えて `pdf:<name>` を表せる型へ広げる。
設定ファイルに保存された `pdf:<name>` が `manifest.toml` から消えた場合は、既定値の `all` へフォールバックする。

`golem build --target pdf:<name>` を実行するときも、既存の `--format json`、`--no-notices`、`--profile`、およびフォント出力許可の手順（[ADR 0178](0178-review-and-approve-output-fonts-with-ktav.md)）をそのまま適用する。

### ページプレビューの参照先

ビルド対象として `pdf:<name>` を選択している場合、またはプレビューの出力切り替えで名前付き PDF を選んだ場合、ページプレビューは `build/pdf-outputs/<name>/` 配下の PDF と `layout-map.json`、`pages.json` を読む。
該当ディレクトリに PDF がまだない場合は、未生成である旨を表示し、`build/pdf` の PDF を誤って表示しない。

## 実装しないこと

`manifest.toml` の `[pdf-outputs.<name>]` 節を GUI フォームで新規作成または編集する画面の追加、および複数の `--target` を同時に組み合わせる一括ビルド UI の追加は行わない。

## 型とデータ構造

`app/projectbuild.ts` のビルド対象型を次のように拡張する。

```ts
export type NamedPdfTarget = `pdf:${string}`;
export type BuildTarget = "all" | "pdf" | "html" | "epub" | "text" | NamedPdfTarget;
```

`src-tauri/src/guard.rs` では `Takes` に次を追加する。

```rust
enum Takes {
    Nothing,
    OneOf(&'static [&'static str]),
    Dpi,
    /// `OneOf` に加えて `pdf:<name>` を許可する。
    TargetOrNamedPdf(&'static [&'static str]),
}
```

## 不変条件

- I1: `guard.rs` は `golem build --target` と `golem preflight --target` に対して、規約（小文字英字始まりの英小文字、数字、ハイフン、予約名除外）を満たす `pdf:<name>` だけを許可し、不正な名前やパス区切りを含む値を拒否する。
- I2: 名前付き PDF 出力 `pdf:<name>` を選択したビルドとプレビューは、`build/pdf-outputs/<name>/` だけを参照し、`build/pdf/` の成果物と混同しない。
- I3: `manifest.toml` に `[pdf-outputs]` がないプロジェクトでは、従来の 5 種のターゲット選択とビルド引数が変わらない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `golem build --target pdf:bunko` | `guard.rs` が許可し、`build/pdf-outputs/bunko/` を参照する | I1, I2 |
| `golem preflight --target pdf:bunko --format json` | `guard.rs` が許可する | I1 |
| `golem build --target pdf:con` または `pdf:../evil` | `guard.rs` が拒否する | I1 |
| `golem preflight --target html` | `guard.rs` が拒否する | I1 |
| `[pdf-outputs]` のない `manifest.toml` | 従来の `all`、`pdf`、`html`、`epub`、`text` のみ選択できる | I3 |

## 受けいれ条件

- A1: `[pdf-outputs.bunko]` を定義したプロジェクトで `pdf:bunko` を選んでビルドとプリフライトを実行でき、生成された `build/pdf-outputs/bunko/` の PDF をページプレビューで表示できる。

## テスト設計

`src-tauri/src/guard.rs` の単体テストで、`golem build --target pdf:bunko` と `golem preflight --target pdf:bunko --format json` の許可、および予約名（`con`、`nul`、`com1`）、大文字、スラッシュを含む値の拒否を確かめる。
`app/projectbuild.test.ts` で、`readBuildOptions` と `buildArgs` が `pdf:<name>` を正しく保持し、設定から消えた場合に `all` へ戻ることを確かめる。

## トレードオフ

一回のビルドで複数の `--target` を並列に選ぶ UI を省いたため、複数の名前付き PDF を作る場合は対象を切り替えて実行する手間が残る。
一方、`guard.rs` の重複オプション禁止を維持したまま最小の変更で名前付き PDF の生成と検証に対応できる。

## 参考文献

- [Golem root ADR 0689: 名前付き PDF 出力](https://github.com/tett23/golem/blob/6ba6ce1fd/docs/adr/0689-build-multiple-named-pdf-outputs.md)
- [Golem root ADR 0715: Windows での名前付き PDF 置き換え](https://github.com/tett23/golem/blob/6ba6ce1fd/docs/adr/0715-replace-named-pdf-outputs-on-windows.md)
