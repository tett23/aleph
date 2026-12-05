# ADR 0148: エディタのコードブロックに IBM Plex Mono Regular を使う

Status: proposed

## 文脈

原稿に挟んだコードブロックが、前後の本文に対して太く見える。
通常エディタと Canvas の両方で、コードブロックの文字サイズを保ち、英数字と日本語が混ざる例を読みやすくする。

## 調査した事項

エディタの字句解析では、`.gm` のコードブロック、Markdown のコードブロックと行内コードを `t-code` にしている。
通常エディタの `t-code` と Canvas のコード描画は、`--mono` で指定した等幅フォントを使う。

macOS の WKWebView で、現行の等幅フォント、`ui-monospace` のウェイト 300 と 350、IBM Plex Mono Regular を 16 CSS px で比較した。
ウェイト 300 の試作は細すぎるとの指摘があり、指示者は比較見本から IBM Plex Mono Regular を選んだ。

## 実装すること

コードブロックの中身に専用の字句クラスを使う。
通常エディタの `.gm` と Markdown、Canvas の `.gm` では、その範囲の英数字などを同梱の IBM Plex Mono Regular で描く。
IBM Plex Mono にない日本語の字は、ヒラギノ角ゴシックなどにフォールバックする。
読み込み前もフォールバックで表示し、Canvas は読み込み後に字幅を測り直して描画する。

IBM が配布している Regular の WOFF2 を改変せず同梱し、同じ版の SIL Open Font License 1.1 の文書を製品のリソースに含める。
配布元のコミットは `ba3013d72a8419a22c758cc51c44e04ac7ea565b` とする。

## 不変条件

- I1: `.gm` と Markdown のコードブロックの中身は、フォント取得後に本文と同じ文字サイズの IBM Plex Mono Regular とフォールバックで描く。
- I2: 行内コード、フェンスの記号、本文、Emet などのコードファイルにはコードブロック用のフォントを適用しない。
- I3: Canvas の初回描画はフォントの読み込みを待たず、読み込み後に字幅と描画を更新する。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `.gm` または Markdown のコードブロックに英数字と日本語 | IBM Plex Mono Regular と日本語のフォールバックで描く | I1 |
| Markdown の行内コード、フェンス、Emet のソース | 従来のスタイルで描く | I2 |
| コードブロックの描画中にフォントの読み込みが終わる | Canvas の描画と字幅を更新する | I3 |

## 受けいれ条件

- A1: macOS の WKWebView で同梱フォントを読み込み、英数字を含むコードブロックを本文と同じ文字サイズで表示する。

## テスト設計

字句解析のテストで、ブロックの中身と行内コード、フェンスの記号を区別する（I1、I2）。
本番フロントエンドのビルドから WOFF2 を取り出し、macOS の WKWebView で読み込みと英数字の描画を確かめる（I1、A1）。
Canvas では、フォールバック字幅のキャッシュがフォント読み込み後に破棄される経路を確かめる（I3）。

## トレードオフ

フォント一本の追加で、フロントエンドの配布物が約 49 kB 増える。
以前と字幅が異なるため、コードブロック内の折り返し位置が変わる場合がある。

## 参考文献

- [Aleph ADR 0006](0006-horizontal-editor.md)
- [IBM Plex Mono Regular](https://github.com/IBM/plex/blob/ba3013d72a8419a22c758cc51c44e04ac7ea565b/packages/plex-mono/fonts/complete/woff2/IBMPlexMono-Regular.woff2)
- [IBM Plex Mono のライセンス](https://github.com/IBM/plex/blob/ba3013d72a8419a22c758cc51c44e04ac7ea565b/packages/plex-mono/LICENSE.txt)
