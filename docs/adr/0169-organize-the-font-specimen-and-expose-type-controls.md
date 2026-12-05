# ADR 0169: フォント見本を整理して OpenType 機能を試せるようにする

Status: accepted-pending

## 文脈

例文と描画結果を見比べながら、書体のスタイルと機能を試したい。

## 調査した事項

同梱 Sofel は文字列描画で `--features`、`--variations`、`--named-instance` を受け付ける。
Source Serif 4 の `office` を 48 ppem で描くと、`liga=0` は 124 × 37 px、`liga=1` は 118 × 37 px だった。

## 実装すること

詳細の先頭に書体名、フェイス、版、取得操作をまとめる。
「見本」では例文、スタイル、描画結果を続けて表示する。
「フォント情報」からは版、出所、ライセンス、OpenType 機能、可変軸を確認できるようにする。
機能と軸の操作は、見本欄の折りたたみにまとめる。

選択したフェイスから版、機能タグ、可変軸、名前付きインスタンスを Sofel の API で読む。
読み取れない場合は理由を表示する。
機能タグは、対応する名称がある場合は名称と併記する。
チェックボックスのオンとオフを描画時に Sofel へ渡し、「既定に戻す」で上書きを外す。
Bold と Italic は同じファミリーの実フェイス、名前付きインスタンス、または対応する軸で表示する。
対応しないスタイルは選択できないようにする。
可変軸の現在値と最小、既定、最大の各値を表示し、その範囲内で試せるようにする。

## 不変条件

- I1: 機能と可変軸は、選択したフェイスに記録されたものを表示する。
- I2: 描画の版、フェイス、機能、座標は現在の指定に対応する。
- I3: 例文、スタイル、描画結果は折りたたみを開かずに使える。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 合字対応の機能をオフ | オフを指定して描画する | I1, I2 |
| Bold、Italic がないフェイス | 対応しないスタイルを選べない | I1, I2 |
| 可変軸を上限へ動かす | その座標を Sofel に渡す | I2 |
| 狭い詳細欄 | 例文のあとに見本を読める | I3 |

## 受けいれ条件とテスト設計

- A1: 機能、実スタイル、可変軸があるフォントを用い、同じ例文の字形の変化を確認できる。

固定フォントでメタデータと描画引数を照合する（I1、I2、A1）。
macOS の狭いタブで配置とキーボード操作を確認する（I3）。

## 参考文献

- [Aleph ADR 0159](0159-render-font-specimens-with-sofel.md)
- [Aleph ADR 0164](0164-refine-the-catalog-font-specimen-panel.md)
- [OpenType Layout 共通テーブル](https://learn.microsoft.com/en-us/typography/opentype/spec/chapter2)
- [OpenType Font Variations Table](https://learn.microsoft.com/en-us/typography/opentype/spec/fvar)
