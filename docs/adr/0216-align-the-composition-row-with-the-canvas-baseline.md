# ADR 0216: 横書きの変換中の行を Canvas の行と同じ高さに描く

Status: accepted-pending

## 文脈

メンテナーが SKK で横書きの本文を打つと、ひらがなが確定するたびに、行の文字が縦にがたつく。
SKK は、ローマ字の打ちかけ（`k` など）を未確定の文字列にし、仮名になった時点で確定する。
そのため、仮名を一つ打つたびに、変換が始まって終わる。

Canvas のエディタは、変換中だけ、変換を始めた行を Canvas で塗りつぶし、その行の文字を textarea に描かせる（[ADR 0146](0146-show-native-inline-composition-in-canvas.md)）。
確定すると、行の文字を Canvas の描画に戻す。
二つの描き方で行の文字の縦の位置が違うと、変換が始まって終わるたびに、行が上下に跳ねる。

[ADR 0146](0146-show-native-inline-composition-in-canvas.md) は、入力中の文字と確定後の本文で行の位置が変わることを文脈に挙げ、I1 で「未確定文字列の表示は、横書きでは行のベースライン、縦書きでは列の軸を使う」と決めた。
しかし、[ADR 0146](0146-show-native-inline-composition-in-canvas.md) のテストは、入力欄に写す文字列と選択位置を確かめるだけで、描いた文字の位置は確かめていない。
[ADR 0183](0183-steady-canvas-editor-display.md) の I2 は、変換中のベースラインが未確定の文字列の長さで変わらないことを決めたが、変換の前と変換中の位置の比較は決めていない。
仕様書は、横書きの変換中の行は上下に動かないと書いている。

## 調査した事項

この節には、main のコミット `591b285` で確かめたことだけを書く。

### 二つの描き方の縦の位置の決め方

