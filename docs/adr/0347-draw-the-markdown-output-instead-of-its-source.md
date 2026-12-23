# ADR 0347: 出力形式の Markdown の「表示」に、原文ではなく描いた本文を出す

Status: accepted-pending

## 文脈

プレビューの「出力形式」で Markdown を選ぶと、golem が書いた `.md` を「原文」「表示」「左右に並べる」で見られる（[ADR 0259](0259-publication-output-previews.md)）。
[ADR 0259](0259-publication-output-previews.md) は、「表示」に GFM の描画結果、表、脚注、ルビと画像を出すと決めている。
ところが、「表示」も「左右に並べる」の右側も、Markdown の原文をそのまま出す。

この不具合は、2026-12-23 に macOS の試験用ビルドで、monet の本を開いて見つかった。
左右の両方に `# 水面の庭` と `![…](…)` の文字が出て、画像は出なかった。
書き手は、公開先でどう見えるかを Aleph で確かめられない。

[ADR 0259](0259-publication-output-previews.md) の決定は変えない。
しかし、[ADR 0259](0259-publication-output-previews.md) が使うと決めた「既存の GFM 表示」は脚注とルビを読まないので、そのまま呼ぶだけでは決定を満たせない。
この ADR は、足りない読み方をどこに足し、画像をどこから読み、何を通して画面に入れるかを決める。

## 調査した事項

