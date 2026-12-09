# ADR 0227: Canvas エディタでも panini で検査し、panini の行に「再読み込み」を置く

Status: superseded-pending [{"part":"実装すること の シートの検査","by":["docs/adr/0231-check-and-follow-wiki-links-in-the-canvas-editor.md"],"kind":"supplement"}]

## 文脈

[ADR 0223](0223-proofread-with-panini-as-an-experiment.md) は、設定のトグルを入れたときに、`.gm`、`.md`、`.txt` のシートを panini で検査し、診断として出すと決めた。
しかし、メンテナーの Aleph では、トグルを入れても panini の診断が出なかった。
メンテナーの設定は、エディタの描画方式を Canvas にしていた。
Canvas エディタは、panini の検査を取り付けない。

また、メンテナーは、設定の panini のバイナリの行に「再読み込み」を置くことを求めた。
Golem、shem、ktav、Sofel の行には、[ADR 0112](0112-reload-golem-and-shem-binaries.md) の「再読み込み」がある。
panini の行には、「選択」と「デフォルトに戻す」しかない。

そこで、panini の検査を、通常のエディタと Canvas エディタの両方で動く形に移し、panini の行に「再読み込み」を足す。

## 調査した事項

調べた版は 402da89 である。

- メンテナーの設定 (`~/Library/Application Support/dev.tett23.aleph/config.json`) は、`experimentalPanini` が `true`、`paniniPath` が `/Users/tett23/.local/bin/panini`、`editorRenderer` が `canvas` である。
- `paniniPath` の panini は、一時のディレクトリに置いた `.gm` のシートに `panini lint sheet.gm --lang ja --json` をかけると、診断の JSON を 44 行出して終了コード 1 で終わった。
  panini そのものは動く。
