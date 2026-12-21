# ADR 0321: プレビューのヘッダーを、横にスクロールする 2 段に分ける

Status: accepted-pending

## 文脈

[ADR 0283](0283-keep-narrow-pane-controls-readable.md) は、狭いペインでプレビューのヘッダーの子要素を折り返し、ヘッダーの高さを全行に合わせて伸ばすと決めた（[ADR 0283](0283-keep-narrow-pane-controls-readable.md) I1）。
ページのプレビューでは「単ページ」「見開き」「製本 3D」と「ノドの警告」を切り替えるたびにボタンの数が変わり、折り返しの位置が動いて、ヘッダーの行数と押そうとしたボタンの位置が変わった。

PR #564、#566、#570 は、ページ、本文、出力形式のヘッダーを `phead-stacked` の 2 段（`.phead-primary` と `.phead-secondary`）に分け、各段を折り返さず横にスクロールさせ、ページのヘッダーからシート名（`.pname`）を外した（[app/preview/mount.ts](https://github.com/tett23/aleph/blob/782d8baa/app/preview/mount.ts)、[app/style.css](https://github.com/tett23/aleph/blob/782d8baa/app/style.css)）。
これは [ADR 0283](0283-keep-narrow-pane-controls-readable.md) I1 の折り返しと、ページのヘッダーでの I3 の前提を変えるが、ADR が無い。
本 ADR はその決定を記録する。

## 調査した事項

- PR #564 は `.book-controls` を全体で `flex-wrap: nowrap` にしたため、2 段にしていない別ウィンドウのヘッダー（[app/preview/window.ts](https://github.com/tett23/aleph/blob/782d8baa/app/preview/window.ts)）で、本のボタンがヘッダーからはみ出した。WKWebView の `app/fixtures/preview-narrow-head.ts` は `case1: child book-controls overflows phead` で失敗した（main の CI の checks-macos、https://github.com/tett23/aleph/actions/runs/50584219336 ）。修正の PR は `nowrap` を `.phead-row` の中に限った。
- `preview-narrow-head.ts` は平らなヘッダーだけを組み、2 段のヘッダーは確かめていない。

## 実装すること

- ページ、本文、出力形式のプレビュー（エディタの右のペイン）のヘッダーは、1 段目に表示の切り替え、状態文、組みなおしと別ウィンドウのボタンを、2 段目に形式ごとの操作を置く。各段は折り返さず、幅が足りないときは段の中で横にスクロールする。
- ページのヘッダーにはシート名を出さない。シート名はエディタのタブで分かる。
- 別ウィンドウのヘッダーは平らなままとし、[ADR 0283](0283-keep-narrow-pane-controls-readable.md) I1 の折り返しを保つ。
- [ADR 0283](0283-keep-narrow-pane-controls-readable.md) のステータスを、I1 と I3 のうちエディタの右のペインのヘッダーの部分をこの ADR で置き換える `superseded` にする。
- `app/fixtures/preview-narrow-head.ts` に 2 段のヘッダーの場合を足す。
- 仕様書のプレビューの節に、2 段のヘッダーを書く。

## 実装しないこと

- 別ウィンドウのヘッダーを 2 段にすること。
- 2 段目の操作をメニューに畳むこと。

## 不変条件

- I1: 2 段のヘッダーの各段の高さは、表示の切り替え（単ページ、見開き、製本 3D、ノドの警告）の前後で変わらない。
- I2: 2 段のヘッダーの子要素は、段の中で互いに重ならず、幅が足りないときは段の横スクロールで全部に届く。
- I3: 平らなヘッダー（別ウィンドウ）は [ADR 0283](0283-keep-narrow-pane-controls-readable.md) I1 のとおり折り返し、子要素はヘッダーからはみ出さない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 幅 300px、単ページから見開きへ切り替え | 2 段の高さが変わらない | I1 |
| 幅 300px、ノドの警告をオン | 2 段の高さが変わらず、幅の入力欄まで横スクロールで届く | I1, I2 |
| 幅 1200px | 横スクロールが出ない | I2 |
| 別ウィンドウ、幅 280px | 本のボタンが折り返し、ヘッダーに収まる | I3 |

## 受けいれ条件

- A1: macOS の Aleph でプレビューのペインを 300px 前後に狭め、ページのプレビューで単ページ、見開き、製本 3D、ノドの警告を切り替え、ヘッダーの段の数と高さが変わらず、すべての操作に届くことを確かめる。

## テスト設計

- I1、I2 は `app/fixtures/preview-narrow-head.ts` に 2 段のヘッダーの場合を足し、WKWebView で確かめる（名前は `ADR 0321 I1: …`）。
- I3 は同じフィクスチャの既存の別ウィンドウの場合で確かめる。
- A1 は手で確かめ、結果を PR か `docs/audits/` に記録する。

## トレードオフ

- 狭い幅では 2 段目の操作の一部が横スクロールの先に隠れる。代わりに、切り替えでボタンの位置が動かない。
- ヘッダーが常に 2 段の高さを取り、ページの表示の高さが 1 段分減る。

## 参考文献

- [ADR 0283](0283-keep-narrow-pane-controls-readable.md)
- PR #564: https://github.com/tett23/aleph/pull/564
- PR #566: https://github.com/tett23/aleph/pull/566
- PR #570: https://github.com/tett23/aleph/pull/570
