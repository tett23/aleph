# ADR 0291: すべての UI パーツをスタイルし WCAG 2.2 SC 2.5.8 以上のサイズを保つ

Status: accepted-pending

## 文脈

Aleph の画面には、OS や WebView の既定外観のまま表示される無加工の標準 HTML コントロールと、小さすぎて押しにくい操作部品が混在している。
既定外観の `<button>`、`<select>`、`<input>` は配色テーマや前後の入力欄と調和せず、WebKit の既定サイズで描画されると高さや幅が不足する。
さらに、ネイティブの `<select>` は開いたときのポップアップメニュー本体も OS が既定外観で描画するため、トリガー部分だけを CSS で整えても無加工の標準 UI が残る。
そのため、すべての UI パーツに Aleph 共通のスタイルを適用し、ネイティブ `<select>` をスタイル済みのカスタム選択メニューへ置き換え、WCAG 2.2 SC 2.5.8（Target Size (Minimum)）を満たす最小寸法を設計規約として定める必要がある。

## 調査した事項

`145a037` 時点で、`app/` 配下の UI コントロール定義とスタイルシートを調査した。

### 無加工の標準 HTML コントロール

[app/style.css:63](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/style.css#L63) は `button { font: inherit; color: inherit; }` のみを指定しており、`appearance`、枠線、背景、最小高さをリセットしていない。
[app/style.css:75](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/style.css#L75) は `.field` クラス付きの入力欄を定義し、[ADR 0141](0141-size-settings-selects.md) に基づく [app/style.css:417-429](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/style.css#L417-L429) は設定ダイアログ内の `.msec .item > select.field` に限って `appearance: none` と矢印の描画を適用している。
同様に、[app/library-view.css:38-49](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/library-view.css#L38-L49) は `.resource-library` 配下のみを対象としている。
一方、Aleph にはポップアップメニュー用の共通クラス `.menu`（[app/style.css:107-118](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/style.css#L107-L118)）が存在するが、選択肢を開くコントロールにはネイティブ `<select>` が使われ続けている。

その結果、以下の箇所で無加工または部分的にしかスタイルされていない標準コントロールが残っている。

- 分版プレビュー（[app/preview/proof/view.ts:94, 144-146, 171-197, 240](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/preview/proof/view.ts#L94)）では、`.proof-side` 自体の CSS 定義が存在せず、クラスを持たない `<button>`、`<select data-act="space">`、`<input type="number">`、`<input type="checkbox">`、`<input type="range">` が無加工で配置されている。
- ページプレビューの見開き操作（[app/preview/book.ts:48-57](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/preview/book.ts#L48-L57) と [app/style.css:1203-1215](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/style.css#L1203-L1215)）では、`<select data-book-binding>` に `appearance: none` と矢印の指定がなく、ポップアップもネイティブ描画である。
- スタイルパネル（[app/stylepanel.ts:148-149, 169-170, 195-196](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/stylepanel.ts#L148-L149)）では、`<select>`、`<input type="radio">`、`<input type="checkbox">` に `.field` や共通スタイルが付いていない。
- 設定ダイアログ、アシスタント、検索、診断、ライブラリ、検査パネル（`app/assistant/models.ts:74-75`、`app/assistant/mount.ts:290`、`app/searchpanel.ts:49, 75, 169`、`app/diag/mount.ts:52`、`app/keybind.ts:212`、`app/fontpanel.ts:111, 137, 140, 142`、`app/visual-regression-view.ts:27, 30, 33-35`、`app/library-view.ts:112, 133, 353`、`app/library-ktav.ts:296, 374`、`app/library-ktav-type-controls.ts:245, 253-254, 257`、`app/library-ktav-compose.ts:94, 96, 103`、`app/library-ktav-emoji-preview.ts:6`、`app/library-templates.ts:28, 46`、`app/ed/panels.ts:83`、`app/attach.ts:201`、`app/fontpermission.ts:22, 24`、`app/preview/epub.ts:115`）でも、ネイティブの `<select>`、無加工の `<input type="checkbox">`、`<input type="range">`、またはクラスなしの `<button>` が使われている。

### WCAG 2.2 SC 2.5.8 未満のサイズと極小の UI

WCAG 2.2 SC 2.5.8 は、ポインター入力のターゲットサイズを少なくとも 24×24 CSS px と定めている。
しかし、現行のスタイルシートとコントロールには 24×24 CSS px を下回る要素が存在する。

- ネイティブの `<input type="checkbox">` と `<input type="radio">` は WebKit の既定値では約 13 から 16 CSS px で描画され、親の `<label>` に最小高さの指定がない箇所ではターゲット高さが 24 CSS px に届かない。
- 設定ダイアログのスイッチ（[app/style.css:440](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/style.css#L440) の `.toggle`）は `width: 34px; height: 20px` であり、高さが 24 CSS px 未満である。
- エディタの行挿入ボタン（[app/style.css:589](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/style.css#L589) の `.insline .insplus`）は `width: 18px; height: 18px` である。
- 小型ボタン（[app/style.css:793](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/style.css#L793) の `.btn.small` と [app/style.css:481](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/style.css#L481) の `.bottom-panel .btn.small`）および `.book-controls` の操作部品（[app/style.css:1204-1211](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/style.css#L1204-L1211)）、`.seg span`（[app/style.css:184](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/style.css#L184)）には `min-height: 24px` の指定がなく、行高 1.5 と `padding: 0`〜`2px` により高さが 17 から 22 CSS px に留まる。
- UI テキストには `font-size: 9px`（[app/style.css:832](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/style.css#L832) の `.tab .dirty`）や `10px`（[app/style.css:182](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/style.css#L182) の `.toolbar .devmark`、[app/style.css:633](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/style.css#L633) の `.variant-note`）が存在する。

## 実装すること

### 標準 HTML コントロールの無加工使用とネイティブ `<select>` の禁止

Aleph の本番 UI（`app/` 配下の製品コードおよび製品部品を検証するチェックページ）では、OS や WebView の既定外観のままの無加工な `<button>`、`<input>`（`text`、`search`、`number`、`password`、`checkbox`、`radio`、`range`）、`<textarea>`、およびネイティブ `<select>` を配置してはならない。
すべての操作要素は、[app/style.css](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/style.css) の共通ベーススタイルまたはコンポーネント固有のスタイルクラスにより、`appearance: none`、テーマ変数（`--bg`、`--bg-2`、`--bg-3`、`--border`、`--text`、`--text-2`、`--accent`）、状態スタイル（`:hover`、`:focus-visible`、`:disabled`、`[aria-pressed="true"]`）を明示的に持つ。

具体的には、以下の共通ルールと部品を [app/style.css](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/style.css) および `app/ui/` に整備する。

- **ボタン（`button`、`.btn`、`.iconbtn`）**: `appearance: none` と枠線、背景、角丸、ホバー、フォーカスリング、無効状態を共通化する。すべての操作ボタンは `type="button"` または `type="submit"` を明示し、`.btn` 等の適切なクラスを付与する。
- **カスタム選択メニュー（ネイティブ `<select>` の置換）**: 選択肢を開く UI にはネイティブ `<select>` を使わず、スタイル済みのトリガーボタン（`type="button"`、`aria-haspopup="listbox"`、`aria-expanded`）と、`role="listbox"` および `role="option"` を持つスタイル済みポップアップメニュー（[app/style.css:107-118](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/style.css#L107-L118) の `.menu` と同等のテーマ配色）の組み合わせを用いる。トリガーには右端の矢印インジケータを備え、ポップアップ内は上下矢印キー、Enter または Space、Escape、および画面端での位置補正に対応する。なお、設定項目については [ADR 0141](0141-size-settings-selects.md) が定めた高さ 24 CSS px と最小幅 120 CSS px の寸法を引き継ぐ。
- **テキスト入力と数値入力（`input.field`、`textarea.field`、`<input type="number">` 等）**: 枠線、背景、文字色、パディング、フォーカススタイルを共通化する。
- **チェックボックスとラジオボタン（`<input type="checkbox">`、`<input type="radio">`）**: `appearance: none` を用いてテーマ変数に沿った枠、チェック記号または選択ドット、無効状態を CSS で描画する。ただし、[app/md.ts:101](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/md.ts#L101) のような読み取り専用のタスクリストも同一のテーマ配色に従わせる。
- **スライダー（`<input type="range">`）**: `appearance: none` を適用し、トラック（`::-webkit-slider-runnable-track` 等）とつまみ（`::-webkit-slider-thumb` 等）を `--border`、`--bg-3`、`--accent` で描画する。

### WCAG 2.2 SC 2.5.8 以上のターゲットサイズと最小文字サイズ

すべての対話的 UI 要素（ボタン、カスタム選択メニューのトリガーおよび各項目 `[role="option"]`、入力欄、チェックボックス、ラジオボタン、トグルスイッチ、スライダーのつまみ、タブの閉じるボタン等）は、WCAG 2.2 SC 2.5.8 に従い、ターゲットサイズ（または `<label>` を含むヒット領域）の幅と高さをそれぞれ 24 CSS px 以上とする。
チェックボックスやラジオボタンの視覚的な箱が 16 CSS px 前後である場合も、要素自体または一体化した `<label>` のヒット領域が `min-width: 24px; min-height: 24px` を満たすようにする。
あわせて、UI の可読性を損なわないよう、操作ラベル、説明文、補助注記（`.variant-note` 等）のフォントサイズは 11 CSS px 以上を基本とする。

### 既存の不適合箇所の是正

新しく追加する UI に加えて、調査で確認した既存の不適合箇所を是正する。

- [app/preview/proof/view.ts](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/preview/proof/view.ts) の `.proof-side` にスタイルを定義し、ボタン（`.btn`）、ページ番号と上限の入力（`.field`）、表示色空間の選択メニュー（ネイティブ `<select>` からの置換）、各版と表示オプションのチェックボックス、光源のレンジスライダーをすべて共通スタイルと 24×24 CSS px 以上のターゲットサイズに揃える。
- [app/preview/book.ts](https://github.com/tett23/aleph/blob/145a037ab6fcdf37644479397c20e053aa0bfa0e/app/preview/book.ts) と `.book-controls` のボタンと数値入力に `appearance: none` と `min-height: 24px` を適用し、綴じ方向 `<select data-book-binding>` をカスタム選択メニューへ置き換える。
- `.toggle`（高さ 20px → 24px 以上、または 24px 以上のヒット領域）、`.insline .insplus`（18×18px → 24×24px 以上のヒット領域）、`.btn.small`、`.seg span` の最小高さと最小幅を 24 CSS px 以上に引き上げる。
- `app/stylepanel.ts`、設定ダイアログ（`.msec`）、`app/assistant/models.ts`、`app/assistant/mount.ts`、`app/searchpanel.ts`、`app/diag/mount.ts`、`app/keybind.ts`、`app/fontpanel.ts`、`app/visual-regression-view.ts`、`app/library-view.ts`、`app/library-ktav.ts`、`app/library-ktav-type-controls.ts`、`app/library-ktav-compose.ts`、`app/library-ktav-emoji-preview.ts`、`app/library-templates.ts`、`app/ed/panels.ts`、`app/attach.ts`、`app/fontpermission.ts`、`app/preview/epub.ts` にあるネイティブ `<select>` をカスタム選択メニューへ置き換え、他のコントロールにも共通スタイルと最小サイズを適用する。

## 実装しないこと

- テキスト本文中のインラインリンク（WCAG 2.2 SC 2.5.8 の Inline 例外に該当する文章中のリンク）に対して 24×24 CSS px の最小高さや余白を強制すること。
- 開発用の独立した試作ページ（`app/editor/prototype-engine/demo.html` など、製品 UI に組み込まれない検証用 HTML）の全面刷新。

## 不変条件

- I1: 本番 UI を構成する DOM 内にネイティブ `<select>` 要素は存在せず、すべての対話的コントロール要素（`<button>`、`<input>`、`<textarea>`、`.btn`、`.iconbtn`、`.toggle`、`.seg span`、およびカスタム選択メニューのトリガーと `[role="listbox"]`）は `appearance: none`（該当するフォーム要素）と Aleph の背景色と枠線のスタイルを持つ。
- I2: すべての有効な対話的 UI 要素（カスタム選択メニューのトリガーと各 `[role="option"]` を含み、文章中のインラインリンクを除く）のポインターヒット領域（要素自身、または `for` もしくは包含関係で結び付いた `<label>` の `getBoundingClientRect()`）は、幅 24 CSS px 以上かつ高さ 24 CSS px 以上である。
- I3: すべてのフォームコントロール、ボタン、およびカスタム選択メニュー（閉じたトリガーと開いた `[role="listbox"]` の双方）は、`body.theme-dark` を含むライトとダークの両テーマでテーマ変数由来の前景色、背景色、境界線色を持ち、`:focus-visible` で視認可能なフォーカス表示を出す。
- I4: 操作ラベルおよび UI 補助テキスト（バッジや符号のみの装飾を除く）の算出 `font-size` は 11 CSS px 以上である。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 分版プレビュー（`.proof-side`）を表示した状態 | ボタン、表示色空間のカスタム選択メニュー、数値入力、チェックボックス、スライダーすべてがネイティブ描画を含まず、ターゲット領域が 24×24 CSS px 以上になる | I1, I2, I3 |
| ページプレビューの見開きとノド警告（`.book-controls`）を表示した状態 | 「単ページ」「見開き」「綴じ方向」のカスタム選択メニュー、「ノドの警告」「幅」入力の高さが 24 CSS px 以上になり、開いたメニューもテーマ色で描画される | I1, I2, I3 |
| 設定ダイアログの `.toggle` とエディタの `.insline .insplus` | 視覚要素またはヒット領域の幅と高さがともに 24 CSS px 以上になる | I2 |
| `body.theme-dark` を切り替えた状態の各種コントロールと選択ポップアップ | 全コントロールと開いた `[role="listbox"]` の前景色、背景色、境界線がダークテーマ変数に追従し、OS 既定の白背景や黒文字が残らない | I1, I3 |
| 既存の小型ボタン（`.btn.small`）と補助注記（`.variant-note`） | `.btn.small` は高さ 24 CSS px 以上、補助注記は `font-size` 11 CSS px 以上になる | I2, I4 |

## 受けいれ条件

- A1: 自動の DOM とスタイルの検査（または Playwright による実測テスト）で、主要画面（設定ダイアログ、分版プレビュー、ページプレビュー、スタイルパネル、ライブラリ、検索パネル）にネイティブ `<select>` が存在せず、すべての対話的コントロールが `I1` から `I4` を満たすことを確かめる。
- A2: macOS の開発版 Aleph でライトテーマとダークテーマを切り替え、分版プレビュー（`.proof-side`）、ページプレビューの `.book-controls`、設定ダイアログ、スタイルパネルを開き、選択メニューを開いた状態を含めて無加工の標準 HTML コントロールが残っていないことと、極小で押しにくい部品がないことを目視で確かめる。

## テスト設計

- `I1` から `I4`（および `A1`）を検証するため、主要 UI コンポーネント（`proof/view.ts`、`book.ts`、`stylepanel.ts`、設定ダイアログ等）を描画し、ネイティブ `<select>` の不在、`getComputedStyle()`、`getBoundingClientRect()`、およびカスタム選択メニューの開閉とキーボード操作を `ADR 0291 I1: ...` から `ADR 0291 I4: ...` の名前で検証する。
- 静的検査またはチェックページ（`app/fixtures/`）により、`app/` 内の新規および既存の製品 UI にネイティブ `<select>` や無加工の `<button>`、`<input>` が残っていないことを検査する。
- `A2` は macOS の開発版 Aleph でライトとダークの両テーマのスクリーンショット（選択メニューを開いた状態を含む）を撮り、確認結果を `docs/audits/` に記録する。

## トレードオフ

すべての標準 HTML コントロールに `appearance: none` と最小ターゲットサイズ 24×24 CSS px を課し、さらにネイティブ `<select>` をカスタム選択メニューへ置き換えると、単なる HTML 要素の追加に比べて DOM 部品とキーボード操作の実装およびテストが増える。
しかし、ネイティブ `<select>` のポップアップを含む既定外観の混在と極小コントロールを許すと、テーマ対応の破綻とポインター操作性の低下が継続的に発生するため、共通のカスタム部品と最小寸法を設計規約として固定する方が長期的な保守性と操作品質に優れる。

## 参考文献

- [WCAG 2.2 Understanding SC 2.5.8: Target Size (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)
- [ADR 0141: 設定のセレクトの枠を数値入力と同じ高さにする](0141-size-settings-selects.md)
- [ADR 0243: 本組プレビューで版と印刷条件を選ぶ](0243-soft-proof-controls.md)
- [ADR 0271: ページプレビューに見開きとノドの警告を出す](0271-show-facing-pages-and-gutter-warnings.md)
- [ADR 0283: 狭いペイン幅でもプレビューヘッダーとサイドバーの操作表示を読みやすく保つ](0283-keep-narrow-pane-controls-readable.md)
