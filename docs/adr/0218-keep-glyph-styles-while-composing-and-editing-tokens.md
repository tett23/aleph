# ADR 0218: 変換中と打鍵の直後も、Canvas の行の文字のフォントと色を保つ

Status: accepted-pending

## 文脈

メンテナーは、gm のシートで Golem の命令（`[ruby あめ: 雨]` など）の中の文字を SKK で打つ。
すると、仮名を一つ打つたびに、命令を含む行の文字が一瞬明朝体に戻り、見た目が悪い。
命令の文字は、ふだんは等幅のフォントと命令の色で描かれている。

原因は二つある。
一つ目は、変換中の行の描き方である。
Canvas のエディタは、変換中だけ、変換を始めた表示行を Canvas で塗りつぶし、その行の文字を本文のフォントの textarea に描かせる（[ADR 0146](0146-show-native-inline-composition-in-canvas.md)）。
textarea は一つのフォントと一つの色しか持てないので、行の中の命令の等幅の文字も、印の淡い色も、変換中は本文のフォントと本文の色になる。
SKK は仮名を一つ打つたびに変換を始めて確定するので、打つたびに行全体の見た目が変わる。

二つ目は、打鍵の直後のセマンティックトークンの扱いである。
Canvas のエディタは、新しいトークンが届くまで前のトークンをずらして残す（[ADR 0183](0183-steady-canvas-editor-display.md)）。
しかし、編集した位置を含むトークンは捨てる。
そのため、命令の中で打つと、新しいトークンが届くまで、その命令の文字が命令の色を失う。

[ADR 0146](0146-show-native-inline-composition-in-canvas.md) は、変換中の入力欄に本文と同じフォント、文字サイズ、行送り、配色、組方向を使うと決めた。
仕様書も、変換中の表示行を本文と同じフォントの入力欄に出すと書いている。
今の振る舞いはこの決定のとおりで、決定が行の中の文字ごとの違いを考えていない。
そのため、直すには新しい ADR が要る。

## 調査した事項

この節には、main のコミット `fe0000f` で確かめたことと、そのコミットの写しの worktree で動かした再現の結果だけを書く。

### 変換中の行の描き方

