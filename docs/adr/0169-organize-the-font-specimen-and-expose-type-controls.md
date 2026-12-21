# ADR 0169: ライブラリのフォント見本で OpenType の機能と可変軸を試せるようにする

Status: superseded [{"part":"機能","by":["docs/adr/0198-list-font-features-and-axes-with-ktav-inspect.md"]},{"part":"可変軸とスタイル","by":["docs/adr/0198-list-font-features-and-axes-with-ktav-inspect.md"]},{"part":"一覧を読めないとき","by":["docs/adr/0198-list-font-features-and-axes-with-ktav-inspect.md"]},{"part":"不変条件 I5 と境界の表","by":["docs/adr/0198-list-font-features-and-axes-with-ktav-inspect.md"]},{"part":"受けいれ条件","by":["docs/adr/0198-list-font-features-and-axes-with-ktav-inspect.md"]},{"part":"テスト設計","by":["docs/adr/0198-list-font-features-and-axes-with-ktav-inspect.md"]},{"part":"詳細欄の並び","by":["docs/adr/0318-redesign-library-information-architecture-and-3-pane-layout.md"],"kind":"supplement"}]

## 文脈

書き手は、書体を選ぶとき、合字や字形の切り替えなどの OpenType の機能と、太さなどの可変軸で、見本の字形がどう変わるかを見たい。
いまのライブラリの詳細欄では、見本文を変えられるだけで、機能も軸も変えられない ([ADR 0164](0164-refine-the-catalog-font-specimen-panel.md))。

この ADR は、詳細欄の並びを整え、見本の描画に機能と可変軸の指定を足す。
以下では、OpenType の GSUB と GPOS の機能を**機能**、可変フォントの `fvar` の軸を**可変軸**と呼ぶ。

## 調査した事項