- Canvas は、行の文字を `textBaseline = "middle"` で描く（[`app/editor/canvas-trial/view.ts` の 180 行目](https://github.com/tett23/aleph/blob/591b28545cb6d1f1c3fafa2c793a2dae6b9ae28f/app/editor/canvas-trial/view.ts#L180)）。
  行の中心の縦の位置 `line.y` に、文字の em の中央を合わせる。
- textarea は、上端を `line.y - lineStep / 2` に置き、高さと `line-height` を行送り（`lineStep`）にする（[同じファイルの 296〜307 行目](https://github.com/tett23/aleph/blob/591b28545cb6d1f1c3fafa2c793a2dae6b9ae28f/app/editor/canvas-trial/view.ts#L296-L307)）。
  textarea の中の文字の縦の位置は、CSS の行の高さの決まりに従う。
- 読み上げの形（[ADR 0197](0197-canvas-editor-accessibility.md)）では、textarea の位置を `placeScreenMirror` が決める（[同じファイルの 338〜354 行目](https://github.com/tett23/aleph/blob/591b28545cb6d1f1c3fafa2c793a2dae6b9ae28f/app/editor/canvas-trial/view.ts#L338-L354)）。
  この形でも、二つの位置を合わせる処理は無い。
- textarea は、変換中だけ見える（`.composing` の `opacity: 1`、[`app/editor/canvas-trial/trial.css` の 5〜6 行目](https://github.com/tett23/aleph/blob/591b28545cb6d1f1c3fafa2c793a2dae6b9ae28f/app/editor/canvas-trial/trial.css#L5-L6)）。

### WKWebView での再現

`setMarkedText` と `insertText` を使って、SKK と同じ入力を WKWebView で再現した。
`NSTextInputClient` として呼んだので、未確定の文字列と下線は、OS の入力と同じ経路で textarea に入る。
エディタは、文字の大きさ 16px、行送り 28px、フォントはアプリの既定の本文のフォント（`--body`）で、本文は「あいうえおかきくけこ」とした。
各段で WKWebView の画面を撮り、行の文字の画素（グレーに直した値が 0.85 未満）の範囲を測った。
再現に使ったフィクスチャとプローブは、リポジトリに入れていない一時のものである。

| 段 | 入力欄の状態 | 文字の画素の縦の範囲（px） | 入力欄の `style.height` |
| --- | --- | --- | --- |
| 変換の前 | 変換していない | 15〜29 | 28px |
| `k` を未確定にした | `steady composing` | 16〜30 | 28px |
| `か` を確定した | 変換していない | 15〜29 | 28px |
| `s` を未確定にした | `steady composing` | 16〜30 | 28px |

画面の撮影は 1 倍で、1px は CSS の 1px である。
横書きでは、変換中だけ、行の文字が 1px 下がる。
入力欄の高さはどの段でも 28px で、`scrollTop` も 0 だった。
下線は未確定の `k` の下にだけ出る。
行の頭の「あ」の画素（x 64〜79）だけを測っても、縦の範囲は、変換していない段で 15〜29、未確定の文字がある段で 16〜30 だった。
そのため、揺れの原因は、下線で入力欄の高さが変わることではなく、二つの描き方の縦の位置の違いである。

縦書きで同じ段を撮ると、行頭の列の画素の横の範囲は、四つの段のどれでも x 470〜487 で変わらなかった。
縦書きでは、変換の前後で列の位置は変わらない。

## 確かめていないこと

- ずれの量はフォントの縦の寸法で決まる。
  メンテナーの環境の本文のフォントで何 px ずれるかは、未確認である。
- 仮名をフォールバックのフォントで描くとき、下の式の補正が仮名の位置に合うかは、未確認である。

## 実装すること

- 横書きで textarea を行に重ねるとき、textarea の中の文字のアルファベットのベースラインを、Canvas がその行を描くときのアルファベットのベースラインと同じ縦の位置に置く。
  行に重ねる形と、読み上げの形の両方に当てる。
- そのために、textarea の上端を、次の `shift` だけ下にずらす。
  `L` は行送り、`A` と `D` は Canvas の `measureText` が返す `fontBoundingBoxAscent` と `fontBoundingBoxDescent`、`m` は `textBaseline = "middle"` で測った `alphabeticBaseline` を、中央の線から下に向かう向きを正にした値である。
  - Canvas のベースライン：行の上端から `L / 2 + m`。
  - textarea のベースライン：行の上端から `(L - (A + D)) / 2 + A`。
  - `shift` = Canvas のベースライン − textarea のベースライン。
- 寸法は、Canvas と textarea に同じフォントの指定（`font`）を与えて測る。
  フォントか文字の大きさか行送りが変わったときに求めなおす。
- 仕様書の Canvas のエディタの変換中の記述に、横書きで行の文字の縦の位置が変換の前と変換中で変わらないことを、この ADR へのリンクとともに書く。

## 実装しないこと

- 変換中も行の文字を Canvas で描き、未確定の文字列と下線だけを自前で描くことはしない。
  OS が描く未確定の文字列、文節の下線、選択を見せるという [ADR 0146](0146-show-native-inline-composition-in-canvas.md) の決定を保つためである。
- textarea と Canvas の文字の太さや字の形の違い（アンチエイリアスの違い）は扱わない。
- 縦書きの textarea の位置は変えない。

## 不変条件

- I1: 横書きで、変換を始める前と変換中とで、変換を始めた行のうち未確定の文字列でない文字の画素の縦の範囲は同じである。
- I2: 横書きで、未確定の文字列を確定した後と変換中とで、同じ行の未確定の文字列でない文字の画素の縦の範囲は同じである。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 行の末尾で一文字を未確定にする | 行の文字の縦の範囲が変わらない | I1 |
| 未確定の一文字を確定する | 行の文字の縦の範囲が変わらない | I2 |
| 仮名を確定した直後に次のローマ字を未確定にする | 行の文字の縦の範囲が変わらない | I1, I2 |
| 行の頭で一文字を未確定にする | 未確定の文字の後ろの文字の縦の範囲が変わらない | I1 |
| `--body` と縦の寸法の違うフォントで、行の末尾で一文字を未確定にする | 行の文字の縦の範囲が変わらない | I1 |

## 受けいれ条件

- A1: SKK で、横書きの Canvas のエディタの行の末尾にひらがなを続けて打っても、行の文字が縦に動かない。

## テスト設計

I1 と I2 は、WKWebView のフィクスチャ `app/fixtures/canvas-steady.ts` に足し、`scripts/check-diff-hover-webkit.sh` で動かす。
このフィクスチャは、[ADR 0211](0211-run-every-numbered-check-in-ci.md) により CI で動く。

- 走らせる側の Swift のプローブに、三つのメッセージを足す。
  - `mark`：`NSTextInputClient` の `setMarkedText` で、文字列を未確定にする。
  - `commit`：`insertText` で、文字列を確定する。
  - `ink`：ページが渡す矩形を撮り、矩形の中の列ごとに、`NSColor` をグレーに直した値が 0.85 未満の画素の縦の範囲をページに返す。
- ページは、`mark` か `commit` の後に、二回の `requestAnimationFrame` を待ってから `ink` を呼ぶ。
  `ink` に渡す矩形は、変換を始めた行の `line.y - lineStep / 2` から `line.y + lineStep / 2` まで、横は行の文字の範囲とする。
  比べるのは、未確定の文字列のない列だけとする。
- 境界の表の五つの入力を、それぞれ変換の前、変換中、確定の後で撮り、縦の範囲を比べる。
  縦の寸法の違うフォントは、`fontBoundingBoxAscent` と `fontBoundingBoxDescent` の比が `--body` の先頭のフォントと 0.05 以上違うものを、フィクスチャに入れる。
- 確かめの名前は `ADR 0216 I1: …`、`ADR 0216 I2: …`、`ADR 0216 I1, I2: …` とする。
- 直す前のコードで、I1 と I2 の確かめが落ちることを先に確かめる。

A1 は、メンテナーが手で確かめる。

1. 入力ソースを SKK にし、Canvas のエディタで横書きのシートを開く。
2. 行の末尾で、ひらがなを十文字以上続けて打つ。
3. 打つあいだ、行の文字が縦に動かないことを目で確かめる。

## トレードオフ

- textarea と Canvas の文字の形は同じにならない。
  縦の位置は合っても、変換中だけ文字が少し細く見えることがある。
- フォントの寸法から位置を求めるので、寸法の値が当てにならないフォントでは、ずれが残ることがある。
  そのときは、I1 の確かめにそのフォントを足して直す。

## 参考文献

- [ADR 0146](0146-show-native-inline-composition-in-canvas.md)
- [ADR 0183](0183-steady-canvas-editor-display.md)
- [ADR 0197](0197-canvas-editor-accessibility.md)
- [ADR 0211](0211-run-every-numbered-check-in-ci.md)
- [HTML Standard: TextMetrics](https://html.spec.whatwg.org/multipage/canvas.html#textmetrics)
