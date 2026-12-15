# ADR 0223: panini による文章の検査を実験的な機能として足す

Status: superseded [{"part":"実装すること の 設定","by":["docs/adr/0225-add-an-experimental-group-to-settings.md"]},{"part":"実装すること の 文書","by":["docs/adr/0225-add-an-experimental-group-to-settings.md"]},{"part":"テスト設計 の A1 の手順","by":["docs/adr/0225-add-an-experimental-group-to-settings.md"]},{"part":"実装すること の 画面 の 失敗の扱い","by":["docs/adr/0227-run-panini-in-the-canvas-editor-and-reload-it.md"],"kind":"supplement"},{"part":"実装すること の 実行ファイルの探し方 の、設定の節に出す誤りの文","by":["docs/adr/0189-say-what-to-do-next-in-error-messages.md"],"kind":"supplement"}]

## 文脈

panini (https://github.com/tett23/panini-lint) は、メンテナーが作っている文章の検査のツールである。
まだリリースが無く、PoC の段階にある。
メンテナーは、Aleph で原稿を書きながら panini を使い、その結果を見て PoC を直したい。

Aleph には、TypeScript で書いた文章の検査がすでにある ([ADR 0030](0030-spelling-and-grammar.md))。
panini はこれを置き換えるものではなく、別の出どころの診断として並べて試す。
PoC の出力の形と振る舞いは変わりうるので、この機能は実験的なものとし、設定の画面のトグルで入れたときだけ動かす。

## 調査した事項

調べた版は、Aleph の dbae8dd と、panini のメンテナーの手元の PoC (`poc/`、まだコミットされていない) である。
PoC は手元で `cargo build --release` してから動かした。
PoC のビルドが作る実行ファイルの名前は `panini-lint` だが、Aleph が呼ぶコマンドの名前は `panini` とすると、メンテナーが決めた。
以下では、PoC の実行ファイルを `panini` と書く。

### panini の PoC の出力

- 使い方は `panini lint <FILE> [--lang ja|en|zh|ko|jbo] ... [--json]` である (`print_usage` の出力)。
  ファイルを引数に取り、標準入力は読まない。
- `--json` を付けると、一つの診断を一行の JSON で出す。
  一行の形は `{"path","line","col","range":[始め,終わり],"severity","code","message"}` で、直しの候補があるときは `suggestion` を足す (`poc-core/src/diag.rs` の `diag_to_json`)。
- `range` は、ファイルの UTF-8 のバイトの位置である。
  `これはペンです。これはペンだ。\n\n彼はは走った。\n` を渡すと、`{"…","line":3,"col":3,"range":[53,56],"severity":"error","code":"P02001","message":"助詞が連続しています (二重助詞候補)"}` を出した。
  53 から 56 は、三行目の二つ目の「は」の UTF-8 のバイトの範囲に当たる。
- 終了コードは、エラーの診断があるときに 1、無いときに 0 だった。
  `窓が見れる。` を渡すと、`warning` の `P02004` と `notice` の `P02002` を出し、終了コードは 0 だった。
- `severity` の値は `error`、`warning`、`notice`、`info` の四つで、`hint` は無い (`poc-core/src/diag.rs` の `Severity`)。
- 拡張子が `.gm` と `.md` のファイルは、それぞれの形式として読む。
- 既定で、作業ディレクトリから見た `.panini/cache` を読み、そこにあるモデルを使う (`poc-cli/src/main.rs`)。
  そのため、作業ディレクトリによって結果が変わりうる。
- `panini lsp` で LSP のサーバーとして動き、`textDocument/didOpen` と `didChange` を受ける。
  位置は UTF-16 で返す (`poc-cli/src/lsp.rs`)。

### Aleph の文章の検査と診断

- 文章の検査は、gm、md、txt のシートで、開いたときと、入力が 700ms 止まったときに動く ([app/proofreadmount.ts:14](https://github.com/tett23/aleph/blob/dbae8dd/app/proofreadmount.ts#L14)、[63-77](https://github.com/tett23/aleph/blob/dbae8dd/app/proofreadmount.ts#L63-L77))。
  古い本文に対する結果は、世代の番号で捨てる。
- エディタの診断は `{ from, to, severity, message, source? }` で、`from` と `to` は UTF-16 の位置である ([app/ed/diag.ts:5-6](https://github.com/tett23/aleph/blob/dbae8dd/app/ed/diag.ts#L5-L6))。
- 診断は出どころごとに重ね、ほかの出どころの診断を置き換えない。
  どれもステータスバーの数と下部パネルの「問題」に出る ([docs/specifications.md:546](https://github.com/tett23/aleph/blob/dbae8dd/docs/specifications.md#L546))。
- 今の検査は、30 万字を超えるシートを検査しない ([app/proofreadmount.ts:15](https://github.com/tett23/aleph/blob/dbae8dd/app/proofreadmount.ts#L15)、[30-35](https://github.com/tett23/aleph/blob/dbae8dd/app/proofreadmount.ts#L30-L35))。
- 下部パネルの「問題」の行は `code` の欄を持つが、エディタの診断から作る行では常に空である ([app/problemsmount.ts:33-44](https://github.com/tett23/aleph/blob/dbae8dd/app/problemsmount.ts#L33-L44))。
- LSP のサーバーはプロジェクトごとに一つで、golem に決め打ちである ([src-tauri/src/lib.rs:2685-2694](https://github.com/tett23/aleph/blob/dbae8dd/src-tauri/src/lib.rs#L2685-L2694))。

### 外部のツールと設定

- 外部のツールの実行ファイルは、設定のパスがあればそれだけを使い、無ければ同梱、`~/.local/bin`、Homebrew、`PATH` の順に探す ([src-tauri/src/process.rs:100-142](https://github.com/tett23/aleph/blob/dbae8dd/src-tauri/src/process.rs#L100-L142))。
- Rust の側だけが書く設定の鍵は `PATHS` に並べ、画面からの保存ではその鍵の値を空にすることだけを受け付ける ([src-tauri/src/guard.rs:420-428](https://github.com/tett23/aleph/blob/dbae8dd/src-tauri/src/guard.rs#L420-L428)、[505-517](https://github.com/tett23/aleph/blob/dbae8dd/src-tauri/src/guard.rs#L505-L517))。
  ツールの名前から鍵を引くのは `binary_key` である ([src-tauri/src/guard.rs:543-553](https://github.com/tett23/aleph/blob/dbae8dd/src-tauri/src/guard.rs#L543-L553))。
- Claude Code と Codex のコネクタは、設定の値、`~/.local/bin`、Homebrew、ログインシェルの PATH の順に実行ファイルを探す ([docs/specifications.md:434](https://github.com/tett23/aleph/blob/dbae8dd/docs/specifications.md#L434))。
  GUI のアプリは、ログインシェルの PATH を受け取らない ([src-tauri/src/process.rs:1-3](https://github.com/tett23/aleph/blob/dbae8dd/src-tauri/src/process.rs#L1-L3))。
- ロードマップの「日本語の形態素解析による文章の検査」は、二重助詞などの検査を、まだ無いものとして挙げている ([docs/roadmap.md:7-12](https://github.com/tett23/aleph/blob/dbae8dd/docs/roadmap.md#L7-L12))。
- 英語の綴りの検査のコマンド `spell_check` は、メインのウィンドウの組だけが許す ([src-tauri/permissions/windows.toml:67](https://github.com/tett23/aleph/blob/dbae8dd/src-tauri/permissions/windows.toml#L67))。
- 設定の画面のトグルは `toggle(key, on)` で書き、押すと値を反転して config.json に保存する ([app/proofreadmount.ts:111-146](https://github.com/tett23/aleph/blob/dbae8dd/app/proofreadmount.ts#L111-L146))。
- 「実験的」の設定の群やフラグは無い。
  Aleph プラグインの節が、実験的な機能であることを注記で示している ([app/plugins/mount.ts:154](https://github.com/tett23/aleph/blob/dbae8dd/app/plugins/mount.ts#L154))。

## 実装すること

### 設定

- config.json に `experimentalPanini` (真偽値、既定は偽) を足す。
  欠けた値と真偽値でない値は、偽として読む。
- `experimentalPanini` は app/config.ts の設定の読み込みで読む。
- 設定の画面の「オプション」の群に、「実験的な機能」の節を足す。
  節は新しいモジュール app/paninimount.ts が受け持つ。
  節には、トグル「panini で文章を検査する」、panini の実行ファイルのパスの行、注記の三つを置く。
  注記の文は「実験的な機能で、将来のリリースで変えるか廃止する場合があります。」とする。
- パスの鍵は `paniniPath` とし、`guard.rs` の `PATHS` と `binary_key` に足す。
  ほかのツールと同じく、Rust の側だけが書き、画面からの保存では空にすることだけを受け付ける。
- パスの行には、欄への手入力、「選択」、「デフォルトに戻す」を置く。
  手入力は `set_binary` がネイティブの確認のダイアログを出し、「選択」は `choose_binary` がネイティブのダイアログを開く。
  どちらも `panini` を受け付けるように足す。

### 実行ファイルの探し方

- `paniniPath` があれば、それだけを使う。
- 無ければ、Claude Code と Codex のコネクタと同じく、`~/.local/bin`、Homebrew、ログインシェルの PATH の順に、`panini` を探す。
  同梱はしない。
- 見つからないときは、`panini_lint` がプロセスを起こさずに、見つからないことを表す誤りを返す。
  画面はこの誤りを受けて、設定の節に「panini が見つかりません。パスを選んでください。」と出す。

### 検査の動かし方

- Rust に `panini_lint(text, kind)` のコマンドを足す。
  `kind` は `gm`、`md`、`txt` のどれかで、ほかは拒む。
- コマンドは、アプリのキャッシュの下に呼び出しごとの新しいディレクトリを作り、本文を `sheet.<kind>` に書く。
  そのディレクトリを作業ディレクトリにして、`panini lint <そのファイル> --lang ja --json` を動かす。
  空の作業ディレクトリにするのは、作業ディレクトリの `.panini/cache` で結果が変わらないようにするためである。
  引数はこの形に決め、画面からは変えられない。
  終わったら、成否によらずそのディレクトリを消す。
- 10 秒で終わらなければ、プロセスを止めて失敗とする。
- 終了コードが 0 か 1 で、標準出力のどの行も上の JSON の形に読めれば成功とする。
  それ以外は失敗とし、標準エラー出力の初めの一行を誤りの文に添える。
- 成功のとき、各行を診断に変えて返す。
  `range` のバイトの位置を、本文の UTF-16 の位置に変える。
  範囲が本文の外にあるか、文字の境目に無い行は捨てる。
  `severity` は `error` と `warning` をそのまま使い、`notice` と `info` とほかの値は `info` とする。
  文は `<message> (<code>)` とし、エディタの診断の型は変えない。
  そのため、「問題」の行の `code` の欄は空のままで、コードは文の末尾に出る。
- このコマンドは、`spell_check` と同じく、メインのウィンドウの組だけに許す。

### 画面

- トグルが入っているとき、gm、md、txt のシートで、今の文章の検査と同じ時機 (開いたとき、入力が 700ms 止まったとき) に `panini_lint` を呼ぶ。
  今の文章の検査の入り切りとは別に動く。
  ほかの種類のシートでは呼ばない。
- 30 万字を超えるシートでは、今の検査と同じく呼ばず、`panini` の診断を消す。
- 一つのシートで同時に動かすプロセスは一つまでとする。
  動いている間に呼ぶ時機が来たら、返った後に一度だけ呼び直す。
- 結果は出どころ `panini` の診断として描く。
  返った時点で、トグルが切れているか、本文が呼んだ時点と違うときは、結果を捨てる。
- 失敗したときは、そのシートの `panini` の診断を消し、誤りの文を設定の節に出す。
  トーストは出さない。
- トグルを切ると、開いているすべてのシートの `panini` の診断を消す。
  入れると、開いているシートをすぐ検査する。

### 文書

- 仕様書の「文章の検査」の節に、panini の検査を足す。
- 仕様書の設定の節に、「実験的な機能」の節と `experimentalPanini` を足す。
- 仕様書の、Rust の側だけが足し変える設定の一覧に、`paniniPath` を足す。
- `panini_lint` を `src-tauri/build.rs` の `COMMANDS` と、`windows.toml` の `window-main` に足す。
  仕様書の「メインのウィンドウは…ほかのすべてを呼べる」の文は変わらない。
- ロードマップの「日本語の形態素解析による文章の検査」の項目は残す。
  この ADR の検査は実験的なもので、その項目を満たすかは panini のリリースの後に決める。

## 実装しないこと

- panini の LSP のサーバーをつなぐこと。
  Aleph の LSP はプロジェクトごとに golem の一つだけを持つので、二つ目のサーバーには別の ADR が要る。
- 直しの候補 (`suggestion`) を当てること、`panini explain` を出すこと。
- 日本語のほかの言語、panini の設定やプロファイルを画面から選ぶこと。
- panini を同梱すること、SHA-256 で固定すること ([ADR 0206](0206-pin-bundled-tools-by-sha256.md))。
  リリースが出てから決める。
- 今の文章の検査 ([ADR 0030](0030-spelling-and-grammar.md)) を変えること。

## 不変条件

- I1: `experimentalPanini` が偽のあいだは、panini のプロセスを起こさず、どのシートにも出どころ `panini` の診断が無い。
  トグルを切る前に呼んだ結果が切った後に返っても描かない。
- I2: `panini_lint` が起こすプロセスの引数は、常に `lint`、一時ファイルのパス、`--lang`、`ja`、`--json` の五つで、作業ディレクトリは一時ファイルの親である。
  コマンドが返った後に、そのディレクトリは残らない。
- I3: 成功のときの各診断の `from` と `to` は、元の行の `range` のバイトの位置を本文の UTF-16 の位置へ変えた値と等しい。
  本文の外を指す行と、文字の境目に無い位置を含む行は返さない。
- I4: 終了コードが 0 と 1 のほかのとき、時間切れのとき、JSON に読めない行があるときは、診断を返さずに失敗を返す。
- I5: 画面は、呼んだ時点の本文と今の本文が違う結果を描かない。
- I6: 出どころ `panini` の診断を描くときと消すときに、ほかの出どころの診断は変わらない。
- I7: `kind` が gm、md、txt のほかのときは、プロセスを起こさずに誤りを返す。
- I8: 画面からの保存では、`paniniPath` を足すことも空でない値に変えることもできない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| config.json に `experimentalPanini` が無い | 偽として読み、panini を起こさない | I1 |
| トグルを入れて、診断の無い本文 (終了コード 0、出力なし) | 診断は空で、成功 | I2, I3 |
| 三行目の「彼はは」の二つ目の「は」に `range` [53,56] | `from` と `to` がその「は」の UTF-16 の位置 | I3 |
| `range` の終わりが本文のバイト数をちょうど指す | その行を返す | I3 |
| `range` の終わりが本文のバイト数を一つ超える | その行を捨てる | I3 |
| `range` が多バイト文字の途中を指す | その行を捨てる | I3 |
| 終了コード 2 | 診断を返さず失敗 | I4 |
| 一行だけ JSON に読めない | 診断を返さず失敗 | I4 |
| 10 秒を超える | プロセスを止めて失敗、一時ファイルは残らない | I2, I4 |
| 結果が返る前に本文を変える | 古い結果を描かない | I5 |
| 結果が返る前にトグルを切る | 結果を描かない | I1 |
| `severity` が `notice` | `info` として描く | I3 |
| 画面から `paniniPath` を `/tmp/evil` にして保存する | 元の値のまま | I8 |
| 画面から `paniniPath` を空にして保存する | 空になる | I8 |
| 文章の検査と LSP の診断があるシートでトグルを切る | `panini` の診断だけが消える | I6 |
| `kind` が `emet` | プロセスを起こさずに誤りを返す | I7 |

## 受けいれ条件

- A1: panini の HEAD をビルドしたマシンで、設定の画面でトグルを入れ、md のシートに「彼はは走った。」と書くと、二つ目の「は」に波線が出て、下部パネルの「問題」に、文の末尾が `(P02001)` の行が出る。
  トグルを切ると、その波線と行が消え、今の文章の検査の診断は残る。

## テスト設計

- I2、I3、I4、I7 は、Rust の単体テストで確かめる。
  JSON の行を診断に変える関数と、引数を組み立てる関数を純粋な関数として切り出し、境界の表の行を入力にする。
  プロセスを起こす部分は、テストの中で作る偽の実行ファイル (決めた出力と終了コードを返すシェルスクリプト、または眠り続けるもの) で確かめ、一時ファイルが残らないことも見る。
- I8 は、`guard.rs` の `merge` の単体テストで確かめる。
- I1、I5、I6 は、TypeScript のテストで、`panini_lint` を偽の関数に置き換えて確かめる。
  I1 は、設定の読み込みと、トグルが偽のあいだ偽の関数が呼ばれないことと、返る前にトグルを切った結果が描かれないことを見る。
  I5 は、偽の関数が返る前に本文を変え、描かれないことを見る。
  I6 は、ほかの出どころの診断を置いたエディタで、`panini` の診断を描いて消し、ほかの出どころが残ることを見る。
- テストの名前は `adr0223_i1_…` と `ADR 0223 I1: …` の形にする。
- A1 は、メンテナーが手で確かめる。
  1. panini の PoC を `cargo build --release` でビルドし、`panini` という名前で `~/.local/bin` などの探す場所に置くか、設定の画面のパスの行で選ぶ。
  2. 「実験的な機能」の節でトグルを入れ、md のシートに「彼はは走った。」と書いて、波線と「問題」の行を見る。
  3. トグルを切り、波線と行が消えることと、今の文章の検査の診断が残ることを見る。

## トレードオフ

- LSP ではなく CLI を使うので、入力が止まるたびにプロセスを起こし、本文を一時ファイルに書く。
  LSP なら差分を送るだけで済むが、Aleph の LSP は一つのサーバーしか持てず、それを変える方が大きい。
  PoC を試す段では、毎回の起動の時間は問題にならないと見た (推測であり、計測していない)。
- PoC の出力の形に合わせるので、panini の出力が変わると、この機能は失敗を出す。
  そのため、実験的な機能として既定で切り、失敗は設定の節にだけ出して、ほかの機能へ響かないようにする。

## 参考文献

- tett23/panini-lint: https://github.com/tett23/panini-lint
- [ADR 0030](0030-spelling-and-grammar.md)
- [ADR 0055](0055-problems-panel.md)
- [ADR 0205](0205-limit-app-commands-per-window.md)
- [ADR 0206](0206-pin-bundled-tools-by-sha256.md)
