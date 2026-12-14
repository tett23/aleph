# ADR 0236: 通常エディタを消し、すべてのテキストを Canvas のエディタで編集する

Status: superseded-pending [{"part":"拡張の hover の型","by":["docs/adr/0277-show-definitions-in-symbol-hovers-and-emet-inlay-hints.md"],"kind":"supplement"}]

## 文脈

Aleph には、テキストを編集するエディタが二つある。
一つは、contenteditable で書いた自前のエディタである ([ADR 0019](0019-one-editor-for-both-writing-modes.md))。
仕様書はこれを**通常エディタ**と呼び、設定の画面は「通常」と書く。
もう一つは、Rust と Wasm のエンジンで組み、Canvas に描く**Canvas のエディタ**である ([ADR 0126](0126-canvas-editor-dev-trial.md)、[ADR 0139](0139-offer-canvas-editor-in-production.md))。
書き手は、設定の「エディタの描画方式」で二つを切り替える。

[ADR 0139](0139-offer-canvas-editor-in-production.md) の後、Canvas のエディタには多くの機能が加わった。
キーの割り当て ([ADR 0182](0182-macos-text-editing-keys-in-the-canvas-editor.md))、差分の溝 ([ADR 0195](0195-draw-the-canvas-gutter-in-the-canvas.md))、読み上げとキーボードのホバー ([ADR 0197](0197-canvas-editor-accessibility.md)) が入った。
panini ([ADR 0227](0227-run-panini-in-the-canvas-editor-and-reload-it.md)、[ADR 0235](0235-show-the-dependency-structure-of-panini-p02005-in-the-hover.md))、文章の検査 ([ADR 0228](0228-proofread-in-the-canvas-editor.md))、和文の組み ([ADR 0229](0229-apply-composition-settings-in-the-canvas-editor.md)) も入った。
LSP の診断と整形 ([ADR 0230](0230-show-lsp-diagnostics-and-format-on-save-in-the-canvas-editor.md))、Wiki リンク ([ADR 0231](0231-check-and-follow-wiki-links-in-the-canvas-editor.md))、画像の貼り付け ([ADR 0232](0232-paste-images-in-the-canvas-editor.md)、[ADR 0233](0233-tell-when-a-pasted-image-cannot-be-inserted.md)) も入った。
その間、新しい機能の ADR は、二つのエディタの両方に同じ振る舞いを書いてきた。
二つを並べて保つ手間は、機能を足すたびに倍になる。

メンテナーは、Canvas のエディタに統一してよい段に来たと判断した。
この ADR は、通常エディタを消し、Aleph が開くテキストをすべて Canvas のエディタで編集することを決める。
ただし、今の Canvas のエディタは、Aleph が開くテキストの一部しか受け持たず、通常エディタにだけある機能もある。
そのため、この ADR は、Canvas のエディタに足すものと、消すものを一つの決定として書く。

以下で**編集の窓口**は、エディタの外のモジュールが、開いているシートの本文を読み、書き換えるために使う、エディタの型 `Editor` のメンバーをいう (「実装すること」の 1 で定める)。

## 調査した事項

