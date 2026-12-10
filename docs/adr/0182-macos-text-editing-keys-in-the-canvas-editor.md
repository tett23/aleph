# ADR 0182: Canvas のエディタで macOS の標準の編集キーと ⌘F を使えるようにする

Status: superseded [{"part":"「Canvas のエディタには補完が無いので、⌃E はいつも行末へ移す」","by":["docs/adr/0236-make-the-canvas-editor-the-only-editor.md"],"kind":"replace"}]

## 文脈

設定の「エディタの描画方式」で「Canvas」を選ぶと、本文を Canvas に描くエディタ (以下、Canvas のエディタ) で編集する ([ADR 0139](0139-offer-canvas-editor-in-production.md))。
メンテナーが使ったところ、Canvas のエディタでは ⌘A (すべてを選ぶ) が効かなかった。
⌃A と ⌃E も、⌘F (シートの中の検索) も効かなかった。
macOS のテキストの欄では、編集のキーはどのアプリケーションでも同じように動く。
書き手は、エディタの描画方式に関わらず、同じキーで編集できることを求めている。

この ADR は、Canvas のエディタが受ける編集のキーの一覧と、その動きを決める。

## 調査した事項

この節には、ソースと実機で確かめたことだけを書く。
ソースは main のコミット `c06717e` で読んだ。

### macOS の標準の割り当て

メンテナーの macOS (Darwin 27) の `/System/Library/Frameworks/AppKit.framework/Resources/StandardKeyBinding.dict` を `plutil` で読んだ。
この表は、Cocoa のテキストの欄の既定のキーの割り当てである。
次の割り当てがあった。

| キー | 割り当て |
| --- | --- |
| ⌃A | `moveToBeginningOfParagraph:` |
| ⌃E | `moveToEndOfParagraph:` |
| ⌃F、⌃B | `moveForward:`、`moveBackward:` |
| ⌃N、⌃P | `moveDown:`、`moveUp:` |
| ⌃D | `deleteForward:` |
| ⌃H | `deleteBackward:` |
| ⌃K | `deleteToEndOfParagraph:` |
| ⌥⌫ | `deleteWordBackward:` |
| ⌘⌫ | `deleteToBeginningOfLine:` |
| ⇧⌃A、⇧⌃E など | 上の動きの `…AndModifySelection:` (選択を伸ばす) |

Cocoa の「段落」は、改行から改行までの本文である。
⌘⌫ の「行」は、表示の上の一行である。

### 通常のエディタ

