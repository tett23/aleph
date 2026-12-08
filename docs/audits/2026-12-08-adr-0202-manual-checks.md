# [ADR 0202](../adr/0202-pick-a-toolbar-candidate-on-mousedown.md) A1 と A2 の手の確かめ (2026-12-08)

## 対象と環境

この記録は、[ADR 0202](../adr/0202-pick-a-toolbar-candidate-on-mousedown.md) の受けいれ条件 A1 と A2 を、手で確かめた結果である。
[ADR 0202](../adr/0202-pick-a-toolbar-candidate-on-mousedown.md) は、設定の「ツールバーとメニュー」の「追加」の候補を、主ボタンを押し下げたときにも足すと決めた。
直す前の振る舞いは、[2026-12-08-adr-0198-0199-manual-checks-2.md](2026-12-08-adr-0198-0199-manual-checks-2.md) に記録した (検索欄に文字を入れた直後に候補の行を一度押しても、足されなかった)。

環境は次のとおりである。

- macOS は 27.0 である。
- main のコミット `13b2722` ([ADR 0202](../adr/0202-pick-a-toolbar-candidate-on-mousedown.md) の実装をマージしたもの) から作ったデバッグ版を使った。
- ワークスペースとライブラリには、前の記録と同じ使い捨てのフォルダを使った。
- 書き手の `config.json` は、確かめの前に控えた。確かめのあいだは、ワークスペースとライブラリを使い捨てのフォルダに向け、`toolbar` と `contextMenus` を消し、`editorRenderer` を `canvas` にした。確かめの後に控えを戻し、戻した後の `config.json` の SHA-1 が控えと同じ `9658004948c7ad3a8441f08a78ad83518e8ade78` であることを確かめた。
- 画面は、Claude Code の computer use の道具で見て、操作した。押下と入力は、画面全体を操作する道具で行った。直す前に足されなかった押下を再現したのも、この道具である。
- 実際のマウスでは確かめていない。

## 結果のまとめ

| 受けいれ条件 | 結果 |
| --- | --- |
| A1 | 通った |
| A2 | 通った |

## A1

`toolbar` と `contextMenus` の無い `config.json` で、アプリを開いた。

- 設定の「ツールバーとメニュー」を開き、「本文のメニュー」の「追加」を押すと、コマンドを探す欄と候補の一覧が出た。
- 欄に「bookmark」と入れると、候補が「カーソルの行をブックマーク」(`bookmark.toggle`)、「サイドバー：ブックマーク」(`view.sidebar.bookmarks`)、「シートをブックマーク」(`bookmark.toggleSheet`) の三つに絞られた。
- 入れた 0.5 秒後に、「カーソルの行をブックマーク」の行を一度押した。
  候補の一覧が閉じ、「本文のメニュー」の一覧に「カーソルの行をブックマーク」(`bookmark.toggle`) が一つだけ足された。
- このとき、`config.json` の `contextMenus` は `{"editor":["bookmark.toggle"]}` で、`toolbar` は無かった。
  ほかの一覧は変わらなかった。

## A2

A1 の続きで確かめた。

- 足した項目を「外す」で除き、「追加」を押した。
  欄に何も入れずに、先頭の候補「1 番目のタブ」(`view.tab1`) の行を一度押すと、「本文のメニュー」に足された。
- その項目を「外す」で除き、「追加」を押して欄に「bookmark」と入れ、Return を押した。
  先頭の候補「カーソルの行をブックマーク」(`bookmark.toggle`) が足された。
- 「ツールバー」の一覧で、「ビルド」の行を「プレビュー」の行の上へドラッグした。
  一覧は「サイドバー」「縦と横」「タイトル」「ビルド」「プレビュー」「ほかの操作」「右サイドバー」の順になった。
- このとき、`config.json` の `toolbar` は `["toolbar.sidebar","toolbar.orientation","toolbar.title","toolbar.build","toolbar.preview","toolbar.moreActions","toolbar.rightSidebar"]` で、`contextMenus` は `{"editor":["bookmark.toggle"]}` だった。
