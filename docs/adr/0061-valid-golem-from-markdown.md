# ADR 0061: Markdown と TeX の原稿変換を Golem に集約し、変換結果を保存前に確認する

Status: superseded-pending [{"part":"LaTeX の呼び方と保存で書くファイル","by":["docs/adr/0369-add-theorem-styles-when-importing-latex.md"],"kind":"supplement"},{"part":"変換の待ち、中止、止まったときの画面","by":["docs/adr/0374-go-on-when-a-latex-import-stops.md"],"kind":"supplement"}]

## 文脈

同じ Markdown を Aleph とコマンドラインで変換したときに、解釈や残る文字が違うと移行結果を再現できない。
変換を Golem に集約し、著者が未対応の記法を原文と照らしてから保存できるようにする。

## 調査した事項

[変換の画面](../../app/mdconvert.ts) は選択した Markdown の保存先と既存ファイルを調べ、未保存の原稿も Rust に渡す。
[保存処理](../../src-tauri/src/mdconvert.rs) は Rust の markdown_to_gm を呼ぶ。
[ADR 0116](0116-own-domain-logic-in-rust.md) は変換とファイルの操作を Rust 側に集める案である。

### 以前の実装で得た回帰例

以下は旧 TypeScript 実装の調査記録で、現行の Rust 実装や新しいパーサーの実測値には含めない。

変換の関数 `mdToGm` を次の三種類の入力で動かし、結果を golem 0.1.0-rc4（調査時の同梱版、`tools.versions`）の `golem check` と `golem build --target text` に通した（2026-11-09）。

- **集めた文書**：手元のリポジトリにある Markdown の 767 ファイル（開発者向けの README や仕様書が多く、314 ファイルに仮名を含む）と、Aleph のテストの中の Markdown の 76 件。
  計 843 件、5.76 MB。
- **端の入力**：表、コードブロック、画像、行頭の記号、エスケープ、実体参照、改行などの境目を狙って手で書いた 314 件。
- **乱択の入力**：Markdown と Golem の記号を並べた断片から作った 1,500 件（関数が落ちないかは、別に 20 万件で確かめた）。

それぞれを空行の様式と改行の様式の二つで変換し、画像のパスにはダミーの画像を置いて、ファイルがないこと（G02033）以外のエラーを数えた。
文字の欠けは、Markdown を CommonMark と GFM の読み方（marked 16.4.2）で HTML にして見える文字を取り出し、golem の text 出力の文字と、空白を除いた多重集合で比べて探した。

### 関数は落ちないが、Golem が読めない gm を書く

`mdToGm` は、どの入力でも例外を投げずに文字列を返した。
しかし、集めた文書の 843 件のうち、空行の様式で 104 件、改行の様式で 119 件の結果に、`golem check` のエラーが出た。
端の入力では 314 件のうち 38 件、乱択の入力では 1,500 件のうち 54 件である。
原因は、次の 13 種類に分かれる（件数は集めた文書の空行の様式でのファイルの数）。

1. **表をそのまま写す**：表の行を Markdown のまま書き出すので、セルの数のずれ（G01015、34 件）、セルの中の `%%` が始めるコメント（G01023、25 件）、セルの中の `[` とリンク（G02022、G01021、G02002）、両端に `|` のない行や字下げした行（G01010、G01011）が、Golem の表の規則に当たる。
合わせて 70 件を超え、最も多い。
2. **`@figure` のパスを引用符で囲まない**：URL（`https://…`）、`"`、`=`、空白を含むパスが、引数として読めない（G01010、G02032）。外部の画像を指す 29 件の大半がこれである。
3. **コードブロックの開始の行の情報文字列**：`` ```js title=x ``、`` ```diff js:ファイル名.js ``、`` ```terraform/app/variables.tf `` のような開始の行は、Golem の言語の名前とキーワード引数の規則に合わない（G02069、G01010、G01019）。
4. **コードブロックの中の `` ``` `` の行**：Golem のコードブロックは、`` ``` ``（後ろの空白は許す）だけの行で閉じる。
Markdown の ```` ```` ```` や `~~~` の中にある `` ``` `` の行で早く閉じ、後ろが崩れる（G01016）。
5. **最初の階層 1 の見出しより前の図版**：Golem は章の外の図版に章番号を使う番号を振れない（G04004、6 件）。
6. **`%` の並び**：`\%%%` のように書き出すと、Golem は `\%` の後の `%%` をコメントの始まりと読む（G01018）。
7. **中身のない項目**：`- ` だけの項目は、Golem がブロックとして読めない（G01010）。
8. **`\` で終わる alt**：`alt="a\"` の `\"` が文字列を閉じない（G01010）。
9. **alt のない画像の埋め込み**：`![[pic.png]]` を `@figure pic.png` にするが、Golem は alt を必須とする（G02028）。
10. **行頭がブロックの記号になるシートの埋め込み**：`![[@x]]` の名前だけの段落が `@x` で始まり、ブロックコマンドになる（G02009）。
11. **制御文字**：U+0000 から U+001F のうちタブと改行以外と、U+FFFE、U+FFFF を、Golem は原稿のどこにも書けない（G02089）。
段落、コードブロック、本文のコードのどれでも同じであることを rc4 で確かめた。
12. **形式と場所が合わない画像**：GIF と WebP（G02074）、`/` で始まるパス（G02060）、`?raw=true` の付いたパス（G02032）。
Golem の図版のパスはプロジェクトのルートからの相対パスで、`.md` のディレクトリからの相対パスをそのまま写すと、`chapters/` の中のシートでは別のファイルを指す。
13. **引用の中のブロック**：引用の行を一つの段落としてつなぐので、改行の様式では引用の中のコードブロックが一行になって閉じない（G01016）。