通常のエディタの「行末に移動」(`editor.moveToLineEnd`、⌃E) は、カーソルのある行の、改行の手前へ移す (`core.doc().lineAt(head).to`、[ed/editor.ts:193-202](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/ed/editor.ts#L193-L202))。
つまり、Aleph の「行末」は、Cocoa の段落の末尾と同じ位置である。
[ADR 0073](0073-contextual-editor-shortcuts.md) は、⌃E を、補完が出ていれば閉じ、出ていなければ「行末に移動」とする。

通常のエディタの ⌘F (`editor.find`) は、検索と置換のパネルを出す ([ed/editor.ts:210](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/ed/editor.ts#L210))。
パネルは、大文字と小文字の区別と正規表現を選べ、一致に印を付け、Enter で次へ、⇧Enter で前へ移る。「置換」は今の一致を、「すべて置換」はすべての一致を一回の変更で置き換える (docs/specifications.md の 531 行目)。
一致は、`app/ed/search.ts` の `findAll` で求める ([search.ts:19](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/ed/search.ts#L19))。

### Canvas のエディタ

Canvas のエディタは、Canvas の外に置いた見えない `<textarea>` でキー入力を受け、textarea には今の表示行だけを写す ([view.ts:186-193](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/editor/canvas-trial/view.ts#L186-L193))。
`copy` と `cut` の事象を受ける処理は無い (`rg 'copy|cut' app/editor/canvas-trial/view.ts` は 0 件)。そのため、⌘C と ⌘X は textarea の既定の動きで、写した一行の中の選択だけを写す。

エディタの型 `Editor` は、通常のエディタの部品 (`TextEditor`) を `edit` に持ち、Canvas のエディタでは `edit: null` である ([ed/editor.ts:61-63](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/ed/editor.ts#L61-L63)、[host.ts:201](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/editor/canvas-trial/host.ts#L201))。
`TextEditor` は `core`、`view` などを持ち、`edit` を使う呼び出し側は `edit.view.focus()` などを呼ぶ ([palette.ts:146-150](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/palette.ts#L146-L150))。
コマンドのパレットは、焦点のあるエディタの `edit` を通してコマンドを呼ぶ ([palette.ts:132-135](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/palette.ts#L132-L135))。
`editor.selectAll` (⌘A)、`editor.find` (⌘F)、`editor.moveToLineEnd` (⌃E) は、`edit` があるときだけ動く ([palette.ts:175](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/palette.ts#L175)、[palette.ts:259-262](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/palette.ts#L259-L262)、[palette.ts:292-296](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/palette.ts#L292-L296))。
そのため、Canvas のエディタでは、これらのコマンドは動かない。
⌃A には、どこにも割り当てが無い。
Canvas のエディタには、補完も、検索と置換のパネルも無い (`rg completion app/editor/canvas-trial/` は 0 件)。

Canvas のエディタが自分で受けるキーは、⌘S、Backspace、⌘Z と ⇧⌘Z、矢印のキー (⌘、⌥、⇧ を伴うものを含む)、コンテキストメニューのキーである ([view.ts:561-596](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/editor/canvas-trial/view.ts#L561-L596))。
矢印の動きを決める処理は、⌃ を伴うときに何もしない。横書きは `arrowMove` が ([navigation.ts:4-5](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/editor/canvas-trial/navigation.ts#L4-L5))、縦書きは `verticalMove` が ([vmove.ts:18](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/app/ed/vmove.ts#L18)) null を返す。
そのため、効かなかったキーは textarea の既定の動きに流れ、写した一行の中だけで動き、Canvas のエディタの選択とカーソルには戻らない。

Canvas のエディタのエンジン (`canvas-engine`) の取り消しの記録 (`Edit`) は、変更の前と後の選択 (`before`、`after`) を持つ ([canvas-engine lib.rs:29-35](https://github.com/tett23/aleph/blob/c06717e13bf868cea0947ad970e008933b329db8/canvas-engine/src/lib.rs#L29-L35))。

### キーについてのほかの ADR

- [ADR 0034](0034-key-bindings.md) は、「実装しないこと」に「Vim や Emacs のカーソルの動き」を挙げている (0034 の 63 行目)。
- 割り当てられないアプリのメニューのキーは、⌘Q、⇧⌘W、⌘C、⌘V、⌘X、⌘M、⌘H、⌥⌘H、⌃⌘F である (docs/specifications.md の 481 行目)。⌘A と ⌘F は含まれない。
- [ADR 0059](0059-arrow-keys-in-vertical-writing.md) は、⌃N、⌃P、⌃F、⌃B を、縦書きに合わせて回さず、ブラウザの動きのままにすると決めている (0059 の 61 行目)。

## 実装すること

### 行の言い方

この ADR では、**行** を改行から改行までの本文 (Cocoa の段落、通常のエディタの「行末に移動」の行) とし、**表示行** を折り返した後の一行とする。

### Canvas のエディタが受けるキー

Canvas のエディタは、次のキーを自分で受け、本文の選択とカーソルを動かす。
⇧ を伴うときは、選択を伸ばす。

| キー | 動き | コマンドの id |
| --- | --- | --- |
| ⌘A | 本文のすべてを選ぶ | `editor.selectAll` |
| ⌘F | 検索と置換のパネルを出す | `editor.find` |
| ⌃A | 行頭へ | `editor.moveToLineStart` |
| ⌃E | 行末へ (通常のエディタの「行末に移動」と同じ位置) | `editor.moveToLineEnd` |
| ⌃F、⌃B | 次の文字へ、前の文字へ | `editor.moveForward`、`editor.moveBackward` |
| ⌃N、⌃P | 次の表示行へ、前の表示行へ。表示行の中の位置 (横書きの x、縦書きの y) はできるだけ保つ | `editor.moveDown`、`editor.moveUp` |
| ⌃D | カーソルの後の一文字を消す | `editor.deleteForward` |
| ⌃H | カーソルの前の一文字を消す | `editor.deleteBackward` |
| ⌃K | カーソルから行末までを消す。行末にいるときは、その改行を消す | `editor.deleteToLineEnd` |
| ⌥⌫ | カーソルの前の一語を消す | `editor.deleteWordBackward` |
| ⌘⌫ | カーソルから表示行の先頭までを消す | `editor.deleteToDisplayLineStart` |

- ⌃F、⌃B、⌃N、⌃P の向きは、縦書きでも本文の順 (次の字、次の表示行) とし、画面の向きに回さない ([ADR 0059](0059-arrow-keys-in-vertical-writing.md) の 61 行目の考えと同じ)。
- 消すキー (⌃D、⌃H、⌃K、⌥⌫、⌘⌫) は、選択があるときは選択を消す。
- これらのキーで本文を変えたときは、一回の操作として、`canvas-engine` の取り消しの履歴に積む。取り消すと、変更の前の本文と選択に戻る。
- 日本語の変換中は、これらのキーを Canvas のエディタで受けず、入力の方式に渡す。
- Canvas のエディタには補完が無いので、⌃E はいつも行末へ移す。

### 検索と置換のパネル

- Canvas のエディタの ⌘F は、通常のエディタと同じ検索と置換のパネルを出す。パネルの部品と振る舞い (大文字と小文字の区別、正規表現、Enter と ⇧Enter、置換とすべて置換) は、通常のエディタと同じとする。
- 一致は、通常のエディタと同じ `app/ed/search.ts` の `findAll` で求める。
- 一致の印は、Canvas に描く。今の一致は、ほかの一致と区別できる印にする。
- 一致へ移ったときは、その一致を見える範囲に入れる。
- 「置換」と「すべて置換」は、それぞれ一回の変更として取り消しの履歴に積む。

### コマンドの窓口

- エディタの型 `Editor` に、`edit` とは別の欄 `commands` を足す。`commands` は `hasCommand(id)` と `command(id)` だけを持つ。
- 通常のエディタの `commands` は、今の `edit` の `hasCommand` と `command` をそのまま渡す。Canvas のエディタの `commands` は、上の表のコマンドの id を受ける。Canvas のエディタの `edit` は、今のまま `null` とする。
- コマンドのパレットとキーの割り当てで、編集のコマンドが動くかの判定と、コマンドを呼ぶ処理を、`edit` ではなく `commands` で行う。`edit` を使うほかの呼び出し側 (書式の整えなど) は変えない。
- 上の表のコマンドの id は、キーの割り当ての設定 ([ADR 0034](0034-key-bindings.md)) に出し、書き手がキーを変えられるようにする。
- 通常のエディタには、`editor.moveToLineStart` などの新しいコマンドを足さない。通常のエディタのキーの動きは変えない。

### コピーと切り取り

- Canvas のエディタの textarea で、`copy` と `cut` の事象を受け、Canvas のエディタの選択の全体を、事象のクリップボード (`clipboardData`) に書く。textarea の既定の動きは止める。`cut` では、選択を消して取り消しの履歴に積む。

### ほかの ADR との関係

- [ADR 0034](0034-key-bindings.md) の「実装しないこと」の「Emacs のカーソルの動き」のうち、Canvas のエディタの上の表のキーを、この ADR で置き換える。
- 採択するときは、[ADR 0034](0034-key-bindings.md) のステータスに、この置き換えを記録する。

## 実装しないこと

- 通常のエディタのキーを変えること。
- ⌃T (前後の文字の入れ替え)、⌃O (改行の挿入)、⌃Y (消した文字の貼り付け)、⌃L (選択を中央へ) など、上の表に無い macOS の割り当て。
- ワークスペースの全体の検索と置換 ([ADR 0032](0032-replace-across-workspace.md)) を、Canvas のエディタ用に変えること。

## 不変条件

- I1: ⌘A の後、選択は本文の先頭から末尾までである。
- I2: ⌃A と ⌃E の後、カーソルは今の行の先頭と、改行の手前にある。⌃E の位置は、同じ本文と同じカーソルで、通常のエディタの「行末に移動」の位置と等しい。⇧ を伴うときは、選択の起点は変わらない。
- I3: 消すキーは、選択が空でないときは選択だけを消し、選択が空のときは表に書いた範囲だけを消す。
- I4: 表のキー、パネルの「置換」、パネルの「すべて置換」の一回で本文が変わったときは、⌘Z を一回押すと、変わる前の本文と選択に戻る。
- I5: 日本語の変換中は、表のキーは本文も選択も変えない。
- I6: ⌘C で写す文字列は、Canvas のエディタの選択の文字列に等しい。
- I7: 同じ本文と同じ検索の条件で、Canvas のエディタの検索と置換のパネルが見つける一致の並びは、`findAll` の結果に等しい。

境界の入力は次のとおりである。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 空の本文で ⌘A | 選択は空 (先頭から先頭) | I1 |
| 行頭で ⌃A | カーソルは動かない | I2 |
| 折り返した行の二つめの表示行の途中で ⌃A | 行の先頭へ (二つめの表示行の先頭ではない) | I2 |
| 折り返した行の二つめの表示行の途中で ⌃E | 改行の手前へ (表示行の末尾ではない) | I2 |
| 改行の無い最後の行で ⌃E | 本文の末尾へ | I2 |
| 行の途中で ⇧⌃E | 選択は元のカーソルから改行の手前まで | I2 |
| 縦書きで ⌃N | 次の表示行 (左の行) へ移る | なし (表の動き) |
| 折り返した行の二つめの表示行の途中で ⌘⌫ | 二つめの表示行の先頭までを消す | I3 |
| 折り返しの境目 (表示行の末尾) で ⌃K | 行末までを消す | I3 |
| 行末で ⌃K | 改行を一つ消す | I3 |
| 本文の末尾で ⌃K | 何も変わらない | I3 |
| 三行を選んで ⌃D | 三行を消す | I3 |
| ⌃K の後に ⌘Z | 消す前の本文と選択に戻る | I4 |
| 「すべて置換」の後に ⌘Z | すべての置換が戻る | I4 |
| 変換中に ⌃E | 何も変わらない | I5 |
| 三行を選んで ⌘C | 三行の文字列が写る | I6 |
| 一致が無い語で検索 | 一致は空 | I7 |
| 正規表現 `a.` で検索 | `findAll` と同じ一致の並び | I7 |

## 受けいれ条件

- A1: Canvas のエディタで、表のキーがすべて表のとおりに動く。縦書きと横書きの両方で確かめる。
- A2: Canvas のエディタで ⌘F を押すと検索と置換のパネルが出て、一致に印が付き、置換とすべて置換が効く。
- A3: 複数行を選んで ⌘C し、ほかのアプリケーションに貼ると、選んだ全体が貼られる。
- A4: 日本語の変換中に ⌃A や ⌃E を押しても、本文と選択が変わらない。

## テスト設計

- 移動と消すキー (I1〜I4) は、Rust の `canvas-engine` のテストで、エンジンの操作として確かめる。境界の表の各行を入力にする。I2 の ⌃E の位置は、同じ本文で通常のエディタの `moveToLineEnd` の結果とも比べる (TypeScript のテスト)。
- I5 は、変換中の印を立てた状態で、キーから操作を決める TypeScript の関数を呼び、本文と選択が変わらないことを確かめる。
- I6 は、`copy` の事象を差しかえて、`clipboardData` に書いた文字列を確かめる。
- I7 は、パネルが一致を求めるときに `findAll` を呼ぶことと、その結果をそのまま印にすることを確かめる。
- テストの名前には、この ADR と不変条件の番号を入れる。
- A1〜A4 は、Tauri のデバッグ版で、Canvas のエディタを選んで確かめる。

## トレードオフ

- macOS の標準の割り当てを Canvas のエディタが自分で受けるので、OS のテキストの欄と同じ動きを、自前で保つことになる。代わりに、写した一行に縛られない動きにできる。
- 検索と置換のパネルを Canvas のエディタにも作るので、二つのエディタで同じ部品を保つことになる。一致を求める関数を共有して、食い違いを減らす。
- `Editor` に `commands` の欄を足すので、編集のコマンドを呼ぶ経路が `edit` と `commands` の二つになる。代わりに、`edit` を前提にする多くの呼び出し側を変えずに済む。
- 割り当てを表に限るので、⌃T などはまだ効かない。使う声があれば、表に足す ADR を作る。

## 参考文献

- macOS の `/System/Library/Frameworks/AppKit.framework/Resources/StandardKeyBinding.dict` (メンテナーの Darwin 27 で読んだ)
