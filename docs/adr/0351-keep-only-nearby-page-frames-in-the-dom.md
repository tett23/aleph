# ADR 0351: 見えているページの近くだけ、ページの枠を DOM に置く

Status: accepted-pending

## 文脈

ページ数の多い本では、ページのプレビューのスクロールと拡大縮小が引っかかる。
606 ページの Golem のマニュアル（以下 manual）では、速いスクロールの 120 フレームのうち 56 か 57 が 50 ms を超える。
108 ページの本（以下 logic）では、0 か 1 である。
解像度を下げても manual の値は変わらないので、画像の重さは主因ではない（[調査](../research/2026-12-23-preview-slowness.md)）。

[ADR 0187](0187-light-page-previews-and-recover-from-webview-crashes.md) は、離れたページの画像を手放すが、枠は全ページぶんを残すと決めた。
調査は、ページ数とともに増えるこの枠が、レイヤーの更新とレイアウトを重くしていると推測している。

そこで、枠を置くページを、見えているページの近くに限る。
この ADR は [ADR 0349](0349-show-page-images-pixel-for-pixel.md) を実装した後の形を前提とし、解像度と枠の大きさの決まりは変えない。
実装の順は、[ADR 0349](0349-show-page-images-pixel-for-pixel.md)、[ADR 0353](0353-stop-a-build-that-a-newer-save-replaced.md)、[ADR 0352](0352-read-the-layout-map-outside-the-webview.md)、この ADR とする。
[ADR 0349](0349-show-page-images-pixel-for-pixel.md) が足す、枠の大きさを書く関数（`fitPages`）と幅を見張る関数（`watchFit`）は、この ADR で書き換える。

## 調査した事項

