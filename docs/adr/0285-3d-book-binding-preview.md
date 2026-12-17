# ADR 0285: 3D 製本プレビューで背表紙とノドを確認する

Status: accepted-pending

## 文脈

[ADR 0271](0271-show-facing-pages-and-gutter-warnings.md) はページプレビューに平面の見開きとノドの注意帯を追加した。
しかし、平面の見開きだけでは、閉じた冊子の背表紙の文字位置、小口や天地の見え方、および開いた本の開き角によるノド付近の見えにくさを確認できない。
[shem ADR 0111](https://github.com/tett23/shem/blob/0f9a8a61bea5c3c940f08f2c43fe3c48d12fb444/docs/adr/0111-preview-book-spine-and-gutter.md) は、`shem.wasm` に製本向けのジオメトリ取得入口を追加し、無線綴じの 3D 表示と展開図を提供するモジュールを定めた。
本 ADR では、Aleph のページプレビューにこの 3D 製本プレビューを統合し、平面の見開きと 3D の背とノドの確認を切り替えられるようにする。

## 調査した事項

`shem` コミット `0f9a8a6` の [wasm/book-pdf.ts](https://github.com/tett23/shem/blob/0f9a8a61bea5c3c940f08f2c43fe3c48d12fb444/wasm/book-pdf.ts) は、`shem_open_book`、`shem_page_count`、`shem_book_page_geometry`、`shem_book_geometry_ptr`、および `shem_book_geometry_len` を用いてページごとの `geometry-v1` を取得する。
同ファイルの `openBookPreviewPdf` は、ソフトプルーフの拡張が使える場合に用紙色付きのページ画像を返し、使えない場合は通常の仕上がり描画にフォールバックする。

同コミットの [wasm/book.ts](https://github.com/tett23/shem/blob/0f9a8a61bea5c3c940f08f2c43fe3c48d12fb444/wasm/book.ts) にある `layoutBookPreview` は、左綴じと右綴じの配置、本文ページの仕上がり寸法の一致検査、葉数と紙厚からの本文厚み計算、任意の明示背幅（mm）、展開表紙のパネル境界と寸法差、および見開きの開き角（0度から180度）と左右ノド注意帯を算出する。
また、[wasm/book-view.ts](https://github.com/tett23/shem/blob/0f9a8a61bea5c3c940f08f2c43fe3c48d12fb444/wasm/book-view.ts) の `mountBookPreview` は、閉じた本（`closed`）、開いた本（`open`）、展開表紙（`cover`）、および平面見開き（`spread`）の四つの視点を切り替える DOM ビューを提供する。

一方、Aleph コミット `606d7c2` の [app/preview/book.ts](https://github.com/tett23/aleph/blob/606d7c24a645c14877e142e08a773456b1757362/app/preview/book.ts) は `mode: "single" | "facing"` のみを持ち、3D 製本表示や展開表紙 PDF を扱う経路を持たない。
同コミットの [app/preview/proof/wasm.ts](https://github.com/tett23/aleph/blob/606d7c24a645c14877e142e08a773456b1757362/app/preview/proof/wasm.ts) も `shem_open_book` 系の関数を宣言していない。

## 実装すること

### ページプレビューへの統合

[app/preview/mount.ts](../../app/preview/mount.ts) と [app/preview/window.ts](../../app/preview/window.ts) のページプレビューツールバーに「製本 3D」の切り替えを追加する。
既存の「単ページ」と「見開き」（[ADR 0271](0271-show-facing-pages-and-gutter-warnings.md)）の動作はそのまま残す。
「製本 3D」を選んだときは、閉じた本、開いた本、展開表紙、および平面見開きの視点を切り替えられる製本ビューを表示する。

### 入力と用紙設定の連携

本文 PDF に加えて、任意の展開表紙 PDF を選択またはプロジェクトの表紙出力から指定できるようにする。
綴じ方向はプロジェクト設定（左綴じまたは右綴じ）を初期値とし、ツールバーで切り替えられるようにする。
本文と表紙の用紙設定には [ADR 0284](0284-preview-paper-color-and-thickness.md) で解決した紙厚（µm）と紙白を渡す。
明示の背幅（mm）、見開きの開き角（0度から180度）、および左右のノド注意帯の幅（mm）を入力できるようにする。

### 3D 表示と寸法検証

閉じた本では、回転操作によって表1、背表紙、表4、小口、天地、および表紙の厚みを確認できるようにする。
本文の厚みは、本文ページ数を2で割って切り上げた葉数と本文1枚の厚みの積とし、明示の背幅が未指定の場合はこれを推定背幅として用いる。
開いた本では、開き角に応じて見開きを背で折れる二面として近似表示し、平面見開きと同じノド注意帯を重ねられるようにする。

展開表紙の表示では、左綴じを左から表4、背、表1、右綴じを表1、背、表4として境界ガイドを重ねる。
展開表紙の仕上がり寸法が期待寸法（`2 × 本文幅 + 背幅`、高さは本文高さ）と異なる場合は、絵柄の倍率を1に保ったまま中心を揃えて寸法差を表示する。
本文ページの仕上がり寸法が混在する場合は、該当するページ番号を示して単一寸法の本として配置できない旨をエラー表示する。

### 未対応 Wasm への案内と非破壊

`shem.wasm` に `shem_open_book` または `shem_book_page_geometry` がない場合は、製本 3D を無効化して `shem ADR 0111` に対応した `shem.wasm` が必要である旨を表示する。
製本プレビュー上の綴じ方向、背幅、開き角、注意帯、および表紙割り当ての操作は、元の本文 PDF、表紙 PDF、およびプロジェクト設定を書き換えない。

## 実装しないこと

無線綴じ以外の製本方式（中綴じ、上製本など）、入稿用の面付け、PDF 修正、糊や圧縮や紙目の物理モデル、および製本所固有の寸法保証は行わない。

## 型とデータ構造

`app/preview/proof/wasm.ts` に次の Wasm 入口を任意拡張として追加する。

```text
BookPdfExports = {
  shem_open_book(ptr: number, len: number, dpi: number): number,
  shem_page_count(doc: number): number,
  shem_book_page_geometry(doc: number, page: number): number,
  shem_book_geometry_ptr(doc: number): number,
  shem_book_geometry_len(doc: number): number,
}
```

製本レイアウトの入力と出力型は `shem` の `wasm/book.ts`（`BookPageGeometry`, `BookLayoutInput`, `BookLayout`, `CoverPanel`, `SpreadPage`）と互換にする。

## 不変条件

- I1: 本文の厚みは本文ページ数から求めた葉数（切り上げ）と本文1枚の厚みの積であり、明示背幅の有無や展開表紙の有無で変わらない。
- I2: 綴じ方向を反転させると、背を中心として表1と表4の配置、見開きの左右ページ、およびノド注意帯が付く内側の縁がすべて反転する。
- I3: 展開表紙の実寸が期待寸法と異なる場合でも、絵柄の描画倍率は常に1であり、寸法差が mm 単位で示される。
- I4: 製本プレビューで視点、綴じ方向、背幅、開き角、または注意帯を変更しても、本文 PDF、表紙 PDF、およびプロジェクト設定のバイト列は変わらない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 本文 101 ページ、紙厚 120 µm、明示背幅 7 mm | 51 葉、末尾に白面、本文厚み 6.12 mm、背幅 7 mm | I1 |
| 同じ本文と展開表紙で左綴じと右綴じを切り替える | 表1と表4、見開き左右、ノド側がすべて反転する | I2 |
| 期待幅より 2 mm 狭い展開表紙 | 幅の差 -2 mm を表示し、絵柄の倍率を1に保つ | I3 |
| 仕上がり寸法が異なるページを含む本文 PDF | 異なるページ番号を示し、配置を拒む | I3 |
| 開き角と注意帯幅を連続変更する | 入力 PDF と設定ファイルのハッシュが一致する | I4 |

## 受けいれ条件

- A1: 閉じた本を回転させて背表紙の文字位置と小口を確認し、同じ設定の展開表紙で背の境界ガイドと実寸差を確認できる。
- A2: 開いた本で開き角を動かしたときにノド付近の見え方が変わり、平面見開きとノド注意帯で同じ位置を照合できる。

## テスト設計

`ADR 0285 I1: 葉数と本文厚みと背幅の解決を確かめる` は、偶数ページ、奇数ページ（末尾白面）、および明示背幅指定時の厚みを検証する。
`ADR 0285 I2: 綴じ方向の反転で表紙とノドが反転する` は、左右綴じでの表1と表4の座標、見開き順、および `gutterEdge` を比較する。
`ADR 0285 I3: 表紙の寸法差と混在ページの拒否を確かめる` は、実寸違いの展開表紙での倍率1維持と、異寸本文ページに対するページ番号付きエラーを確かめる。
`ADR 0285 I4: 製本プレビュー操作で入力ファイルが変わらない` は、設定変更前後の本文 PDF とプロジェクト設定の SHA-256 を比較する。
A1 と A2 は実機で背文字入りの展開表紙とノド罫線入りの本文を開き、表示と操作結果を確認する。

## トレードオフ

`shem` の `wasm/book.ts` 相当の幾何計算をブラウザ側で共有することで、平面見開きと 3D 表示の寸法基準を統一できる。
その一方、表紙や見開きの高精度な物理変形（紙のたわみなど）は二面近似にとどまる。

## 参考文献

- [ADR 0175: タブを別ウィンドウに切り離す](0175-open-any-tab-in-a-separate-window.md)
- [ADR 0271: ページプレビューに見開きとノドの警告を出す](0271-show-facing-pages-and-gutter-warnings.md)
- [ADR 0284: 用紙の色と紙厚を分版プレビューと製本プレビューに反映する](0284-preview-paper-color-and-thickness.md)
- [shem ADR 0111: 3D 製本プレビューで背とノドを確認する](https://github.com/tett23/shem/blob/0f9a8a61bea5c3c940f08f2c43fe3c48d12fb444/docs/adr/0111-preview-book-spine-and-gutter.md)
- [shem wasm/book.ts](https://github.com/tett23/shem/blob/0f9a8a61bea5c3c940f08f2c43fe3c48d12fb444/wasm/book.ts)
- [shem wasm/book-pdf.ts](https://github.com/tett23/shem/blob/0f9a8a61bea5c3c940f08f2c43fe3c48d12fb444/wasm/book-pdf.ts)
- [shem wasm/book-view.ts](https://github.com/tett23/shem/blob/0f9a8a61bea5c3c940f08f2c43fe3c48d12fb444/wasm/book-view.ts)
