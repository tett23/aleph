# ADR 0170: ライブラリのフォント見本で Golem の原稿を組んで試せるようにする

Status: superseded-pending [{"part":"Golem の機能判定と見本の隔離経路","by":["docs/adr/0267-probe-golem-capabilities-for-font-specimens.md"],"kind":"supplement"}]

## 文脈

書き手は、書体を選ぶとき、本文だけでなく、ルビ、強調、異体字、OpenType の機能を含む組版の結果を見たい。
いまのライブラリの見本は、見本文をプレーンテキストとして Sofel で描くだけなので ([ADR 0159](0159-render-font-specimens-with-sofel.md))、Golem の記法を試せない。

この ADR は、ライブラリの詳細欄の見本で、見本文を Golem の原稿として組んで出せるようにする。
以下では、見本文をプレーンテキストとして扱うモードを**プレーンテキスト**、Golem の原稿として組むモードを**Golem の原稿**と呼ぶ。

## 調査した事項

ライブラリの見本は、見本文を `sofel render --text` に渡して描く ([src-tauri/src/sofel_specimen.rs:93-103](https://github.com/tett23/aleph/blob/ca9b02ce07803b6fd2cff95fe6afcee938321d0c/src-tauri/src/sofel_specimen.rs#L93-L103))。
原稿のプレビューは、Golem で組版する ([ADR 0010](0010-previews.md))。

異体字のパネルは、IVD の候補を選ぶと、基底の字の直後に異体字セレクタを直接書き、`[ivs …]` の記法を使わない ([docs/specifications.md:533](https://github.com/tett23/aleph/blob/ca9b02ce07803b6fd2cff95fe6afcee938321d0c/docs/specifications.md#L533)、[ADR 0192](0192-find-variant-characters.md))。
`ot-features`、`font-axes`、`cid` の語は、app/、src-tauri/src/、仕様書のどこにも無い。

Golem の側では、[tett23/golem root ADR 0582](https://github.com/tett23/golem/blob/26138780b1bdf1d7db4de74804e70248619a697a/docs/adr/0582-inline-glyph-and-font-controls.md) が、インラインの `ivs`、`cid`、`ot-features`、`font-axes` を決めている。
この ADR のステータスは `superseded` で、Web の出力の一部を [tett23/golem root ADR 0587](https://github.com/tett23/golem/blob/26138780b1bdf1d7db4de74804e70248619a697a/docs/adr/0587-select-fonts-by-output-embedding-permissions.md) が置き換えた。
Golem の main のコミット 26138780b では、`ot-features` が `modules/golem-eval/src/Golem/Eval/Builtin.hs` などに実装されている。
ただし、root ADR 0582 を足したコミット (001e131eb、2026-12-06) を含むタグは無い。
Aleph が同梱する Golem は v0.1.0-rc4 である ([tools.versions:6](https://github.com/tett23/aleph/blob/ca9b02ce07803b6fd2cff95fe6afcee938321d0c/tools.versions#L6))。
したがって、同梱の Golem では、これらの記法を使えない。
Golem の docs/specifications.md (26138780b) には、外への入出力を許さずに組む経路の記述が無い (「外への入出力」「入出力」「--sandbox」「--no-io」「--pure」で 0 件)。
Golem のコードにその経路があるかは確かめていない (未確認)。

## 実装すること

### モード

詳細欄の見本文に、「プレーンテキスト」と「Golem の原稿」の切り替えを置く。
プレーンテキストは、これまでどおり Sofel で描く。
Golem の原稿は、選んだフォントを指定した使い捨てのプロジェクトを作り、Golem で組んで、その結果を見本の欄に出す。
組版で診断が出たときは、結果の代わりに診断を出す。

### 隔離

使い捨てのプロジェクトは、外への入出力を許さない Golem の実行の経路で組む。
Golem にその経路が無ければ、Golem の側で経路を決めて実装するまで、この ADR を実装しない。
元のワークスペースの設定、外部の参照、独自の関数、プラグインは引き継がない。
元のワークスペースと共有アセットには書き込まない。

### 異体字と機能

見本文に直接書いた異体字セレクタと、Golem の `ivs` で選んだ字形を、どちらも組版の結果に出す。
`ot-features` のオンとオフは、指定した範囲にだけ当てる。
[ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md) の機能と可変軸の欄は、Golem に渡せる指定に限って、Golem の原稿のモードでも使えるようにする。

### Golem が対応していないとき

使っている Golem がこれらの記法に対応していないときは、その理由を出す。
Golem の原稿のモードの残りの機能 (ルビ、強調など) は使えるようにする。
この ADR の実装は、root ADR 0582 を実装した Golem のリリースを同梱した後に行う。

## 実装しないこと

- 見本文を原稿として保存すること。
- 元のワークスペースの `style.toml` やプラグインを見本に当てること。
- Golem の記法を Aleph で組み直すこと。組版は Golem が行う。

## 不変条件

- I1: Golem の原稿のモードは、選んだフォントで組み、結果か診断のどちらかを出す。
- I2: 見本の組版は、使い捨てのプロジェクトの外のファイルを読まず、元のワークスペースと共有アセットに書き込まない。
- I3: 見本文、フォント、モードを変えた後に届いた、変える前の要求の結果は出さない。
- I4: 直接書いた異体字セレクタと、同じ組を指定した `ivs` は、同じ字形を選ぶ。
- I5: `ot-features` の指定は、指定した範囲にだけ当たり、その外の字形を変えない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| ルビと強調を含む見本文 | 記法を反映した組版の結果を出す | I1 |
| 閉じていない `[ruby` を含む見本文 | 診断を出す | I1 |
| 外部のファイルを参照する見本文 | 外を読まず、元のワークスペースを変えない | I2 |
| 基底の字と非既定のセレクタの組、同じ組の `ivs` | 二つの字形が一致し、基底の字だけのときと違う | I4 |
| `[ot-features "liga": office]` と `[ot-features "-liga": office]` | 範囲の中の字形だけが変わる | I5 |
| 組版の途中でモードをプレーンテキストに切り替える | 古い組版の結果を出さない | I3 |

## 受けいれ条件

- A1: 選んだ書体で、ルビと強調を含む見本文を組んで見られる。
- A2: 非既定の異体字を持つ書体で、セレクタの直接の入力と `ivs` が同じ異体字を出す。
- A3: 機能を持つ書体で、`ot-features` のオンとオフが見本の字形に表れる。

## テスト設計

固定のフォントと試験用の Golem を使い、ルビ、異体字、合字の組版の結果を確かめる (I1、I4、I5)。
誤った記法の診断、外部の参照、古い応答の破棄を確かめる (I1、I2、I3)。

A1 から A3 は、root ADR 0582 を実装した Golem を設定した macOS のデバッグ版で手で確かめる。

## トレードオフ

書き手は、書体を共有アセットに足す前に、原稿と同じ記法で組んだ結果を見られる。
一方で、見本を出すたびに Golem で組むので、プレーンテキストより時間がかかる。
異体字と機能の部分は、Golem のリリースを待つ。

## 参考文献

- [ADR 0010](0010-previews.md)
- [ADR 0159](0159-render-font-specimens-with-sofel.md)
- [ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md)
- [ADR 0192](0192-find-variant-characters.md)
- [tett23/golem root ADR 0582](https://github.com/tett23/golem/blob/26138780b1bdf1d7db4de74804e70248619a697a/docs/adr/0582-inline-glyph-and-font-controls.md)
- [tett23/golem root ADR 0587](https://github.com/tett23/golem/blob/26138780b1bdf1d7db4de74804e70248619a697a/docs/adr/0587-select-fonts-by-output-embedding-permissions.md)
