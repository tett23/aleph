# ADR 0337: 語で書けない画像のパスを、引用符で囲んで `@figure` に書く

Status: accepted-pending

## 文脈

Aleph は、画像を `.gm` の原稿に落とすと、`@figure <パス> alt="<名前>"` の行を差し込む（[ADR 0014](0014-shared-library-and-assets.md)、[ADR 0018](0018-drag-image-from-tree.md)）。
しかし、パスを引用符で囲まないので、名前に空白のある画像では golem が読めない行になる。
`図 一.png` を落とすと `@figure images/図 一.png alt="図 一"` が入り、`golem check` は `error[G02032]: @figure には画像のパスを一つ書きます` を出す。
この不具合は、2026-12-22 に macOS の試験用ビルドで見つかった（[監査の記録](../audits/2026-12-22-adr-0334-file-drops.md)）。

## 調査した事項

Aleph は [79ea4bf](https://github.com/tett23/aleph/tree/79ea4bfc24fde39cce2a45ed6efa4c5d6cca8be4) を読んだ。
golem は、次の二つの実行ファイルを 2026-12-22 に macOS で動かした。

- 配布版: `tools.versions` が指す v0.1.0-rc4 の配布物。
- 開発版: 手元の `src-tauri/resources/golem`。版は同じ `0.1.0-rc4` と出るが、配布版に無い `golem import` があり、配布版より新しいビルドである。

### golem の引数の字句

`@figure` のパスは、語か文字列リテラルで書く。
どちらの決まりも、[配布版の文法](https://github.com/tett23/golem/blob/40eb98ce0abc39c8b11db3c09389b98e8e2efe05/modules/golem-parser/grammar/Golem.hpeg#L377-L383)にある。

- 語は、半角の空白、タブ、改行、`]`、`:`、`|`、`=`、`[`、`"`、`\` を含まない一字以上の列である。全角の空白は語に書ける。
- 文字列リテラルは `"` で囲む。中の `\` は、次の一字をその字のまま表す。`"` と改行は、前に `\` を置けば書ける。

新しい golem では、引数の中の `%%` が[コメントの始まりになる](https://github.com/tett23/golem/blob/22a95e26a28d63637f7709bf3b1bc9136aaeb898/modules/golem-parser/grammar/Golem.hpeg#L415-L426)。
そのため `images/a%%b.png` を語で書くと、配布版は読めるが、開発版は G01102 を出す。

golem の Markdown の取り込みは、[語で書けるパスをそのまま書き、書けないパスだけを文字列リテラルにする](https://github.com/tett23/golem/blob/22a95e26a28d63637f7709bf3b1bc9136aaeb898/modules/golem-markdown/src/Golem/Markdown/Import.hs#L484-L490)。
そこでは `%` を含むパスも文字列リテラルにし、`alt` はいつも文字列リテラルにする。

### 今の書き方で壊れる名前

今の `figureInsert` の出力を、名前に一種類ずつ記号を入れて `golem check` にかけた。
パスは `images/` の下のものである。

| 名前に含む字 | 配布版 | 開発版 |
| --- | --- | --- |
| 半角の空白、タブ | G02032 | G02032 |
| `=` | G02032 | G02032、G02339 |
| `[` と `]` の組 | G02032 | G02022、G02032 |
| `"`、`]`、`:`、`\|`、`\` | G01010 | G01010 |
| `%%` | 出ない | G01102 |
| 改行 | G02011 など | G02011 など |
| `#`、`{}`、`()`、`,`、`*`、`@`、`'`、`&`、一つの `%`、全角の空白 | 出ない | 出ない |

`alt` の書き方も、`\` を含む名前では正しくない。
今のコードは `"` を消すだけで、`\` をそのまま書く。
パスを直しても、`alt="a\b"` は `ab` と読まれ、`alt="a\"` は文字列が閉じないので誤りになる。

### 「実装すること」の書き方の確かめ

「実装すること」の書き方では、試した 716 個のパスがすべて読めた。
パスは、ASCII の印字できる字（`/` を除く）、タブ、改行、全角の空白、改行しない空白（U+00A0）を、名前の先頭、途中、連続、末尾に置いて作った。
大文字と小文字だけが違う名前は、一つにまとめた。
どちらの golem でも、`@figure` のエラーは 0 件で、HTML の `src` と `alt` は 716 個すべてで元のパスと名前に一致した。

この書き方でも、次の二つは読めないことがある。

- 復帰（CR）を含む名前には、どちらの golem も G01003 を出す。
- `data:` で始まるパスには、開発版が G02060 を出す。配布版は出さない。`images/` にコピーした画像では起きず、プロジェクトのルートにある画像をツリーから落としたときだけ当たる。

### Aleph がパスを書く所と読む所

原稿に `@figure` を書く製品のコードは、[`figureInsert`](https://github.com/tett23/aleph/blob/79ea4bfc24fde39cce2a45ed6efa4c5d6cca8be4/app/library.ts#L117-L135) だけである。

| 所 | 扱い | この不具合 |
| --- | --- | --- |
| Finder などから本文に落とす（[libpanel.ts#L216](https://github.com/tett23/aleph/blob/79ea4bfc24fde39cce2a45ed6efa4c5d6cca8be4/app/libpanel.ts#L216)） | `figureInsert` を呼ぶ | ある |
| ツリーから本文に落とす（[imagedrag.ts#L58](https://github.com/tett23/aleph/blob/79ea4bfc24fde39cce2a45ed6efa4c5d6cca8be4/app/imagedrag.ts#L58)） | `figureInsert` を呼ぶ。フォルダの名前もパスに入る | ある |
| 画像の貼り付け（[pasteimage.ts#L17-L18](https://github.com/tett23/aleph/blob/79ea4bfc24fde39cce2a45ed6efa4c5d6cca8be4/app/pasteimage.ts#L17-L18)） | `figureInsert` を呼ぶ。名前は Aleph が `pasted-<日時>.png` の形で付ける | 無い |
| Markdown からの変換（[mdconvert.rs](https://github.com/tett23/aleph/blob/79ea4bfc24fde39cce2a45ed6efa4c5d6cca8be4/src-tauri/src/mdconvert.rs)） | `golem import` の出力を使う。開発版で `図 一.png` が引用符つきになった | 無い |
| [mdgm.rs#L333-L334](https://github.com/tett23/aleph/blob/79ea4bfc24fde39cce2a45ed6efa4c5d6cca8be4/src-tauri/src/mdgm.rs#L333-L334) | 引用符を付けずに書くが、`#[cfg(test)]` の関数で、製品には入らない | 無い |
| 移動と改名の書き換え（[file-rename.ts#L63](https://github.com/tett23/aleph/blob/79ea4bfc24fde39cce2a45ed6efa4c5d6cca8be4/app/lsp/file-rename.ts#L63)） | golem の LSP が返す範囲と文字列を当てる。Aleph はパスを読まない | 無い |
| HTML のプレビュー（[xhtml.ts#L45](https://github.com/tett23/aleph/blob/79ea4bfc24fde39cce2a45ed6efa4c5d6cca8be4/app/preview/xhtml.ts#L45)） | golem が書いた HTML の `src` を読む。空白や記号のあるパスも、そのまま取り出せた | 無い |

移動と改名では、golem の main のコードは、[引用符つきのパスを引用符つきのまま書き換える](https://github.com/tett23/golem/blob/22a95e26a28d63637f7709bf3b1bc9136aaeb898/modules/golem-lsp/src/Golem/Lsp/FileRename.hs#L131-L134)。
これはコードから読んだことで、LSP は動かしていない。

## 実装すること

`figureInsert` が書くパスと `alt` を、golem の字句に合わせる。

- パスは、語で書けるならそのまま書き、書けないなら文字列リテラルで書く。`%` を含むパスは文字列リテラルにする。
- `alt` は、いつも文字列リテラルで書く。`"` は消さずに残す。
- 文字列リテラルでは、`"`、`\`、改行（LF）の前に `\` を置く。
- `docs/specifications.md` の、画像を本文に落とす項目に、この書き方を書く。ツリーから落とす項目には、同じ書き方に従うと書く。

たとえば、三つの名前では次の行になる。

```text
@figure images/灯台.png alt="灯台"
@figure "images/図 一.png" alt="図 一"
@figure "images/a\"b.png" alt="a\"b"
```

CR を含む名前と `data:` で始まるパスも、断らずに同じ決まりで差し込む。
どちらもまれで、読めないときは golem がエラーを出すので、書き手はファイルの名前を変えればよい。

## 実装しないこと

- 前の版が差し込んだ行を直すこと。golem がエラーで位置を示すので、書き手が引用符を足せる。
- コピーするときに、画像の名前の空白や記号を置き換えること。
- 差し込んだことを知らせる通知の文を変えること。
- テストだけが使う `mdgm.rs` の関数を変えること。
- 貼り付けが `.md` に書く `![…](…)` を変えること。名前は Aleph が付けるので、空白が入らない。

## 型とデータ構造

`app/library.ts` に、次の二つの関数を置く。
`figureInsert` の型は変えない。

```ts
/** A string literal of .gm. */
const gmString = (s: string): string => `"${s.replace(/["\\\n]/g, "\\$&")}"`;
/** An argument of .gm: a word when golem reads it as one, a string literal otherwise. */
const gmArgument = (s: string): string => (/^[^ \t\n\r\]:|=["\\%]+$/.test(s) ? s : gmString(s));
```

## 不変条件

ここで「読む」とは、「golem の引数の字句」の節の決まりで、語か文字列リテラルを元の文字列に戻すことをいう。

- I1: CR を含まないどのパスでも、`figureInsert` が書く `@figure` の位置引数は一つで、読むと元のパスに一致する。
- I2: CR を含まないどのパスでも、`alt` の値を読むと、パスの最後の名前から拡張子を除いたものに一致する。
- I3: パスは、半角の空白、タブ、改行、CR、`]`、`:`、`|`、`=`、`[`、`"`、`\`、`%` のどれかを含むときに引用符で囲まれ、どれも含まないときは囲まれない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `images/灯台.png`、`images/a#b{c}.png`、`images/全角　空白.png` | 引用符なし | I1, I2, I3 |
| `images/図 一.png`、`図 版/a.png` | 引用符つき | I1, I2, I3 |
| `=`、`[`、`]`、`:`、`\|`、`%`、`%%`、タブを一種類ずつ含む名前 | 引用符つき | I1, I2, I3 |
| `images/a"b.png` | パスも `alt` も `a\"b` を含む | I1, I2, I3 |
| `images/a\.png`（拡張子を除いた名前の末尾が `\`） | `alt="a\\"` | I1, I2, I3 |
| 改行を一つ含む名前、二つ続けて含む名前 | どの改行の前にも `\` がある | I1, I2, I3 |
| 画像が二つで、片方だけに空白がある | 空白のあるほうだけが引用符つき | I1, I3 |

## 受けいれ条件

- A1: `node --test` が成功する。今ある `@figure` のテストの期待値は変えない。
- A2: 不変条件の表の名前の画像を置いたプロジェクトで、`figureInsert` の出力を章に書く。`tools.versions` が指す golem の配布物の `check` が、章にエラーを出さない。`build --target html` の `src` と `alt` が、元のパスと名前に一致する。

## テスト設計

- I1 から I3 は、`app/library.test.ts` に `ADR 0337 I1: …` の形の名前で書く。表の入力に加え、ASCII の印字できる字（`/` を除く）を名前の先頭、途中、末尾に置いたパスを総当たりする。
- I1 と I2 のテストは、語と文字列リテラルの決まりを写した読み手をテストに書き、それで読み戻す。`gmArgument` の正規表現は使い回さない。
- A2 は、実装のときに手元のスクリプトで一度確かめ、コマンドと結果を PR に書く。CI の `node --test` は golem を使わないので、CI には足さない。

## 案の比較

| 退けた案 | 理由 |
| --- | --- |
| いつも引用符で囲む | 語かどうかの判定が要らず、コードは最も短い。しかし、空白の無い名前でも差し込む行の見た目が変わり、今あるテストの期待値、golem のマニュアルの例、golem の取り込みの出力とそろわなくなる |
| 空白があるときだけ囲む | `=` や `:` などを含む名前が、読めないまま残る |
| コピーするときに名前の空白や記号を置き換える | プロジェクトの中の画像は、コピーせずに元のパスで参照するので直らない |

## トレードオフ

- 語に書けない字の一覧を Aleph も持つ。golem が一覧に字を足すと、その字を含む名前が読めなくなるおそれがある。
- 改行を含む名前では、`@figure` の行が二行以上に分かれる。golem は読めるが、エディタの色分けは確かめていない。
- CR を含む名前を差し込んだときの、エディタでの行の分かれ方は確かめていない。

## 参考文献

- [golem の記法の文書](https://github.com/tett23/golem/blob/22a95e26a28d63637f7709bf3b1bc9136aaeb898/docs/markup.md)
- [ADR 0334 のファイルのドロップの監査の記録](../audits/2026-12-22-adr-0334-file-drops.md)