### 黙って欠ける文字と構造

エラーの出ない結果にも、Markdown で見える文字や構造が欠けるものがあった。

- **欧文の語のあいだの改行**：Golem の空行の様式は段落の中の改行を空白なしでつなぎ、改行の様式でも Aleph は行を空白なしでつなぐ。
  行末と次の行頭がともに英数字の柔らかい改行は、843 件のうち 345 件に計 8,461 か所あり、`hello` と `world` が `helloworld` になる。
- **読み方が知らない記法**：字下げのコードブロック（50 ファイル、201 か所）、Setext の見出し（`Title` と `=====` の二行。
  68 ファイル、520 か所）、参照のリンク（`[text][r]` と `[r]: URL`。
  52 ファイル）、1 以外から始まる番号付きリスト（19 ファイル、60 か所）、front matter（20 ファイル）、実体参照（`&amp;` など。
  27 ファイル）、先頭の BOM、`***x***`、行をまたぐ強調、一行の ```` ```code``` ````。
  これらは記号が文字として残るか、見出しや番号が失われる。
- **引用とリストの構造**：引用の中のリストと見出し、入れ子の引用、リストの項目の続きの行と、項目の中の段落とコードブロック。
- **リンクの URL**：Markdown のリンクは 607 ファイルに計 14,259 か所ある（自動リンクを含む）。
  すべて文字だけになる。

### 長い行で時間が二乗で伸びる

読み方の `closing`（強調の閉じを探す）と `bracket`（`]` を探す）は、開きの記号ごとに行の終わりまで走査する。
`s.slice(i)` で行の残りを写す箇所も四つある。
そのため、閉じない開きの記号が並ぶ一行で、時間が長さの二乗で伸びる。
`![a` を 16,000 回並べた 48 KB の一行は 22.6 秒、`_a ` を 16,000 回並べた一行は 20.9 秒かかった（`[a](` は 12.5 秒、`[[a` は 8.9 秒）。
同じ読み方はプレビューと字数の数え方も使うので、そうした行を含むシートは、変換に限らず固まる。

### [ADR 0016](0016-markdown-to-gm.md) の前提が古い