Aleph は [8509c59](https://github.com/tett23/aleph/tree/8509c5907598151bb83e8ba0a5353a89ecd284e3)、golem の仕様は [c2393f8](https://github.com/tett23/golem/tree/c2393f8905d617cc15f494fb10f4fed37f138549) を読み、golem は手元の `0.1.0-rc4` を動かした。

### 「表示」の実装

- 「表示」に入れるのは、[原文をエスケープして `<pre>` で囲んだもの](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/preview/publication-view.ts#L433-L437)である。Markdown を解析する処理を呼んでいない。
- 画像を探す範囲は、その `.md` のフォルダである。golem は `sub/b.md` から `art/pond.png` を `../art/pond.png` と書くので、描いたとしても、この画像は範囲の外になる。
- 無害化の関数は画像のパスを `data-src` に移すだけで、画像を読むのは別の処理である。「出力形式」はその処理を呼ばない。
- 表示の切り替えを押すと、[`loadAndRender`](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/preview/publication-view.ts#L452-L458) が動き、[golem の出力から作り直す](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/preview/publication-view.ts#L317)。テストでは、切り替え 1 回につき、ビルドが 1 回始まった。

### golem が書く Markdown と、既存の GFM 表示

golem は、Markdown に無いものを HTML の要素で書き、注を GFM の脚注で書く（[golem の仕様書の「Markdown の出力」](https://github.com/tett23/golem/blob/c2393f8905d617cc15f494fb10f4fed37f138549/docs/specifications.md#L1674-L1741)）。
小さな本を `golem build --target markdown` で組み、できた `.md` を、シートのプレビューが使う [`markdownHtml`](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/md.ts#L170-L172) に渡した。

| golem の書くもの | `markdownHtml` の結果 |
| --- | --- |
| 見出し、段落、太字、箇条書き、リンク、`\-` のようなエスケープ | 描く |
| 画像 | 範囲を正しく渡せば描く |
| `<ruby>睡蓮<rp>（</rp><rt>すいれん</rt>…` | タグが文字として出る |
| 脚注の参照 `[^1]` と定義 `[^1]: …` | 文字として出る |

既存の表示がタグと脚注を読まないのは、[ADR 0035](0035-markdown-line-breaks-and-gfm.md) の決定である。
書き手のシートについての決定なので、これは変えない。

コードを読むと、次の三つも、既存の表示を無害化して入れるだけでは正しく出ない。

- `&amp;` や `&#32;` の文字参照
- 空白を含む行先の `<…>` と、行先の中の `\(`
- 表の列の揃え。`style` 属性で書くので、無害化で消える

### 試作

「実装すること」の形を作業用の写しに作り、上の本と短い例を渡して、できる HTML を確かめた。
見出し、ルビ、脚注、表の揃え、一つ上のフォルダの画像の要素ができ、切り替えでビルドは始まらなかった。
エスケープした `\<ruby\>` と、コードの中の `<ruby>` は、文字のまま残った。
実際の画面では、まだ確かめていない。

## 実装すること

### 読み方

- Rust の Markdown の解析（[ADR 0116](0116-own-domain-logic-in-rust.md)）に、出力を読むモードを足す。`parse_markdown` と `parse_markdown_table` が、真偽値の引数 `output` を受ける。`false` の結果は今と同じである。
- `output` が `true` のときは、次のものも読む。
  - `ruby`、`rt`、`rp`、`span`、`br` のタグ。
  - 脚注の参照と定義。定義の二つめ以降の段落は、四つの空白で下げた行である。
  - 文字参照の `&amp;`、`&lt;`、`&gt;`、`&quot;` と、10 進の `&#…;`。
  - リンクと画像の行先の `<…>` と、行先と代替テキストの中の `\` のエスケープ。
- `output` が `true` のときは、Wiki リンクとシートの埋め込みを読まず、文字のまま出す。

### 描き方

- `markdownHtml` に `output` を足す。タグはそのまま、脚注の参照は定義へのリンクにし、定義はファイルの中の位置に置く。表の列の揃えは `class` で書く。改行の設定（`markdownBreaks`）は見ない。
- できた HTML の全体を、今ある `sanitizeOutputMarkdownHtml` に通してから画面に入れる。画像のパスを決めるのも、この関数だけとする。
- 画像の範囲は、出力の全体のフォルダとする。プロジェクトに追従する表示では、ビルドが返した置き場（[ADR 0330](0330-build-output-previews-in-a-folder-rust-chooses.md)）である。固定ビルドでは、パスの中の `build/markdown` とし、無ければ `.md` のフォルダとする。
- 画像は、シートのプレビューと同じ `prepareMarkdownHtml` で読む。一つでも読めなければ、「表示」に理由を出す。原文は残す。描きなおす前に、前の画像の URL を解放する。

### 切り替え

- 原文と「表示」の両方を一度に作り、切り替えでは片方を隠すだけにする。ビルドも、ファイルの読み直しもしない。

### 文書

- `docs/specifications.md` の「出力形式のプレビュー」の「EPUB、PPTX、Markdown」に、「表示」が読むもの、画像の範囲、切り替えで作り直さないことを書く。
- 「Markdown の改行と GFM」に、脚注とタグを読むのは出力の表示だけであることを書く。
- ADR の一覧に、この ADR の行を足す。

[ADR 0343](0343-let-only-the-latest-draw-write-the-preview.md) は同じ関数を直すので、先に実装する。
この ADR が足す画像の待ちの後にも、[ADR 0343](0343-let-only-the-latest-draw-write-the-preview.md) の守りを書く。
切り替えは要求を始めなくなるので、[ADR 0343](0343-let-only-the-latest-draw-write-the-preview.md) I3 の「表示の切り替えをもう一度押す」の行は、「更新」を押すテストに替える。

## 実装しないこと

- 書き手の `.md` のシートのプレビューを変えること。
- 複数の `.md` から一つを選ぶ一覧。[ADR 0259](0259-publication-output-previews.md) の決定だが、まだ無い。今のとおり、最初の一つを出す。
- 数式（`$…$`）の描画。文字のまま出す。
- 番号付きのリストが途中の段落で切れたときに、番号を続けること。既存の GFM 表示は 1 から数え直す。正しい番号は「原文」で確かめる。
- 圏点の見た目。golem は CSS を書かないので、公開先でも印は付かない。
- 読めない記法の位置と理由を並べる表示。[ADR 0259](0259-publication-output-previews.md) の決定だが、この不具合とは別に扱う。
- PPTX の「前へ」と「次へ」。これも押すたびにビルドするが、別に直す。

## 型とデータ構造

```rust
enum Inline { /* 今のもの */ Html { v: String }, Noteref { label: String } }
enum Block { /* 今のもの */ Note { label: String, paragraphs: Vec<Line> } }
```

`Html` の `v` は、上の五つのタグの一つの開始か終了だけを持つ。
gm への変換と字数は `output` を `false` で呼ぶので、これらを受け取らない。

## 不変条件

- I1: `output` が `false` の解析と描画の結果は、この変更の前と同じである。
- I2: 「表示」の HTML にある要素と属性は、`sanitizeOutputMarkdownHtml` が許すものだけである。
- I3: 「表示」が読む画像のパスは、すべて出力の全体のフォルダの下にある。
- I4: エスケープした記号、コードの中のタグ、Wiki リンクと埋め込みの記法は、要素にならず、文字として出る。
- I5: 表示の切り替えは、ビルドもファイルの読み取りも始めない。
- I6: 脚注の参照のリンク先は、同じ「表示」の中の定義の `id` である。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 空の `.md` | 「表示」も空 | I2 |
| シートの `<ruby>` と `[^1]` | 今と同じく文字で出る | I1 |
| 出力の `<ruby>睡蓮<rp>（</rp><rt>すいれん</rt><rp>）</rp></ruby>` | ルビになる | I2 |
| `\<ruby\>`、`` `<ruby>` `` | 文字で出る | I4 |
| `<span onclick="x()" class="kenten">` | `class` だけが残る | I2 |
| `<script>x</script>` | 文字で出る | I2 |
| 閉じていない `<ruby>` | 段落の外に影響しない | I2 |
| `sub/b.md` の `../art/pond.png` | 画像が出る | I3 |
| `../../secret.png`、`https://…/a.png` | 代替テキストを出す | I3 |
| `[[人物]]`、`![[人物]]` | 文字で出る | I4 |
| 段落が一つの脚注と、二つの脚注 | 参照から定義へ移れる | I6 |
| 「原文」「表示」「左右に並べる」を順に押す | ビルドは 0 回 | I5 |

## 受けいれ条件

- A1: `node --test` と `cargo test` が成功する。
- A2: macOS の Aleph で monet の本の Markdown を開くと、「表示」に見出しと画像が出る。三つの表示を切り替えても「出力中…」が出ない。

## テスト設計

- I1 と I4 は、`src-tauri/src/mdgm/tests.rs` で確かめる。今ある期待値を変えずに通し、`output` が `true` の例を足す。
- I2、I3、I6 は、`app/preview/publication.test.ts` で、解析の結果を渡して HTML を確かめる。
- I5 は、[ADR 0343](0343-let-only-the-latest-draw-write-the-preview.md) が作る `app/preview/publication-view.test.ts` で、ビルドの呼び出しの数を数える。
- A2 は手で確かめ、監査の記録に残す。

## 案の比較

| 案 | 評価 |
| --- | --- |
| Rust の解析に出力のモードを足す（勧め） | エスケープとコードを読み分ける今の処理の中で、タグと脚注を読める。シートの結果は変わらない |
| 今の `markdownHtml` をそのまま呼ぶ | 変更は最も小さい。しかし、ルビと脚注が文字で出るので、[ADR 0259](0259-publication-output-previews.md) の決定を満たさない |
| 今の `markdownHtml` の結果の `&lt;ruby&gt;` を、後からタグに戻す | Rust を変えずに済む。しかし、原稿の文字としての `<ruby>` やコードの中のものと区別できない |
| Markdown のライブラリを足す | 記法を広く読める。しかし、依存を増やさない決まりに反し、シートの表示と二つの読み方を持つ |

## トレードオフ

- 「原文」だけを見るときも、「表示」を作る。切り替えでの待ちとビルドを無くすことを優先する。
- golem が新しいタグを書くようになると、Aleph が対応するまで、そのタグは文字で出る。
- 画像が一つ読めないだけで「表示」の全体が理由に替わる。シートのプレビューと同じ扱いにそろえる。

## 参考文献

- [golem の仕様書「Markdown の出力」](https://github.com/tett23/golem/blob/c2393f8905d617cc15f494fb10f4fed37f138549/docs/specifications.md#L1674-L1741)