コードは [38ed9dc0](https://github.com/tett23/aleph/tree/38ed9dc0439ee7173abaabce0d6d51d300e57ddd) を読んだ。

### 重さの計測

次の値は、調査の記録にあるものである。

- スクロール位置を一度書き換える時間の中央値は、manual で 5〜8 ms、logic で 1 ms だった。
- 拡大縮小の 1 フレームの中央値は、600 dpi の manual で 114 ms と 119 ms、logic で 19〜27 ms だった。
- 600 dpi の manual の拡大縮小では、メインスレッドの標本の 39.3% がレイアウト、50.8% が PNG のデコードだった。

### 再現の計測

枠の数を減らすと、レイアウトの時間は減った。
今の CSS を写した枠だけの HTML（画像は無し）を、[計測の道具](../research/2026-12-23-preview-slowness/frames_probe.swift)の WKWebView に出し、JavaScript で測った（[HTML の作り方](../research/2026-12-23-preview-slowness/frames_probe.py)、[全部の値](../research/2026-12-23-preview-slowness/frames-probe.txt)）。
値は、2 回の実行それぞれの中央値の範囲で、単位は ms である。

| 条件 | レイアウト、606 ページ | 同、108 ページ | `scrollTop` への代入、606 ページ | 同、108 ページ |
| --- | --- | --- | --- | --- |
| 今の CSS | 8 | 1〜2 | 1 | 0 |
| `contain: layout style` | 8〜9 | 2 | 1 | 0 |
| `content-visibility: auto` | 7 | 1〜2 | 0〜1 | 0 |
| `position` を外す | 8 | 2 | 0 | 0 |
| 枠 21 個と余白 | 0 | 0〜1 | 0 | 0 |

レイアウトは、拡大率を変えた直後の値である。
時計の刻みは 1 ms なので、0 は 1 ms 未満を表す。
測定中、ほかの作業のために CPU の空きはほぼ無かった。

この再現は、Aleph の重さを再現できていない（代入の時間は、Aleph では 5〜8 ms である）。
そのため、値は「ページ数とともに増えること」と「試した CSS だけではほとんど減らないこと」の根拠にだけ使う。
Aleph での効果は未計測である。

### 余白で置き換えたときの位置

余白の高さは、枠の高さを 1/64 px の刻みに切り捨ててから足さないと、全部の枠を置いたときの位置に合わない。
[ADR 0349](0349-show-page-images-pixel-for-pixel.md) の枠の CSS を写した 606 ページの HTML を、ウインドウを出さない WKWebView（macOS 27.0）に置いて確かめた。
固定の dpi、自動で画素が合わない場合、画素が合う場合の三つについて、単ページと見開き、同じ大きさと違う大きさのページを組み合わせた。
それぞれを、拡大率と画面の倍率の組（1 と 1、1.37 と 1.25、0.83 と 1.5、1 と 2）の四つで測り、合わせて 48 通りである。

- 枠の高さは、どれも 1/64 px の倍数だった。
- 切り捨てずに足した余白では、枠の位置が最大で 17.1 px ずれた。
- 幅と高さを 1/64 px の刻みに切り捨ててから足した余白では、枠の位置のずれは最大で 0.063 px、`scrollHeight` の差は 1 px 以下だった。
- 見開きで、枠の行番号を変えず、余白を省いた行の範囲（`grid-row: 1 / 146` など）に置いても、結果は同じだった。見開きの行の間隔は 0 である。

### 全ページの枠があることに頼る箇所

`figure.page` と `.pages` を使う箇所を `rg` で探し、すべて読んだ。

| 箇所 | 全ページの枠への依存 |
| --- | --- |
| [`preparePages`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/render.ts#L242-L303) | 全ページの枠を作り、枠の配列を画像の読み手に渡し、IntersectionObserver で全部を見張る |
| [`applyBookPages`、`layoutBookPages`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/render.ts#L157-L226) | 枠を順に回り、見開きの位置とノドの帯を付ける。ページの数を枠の数から求める |
| [`pageAnchor`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/render.ts#L184-L213) | 枠の並びの番号をページの番号とみなし、置き換えた後に同じページの枠を探す |
| [`pagePosition`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/render.ts#L312-L326) | 移動先のページの `<img>` の矩形を使う。枠が無ければ移動しない |
| [`applyFrameMarks`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/frame-marks.ts#L27-L38) | あふれの印を、描いた時点の枠に付ける。枠の無いページは飛ばす |
| [スクロールできる範囲](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/render.ts#L330) | 位置の復元と制限が、枠の高さの合計に頼る |
| 拡大率の変更（[タブ](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/mount.ts#L726)、[別ウインドウ](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/window.ts#L158-L164)） | `--zoom` を書き換え、全部の枠を CSS に並べ直させる |

次の箇所は見えている枠だけを使うので、変えなくてよい。

- クリックでの位置の特定（[`bindPageClicks`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/page-jump-mount.ts#L118-L134)）と、見えているページの判定（[`pageInView`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/page-jump-mount.ts#L54-L63)）
- ゲラと本組を切り替えるときの中央の位置（[`captureCenterAnchor`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/mount.ts#L584-L603)）
- インキ量の表示（[`pageUnder`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/proof/readout-view.ts#L63-L72)）

次の機能は、ページの枠を使わない。

- 製本 3D は、PDF から[自分で描く](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/mount.ts#L762-L770)。「分版」は、[PDF とページの数を受け取る](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/mount.ts#L709)。
- 「本文をコピー」は、[本文の区画だけを読む](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/copy.ts#L6-L8)。ページは画像で、`app/preview` にページの中を探す機能は無い。

## 実装すること

対象は、ページのプレビュー（タブと別ウインドウ）である。

### 枠を置く範囲

枠を置くのは、見える範囲のページと、そこからの距離（間にあるページの数）が 10 ページ未満のページとする。
これは [ADR 0187](0187-light-page-previews-and-recover-from-webview-crashes.md) が画像を持つことを許す範囲と同じである。
そのため、画像を持つページには必ず枠があり、先読みの 2 ページも、手放す距離の 10 ページも変わらない。
1 ページだけが見えているとき、枠は多くて 21 個になる。

見開きでは、範囲の端を行の単位に広げる。
左右の片方だけが範囲に入る行では、もう片方の枠も置く。

見える範囲は、IntersectionObserver ではなく、スクロールの位置とページの位置の計算から決める。
遠くへ一度に動くと、見張る枠が見える所に一つも無くなるためである。
縦の位置だけで決め、横にはみ出して見えないページも見える範囲に入れる。
プレビューの高さが 0 のとき（隠れたタブ）は、最後の範囲を保つ。

### 余白

範囲の前と後には、省いたページと同じ高さの空の要素（余白）を一つずつ置く。

- 高さは、省いた行の「高さ＋下の 26 px」の合計とする。行の高さは、単ページではそのページの枠、見開きでは左右の高いほうとする。省いた行が無ければ、余白を置かない。
- 枠の幅と高さは、計算の途中でも 1/64 px の刻みに切り捨て、その値を足す。WebKit の丸めが積もって、長い本で位置がずれるのを防ぐためである。
- 枠の幅と高さは、ページごとに [ADR 0349](0349-show-page-images-pixel-for-pixel.md) の決まりで求める。余白の高さ、枠の高さ、ページの位置は、同じ一つの関数の結果を使う。
- 見開きでは、枠の行の番号を変えない。余白は、二つの列と、省いた行の範囲（`grid-row`）にまたがらせる。
- 余白は支援技術から隠す。枠は、これまでどおり物理ページの順に並べる（[ADR 0271](0271-show-facing-pages-and-gutter-warnings.md)）。

余白は、中身の幅、拡大率、画面の倍率、画像の大きさ、見開きかどうかのどれかが変わったときに書き直す。
このときは、[ADR 0349](0349-show-page-images-pixel-for-pixel.md) のとおり、いちばん上に見えているページと、その中の位置の割合を保つ。
`--zoom` を書くだけの二つの箇所も、この書き直しを呼ぶ。

### 範囲の更新

範囲は、次のどれが起きても更新し、そのたびに、画像の読み手にも見える範囲を渡す。

- スクロールの通知を受けたとき
- プレビューの幅か高さが変わったとき（ResizeObserver）。下部パネルを閉じただけでも、見えるページは増える
- 余白を書き直したとき

更新は、その通知を受けた処理の中で済ませる。
残るページの要素は作り直さず、外れた枠を取り除き、入った枠だけを足す。
Aleph が自分で位置を書いたとき（移動、復元、ゲラと本組の切り替え）は、通知を待たず、書いた直後に更新する。

### 頼っていた箇所の直し方

| 機能 | 直し方 |
| --- | --- |
| 画像の読み込み | 読み手は、枠の配列ではなく、ページの番号から枠を引く。読めなかったページの番号は、これまでどおり次の版まで覚える |
| 見開き、ノドの帯 | 枠を足すたびに、そのページの行、列、帯を付ける。設定が変わったら、置いてある枠に付け直す。ページの数は版のデータから取る。行の番号は、範囲が変わっても同じである |
| 仕上がり表示 | 仕上がりの画像と寸法で、同じ手順を使う |
| ページへの移動 | 移動先の位置を計算で求める。枠が無くても移動できる |
| 位置の復元、見開きへの切り替え | いちばん上のページを番号で覚え、戻す位置を計算で求める |
| あふれの印 | 印の一覧を版と一緒に持ち、枠を足すたびに、そのページの印を付ける。一覧が変わったら、置いてある枠に付け直す。版が違う印を出さないこと（[ADR 0239](0239-open-editor-locations-from-problem-rows.md) I5）は変えない |
| 読めなかったページ | 枠を足すときに「このページを読み込めませんでした」も付ける |
| 差し替え | 前の版で見えていたページの近くに枠を置いて始める。見える範囲のデコードを待つことは変えない |

### 文書

- `docs/specifications.md` の「ページの読み込み」と「更新後の位置」を直し、ADR の一覧にこの ADR の行を足す。
- 採択するときに、[ADR 0187](0187-light-page-previews-and-recover-from-webview-crashes.md) のステータスに、「見える範囲の決め方（IntersectionObserver）と、手放したページの枠を残すこと」の置換を記録する。[ADR 0349](0349-show-page-images-pixel-for-pixel.md) には、枠の大きさを書き換えるときに余白も書き直すことを補足として記録する。

## 実装しないこと

- PDF のタブの枠を減らすこと。このタブは全ページの画像を一度に読む別の作りである。共有する関数は、全ページの枠がある場合にも今と同じ結果を返す。
- 画像の解像度と画素合わせ、先読みと手放す距離を変えること。
- PNG のデコードを軽くすること。

## 型とデータ構造

```ts
/** Every page's place, computed without the DOM; CSS pixels from the top of `.pages`. */
export type PagePlaces = {
  count: number;
  /** 0-based row of each page, and each row's top and height (without the 26 px below it). */
  rowOf: number[];
  rows: { top: number; height: number }[];
  /** The frame's size and left edge of each page (docs/adr/0349). */
  frames: { left: number; width: number; height: number }[];
  total: number;
};
export type PageRange = { first: number; last: number };

export const pagesAt: (places: PagePlaces, scrollTop: number, height: number) => PageRange | null;
export const framedPages: (places: PagePlaces, shown: PageRange) => PageRange;
export const spacers: (places: PagePlaces, framed: PageRange) => { before: number; after: number };
```

## 不変条件

- I1: 枠のあるページは、見える範囲からの距離が 10 ページ未満のページと、見開きでそれと同じ行にあるページだけで、その全部である。
- I2: どの範囲に枠を置いても、枠のあるページの位置と全体の高さは、全ページに枠を置いたときと 0.5 px 未満の差で一致する。
- I3: 範囲を更新しても、スクロールの位置は変わらない。
- I4: Blob の URL を持つページには、枠がある。
- I5: 取り除いた後にまた足した枠は、番号、位置、ノドの帯、あふれの印、読めなかったことの表示が、取り除かなかった場合と同じである。
- I6: 枠の無いページへの移動と復元は、全ページに枠があるときと同じ位置（差は 0.5 px 未満）に着く。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 1 ページの本 | 枠は 1 個、余白は無い | I1, I2 |
| 11 ページの本の先頭（1 ページが見える） | 全部に枠があり、余白は無い | I1, I2 |
| 12 ページの本の先頭（1 ページが見える） | 枠は 11 個、後の余白は 1 ページぶん | I1, I2 |
| 606 ページの本の 300 ページ目だけが見える | 枠は 290〜310 ページの 21 個 | I1, I4 |
| 見開きで、範囲の端が行の片方に当たる | 同じ行のもう片方にも枠がある | I1, I2 |
| 大きさの違うページが混ざる PDF | 余白は、省いた各行の「高さ＋26 px」の合計に等しい | I2, I3 |
| 先頭から末尾へ一度に動かす | 末尾の近くに枠があり、スクロールの位置は末尾のまま | I1, I3 |
| 枠の無い 400 ページ目の行へ移動する | その行が見える | I6 |
| 枠の無いページにあふれの印があり、そこまで動く | 印が出る | I5 |
| 読めなかったページから 50 ページ離れて戻る | 「読み込めませんでした」が出たまま | I5 |
| 高さだけを広げる | スクロールしなくても、見えた全ページに枠と画像がある | I1 |
| 606 ページの本で、画面の倍率が 1.25 か 1.5、または固定の dpi | どのページの位置も、全部の枠を置いたときと合う | I2, I6 |
| 300 ページ目を見ながら拡大率か幅を変える | 300 ページ目が見えたまま | I2, I6 |

## 受けいれ条件

- A1: `node --test` と `scripts/check-fixtures-webkit.sh` が成功する。
- A2: 下の手順で manual を測り、解像度が自動のとき、速いスクロールの 120 フレームのうち 50 ms を超えるものの中央値が 6 以下で、拡大縮小の 1 フレームの中央値が 50 ms 以下である。
- A3: macOS の Aleph で manual をホイールとスクロールバーのつまみで速く動かし、止めた後に、空のままのページが残らない。

A2 の値は仮の目標で、実現できるかは分かっていない。
引っかからない logic の値（50 ms を超えるフレームが 0 か 1、拡大縮小の 1 フレームが 19〜27 ms）に近づけることをねらい、別の作業が同じ機械で動くときのばらつきを見込んで緩めた。
満たさないときは、値を記録し、ステータスを `accepted-pending` のまま残して、次の手を別の ADR で決める。

## テスト設計

- I1、I2、I6 の計算は、`PagePlaces` の純粋な関数として `node --test` で確かめる。単ページと見開き、左綴じと右綴じ、同じ大きさと違う大きさのページを組み合わせ、すべてのページについて、省いた高さと枠の高さの和が全体に等しいことを見る。
- I1〜I6 の DOM は、`app/fixtures/page-preview.ts` を WebKit で動かして確かめる。全部の枠を出した場合の矩形と比べる。606 ページの本で、画面の倍率 1.25 と 1.5、固定の dpi の組も確かめる。このファイルと、[ADR 0349](0349-show-page-images-pixel-for-pixel.md) が足す `app/fixtures/page-pixels.ts` の検査は、枠の並びの番号でページを引いているので、`data-page` で引くように直す。
- A2 は、調査の [`gui_run.py`](../research/2026-12-23-preview-slowness/gui_run.py) と [`instrumentation.patch`](../research/2026-12-23-preview-slowness/instrumentation.patch) で測る。パッチは `1431c16f` に当てるものなので、測る版に合わせて直す。この ADR の実装の前と後の版を交互に 3 回ずつ、自動と 600 dpi で、`scroll`、`jump`、`zoom` の区間を動かす。結果は `docs/benchmarks/` に置く。エージェントが行ってよい。

## トレードオフ

- 10 ページより遠くへ速く動かすと、枠が出るまで、白い紙ではなく背景が見えることがある。スクロールは WebKit の別のスレッドが進めうるためである（推測）。
- 600 dpi に固定した設定では、拡大縮小の引っかかりが残る。時間の半分ほどを占めるデコードは、この ADR では減らない。
- ページの位置を、CSS と計算の二か所で合わせ続けることになる。1/64 px の刻みは、macOS 27.0 の WebKit で測った値で、ほかの版では変わりうる。I2 の検査で、ずれを見つける。
- 支援技術からは、枠のあるページだけが見える。
- CSS だけの直し方は、再現の計測でほとんど減らなかったので採らない。

## 参考文献

- [ページのプレビューが重い原因](../research/2026-12-23-preview-slowness.md)
