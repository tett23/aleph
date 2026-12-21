# ADR 0283: 狭いペイン幅でもプレビューヘッダーとサイドバーの操作表示を読みやすく保つ

Status: superseded [{"part":"I1 と I3 のうち、エディタの右のペインのプレビューの見出し","by":["docs/adr/0321-stack-the-pages-preview-head-in-two-scrolling-rows.md"]}]

## 文脈

分割表示や狭いウィンドウで Aleph を開いたとき、プレビューのヘッダーや右サイドバーのテキストとボタンの表示が崩れる。
特にページプレビューでは多くの操作項目が横に並ぶため、ボタンの文字が 1 文字ずつ縦に折り返され、ヘッダーの固定高さからはみ出して重なる。
ペイン幅が狭い環境でも、すべての操作項目と状態表示を読みやすく押せる形に保つ必要がある。

## 調査した事項

`main` 相当のコミット `4e3239b` で、プレビューヘッダーと右サイドバーのスタイル定義と DOM 生成箇所を調べた。

[app/style.css:188](https://github.com/tett23/aleph/blob/4e3239b912032b700d40abd8578b66d4e796d717/app/style.css#L188) の `.editor-area .phead` は `height: 32px` を固定しており、`flex-wrap` の指定がないため子要素が折り返されない。
同様に、[app/style.css:691](https://github.com/tett23/aleph/blob/4e3239b912032b700d40abd8578b66d4e796d717/app/style.css#L691) の `.pwin .phead` も `height: 34px` を固定し、`flex-wrap` を指定していない。

プレビュータブのヘッダーは [app/preview/mount.ts:347-400](https://github.com/tett23/aleph/blob/4e3239b912032b700d40abd8578b66d4e796d717/app/preview/mount.ts#L347-L400) と [app/preview/mount.ts:474-479](https://github.com/tett23/aleph/blob/4e3239b912032b700d40abd8578b66d4e796d717/app/preview/mount.ts#L474-L479) で組み立てられる。
ここにはシート名（`.pname`）、切り替え（`.seg` の「本文」「ページ」）、状態文（`<small data-preview-status>`）、`.book-controls`（「単ページ」「見開き」「綴じ方向」「ノドの警告」「幅 mm」）、`.zoom`、「分版」ボタン、再組版と別ウィンドウのアイコンが並ぶ。
別ウィンドウのヘッダーは [app/preview/window.ts:40](https://github.com/tett23/aleph/blob/4e3239b912032b700d40abd8578b66d4e796d717/app/preview/window.ts#L40) で組み立てられ、モード名（「ページ」または「本文」）、状態文、`.book-controls` と `.zoom`、または「本文をコピー」ボタンが並ぶ。

[app/style.css:72](https://github.com/tett23/aleph/blob/4e3239b912032b700d40abd8578b66d4e796d717/app/style.css#L72) の `.iconbtn` は `width: 28px; height: 26px` の固定幅を持つアイコン用クラスである。
しかし [app/preview/mount.ts:476](https://github.com/tett23/aleph/blob/4e3239b912032b700d40abd8578b66d4e796d717/app/preview/mount.ts#L476) の「分版」ボタンは `<span class="iconbtn" data-act="proof">分版</span>` として `.iconbtn` を使っているため、幅 28px の中で「分」「版」と縦に折り返される。
なお、アプリ内のほかの `.iconbtn` 要素はすべて SVG アイコンのみを内包している。

[app/style.css:184](https://github.com/tett23/aleph/blob/4e3239b912032b700d40abd8578b66d4e796d717/app/style.css#L184) の `.seg span`、[app/style.css:1201](https://github.com/tett23/aleph/blob/4e3239b912032b700d40abd8578b66d4e796d717/app/style.css#L1201) の `.book-controls button`、[app/style.css:659](https://github.com/tett23/aleph/blob/4e3239b912032b700d40abd8578b66d4e796d717/app/style.css#L659) の `.phead small`、および [app/preview/copy.ts:4](https://github.com/tett23/aleph/blob/4e3239b912032b700d40abd8578b66d4e796d717/app/preview/copy.ts#L4) の「本文をコピー」ボタン（`.btn.small`）には `white-space: nowrap` が指定されていない。
また、`.pname` には幅の制限や省略の規則がない。
そのため、幅 300px 前後の分割表示では「第三章」「本文」「ページ」「更新できませんでした」「見開き」などの短い文字列が 1 から 2 文字ごとに縦折り返しされ、固定高さ 32px のヘッダーからはみ出して重なる。

同様の崩れは右サイドバーのスタイルパネルでも起きる。
[app/style.css:313](https://github.com/tett23/aleph/blob/4e3239b912032b700d40abd8578b66d4e796d717/app/style.css#L313) の `.right-sidebar` は `width: 290px` であり、[app/stylepanel.ts:126-127](https://github.com/tett23/aleph/blob/4e3239b912032b700d40abd8578b66d4e796d717/app/stylepanel.ts#L126-L127) の `.style-keys` テーブルには 5 列（「」、指定値、継承元、解決値、既定に戻すボタン）が並ぶ。
[app/style.css:1224-1226](https://github.com/tett23/aleph/blob/4e3239b912032b700d40abd8578b66d4e796d717/app/style.css#L1224-L1226) は `.style-keys input` を `width: 6em` にしているため、残りの幅が圧迫されて列見出しの「継承元」や「既定に戻す」ボタン（`.btn`）が文字単位で縦に折り返される。

## 実装すること

### プレビューヘッダーの折り返し対応

[app/style.css](https://github.com/tett23/aleph/blob/4e3239b912032b700d40abd8578b66d4e796d717/app/style.css) の `.editor-area .phead`（`.preview-tab .phead`）と `.pwin .phead` の高さを固定 `height` から `min-height`（32px と 34px）と `height: auto` に改める。
あわせて `flex-wrap: wrap` と上下の余白（`padding-block: 4px` 相当）を設定し、狭い幅でコントロール群が複数行に折り返されても行どうしや `.pbody` と重ならないようにする。
既存のスペーサー `.sp` は幅が足りない行で負に縮まないよう `min-width: 0` とする。

### ボタンと短いラベルの縦割れ防止

[app/preview/mount.ts:476](https://github.com/tett23/aleph/blob/4e3239b912032b700d40abd8578b66d4e796d717/app/preview/mount.ts#L476) の「分版」ボタンから `.iconbtn` を外し、テキストボタン用のクラス（`.btn.small` または専用の `.phead-btn` クラス）とスタイルへ切り替える。
その上で、プレビューヘッダー内のテキストボタンと短いラベル（`分版`、`.seg span`、`.book-controls button`、`.phead small`、`.copy-text`、`.pwin .phead > span:first-child`）に `white-space: nowrap` と `flex: none`（必要に応じて `.seg` 自体にも `flex: none`）を指定し、要素内部での文字の縦折り返しを防ぐ。
長い状態文になり得る `.book-status` やエラー文には、単語や文字単位の極端な縦割れを避けつつ折り返しまたは省略を許す。

### シート名と状態文の省略制御

`.pname` に `min-width: 0`、`overflow: hidden`、`text-overflow: ellipsis`、`white-space: nowrap`、および適切な最大幅または `flex: 0 1 auto` を設定し、シート名が狭い幅でも他のコントロールを押し潰さず、縦にも割れないようにする。
`[data-preview-status]` の短い状態文（「組んでいます…」「更新できませんでした」など）は `white-space: nowrap` を保ちつつ、極端に狭い幅では `overflow: hidden; text-overflow: ellipsis; max-width: 100%` で枠からはみ出さないようにする。

### スタイルパネルの列崩れ防止

[app/style.css](https://github.com/tett23/aleph/blob/4e3239b912032b700d40abd8578b66d4e796d717/app/style.css) の `.stylepanel .style-keys` について、列見出し（`th`）と「既定に戻す」ボタン（`.btn`）に `white-space: nowrap` を設定する。
入力欄（`.stylepanel .style-keys input`）の幅（現行 `6em`）を `4.5em` から `5em` 程度に抑えるか、テーブルの親（`.sec`）に `overflow-x: auto` を設けて、290px 幅の右サイドバーでも「指定値」「継承元」「解決値」や「既定に戻す」が縦に割れないようにする。

## 実装しないこと

- プレビューヘッダーの操作項目を折りたたみメニュー（ハンバーガーメニュー等）へ隠すこと。どの幅でも既存の操作へ直接触れられる状態を保つ。
- ツールバー（`.toolbar`）や左サイドバー（`.sidebar`）のレイアウト規則を変更すること。ツールバーは [ADR 0199](0199-customize-the-toolbar-and-context-menus.md) で幅の割り当てが定まっているため対象外とする。

## 不変条件

- I1: プレビューヘッダー（`.editor-area .phead` と `.pwin .phead`）の有効高さは、子要素が複数行に折り返されたときも全行と上下パディングを収容し、子要素どうしおよび `.pbody` と重ならない。
- I2: プレビューヘッダー内のテキストボタンと短いラベル（「分版」、`.seg span`、`.book-controls button`、`.copy-text`、`[data-preview-status]`、別ウィンドウのモード見出し）は、ペイン幅が 300px 以下になっても要素内で複数行に折り返されない。
- I3: シート名（`.pname`）は、ペイン幅が 300px 以下のときも 1 行に収まり、他のヘッダー要素の境界をはみ出さず重ならない。
- I4: 右サイドバーのスタイルパネル（`.stylepanel .style-keys`、幅 290px）の列見出し（「指定値」「継承元」「解決値」）と「既定に戻す」ボタンは、各要素内で複数行に折り返されない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 幅 300px の分割ページプレビューヘッダー（長いシート名と「分版」ボタンを含む） | ヘッダーは複数行に折り返され、どのボタンも 1 行に収まり重ならない | I1, I2, I3 |
| 幅 280px の別ウィンドウページプレビューヘッダー | 「ページ」「単ページ」「見開き」「ノドの警告」が縦割れせず、行が重ならない | I1, I2 |
| 幅 300px の本文プレビューヘッダー（「本文をコピー」ボタン付き） | シート名は省略され、「本文」「ページ」「本文をコピー」が 1 行を保つ | I1, I2, I3 |
| 幅 290px の右サイドバーに表示された `.style-keys`（指定値あり） | 「継承元」見出しと「既定に戻す」ボタンが 1 行の高さに収まる | I4 |

## 受けいれ条件

- A1: 開発版の Aleph で左右分割し、プレビューペインの幅を 300px 前後まで狭めた状態で、`.gm` の本文プレビューとページプレビューの両方を開き、シート名、切り替えボタン、状態文、「単ページ」「見開き」「ノドの警告」「分版」ボタンが縦割れや重なりなく表示して操作できることを確かめる。
- A2: 同じ狭い状態で右サイドバーのスタイルパネルを開き、文字サイズ等の表の列見出し（「継承元」など）と「既定に戻す」ボタンが縦割れせず読めることを確かめる。

## テスト設計

- `I1` から `I4` について、`app/fixtures/` に狭いペイン幅（300px と 280px）のプレビューヘッダーおよび幅 290px の `.stylepanel` を描画するチェックページを追加し、各要素の `getBoundingClientRect()` と `getComputedStyle()`（`whiteSpace`、`height`、行ボックスの重なりがないこと、親領域からの意図しないはみ出しがないこと）を `ADR 0283 I1: ...` から `ADR 0283 I4: ...` の名前で検証する。
- `A1` と `A2` は、macOS の開発版 Aleph を起動して実際の分割プレビュー、別ウィンドウプレビュー、および右サイドバーのスクリーンショットを撮り、結果を `docs/audits/` に記録する。

## トレードオフ

狭い幅でコントロールを折り返さずに 1 行へ押し込むと、メニュー化や水平スクロールが必要になり、よく使う「見開き」「ノドの警告」「分版」へ一手で触れにくくなる。
`flex-wrap: wrap` でヘッダー自体の高さを可変にすれば、狭いペインで縦の空間をわずかに使う代わりに、すべての操作項目を隠さず読みやすい形で保てる。

## 参考文献

- [ADR 0010: プレビュー](0010-previews.md)
- [ADR 0199: ツールバーとコンテキストメニューを利用者が変えられるようにする](0199-customize-the-toolbar-and-context-menus.md)
- [ADR 0243: 本組プレビューで版と印刷条件を選ぶ](0243-soft-proof-controls.md)
- [ADR 0254: スタイルパネルで禁則とフレームの続きを編集する](0254-style-panel.md)
- [ADR 0271: ページプレビューに見開きとノドの警告を出す](0271-show-facing-pages-and-gutter-warnings.md)