- Canvas のエディタは、textarea のフォントを `typography.fontSize + "px " + typography.family` の一つにする（[`app/editor/canvas-trial/view.ts` の 123 行目](https://github.com/tett23/aleph/blob/fe0000fa9e38567802a944f02cc1d12af9bfb2ea/app/editor/canvas-trial/view.ts#L123) と [296 行目](https://github.com/tett23/aleph/blob/fe0000fa9e38567802a944f02cc1d12af9bfb2ea/app/editor/canvas-trial/view.ts#L296)）。
  gm では `typography.family` は本文のフォント（`--body`）である。
- 読み上げの形でないとき、textarea はキャレットのある表示行を写す（[ADR 0197](0197-canvas-editor-accessibility.md) の I1）。
  変換中は、textarea の値と選択を書き換えない（同じ ADR の I4、[`app/editor/canvas-trial/mirror.ts` の 108〜116 行目](https://github.com/tett23/aleph/blob/fe0000fa9e38567802a944f02cc1d12af9bfb2ea/app/editor/canvas-trial/mirror.ts#L108-L116)）。
  仕様書は、WebKit では変換中に選択を書き直すと変換が終わると書いている。
- 変換を始めると、写していた表示行をそのまま変換の行にし（[`view.ts` の 741 行目](https://github.com/tett23/aleph/blob/fe0000fa9e38567802a944f02cc1d12af9bfb2ea/app/editor/canvas-trial/view.ts#L741)）、Canvas のその行を、行の始めから一行の幅の終わりまで背景の色で塗る（[同じファイルの 292〜315 行目](https://github.com/tett23/aleph/blob/fe0000fa9e38567802a944f02cc1d12af9bfb2ea/app/editor/canvas-trial/view.ts#L292-L315)）。
- textarea の文字の色は `var(--text)` の一つで、背景は `var(--bg)` である（[`app/editor/canvas-trial/trial.css` の 5 行目](https://github.com/tett23/aleph/blob/fe0000fa9e38567802a944f02cc1d12af9bfb2ea/app/editor/canvas-trial/trial.css#L5)）。
  textarea は、変換中だけ `opacity: 1` で見える（[同じファイルの 6 行目](https://github.com/tett23/aleph/blob/fe0000fa9e38567802a944f02cc1d12af9bfb2ea/app/editor/canvas-trial/trial.css#L6)）。
- 横書きの変換中、textarea は折り返さず（`steady`）、中の文字列の幅に合わせて行に沿って伸び、編集の領域の端を越えた部分は見えない（[`view.ts` の 393〜397 行目](https://github.com/tett23/aleph/blob/fe0000fa9e38567802a944f02cc1d12af9bfb2ea/app/editor/canvas-trial/view.ts#L393-L397)、[ADR 0183](0183-steady-canvas-editor-display.md)）。
  縦書きの textarea は伸びず、中で折り返したりスクロールしたりする。
- 読み上げの形の変換中は、textarea の見える部分を `clipPath` で変換の行に切り抜く（[同じファイルの 374 行目](https://github.com/tett23/aleph/blob/fe0000fa9e38567802a944f02cc1d12af9bfb2ea/app/editor/canvas-trial/view.ts#L374)）。
- Canvas は、字ごとのフォントと色を `glyphStyle` で決める（[同じファイルの 197 行目](https://github.com/tett23/aleph/blob/fe0000fa9e38567802a944f02cc1d12af9bfb2ea/app/editor/canvas-trial/view.ts#L197)）。
  `glyphStyle` は host の `styleGlyph` で、字句のクラスとセマンティックのクラスから、等幅か本文のフォントかと、色を決める（[`app/editor/canvas-trial/host.ts` の 520〜538 行目](https://github.com/tett23/aleph/blob/fe0000fa9e38567802a944f02cc1d12af9bfb2ea/app/editor/canvas-trial/host.ts#L520-L538)、[`app/editor/canvas-trial/glyph-font.ts`](https://github.com/tett23/aleph/blob/fe0000fa9e38567802a944f02cc1d12af9bfb2ea/app/editor/canvas-trial/glyph-font.ts)）。

### WKWebView での再現

本物の `mountCanvasEditor` の上に host の `styleGlyph` の写しを載せた一時のフィクスチャを作り、`sh scripts/check-diff-hover-webkit.sh <フィクスチャ>` で WKWebView に開いた。
本文は「本文[ruby あめ: 雨]の段落。」で、命令の中にキャレットを置き、`NSTextInputClient` の `setMarkedText` と `insertText` で SKK と同じ打鍵を送った。
フィクスチャはリポジトリに入れていない。

- 打つ前は、Canvas の命令の字のフォントは等幅（`t-cmd`）で、textarea の `opacity` は `0` だった。
- 未確定の `k` を置いた後は、textarea は `composing: true`、`opacity: "1"`、`fontFamily` が「Hiragino Mincho ProN」で始まるフォント、`value` が「本文[ruby あめk: 雨]の段落。」だった。
  このとき `styleGlyph` が返すフォントは等幅のままだった。
  つまり、明朝体で見えているのは textarea の写しである。
- 「か」を確定した後は、`opacity` が `0` に戻り、行は等幅の命令の字に戻った。

### 打鍵の直後のセマンティックトークン

- Canvas のエディタは、本文が変わると `semantic = semantic && carryRanges(semantic, previous, next)` で前のトークンを移す（[`host.ts` の 419 行目](https://github.com/tett23/aleph/blob/fe0000fa9e38567802a944f02cc1d12af9bfb2ea/app/editor/canvas-trial/host.ts#L419)）。
- `carryRanges` は、前後の本文の共通の頭と共通の尾から変わった範囲を求め、それより前の範囲を残し、後ろの範囲を長さの差だけずらし、変わった範囲に触れる範囲を捨てる（[`app/carry.ts` の 28〜44 行目](https://github.com/tett23/aleph/blob/fe0000fa9e38567802a944f02cc1d12af9bfb2ea/app/carry.ts#L28-L44)）。
  `carryRanges` を呼ぶのは、この一か所だけである（`rg -n "carryRanges\(" app -g '!*.test.ts'` の出力が `host.ts:419` の一行だけ）。
- `styleGlyph` の色は `semanticClass ? "t-" + semanticClass : semantic ? "" : className` で決まる（[`host.ts` の 526 行目](https://github.com/tett23/aleph/blob/fe0000fa9e38567802a944f02cc1d12af9bfb2ea/app/editor/canvas-trial/host.ts#L526)）。
  トークンが一つでもあれば、トークンに当たらない字は色を持たない。
  上のフィクスチャで命令の中に `x` を直接入れた後、命令のトークンは無くなり、命令の字は色を失った。
  フォントは字句のクラス `t-cmd` で等幅のまま残った。
- このフィクスチャのトークンは `styleGlyph` の写しに与えたもので、Golem の LSP が `[ruby あめ: 雨]` に返す本物のトークン（読みの部分と `:` を別のクラスにするか）は確かめていない。
- 今のテスト `ADR 0183 I5: ranges before an edit stay, ranges after it shift, ranges across it go` は、編集を含むトークンを捨てることを確かめている（[`app/carry.test.ts` の 41〜52 行目](https://github.com/tett23/aleph/blob/fe0000fa9e38567802a944f02cc1d12af9bfb2ea/app/carry.test.ts#L41-L52)）。
  このテストの名前の I5 は、[ADR 0183](0183-steady-canvas-editor-display.md) の I5（Git の印）とは中身が合っていない。

## 実装すること

### 変換中の見た目（Canvas のエディタ、読み上げの形でない横書き）

この節は、読み上げの形でなく、横書きの表示行で、選択の無いキャレットから変換を始めたときに当てる。
それ以外のときは、今の描き方のままとする。

- 変換を始めたとき、未確定の文字列に使うフォントと色（以下「変換の見た目」）を一つ決める。
  - キャレットの直前の字と直後の字が同じ表示行にあり、どちらの `glyphStyle` のフォントと色も同じなら、変換の見た目をそのフォントと色にする。
  - それ以外（どちらかが無い、または二つが違う）のときは、変換の見た目をエディタの既定（`typography` のフォントと `--text` の色）にする。
    命令の境目で打った字は、たいてい確定すると命令の外の字になるためである。
- textarea の値と選択は、今と同じく書き換えない（[ADR 0197](0197-canvas-editor-accessibility.md) の I4）。
  textarea のフォントと色を、変換の見た目にする。
- textarea の見える部分を、未確定の文字列の部分だけに切り抜き、Canvas の字と重ねる。
  - 変換を始めたときの textarea の値の、キャレットまでの部分の幅を、変換の見た目のフォントで測り、`a` とする。
  - textarea の左端を、Canvas のキャレットの位置から `a` を引いた所に置く。
    すると、textarea の中の未確定の文字列の始まりが、Canvas のキャレットの位置に来る。
  - 未確定の文字列は、今の textarea の値のうち、変換を始めたときのキャレットの位置から、値の長さの増えた分だけの部分とする。
    その部分の幅を変換の見た目のフォントで測り、`w` とする。
  - textarea の見える部分を、キャレットの位置から幅 `w + 2` CSS px（2 はキャレットのゆとり）、行送りの高さの四角に切り抜く。
    ただし、編集の領域の端を越える部分は見せない。
  - 変換中に textarea の値が変わるたび（`input` の後）に、`w` を測り直し、行を描き直す。
  - 縦の位置の合わせ方（[ADR 0216](0216-align-the-composition-row-with-the-canvas-baseline.md)）は、変換の見た目のフォントで測る。
- Canvas は、変換中も表示行の字を、自分のフォントと色で描く。
  - キャレットより前の字は、元の位置に描く。
  - キャレットより後ろの字は、行に沿って `w` だけずらして描く。
  - 背景の色で塗るのは、切り抜いた四角だけにする。
  - 編集の領域の端を越えた字は見せない。
  - その行のキャレットより後ろにある印（検索の印、選択と同じ文字列の枠、`paintDecorations` の装飾）は、変換中は描かない。
- 確定や取り消しで変換が終わったら、今と同じく行を Canvas の描画に戻す。
- 仕様書の IME の段落を、この描き方に書き直す。

### 打鍵の直後のセマンティックトークン

- `carryRanges` は、変わった範囲を内側に含む範囲を捨てず、終わりを長さの差だけずらして残す。
  - 変わった範囲 `[s, e)` は、今と同じく、変わる前の本文の共通の頭の長さを `s`、変わる前の本文の長さから共通の尾の長さを引いたものを `e` とする。
  - 「内側に含む」は、範囲が `from < s`、`s < to`、`e <= to` を満たすことをいう。
  - この定義では、ずらした後の `to` は `s` 以上で `from` より大きいので、範囲は空にならない。
- 範囲の始まりにちょうど接する編集（`from == s`）と、終わりにちょうど接する編集（`s == to`）は、今と同じく扱う。
  範囲の外の字を、届く前のトークンの色で描かないためである。
- 仕様書のトークンの段落を、この扱いに書き直す。

### ほかの ADR との関係

- [ADR 0146](0146-show-native-inline-composition-in-canvas.md) の「実装すること」の「本文と同じフォント、文字サイズ、行送り、配色、組方向を使う」と、変換の行の文字を入力欄だけが描くことを、この節の場合に限って置き換える。
  採択するときは、[ADR 0146](0146-show-native-inline-composition-in-canvas.md) のステータスに、この置き換えを記録する。
- [ADR 0183](0183-steady-canvas-editor-display.md) の「打鍵の後の印」は、セマンティックトークンを新しい結果ができるまで残すとだけ決め、編集に触れたトークンの扱いはコードとテストにしか無い。
  この ADR は、その扱いを定める。
  採択するときは、[ADR 0183](0183-steady-canvas-editor-display.md) のステータスに、この補足（`kind` は `supplement`）を記録する。
- 今のテスト `ADR 0183 I5: …` は、変えた期待を確かめるテストとして、この ADR の番号に付け直す（後の ADR が前の決定を変えたときは、テストの名前を変えた側の ADR の番号に付け直すという決まり、[ADR 0209](0209-name-invariants-and-tests-by-the-shared-rule.md)）。
- [ADR 0197](0197-canvas-editor-accessibility.md) の不変条件は変えない。
  textarea の値と選択は、変換中も書き換えない。

## 実装しないこと

- 縦書きの変換中の描き方は変えない。
  縦書きの textarea は中で折り返したりスクロールしたりし、`measureText` の幅は縦の字の送りと違うので、未確定の文字列の位置と長さを Canvas の側で求められないためである。
- 読み上げの形（[ADR 0197](0197-canvas-editor-accessibility.md)）の変換中の描き方は変えない。
  この形の textarea は論理行をいくつも写し、切り抜きもすでに使っているためである。
- IME が `setMarkedText` の置き換えの範囲でキャレットより前の字を置き換える変換は、扱わない。
  未確定の文字列がキャレットの位置に入ることを前提に、`a` と `w` を求めるためである。
- 選択を置き換えて始めた変換の描き方は変えない。
  置き換えられる字を Canvas で隠す決まりが要り、この ADR の範囲を越えるためである。
- textarea の中で、字ごとにフォントや色を変えることはしない。
  textarea は一つのフォントと一つの色しか持てない。
- 未確定の文字列を Canvas で描くことはしない。
  文節の下線と、選んでいる文節の表示は OS の入力欄にしか無く、Canvas では描けないためである。
- 変換の見た目を、変換の途中で決め直すことはしない。
- 新しいトークンが届くまでの、編集した字の字句のクラスによる色付けは変えない。
- 前からのエディタ（Canvas でないエディタ）は変えない。

## 不変条件

I1 から I4 は、読み上げの形でなく、横書きの表示行で、選択の無いキャレットから始めた変換について述べる。

- I1: 変換の見た目は、キャレットの直前と直後の字が同じ表示行にあって `glyphStyle` のフォントと色が等しいときはそのフォントと色であり、そうでないときはエディタの既定のフォントと `--text` の色である。
- I2: 変換中、textarea の値と選択は書き換えられず、textarea のフォントと色は変換の見た目である。
- I3: 変換中、キャレットより前の字は、変換の前と同じ位置に、変換の前と同じフォントと色で描かれる。
- I4: 変換中、キャレットより後ろの字は、変換の前と同じフォントと色で、行に沿って未確定の文字列の幅 `w` だけずれた位置に描かれ、textarea の見える部分はキャレットの位置から幅 `w + 2` CSS px と編集の領域の端までの短いほうの四角に限られる。
- I5: `carryRanges` は、変わった範囲を内側に含む範囲を、`from` を変えず `to` に長さの差を足して残す。
- I6: `carryRanges` は、変わった範囲より前の範囲をそのまま残し、後ろの範囲を長さの差だけずらし、変わった範囲に触れて内側に含まない範囲を捨てる。

境界の入力は次のとおりである。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 本文だけの行の途中で変換 | 変換の見た目は本文のフォントと色 | I1, I2 |
| 命令の名前の中で変換（`[ru|by …]`） | 変換の見た目は命令の等幅と色 | I1, I2 |
| 命令の後ろの境目で変換（`]|の段落`） | 両側が違うので、エディタの既定 | I1 |
| 命令の前の境目で変換（`本文|[ruby`） | 両側が違うので、エディタの既定 | I1 |
| 表示行の始めで変換 | 直前の字が無いので、エディタの既定 | I1 |
| 空の行で変換 | エディタの既定 | I1 |
| 未確定の文字列が一字 | 後ろの字は一字の幅ずれ、見える部分は一字の幅 | I3, I4 |
| 未確定の文字列を消して空にする | 後ろの字は元の位置、見える部分はキャレットのゆとりの 2 CSS px | I4 |
| 未確定の文字列が編集の領域の端を越える | 越えた部分は見えない | I4 |
| キャレットが行の終わり | 後ろの字は無い | I3, I4 |
| `"ab cd ef"` の `{3,5}` の内側 4 に `X` を足す（`"ab cXd ef"`） | `{3,6}` で残る | I5 |
| `"ab cd ef"` の `{3,5}` の 4 の `d` を消す（`"ab c ef"`） | `{3,4}` で残る | I5 |
| `"ab cd ef"` の `{3,4}` の唯一の字 `c` を消す | 内側に含まないので捨てる | I6 |
| `"ab cd ef"` の `{3,5}` の始め 3 に `X` を足す（`"ab Xcd ef"`） | 後ろの範囲として `{4,6}` にずれる | I6 |
| `"ab cd ef"` の `{3,5}` の終わり 5 に `X` を足す（`"ab cdX ef"`） | 前の範囲として `{3,5}` で残る | I6 |
| `"ab cd ef"` の 3 に `c` を足す（`"ab ccd ef"`） | 共通の頭が 4 なので内側に含み、`{3,6}` で残る | I5 |
| `"ab cd ef"` の `{3,5}` について、`[2, 4)` を `Y` に変える（`"abYd ef"`） | 触れて内側に含まないので捨てる | I6 |

## 受けいれ条件

- A1: ビルドしたアプリの横書きで、gm の命令の中と命令の外の本文を SKK で打ち続けたとき、命令の字が明朝体に戻らず、行のほかの字のフォントと色も変換中に変わらない。

## テスト設計

- I1 は、キャレットの前後の字の見た目と、同じ表示行にあるかから変換の見た目を返す純粋な関数を作り、`node --test` で境界の表の行を確かめる。
- I2 から I4 は、WKWebView のフィクスチャで確かめる（`scripts/check-diff-hover-webkit.sh` で開く）。
  本文は「本文[ruby あめ: 雨]の段落。」とし、`NSTextInputClient` の `setMarkedText` と `insertText` で打つ。
  - I2 は、命令の中で未確定の文字列を置く前と後で、textarea の値と選択とフォントと色を読む。
  - I3 は、未確定の文字列を置く前と置いた後で画面を撮り、キャレットより前の字の画素が同じことを確かめる。
  - I4 の字の位置は、字の位置と `w` からずらした後の位置を返す純粋な関数を作り、`node --test` で確かめる。
    フィクスチャでは、後ろの字のインクの左端の列が、変換の前の列に `w` を足した位置から 1 画素以内にあることを確かめる。
  - I4 の見える部分は、textarea の `clipPath` を読んで確かめる。
- I5 と I6 は、`app/carry.test.ts` で境界の表のトークンの行を確かめる。
  今の `ADR 0183 I5` のテストは、内側を含むトークンの期待を変え、名前を `ADR 0218 I5, I6: …` に付け直す。
- テストの名前は「ADR 0218 I1: …」の形にする（[ADR 0209](0209-name-invariants-and-tests-by-the-shared-rule.md)）。
- A1 は手で確かめる。
  1. ビルドしたアプリで、一時のフォルダのワークスペースに gm のシートを作り、「本文[ruby あめ: 雨]の段落。」と書く（メンテナーの実際の原稿のリポジトリは使わない）。
  2. 横書きで、SKK で命令の中（`あめ` の後ろ）に仮名を続けて打ち、命令の字が明朝体に戻らないことを見る。
  3. 命令の後ろの本文に仮名を続けて打ち、行のほかの字のフォントと色が変わらないことを見る。

## トレードオフ

- textarea の文字の位置を、Canvas の `measureText` の幅で合わせる。
  WebKit の textarea の字詰めと `measureText` の幅が一致しないと、未確定の文字列と後ろの字の間が少し空くか詰まる。
  変換が終われば、Canvas の描画に戻って直る。
- 四角の幅は `measureText` の `w` から決めるので、WebKit が並べた未確定の文字列がそれより 2 CSS px 以上広いと、最後の字の端が欠ける。
- Golem の LSP が命令の中を細かいクラスに分けると、クラスの境目で打った字はエディタの既定の見た目で出る。
  A1 で、本物のトークンの上で確かめる。
- 命令の境目で打った字は、変換中はエディタの既定の見た目で出る。
  確定した字が命令の一部になる場合（`[ruby` の直後に名前を続けるなど）は、確定すると見た目が変わる。
  境目で打つ字は命令の外の字になることが多いので、こちらを選んだ。
- 縦書き、読み上げの形、選択を置き換える変換は、今の描き方のままで、行全体が本文のフォントになる揺れが残る。
- 内側を含むトークンを残すと、打った字が、届く前のトークンの色で描かれる。
  命令の中で打つ字は、たいてい同じ命令の一部なので、色を失うより見た目が揺れない。
- 共通の頭と尾から変わった範囲を求めるので、同じ字が続く所の始めに打つと、内側に含むものとして扱われる。

## 参考文献

- [ADR 0146: Canvas の IME 変換を本文の中に表示する](0146-show-native-inline-composition-in-canvas.md)
- [ADR 0183: 変換中、スクロールの始まり、打鍵の後に、エディタの表示を揺らさない](0183-steady-canvas-editor-display.md)
- [ADR 0197: Canvas のエディタを、読み上げとキーボードで使えるようにする](0197-canvas-editor-accessibility.md)
- [ADR 0209: 不変条件の番号とテストの名前を共通の決まりの形にそろえる](0209-name-invariants-and-tests-by-the-shared-rule.md)
- [ADR 0216: 横書きの変換中の行を Canvas の行と同じ高さに描く](0216-align-the-composition-row-with-the-canvas-baseline.md)