以下は、Aleph の main の [bfb9ba7](https://github.com/tett23/aleph/commit/bfb9ba7f0aa8ee1f3796401157fcaf92e02a59c5) で読んだ。

### どちらのエディタで開くかの決め方

設定の `editorRenderer` は `"legacy"`、`"canvas"`、`null` のどれかで、既定は `null` である ([app/config.ts:31](https://github.com/tett23/aleph/blob/bfb9ba7/app/config.ts#L31)、[81](https://github.com/tett23/aleph/blob/bfb9ba7/app/config.ts#L81)、[143](https://github.com/tett23/aleph/blob/bfb9ba7/app/config.ts#L143))。
`canvasEnabled` は、値が `null` のとき、開発版の起動の印 `VITE_ALEPH_CANVAS_TRIAL=1` に従う ([app/editor/canvas-trial/availability.ts:5-9](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/canvas-trial/availability.ts#L5-L9)、[app/main.ts:227](https://github.com/tett23/aleph/blob/bfb9ba7/app/main.ts#L227))。
仕様書は、描画方式をまだ選んでいない本番版では通常エディタを使うと書く ([docs/specifications.md:264](https://github.com/tett23/aleph/blob/bfb9ba7/docs/specifications.md?plain=1#L264))。

Canvas のエディタは、ビルドに Wasm のエンジンが入っているときだけ使える。
`canvasEngineAvailable` は、ビルドのときの `import.meta.glob` で `engine.wasm` が見つかったかを表す ([app/editor/canvas-trial/host.ts:48](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/canvas-trial/host.ts#L48)、[54](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/canvas-trial/host.ts#L54))。
`app/main.ts` は、これが真のときだけ Canvas のエディタを有効にする ([app/main.ts:228-229](https://github.com/tett23/aleph/blob/bfb9ba7/app/main.ts#L228-L229))。
起動した後にエンジンの読み込みに失敗したときは、エディタの場所に「Canvas エディタの起動に失敗しました。」と理由を出す ([app/editor/canvas-trial/host.ts:670-671](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/canvas-trial/host.ts#L670-L671))。
開発版の起動の印は、Canvas のエディタの中の確かめ (`probeTrial`) と、`vite.config.ts` の試験のプロファイルでも読む ([app/editor/canvas-trial/host.ts:51](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/canvas-trial/host.ts#L51)、[669-672](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/canvas-trial/host.ts#L669-L672)、[vite.config.ts:5](https://github.com/tett23/aleph/blob/bfb9ba7/vite.config.ts#L5))。
仕様書は、切り替えを出すのは「本番版と Wasm を含む開発版」と書く ([docs/specifications.md:263](https://github.com/tett23/aleph/blob/bfb9ba7/docs/specifications.md?plain=1#L263))。

Canvas のエディタを選んでも、Canvas で開くのは一部である。
`useCanvasTrial` は、本文を共有の scroller に置かず、種類が gm、md、txt、emet のどれかのときだけ真になる ([app/editor/canvas-trial/availability.ts:11-12](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/canvas-trial/availability.ts#L11-L12)、[app/toolbar.ts:10](https://github.com/tett23/aleph/blob/bfb9ba7/app/toolbar.ts#L10))。
エディタを作る `editorFor` は、これが偽なら通常エディタの `createEditor` を呼ぶ ([app/editor/host.ts:41-50](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/host.ts#L41-L50))。

### Canvas のエディタで開かないもの

次のものは、設定にかかわらず通常エディタで開く。

- toml、csv、tsv、svg、mmd、json、jsonc、json5、jsonl のシート。Aleph がテキストとして開く種類は `TEXT_KINDS` の十三である ([app/workspace.ts:6](https://github.com/tett23/aleph/blob/bfb9ba7/app/workspace.ts#L6))。このうち Canvas で開くのは四つだけである。
- 複数の章を一つのタブに並べたとき。タブに二つ以上のシートがあると、章ごとに見出し (`.mhead`) と本文の節を作り、`editorFor` に共有の scroller を渡す ([app/editor/panes.ts:102-111](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/panes.ts#L102-L111))。この振る舞いは [ADR 0133](0133-switch-editor-renderers-in-development-settings.md) が書いた。
- 別ウィンドウのシート ([ADR 0196](0196-move-sheet-tabs-to-a-separate-window.md))。画像と pdf のほかは、種類も設定も見ずに `createEditor` を呼ぶ ([app/sheet-window.ts:201-236](https://github.com/tett23/aleph/blob/bfb9ba7/app/sheet-window.ts#L201-L236))。別ウィンドウには `ctx` が無く、拡張は LSP のものだけを、LSP を使う種類にだけ渡す ([app/sheet-window.ts:230](https://github.com/tett23/aleph/blob/bfb9ba7/app/sheet-window.ts#L230))。

pdf、画像、プロットは、`ctx.kindViews` の専用のビューで開き、エディタを使わない ([app/editor/host.ts:42-43](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/host.ts#L42-L43))。

Canvas のエディタは、自分の中に `.scroller` を一つ持ち、そのスクロールの位置と大きさをエンジンに渡して組む範囲を決める ([app/editor/canvas-trial/view.ts:55](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/canvas-trial/view.ts#L55)、[158](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/canvas-trial/view.ts#L158))。
色分けは、通常エディタと同じ `languageOf(doc.kind)` を使う ([app/editor/canvas-trial/host.ts:99](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/canvas-trial/host.ts#L99))。
`languageOf` には、gm、emet、md、toml、svg、mmd、json、jsonc、json5、jsonl の言語がある ([app/ed/lang.ts:377](https://github.com/tett23/aleph/blob/bfb9ba7/app/ed/lang.ts#L377))。

### 通常エディタの `edit` に頼る機能

エディタの型 `Editor` は、通常エディタの中身 `TextEditor` を `edit` に入れる ([app/ed/editor.ts:46-62](https://github.com/tett23/aleph/blob/bfb9ba7/app/ed/editor.ts#L46-L62)、[80-82](https://github.com/tett23/aleph/blob/bfb9ba7/app/ed/editor.ts#L80-L82))。
Canvas のエディタの `edit` は `null` である ([app/editor/canvas-trial/host.ts:480](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/canvas-trial/host.ts#L480))。
`edit` を読む箇所は、`app/ed/` と Canvas のエディタの外に、次のものがある。
「Canvas のシートでの振る舞い」の欄は、コードから読んだものである。

| 機能 | 箇所 | Canvas のシートでの振る舞い |
| --- | --- | --- |
| アシスタントの「適用」と、選択の範囲 | [app/assistant/mount.ts:67-69](https://github.com/tett23/aleph/blob/bfb9ba7/app/assistant/mount.ts#L67-L69)、[254-270](https://github.com/tett23/aleph/blob/bfb9ba7/app/assistant/mount.ts#L254-L270)、[367](https://github.com/tett23/aleph/blob/bfb9ba7/app/assistant/mount.ts#L367) | 適用しない |
| エディタへのファイルのドロップ (`dropOnEditor`) | [app/libpanel.ts:163-176](https://github.com/tett23/aleph/blob/bfb9ba7/app/libpanel.ts#L163-L176)、[257](https://github.com/tett23/aleph/blob/bfb9ba7/app/libpanel.ts#L257) | 差し込まない |
| ツリーからの画像のドラッグ | [app/imagedrag.ts:22-40](https://github.com/tett23/aleph/blob/bfb9ba7/app/imagedrag.ts#L22-L40) | 差し込まない |
| ワークスペースの置換を、開いているシートに当てる | [app/searchpanel.ts:130-131](https://github.com/tett23/aleph/blob/bfb9ba7/app/searchpanel.ts#L130-L131) | そのシートを飛ばす |
| ファイルの改名でのリンクの書き換え | [app/lsp/mount.ts:636](https://github.com/tett23/aleph/blob/bfb9ba7/app/lsp/mount.ts#L636) | 「参照元をテキストとして編集できません」を投げる |
| LSP のシンボルの改名 | [app/lsp/mount.ts:435-436](https://github.com/tett23/aleph/blob/bfb9ba7/app/lsp/mount.ts#L435-L436) | 「開いているファイルを編集できません」を投げる |
| Wiki リンクの書き換え | [app/wikilinkmount.ts:284-292](https://github.com/tett23/aleph/blob/bfb9ba7/app/wikilinkmount.ts#L284-L292) | 開いている本文を使わない |
| ツリーでの移動のリンクの書き換え | [app/tree-move-flow.ts:138-150](https://github.com/tett23/aleph/blob/bfb9ba7/app/tree-move-flow.ts#L138-L150) | 書き込みで「開いている参照元を編集できません」を投げる |
| 外での移動の取り込み | [app/outside-move.ts:196-208](https://github.com/tett23/aleph/blob/bfb9ba7/app/outside-move.ts#L196-L208) | 本文を `""` と読み、書き込みで「開いている参照元を編集できません」を投げる |
| 移動の計画 | [app/move-plan.ts:37-38](https://github.com/tett23/aleph/blob/bfb9ba7/app/move-plan.ts#L37-L38) | 開いている本文と、本文の同一性 (`core.doc()`) を使わない |
| manifest の書き換え | [app/ui/tree.ts:531](https://github.com/tett23/aleph/blob/bfb9ba7/app/ui/tree.ts#L531) | 開いているシートに当てない |
| 外での変更の通知の「元に戻す」 | [app/watchmount.ts:147](https://github.com/tett23/aleph/blob/bfb9ba7/app/watchmount.ts#L147) | 何もしない |
| 補完のキーの文脈 | [app/keybind.ts:48](https://github.com/tett23/aleph/blob/bfb9ba7/app/keybind.ts#L48)、[55](https://github.com/tett23/aleph/blob/bfb9ba7/app/keybind.ts#L55)、[248](https://github.com/tett23/aleph/blob/bfb9ba7/app/keybind.ts#L248) | いつも補完が無いものとして扱う |
| パレットのコマンド | [app/palette.ts:135](https://github.com/tett23/aleph/blob/bfb9ba7/app/palette.ts#L135)、[207](https://github.com/tett23/aleph/blob/bfb9ba7/app/palette.ts#L207)、[306-315](https://github.com/tett23/aleph/blob/bfb9ba7/app/palette.ts#L306-L315)、[321](https://github.com/tett23/aleph/blob/bfb9ba7/app/palette.ts#L321) | 「サジェストを閉じる」を出さない。⌘S は `!editor.edit` で Canvas の保存の道を選ぶ。整形は別の道で行う |
| LSP の整形 | [app/lsp/mount.ts:282-299](https://github.com/tett23/aleph/blob/bfb9ba7/app/lsp/mount.ts#L282-L299) | `applySymbolChanges` の道で当てる |
| 書式のツールバー | [app/editor/format-toolbar.ts:38](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/format-toolbar.ts#L38)、[105](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/format-toolbar.ts#L105) | `format` の口を使う |
| 別ウィンドウへの、メインウィンドウでの変更と診断 | [app/sheet-window.ts:264](https://github.com/tett23/aleph/blob/bfb9ba7/app/sheet-window.ts#L264)、[288-292](https://github.com/tett23/aleph/blob/bfb9ba7/app/sheet-window.ts#L288-L292) | 当てない |
| 拡張の中で、自分のシートを探す | [app/wikilinkmount.ts:198](https://github.com/tett23/aleph/blob/bfb9ba7/app/wikilinkmount.ts#L198)、[app/pasteimagemount.ts:66](https://github.com/tett23/aleph/blob/bfb9ba7/app/pasteimagemount.ts#L66) | 拡張を Canvas に渡さないので動かない |

このほかに、`app/fixtures/diff-hover.ts` は通常エディタを作って `edit` を使う。

### csv と tsv、panini の種類

`app/csv.ts` には、RFC 4180 の囲みの csv と tsv を読み書きする `parseDelimited` と `writeDelimited` がある ([app/csv.ts:1-38](https://github.com/tett23/aleph/blob/bfb9ba7/app/csv.ts#L1-L38))。
`writeDelimited` は、改行を LF にし、要るセルだけを囲む ([app/csv.ts:38](https://github.com/tett23/aleph/blob/bfb9ba7/app/csv.ts#L38))。
今これを使うのは、プロットの表 ([ADR 0013](0013-plot-and-gantt-chart.md)) だけである。
プロットの表は、セルを `contenteditable="plaintext-only"` でその場で書き換える ([app/plot/view.ts:162-167](https://github.com/tett23/aleph/blob/bfb9ba7/app/plot/view.ts#L162-L167))。

panini は、`PANINI_KINDS` の gm、md、txt でだけ動く ([app/panini.ts:8](https://github.com/tett23/aleph/blob/bfb9ba7/app/panini.ts#L8))。

### 通常エディタにだけある機能

エディタの拡張 `EditorPlugin` は、キー、ホバー、補完、`attach` からなる ([app/ed/editor.ts:35-42](https://github.com/tett23/aleph/blob/bfb9ba7/app/ed/editor.ts#L35-L42))。
拡張は通常エディタにだけ渡す ([app/editor/host.ts:85](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/host.ts#L85))。
拡張を登録するのは、LSP ([app/lsp/mount.ts:600](https://github.com/tett23/aleph/blob/bfb9ba7/app/lsp/mount.ts#L600))、JSON ([app/jsonfeature.ts:61](https://github.com/tett23/aleph/blob/bfb9ba7/app/jsonfeature.ts#L61))、Wiki リンク ([app/wikilinkmount.ts:195](https://github.com/tett23/aleph/blob/bfb9ba7/app/wikilinkmount.ts#L195))、IME の文脈 ([app/compositionmount.ts:43](https://github.com/tett23/aleph/blob/bfb9ba7/app/compositionmount.ts#L43))、画像の貼り付け ([app/pasteimagemount.ts:63](https://github.com/tett23/aleph/blob/bfb9ba7/app/pasteimagemount.ts#L63)) の五つである。
Wiki リンクの拡張は、無いリンクを `setLayer("link", …)` で示す ([app/wikilinkmount.ts:47](https://github.com/tett23/aleph/blob/bfb9ba7/app/wikilinkmount.ts#L47))。

補完は、拡張の `complete` を呼び、入力した語で候補を絞り、共有の `createCompletionList` で一覧を出す ([app/ed/editor.ts:309-335](https://github.com/tett23/aleph/blob/bfb9ba7/app/ed/editor.ts#L309-L335)、[app/ed/panels.ts:35](https://github.com/tett23/aleph/blob/bfb9ba7/app/ed/panels.ts#L35))。
文字の入力のとき (一覧が出ていれば削除のときも) は 120 ms 待って呼び、`editor.complete` (⌃Space) では待たずに呼ぶ ([app/ed/editor.ts:210](https://github.com/tett23/aleph/blob/bfb9ba7/app/ed/editor.ts#L210)、[259](https://github.com/tett23/aleph/blob/bfb9ba7/app/ed/editor.ts#L259)、[334](https://github.com/tett23/aleph/blob/bfb9ba7/app/ed/editor.ts#L334))。
一覧が出ている間は、一覧がキーを最初に受ける ([app/ed/editor.ts:279](https://github.com/tett23/aleph/blob/bfb9ba7/app/ed/editor.ts#L279))。
焦点が外れたときと、入力と削除のほかの変更のときは、一覧を閉じる ([app/ed/editor.ts:193](https://github.com/tett23/aleph/blob/bfb9ba7/app/ed/editor.ts#L193)、[210-213](https://github.com/tett23/aleph/blob/bfb9ba7/app/ed/editor.ts#L210-L213))。
一覧を閉じるコマンドは `editor.dismissCompletion` で、既定のキーは Esc と ⌃E、キーの文脈は `completionVisible` である ([app/palette.ts:318-326](https://github.com/tett23/aleph/blob/bfb9ba7/app/palette.ts#L318-L326)、[ADR 0073](0073-contextual-editor-shortcuts.md))。
仕様書は「Canvas には補完が無い」と書く ([docs/specifications.md:896](https://github.com/tett23/aleph/blob/bfb9ba7/docs/specifications.md?plain=1#L896))。

字下げは、Tab (`editor.indent`) で選択の触れる行の頭に空白を二つ足し、⇧Tab (`editor.outdent`) で行の頭のタブ一つか空白二つまでを消す ([app/ed/editor.ts:266-267](https://github.com/tett23/aleph/blob/bfb9ba7/app/ed/editor.ts#L266-L267)、[app/ed/commands.ts:4-21](https://github.com/tett23/aleph/blob/bfb9ba7/app/ed/commands.ts#L4-L21))。
Canvas のエディタが自分で受けるコマンドは十三で、`editor.indent`、`editor.outdent`、`editor.complete`、`editor.undo`、`editor.redo` を含まない ([app/editor/canvas-trial/editing-keys.ts:8-14](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/canvas-trial/editing-keys.ts#L8-L14))。
Canvas のエディタは、⌘Z と ⇧⌘Z をキーの処理で直に受けて、取り消しとやり直しをする ([app/editor/canvas-trial/view.ts:927-929](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/canvas-trial/view.ts#L927-L929))。

不可視文字の表示は、半角スペースを点、全角スペースを枠、タブを「→」、改行を「↵」で示す ([app/ed/spans.ts:34-42](https://github.com/tett23/aleph/blob/bfb9ba7/app/ed/spans.ts#L34-L42)、[app/style.css:479-486](https://github.com/tett23/aleph/blob/bfb9ba7/app/style.css#L479-L486))。
Canvas のエディタの `setInvisibles` は何もしない ([app/editor/canvas-trial/host.ts:542](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/canvas-trial/host.ts#L542))。

### 通常エディタだけが読み込むモジュール

`app/ed/` のテストでないモジュールは二十八ある。
モジュールごとに、それを読み込むテストでないモジュールを `grep` で集めた。
次の十一は、通常エディタの内側 (`app/ed/editor.ts` から読み込むもの) と開発用の記録 (`app/main.ts` の `startRecorder`) からしか読み込まれない。

change、control、core、dompos、heights、history、input、recorder、selection-decoration、update、view

`app/ed/editor.ts` には、`createEditor` のほかに、`Editor`、`EditorPlugin`、`CompletionItem` などの型があり、十九のモジュールが読み込む。
commands、spans、json は、この ADR で Canvas のエディタか拡張が使う (commands の `indent` と `filterItems`、spans の `invisibleRanges`、jsonfeature の json)。
a11y、diag、diff-hover、diff-hover-placement、diff-source、hover-focus、ime、keys、lang、panels、search、text、vmove は、Canvas のエディタかほかのモジュールも読み込む。

### 通常エディタのテストが確かめる、ほかの ADR の不変条件

`app/ed/` のテストと確かめのページのうち、消す十一のモジュールを確かめるものは、次の不変条件の番号を名前に持つ。

| テスト | 不変条件 |
| --- | --- |
| `app/ed/editor-key.test.ts` | [ADR 0073](0073-contextual-editor-shortcuts.md) I1、I2、I4、I5 |
| `app/ed/update.test.ts`、`app/ed/selection-highlight.test.ts` | [ADR 0091](0091-selection-occurrence-highlights.md) I1、I2、I3 |
| `app/ed/fixtures/selection-decoration.ts` | [ADR 0102](0102-stable-editor-geometry-for-selection-highlights.md) I1、I2、I3、I4 |

[ADR 0091](0091-selection-occurrence-highlights.md) I1 は、残す `app/ed/search.test.ts` も確かめる。
[ADR 0102](0102-stable-editor-geometry-for-selection-highlights.md) の不変条件は、DOM の本文の矩形、テキストノード、寸法のキャッシュについての性質である。

### 開発用の道具

- メニューのコマンド「IME のイベントを記録（開発用）」(`dev.recordIme`) と `app/ed/recorder.ts` は、通常エディタの IME の入力を記録する ([app/editor/host.ts:122-130](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/host.ts#L122-L130)、[app/main.ts:337](https://github.com/tett23/aleph/blob/bfb9ba7/app/main.ts#L337))。
- `app/ed/fixtures/` には、IME の記録 (`*.json`) と、[ADR 0102](0102-stable-editor-geometry-for-selection-highlights.md) の確かめのページ (`selection-decoration`) がある。
- ベンチマークは、同じ原稿を通常エディタと Canvas のエディタで交互に開いて測る ([app/editor/canvas-trial/benchmark.ts:5](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/canvas-trial/benchmark.ts#L5)、[107](https://github.com/tett23/aleph/blob/bfb9ba7/app/editor/canvas-trial/benchmark.ts#L107))。開発版の試験起動のときだけ読み込む ([app/main.ts:312](https://github.com/tett23/aleph/blob/bfb9ba7/app/main.ts#L312))。
- `scripts/dev-canvas.sh` は、専用のプロファイルで、Canvas のエディタを使う開発版を起動する ([scripts/dev-canvas.sh:1-10](https://github.com/tett23/aleph/blob/bfb9ba7/scripts/dev-canvas.sh#L1-L10))。`ALEPH_CANVAS_BENCHMARK=1` のときは、ベンチマークの原稿を用意する ([scripts/dev-canvas.sh:66](https://github.com/tett23/aleph/blob/bfb9ba7/scripts/dev-canvas.sh#L66))。その確かめ `scripts/test-dev-canvas.sh` は、[ADR 0126](0126-canvas-editor-dev-trial.md) I2 の番号を名前に持つ。
- `scripts/remaining-invariant-tests.test.ts` は、[ADR 0210](0210-test-every-remaining-invariant.md) の表の不変条件 (0126 I1 から I3 を含む) のそれぞれに、番号を名前に持つテストがあることを確かめる ([scripts/remaining-invariant-tests.test.ts:23](https://github.com/tett23/aleph/blob/bfb9ba7/scripts/remaining-invariant-tests.test.ts#L23))。
- `scripts/check-fixtures-webkit.sh` は、`app/fixtures` と `app/ed/fixtures` を既定の対象にする ([scripts/check-fixtures-webkit.sh:23](https://github.com/tett23/aleph/blob/bfb9ba7/scripts/check-fixtures-webkit.sh#L23)、[ADR 0211](0211-run-every-numbered-check-in-ci.md))。

## 実装すること

実装は、次の順に、いくつかのプルリクエストに分けてよい。
1 から 10 は Canvas のエディタに足す作業で、通常エディタと設定の切り替えを残したまま進める。
通常エディタを消すのは、最後の 11 である。

### 1. 編集の窓口

`Editor` の `edit` を消し、外のモジュールが使っていたものを `Editor` の必須のメンバーにする。
`Editor` にすでにある `text`、`setText`、`goto`、`focus`、`format`、`selection`、`revision`、`fromOutside`、`applySymbolChanges` は、今のまま残す。
足すもの、必須にするものは、次のとおりである。

| 名前 | 中身 | 今の `edit` の何に替わるか |
| --- | --- | --- |
| `range()` | 今の選択の `{ from, to }` (UTF-16 の位置) | `core.range()`、`core.sel()` |
| `apply(changes, kind)` | 変更の列を、取り消しの一歩として当てる。直前の入力とはまとめない | `apply` |
| `composing()` | IME で変換している途中か (必須にする) | `view.composing()` |
| `completionVisible()` | 補完の一覧が出ているか | `completionVisible()` |
| `contains(node)` | DOM の節が、このエディタの中にあるか | `view.root`、`view.content` との比較 |
| `commands` | `hasCommand(id)`、`command(id)` (必須にする) | `hasCommand`、`command` |
| `setLayer(name, ranges)` | 名前つきの飾りの層を置き換える | `setLayer` |
| `setDiagnostics(list, source)` | 外から渡す診断を置き換える | `setDiagnostics` |
| `at(x, y)` | 画面の座標にある本文の位置。本文の外なら `null` | `view.posAtCoords` |
| `lineEndBar(line)` | 行の終わりに出す、差し込みの位置の印の矩形 | `view.lineEndBar` |
| `revision()` | 本文の版 (必須にする)。本文が変わるたびに変わる | 本文の同一性 `core.doc()` |

`kind` は、取り消しの一歩の名前である。
Canvas のエディタは、`apply` の一回を、その前後の入力とまとめずに一つの取り消しにする。

「調査した事項」の表の機能は、どれもこのメンバーだけを使い、`edit` が無い場合に分かれない。
パレットの ⌘S は、`edit` で分かれずに、いつも Canvas のエディタの保存の道 (`saveFromCanvas`) を通る。
エディタでないビュー (pdf、画像、プロット) の `stubEditor` は、`apply` で何もせず、`contains` で偽を、`at` で `null` を返す。

`Editor` などの型は、`app/ed/editor.ts` から `app/editor/types.ts` に移す。

### 2. 取り消しとやり直しのコマンド

Canvas のエディタに `editor.undo` と `editor.redo` を足す。
⌘Z と ⇧⌘Z は、キーの処理で直に受けるのをやめ、この二つのコマンドに割り当てる。
パレットの「取り消す」と、外での変更の通知の「元に戻す」は、このコマンドを動かす。

### 3. 拡張

Canvas のエディタは、`ctx.editorPlugins` の拡張を受ける。

- `keys` は、Canvas のエディタのキーの処理の前に試す。変換の途中は試さない。
- `hover` の結果は、Canvas のエディタのポインタのホバーとキーボードのホバーに加える。LSP のホバーは、拡張から一度だけ出し、Canvas のエディタが自分で LSP に問うことをやめる。
- `complete` は、4 の補完に使う。
- `attach` には、その `Editor` を渡す。

Wiki リンクの層 `"link"` は、無いリンクの文字の下に点線を引く。
縦書きでは、文字の右に線を引く。

### 4. 補完

Canvas のエディタに、通常エディタと同じ補完を足す。

- 文字を入力したとき (一覧が出ていれば、削除したときも) は 120 ms 待って、`editor.complete` (⌃Space) では待たずに、拡張の `complete` を呼ぶ。
- 結果が返ったとき、呼んだ後に選択か本文が変わっていれば、または変換の途中なら、その結果を捨てる。後の呼び出しの結果は、ふつうに扱う。
- 候補は `filterItems` で、`from` から入力の位置までの文字列で絞り、`createCompletionList` で入力の位置に出す。縦書きでは、縦書きの置き方で出す。
- 一覧が出ている間は、変換の途中を除き、一覧がキー (↑、↓、Enter、Tab) を Canvas のエディタのキーの処理より先に受ける。変換の途中は、IME が先に受ける。
- 候補を選ぶと、`from` から入力の位置までを候補の `apply` に置き換え、その後ろに入力の位置を移す。この置き換えは、取り消しの一歩とする。
- `editor.dismissCompletion` (既定は Esc と ⌃E) は一覧を閉じる。`completionVisible()` を、キーの文脈 `completionVisible` と `completionHidden` に使う ([ADR 0073](0073-contextual-editor-shortcuts.md))。
- 入力の位置が `from` より前に出たとき、選択が範囲になったとき、焦点が外れたとき、文字の入力と削除のほかの変更 (取り消し、貼り付け、`apply` など) のときは、一覧を閉じる。

### 5. 字下げのコマンド

Canvas のエディタに `editor.indent` (Tab) と `editor.outdent` (⇧Tab) を足す。
中身は `app/ed/commands.ts` の `indent` で、取り消しの一歩とする。
変換の途中は動かさない。

### 6. 不可視文字

Canvas のエディタは、設定の「不可視文字を表示」が入っているとき、通常エディタと同じ印を描く。
半角スペースは点、全角スペースは枠、タブは「→」、改行は「↵」とする。
縦書きでも、それぞれの文字の位置に描く。
切り替えは `setInvisibles` で、本文を組み直さずに描き直す。

### 7. すべてのテキストの種類

`TEXT_KINDS` のうち、csv と tsv のほかの十一の種類は、Canvas のエディタで開く。
csv と tsv は、エディタではなく、7a の表のビューで開く。

- gm、md、txt は、今の Canvas のエディタと同じく本文として組む。
- emet、toml、svg、mmd、json、jsonc、json5、jsonl は、今の emet と同じく、コードのフォントと「コードの文字サイズ」で組む。
- 色分けは `languageOf` で、言語の無い txt は色を付けない。
- 縦書きにできる種類は、今のとおり gm、md、txt だけとする。
- panini は、今のとおり `PANINI_KINDS` (gm、md、txt) でだけ動かす。emet、toml、svg、mmd、json、jsonc、json5、jsonl では動かさない。

JSON の検査と整形 (`app/jsonfeature.ts`) は、3 の拡張として Canvas のエディタに付く。

### 7a. csv と tsv の表のビュー

csv と tsv のシートは、`ctx.kindViews` の表のビューで開く。
表のビューは、本文を `app/csv.ts` の `parseDelimited` で行とセルに分け、一行目を見出しとせずに、すべての行を表の行として出す。
行ごとにセルの数が違うときは、足りないセルを空として出す。

- セルは、その場で書き換えられる (`contenteditable="plaintext-only"`)。書き換えると、`writeDelimited` で本文を作り直し、シートの変更として渡す。
- 表の下の「行を足す」で、末尾に空の行を足す。
- 行と列の削除、列の追加、並べ替えはしない。
- 表のビューの `Editor` は、`text`、`setText`、`apply`、`revision` を本文の文字列に当て、表を描き直す。ほかの編集の窓口は `stubEditor` と同じとする。
- 別ウィンドウと複数の章のタブでも、同じ表のビューで開く。

プロジェクトの `plot.csv` をプロットとして開く道 ([ADR 0013](0013-plot-and-gantt-chart.md)) は変えない。

### 8. 複数の章のタブ

複数の章を一つのタブに並べたときも、章ごとに Canvas のエディタを作る。
このとき、Canvas のエディタは自分の `.scroller` でスクロールせず、章の本文の長さだけの高さ (縦書きでは幅) になる。
章ごとの見出し (`.mhead`) と章のあいだの区切りは、今のまま残す。
タブの外枠が、章を続けてスクロールする。
各 Canvas のエディタは、外枠の表示範囲と自分の範囲が重なる部分とその前後だけを組む。

### 9. 別ウィンドウのシート

別ウィンドウのシート ([ADR 0196](0196-move-sheet-tabs-to-a-separate-window.md)) も、`TEXT_KINDS` のどの種類も Canvas のエディタで開く。
渡す拡張は今のとおり、LSP を使う種類への LSP の拡張だけとする。
複数の章を並べたときは、8 に従う。
メインウィンドウでの変更は `apply`、LSP の診断は `setDiagnostics` で当てる。

### 10. ドラッグとドロップ

ツリーからの画像のドラッグと、エディタへのファイルのドロップは、今と同じ所に差し込む。
落とした座標を `at(x, y)` で本文の位置に変え、その位置を含む行の後に、`figureInsert` の差し込みを入れる。
本文の外に落としたときは、ツリーからのドラッグは本文の末尾の行の後に、ファイルのドロップは入力の位置 (選択の動く端) を含む行の後に差し込む。
差し込めるのが `.gm` のシートとプロジェクトの章だけであることは変えない。
どちらも取り消しの一歩とする。

### 11. 消すもの

次のものを消す。

- 通常エディタ: `createEditor` と、「調査した事項」の十一のモジュール、そのテスト。型を移した後の `app/ed/editor.ts`。
- 設定の「エディタの描画方式」の select と、`app/editor/renderer-switch.ts`。
- 設定の `editorRenderer`。読むときは、どの値も無視する。書くときは、このキーを書かない。
- `canvasEnabled`、`useCanvasTrial`、`canvasTrialLaunch`、`rendererItem`、`enableCanvasTrial` と、起動の印 `VITE_ALEPH_CANVAS_TRIAL`。印を読む `probeTrial`、`verifyFixture` と `/__canvas_trial_error` への送信、`vite.config.ts` の試験のプロファイルと `canvas-trial-probes` の plugin。
- `scripts/dev-canvas.sh`、`scripts/test-dev-canvas.sh`。
- ベンチマーク (`app/editor/canvas-trial/benchmark.ts`) と、`ALEPH_CANVAS_BENCHMARK`。
- メニューのコマンド「IME のイベントを記録（開発用）」と `app/ed/fixtures/`。`scripts/check-fixtures-webkit.sh` の既定の対象から `app/ed/fixtures` を除く。

設定の「読み上げに合わせる」は、Canvas のエディタがあるときだけ出していたが、いつも出す。

どの版にも Canvas の Wasm を含める。
開発版のビルドと起動の手順は、Wasm を作ってから起動する。
ビルドに Wasm が入っていないとき (`canvasEngineAvailable` が偽のとき) は、テキストのシートを開く代わりに、その場所に「Canvas エディタのエンジンがビルドに入っていません」と出し、本文を開かない。
起動の後にエンジンの読み込みに失敗したときは、今の「Canvas エディタの起動に失敗しました。」の表示を使い続ける。

通常エディタを使う WebKit の確かめのページ (`app/fixtures/diff-hover.html`) は、Canvas のエディタで同じことを確かめる形に書き換える。
`app/fixtures/tree-drag.html` は、通常エディタの `.ed` を模した要素と `edit` の形の stub を、Canvas のエディタの形に替える。

### 消すテストが確かめていた不変条件

| 不変条件 | 扱い |
| --- | --- |
| [ADR 0073](0073-contextual-editor-shortcuts.md) I1、I2、I4、I5 | Canvas のエディタの補完で、同じ番号のテストを書き直す |
| [ADR 0091](0091-selection-occurrence-highlights.md) I1 | 残す `app/ed/search.test.ts` が確かめる |
| [ADR 0091](0091-selection-occurrence-highlights.md) I2、I3 | Canvas のエディタの一致のハイライトで、同じ番号のテストを書き直す |
| [ADR 0102](0102-stable-editor-geometry-for-selection-highlights.md) I1 から I4 | DOM の本文についての性質なので、[ADR 0102](0102-stable-editor-geometry-for-selection-highlights.md) をこの ADR で置き換え、確かめを消す |
| [ADR 0126](0126-canvas-editor-dev-trial.md) I2 | `dev-canvas.sh` と一緒に、[ADR 0126](0126-canvas-editor-dev-trial.md) のその部分をこの ADR で置き換え、`remaining-invariant-tests.test.ts` の表から除く |

### 文書

- 仕様書の「エディタ」の節を、Canvas のエディタの記述に書き直す。「開発版の Canvas エディタ」の節と、二つのエディタを並べて書いた箇所をまとめる。[ADR 0210](0210-test-every-remaining-invariant.md) の不変条件の数を書いた箇所 ([docs/specifications.md:116](https://github.com/tett23/aleph/blob/bfb9ba7/docs/specifications.md?plain=1#L116)) も直す。
- README と README.ja.md の、エディタの切り替え、`dev-canvas`、ベンチマークの記述を直す。

### 置き換える ADR

次の部分を、この ADR で置き換える (`replace`)。
[ADR 0102](0102-stable-editor-geometry-for-selection-highlights.md) と [ADR 0211](0211-run-every-numbered-check-in-ci.md) は `accepted-pending` なので、この ADR を採択するときに `superseded-pending` にし、11 を終えたプルリクエストで `superseded` にする。
ほかは `accepted` か `superseded` で、`superseded-pending` にはできないので、11 を終えたプルリクエストで `superseded` にする。

| ADR | 置き換える部分 |
| --- | --- |
| [ADR 0019](0019-one-editor-for-both-writing-modes.md) | まだ置き換えていない部分のすべて (contenteditable のエディタ) |
| [ADR 0102](0102-stable-editor-geometry-for-selection-highlights.md) | 全体 |
| [ADR 0126](0126-canvas-editor-dev-trial.md) | 開発版の試験の起動と専用のプロファイル (I2) |
| [ADR 0133](0133-switch-editor-renderers-in-development-settings.md) | 複数のシートを連ねたタブで通常エディタを使うこと |
| [ADR 0139](0139-offer-canvas-editor-in-production.md) | 「エディタの描画方式」の切り替えと、選ぶまで通常エディタを使うこと (I1 の切り替え、I2、I3)。Wasm を本番版に含めることと CSP は残す |
| [ADR 0182](0182-macos-text-editing-keys-in-the-canvas-editor.md) | 「Canvas のエディタには補完が無いので、⌃E はいつも行末へ移す」 |
| [ADR 0197](0197-canvas-editor-accessibility.md) | 実装しないことの「Canvas のエディタに補完を足すこと」 |
| [ADR 0211](0211-run-every-numbered-check-in-ci.md) | `app/ed/fixtures/` を確かめの対象にすること |
| [ADR 0230](0230-show-lsp-diagnostics-and-format-on-save-in-the-canvas-editor.md) | 実装しないことの「Canvas エディタの補完」 |
| [ADR 0231](0231-check-and-follow-wiki-links-in-the-canvas-editor.md) | 実装しないことの、点線と Wiki リンクの補完 |

この ADR は、11 を終え、A1 から A6 の結果を記録するまで `accepted-pending` のままとする。

## 実装しないこと

- [ADR 0194](0194-evaluate-a-rust-wasm-editor-engine.md) の試作のエンジン (`app/editor/prototype-engine/`) には触れない。
- pdf、画像、プロットのビューは変えない。
- csv と tsv の表で、行と列の削除、列の追加、並べ替え、見出しの行の扱いをすること。
- 通常エディタにも無い機能 (折りたたみ、ミニマップ、マルチカーソル、ルビの見た目の表示など) は足さない。
- Canvas のエディタと共有のモジュール (`app/ed/` に残るもの) の置き場所と名前は変えない。
- 別ウィンドウに、LSP のほかの拡張を渡すこと。
- 通常エディタで開いていたシートの取り消しの履歴を、Canvas のエディタに引き継ぐこと。11 の後の版で開いたシートは、新しい履歴で始まる。

## 不変条件

- I1: ビルドに Wasm が入っているとき、`TEXT_KINDS` のうち csv と tsv のほかのどの種類のシートも、単独のタブ、複数の章のタブ、別ウィンドウの単独と複数の章のどれで開いても、Canvas のエディタで開く。
- I2: `apply(changes, kind)` を一度呼んだ後に `editor.undo` を一度動かすと、本文と選択は `apply` の前に戻る。`apply` の直前に文字を入力していても、戻るのは `apply` の分だけである。
- I3: `text()` は、エンジンの本文 (変換の途中の文字列を含まない) と等しく、`onChange` で最後に渡した本文とも等しい。
- I4: 補完の一覧から候補 `i` を選ぶと、本文は、選ぶ前の本文の `from` から入力の位置までを `i.apply` に置き換えたものになり、入力の位置は `from + i.apply.length` になる。
- I5: `completionVisible()` は、補完の一覧が出ているときだけ真である。
- I6: 補完の結果が返ったとき、呼んだ後に本文か選択が変わっていたか、変換の途中なら、その結果の一覧を出さない。その後の呼び出しの結果は、この条件を満たせば出す。
- I7: `editor.indent` は、選択の触れる各行の頭に空白を二つ足す。ただし、二行以上を選び、選択の終わりが行の頭にあるときは、その行を含めない。`editor.outdent` は、各行の頭のタブ一つか、空白一つか二つを消す。
- I8: 不可視文字の表示が入っているとき、本文の半角スペース、全角スペース、タブ、改行のそれぞれに、その印が一つずつ描かれる。切っているときは、どの印も描かれない。
- I9: 複数の章のタブでは、外枠のスクロールの長さは、各章の見出しと本文の大きさの和に、章のあいだの区切り (`.msec + .msec` の余白と線) の和を足したものに等しい。各 Canvas のエディタの中の `.scroller` はスクロールしない。
- I10: 画像かファイルを本文に落とすと、`at(x, y)` の位置を含む行の後に、`figureInsert` が返す差し込みが一回の変更として入る。`at(x, y)` が `null` のときは、ツリーからのドラッグは本文の末尾の行の後に、ファイルのドロップは入力の位置 (選択の動く端) を含む行の後に入る。
- I11: 設定に `editorRenderer` がどの値で書かれていても、読み込みは失敗せず、保存した設定に `editorRenderer` のキーは無い。
- I12: 11 の後、テストでないモジュールのどれも、「調査した事項」の十一のモジュールと `app/ed/editor.ts` を読み込まず、そのファイルは無い。
- I13: csv と tsv のシートは、どのタブとウィンドウで開いても表のビューで開き、セルを書き換えた後の本文は、表の行とセルを `writeDelimited` で書いたものに等しい。
- I14: panini の診断を求めるのは、種類が gm、md、txt のシートだけである。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| txt の単独のタブ | Canvas のエディタで開き、色を付けない | I1 |
| csv の単独のタブ | 表のビューで開き、Canvas のエディタを作らない | I1, I13 |
| 別ウィンドウに toml と json の二つを並べる | 二つとも Canvas のエディタで開く | I1, I9 |
| 章が一つだけのタブ | 単独のタブと同じく、Canvas のエディタが自分でスクロールする | I1 |
| 章が二つのタブ (縦書き) | 外枠が横にスクロールし、長さは二つの章の見出しと本文の幅と区切りの和 | I9 |
| 空の本文に `apply` で一文字を足す | 取り消すと空に戻る | I2 |
| 文字を入力した直後に `apply` | 一回の取り消しで `apply` の分だけ戻る | I2 |
| 変換の途中 | `text()` は変換の前の本文と等しい | I3 |
| 補完の `from` が入力の位置と同じ (入力した語が空) | 候補の `apply` を入力の位置に差し込む | I4 |
| 補完の候補が絞って零件 | 一覧を出さず、`completionVisible()` は偽 | I5 |
| 補完を待つ間に一文字を入力 | 古い結果は出さず、新しい呼び出しの結果を出す | I6 |
| 補完を待つ間に変換を始める | 結果を出さない | I6 |
| 空の行で `editor.outdent` | 本文を変えない | I7 |
| 二行を選び、選択の終わりが三行目の頭 | 一行目と二行目だけを字下げする | I7 |
| 空の本文で不可視文字を表示 | 印を一つも描かない | I8 |
| 改行で終わる本文で不可視文字を表示 | 最後の改行にも「↵」を描く | I8 |
| 最後の行に画像を落とす | 本文の末尾に差し込む | I10 |
| ツリーから本文の外へ画像を落とす | 本文の末尾の行の後に差し込む | I10 |
| 本文の外へファイルを落とす | 入力の位置 (選択の動く端) を含む行の後に差し込む | I10 |
| セルの数が違う行のある csv | 足りないセルを空として出し、書き換えていない行のセルの数は保存しても変わらない | I13 |
| tsv のセルに `,` を書く | `,` を囲まずに書く | I13 |
| mmd のシート | panini を動かさない | I14 |
| `editorRenderer` が `"legacy"` の設定 | 読み込めて、保存すると消える | I11 |
| `editorRenderer` が数の設定 | 読み込めて、保存すると消える | I11 |

## 受けいれ条件

以下で**本番の構成の版**は、本番版と同じ設定でビルドし、識別子だけを変えて本物の設定に触れないようにした版をいう。

- A1: 本番の構成の版で、`TEXT_KINDS` の十三の種類のファイルを一つずつ開くと、csv と tsv は表で、ほかは Canvas のエディタで開き、編集して保存できる。mmd と json の系統では panini の診断が出ない。
- A2: 本番の構成の版で、二つの章を一つのタブに並べると、章を続けてスクロールでき、どちらの章も編集できる。縦書きでも同じである。
- A3: 本番の構成の版で、シートを別ウィンドウに移すと、Canvas のエディタで開き、どちらのウィンドウでの編集も、もう一方に届く。
- A4: 本番の構成の版で、emet で LSP の補完が、gm で Wiki リンクの補完が、style.toml で補完が出て、選ぶと差し込まれる。⌃E で一覧が閉じ、もう一度の ⌃E で行末に移る。
- A5: 本番の構成の版で、ツリーから画像を gm の本文にドラッグすると、その行の後に差し込まれる。エディタへのファイルのドロップ、アシスタントの「適用」、ファイルの改名でのリンクの書き換え、ワークスペースの置換も、開いているシートに当たる。
- A6: 本番の構成の版の設定の「エディタ」の節に「エディタの描画方式」が無い。

## テスト設計

- I1, I13, I14: `editorFor` と別ウィンドウのエディタを作る関数を、`TEXT_KINDS` の各種類と、単独、複数の章、別ウィンドウの単独と複数の章の組で呼び、Canvas のエディタを作ったことを確かめる (`node --test`)。
- I2、I3: Canvas のエディタを WebKit の確かめのページで開き、入力と `apply` の後と `editor.undo` の後の `text()` と選択を比べる。変換の途中の `text()` も比べる。
- I4、I5、I6: 補完の状態を純粋な関数に切り出し、`node --test` で確かめる。一覧の表示とキーの順は、WebKit の確かめのページで確かめる。
- I7: `indent` を、境界の表の入力で `node --test` で確かめる。Canvas のエディタのコマンドから `indent` を呼ぶことは、`editing-keys` のテストで確かめる。
- I8: 不可視文字の印の位置を返す純粋な関数を `node --test` で確かめ、描画は WebKit の確かめのページで確かめる。
- I9: 二つの章のタブを WebKit の確かめのページで横書きと縦書きで開き、外枠と見出しと内側の scroller の大きさを比べる。
- I10: `at(x, y)` と差し込みを WebKit の確かめのページで確かめる。
- I11: 設定を読む関数と書く関数を、境界の表の入力で `node --test` で確かめる。
- I12: テストでないモジュールの import を集め、消したモジュールが無いことを確かめるテストを書く。
- A1 から A6: 本番の構成の版を組み、手で確かめる。結果は実装のプルリクエストに書く。

テストの名前は `ADR 0236 I1: …` の形とする。

## トレードオフ

- 二つのエディタを残すと、書き手は不具合のときに通常エディタへ逃げられる。この ADR は、その逃げ道を無くす代わりに、新しい機能を一度だけ書けばよくする。不具合は、Canvas のエディタを直して扱う。Wasm を読み込めない環境では、テキストを開けなくなる。
- csv と tsv を表のビューで書き換えると、`writeDelimited` が本文の全体を書き直すので、元の CRLF の改行と、要らない囲みは消える。表で書く利点を、元の書き方を保つことより優先する。
- 通常エディタを段ごとに消す (原稿の種類だけ先に統一する) こともできた。メンテナーは、一つの ADR で全体を決めることを選んだ。実装はいくつかのプルリクエストに分けられるので、一つの ADR でも、作業の単位は小さく保てる。
- `edit` を残して Canvas のエディタにも `TextEditor` の形を作らせる道もあった。`TextEditor` は通常エディタの `core` と `view` を外に出す形で、Canvas のエディタには合わない。外のモジュールが使っていたものだけを `Editor` のメンバーにするほうが、型が小さく済む。
- 複数の章のタブで、章ごとに Canvas のエディタを作ると、章の数だけ Wasm のエンジンの状態ができる。章を一つのエンジンに連ねる方法は、章ごとの保存と診断を分ける仕組みを作り直すことになるので、採らない。
- `scripts/dev-canvas.sh` とベンチマークを消すと、専用のプロファイルで開発版を起動する道と、二つのエディタを比べる計測が無くなる。どちらも、Canvas のエディタを試して通常エディタと比べるためのもので、その目的が無くなる。
- 通常エディタの IME の記録と確かめのページを消すと、通常エディタの IME の不具合を再現する材料が無くなる。Canvas のエディタの IME は、[ADR 0146](0146-show-native-inline-composition-in-canvas.md)、[ADR 0183](0183-steady-canvas-editor-display.md)、[ADR 0216](0216-align-the-composition-row-with-the-canvas-baseline.md)、[ADR 0218](0218-keep-glyph-styles-while-composing-and-editing-tokens.md) の確かめで扱う。

## 参考文献

なし
