# ADR 0215: フォントの一覧と詳細を別々にスクロールする

Status: accepted-pending

## 文脈

ライブラリのフォントの「検索」と「取り込み」の画面は、左にフォントの一覧、右に選んだフォントの詳細を並べる。
今は、一覧をスクロールすると詳細も同じだけ動く。
長い一覧の下のほうのフォントを選ぶと、詳細の見出しと見本が画面の上に流れて見えなくなる。

ライブラリのほかの種類（Emet、プラグイン、画像など）では、一覧と詳細はそれぞれ別にスクロールする。
フォントの画面だけが、この形と違う。

## 調査した事項

- 「検索」と「取り込み」の画面は、[`app/library-view.ts` の 140 行目](https://github.com/tett23/aleph/blob/591b28545cb6d1f1c3fafa2c793a2dae6b9ae28f/app/library-view.ts#L140) の `.ktav-font-pane` に、[`mountKtavCatalog`](https://github.com/tett23/aleph/blob/591b28545cb6d1f1c3fafa2c793a2dae6b9ae28f/app/library-ktav.ts#L228-L241) が `.ktav-font-layout` のグリッドを入れて作る。
  グリッドの中に、一覧の `.ktav-font-results` と詳細の `.ktav-font-detail` がある。
- [`app/library-view.css` の 126〜127 行目](https://github.com/tett23/aleph/blob/591b28545cb6d1f1c3fafa2c793a2dae6b9ae28f/app/library-view.css#L126-L127) で、`.ktav-font-pane` は `overflow: auto`、`.ktav-font-layout` は `min-height: 100%` である。
  一覧と詳細は `overflow` を持たない。
  そのため、スクロールするのは `.ktav-font-pane` だけで、一覧と詳細は一つの箱として一緒に動く。
- 幅が 660px 以下のとき、`.ktav-font-layout` は列を一つにする（[同じファイルの 186〜189 行目](https://github.com/tett23/aleph/blob/591b28545cb6d1f1c3fafa2c793a2dae6b9ae28f/app/library-view.css#L186-L189)）。
  行の高さは決めていないので、一覧と詳細はそれぞれ中身の高さになる。
- ほかの種類の画面は、[同じファイルの 59 行目](https://github.com/tett23/aleph/blob/591b28545cb6d1f1c3fafa2c793a2dae6b9ae28f/app/library-view.css#L59) で、`.resource-library-catalog` と `.resource-library-detail` がそれぞれ `overflow: auto` を持つ。
  幅が 660px 以下のときは、[119 行目](https://github.com/tett23/aleph/blob/591b28545cb6d1f1c3fafa2c793a2dae6b9ae28f/app/library-view.css#L119) で、一覧と詳細を `minmax(0, .8fr) minmax(0, 1fr)` の二つの行に分ける。
- 詳細の箱は、フォントを選ぶまで「フォントを選択してください。」の一文だけを出す（[`app/library-ktav.ts` の 378 行目](https://github.com/tett23/aleph/blob/591b28545cb6d1f1c3fafa2c793a2dae6b9ae28f/app/library-ktav.ts#L378)）。
- 一覧と詳細のスクロールを決めた ADR は無い。
  [ADR 0161](0161-refine-shared-library-layout.md) は、一覧をスクロールしてもヘッダーから共有ライブラリのフォルダを選べることを決めたが、一覧と詳細の関係は決めていない。
  仕様書の「Aleph のライブラリ」の節も、フォントの「検索」と「取り込み」のスクロールを書いていない。

## 実装すること

- フォントの「検索」と「取り込み」の画面で、一覧と詳細をそれぞれ別にスクロールする箱にする。
- `.ktav-font-layout` の高さを `.ktav-font-pane` の中の高さと同じにする（`min-height: 100%` を `height: 100%` にする）。
  `.ktav-font-results` と `.ktav-font-detail` に `overflow: auto` と `min-height: 0` を付ける。
- 検索の欄は、今と同じく一覧の箱の中に置き、一覧と一緒にスクロールする。
- 幅が 660px 以下のときは、ほかの種類の画面と同じく、一覧と詳細を `minmax(0, .8fr) minmax(0, 1fr)` の上下の二つの行に分け、それぞれ別にスクロールする。
- 仕様書の「Aleph のライブラリ」の節に、フォントの「検索」と「取り込み」では一覧と詳細が別にスクロールすることを、この ADR へのリンクとともに書く。

## 実装しないこと

- 「共有アセット」と「合成フォント」の画面は変えない。
  「共有アセット」は、ほかの種類と同じ `.resource-library-layout` を使い、一覧と詳細はもう別にスクロールする。
  「合成フォント」は、`mountKtavCompose` が作る別の形の画面で、一覧と詳細を並べない。
- 検索の欄を一覧の上に固定することはしない。
- 一覧と詳細の幅の比は変えない。

## 不変条件

- I1: 一覧の箱のスクロールの位置を変えても、詳細の箱の `scrollTop` と、`.ktav-font-pane` に対する詳細の箱の位置は変わらない。
- I2: 一覧と詳細の箱の矩形は、どちらも `.ktav-font-pane` の矩形の中にある。
- I3: 詳細の箱のスクロールの位置を変えても、一覧の箱の `scrollTop` と、`.ktav-font-pane` に対する一覧の箱の位置は変わらない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 一覧が空 | 一覧と詳細の箱が `.ktav-font-pane` の中に収まる | I2 |
| 一覧が箱の高さにちょうど収まる | 一覧はスクロールせず、詳細は動かない | I1, I2 |
| 一覧が箱の高さを一行あふれる | 一覧だけがスクロールし、詳細は動かない | I1, I2 |
| 詳細が箱の高さをあふれる | 詳細だけがスクロールし、一覧は動かない | I2, I3 |
| 幅 660px 以下で一覧が長い | 上下の行で、一覧だけがスクロールし、詳細は動かない | I1, I2 |

## 受けいれ条件

- A1: 幅の広いウィンドウと 660px 以下のウィンドウで、長い一覧の下のほうのフォントを選んだ後、一覧を上から下までスクロールしても、詳細の見出しが同じ位置に見えている。

## テスト設計

I1、I2、I3、A1 は、`scripts/check-catalog-specimen-webkit.sh` の WebKit のフィクスチャ（`app/fixtures/catalog-specimen.ts`）で確かめる。
このフィクスチャは、[ADR 0211](0211-run-every-numbered-check-in-ci.md) により CI で動く。

- フィクスチャのウィンドウは幅 420px なので、そのまま 660px 以下の場合を確かめる。
  幅の広い場合は、プローブにウィンドウの幅を変えるメッセージを足し、幅 1000px にして同じ確かめをする。
- `.ktav-font-pane` の高さを決め、一覧に箱をあふれる数の行を入れ、下のほうの行のフォントを選ぶ。
- 一覧の箱を下までスクロールした前後で、詳細の箱の `scrollTop` と、`.ktav-font-pane` に対する詳細の箱の `getBoundingClientRect().top` の差が変わらないことを確かめる（I1、A1）。
- 詳細の箱の中身を箱の高さより長くし、詳細の箱を下までスクロールした前後で、一覧の箱について同じことを確かめる（I3）。
- 一覧と詳細の箱の矩形が、`.ktav-font-pane` の矩形の中にあることを確かめる（I2）。
- 確かめの名前は `ADR 0215 I1, I2, A1: …`、`ADR 0215 I2, I3: …` のようにする。
- 直す前のコードで、これらの確かめが落ちることを先に確かめる。

## トレードオフ

- 検索の欄は一覧と一緒にスクロールして見えなくなる。
  欄を固定すると一覧の見える行が減るので、今の形を保つ。
  検索し直すときは、一覧を上に戻す必要がある。

## 参考文献

- [ADR 0161](0161-refine-shared-library-layout.md)
- [ADR 0211](0211-run-every-numbered-check-in-ci.md)
