# ADR 0330: 出力形式のプレビューは、Rust が決めた作業先でビルドする

Status: superseded [{"part":"「実装しないこと」の、本文とページのプレビューの出力先を変えないこと","by":["docs/adr/0377-keep-previews-out-of-the-build-folder.md"],"kind":"supplement"}]

## 文脈

出力形式のプレビュー（[ADR 0259](0259-publication-output-previews.md)）は、配布用の `build/` と分けた場所に PDF や EPUB を作り、それを開いて見せる機能である。
画面はその場所を `golem build` の `--staging-dir` で渡すが、Rust はこの引数を拒む。
そのため、対応ターゲットの一覧を正しく得ても（[ADR 0324](0324-list-golem-targets-without-parsing-build-help.md)）、プレビューの出力は一つも作れない。
この ADR は、プレビューの出力をどこに、どの経路で作るかを決める。

## 調査した事項

Aleph は [079ea46](https://github.com/tett23/aleph/tree/079ea463b8b56536304012a09c9dc879ff11d2be)、golem は [c2393f8](https://github.com/tett23/golem/tree/c2393f8905d617cc15f494fb10f4fed37f138549) のコードを読んだ。
Aleph の画面は動かしていない。

### Aleph が引数を拒むこと

- 画面は `golem build … --target <t> --staging-dir <project>/build/.aleph-preview/<形式>` を `tool` に渡す（[publication-view.ts:130](https://github.com/tett23/aleph/blob/079ea463b8b56536304012a09c9dc879ff11d2be/app/preview/publication-view.ts#L130)、[:360-363](https://github.com/tett23/aleph/blob/079ea463b8b56536304012a09c9dc879ff11d2be/app/preview/publication-view.ts#L360-L363)）。
- `tool` が通す引数の許可表には、`--staging-dir` も `--target markdown` も無い（[guard.rs:286-308](https://github.com/tett23/aleph/blob/079ea463b8b56536304012a09c9dc879ff11d2be/src-tauri/src/guard.rs#L286-L308)）。`--staging-dir` を拒むことはテストが固定している（[guard.rs:1281-1292](https://github.com/tett23/aleph/blob/079ea463b8b56536304012a09c9dc879ff11d2be/src-tauri/src/guard.rs#L1281-L1292)）。
- 許可表の先にある `font_output::build_args` も、この二つを拒む（[font_output.rs:21](https://github.com/tett23/aleph/blob/079ea463b8b56536304012a09c9dc879ff11d2be/src-tauri/src/font_output.rs#L21)、[:543-588](https://github.com/tett23/aleph/blob/079ea463b8b56536304012a09c9dc879ff11d2be/src-tauri/src/font_output.rs#L543-L588)）。
- プレビューを入れたコミット [4250920](https://github.com/tett23/aleph/commit/4250920df7143f1591dd8aff33c26e5d84a394a9) の時点で、この呼び出しも、二か所の拒否も、拒否のテストもあった。
- 拒否は `tool` のエラーとして返るが、画面はこの呼び出しのエラーを受け止めていない（[publication-view.ts:361-363](https://github.com/tett23/aleph/blob/079ea463b8b56536304012a09c9dc879ff11d2be/app/preview/publication-view.ts#L361-L363)、[mount.ts:476](https://github.com/tett23/aleph/blob/079ea463b8b56536304012a09c9dc879ff11d2be/app/preview/mount.ts#L476)）。フォントの許諾による拒否も、同じエラーとして返る。

### 通常のビルドの経路

- `font_output::build` は、Rust が作った一時フォルダを `--font-approval --staging-dir` で golem に渡し、golem が返すフォントの計画を ktav で確かめてから許可を返す（[font_output.rs:604-611](https://github.com/tett23/aleph/blob/079ea463b8b56536304012a09c9dc879ff11d2be/src-tauri/src/font_output.rs#L604-L611)、[:739-859](https://github.com/tett23/aleph/blob/079ea463b8b56536304012a09c9dc879ff11d2be/src-tauri/src/font_output.rs#L739-L859)）。
- その後 `publish::outputs` が、完了の知らせと実際のファイルを照らし、フォントと許可を確かめなおしてから、`build/` のうち今回のターゲットのフォルダを丸ごと置き換える（[publish.rs:134-252](https://github.com/tett23/aleph/blob/079ea463b8b56536304012a09c9dc879ff11d2be/src-tauri/src/font_output/publish.rs#L134-L252)）。
- 画面が読める範囲には、アプリのキャッシュのフォルダが入っている（[guard.rs:135-158](https://github.com/tett23/aleph/blob/079ea463b8b56536304012a09c9dc879ff11d2be/src-tauri/src/guard.rs#L135-L158)）。

### golem の `--staging-dir` と `markdown`

- `--staging-dir` は `--font-approval` と一緒でなければ、終了コード 2 で終わる（[Main.hs:531](https://github.com/tett23/golem/blob/c2393f8905d617cc15f494fb10f4fed37f138549/modules/golem-cli/app/Main.hs#L531)）。
- 作業先は、絶対パスの空のフォルダで、プロジェクトの `build/` の外になければならない（[Driver.hs:559-569](https://github.com/tett23/golem/blob/c2393f8905d617cc15f494fb10f4fed37f138549/modules/golem-driver/src/Golem/Driver.hs#L559-L569)）。

手元の `golem 0.1.0-rc4` を小さなプロジェクトで動かし、次のことを確かめた。

- `--font-approval --staging-dir <project>/build/.aleph-preview/markdown --target markdown` は、G08126 を出して終了コード 1 で終わる。
- 同じ原稿の PDF は、`--profile dev` と `prod` で、同じ相対パスに SHA-256 の違うファイルになる。
- `--target markdown` の計画はフォントが空で、許可を返すと、作業先の `build/markdown/` に書く。
- マニフェストに `[targets.markdown]` があると、`--target` を省いたビルドの計画にも `markdown` が入る。Aleph の計画の検査は `markdown` を知らないので、このビルドを拒む（[font_output.rs:509-520](https://github.com/tett23/aleph/blob/079ea463b8b56536304012a09c9dc879ff11d2be/src-tauri/src/font_output.rs#L509-L520)。拒むことはコードから読んだ）。

## 案の比較

| 案 | フォントの検査 | `tool` の許可表 | 利用者の `build/` | 判断 |
| --- | --- | --- | --- | --- |
| (a) `--staging-dir` を渡さず、公開された `build/` を読む | 通る | `markdown` を足す | 上書きする | 採らない |
| (b) 作業先を Rust が決める、プレビュー用のコマンドを足す | 通る | 変えない | 触らない | 採る |
| (c) 許可表に `--staging-dir` を足し、`build/.aleph-preview/` の下に限る | 経路を変えないと通らない | 広げる | 成果物は触らない | 成り立たない |

(a) は変更が最も小さいが、プレビューを開くだけで成果物が変わる。
プレビューのプロファイルは `dev` から始まるので、`prod` で作った `build/pdf/` の PDF が `dev` の PDF に置き換わる。
`withBuildDir` はビルドを順に並べるだけで、この上書きを防がない。
本文とページのプレビューは今も `build/` に書くが、出力形式のプレビューは、[ADR 0259](0259-publication-output-previews.md) が「配布用の出力と分離した作業先で行う」と決め、I3 で成果物を変えないと定めている。

(c) は、golem が `build/` の下の作業先を拒むので動かない。
`font_output` も自分の作業先を渡しているので、画面のパスを通すには検査の経路も変えることになる。

(b) は、[ADR 0203](0203-check-every-argument-of-golem-and-shem.md) が `--staging-dir` などを使うときの条件とした「値を Rust が決める形」に当たる。
フォントの検査は通常のビルドのコードをそのまま使え、許可表も [ADR 0259](0259-publication-output-previews.md) の決定も変えない。

## 実装すること

- Tauri のコマンド `build_output_preview` を足す。画面が渡すのは、プロジェクト、ターゲット、プロファイルだけとする。プロジェクトには、通常のビルドと同じく、書ける範囲にあることを求める。
- `font_output::build` を、検査しながら作業先に作る部分と、結果を置く部分に分ける。計画、ktav の判定、個別許可、公開前の確かめなおし、完了の知らせとファイルの照合は、`tool` のビルドとプレビューが同じコードを通る。`tool` のビルドは、今のとおり `build/` に置く。
- プレビューの置き場は、アプリのキャッシュの `publication-preview/<プロジェクトの正規のパスの SHA-256>/<ターゲット>/` とする。隣の一時フォルダにそろえてから、前の結果と入れ替える。同じ `pdf` から作る PDF/X-4、PDF/A-2a、PDF/UA-1 は、置き場も同じになる。
- `font_output` が知るターゲットに `markdown` を足す。プレビューの `markdown` は、ほかの形式と同じ許可のやり取りを通す。`tool` の許可表には `markdown` を足さない。
- 画面は、このコマンドを `withBuildDir` の中で呼び、返ったファイルの一覧から開くものを選ぶ。`previewWorkDir` と、フォルダをたどって出力を探す処理を消す。「出力先」には、返った置き場を出す。
- 画面は、コマンドのエラーも失敗として描き、理由を出す。フォントの検査による拒否なら「出力フォントを確認…」も出す。
- `docs/specifications.md` の「出力形式のプレビュー」に、置き場と、フォントの検査を通ることを書く。

## 実装しないこと

- 本文とページのプレビューの出力先を変えること。
- 名前付き PDF（`pdf:<名前>`）を出力形式のプレビューに足すこと。
- 手動ビルドの形式の選択肢に Markdown を足すこと。
- `epub-201`、`epub-30`、`pptx` を受けること。golem が作れるようになったときに足す。

## 型とデータ構造

```rust
enum PreviewTarget { Pdf, PdfScreen, Epub, Markdown } // "pdf" | "pdf-screen" | "epub" | "markdown"
enum PreviewProfile { Dev, Prod }                     // "dev" | "prod"

/// dir は置き場の `build/<ターゲット>` の絶対パス、files は dir からの相対パス。
/// code が 0 でなければ files は空。
struct PreviewBuild { code: i32, stdout: String, stderr: String, dir: PathBuf, files: Vec<PathBuf> }

async fn build_output_preview(app: AppHandle, project: String, target: PreviewTarget, profile: PreviewProfile)
    -> R<PreviewBuild>
```

## 不変条件

- I1: プレビューのビルドの前後で、成功、失敗、拒否のどれでも、プロジェクトの `build/` のファイルの一覧とバイト列は同じである。
- I2: `build_output_preview` は、四つのターゲットと二つのプロファイルのほかの値では golem を起動せず、作業先のパスを引数に持たない。
- I3: 通常のビルドがフォントの検査で拒む入力は、プレビューのビルドも拒む。
- I4: `tool` は、`golem build` の `--staging-dir` と `--target markdown` を拒む。
- I5: 成功したとき、`files` は golem の完了の知らせと一致し、どれも置き場の中の通常のファイルである。失敗か拒否のとき、置き場の前の結果は変わらない。
- I6: ビルドが失敗したか拒まれたとき、画面の状態は失敗になり、理由を出す。
- I7: `[targets.markdown]` のあるプロジェクトで `--target` を省いたビルドは、計画に `markdown` があることを理由に拒まれない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `build/` が無いプロジェクト | 出力でき、`build/` は無いまま | I1 |
| `prod` で作った `build/pdf/` があり、`dev` でプレビューする | `build/pdf/` は同じバイト列 | I1 |
| ターゲットが `html`、`pdf:bunko`、空文字列 | golem を起動せずに拒む | I2 |
| フォントが空の計画（`markdown`） | ktav を呼ばずに出力する | I5 |
| 選択不可のフォントが一つある `pdf` | 拒んで理由を出し、前の結果を残す | I3, I5, I6 |
| 許可の後、置く前にフォントを差し替える | 拒み、前の結果を残す | I3, I5 |
| 完了の知らせに無いファイルが作業先にある | 拒み、前の結果を残す | I5 |
| `tool` に `build --target markdown` を渡す | 拒む | I4 |
| `[targets.markdown]` があり、`--target` が無い | 計画を受け入れる | I7 |

## 受けいれ条件

- A1: macOS の Aleph と、ターゲットの一覧を返す golem で、monet-catalog の PDF/X-4、PDF 1.7、EPUB 3.3、Markdown のプレビューが出て、その前後で `build/` の全ファイルの SHA-256 が同じである。
- A2: 同じ環境で、選択不可のフォントを使うプロジェクトの PDF/X-4 を開くと、理由と「出力フォントを確認…」が出る。

[ADR 0324](0324-list-golem-targets-without-parsing-build-help.md) の A1 は、PDF/X-4 と EPUB のプレビューが出ることを求める。
そのため、この ADR を実装した後に確かめる。

## テスト設計

- I1、I3、I5、I7 は `src-tauri/src/font_output/tests.rs` で、偽の golem と ktav を使い、表の行ごとに `build/` と置き場のファイルを前後で比べる。
- I2 は、受けない語をターゲットとプロファイルに変換できないことを Rust のテストで確かめる。
- I4 は、`guard.rs` のテストに `--target markdown` の拒否を足す。`adr0203_i2_…` は変えない。
- I6 は、コマンドの答えかエラーから表示の状態を作る関数を `app/preview/publication.test.ts` で確かめる。
- A1 と A2 は手で確かめる。A1 では、先に `prod` で PDF をビルドし、`find build -type f -exec shasum -a 256 {} +` の結果をプレビューの前後で比べる。

## トレードオフ

- Rust のコマンドが一つ増え、プレビューのターゲットを増やすたびに Rust も直す。代わりに、許可表を緩めず、画面からパスを受け取らずに済む。
- キャッシュに、プロジェクトとターゲットの組ごとに出力が一つ残る。同じ組では入れ替えるので増えない。
- 利用者が作った `build/` があっても、プレビューは作りなおす。作った成果物そのものは、ビルド結果の「プレビューで開く」で見られる。

## 参考文献

- [ADR 0178](0178-check-font-licenses-and-digests-before-output.md)、[ADR 0179](0179-confirm-output-permission-for-one-font-edition.md)、[ADR 0189](0189-say-what-to-do-next-in-error-messages.md)
- [tett23/golem ADR 0591](https://github.com/tett23/golem/blob/c2393f8905d617cc15f494fb10f4fed37f138549/docs/adr/0591-build-with-externally-approved-font-inputs.md)
- [tett23/golem ADR 0606](https://github.com/tett23/golem/blob/c2393f8905d617cc15f494fb10f4fed37f138549/docs/adr/0606-markdown-output-target.md)
