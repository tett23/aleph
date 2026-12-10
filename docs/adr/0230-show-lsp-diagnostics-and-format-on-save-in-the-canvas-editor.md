# ADR 0230: Canvas エディタで LSP の診断を出し、⌘S で整形する

Status: superseded [{"part":"実装しないことの「Canvas エディタの補完」","by":["docs/adr/0236-make-the-canvas-editor-the-only-editor.md"],"kind":"replace"}]

## 文脈

Golem の LSP は、通常のエディタでは、エディタの拡張を通して、診断、意味の色、ホバー、補完、⌘S での整形を受け持つ。
Canvas エディタは、エディタの拡張を取り付けない。
意味の色、ホバー、整形のコマンドは、Canvas エディタが自分で LSP から受けている。
しかし、LSP の診断と、⌘S での整形は、Canvas エディタには無い。

[ADR 0227](0227-run-panini-in-the-canvas-editor-and-reload-it.md) は、Canvas エディタで動かない拡張を、それぞれ別の ADR で決めるとした。
メンテナーは、扱わないことにした機能も ADR にすることを求めた。
そこで、LSP の機能のうち Canvas エディタに無いものを、一つずつ決める。

## 調査した事項

調べた版は 402da89 である。

- LSP の拡張の対象は、`gm` と `emet` (`LSP_KINDS`) と、プロジェクトの `style.toml` と `manifest.toml` である ([app/lsp/mount.ts:28](https://github.com/tett23/aleph/blob/402da89/app/lsp/mount.ts#L28)、[493-531](https://github.com/tett23/aleph/blob/402da89/app/lsp/mount.ts#L493-L531))。
- 本文を LSP に送る同期は、エディタの拡張を通らず、シートのストアの編集から行う ([app/lsp/mount.ts:173-215](https://github.com/tett23/aleph/blob/402da89/app/lsp/mount.ts#L173-L215))。
  ストアの本文が変わると、同期の記録の本文と版をすぐに書き換え ([app/lsp/mount.ts:201-203](https://github.com/tett23/aleph/blob/402da89/app/lsp/mount.ts#L201-L203))、250 ミリ秒の後に `didChange` を送る ([app/lsp/mount.ts:205-209](https://github.com/tett23/aleph/blob/402da89/app/lsp/mount.ts#L205-L209))。
- 通常のエディタは、LSP の診断を、同期の記録の本文と今の本文が等しいときに、出どころ `default` で置く ([app/lsp/mount.ts:76-88](https://github.com/tett23/aleph/blob/402da89/app/lsp/mount.ts#L76-L88)、[app/ed/editor.ts:648](https://github.com/tett23/aleph/blob/402da89/app/ed/editor.ts#L648))。
  各診断の `source` は、LSP が付けた値のままである ([app/lsp/mount.ts:72](https://github.com/tett23/aleph/blob/402da89/app/lsp/mount.ts#L72))。
  古い本文の診断は、エディタが編集に合わせて位置を動かす。
- Canvas エディタは、LSP のホバー ([app/editor/canvas-trial/host.ts:546-550](https://github.com/tett23/aleph/blob/402da89/app/editor/canvas-trial/host.ts#L546-L550))、意味の色 ([app/editor/canvas-trial/host.ts:116-120](https://github.com/tett23/aleph/blob/402da89/app/editor/canvas-trial/host.ts#L116-L120))、右クリックのコードアクション ([app/editor/canvas-trial/host.ts:221-224](https://github.com/tett23/aleph/blob/402da89/app/editor/canvas-trial/host.ts#L221-L224))、⌥⇧F の整形 ([ADR 0145](0145-format-sheets-from-canvas.md)) を持つ。
- Canvas エディタが出す診断は、Golem の `lint` の結果だけである ([docs/specifications.md:912](https://github.com/tett23/aleph/blob/402da89/docs/specifications.md?plain=1#L912))。
- 通常のエディタの ⌘S は、`formatAndSave` を呼ぶ ([app/lsp/mount.ts:291-294](https://github.com/tett23/aleph/blob/402da89/app/lsp/mount.ts#L291-L294))。
  設定の「⌘S で整形する」(`formatOnSave`) が入っていれば整形してから保存し、整形の前の保存が書かなかったときは保存しない。
  整形の失敗の扱い (LSP の失敗は知らせずに保存する、`golem fmt` の失敗は消えない通知を出す) は、`formatNow` が決める ([app/lsp/mount.ts:242-286](https://github.com/tett23/aleph/blob/402da89/app/lsp/mount.ts#L242-L286))。
  ⌘S のキーを持つのは、プロジェクトに属する `gm` と `emet` のシートだけである ([app/lsp/mount.ts:507-511](https://github.com/tett23/aleph/blob/402da89/app/lsp/mount.ts#L507-L511)、[527](https://github.com/tett23/aleph/blob/402da89/app/lsp/mount.ts#L527))。
- Canvas エディタの ⌘S には道が二つあり、どちらも整形せずに保存する。
  - キーの処理がパレットの「保存」に渡す道 ([app/editor/canvas-trial/host.ts:558](https://github.com/tett23/aleph/blob/402da89/app/editor/canvas-trial/host.ts#L558)、[app/palette.ts:199-203](https://github.com/tett23/aleph/blob/402da89/app/palette.ts#L199-L203))。
  - キーがどれにも当たらなかったときに、Canvas エディタの ⌘S が `onSave` を呼ぶ道 ([app/editor/canvas-trial/view.ts:907-910](https://github.com/tett23/aleph/blob/402da89/app/editor/canvas-trial/view.ts#L907-L910)、[app/editor/canvas-trial/save-handlers.ts](https://github.com/tett23/aleph/blob/402da89/app/editor/canvas-trial/save-handlers.ts) の `onSave`)。
- [ADR 0197](0197-canvas-editor-accessibility.md) は、「実装しないこと」に「Canvas のエディタに補完を足すこと」を挙げた。
- Golem の LSP が、`didChange` のたびに診断を送り直すかは未確認である。

## 実装すること

### LSP の診断

- LSP の診断を、Canvas エディタにも出す。
  渡し方は、[ADR 0227](0227-run-panini-in-the-canvas-editor-and-reload-it.md) の検査の口の `setDiagnostics` とし、出どころは通常のエディタと同じ `default` とする。
  各診断の `source` は、LSP が付けた値のままとする。
- Canvas エディタに渡すのは、最後に `didChange` で送った本文と今の本文が等しく、その `didChange` を送った後に LSP から届いた診断だけである。
  Canvas エディタは本文が変わると診断を捨てる ([ADR 0227](0227-run-panini-in-the-canvas-editor-and-reload-it.md)) ので、古い本文の診断を新しい本文の上に出さないためである。
- Canvas エディタは、LSP の診断と Golem の `lint` の結果が同じ行にあれば、一つの印にまとめる ([ADR 0227](0227-run-panini-in-the-canvas-editor-and-reload-it.md))。

### ⌘S での整形

- Canvas エディタの ⌘S の二つの道を、どちらも、プロジェクトに属する `gm` と `emet` のシートでは `formatAndSave` に通す。
  ほかのシートでは、今のとおり整形せずに保存する。
- 整形の有無、整形の失敗、整形の前の保存が書かなかったときの扱いは、`formatAndSave` に任せ、通常のエディタと同じにする。

### 文書

- 仕様書の Canvas エディタの診断と保存の記述を、この ADR に合わせて直す。

## 実装しないこと

- Canvas エディタの補完。
  [ADR 0197](0197-canvas-editor-accessibility.md) のとおり、Canvas エディタには補完を足さない。
  補完の一覧の画面と、IME と編集のキー (↑、↓、Enter) との取り合いを決める必要があり、診断と整形より大きいためである。
- 本文が変わったときに、LSP の診断の位置を動かして出し続けること。

## 不変条件

- I1：Canvas エディタに LSP の診断を渡すのは、最後に送った本文と今の本文が等しく、診断がその送信の後に届いたときだけである。
- I2：Canvas エディタの ⌘S は、どちらの道でも、プロジェクトに属する `gm` と `emet` のシートでは `formatAndSave` を一度呼び、ほかのシートでは整形せずに保存を一度する。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 送った本文と今の本文が等しく、送った後に届いた | 渡す | I1 |
| 送った後に 1 字変えた | 渡さない | I1 |
| 本文を変え、`didChange` を送る前に古い版の診断が届いた | 渡さない | I1 |
| プロジェクトの `gm`、キーの処理の道 | `formatAndSave` を 1 回 | I2 |
| プロジェクトの `gm`、`onSave` の道 | `formatAndSave` を 1 回 | I2 |
| `md` | 整形せずに保存 1 回 | I2 |
| プロジェクトの外の `gm` | 整形せずに保存 1 回 | I2 |

## 受けいれ条件

- A1：描画方式を Canvas にし、Golem の LSP が誤りを出す `.gm` を開くと、その行の余白に印が出て、印に重ねると LSP の診断が出る。
- A2：描画方式を Canvas にし、設定の「⌘S で整形する」を入れて、整形で変わるプロジェクトの `.gm` を ⌘S で保存すると、整形した本文が保存される。

## テスト設計

- I1 は、LSP の診断を渡すかを決める関数を node のテストで確かめる。
- I2 は、⌘S の二つの道を、`formatAndSave` と保存を差し替えて呼ばれた回数を数え、node のテストで確かめる。
- テストの名前は `ADR 0230 I<番号>: ` で始める。
- A1 と A2 は、試験用の識別子でビルドした Aleph で手で確かめる。
  1. 設定で描画方式を Canvas にする。
  2. 閉じていないブロックなど、Golem の LSP が誤りを出す `.gm` を開き、余白の印と吹き出しを確かめる (A1)。
     印が出なければ、Golem の LSP が `didChange` のたびに診断を送り直すかを確かめる。
  3. 設定の「⌘S で整形する」を入れ、余分な空行を含むプロジェクトの `.gm` を ⌘S で保存し、保存したファイルが整形されていることを確かめる (A2)。

## トレードオフ

- Golem の LSP が `didChange` のたびに診断を送り直さないと、Canvas エディタでは、本文を変えた後に LSP の診断が戻らない (未確認)。
  A1 で確かめる。
- 補完が無いので、Canvas エディタでは、Golem の記法を手で打つ。

## 参考文献

- [ADR 0145: Canvas からシートを整形する](0145-format-sheets-from-canvas.md)
- [ADR 0197: Canvas のエディタを、読み上げとキーボードで使えるようにする](0197-canvas-editor-accessibility.md)
- [ADR 0227: Canvas エディタでも panini で検査し、panini の行に「再読み込み」を置く](0227-run-panini-in-the-canvas-editor-and-reload-it.md)
