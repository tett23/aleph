# ADR 0201: Canvas エディタでもカーソルの行をブックマークする

Status: accepted-pending

## 文脈

[ADR 0025](0025-bookmarks.md) は、コマンド `bookmark.toggle` (既定のキーは ⌘D) で、エディタのカーソルの行をブックマークすると決めた。
[ADR 0199](0199-customize-the-toolbar-and-context-menus.md) の受けいれ条件 A2 は、本文のメニューにこのコマンドを足すと、テキストエディタと Canvas エディタの両方の右クリックのメニューに出て、選ぶとカーソルの行のブックマークを切り替えることを求める。

macOS のデバッグ版で A2 を手で確かめたところ、テキストエディタでは通り、Canvas エディタでは通らなかった。
Canvas エディタの本文の右クリックのメニューには、利用者の節が出なかった。
原因は、`bookmark.toggle` が使えるかの判定と動作が、テキストエディタにしか無い項目に頼っていることにある (「調査した事項」)。

この ADR は、`bookmark.toggle` を、テキストエディタと Canvas エディタのどちらにもある項目で動くように替える。

## 調査した事項

確かめたのは、コミット [28c6c43](https://github.com/tett23/aleph/tree/28c6c43818b7c87348cba4b330dab777b3224155) の実装と、そのデバッグ版の動きである。

### いまの `bookmark.toggle`

- `bookmark.toggle` の `when` は、フォーカスのあるシートのエディタの `edit` が null でないときだけ真を返す。
  `run` は、`edit.core` の文書と選択から、カーソルの行の番号と文字を取る ([app/bookmarkpanel.ts:137-152](https://github.com/tett23/aleph/blob/28c6c43818b7c87348cba4b330dab777b3224155/app/bookmarkpanel.ts#L137-L152))。
- エディタの型 `Editor` の `edit` は、テキストエディタのときだけ値を持ち、PDF、画像、プロットと Canvas エディタでは null である ([app/ed/editor.ts:79-81](https://github.com/tett23/aleph/blob/28c6c43818b7c87348cba4b330dab777b3224155/app/ed/editor.ts#L79-L81))。
- Canvas エディタは、`edit: null` で `Editor` を作る ([app/editor/canvas-trial/host.ts:426-427](https://github.com/tett23/aleph/blob/28c6c43818b7c87348cba4b330dab777b3224155/app/editor/canvas-trial/host.ts#L426-L427))。
  そのため、Canvas エディタでは `when` がいつも偽になる。
- `bookmark.toggle` の `when` と `run` は、`bookmarkpanel.ts` の中の関数であり、画面の部品を読み込むこのファイルはテストから直に呼べない。
  ブックマークのテスト (`app/bookmarks.test.ts`) は、`app/bookmarks.ts` の関数だけを試している。

### 両エディタにある項目

- `Editor` の任意の項目 `caret` (`caret?: () => At`) は、カーソルの行の番号 (1 から) と列を返す ([app/ed/editor.ts:95](https://github.com/tett23/aleph/blob/28c6c43818b7c87348cba4b330dab777b3224155/app/ed/editor.ts#L95))。
  テキストエディタ ([app/ed/editor.ts:691-695](https://github.com/tett23/aleph/blob/28c6c43818b7c87348cba4b330dab777b3224155/app/ed/editor.ts#L691-L695)) と Canvas エディタ ([app/editor/canvas-trial/host.ts:474-478](https://github.com/tett23/aleph/blob/28c6c43818b7c87348cba4b330dab777b3224155/app/editor/canvas-trial/host.ts#L474-L478)) は、どちらも、同じ `textOf` で作った文書の `lineAt` から行の番号を出す。
- `Editor` の `text` は、どのエディタにもあり、いまの本文を返す ([app/ed/editor.ts:86](https://github.com/tett23/aleph/blob/28c6c43818b7c87348cba4b330dab777b3224155/app/ed/editor.ts#L86))。
- 本文でないビューのエディタ `stubEditor` は、`caret` を持たない ([app/editor/stub.ts:4-16](https://github.com/tett23/aleph/blob/28c6c43818b7c87348cba4b330dab777b3224155/app/editor/stub.ts#L4-L16))。
- `textOf(s).line(n)` は、`n` を 1 から行の数までに丸めてから行を返す ([app/ed/text.ts:25](https://github.com/tett23/aleph/blob/28c6c43818b7c87348cba4b330dab777b3224155/app/ed/text.ts#L25))。
  そのため、範囲の外の番号をそのまま渡すと、別の行の文字が返る。

### `caret` の行と `text` の本文が合うこと

- テキストエディタの `text` は `core.text()` を返し ([app/ed/editor.ts:677](https://github.com/tett23/aleph/blob/28c6c43818b7c87348cba4b330dab777b3224155/app/ed/editor.ts#L677))、`core.text()` は `caret` が読む文書と同じ `state.doc` から作る ([app/ed/core.ts:50](https://github.com/tett23/aleph/blob/28c6c43818b7c87348cba4b330dab777b3224155/app/ed/core.ts#L50))。
- Canvas エディタは、本文が変わるたびに `onChange` から `changed` を同期で呼び ([app/editor/canvas-trial/view.ts:408-413](https://github.com/tett23/aleph/blob/28c6c43818b7c87348cba4b330dab777b3224155/app/editor/canvas-trial/view.ts#L408-L413)、[app/editor/canvas-trial/host.ts:553](https://github.com/tett23/aleph/blob/28c6c43818b7c87348cba4b330dab777b3224155/app/editor/canvas-trial/host.ts#L553))、`caret` が読む `documentText` を作り直す ([app/editor/canvas-trial/host.ts:415](https://github.com/tett23/aleph/blob/28c6c43818b7c87348cba4b330dab777b3224155/app/editor/canvas-trial/host.ts#L415))。
- Canvas エディタの `caret` は、描画の部品を読み込み終える前でも、`pendingCaret` か 0 から行を出す ([app/editor/canvas-trial/host.ts:475](https://github.com/tett23/aleph/blob/28c6c43818b7c87348cba4b330dab777b3224155/app/editor/canvas-trial/host.ts#L475))。

### キーとメニューの経路

- Canvas エディタのキーは、Canvas が自分のキーを処理する前に `onKey` に渡り ([app/editor/canvas-trial/view.ts:797](https://github.com/tett23/aleph/blob/28c6c43818b7c87348cba4b330dab777b3224155/app/editor/canvas-trial/view.ts#L797))、`onKey` はアプリのキーの割り当て `dispatchKey` を呼ぶ ([app/editor/canvas-trial/host.ts:560-561](https://github.com/tett23/aleph/blob/28c6c43818b7c87348cba4b330dab777b3224155/app/editor/canvas-trial/host.ts#L560-L561))。
- キーの割り当ては、`when` が真のコマンドだけを引く ([app/keybind.ts:40-41](https://github.com/tett23/aleph/blob/28c6c43818b7c87348cba4b330dab777b3224155/app/keybind.ts#L40-L41)、[app/commands.ts:58](https://github.com/tett23/aleph/blob/28c6c43818b7c87348cba4b330dab777b3224155/app/commands.ts#L58))。
- Canvas エディタの本文のメニューは、利用者の節を `withUserSection(ctx, "editor", items)` で足す ([app/editor/canvas-trial/host.ts:218](https://github.com/tett23/aleph/blob/28c6c43818b7c87348cba4b330dab777b3224155/app/editor/canvas-trial/host.ts#L218))。
- `Mod-d` を既定のキーに持つコマンドは、`bookmark.toggle` だけである (`rg 'Mod-d' app` の一致は `app/bookmarkpanel.ts:141` だけ)。

### デバッグ版の動き

`config.json` の `contextMenus.editor` を `["bookmark.toggle"]` にして確かめた。

- テキストエディタ (`editorRenderer` が `legacy`) の本文の右クリックのメニューには、区切りの後に「カーソルの行をブックマーク ⌘D」が出た。
  選ぶと `.aleph/bookmarks.json` に `{"path":"sheet.gm","line":1,"text":"一行め"}` が足された。
  もう一度選ぶと、一覧は空に戻った。
- Canvas エディタの本文の右クリックのメニューには、貼り付け、すべて選択、異体字を探すだけが出て、利用者の節は出なかった。

## 実装すること

`bookmark.toggle` を、エディタの `caret` と `text` で動くように替える。
そのために、`app/bookmarks.ts` に次の二つの関数を足し、`bookmark.toggle` から使う。

- 行の関数 `caretLine(caret, text)`：カーソルの位置 (`At` か undefined) と本文の文字列を受け取り、行の番号と文字か null を返す。
  カーソルが undefined のとき、または行の番号が 1 から本文の行の数までの範囲の外にあるときは、null を返す。
  そのほかのときは、その番号と、本文を `textOf` で文書にしたときのその番号の行の文字を返す。
- 判定の関数 `canBookmarkLine(sheet, editorOf)`：フォーカスのあるシート (無ければ null) と、パスからエディタの `caret` の項目を引く関数を受け取る。
  シートがあり、そのエディタの `caret` が定義されている (`caret !== undefined`) ときに真を返す。
  `caret` を呼ばず、本文から文書も作らない。

`bookmark.toggle` の `when` は `canBookmarkLine` で決める。
`run` は、フォーカスのあるシートのエディタの `caret()` と `text()` を `caretLine` に渡し、null でなければその行のブックマークを切り替える。
null のときは何もしない。
ブックマークを切り替える処理 (`toggle`) と、ブックマークの形は変えない。

この変更で、Canvas エディタでも、コマンドパレット、⌘D、本文の右クリックのメニューの利用者の節から `bookmark.toggle` を使えるようになる。
仕様書の「ブックマーク」の節に、テキストエディタと Canvas エディタのどちらでもカーソルの行をブックマークできると書く。

## 実装しないこと

- `Editor` の `edit` を Canvas エディタで null でなくすこと。
  `edit` はテキストエディタの内部 (`core`) を引く項目であり、Canvas エディタには同じものが無い。
- ほかのコマンドの `when` のうち、`edit` に頼るものを見直すこと。
  この ADR は `bookmark.toggle` だけを替える。
- 本文でないビュー (PDF、画像、プロット) で行をブックマークすること。
  これらのエディタは `caret` を持たないので、`bookmark.toggle` は使えないままとする。
- Canvas エディタが描画の部品を読み込み終える前に、`bookmark.toggle` を使えなくすること (「トレードオフ」)。
- ブックマークの形、保存の場所、行へ戻るときの探し方を変えること。

## 不変条件

- I1: `caretLine` は、カーソルが undefined のとき null を返す。
- I2: `caretLine` は、行の番号が 1 より小さいとき、または本文を `textOf` で文書にしたときの行の数より大きいとき、null を返す。
- I3: `caretLine` は、行の番号が 1 から行の数までにあるとき、その番号と、本文を `textOf` で文書にしたときのその番号の行の文字を返す。
- I4: `canBookmarkLine` は、シートがあり、そのエディタの `caret` が定義されているときに限り真を返す。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `caretLine(undefined, "一行め")` | null | I1 |
| `caretLine({line: 1}, "")` | 番号 1、文字は空 | I3 |
| `caretLine({line: 1}, "一行め")` | 番号 1、文字は `一行め` | I3 |
| `caretLine({line: 3}, "一\n二\n三")` (最後の行) | 番号 3、文字は `三` | I3 |
| `caretLine({line: 2}, "一行め\n")` (改行の後の空の行) | 番号 2、文字は空 | I3 |
| `caretLine({line: 0}, "一行め")` | null | I2 |
| `caretLine({line: 2}, "一行め")` (行の数を一つ超える) | null | I2 |
| `canBookmarkLine` で、シートが null | 偽 | I4 |
| `canBookmarkLine` で、シートがあり、エディタが無い | 偽 | I4 |
| `canBookmarkLine` で、シートがあり、エディタの `caret` が undefined (`stubEditor`) | 偽 | I4 |
| `canBookmarkLine` で、シートがあり、エディタの `caret` が定義されている | 真 | I4 |

## 受けいれ条件

- A1: macOS のデバッグ版で、本文のメニューに `bookmark.toggle` を足し、Canvas エディタの本文を右クリックすると、利用者の節に「カーソルの行をブックマーク」が出る。
  選ぶとカーソルの行のブックマークが足され、もう一度選ぶと外れる。
- A2: 同じデバッグ版の Canvas エディタで、⌘D を押すと、カーソルの行のブックマークが切り替わる。

## テスト設計

TypeScript のテストで、`caretLine` と `canBookmarkLine` を、境界の表の行ごとの入力で確かめる (I1、I2、I3、I4)。
どちらの関数も、エディタではなく値と関数を受け取るので、偽物のエディタを作らずに試せる。
テストの名前は `ADR 0201 I1: …` の形にする。

A1 と A2 は手で確かめる。

1. `config.json` を控え、作業用のワークスペースだけを開くようにする。
2. 設定の「ツールバーとメニュー」で、本文のメニューに「カーソルの行をブックマーク」を足す。
3. Canvas エディタでシートを開き、二行めにカーソルを置いて本文を右クリックし、利用者の節に「カーソルの行をブックマーク」が出ることを確かめる (A1)。
4. それを選び、`.aleph/bookmarks.json` に二行めの番号と文字のブックマークが足されたことを確かめる。
   もう一度選び、外れたことを確かめる (A1)。
5. 三行めにカーソルを置いて ⌘D を押し、三行めのブックマークが足されたことを確かめる。
   もう一度 ⌘D を押し、外れたことを確かめる (A2)。
6. 控えた `config.json` を戻す。

## トレードオフ

行の文字を出すために、切り替えのたびに本文の全体から文書を作る。
テキストエディタでは、これまでエディタの持つ文書から行を取っていたので、その分の手間が増える。
しかし、切り替えは書き手の一回の操作に一回しか起きないので、その手間は問題にならない。
エディタごとに行の文字を返す項目を `Editor` に足す方法もあったが、項目が増え、テキストエディタと Canvas エディタの両方に実装が要る。
`caret` と `text` は両方のエディタにすでにあり、どちらも同じ `textOf` の文書で行を数えるので、行の番号と文字が食い違わない。

`when` は `caret` が定義されているかだけで決め、`caretLine` を呼ばない。
`when` はコマンドパレットやメニューを開くたびに呼ばれるので、そのたびに本文から文書を作るのを避けるためである。
その代わり、`when` が真なのに `caretLine` が null を返すことが、取り決めの上では起こりうる。
両エディタでは、`caret` の行と `text` の本文が同じ文書から出るので (「調査した事項」)、この食い違いは起きない。
起きたときも、`run` は何もしないので、別の行をブックマークすることはない。

Canvas エディタが描画の部品を読み込み終える前でも、`caret` は定義されており、`when` は真になる。
このあいだに ⌘D を押すと、`goto` で待たせた行か 1 行めをブックマークする。
その行は、読み込みを終えたときにカーソルが置かれる行なので、この ADR ではこの動きを認める。

## 参考文献

- [ADR 0025: ブックマーク](0025-bookmarks.md)
- [ADR 0199: ツールバーとコンテキストメニューを利用者が変えられるようにする](0199-customize-the-toolbar-and-context-menus.md)
