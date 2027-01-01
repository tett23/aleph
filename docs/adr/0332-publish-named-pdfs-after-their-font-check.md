# ADR 0332: 名前付き PDF を、フォントの検査を通してから、その名前のフォルダだけに置く

Status: superseded-pending [{"part":"A3 の、名前付き PDF のプレビューが読む場所","by":["docs/adr/0377-keep-previews-out-of-the-build-folder.md"]}]

## 文脈

名前付き PDF は、`manifest.toml` の `[pdf-outputs.<名前>]` で設定し、`golem build --target pdf:<名前>` で作る PDF である。
[ADR 0287](0287-support-named-pdf-outputs.md) は、これを Aleph のビルドとプレビューで扱い、フォントの出力許可の手順も同じく通すと決めた。
しかし、Aleph で `pdf:<名前>` をビルドすると、成果物を置く段で必ず拒まれる。
さらに、golem がフォントの検査の計画に名前付き PDF を載せないので、置く段だけを直すと、検査していないフォントを含む PDF が `build/` に出る。
この ADR は、名前付き PDF の検査と置き場を決める。

## 調査した事項

Aleph は [079ea46](https://github.com/tett23/aleph/tree/079ea463b8b56536304012a09c9dc879ff11d2be)、golem は [c2393f8](https://github.com/tett23/golem/tree/c2393f8905d617cc15f494fb10f4fed37f138549) のコードを読んだ。
動かした golem は、手元の `golem 0.1.0-rc4` と、一覧の出力（`--list-targets`）を足した作業中の版の二つで、結果は同じだった。

### 置く段が拒むこと

- golem は `pdf:<名前>` を `build/pdf-outputs/<名前>/` に書く（[Driver.hs:646](https://github.com/tett23/golem/blob/c2393f8905d617cc15f494fb10f4fed37f138549/modules/golem-driver/src/Golem/Driver.hs#L646)）。
- `publish::outputs` は、`build/` の直下の名前がターゲットの文字列と一致するファイルだけを認める（[publish.rs:143-166](https://github.com/tett23/aleph/blob/079ea463b8b56536304012a09c9dc879ff11d2be/src-tauri/src/font_output/publish.rs#L143-L166)）。`pdf-outputs` は `pdf:bunko` と一致しない。
- 偽の golem が `pdf:bunko` とそのフォントを計画に載せ、許可の後に `build/pdf-outputs/bunko/book.pdf` を書く Rust のテストで、「確かめた出力の形式と合いません」と拒まれた。

### golem の計画に名前付き PDF が載らないこと

`[pdf-outputs.bunko]` のある小さなプロジェクトを、`--font-approval --staging-dir` で動かした。

| ターゲット | 計画の `targets` | 計画の `fonts` | 作業先に書いたもの |
| --- | --- | --- | --- |
| `pdf:bunko` | 空 | 空 | `build/pdf-outputs/bunko/` の PDF と `pages.json` |
| `pdf` と `pdf:bunko` | `pdf` | `pdf` の 1 件 | `build/pdf/` と `build/pdf-outputs/bunko/` |

- `pdf:bunko` の PDF には、SourceSansPro-Regular が埋め込まれていた。
- 許可を `false` で返すと終了コード 1 で終わるが、`pdf:bunko` の PDF は作業先に書かれていた。
- 原因は、名前付きのターゲットを計画の前に分け（[Driver.hs:1589](https://github.com/tett23/golem/blob/c2393f8905d617cc15f494fb10f4fed37f138549/modules/golem-driver/src/Golem/Driver.hs#L1589)）、許可の答えを見ずに書くこと（[Driver.hs:1733](https://github.com/tett23/golem/blob/c2393f8905d617cc15f494fb10f4fed37f138549/modules/golem-driver/src/Golem/Driver.hs#L1733)）である。
- この golem を `font_output::build` から動かすと、ktav を 1 度も呼ばないまま、置く段で拒まれた。
- golem が自分で ktav を呼ぶ `--check-font-licenses` も同じである。必ず失敗する ktav を渡すと、`pdf` は終了コード 1 で止まり、`pdf:bunko` は終了コード 0 で PDF を書いた。

### ほかの出力との関係

- `font_output` を通さずに `pdf:bunko` だけを作ると、golem は `build/pdf/` と `build/pdf-outputs/` のほかの名前のフォルダを変えなかった。
- ゲラ（`--galley`）の計画のターゲットは `pdf` で、書く先は `build/galley/` である。golem は `--galley` と `--target` の組を、終了コード 2 で拒む。
- 画面からのビルドは `--target` を 1 つしか渡せない（[guard.rs:438-441](https://github.com/tett23/aleph/blob/079ea463b8b56536304012a09c9dc879ff11d2be/src-tauri/src/guard.rs#L438-L441)）。`font_output::build` は二つ以上を受ける。

## 案の比較

| 案 | 判断 |
| --- | --- |
| (a) ターゲットごとの置き場を決め、golem の計画に名前付き PDF を載せる | 採る |
| (b) 置く段だけを直し、`pdf-outputs` を認める | 検査していない PDF を公開するので採らない |
| (c) `--target pdf` の計画で検査し、名前付き PDF の検査に代える | 作るものと別の計画を許可することになるので採らない |
| (d) `build/pdf-outputs/` を丸ごと入れ替える | ほかの名前の PDF が消えるので採らない |

## 実装すること

### golem の側

golem の新しい ADR（golem root ADR 0775、提案中）で、`--font-approval` のビルドを次のように変える。
`--check-font-licenses` のビルドも、同じ計画で検査する。

- 計画の `targets` に `pdf:<名前>` を、`fonts` にその PDF が埋め込むフォントを載せる。フォントの `target` も `pdf:<名前>` とする。計画の `version` は 1 のままとする。
- 許可が無ければ、名前付き PDF も書かない。

### Aleph の側

- ターゲットからその置き場（出力フォルダ）を求める関数を一つ置く。`pdf:<名前>` は `build/pdf-outputs/<名前>`、ほかは `build/<ターゲット>` とする。ゲラのビルドの出力フォルダは `build/galley` だけとする。
- `publish::outputs` は、完了の知らせのファイルと作業先のファイルが、計画のターゲットの出力フォルダの中にあることを確かめる。
- `publish::outputs` は、計画のターゲットの出力フォルダだけを新しいものに替える。`build/pdf-outputs/` のほかの名前のフォルダは、前のものを写して残す。
- 要求した `pdf:<名前>` が計画の `targets` に無ければ、許可を返さずに、golem を対応版にするよう求めて止める。「出力フォントを確認…」の計画にも同じ検査をする。
- `docs/specifications.md` の出力の検査の項目に、名前付き PDF の置き場と、ほかの名前を残すことを書く。

### 実装の順

golem の変更、この ADR、[出力形式のプレビューの ADR 0330](0330-build-output-previews-in-a-folder-rust-chooses.md) の順に実装する。
[ADR 0330](0330-build-output-previews-in-a-folder-rust-chooses.md) は `font_output::build` を、作業先に作る部分と結果を置く部分に分ける。
出力フォルダを求める関数と計画の検査は作る部分に、フォルダを替える処理は置く部分に入る。

## 実装しないこと

- 名前付き PDF を、出力形式のプレビューに足すこと。
- 一回の操作で複数のターゲットを選ぶ画面を足すこと。
- `manifest.toml` から消えた名前の `build/pdf-outputs/<名前>/` を消すこと。
- ターゲットの文字列をフォルダの名前に使うこと。`:` は Windows のファイル名に使えない。golem の名前は小文字の英字、数字、ハイフンだけなので、出力フォルダに `:` は出ない。

## 型とデータ構造

```rust
/// `build/` からの相対パス。"pdf:bunko" は "pdf-outputs/bunko"、"html" は "html"。
fn output_dir(target: &str) -> PathBuf
/// このビルドが替える出力フォルダ。ゲラでは "galley" だけ。
fn output_dirs(targets: &BTreeSet<String>, galley: bool) -> BTreeSet<PathBuf>
```

## 不変条件

- I1: 公開が成功したビルドの前後で、`build/` のうち計画のターゲットの出力フォルダの外は、ファイルの一覧とバイト列が同じである。
- I2: 完了の知らせか作業先に、計画のターゲットの出力フォルダの外のファイルがあれば、`build/` を変えずに拒む。
- I3: 要求した `pdf:<名前>` が計画の `targets` に無ければ、許可を返さず、`build/` を変えずに拒む。
- I4: 名前付き PDF のフォントを ktav が許可しなければ、許可を返さず、`build/` を変えずに拒む。
- I5: 名前付き PDF を置くとき、前の `build/pdf-outputs` がフォルダでなければ、`build/` を変えずに拒む。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `build/` が無く、`pdf:bunko` を作る | `build/pdf-outputs/bunko/` だけができる | I1 |
| `build/pdf/` と `pdf-outputs/shinsho/` があり、`pdf:bunko` を作る | 前の二つは同じバイト列で残る | I1 |
| 前の `pdf-outputs/bunko/` に古いファイルがある | 古いファイルは残らない | I1 |
| `pdf` と `pdf:bunko` を一緒に作り、`pdf-outputs/shinsho/` がある | 二つを替え、`shinsho` は残る | I1 |
| `pdf` だけを作り、`pdf-outputs/bunko/` がある | `bunko` は残る | I1 |
| ゲラを作り、`pdf/` と `pdf-outputs/bunko/` がある | `build/galley/` だけを替える | I1 |
| `pdf:bunko` のビルドが `pdf-outputs/shinsho/` に書く | 拒む | I2 |
| ファイルが `build/pdf-outputs/book.pdf`、`build/pdf:bunko/book.pdf` | 拒む | I2 |
| `pdf:bunko` を求め、計画の `targets` が空 | 拒む | I3 |
| `pdf` と `pdf:bunko` を求め、計画の `targets` が `pdf` だけ | 拒む | I3 |
| `pdf:bunko` の唯一のフォントが選択不可 | 理由を出して拒む | I4 |
| `build/pdf-outputs` が通常のファイルかシンボリックリンク | 拒む | I5 |

## 受けいれ条件

- A1: 計画に名前付き PDF を載せる golem で、`[pdf-outputs.bunko]` と `[pdf-outputs.shinsho]` のあるプロジェクトの二つを順に `font_output::build` でビルドすると、両方の PDF が残る。
- A2: 同じ golem とプロジェクトで、ktav の答えを選択不可にすると、`pdf:bunko` は作られない。
- A3: macOS の Aleph で `pdf:bunko` を選んでビルドすると、`build/pdf-outputs/bunko/` の PDF がページプレビューに出る。

## テスト設計

- I1 から I5 は、`src-tauri/src/font_output/tests.rs` で偽の golem と ktav を使い、表の行ごとに `build/` の一覧と SHA-256 を前後で比べる（`adr0332_i1_…` など）。偽の golem は、二つ以上のファイルを書けるようにする。
- A1 と A2 は、`ALEPH_TEST_GOLEM` の golem を使うテストで確かめる（`adr0332_a1_…` と `adr0332_a2_…`）。
- A3 は手で確かめる。[ADR 0287](0287-support-named-pdf-outputs.md) の A1 のうちビルドと表示も、同じ手順で確かめられる。

## トレードオフ

- golem の変更が出るまで、名前付き PDF は今と同じく作れない。検査していないフォントを含む PDF を公開するより、止めるほうを選ぶ。
- `build/` を丸ごと写して入れ替える今の方式を保つので、名前が増えるほど写す量が増える。代わりに、途中で失敗しても前の成果物がそのまま残る。

## 参考文献

- [ADR 0178](0178-check-font-licenses-and-digests-before-output.md)、[ADR 0179](0179-confirm-output-permission-for-one-font-edition.md)
- [tett23/golem ADR 0591](https://github.com/tett23/golem/blob/c2393f8905d617cc15f494fb10f4fed37f138549/docs/adr/0591-build-with-externally-approved-font-inputs.md)
- [tett23/golem ADR 0689](https://github.com/tett23/golem/blob/c2393f8905d617cc15f494fb10f4fed37f138549/docs/adr/0689-build-multiple-named-pdf-outputs.md)