[ADR 0016](0016-markdown-to-gm.md) は「Golem にリンクの記法がないため」リンクの URL を捨てるとした。
今の Golem は `[link "URL": 文字]`（[tett23/golem ADR 0182: 外部へのリンク](https://github.com/tett23/golem/blob/40eb98ce0abc39c8b11db3c09389b98e8e2efe05/docs/adr/0182-external-links.md)）、`[note: …]`、`@nonumber`、`@number N`、定義リストを持ち、rc4 で使える。
取り消し線（[tett23/golem ADR 0270: 下線と打ち消し線](https://github.com/tett23/golem/blob/7e8fe7d3d59d893342c0e55a1cb6d1a39245a482/docs/adr/0270-underline-and-strikethrough.md)）と上付き、下付き（[tett23/golem ADR 0269: 上付きと下付き](https://github.com/tett23/golem/blob/7e8fe7d3d59d893342c0e55a1cb6d1a39245a482/docs/adr/0269-superscript-and-subscript.md)）は Golem の main に入ったが、rc4 にはない。

## 実装すること

### 変換の入口

[ADR 0016](0016-markdown-to-gm.md) の変換操作を .md と .tex に広げる。
ファイルツリーと開いている原稿から「原稿に変換」を選び、Markdown は GFM と Zenn、.tex は LaTeX 本文と単体の TikZ を選ぶ。
対象と形式を表示し、拡張子だけで確定しない。

Rust がパスと原稿の版を検証し、`Golem root ADR 0666` の `golem import` に UTF-8 の原稿を標準入力で渡す。
出力先には標準出力を指定し、返されたバイト列をプレビューと保存に共用する。
変換の構文解析には Golem の peg-hs 生成パーサーを使い、Aleph に別の移行用パーサーを持たない。
既存の Markdown プレビューや字数の読み方は変えない。
対応する Golem がないときは不足する機能を示し、以前の変換器に黙って切り替えない。

### アルゴリズム（照合と保存）

入力側には変換前の文字列、出力側には .gm と診断を表示する。
未対応の範囲は変換前後の双方を強調し、プリアンブルには評価せずに原文を保ったことを示す。
未対応部分に .gm の命令が含まれ得るため、変換だけでは章登録、検査、ビルドを始めない。
使い手が内容を確認してから保存、章登録と検査を選べるようにする。

保存時には既存の変換計画の版を再検査する。
保存先に同名の .gm がある場合は上書きの差分を示し、取消時には既存の原稿も manifest.toml も変更しない。
変換中に原稿または保存先が変わった場合は結果を破棄する。
元の Markdown と TeX は更新しない。

## 実装しないこと

Aleph 固有の規則で未知の記法を消さず、すべての出力が無修正で組版できるという保証はしない。
プリアンブルの実行や外部 URL の取得は行わない。

## 型とデータ構造

変換の要求には開いた原稿の版を含め、保存先の状態と分けて検証する。

```text
Request = {path: Text, revision: Text, format: gfm | zenn | latex | tikz, input: Bytes}
Plan = {destination: Text, overwrite: Bool, revision: Text}
Result = {request: Request, plan: Plan, gm: Bytes, diagnostics: List<Diagnostic>}
```

## 不変条件

- I1: 同じ原稿、方言、代替文と Golem の版で得る出力は CLI の出力にバイト一致する。
- I2: 未対応部分の原文とその順序を保ち、確認前に出力を実行しない。
- I3: 取消、版の不一致、変換の失敗では原稿も章の一覧も変更しない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 空の Markdown | CLI と同じ空出力 | I1 |
| 表、引用、改行、コードと画像を含む一章 | CLI と同じ出力と診断 | I1 |
| 未知の命令の前後に同じ語 | 未対応の位置と原文を保つ | I2 |
| プリアンブルの直後に未知の環境 | 両方を原文で残す | I2 |
| 保存先を外部で変更 | 保存を取り消す | I3 |

## 受けいれ条件

- A1: 四つの入力種別で変換結果を確認し、保存と章登録を個別に選べる。

## テスト設計

`adr0061_i1_cli` は以前の例のうち表、画像、柔らかい改行、制御文字、閉じないフェンスと長い一行を CLI と比較する。
`adr0061_i2_raw` は `Golem root ADR 0679` の未知記法の例でバイト範囲と自動実行がないことを調べる。
`adr0061_i3_cancel` は未保存の編集、同名ファイル、保存時の競合と変換失敗を試す。
`adr0061_a1_project` は本の内外から各形式を読み、章登録を選んだ場合だけ一覧が変わることを調べる。

## トレードオフ

変換機能の利用には対応する Golem が必要になる。
同じパーサーで CLI と画面の結果を照合でき、回復規則を二か所に持たずに済む。

## 参考文献

- 変換の旧実装：https://github.com/tett23/aleph/blob/5512ec8ad09f49fef3bcd8f87ee5e38b24e6d19d/app/mdgm.ts
- 読み方の旧実装：https://github.com/tett23/aleph/blob/5512ec8ad09f49fef3bcd8f87ee5e38b24e6d19d/app/md.ts
- 変換の旧テスト：https://github.com/tett23/aleph/blob/5512ec8ad09f49fef3bcd8f87ee5e38b24e6d19d/app/mdgm.test.ts
- Golem の記法（rc4）：https://github.com/tett23/golem/blob/40eb98ce0abc39c8b11db3c09389b98e8e2efe05/docs/markup.md （段落と改行 L40-L131、エスケープ L132-L152、コメント L153-L171、番号付きリスト L221-L239、図版 L309-L394、表 L395-L470、コードブロック L471-L561、脚注 L1446-L1455、リンク L1496-L1531）
- Golem の出力に書けない文字（rc4）：https://github.com/tett23/golem/blob/40eb98ce0abc39c8b11db3c09389b98e8e2efe05/docs/specifications.md#L684
- [tett23/golem ADR 0182: 外部へのリンク](https://github.com/tett23/golem/blob/40eb98ce0abc39c8b11db3c09389b98e8e2efe05/docs/adr/0182-external-links.md)
- [tett23/golem ADR 0269: 上付きと下付き](https://github.com/tett23/golem/blob/7e8fe7d3d59d893342c0e55a1cb6d1a39245a482/docs/adr/0269-superscript-and-subscript.md)
- [tett23/golem ADR 0270: 下線と打ち消し線](https://github.com/tett23/golem/blob/7e8fe7d3d59d893342c0e55a1cb6d1a39245a482/docs/adr/0270-underline-and-strikethrough.md)
- CommonMark Spec 0.31.2：https://spec.commonmark.org/0.31.2/ （4.3 Setext の見出し、4.4 字下げのコードブロック、4.5 フェンスのコードブロック、4.7 リンクの参照の定義、6.2 実体参照、6.4 強調と区切りの積み上げ、付録 A の強調の手続き）
- GitHub Flavored Markdown Spec：https://github.github.com/gfm/ （4.10 表、6.9 拡張された自動リンク）
- RFC 3986, Uniform Resource Identifier (URI): Generic Syntax：https://www.rfc-editor.org/rfc/rfc3986
- WHATWG HTML, Named character references：https://html.spec.whatwg.org/multipage/named-characters.html
- marked 16.4.2（調べで比べた読み方）：https://github.com/markedjs/marked
