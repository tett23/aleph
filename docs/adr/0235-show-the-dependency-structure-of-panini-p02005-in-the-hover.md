# ADR 0235: panini の P02005 のホバーに、その文の係り受けを出す

Status: accepted-pending

## 文脈

panini の P02005 は、修飾する語と、それが係る語のあいだが長いことを知らせる診断である ([ADR 0223](0223-proofread-with-panini-as-an-experiment.md))。
今のホバーは「修飾距離が長い可能性があります (距離 15 トークン > 上限 12)」のような一行の文だけを出す。
この文からは、どの語がどの語に係っていて、あいだに何が挟まっているかが分からない。
書き手は、文を直す前に、その係り受けを見たい。

panini には、文の係り受けを出す `panini deps` と `panini viz` がある。
この ADR は、P02005 のホバーに、その診断の文の係り受けを `panini deps` で読んで出すことを決める。

以下で**トークン**は、panini が本文を区切った単位をいう。
P02005 の距離は、トークンで数える。

## 調査した事項

### Aleph が panini を動かす仕組み

以下は、Aleph の main の 87b4c67 で読んだ。

Aleph は、Tauri のコマンド `panini_lint(text, kind)` で panini を動かす ([src-tauri/src/lib.rs:1225-1240](https://github.com/tett23/aleph/blob/87b4c67/src-tauri/src/lib.rs#L1225-L1240))。
引数は `lint`、一時ファイルのパス、`--lang`、`ja`、`--json` の五つに決まっている ([src-tauri/src/panini.rs:51-60](https://github.com/tett23/aleph/blob/87b4c67/src-tauri/src/panini.rs#L51-L60)、[ADR 0223](0223-proofread-with-panini-as-an-experiment.md) I2)。
出力の各行のうち、`range`、`severity`、`code`、`message` を読み、バイトの位置を UTF-16 の位置に変える ([src-tauri/src/panini.rs:31-42](https://github.com/tett23/aleph/blob/87b4c67/src-tauri/src/panini.rs#L31-L42)、[78-93](https://github.com/tett23/aleph/blob/87b4c67/src-tauri/src/panini.rs#L78-L93))。
画面に渡す診断は `from`、`to`、`severity`、`message` だけである ([src-tauri/src/panini.rs:22-29](https://github.com/tett23/aleph/blob/87b4c67/src-tauri/src/panini.rs#L22-L29))。
panini の `code` は、`message` の後ろに `(P02005)` の形で付く ([src-tauri/src/panini.rs:89](https://github.com/tett23/aleph/blob/87b4c67/src-tauri/src/panini.rs#L89))。
仕様書は、下部パネルの「問題」の行の `code` の欄を空のままにし、コードは文の末尾に出すと書く ([docs/specifications.md:599](https://github.com/tett23/aleph/blob/87b4c67/docs/specifications.md?plain=1#L599))。

画面の側では、診断は三つの型を通ってホバーに届く。

- 通常のエディタの診断の型 `Diag` は、`from`、`to`、`severity`、`message`、`source` を持つ ([app/ed/diag.ts:6](https://github.com/tett23/aleph/blob/87b4c67/app/ed/diag.ts#L6))。
- キーボードのホバーと読み上げが使う `Problem` は、`from`、`line`、`column`、`severity`、`message`、`rank` を持ち、`to` を持たない ([app/ed/a11y.ts:21](https://github.com/tett23/aleph/blob/87b4c67/app/ed/a11y.ts#L21))。
- Canvas のエディタの行の診断 `LineDiagnostic` は、行と列を持ち、`from` と `to` を持たない。検査の診断は、`code` を空にして載せる ([app/editor/canvas-trial/check-diagnostics.ts:13-14](https://github.com/tett23/aleph/blob/87b4c67/app/editor/canvas-trial/check-diagnostics.ts#L13-L14)、[57-62](https://github.com/tett23/aleph/blob/87b4c67/app/editor/canvas-trial/check-diagnostics.ts#L57-L62))。
  Canvas の余白の印の吹き出しは、`code` が空でなければ文の前に付ける ([app/editor/canvas-trial/diagnostic-hover.ts:41](https://github.com/tett23/aleph/blob/87b4c67/app/editor/canvas-trial/diagnostic-hover.ts#L41))。

診断をホバーに出す箇所は五つある。

- 通常のエディタの、本文にポインタを重ねたときのホバー ([app/ed/editor.ts:369](https://github.com/tett23/aleph/blob/87b4c67/app/ed/editor.ts#L369))
- 通常のエディタの、余白の印に重ねたときのホバー ([app/ed/editor.ts:386](https://github.com/tett23/aleph/blob/87b4c67/app/ed/editor.ts#L386))
- 通常のエディタのキーボードのホバー ([app/ed/editor.ts:527](https://github.com/tett23/aleph/blob/87b4c67/app/ed/editor.ts#L527))
- Canvas のエディタの、余白の印に重ねたときの吹き出し ([app/editor/canvas-trial/diagnostic-hover.ts:32-47](https://github.com/tett23/aleph/blob/87b4c67/app/editor/canvas-trial/diagnostic-hover.ts#L32-L47))
- Canvas のエディタのキーボードのホバー ([app/editor/canvas-trial/host.ts:341-364](https://github.com/tett23/aleph/blob/87b4c67/app/editor/canvas-trial/host.ts#L341-L364))

どの箇所も、診断ごとに `<div class="hover-diag">` を作り、文をエスケープして入れる。
ホバーは HTML を受け、作ったときの大きさで一度だけ置かれる ([app/ed/panels.ts:10-24](https://github.com/tett23/aleph/blob/87b4c67/app/ed/panels.ts#L10-L24))。
ホバーの全体は、高さが画面の半分を超えると縦にスクロールする ([app/style.css:248](https://github.com/tett23/aleph/blob/87b4c67/app/style.css#L248))。

アプリのコマンドは `build.rs` の一覧に載せ、ウィンドウの組ごとに許す ([src-tauri/build.rs:1-12](https://github.com/tett23/aleph/blob/87b4c67/src-tauri/build.rs#L1-L12)、[ADR 0205](0205-limit-app-commands-per-window.md)、[ADR 0214](0214-share-app-commands-between-sheet-and-tab-windows.md))。
`panini_lint` は、組の一覧に載っている ([src-tauri/permissions/windows.toml:75](https://github.com/tett23/aleph/blob/87b4c67/src-tauri/permissions/windows.toml#L75))。

仕様書は、一つのシートで同時に動かす panini を一つまでとする ([docs/specifications.md:592](https://github.com/tett23/aleph/blob/87b4c67/docs/specifications.md?plain=1#L592))。
Canvas のエディタは、本文が変わると、検査の診断を捨てる ([docs/specifications.md:609](https://github.com/tett23/aleph/blob/87b4c67/docs/specifications.md?plain=1#L609))。

Aleph は Mermaid を、プレビューでだけ描く ([app/preview/render.ts:62-74](https://github.com/tett23/aleph/blob/87b4c67/app/preview/render.ts#L62-L74))。

### panini の P02005 と deps

以下は、`~/.local/bin/panini` (panini-lint の PoC) を手元で動かして確かめた。
panini の PoC のソースはコミットされていないので、ソースの行は引かず、コマンドと出力だけを書く。

例のファイル `t.txt` は、1 行目を `今日は晴れだ。`、2 行目を `私は可愛い小さい大きな漢字と漢字と漢字と漢字と漢字を読む。` とした。

`panini lint t.txt --lang ja --json` は、終了コード 0 で次の一行だけを出した。

```
{"path":"t.txt","line":1,"col":8,"range":[21,25],"severity":"notice","code":"P02005","message":"修飾距離が長い可能性があります (距離 15 トークン > 上限 12)"}
```

P02005 の `range` は、係る側のトークン (ここでは「私」) の範囲である。
ただし、その範囲は直前の改行 (バイトの 21) を含む。

`panini deps t.txt --lang ja --format text` は、終了コード 0 で、文ごとの係り受けの木を出した。
次は、その出力のうち 2 文目 (`Sentence #1`) の部分である。

```
Sentence #1 [21, 109): 私は可愛い小さい大きな漢字と漢字と漢字と漢字と漢字を読む。
  [10] 漢字 (名詞-普通名詞-一般)
  ├─ amod (dist=3): [7] 可愛い (形容詞-一般)
  ├─ amod (dist=2): [8] 小さい (形容詞-一般)
  └─ amod (dist=1): [9] 大きな (連体詞)
  [20] 読む (動詞-一般)
  ├─ nsubj (dist=15): [5] 私 (代名詞)
  └─ obj (dist=2): [18] 漢字 (名詞-普通名詞-一般)
```

1 文目の部分は、`[3] だ` を根にし、`[0] 今日` が `nsubj (dist=3)` で係る木である。

`--format json` は、同じ木を JSON で出す。
最上位は `path`、`lang`、`sentences` を持つ。
文ごとに `sentence_id`、`range` (バイトの半開区間)、`text`、`roots` を持つ。
木の節ごとに `token_idx`、`id`、`surface`、`lemma`、`pos`、`range`、`relation`、`distance`、`children` を持つ。
「私」の節の `range` は `[21, 25]` で、lint の `range` と等しい。
その親は「読む」の節で、「私」の節の `relation` は `nsubj`、`distance` は 15 である。
「今日」の節の `range` は `[0, 6]` である。
木は文ごとに複数の根を持ちうる (2 文目では「漢字」と「読む」)。
助詞などの、木の節にならないトークンもある。

`panini viz t.txt --lang ja --mode deps-json` などの `viz` の係り受けの出力は、`deps` の各形式と同じ中身だった (`diff` で差が無い)。

`deps` と `viz` は、出す文を絞るオプションを持つ。
usage が挙げるのは、`--sentence` (文の番号)、`--paragraph` (段落の番号)、`--span`、`--line` (1 から数える行の番号か範囲)、`--match` (部分の文字列)、`--text` (本文を引数で渡す) と、ファイルの代わりに標準入力を読む `-` である。
`--line` は、指定した行に重なる文だけを出す。
上のファイルで確かめた結果は次のとおりである。

- `--line 2` は 2 文目だけを、`--line 1` と `--line 1-2` は 1 文目と 2 文目を出した。
  2 文目の範囲は `[21, 109)` で、1 行目の末尾の改行 (バイトの 21) を含むので、1 行目にも重なる。
- `--line 5` (本文に無い行) は、終了コード 0 で、`sentences` が空の JSON を出した。
- 絞っても、文と節の `range` はファイルの頭からのバイトの位置のままで、絞らないときと同じだった。
- 標準入力 (`-`) で渡しても、`range` はファイルのときと同じだった。
  ただし、`path` は `<stdin>` になり、ファイルの種類 (拡張子) は渡らない。

上のファイルでの実行は、lint と deps のどちらも 0.05 秒未満で終わった (一回の計測)。

`panini lsp` は、ホバーも係り受けの表示も持たない (`initialize` が返す機能は、`textDocumentSync`、`codeActionProvider`、`documentSymbolProvider`、`inlayHintProvider` だけである)。

## 実装すること

### 診断の規則を画面に渡す

`panini_lint` が返す診断に、panini の `code` を `rule` の欄として足す。
`message` の書き方 (末尾の `(<code>)`) は変えない。
画面の側の三つの型 (`Diag`、`Problem`、`LineDiagnostic`) に、省ける `rule` の欄を足し、検査の診断からホバーまで通す。
`Problem` と `LineDiagnostic` には、検査の診断の `from` と `to` (本文の UTF-16 の位置) も、省ける欄として通す。

`rule` は、ホバーに「係り受け」の欄を足すかを決めるためだけに使う。
Canvas の吹き出しで文の前に付ける `code` と、下部パネルの「問題」の `code` の欄は、今のまま空にする。
ほかの出どころの診断は `rule` を持たない。

### 係り受けを読むコマンド

Tauri のコマンド `panini_deps(text, kind, from, to)` を足す。
`text` はホバーを開いた時点の本文で、`from` と `to` は、その本文での診断の UTF-16 の位置である。

- `panini_lint` と同じく、`kind` が gm、md、txt のほかのときは、プロセスを起こさずに誤りを返す。
- `panini_lint` と同じく、呼び出しごとの新しい一時のディレクトリに本文を `sheet.<kind>` として書き、そこを作業ディレクトリにして動かし、終わったら成否によらず消す。
- 引数は、`deps`、一時ファイルのパス、`--lang`、`ja`、`--format`、`json`、`--line`、行の範囲の八つに決める。
  行の範囲は、`from` の行から `to` の行まで (1 から数える) を `<最初>-<最後>` と書いたものである。
  panini の範囲は直前の改行を含みうるので、`from` の行は係る語の前の行になることがある。
  その行に重なる文も出るが、下の範囲の一致で節を選ぶので、選ぶ節は変わらない。
- 標準入力 (`-`) と `--text` は使わない。
  `panini_lint` と同じ種類のファイルを渡し、lint と同じ解析にするためである。
- 時間の上限と、panini の探し方は `panini_lint` と同じにする。
- 終了コードが 0 でないとき、時間切れのとき、JSON を読めないときは、失敗を返す。
- `from` と `to` を本文のバイトの位置に変え、`range` がそれと等しい木の節を探す。
- 見つかったら、その節を含む文の本文と範囲、その文のすべての根からの木、係る側の節、係られる側の節 (親) を返す。
  返す位置は、すべて本文の UTF-16 の位置にする。
- 見つからないときは、見つからないことを返す。

コマンドは、`panini_lint` と同じウィンドウの組に許す。
`panini_deps` は、一つのシートで同時に動かす panini の数に数えない。
ホバーから一度だけ動き、検査の時機を遅らせないためである。

### ホバーの表示

ホバーに出す panini の診断の `rule` が `P02005` のとき、その診断の行の下に「係り受け」の欄を足す。
五つのホバーのどれでも同じ欄を出す。
欄の中身は、次の三つをこの順に置く。

1. 要約の一行。
   「「私」が 15 トークン先の「読む」に係っています (主語、上限 12 トークン)」の形で、係る語、距離、係られる語、関係、上限を書く。
   距離は、木の係る節の `distance` を使う。
   上限は、`message` の「上限 N」から読み、読めないときは要約に書かない。
   関係は、`nsubj` を「主語」、`obj` を「目的語」、`amod` を「修飾」と書き、ほかはタグをそのまま書く。
2. その文の本文。
   係る語と係られる語に印を付け、そのあいだの本文に薄い地の色を付ける。
   語の範囲の頭の空白と改行は、印に含めない。
3. その文の係り受けの木。
   根ごとに、子を字下げして並べ、節ごとに表層の形、品詞の大分類、関係、距離を書く。
   診断の辺 (係る節とその親を結ぶ一本) だけを強調して出す。

欄は、ホバーを開いたときに `panini_deps` を呼んで埋める。
返るまでは「係り受けを読んでいます…」を出す。
失敗したときと見つからないときは、その理由を一行で出し、ほかの診断の行はそのまま出す。
同じホバーに P02005 の診断が二つ以上あるときは、診断ごとに欄を出す。
ホバーを閉じた後、別のホバーを開いた後、または呼んだ時点から本文が変わった後に返った結果は、捨てる。

欄は、ホバーの幅に合わせて折り返す。
欄そのものには高さの上限を設けず、長いときはホバーの全体のスクロールで読む。
欄を埋めた後は、ホバーを置き直し、画面からはみ出さないようにする。

### 文書

仕様書の「panini による検査（実験的な機能）」に、`panini_deps`、ホバーの「係り受け」の欄、`panini_deps` を同時に動かす panini の数に数えないことを書く。
README の panini の段落にも、P02005 のホバーに係り受けが出ることを書く。

## 実装しないこと

- P02005 のほかの診断に係り受けを出すこと。
- Mermaid で係り受けの図を描くこと。
- 係り受けを `panini_lint` と同じ実行で読むこと。
  [ADR 0223](0223-proofread-with-panini-as-an-experiment.md) I2 は、`panini_lint` の引数を五つに決めている。
- 上限 (12 トークン) を画面から変えること。
- panini の範囲が直前の改行を含むせいで、余白の印が前の行に出ることを直すこと。
  これは panini の側の範囲の問題である。
- Canvas の吹き出しと、下部パネルの「問題」に、panini のコードを出すこと。
- panini の LSP をつなぐこと ([ADR 0223](0223-proofread-with-panini-as-an-experiment.md) の「実装しないこと」のとおり)。

## 不変条件

- I1: `panini_deps` が起こすプロセスの引数は、常に `deps`、一時ファイルのパス、`--lang`、`ja`、`--format`、`json`、`--line`、`from` の行から `to` の行までの範囲の八つで、作業ディレクトリは一時ファイルの親である。
- I2: `panini_deps` は、`kind` が gm、md、txt のほかのとき、プロセスを起こさずに誤りを返す。
- I3: `panini_deps` が節を返すとき、その節の `range` を UTF-16 に変えた値は、渡した `from` と `to` に等しく、返す文の範囲はその節の範囲を含む。
- I4: 木のどの節の `range` も `from` と `to` に等しくないとき、`panini_deps` は「見つからない」を返し、別の節を返さない。
- I5: `panini_deps` が返す文の根は、deps の JSON のその文の `roots` のすべてで、同じ順に並ぶ。
- I6: 終了コードが 0 でないとき、時間切れのとき、JSON を読めないとき、`panini_deps` は失敗を返し、どの場合も一時のディレクトリは残らない。
- I7: ホバーの「係り受け」の欄は、`rule` が `P02005` の panini の診断にだけ出て、その数は P02005 の診断の数に等しい。
- I8: 欄の要約の距離は、係る節の `distance` に等しい。
- I9: 本文の印は、係る語と係られる語の範囲から頭の空白と改行を除いた範囲に一致する。
- I10: 木で強調する辺は、係る節とその親を結ぶ一本だけである。
- I11: ホバーを閉じた後、別のホバーを開いた後、または呼んだ時点の本文と今の本文が違うときに返った `panini_deps` の結果は、どのホバーにも描かれない。
- I12: `panini_deps` が失敗しても、同じホバーのほかの診断の行は変わらない。
- I13: `rule` を足しても、Canvas の吹き出しの文と、下部パネルの「問題」の行は、足す前と同じである。

境界の入力は次のとおりである。
本文は、上の `t.txt` の二行とする。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `kind` が `json` | プロセスを起こさずに誤り | I2 |
| 「私」の範囲 (直前の改行を含む) を `from` と `to` にする | 引数の行の範囲は `1-2`。2 文目と「私」の節を返し、印は改行を含まない | I1, I3, I9 |
| 「今日」の範囲 (1 行の中) を `from` と `to` にする | 引数の行の範囲は `1-1`。1 文目と「今日」の節を返す | I1, I3 |
| 木に無い範囲 | 「見つからない」を返す | I4 |
| 根が二つの 2 文目 | 二つの根を JSON の順に返し、強調は「私」と「読む」の辺だけ | I5, I10 |
| panini が終了コード 2 で終わる | 失敗を返し、一時のディレクトリが残らない | I6 |
| JSON を読めない出力 | 失敗を返し、一時のディレクトリが残らない | I6 |
| 時間の上限を超える | 失敗を返し、一時のディレクトリが残らない | I6 |
| P02005 が無い行のホバー | 「係り受け」の欄が無い | I7 |
| P02005 が二つある行のホバー | 欄が二つ | I7 |
| P02005 と P02001 が同じ行にあるホバー | 欄は P02005 の分の一つ | I7 |
| 距離 15 の診断 | 要約に「15 トークン」 | I8 |
| 結果が返る前にホバーを閉じる | 結果を描かない | I11 |
| 結果が返る前に本文を一字変える | 結果を描かない | I11 |
| `panini_deps` が失敗する | 欄に理由の一行、ほかの行は変わらない | I12 |
| `rule` が `P02005` の診断を Canvas の吹き出しと「問題」に出す | 文の前にコードが付かず、「問題」の `code` の欄は空 | I13 |

## 受けいれ条件

- A1: macOS の Tauri のデバッグ版で、panini を入れて、`.txt` のシートに `私は可愛い小さい大きな漢字と漢字と漢字と漢字と漢字を読む。` と書く。
  余白の印に重ねたホバーに、「私」が「読む」に係る要約の一行、二つの語に印の付いた文、強調された辺のある木が出る。
- A2: 同じシートを通常のエディタと Canvas のエディタで開き、ポインタのホバーとキーボードのホバーの両方に、同じ「係り受け」の欄が出る。

## テスト設計

- I1 から I6 の Rust の側は、引数を組み立てる関数と、deps の JSON と `from`、`to` から文と節を選ぶ関数を純粋な関数として切り出し、境界の表の行を入力にした Rust のテストで確かめる。
  JSON は、上の `t.txt` の `deps --format json` の出力をテストの入力に入れる。
  I6 は、`panini_lint` のテストと同じく、終了コードと出力を返す偽の実行ファイルで確かめる。
- I7 から I13 の画面の側は、診断と `panini_deps` の結果から欄の HTML を作る関数と、ホバーを開いてから結果を描くまでの関数を分け、node のテストで確かめる。
  I11 は、答えを待たせる偽の `panini_deps` で、閉じた後と本文を変えた後に答えさせて確かめる。
  I13 は、`rule` の有る診断と無い診断で、Canvas の吹き出しの HTML と「問題」の行が同じことを確かめる。
- テストの名前は、`ADR 0235 I1: …` (Rust では `adr0235_i1_…`) の形にする。

A1 と A2 は手で確かめる。

1. A1: 上の文を書いたシートで、余白の印にポインタを重ね、ホバーの「係り受け」の欄を見る。
2. A2: 同じシートを通常のエディタと Canvas のエディタで開き、それぞれでポインタのホバーと、キーボードのホバー (Mod-Shift-I) を開いて、欄を見比べる。

## トレードオフ

係り受けを、ホバーを開いたときに別の実行で読む。
そのため、ホバーを開くたびに panini をもう一度動かす。
一方で、P02005 が出ても係り受けを見ない書き手のために、検査のたびに deps を動かさずに済む。
検査の引数を五つに決めた [ADR 0223](0223-proofread-with-panini-as-an-experiment.md) I2 も変えずに済む。

通常のエディタでは、編集に合わせて診断の位置が動く。
動いた位置が deps の節の範囲と合わないときは、次の検査が終わるまで「見つからない」と出る。

図は Mermaid で描かず、字下げした木と、印を付けた本文で出す。
panini の `deps --format mermaid` を使えば図は描けるが、縦に長い図になり、ホバーに収まらない。
Mermaid の読み込みも、ホバーを開くたびに待ちを足す。
字下げした木は、読み上げでもそのまま読める。

文を `--sentence` ではなく `--line` で絞る。
診断は文の番号を持たず、位置しか持たないためである。
行で絞ると、診断の前の行の文も出ることがあるが、その分の木は捨てる。

## 参考文献

なし