Aleph は、見本を描くときに Sofel の `render` に `--ppem`、`--face`、`--text` だけを渡す ([src-tauri/src/sofel_specimen.rs:93-103](https://github.com/tett23/aleph/blob/ca9b02ce07803b6fd2cff95fe6afcee938321d0c/src-tauri/src/sofel_specimen.rs#L93-L103))。

同梱の Sofel は v1.0.0-rc1 である ([tools.versions:10](https://github.com/tett23/aleph/blob/ca9b02ce07803b6fd2cff95fe6afcee938321d0c/tools.versions#L10))。
その `render` は、文字列の描画で `--features` を受け付ける ([sofel の crates/sofel-cli/src/bin/sofel.rs:77](https://github.com/tett23/sofel/blob/2b48ba044df88c313cdf45efec82651caf71032b/crates/sofel-cli/src/bin/sofel.rs#L77))。
また、`--variations` (軸の座標) と `--named-instance` (名前付きインスタンス) も受け付ける ([sofel の crates/sofel-cli/src/render.rs:48-49](https://github.com/tett23/sofel/blob/2b48ba044df88c313cdf45efec82651caf71032b/crates/sofel-cli/src/render.rs#L48-L49))。

Sofel v1.0.0-rc1 の CLI のサブコマンドは `hint`、`render`、`shape`、`paint`、`validate`、`subset` だけで、フェイスが持つ機能のタグや可変軸を一覧するものは無い ([sofel の crates/sofel-cli/src/bin/sofel.rs:114-122](https://github.com/tett23/sofel/blob/2b48ba044df88c313cdf45efec82651caf71032b/crates/sofel-cli/src/bin/sofel.rs#L114-L122))。

## 実装すること

### 詳細欄の並び

詳細欄の先頭に、ファミリー名、フェイス、版、取得の操作をまとめる。
その下に「見本」を置き、見本文、スタイル、見本の描画を続けて出す。
機能と可変軸の操作は、見本の下の折りたたみにまとめる。
見本文、スタイル、描画は、折りたたみを開かずに使える。
出所とライセンスは「フォント情報」の欄に出す。

### 機能

選んだフェイスが持つ機能のタグを、チェックボックスで並べる。
登録された名前があるタグ (`liga` の「標準の合字」など) は、名前を併記する。
チェックボックスを変えると、その指定を `--features` で Sofel に渡して描き直す。
「既定に戻す」は、書き手の指定をすべて外す。

### 可変軸とスタイル

可変軸ごとに、いまの値と、最小、既定、最大の値を出し、その範囲で値を変えられるようにする。
値は `--variations` で Sofel に渡す。

Bold と Italic は、同じファミリーの実際のフェイス、名前付きインスタンス、対応する軸のどれかで出す。
どれも無いスタイルは選べないようにする。

### 一覧を読めないとき

機能と可変軸の一覧は、Sofel に一覧を出すサブコマンドを足してから読む。
そのサブコマンドは、Sofel の側の ADR で決める。
機能と可変軸の欄と、名前付きインスタンスか軸で出すスタイルは、そのサブコマンドを同梱した後に実装する。
それまでは、詳細欄の並びと、同じファミリーの実際のフェイスで出すスタイルだけを実装する。
一覧を読めないフェイスでは、その理由を出し、見本文と描画は使えるようにする。

## 実装しないこと

- 機能や可変軸の指定を保存すること。
- ライブラリのアセットの見本と、見本のタブ ([ADR 0127](0127-font-specimen-editor-tabs.md)) に機能と可変軸の操作を足すこと。
- 原稿の組版に機能や可変軸を渡すこと。それは [ADR 0170](0170-accept-gm-in-font-specimens.md) で扱う。

## 不変条件

- I1: 機能と可変軸の欄は、選んだフェイスに記録された機能と軸だけを出す。
- I2: 描画の要求のフェイス、機能、軸の座標は、そのときの欄の指定と一致する。
- I3: 見本文、スタイル、描画は、折りたたみを閉じたまま使える。
- I4: 可変軸の値は、そのフェイスの最小から最大の範囲を出ない。
- I5: 実際のフェイス、名前付きインスタンス、対応する軸のどれでも出せないスタイルは、選べない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `liga` を持つフェイスで `liga` をオフにする | `--features` に `-liga` を渡して描く | I1, I2 |
| `liga` を持たないフェイス | `liga` のチェックボックスを出さない | I1 |
| Bold のフェイスも `wght` 軸も無いファミリー | Bold を選べない | I5 |
| `wght` を最大の値にする | その座標を `--variations` で渡す | I2, I4 |
| `wght` に最大を超える値を入れる | 最大の値で描く | I4 |
| 「既定に戻す」を押す | 書き手の指定を外して描く | I2 |
| 狭い詳細欄で折りたたみを閉じている | 見本文の後に描画を読める | I3 |

## 受けいれ条件

- A1: 機能、Bold と Italic のフェイス、可変軸を持つフォントで、同じ見本文の字形が指定に応じて変わる。機能と軸は、Sofel の一覧のサブコマンドを同梱した後に確かめる。

## テスト設計

固定のフォントを使う Rust のテストで、フェイスの機能と軸の一覧と、Sofel に渡す引数を確かめる (I1、I2、I4)。
TypeScript の画面のテストで、欄の指定から描画の要求を作ることと、折りたたみを閉じたまま見本文と描画を使えることを確かめる (I2、I3)。
同じ画面のテストで、出せないスタイルを選べないことを確かめる (I5)。

A1 は、macOS のデバッグ版で、可変フォントの Source Serif 4 などを使い、狭いタブとキーボードの操作で手で確かめる。

## トレードオフ

書き手は、書体を共有アセットに足す前に、機能と軸の違いを見比べられる。
一方で、詳細欄の操作が増え、描画の要求の引数も増える。
Sofel v1.0.0-rc1 には一覧を読む手段が無いので、機能と可変軸の欄は Sofel の対応を待つ。

## 参考文献

- [ADR 0127](0127-font-specimen-editor-tabs.md)
- [ADR 0159](0159-render-font-specimens-with-sofel.md)
- [ADR 0160](0160-manage-and-bundle-sofel.md)
- [ADR 0164](0164-refine-the-catalog-font-specimen-panel.md)
- [ADR 0170](0170-accept-gm-in-font-specimens.md)
- [OpenType Layout common table formats](https://learn.microsoft.com/en-us/typography/opentype/spec/chapter2)
- [OpenType fvar table](https://learn.microsoft.com/en-us/typography/opentype/spec/fvar)