- `panini_lint` は、呼ばれるたびにアプリのキャッシュのディレクトリの下に `panini/<呼び出しごとの名前>` を作る ([src-tauri/src/panini.rs](https://github.com/tett23/aleph/blob/402da89/src-tauri/src/panini.rs) の `fresh_dir`)。
  メンテナーの Aleph のキャッシュのディレクトリ (`~/Library/Caches/dev.tett23.aleph`) には `panini` が無い。
  試験用のビルドのキャッシュのディレクトリ (`~/Library/Caches/dev.tett23.aleph.qa-main`) には `panini` がある。
  メンテナーの Aleph では、`panini_lint` が一度も検査を動かしていない。
- panini の検査は、エディタの拡張 (`ctx.editorPlugins`) として登録している ([app/paninimount.ts:29](https://github.com/tett23/aleph/blob/402da89/app/paninimount.ts#L29))。
- エディタを作る処理は、Canvas エディタを使うときに `canvasTrial(...)` を返して終わる ([app/editor/host.ts:44](https://github.com/tett23/aleph/blob/402da89/app/editor/host.ts#L44))。
  エディタの拡張を渡すのは、通常のエディタを作る道だけである ([app/editor/host.ts:81](https://github.com/tett23/aleph/blob/402da89/app/editor/host.ts#L81))。
  Canvas エディタのソース (app/editor/canvas-trial/) に `editorPlugins` は出てこない。
- Canvas エディタが出す診断は、Golem の `lint` の結果だけである。
  行ごとにまとめ、余白の印と、印に重ねたときの吹き出しで出す ([app/editor/canvas-trial/host.ts:243-275](https://github.com/tett23/aleph/blob/402da89/app/editor/canvas-trial/host.ts#L243-L275))。
- 試験用のビルドで、`paniniPath` と `experimentalPanini` を同じにして `.gm` を開くと、通常のエディタでは panini の診断が出た。
  設定に `editorRenderer: "canvas"` を足して開き直すと、panini の診断は出ず、キャッシュの `panini` の更新の時刻も変わらなかった。
- 設定の panini の行は、欄、「選択」、「デフォルトに戻す」を持つ ([app/paninimount.ts](https://github.com/tett23/aleph/blob/402da89/app/paninimount.ts) の `pathRow`)。
  ほかのツールの行は「選択」「再読み込み」「デフォルトに戻す」を持つ ([app/tools.ts:28-30](https://github.com/tett23/aleph/blob/402da89/app/tools.ts#L28-L30))。
- panini は、`panini_lint` が呼ばれるたびに、設定のパスか探す順で実行ファイルを探す ([src-tauri/src/panini.rs](https://github.com/tett23/aleph/blob/402da89/src-tauri/src/panini.rs) の `find`)。
  一度見つけたパスを覚えておく処理は無い。
  panini は版を出すオプションを持たない (`panini --version` は `Unknown command: --version` を出す)。
- Canvas エディタでは、ほかのエディタの拡張 (LSP、文章の検査、和文の組みの検査、Wiki リンク、画像の貼り付けなど) も取り付けない。

- 通常のエディタは、診断が変わると、下部パネルとステータスバーを描きなおす ([app/editor/host.ts:72](https://github.com/tett23/aleph/blob/402da89/app/editor/host.ts#L72))。
  下部パネルの「問題」とステータスバーの件数は、エディタの `edit.diagnostics()` を読む ([app/problemsmount.ts:39](https://github.com/tett23/aleph/blob/402da89/app/problemsmount.ts#L39)、[286-287](https://github.com/tett23/aleph/blob/402da89/app/problemsmount.ts#L286-L287))。
  Canvas エディタは `edit` に `null` を返す ([app/editor/canvas-trial/host.ts:431](https://github.com/tett23/aleph/blob/402da89/app/editor/canvas-trial/host.ts#L431))。
- Golem の `lint` の重大度は `error`、`warning`、`notice`、`info` で ([app/diag/parse.ts:5](https://github.com/tett23/aleph/blob/402da89/app/diag/parse.ts#L5))、エディタの診断の重大度は `error`、`warning`、`info`、`hint` である ([app/ed/diag.ts:5](https://github.com/tett23/aleph/blob/402da89/app/ed/diag.ts#L5))。
- Canvas エディタの `lint` の結果は、余白の印と吹き出しのほかに、キャレットの行の問題を出すキーボードのホバーと、読み上げの行の説明にも使う ([app/editor/canvas-trial/host.ts:263-319](https://github.com/tett23/aleph/blob/402da89/app/editor/canvas-trial/host.ts#L263-L319)、[ADR 0197](0197-canvas-editor-accessibility.md))。
- 今は、パスを「選択」、欄への入力、「デフォルトに戻す」で変えると、保存の後に開いているシートを検査し直す ([app/paninimount.ts](https://github.com/tett23/aleph/blob/402da89/app/paninimount.ts) の `onClick` と `onChange` の `panini.toggled()`)。
- [ADR 0223](0223-proofread-with-panini-as-an-experiment.md) は、panini の失敗を設定の節にだけ出し、トーストは出さないと決めた。
- バイナリのパスを欄に打ったときの確かめのダイアログの肯定のボタンは「使う」である ([src-tauri/src/lib.rs:1653-1658](https://github.com/tett23/aleph/blob/402da89/src-tauri/src/lib.rs#L1653-L1658))。

## 実装すること

### シートの検査

- `ctx` に、**検査の登録** の一覧 `ctx.sheetChecks` を足す。
  検査の登録は、シート (`Doc`) を受け、そのシートで動かす **検査** か、動かさないときは `null` を返す関数である。
  検査は、**検査の口** を受けて、後始末の関数を返す関数である。
- 検査の口は、次の三つを持つ。
  - `text()`：今の本文。
  - `listen(f)`：本文が変わるたびに `f` を呼び、呼ばなくする関数を返す。
  - `setDiagnostics(list, source)`：出どころ `source` の診断を `list` に置き換える。ほかの出どころの診断は残す。
- 通常のエディタと Canvas エディタは、エディタを作ったときに、`ctx.sheetChecks` のそれぞれの検査の登録が返した検査に検査の口を渡す。
  エディタを閉じたとき (`Editor.destroy()` が呼ばれたとき) に、後始末を呼ぶ。
- panini の検査は、`ctx.editorPlugins` から `ctx.sheetChecks` に移す。
  検査の時機、一つのシートで同時に動かす数、失敗したときの扱いは、[ADR 0223](0223-proofread-with-panini-as-an-experiment.md) のとおりとする。
- ほかのエディタの拡張は、この ADR では移さない。

### Canvas エディタの診断

- Canvas エディタは、検査の口の `setDiagnostics` で受けた診断を、出どころごとに覚える。
- 受けた診断は、Golem の `lint` の結果と同じく、行ごとの余白の印、印に重ねたときの吹き出し、キーボードのホバー、読み上げの行の説明に出す ([ADR 0197](0197-canvas-editor-accessibility.md))。
  一つの行に両方があるときは、一つの印にまとめる。
- 吹き出しとホバーでは、重大度を `error`、`warning`、`notice`、`info`、`hint` の順に並べる。
  同じ重大度では、Golem の `lint` を先に、検査の口の診断をその後に、それぞれ受けた順に並べる。
- 本文が変わったら、検査の口で受けた診断を、すべての出どころについて捨てる。
  panini は本文が変わると検査し直すので、古い位置の診断を出し続けないためである。
- `Editor` の型に、省略できる `diagnostics()` を足す。
  通常のエディタは `edit.diagnostics()` を返し、Canvas エディタは検査の口で受けた診断を、1 から数える行と列と出どころを付けて返す。
  下部パネルの「問題」とステータスバーの件数は、`Editor` の `diagnostics()` を読む。
- Canvas エディタは、検査の口の診断が変わったとき (受けたときと、本文が変わって捨てたとき) に、下部パネルとステータスバーを描きなおす。

### panini の行の「再読み込み」

- 設定の panini の行に、「選択」「再読み込み」「デフォルトに戻す」をこの順で並べる。
- Rust の側に、新しいコマンド `panini_find` を足す。
  そのときの設定と探す順で panini の実行ファイルを探し、見つけたパスを返すか、`panini_lint` と同じ「panini が見つかりません。パスを選んでください。」の誤りを返す。
  メインのウィンドウの組だけに許す。
- **panini の再読み込み** は、次を行う。
  1. `panini_find` で panini の実行ファイルを探す。
  2. 見つかれば、節に出している panini の誤りの文を消す。
     トグルが入っていれば、開いている panini の対象のシート (`.gm`、`.md`、`.txt`) ごとに、検査を一度求める (動いている検査があれば、[ADR 0223](0223-proofread-with-panini-as-an-experiment.md) のとおり返った後に一度だけ動かす)。
     「panini を読み込みなおしました：<パス>」と、情報の通知で知らせる。
  3. 見つからなければ、シートの検査は求めない。
     トグルが入っていれば、節に誤りの文を出す。
     トグルによらず、「panini を読み込みなおせませんでした。設定の「実験的な機能」の「panini」で、panini の場所を確かめてください（<誤りの文>）」とエラーの通知で知らせる。
- 「再読み込み」を押したときは、panini の再読み込みを行う。
- 「選択」、欄への入力、「デフォルトに戻す」で、Rust の側が設定のパスを書いたときは、今の `panini.toggled()` に代えて、panini の再読み込みを一度行う。
  確かめで断られるなどして Rust の側が書かなかったときは、行わない。
- 検査の時機の失敗は、[ADR 0223](0223-proofread-with-panini-as-an-experiment.md) のとおり節にだけ出し、通知しない。
  通知を出すのは、利用者が「再読み込み」を押したときと、パスを変えたときに限る。

### 文書とそのほか

- 仕様書の「panini による検査（実験的な機能）」と、設定の「panini」の節の記述を、この ADR に合わせて直す。
- 仕様書のエラーの文の一覧に、「panini を読み込みなおせませんでした。…」の文を足す ([ADR 0189](0189-say-what-to-do-next-in-error-messages.md))。
- [ADR 0223](0223-proofread-with-panini-as-an-experiment.md) のステータスの行に、「実装すること」の失敗の扱いへの補足として、この ADR を記録する。

## 実装しないこと

- ほかのエディタの拡張 (LSP、文章の検査、和文の組みの検査、Wiki リンク、画像の貼り付けなど) を Canvas エディタで動かすこと。
  拡張ごとに Canvas エディタに要るものが違うので、それぞれ別の ADR で決める。
- 本文が変わったときに、Canvas エディタで panini の診断の位置を動かして出し続けること。
- panini の版を出すこと。
  panini は版を出すオプションを持たない。

## 不変条件

- I1：通常のエディタも Canvas エディタも、`ctx.sheetChecks` の検査の登録が返したそれぞれの検査を、エディタを作ったときに一度だけ動かし、`destroy()` のときに後始末を一度だけ呼ぶ。
  `null` を返した登録には、何も動かさない。
- I2：Canvas エディタの `setDiagnostics(list, source)` は、出どころ `source` の診断だけを置き換え、ほかの出どころの診断を残す。
- I3：Canvas エディタは、本文が変わると、検査の口で受けたすべての出どころの診断を捨てる。
- I4：Canvas エディタの一つの行の印は、Golem の `lint` と検査の口の診断のどちらがあっても一つで、吹き出しは `error`、`warning`、`notice`、`info`、`hint` の順に、同じ重大度では `lint` を先に並べる。
- I5：panini の再読み込みで panini が見つかれば、節の誤りの文は空になる。
  トグルが入っているときだけ、開いている panini の対象のシートごとに検査を一度求め、対象でないシートには求めない。
- I6：panini の再読み込みで panini が見つからなければ、シートの検査を求めず、エラーの通知を一つ出す。
  節の誤りの文は、トグルが入っているときだけ出す。
- I7：パスを変える操作で Rust の側が設定のパスを書いたときは、panini の再読み込みを一度だけ行い、書かなかったときは行わない。
- I8：`panini_find` は、panini が見つからないとき、`panini_lint` と同じ文を返す。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `ctx.sheetChecks` が空 | 何も動かない | I1 |
| 検査が一つ、通常のエディタで開いて閉じる | 一度動き、後始末が一度呼ばれる | I1 |
| 検査が一つ、Canvas エディタで開いて閉じる | 一度動き、後始末が一度呼ばれる | I1 |
| `null` を返す登録 | 動かず、後始末も呼ばれない | I1 |
| `panini` の診断が 2 件ある所に、`other` の診断を 1 件置く | `panini` の 2 件と `other` の 1 件 | I2 |
| `panini` の診断に空の一覧を置く | `panini` の診断が 0 件、ほかは残る | I2 |
| `panini` が 1 件、`other` が 1 件あるときに本文を 1 字変える | 0 件、印も無い | I3 |
| 本文を変えた後に `panini` の 1 件を受ける | `panini` の 1 件だけ | I3 |
| 同じ行に `lint` の `warning` と `panini` の `error` | 印は一つ、`error`、`warning` の順 | I4 |
| 同じ行に `lint` の `notice` と `panini` の `hint` | `notice`、`hint` の順 | I4 |
| 同じ行に `lint` の `warning` と `panini` の `warning` | `lint`、`panini` の順 | I4 |
| 見つかる、トグルが入っている、`.gm` と `.md` と `.toml` が開いている | 誤りの文が空、検査を求めるのは 2 回 | I5 |
| 見つかる、トグルが切れている | 誤りの文が空、検査を求めるのは 0 回 | I5 |
| 見つからない、トグルが入っている | 誤りの文が出る、通知が 1 つ、検査は 0 回 | I6 |
| 見つからない、トグルが切れている | 誤りの文は空、通知が 1 つ、検査は 0 回 | I6 |
| 「選択」で Rust の側がパスを書く (前と同じパスでも) | 再読み込みが 1 回 | I7 |
| 欄への入力で確かめが断られる | 再読み込みが 0 回 | I7 |
| 「デフォルトに戻す」で Rust の側がパスを空にする | 再読み込みが 1 回 | I7 |
| panini が見つからない | `panini_find` と `panini_lint` の文が同じ | I8 |

## 受けいれ条件

- A1：エディタの描画方式を Canvas にし、panini のトグルを入れて、二重の助詞 (「彼はは走った。」) を含む `.gm` を開くと、その行の余白に印が出て、印に重ねると panini の診断が出る。
  下部パネルの「問題」とステータスバーの件数にも、出どころ `panini` の診断が出る。
- A2：設定の panini の行で「再読み込み」を押すと、「panini を読み込みなおしました：<パス>」の通知が出る。
  パスを存在しないものに変えると、節に誤りの文が出て、エラーの通知が出る。

## テスト設計

- I1 は、通常のエディタと Canvas エディタを作る処理に、呼ばれた回数を数える検査を渡し、作って `destroy()` して数を確かめる。
- I2 から I4 は、Canvas エディタの診断を覚えて並べる部分を、DOM を使わない関数に分け、node のテストで確かめる。
- I5 から I7 は、panini の再読み込みを、`panini_find`、シートの一覧、検査、通知を引数で受ける関数に分け、node のテストで確かめる。
- I8 は、Rust の単体テストで確かめる。
- テストの名前は、node のテストでは `ADR 0227 I<番号>: ` で始め、Rust のテストでは `adr0227_i<番号>_<内容>` の形にする。
- A1 と A2 は、試験用の識別子でビルドした Aleph で手で確かめる。
  1. 設定で描画方式を Canvas にし、panini のトグルを入れる。
  2. 「彼はは走った。」を含む `.gm` を開き、余白の印、吹き出し、「問題」の一覧、ステータスバーの件数を確かめる (A1)。
  3. 設定の panini の行で「再読み込み」を押し、通知を確かめる。
     パスの欄に存在しないパスを入れて確かめのダイアログで「使う」を選び、節の誤りの文とエラーの通知を確かめる (A2)。

## トレードオフ

- panini の検査を `ctx.editorPlugins` から外すと、エディタの拡張と、シートの検査の二つの一覧ができる。
  ただし、検査の口は本文と診断だけを扱うので、Canvas エディタにも通常のエディタにも同じ形で渡せる。
  エディタの拡張は、キーや補完など通常のエディタに固有のものを含むので、Canvas エディタにそのままは渡せない。
- Canvas エディタでは、本文を変えてから panini の結果が届くまで (入力が止まって 700 ミリ秒の後に検査が始まる)、panini の診断が消える。
  通常のエディタより印がちらつく。
- 利用者が押したときの失敗だけを通知するので、検査の時機の失敗は、[ADR 0223](0223-proofread-with-panini-as-an-experiment.md) のとおり設定の節を開くまで気づかない。
- Canvas エディタで動かない拡張は、ほかにも残る。
  文章の検査 (表記の揺れなど) と LSP の診断が Canvas エディタで出ないことは、この ADR では直さない。

## 参考文献

- [ADR 0112: 設定から Golem と shem のバイナリを読み込みなおし、デフォルトに戻す](0112-reload-golem-and-shem-binaries.md)
- [ADR 0189: エラーと警告の文に、何が起きたかと、次に何をすればよいかを書く](0189-say-what-to-do-next-in-error-messages.md)
- [ADR 0197: Canvas のエディタを、読み上げとキーボードで使えるようにする](0197-canvas-editor-accessibility.md)
- [ADR 0223: panini による文章の検査を実験的な機能として足す](0223-proofread-with-panini-as-an-experiment.md)
- [ADR 0225: 設定の画面に「実験的な機能」の群を置く](0225-add-an-experimental-group-to-settings.md)
