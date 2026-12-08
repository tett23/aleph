# ADR 0202: 「追加」の候補をボタンを押し下げたときにも選ぶ

Status: accepted-pending

## 文脈

[ADR 0199](0199-customize-the-toolbar-and-context-menus.md) は、設定の「ツールバーとメニュー」の「追加」で、検索欄で絞り込んだ候補の一覧からコマンドを選び、一覧の末尾に足すと決めた。
いまの実装は、候補の行の `click` で足し、検索欄の Return で先頭の候補を足す。

macOS のデバッグ版で手で確かめたところ、検索欄に文字を入れた直後に候補の行を一度押しても、コマンドは足されなかった。
同じ行をもう一度押すと足された。
ページに届いたイベントを記録すると、足されなかった押下では、`mouseup` が `mousedown` より先に届き、`click` は発火していなかった (「調査した事項」)。
このアプリのウィンドウでは、押下の `mousedown` が `mouseup` より後に届くことが、すでに知られている。

この ADR は、候補の行を、主ボタンを押し下げたとき (`mousedown`) にも選ぶようにする。
足されなかった押下でも、`mousedown` は候補の行に届いていたためである。

## 調査した事項

確かめたのは、コミット [98e21f7](https://github.com/tett23/aleph/tree/98e21f743e2b876b584be2ae8d98906f82fce45c) の実装と、そのデバッグ版の動きである。
デバッグ版は、コミット a6b1420 から作った。
a6b1420 と 98e21f7 のあいだに、`app/` と `package.json` の変更は無い (`git diff --stat a6b1420 98e21f7 -- app package.json` の出力は空)。

### いまの実装

- 候補の行は `<li data-tm-pick="<コマンドの ID>">` である ([app/toolbar-settings.ts:43-48](https://github.com/tett23/aleph/blob/98e21f743e2b876b584be2ae8d98906f82fce45c/app/toolbar-settings.ts#L43-L48))。
  行の中には、コマンドにアイコンがあればアイコンと、名前の `span` と、ID の `small` がある。
  一致する候補が無いときは、`data-tm-pick` の無い `<li class="empty">` を一つ出す。
  候補の行に `tabindex` は無く、キーボードのフォーカスは当たらない。
- 節の `click` の処理は、押した要素の一覧 (`placeOf`) が無ければ何もしない。
  あれば、押した要素から `closest("[data-tm-pick]")` で候補の行を探し、その `dataset.tmPick` が空でなければ、そのコマンドを足す ([app/toolbar-settings.ts:109-115](https://github.com/tett23/aleph/blob/98e21f743e2b876b584be2ae8d98906f82fce45c/app/toolbar-settings.ts#L109-L115))。
- 足す処理 `add` は、上限に達した一覧と、すでに並びにあるコマンドでは何もしない ([app/toolbar-settings.ts:94-99](https://github.com/tett23/aleph/blob/98e21f743e2b876b584be2ae8d98906f82fce45c/app/toolbar-settings.ts#L94-L99))。
  足すと、候補の一覧を閉じ、保存してから節を描き直し、足した項目にフォーカスを置く。
  保存の処理は、`await` の前に `ctx.config` の並びを書き換える ([app/toolbar-settings.ts:26-38](https://github.com/tett23/aleph/blob/98e21f743e2b876b584be2ae8d98906f82fce45c/app/toolbar-settings.ts#L26-L38))。
  そのため、同じコマンドを続けて二度足そうとしても、二度目は何もしない。
- 節の `mousedown` の処理は、並びの項目 (`data-tm-row`) のドラッグだけを扱い、ほかの要素では何もしない ([app/toolbar-settings.ts:175-179](https://github.com/tett23/aleph/blob/98e21f743e2b876b584be2ae8d98906f82fce45c/app/toolbar-settings.ts#L175-L179))。
- 検索欄の `input` の処理は、候補の `ul` の中身を描き直す ([app/toolbar-settings.ts:139-146](https://github.com/tett23/aleph/blob/98e21f743e2b876b584be2ae8d98906f82fce45c/app/toolbar-settings.ts#L139-L146))。
- テスト (`npm test`) は `node --test` で動き、DOM を持たない ([package.json:9](https://github.com/tett23/aleph/blob/98e21f743e2b876b584be2ae8d98906f82fce45c/package.json#L9))。
  `app/toolbar-menus.ts` は DOM を使わない関数だけを持ち、`app/toolbar-menus.test.ts` から試している。

### すでに知られている遅れた `mousedown`

- `app/ui/press.ts` は、このウィンドウでは押下の `mousedown` が `mouseup` より後に届くことがあると書く。
  オーバーレイのタイトルバーの下とダイアログの上で見られたとし、`mouseup` で消える要素の後に遅れて届く `mousedown` を捨てる `swallowLatePress` を持つ ([app/ui/press.ts:1-6](https://github.com/tett23/aleph/blob/98e21f743e2b876b584be2ae8d98906f82fce45c/app/ui/press.ts#L1-L6))。
- ダイアログ、通知、マージのダイアログは、押下を `mouseup` で受け、その後に `swallowLatePress` を呼ぶ (`app/ui/dom.ts:157`、`app/ui/notices.ts:101`、`app/ui/mergedialog.ts:71-72`)。
- [ADR 0143](0143-dismiss-context-menus-on-outside-press.md) は、コンテキストメニューの外側の押下で、タイトルバー付近で `mouseup` だけが先に届く経路も扱うと書く。

### デバッグ版の動き

本文のメニューの「追加」を開き、検索欄に `bookmark` と入れて、先頭の候補「カーソルの行をブックマーク」を押した。
操作は、Claude Code の画面操作のツールで行った。
結果は次のとおりである。

| 操作 | 結果 |
| --- | --- |
| 文字を入れずに、候補の行を一度押す | 足された |
| 文字を入れた直後に、候補の行を一度押す | 足されなかった。もう一度押すと足された |
| 文字を入れ、2.5 秒待ってから一度押す | 足されなかった |
| 文字を入れ、→ キーを押してから一度押す | 足されなかった |
| 文字を入れ、一覧の見出しを押してから候補の行を一度押す | 足された |

次に、デバッグ版の Web Inspector の Console で、`window` に捕捉の段の聞き手を付け、`pointerdown`、`mousedown`、`mouseup`、`click`、`input`、`change`、`blur`、`focusout` の順と、対象の要素を記録した。

- 文字を入れた直後の、足されなかった押下では、`input` の後に `mouseup`、`pointerdown`、`mousedown` が、この順で候補の行の `span` に届いた。
  その後に `mouseup` と `click` は届かず、検索欄の `blur` と `focusout` が続いた。
  記録したとき、候補の行の `span` は文書につながっていた (`isConnected` が真)。
- 続けて同じ行を押した押下では、`mousedown`、`mouseup`、`click` がこの順で候補の行の `span` に届き、コマンドが足された。

この記録から、足されなかった原因は、`mouseup` が `mousedown` より先に届き、ページに `click` が届かなかったことにある。
`click` の処理や、`input` による一覧の描き直しが、押下を取りこぼしたのではない。
文字を入れた直後に限って順序が逆になる理由と、一覧の見出しを先に押すと直る理由は、確かめていない。
実際のマウスでもこの画面で起きるかも、確かめていない。

## 実装すること

候補の行を、主ボタンを押し下げたときにも選ぶ。

- `app/toolbar-menus.ts` に、選ぶ候補の関数 `pickOf(target, button)` を足す。
  型は `(target: { closest(selector: string): { dataset: { tmPick?: string } } | null }, button: number) => string | null` とする。
  `button` が 0 (主ボタン) で、`target.closest("[data-tm-pick]")` が要素を返し、その `dataset.tmPick` が空でない文字列のときは、その文字列を返す。
  そのほかのときは null を返す。
- 節の `mousedown` の処理は、はじめに、押した要素の一覧 `placeOf(t)` と `pickOf(t, down.button)` を求める。
  両方が取れたときは、`add(place, id)` を呼び、ドラッグの処理には進まない。
  どちらかが取れないときは、いまのとおりドラッグの処理に進む。
  既定の動作は止めない。
- 節の `click` の処理の、候補の行を足す分岐は残す。
  `mousedown` で足した後に `click` が届いても、`add` は何もしない (「調査した事項」)。
  `mousedown` を伴わない `click` (支援技術の起動など) でも、いまのとおり足せる。

検索欄の Return で先頭の候補を足す処理と、`add` の決まりは変えない。
仕様書の「ツールバーとメニューの設定」の節の「追加」の項目に、候補は行を押し下げたときにも足すと、[ADR 0202](0202-pick-a-toolbar-candidate-on-mousedown.md) へのリンクを付けて書く。

## 実装しないこと

- `mouseup` が `mousedown` より先に届く原因を調べ、直すこと。
  この順序は WebView に届くイベントのものであり、ページのコードでは変えられない。
- 候補の行に、キーボードのフォーカスと矢印のキーでの選択を足すこと。
  キーボードでは、いまのとおり検索欄の Return で先頭の候補を足す。
- ほかの画面 (コマンドパレットなど) の一覧を、押し下げたときに選ぶように替えること。
  手で確かめて足されなかったのは、この節の候補だけである。
- 押し下げた後に行の外でボタンを離したとき、選ぶのを取りやめられるようにすること (「トレードオフ」)。

## 不変条件

- I1: `pickOf` は、`button` が 0 で、`target.closest("[data-tm-pick]")` が返す要素の `dataset.tmPick` が空でない文字列のとき、その文字列を返す。
- I2: `pickOf` は、`button` が 0 でないとき、`target` によらず null を返す。
- I3: `pickOf` は、`target.closest("[data-tm-pick]")` が null を返すとき、またはその要素の `dataset.tmPick` が未定義か空の文字列のとき、null を返す。

テストの `target` は、`closest` だけを持つオブジェクトで作る。
たとえば候補の行の中の `span` は、`{ closest: (s) => s === "[data-tm-pick]" ? { dataset: { tmPick: "bookmark.toggle" } } : null }` とする。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 候補の行 (`tmPick` が `bookmark.toggle`) の中の `span`、ボタン 0 | `bookmark.toggle` | I1 |
| 候補の行そのもの (`closest` が自分を返す)、ボタン 0 | その行の ID | I1 |
| 候補の行の中の `span`、ボタン 1 (中ボタン) | null | I2 |
| 候補の行の中の `span`、ボタン 2 (右ボタン) | null | I2 |
| 一致する候補が無いときの `li.empty` (`closest` が null)、ボタン 0 | null | I3 |
| 検索欄や並びの項目 (`closest` が null)、ボタン 0 | null | I3 |
| `tmPick` が空の文字列の行、ボタン 0 | null | I3 |
| `tmPick` が未定義の行、ボタン 0 | null | I3 |

## 受けいれ条件

- A1: macOS のデバッグ版で、設定の「ツールバーとメニュー」の本文のメニューの「追加」を開き、検索欄に `bookmark` と入れた直後に「カーソルの行をブックマーク」の行を画面操作のツールで一度押すと、本文のメニューの並びに一つだけ足され、`config.json` の `contextMenus.editor` にも入る。
  足した後に、ほかの項目が足されたり外されたりしない。
- A2: 同じ画面で、文字を入れずに候補の行を一度押しても足され、検索欄の Return でも先頭の候補が足される。
  並びの項目のドラッグでの並べ替えは、変える前と同じく動く。

A1 は、足されなかった押下を再現できた画面操作のツールで確かめる。
実際のマウスで起きるかは確かめていないので、実際のマウスでの確かめは受けいれ条件に含めない。

## テスト設計

TypeScript のテストで、`pickOf` を境界の表の行ごとの入力で確かめる (I1、I2、I3)。
テストの名前は `ADR 0202 I1: …` の形にする。
`mousedown` の処理が `placeOf` と `pickOf` を `add` に渡すことは、DOM を持たないテストでは試せないので、A1 と A2 で確かめる。

A1 と A2 は手で確かめる。

1. `config.json` を控え、作業用のワークスペースだけを開くようにする。
2. 設定の「ツールバーとメニュー」で、本文のメニューの「追加」を開き、検索欄に `bookmark` と入れ、すぐに「カーソルの行をブックマーク」の行を一度押す。
   並びに一つだけ足され、ほかの並びが変わらず、`config.json` の `contextMenus.editor` に `bookmark.toggle` が入ることを確かめる (A1)。
3. 足した項目を外し、「追加」を開き、文字を入れずに候補の行を一度押して足されることを確かめる。
   外してから「追加」を開き、`bookmark` と入れて Return を押し、先頭の候補が足されることを確かめる。
   並びの項目を一つドラッグし、並びが変わることを確かめる (A2)。
4. `config.json` を元に戻す。

## トレードオフ

- 押し下げたときに選ぶと、ボタンを押し下げた後に行の外へ動かして離しても、選ぶのを取りやめられない。
  一般のボタンやメニューは離したときに選び、離す前なら取りやめられる。
  しかし、この候補は足した後に「外す」で一つの操作で戻せるので、取りやめられないことの害は小さい。
- `click` のまま、`mousedown` と `mouseup` の両方が同じ行に届いたときに選ぶ形も考えた。
  この形では、足されなかった押下に `mousedown` の後の `mouseup` が届かなかったので、直らない。
- ダイアログと通知のように、`mouseup` で受けて `swallowLatePress` で遅れた `mousedown` を捨てる形も考えた。
  足されなかった押下では、`mouseup` は候補の行に届いていたので、この形でも足せる。
  しかし、`mouseup` で受けると、押し下げずに離しただけの `mouseup` (別の要素で押し下げて行の上で離したもの) でも足してしまう。
  候補の行は押し下げで選んでも害が小さいので、押し下げで選ぶ形を採る。
- 押し下げで選ぶと、別の操作の遅れた `mousedown` が候補の行に落ちたときにも足してしまう。
  候補の行は「追加」のボタンの下の検索欄のさらに下に出るので、「追加」を押した押下の遅れた `mousedown` は候補の行に落ちない。
  別の操作で落ちて足されても、「外す」で戻せる。

## 参考文献

- [ADR 0199: ツールバーとコンテキストメニューを利用者が変えられるようにする](0199-customize-the-toolbar-and-context-menus.md)
- [ADR 0143: コンテキストメニューを外側のクリックで閉じる](0143-dismiss-context-menus-on-outside-press.md)
- [docs/audits/2026-12-08-adr-0198-0199-manual-checks-2.md](../audits/2026-12-08-adr-0198-0199-manual-checks-2.md) (候補の行を一度押しても足されなかった記録)
- [UI Events: mousedown、mouseup、click の順序](https://www.w3.org/TR/uievents/#events-mouseevent-event-order)
