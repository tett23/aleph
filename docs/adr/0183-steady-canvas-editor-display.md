# ADR 0183: 変換中、スクロールの始まり、打鍵の後に、エディタの表示を揺らさない

Status: superseded [{"part":"打鍵の後の印","by":["docs/adr/0218-keep-glyph-styles-while-composing-and-editing-tokens.md"],"kind":"supplement"}]

## 文脈

メンテナーがエディタを使ったところ、表示が揺れる場面が三つあった。

- 日本語の変換中 (確定していない文字列があるあいだ)、エディタの文字が縦にがたつく。
- 本文が伸びて編集の領域がスクロールできるようになると、表示ががたつく。
- 打鍵のたびに、Git の変更の印がちらつく。

どれも書き手が文字を打つあいだに起きるので、本文から目を離させる。
この ADR は、三つの場面で表示を揺らさない決まりを定める。
前の二つは Canvas のエディタ ([ADR 0139](0139-offer-canvas-editor-in-production.md)) の場面で、三つめは通常のエディタと Canvas のエディタの両方の場面である。

## 調査した事項

この節には、ソースで確かめたことだけを書く。
ソースは main のコミット `c06717e` で読んだ。
揺れの原因のうち、実機で確かめていない見立ては「推測」と書く。

### 変換中の入力欄

