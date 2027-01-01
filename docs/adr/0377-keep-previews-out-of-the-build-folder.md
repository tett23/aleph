# ADR 0377: ページと本文のプレビューを `build/` の外に組む

Status: accepted-pending

## 文脈

[ADR 0375](0375-write-the-font-bill-of-materials-in-aleph-builds.md) は、画面の「ビルド」で成果物を置くときに、使ったフォントと確かめた結果の一覧 `fonts.cdx.json` を書く。
この ADR でも、「ビルド」で成果物を `build/` に置くことを「書き出し」と呼ぶ。

ページと本文のプレビューも `build/` に組むので、[ADR 0375](0375-write-the-font-bill-of-materials-in-aleph-builds.md) は、プレビューが替えたターゲットの一覧を消すと決めた。
同じ ADR のトレードオフは、原稿を直してプレビューすると一覧が消える、とだけ書いている。
しかし実装すると、原稿を直さなくても、書き出しの直後に一覧が消える操作が見つかった。

消えるのは一覧だけではない。
入稿用に書き出した PDF そのものが、プレビューの PDF に置き換わる。
この ADR は、書き出した成果物と一覧を、次の書き出しまで残す方法を決める。

## 調査した事項

Aleph は [`8cd17f9`](https://github.com/tett23/aleph/tree/8cd17f9d01e229048c0b32ae3b2bcc638eb70fa4)、Golem の仕様は [`4a3d0f6`](https://github.com/tett23/golem/tree/4a3d0f6dde52adf85bbb0c0d6c5ec0227adf37be) で読んだ。

### 直後に消える操作

書き出しの後、原稿を直さなくても、プレビューが同じターゲットを組む操作がある。たとえば次のものである。
一つ目は `app/preview/pdf-output.test.ts` の「building pdf:bunko with nothing chosen shows it, composed once」が確かめている。
残りはコードから読んだ。

- プレビューがまだ出していない PDF を書き出す。[成功の知らせ](https://github.com/tett23/aleph/blob/8cd17f9d01e229048c0b32ae3b2bcc638eb70fa4/app/projectbuildmount.ts#L251)でプレビューの PDF が替わり、一度組む（[ADR 0348](0348-show-the-pdf-that-was-just-built.md)）。既定の「すべて」の書き出しでは起きない。
- 自動保存の後の[5 秒の待ち](https://github.com/tett23/aleph/blob/8cd17f9d01e229048c0b32ae3b2bcc638eb70fa4/app/preview/wait.ts#L4)のあいだに書き出す。待っていたプレビューが、その後に組む。
- 「シート」の表示で、最後の編集から 60 秒後に、[裏で本の全体を組む](https://github.com/tett23/aleph/blob/8cd17f9d01e229048c0b32ae3b2bcc638eb70fa4/app/preview/mount.ts#L441)。
- [ページ](https://github.com/tett23/aleph/blob/8cd17f9d01e229048c0b32ae3b2bcc638eb70fa4/app/preview/mount.ts#L1370-L1372)か[本文](https://github.com/tett23/aleph/blob/8cd17f9d01e229048c0b32ae3b2bcc638eb70fa4/app/preview/mount.ts#L974-L975)のプレビューを、書き出しの後に初めて出す。別のウィンドウに出すときと、「組みなおす」を押したときも組む。

### 渡す引数の違い

書き出しとプレビューでは、Golem に渡す引数が違う。
どちらも、保存したファイルをディスクから組む。

| 呼び出し | 引数 | 置き場 |
| --- | --- | --- |
| [書き出し](https://github.com/tett23/aleph/blob/8cd17f9d01e229048c0b32ae3b2bcc638eb70fa4/app/projectbuild.ts#L38) | `--no-notices --profile dev\|prod`、選べば `--target <t>` と `--marks japanese\|western` | `build/` |
| [ページのプレビュー](https://github.com/tett23/aleph/blob/8cd17f9d01e229048c0b32ae3b2bcc638eb70fa4/app/preview/mount.ts#L649) | `--target pdf` か `--target pdf:<名前>` と、`--source-map` | `build/` |
| ゲラのページのプレビュー | `--galley` | `build/galley` |
| [ゲラ PDF の書き出し](https://github.com/tett23/aleph/blob/8cd17f9d01e229048c0b32ae3b2bcc638eb70fa4/app/preview/galley-mode.ts#L262) | `--galley`、選べば `--show-redlines` | `build/galley` |
| [本文のプレビュー](https://github.com/tett23/aleph/blob/8cd17f9d01e229048c0b32ae3b2bcc638eb70fa4/app/preview/mount.ts#L243) | `--target html` | `build/` |
| 「シート」のプレビュー | 言語サーバーに求める。編集中の内容を組む | アプリのキャッシュ |
| [出力形式のプレビュー](https://github.com/tett23/aleph/blob/8cd17f9d01e229048c0b32ae3b2bcc638eb70fa4/src-tauri/src/font_output.rs#L1311) | `--no-notices --profile dev\|prod --target <t>` | アプリのキャッシュ |

ページのプレビューの「仕上がり」の表示は、できた PDF の描き方だけを変える。

### 同じファイルになるか

Golem は決定的である。
[tett23/golem ADR 0002](https://github.com/tett23/golem/blob/main/docs/adr/0002-determinism.md) は同じ入力からバイト単位で同じ出力を得ることを求め、EPUB は [tett23/golem ADR 0421](https://github.com/tett23/golem/blob/main/docs/adr/0421-epub-determinism-per-version-and-fonts-outside-the-project.md) が同じ版での一致を保証する。
ただし、`--profile` と `--marks` も入力であり、既定の値も含めて PDF のインスタンス ID に入る（[仕様書](https://github.com/tett23/golem/blob/4a3d0f6dde52adf85bbb0c0d6c5ec0227adf37be/docs/specifications.md#L2663)）。

`src-tauri/resources/golem`（`0.1.0-rc4` と名乗る。SHA-256 は `fefff0f2…`）で、Golem のリポジトリの二冊（`examples/driver/complex-horizontal` と `samples/kanikosen`）を組み、SHA-256 を比べた。
二冊には、HTML と EPUB のフォントの同梱、`pdf-screen`、`pdf:bunko` の設定を足した。
組んだコマンドは `golem build --format json <上の表の引数> --font-approval --staging-dir <空のフォルダー>` で、できたファイルを `shasum -a 256` で比べた。

| 比べたもの | 結果 |
| --- | --- |
| 同じ引数で、別のフォルダーの複製、別のファイルの時刻、別の時間帯、後の時刻に組む | PDF（`pdf`、`pdf-screen`、`pdf:bunko`）、EPUB、HTML の全ファイルが一致 |
| `dev` の書き出しとページのプレビュー | PDF は一致。プレビューだけに `layout-map.json` がある |
| `dev` か `prod` の書き出しと本文のプレビュー | HTML の全ファイルが一致 |
| `prod` の書き出しとページのプレビュー | PDF が違う。二冊とも、違いは 31 バイトで、`/ID` の二つ目の値（インスタンス ID）の中だけにある |
| トンボを付けた書き出しとページのプレビュー（一冊目に塗り足しを足して比べた） | PDF が違う。大きさは 377,251 と 370,983 バイト |

PDF の `CreationDate` と `ModDate` は原稿の `date` から作られ、EPUB の zip の時刻は 1980-01-01 に固定されていた。

したがって、`prod` かトンボを選んで PDF を書き出した後に、プレビューが同じターゲットを組めば、原稿を直さなくても別の PDF に置き換わる。
入稿のための書き出しは、ふつうこれに当たると推測する。

### `build/` を読む機能

プレビューが `build/` に組んだものは、プレビュー自身のほか、次の機能が読む。

- 「シート」のプレビューは、前の全体のページ番号を [`build/pdf/page-values.json`](https://github.com/tett23/aleph/blob/8cd17f9d01e229048c0b32ae3b2bcc638eb70fa4/app/preview/mount.ts#L459) から読む。Golem がこれを書くのは `--source-map` を付けたときだけで（[仕様書](https://github.com/tett23/golem/blob/4a3d0f6dde52adf85bbb0c0d6c5ec0227adf37be/docs/specifications.md#L10336)）、書き出しでは付けない。そのため、今は書き出すとこの記録が消える。
- 3D の本は、表紙の候補を [`build/pdf`](https://github.com/tett23/aleph/blob/8cd17f9d01e229048c0b32ae3b2bcc638eb70fa4/app/preview/book3d-host.ts#L21) から探す。
- ファイルの一覧は、`build/` の中身を表示する。

出力形式のプレビューは、すでにアプリのキャッシュに組んでいる。
[ADR 0330](0330-build-output-previews-in-a-folder-rust-chooses.md) は、`prod` の PDF が `dev` の PDF に置き換わることを、`build/` に組まない理由に挙げた。

## 案の比較

| 案 | 書き出しの直後の一覧 | 入稿用の PDF | 費用 |
| --- | --- | --- | --- |
| (a) 成果物が前とバイトで同じなら、一覧を残す | `dev` でトンボなしなら残る。`prod` かトンボありの PDF では消える | 置き換わる | 置き換えの中だけの変更 |
| (b) 今のまま | 消える | 置き換わる | なし |
| (c) プレビューを `build/` の外に組む | 残る | 残る | プレビューの置き場と、それを読む箇所の変更。ディスクに二つ目の成果物 |
| (d) 書き出しの直後のプレビューを省く | 一つ目の操作だけ残る | ほかの操作で置き換わる | 書き出しには `layout-map.json` が無く、ページから原稿への移動が効かなくなる |

(c) を採る。
一覧が要るのは成果物を人に渡すときで、そのときの PDF は `prod` かトンボ付きが多い。
(a) はちょうどその場合に働かない。
原稿を直した後のプレビューでも、(c) だけが渡した成果物を残す。

(a) を (c) に重ねない。
(c) では `build/` の成果物を替えるのが書き出しだけになり、比べる場面が無い。
(a) には、比べる費用と、決めにくい場合もある。
300 MB の二つのファイルを `cmp` で比べると、混んだマシンで 1.2〜2.1 秒かかった。
成果物が同じでも、フォントの許可の根拠が前と変わっていることがあり、残した一覧が今の判定と食い違いうる。

## 実装すること

### 置き場

ページのプレビュー（ゲラを含む）と本文のプレビューは、アプリのキャッシュに組む。
`build/` は、成功、失敗、中止のどれでも変えない。

置き場は `page-preview/<プロジェクトの正規のパスの SHA-256>/<出力>/` とし、Rust の側が決める。
`<出力>` は `pdf`、`pdf-outputs/<名前>`、`galley`、`html` である。
その中の構成は今と同じ `build/…` とし、出力ごとに分けて、ほかの出力を写さずに置き換える。

フォントの検査、公開前の確かめなおし、完了の知らせとファイルの照合、置き換えは、[ADR 0330](0330-build-output-previews-in-a-folder-rust-chooses.md) の出力形式のプレビューと同じコードを通す。
検査に落ちたプレビューは、今と同じく理由を出して止まる。
一覧は書かず、`ktav license bom` も起動しない。

### 命令

画面は、新しい命令 `build_page_preview` にプロジェクトと出力の種類だけを渡し、置き場のパスを受け取る。
ページのプレビューは、今と同じく途中で止められる（[ADR 0353](0353-stop-a-build-that-a-newer-save-replaced.md)）。
`--source-map` を知らない Golem が断ったときは、今と同じく、[画面](https://github.com/tett23/aleph/blob/8cd17f9d01e229048c0b32ae3b2bcc638eb70fa4/app/preview/page-link.ts#L26)が付けずに頼みなおす。

もう一つの命令 `page_preview_dir` は、置き場のパスだけを返す。
別のウィンドウと「シート」のプレビューが使う。

プレビューが再び `build/` に書かないように、今の命令を狭める。
`tool_stoppable` は `golem build` を拒む。
`tool` は、`export` の無い `golem build` を、`--galley` と `--list-targets` のほかは拒む。
「ビルド」と「ゲラ PDF を書き出す」は、今のとおり `tool` で `build/` に置く。

`export` は [ADR 0375](0375-write-the-font-bill-of-materials-in-aleph-builds.md) のまま残し、「ビルド」だけが付ける。
`FontBoms::Remove` は、ゲラとプレビューが一覧を書かないことだけを表すので、`Skip` に改名する。

プロジェクトごとにビルドを一つずつ走らせる順番は、今のまま変えない。

### 読む側

プレビューの結果を読む箇所は、置き場を読む。

- ページのプレビュー: 本の中身の PDF と、それを見分ける `finishing-plates.json` と `production.json`、`layout-map.json`、`pages.json`。
- 分版とインキ量: PDF の隣の `plates.json`。
- 本文のプレビュー: XHTML、拡張子を決める `index.html` の有無、画像を許す範囲。
- 3D の本: 今は、出している PDF によらず `build/pdf` から表紙の候補を探す。これを、いつも `pdf` の置き場から探す。
- 「シート」のプレビュー: `page-values.json` を `pdf` の置き場から渡す。無ければ渡さない。

別のウィンドウは、受け取った本文の HTML を検査しなおし、[ワークスペースの外の画像](https://github.com/tett23/aleph/blob/8cd17f9d01e229048c0b32ae3b2bcc638eb70fa4/app/preview/xhtml.ts#L112-L115)を代替テキストにする。
そのままでは置き場の画像がすべて落ちるので、`page_preview_dir` が返した `html` の置き場の下の画像も残す。
置き場は、HTML を送ったウィンドウからではなく、Rust から受け取る。

[PDF が無いときの三つの文](https://github.com/tett23/aleph/blob/8cd17f9d01e229048c0b32ae3b2bcc638eb70fa4/app/preview/mount.ts#L660-L662)は `build/` のパスを示しているので、「Golem が本の PDF を作りませんでした。「問題」の一覧を確かめてから、組みなおしてください」の一つに替える。

「build/ を Finder で表示」は、`build/` が無ければ、「まだ書き出していません。「ビルド」を押してください」と知らせる。

### 一覧が示す時点

一覧は、書き出したときの判定の記録である。
その後に許可を取り消しても、`build/` の一覧は変えない。
今の判定は「出力フォントを確認…」で見る。
許可を取り消した後の書き出しは失敗し、前の成果物と一覧が組のまま残る（[ADR 0375](0375-write-the-font-bill-of-materials-in-aleph-builds.md)）。

### ほかの ADR との関係

採択のときに、次の ADR のステータスの行に、変えた部分を記録する。

- [ADR 0375](0375-write-the-font-bill-of-materials-in-aleph-builds.md): 「古い一覧を残さない」のうちプレビューの部分と、I9。書き出しが前の一覧を消すこと（I4）は変えない。
- [ADR 0353](0353-stop-a-build-that-a-newer-save-replaced.md): ページの Golem を `tool_stoppable` で止めること。I4 と境界の表の `build` は、プレビューの置き場に替わる。
- [ADR 0330](0330-build-output-previews-in-a-folder-rust-chooses.md): 「実装しないこと」の、本文とページのプレビューの出力先を変えないこと（補足）。
- [ADR 0287](0287-support-named-pdf-outputs.md) I2 と A1、[ADR 0332](0332-publish-named-pdfs-after-their-font-check.md) A3、[ADR 0348](0348-show-the-pdf-that-was-just-built.md) A2: 名前付き PDF のプレビューが読む場所。
- [ADR 0361](0361-preview-only-the-open-sheet.md): `page-values.json` を読む場所。
- [ADR 0208](0208-close-html-injection-gaps-from-the-2026-12-07-audit.md) I4 と I5、[ADR 0043](0043-golem-html-sanitizer.md): 画像を許す範囲。

`docs/specifications.md` の、プレビューの置き場、一覧が消える条件、`page-values.json` の場所も直す。

## 実装しないこと

- 書き出しの直後にプレビューを一度組むこと（[ADR 0348](0348-show-the-pdf-that-was-just-built.md)）をやめること。`build/` を変えないので、害が無い。
- プレビューを `prod` かトンボ付きで組むこと。
- 消したプロジェクトと、`manifest.toml` から消えた名前付き PDF の置き場の片付け。出力形式のプレビューと同じく残る。
- 外で動かした Golem が `build/` を替えたときの一覧の扱い。[tett23/golem ADR 0895](https://github.com/tett23/golem/blob/main/docs/adr/0895-put-the-font-bill-of-materials-beside-the-output.md) が決める。

## 型とデータ構造

```rust
/// 画面が選べるプレビューの出力。name は `--target pdf:<名前>` と同じ検査を通す。
/// 画面は {"kind":"named-pdf","name":"bunko","sourceMap":true} の形で渡す。
#[serde(tag = "kind", rename_all = "kebab-case", rename_all_fields = "camelCase")]
enum PagePreview {
    Html,
    Galley,
    Pdf { source_map: bool },
    NamedPdf { name: String, source_map: bool },
}

/// stop は `new_stop` の番号。無ければ止められない。止められたら None。
/// PreviewBuild は ADR 0330 の型で、dir は置き場の中の `build/<出力>` を指す。
async fn build_page_preview(app: AppHandle, project: String, output: PagePreview, stop: Option<u64>)
    -> R<Option<PreviewBuild>>

/// 上の dir と同じパス。フォルダーがまだ無くても返す。source_map は結果に関わらない。
async fn page_preview_dir(app: AppHandle, project: String, output: PagePreview) -> R<String>
```

`build_page_preview` はメインのウィンドウだけに、`page_preview_dir` はプレビューのウィンドウにも許す。

## 不変条件

- `I1`: `build_page_preview` の前後で、成功、失敗、拒否、中止のどれでも、プロジェクトの `build/` のファイルの一覧とバイト列は等しい。
- `I2`: 書き出し、ゲラ PDF の書き出し、プレビューからなるどの操作の列の後でも、`build/` の PDF と EPUB の一覧の `metadata.component.hashes` は、隣の成果物の SHA-256 と等しい。列の中の操作は、失敗しても中止してもよい。
- `I3`: I2 と同じ列の後、`build/font-bom/html` に一覧があれば、`build/html` の全ファイルは、その一覧を書いた書き出しが置いたものと等しい。
- `I4`: ktav が選択不可とするフォントが計画にあれば、プレビューは Golem に許可を返さず、置き場を変えない。
- `I5`: 成功したプレビューの `files` に `build/<出力>/` を付けたものは、Golem の完了の知らせの `files` と等しい。失敗、拒否、中止では、置き場の前の結果が変わらない。
- `I6`: `tool_stoppable` は `golem build` を起動しない。`tool` は、`export` も `--galley` も `--list-targets` も無い `golem build` を起動しない。
- `I7`: 「シート」の要求の `pageValues` は、`pdf` の置き場の `page-values.json` か、無しである。
- `I8`: 別のウィンドウが残す画像は、ワークスペースか `html` の置き場の下のものだけである。メインのウィンドウが送る本文の HTML は、検査しなおしても変わらない。

I2 と I3 は、始めに一覧が無いか、一覧と成果物が合っていて、`build/` を Aleph だけが替えるときに成り立つ。
外で Golem を動かしたときや、人がファイルを直したときは、Aleph は保証しない。

公開の途中で Aleph が落ちても、新旧の成果物と一覧は混ざらない。
同じ `build/` ごと一度に入れ替わるからである。
ただし Windows では、入れ替えの途中で落ちると `build/` が無いまま残る。
前の `build/` に戻るのは、次に書き出すか、フォントの版を記録するときで、プレビューでは戻らない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `build/` が無いプロジェクトでプレビューする | プレビューを出し、`build/` は無いまま | I1 |
| `prod` でトンボ付きの PDF を書き出し、ページをプレビューする | PDF と一覧は元のバイト列 | I1, I2 |
| 書き出した後に原稿を直し、ページと本文をプレビューする | 前の書き出しの成果物と一覧が残る | I1, I2, I3 |
| `pdf:bunko` を書き出し、`pdf:bunko` をプレビューする | 同上 | I1, I2 |
| `html`、`pdf`、`pdf:bunko`、`galley` をそれぞれ組む | 置き場の `files` が完了の知らせと合う | I1, I5 |
| ゲラ PDF を書き出し、ゲラのページをプレビューする | 書き出したゲラは元のバイト列 | I1 |
| PDF を書き出した後、次の書き出しが失敗する | 前の PDF と一覧が残る | I2 |
| プレビューを途中で止める | `build/` も置き場の前の結果も変わらない | I1, I5 |
| 選択不可のフォントが一つある | プレビューは理由を出し、前の結果を残す | I4, I5 |
| 名前が `PDF:Bunko` や `../x` の出力 | Golem を起動せずに拒む | I1 |
| `tool_stoppable` に `golem build --target pdf` を渡す | 拒む | I6 |
| `tool` に `golem build --target html` を `export` なしで渡す | 拒む | I6 |
| 画像のある本文を別のウィンドウに出す | 画像が残る | I8 |
| `data-src` が置き場の `html` の外を指す画像 | 代替テキストになる | I8 |
| 全体を一度も組んでいない本で「シート」を出す | `pageValues` を渡さない | I7 |
| 書き出した後に「シート」を出す | 前の全体のプレビューの `page-values.json` を渡す | I7 |

## 受けいれ条件

- `A1`: 一覧に対応した Golem と ktav を同梱した macOS の Aleph で、`prod` とトンボを選んで PDF を書き出し、「直後に消える操作」に挙げた操作（プレビューを初めて出す場合を含む）をしても、`build/` の全ファイルの SHA-256 が変わらない。手で確かめる。
- `A2`: 同じ Aleph で、ページ、ゲラ、名前付き PDF、本文の画像（別のウィンドウを含む）、3D の本、分版、インキ量、ページから原稿への移動が、今と同じに使える。手で確かめる。

## テスト設計

- I1 から I5 は、`src-tauri/src/font_output/tests/` で偽の Golem と ktav を使い、表の行ごとに `build/` と置き場を前後で比べる。I2 と I3 は、操作の列を作って確かめる。
- I6 は、許可する引数のテストに足す。
- I8 は、`resanitize` のテストに足す。
- I7 と、画面が `build_page_preview` を使うことは、`app/preview/` のテストで確かめる。
- [ADR 0375](0375-write-the-font-bill-of-materials-in-aleph-builds.md) I9 のテストは、I1 のテストに替える。
- ページのビルドを止める [ADR 0353](0353-stop-a-build-that-a-newer-save-replaced.md) I4 のテスト（`font_output/tests.rs`）は、`build_page_preview` を呼び、置き場を見る形に直す。`build/` が変わらないことも確かめる。

## トレードオフ

保存しても、`build/pdf`、`build/html`、`build/galley` は新しくならない。
ほかのアプリで `build/pdf` を開いて見ていた人は、「ビルド」か「ゲラ PDF を書き出す」を押すことになる。

サイドバーの `build/` には、書き出したものだけが出る。
一度も書き出していない本には `build/` が無く、プレビューの PDF をサイドバーから開けなくなる。

成果物がディスクに二つできる。
『蟹工船』（`du -sh` と `ls -l`）では、ページのプレビューの結果が 16 MB（うち `layout-map.json` が 15 MB）、本文の結果が 6.2 MB だった。
一方、プレビューのたびに `build/` のほかの項目を写す処理は無くなる。

(a) より変更が広い。
プレビューの結果を読む箇所をすべて直し、画面の命令を二つ足し、二つ狭める。

この版に上げた直後は置き場が空なので、全体を一度組むまで、「シート」のページ番号は仮のものになる。

## 参考文献

- [ADR 0375: Aleph のビルドでも、フォントの一覧を成果物の隣に書く](0375-write-the-font-bill-of-materials-in-aleph-builds.md)
- [ADR 0330: 出力形式のプレビューは、Rust が決めた作業先でビルドする](0330-build-output-previews-in-a-folder-rust-chooses.md)
- [tett23/golem ADR 0002: 決定性の規則](https://github.com/tett23/golem/blob/main/docs/adr/0002-determinism.md)
- [tett23/golem ADR 0421: EPUB の一致を同じバージョンで保証し、プロジェクトの外のフォントをどの出力でもエラーにする](https://github.com/tett23/golem/blob/main/docs/adr/0421-epub-determinism-per-version-and-fonts-outside-the-project.md)