Canvas のエディタは、変換中、入力を受ける textarea を、変換を始めた行に重ねて見せる ([ADR 0146](0146-show-native-inline-composition-in-canvas.md))。
このときの textarea は、高さが行送り (`lineStep`) ちょうどで、`overflow: auto` と `white-space: pre-wrap` を持つ ([view.ts:246-261](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/editor/canvas-trial/view.ts#L246-L261)、[trial.css:5-6](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/editor/canvas-trial/trial.css#L5-L6))。
textarea は、スクロールする要素 (`.scroller`) の外の、エディタの根の要素の直下にある ([host.ts:67](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/editor/canvas-trial/host.ts#L67))。
[ADR 0146](0146-show-native-inline-composition-in-canvas.md) は、トレードオフで「変換中の折り返しは WebView の入力欄に従う。長い未確定文字列で入力欄が内部スクロールすると、確定後の Canvas の折り返し位置と表示が異なることがある」と受け入れている (0146 の 42 行目)。
推測: 未確定の文字列が幅を超えると textarea の中で折り返し、textarea がキャレットを見せるために中で縦にスクロールする。これが縦のがたつきに見える。

### スクロールの始まり

Canvas のエディタの、文字の入力、改行、Backspace の処理 (`apply`) は、描きなおすだけで、キャレットを見える範囲に入れる処理 (`revealPoint`) を呼ばない ([view.ts:282-293](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/editor/canvas-trial/view.ts#L282-L293))。
横書きの一行の幅 (`inline_limit`) は、`.scroller` の `clientWidth` から求める ([view.ts:83-90](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/editor/canvas-trial/view.ts#L83-L90))。
推測: 二つの原因がありうる。一つは、末尾で打ってキャレットが下に出ると、WebKit が textarea を見せようと祖先をスクロールし、次の描画で戻すことである。もう一つは、スクロールバーが出ると `clientWidth` が減って折り返しが変わり、高さが変わってスクロールバーが消えることを繰り返すことである。

### 打鍵の後の印

通常のエディタは、本文が変わるたびに HEAD との比較 (`comparison`) を捨て、印を空にし (`view.setMarks(new Map())`)、400 ミリ秒後に比較を求めなおす ([ed/editor.ts:152-159](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/ed/editor.ts#L152-L159))。
Canvas のエディタも、本文が変わるたびに比較、lint の結果、セマンティックトークンを捨て ([host.ts:186-198](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/editor/canvas-trial/host.ts#L186-L198))、400 ミリ秒後に比較と lint を求めなおす ([host.ts:226-232](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/editor/canvas-trial/host.ts#L226-L232))。
そのため、どちらのエディタでも、Git の変更の印は、打った瞬間に消え、400 ミリ秒後に現れる。
Canvas のエディタは、本文が変わったことを全文で知らせ、変更の範囲を渡さない ([host.ts:186](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/editor/canvas-trial/host.ts#L186))。
Git の印は、行ごとに持つ ([host.ts:280-281](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/editor/canvas-trial/host.ts#L280-L281))。

## 実装すること

### 横書きの変換中 (Canvas のエディタ)

- 横書きの変換中の textarea は、中で縦にスクロールしない。`scrollTop` を 0 に保ち、未確定の文字列は折り返さずに行の向きに伸ばす (`white-space: pre`、`overflow: hidden`)。
- 未確定の文字列が編集の領域の右端を超えるときは、textarea を行の向きに伸ばし、エディタの根の要素に `overflow: hidden` を付けて、はみ出した部分を見せない。
- 変換中の行の文字の位置は、変換を始める前と同じ位置のままにする。

### スクロールの始まり (Canvas のエディタ)

- 書き手の入力で本文を変える操作 (文字の入力、改行、消す、貼り付け、取り消し、やり直し) の後に、キャレットを見える範囲に入れる。ディスクから読み直した変更 (外での変更) の後は、入れない。
- textarea を、スクロールする要素の中に置き、WebKit がキャレットのために `.scroller` の祖先をスクロールしないようにする。
- 一行の幅は、スクロールバーの有無で変わらない値から求める (`.scroller` に `scrollbar-gutter: stable` を付ける)。

### 打鍵の後の印 (両方のエディタ)

- 本文が変わっても、前の比較の結果を、新しい結果ができるまで残して描く。
- 前の結果の行の番号は、変わる前と後の全文の行の差から、変わらなかった行に限ってずらす。変わった行と消えた行の印は消す。
- Canvas のエディタの lint の結果とセマンティックトークンも、同じく新しい結果ができるまで前のものを残す。

### ほかの ADR との関係

- [ADR 0146](0146-show-native-inline-composition-in-canvas.md) のトレードオフの「変換中の折り返しは WebView の入力欄に従う」のうち、横書きの部分を、この ADR で置き換える。
- 採択するときは、[ADR 0146](0146-show-native-inline-composition-in-canvas.md) のステータスに、この置き換えを記録する。

## 実装しないこと

- 縦書きの変換中の入力欄の形を変えること (縦書きは [ADR 0146](0146-show-native-inline-composition-in-canvas.md) のままとする)。
- 通常のエディタのスクロールと変換中の表示を変えること。

## 不変条件

- I1: 横書きの変換中、未確定の文字列の長さに関わらず、textarea の `scrollTop` は 0 である。
- I2: 横書きの変換中、変換を始めた行のベースラインの縦の位置は、未確定の文字列の長さに関わらず変わらない。
- I3: 書き手の入力で本文を変える操作の後、キャレットは見える範囲の中にある。
- I4: 一行の幅は、スクロールバーが出ているかどうかで変わらない。
- I5: 本文を一文字変えた直後、新しい結果ができるまで、変わっていない行の Git の印は消えない。

境界の入力は次のとおりである。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 未確定の文字列が一文字 | scrollTop は 0、ベースラインは同じ | I1, I2 |
| 未確定の文字列が行の幅をちょうど超える | 同上 | I1, I2 |
| 見える範囲の最後の行の末尾で改行を打つ | キャレットが見える | I3 |
| ⌘Z で見える範囲の外の変更を取り消す | キャレットが見える | I3 |
| 外で本文が変わって読み直す | スクロールの位置は変えない | I3 |
| 本文の高さが見える範囲をちょうど超える | 一行の幅は同じ | I4 |
| Git の印のある行の次の行で一文字打つ | 印のある行の印は残る | I5 |
| Git の印のある行の上に一行足す | その行の印は一行下にずれて残る | I5 |
| Git の印のある行を消す | その行の印は消え、ほかは残る | I5 |

## 受けいれ条件

- A1: 横書きの Canvas のエディタで、長い文を変換しても、文字が縦にがたつかない。
- A2: Canvas のエディタで本文を打ち続けて、編集の領域がスクロールできる高さを超えても、表示ががたつかない。
- A3: 通常のエディタと Canvas のエディタで、Git の変更のある原稿で打っても、変更の印がちらつかない。

## テスト設計

- I1、I2、I4 は、ブラウザで描く確かめのページ (`app/fixtures/`) で、Canvas のエディタに変換中の状態と長い本文を与え、textarea の `scrollTop`、行の位置、一行の幅を測る。
- I3 は、本文の末尾で改行を打つ操作と取り消しを与え、キャレットの位置と見える範囲を比べる。
- I5 は、前の比較の結果 (行ごとの印) と、変わる前と後の全文から、残す印を決める関数を、DOM から離して確かめる。
- テストの名前と確かめのページの検査の文には、この ADR と不変条件の番号を入れる。
- A1〜A3 は、Tauri のデバッグ版で、macOS の標準の日本語入力を使って確かめる。

## トレードオフ

- 変換中の文字列を折り返さないので、とても長い未確定の文字列は、編集の領域の端で切れて見える。代わりに、行が上下に動かない。
- 前の印を残すので、打ってから新しい結果が出るまでの 400 ミリ秒ほど、印が一行分ずれて見えることがある。消えては現れるより、目を引かない。

## 参考文献

なし
