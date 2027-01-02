# ADR 0369: LaTeX の取り込みで足りない定理の設定を、保存の前に見せて style.toml に足す

Status: accepted-pending

## 文脈

LaTeX の原稿は、定理や補題の環境を `\newtheorem` で宣言する。
[golem root ADR 0835](https://github.com/tett23/golem/blob/main/docs/adr/0835-limit-latex-import-to-counted-commands.md) は、その環境を同じ名前の段落スタイルの段落に写す。
本の `style.toml` にそのスタイルが無ければ、取り込んだ原稿は dev でも組めない。

[golem root ADR 0855](https://github.com/tett23/golem/blob/main/docs/adr/0855-add-theorem-styles-on-latex-import.md)は、足りないスタイルを `golem import latex` が `style.toml` に足すと決める。
しかし Aleph は変換の結果を標準出力で受け取るので、その処理は働かない。
学生は CLI ではなく Aleph で取り込むので、このままでは TOML を手で書くことになる。

この ADR は、Aleph の「原稿に変換」でも足りない設定を足し、直さずに dev で組めるようにする。
足す設定を作る処理は golem に置き、Aleph は見せることと保存を受け持つ。
golem の引数と出力の形は [golem root ADR 0855](https://github.com/tett23/golem/blob/main/docs/adr/0855-add-theorem-styles-on-latex-import.md) で決め、この ADR はそれを使う。

以下では、`\newtheorem` の環境のために `style.toml` に足す TOML を **足す設定** と呼ぶ。

## 調査した事項

ソースは、Aleph の [`56d1f445`](https://github.com/tett23/aleph/tree/56d1f4453d49a955ced5d1d05e464094f2ca780f) で読んだ。
実行は、同梱の版と同じ番号を表示する手元の `golem 0.1.0-rc4` で行った。

- LaTeX では `golem import latex - --output -` を呼ぶ（[mdconvert.rs の 64 行め](https://github.com/tett23/aleph/blob/56d1f4453d49a955ced5d1d05e464094f2ca780f/src-tauri/src/mdconvert.rs#L64)）。許可の検査も、この形だけを通す（[guard.rs の 589 行め](https://github.com/tett23/aleph/blob/56d1f4453d49a955ced5d1d05e464094f2ca780f/src-tauri/src/guard.rs#L589-L614)）。原稿の場所も本の場所も、golem に伝わらない。
- 保存では golem をもう一度動かし、入力、変換先、`manifest.toml`、結果から作った `revision` がプレビューと違えば、何も書かない（[mdconvert.rs の 435 行め](https://github.com/tett23/aleph/blob/56d1f4453d49a955ced5d1d05e464094f2ca780f/src-tauri/src/mdconvert.rs#L435-L505)）。
- `.gm` と `manifest.toml` は、一つの計画として書く。途中で失敗すれば逆の順に書き戻し、アプリが途中で終わっても、次の操作の前に記録から戻す。書く間にほかのアプリが変えた中身は、上書きせずに残す（[tree_move.rs の 874 行め](https://github.com/tett23/aleph/blob/56d1f4453d49a955ced5d1d05e464094f2ca780f/src-tauri/src/tree_move.rs#L874)、[ADR 0265](0265-require-a-complete-rename-plan-and-persistent-recovery.md)）。
- 計画は、シンボリックリンクと、ワークスペースの外のファイルを書かない（[tree_move.rs の 168 行め](https://github.com/tett23/aleph/blob/56d1f4453d49a955ced5d1d05e464094f2ca780f/src-tauri/src/tree_move.rs#L168)）。
- 移動の処理は `ctx.moveLocked` で、対象のファイルの自動保存と、外の変更への追従を止める（[main.ts の 167 行め](https://github.com/tett23/aleph/blob/56d1f4453d49a955ced5d1d05e464094f2ca780f/app/main.ts#L167)、[watchmount.ts の 113 行め](https://github.com/tett23/aleph/blob/56d1f4453d49a955ced5d1d05e464094f2ca780f/app/watchmount.ts#L113)）。
- スタイルパネルは、変更を取り消せる一つの編集としてシートに入れる（[stylepanel.ts の 243 行め](https://github.com/tett23/aleph/blob/56d1f4453d49a955ced5d1d05e464094f2ca780f/app/stylepanel.ts#L243)、[ADR 0254](0254-style-panel.md)）。
- 同じパネルは、保存していないファイルを `{"revision":…,"files":{…}}` の JSON で golem の標準入力に渡す（[stylepanel.ts の 71 行め](https://github.com/tett23/aleph/blob/56d1f4453d49a955ced5d1d05e464094f2ca780f/app/stylepanel.ts#L71)）。

`golem import latex a.tex --output - --snapshot-stdin` は、何も変換せずに終了コード 2 で終わり、「未知のオプションです: --snapshot-stdin」と使い方を出した。
Aleph のコードを読むと、この結果は「この Golem は golem import（LaTeX 変換）に対応していません。新しい版に更新してください。…」の文になる（[mdconvert.rs の 327 行め](https://github.com/tett23/aleph/blob/56d1f4453d49a955ced5d1d05e464094f2ca780f/src-tauri/src/mdconvert.rs#L327)）。

## 実装すること

### golem の呼び方

形式が LaTeX のとき、Aleph は次の形で golem を呼ぶ。
引数の意味と出力の形は、[golem root ADR 0855](https://github.com/tett23/golem/blob/main/docs/adr/0855-add-theorem-styles-on-latex-import.md) が決める。

```console
$ golem import latex <原稿の絶対パス> --project <本のフォルダー> --snapshot-stdin --output - --format json
```

- 本のフォルダーは、今の `project_of` が見つけた、`manifest.toml` のある最も近いフォルダーである。本の外の原稿では `--project` を省く。
- 標準入力の `files` には、変換する原稿と、あれば `style.toml` の、今の中身を必ず入れる。`style.toml` を UTF-8 として読めないときは入れず、golem の答えに任せる。
- 原稿のフォルダーの中の `.tex`、`.cls`、`.sty` は、開いていて保存していない変更があるときに `files` に入れる。
- 標準出力から `.gm` と足す設定を、標準エラーから診断を受け取る。診断の行の頭は `-` からファイル名に変わるので、変換する原稿の行だけをプレビューで強調する。
- 新しい形を知らない golem には、上の「対応していません」の文を出して止める。今の形で呼びなおすことはしない（[ADR 0061](0061-valid-golem-from-markdown.md)）。

許可の検査（`import_args`）では、LaTeX の今の形をなくし、上の形だけを、`--project` の有無も含めて通す。
原稿のパスは拡張子が `.tex` で、本のフォルダーと同じく、読んでよい範囲にあることを確かめる。
引数の順は固定し、足りない、重なる、値の違う引数は拒む。
Markdown と TikZ の呼び方は変えない。

### 取り込みの画面

足りない設定があるときだけ、プレビューの診断の下に次の節を置く。

```text
定理などの設定（3）
この原稿を組むには、次の設定が要ります。
保存するときに、本の style.toml の末尾に足します。今ある設定は変えません。

  原稿での名前  本での見え方  番号               スタイルの名前
  thm           定理 1.1      章ごと             thm
  lem           補題 1.1      「定理」と続き番号 lem
  rem           注            なし               rem

▾ 足す内容
  （style.toml に足す文字をそのまま）

[x] 保存するときに style.toml に足す
```

- 表と「足す内容」の値は、golem が返したものをそのまま出す。Aleph は、スタイルの名前、頭書き、番号、TOML を作らない。
- 「足す内容」は初めから開いておき、畳める。
- 印は初めから入れておく。足さなければ原稿が組めないからである。外すと、印の下に「足すまで、この原稿は組めません」と出す。
- `style.toml` に保存していない変更があれば、「style.toml には、保存していない変更があります。その変更も一緒に保存します」と、印の上に出す。

golem が足せないと答えたときは、印の代わりに理由を出し、「足す内容をコピー」のボタンを置く。
足せないのは、本の外の原稿と、[golem root ADR 0855](https://github.com/tett23/golem/blob/main/docs/adr/0855-add-theorem-styles-on-latex-import.md) の条件を満たさない `style.toml` である。
この場合も、`.gm` は保存できる。

### 保存

「保存する」を押すと、Rust は golem をもう一度動かし、`revision` を比べる。
`revision` には、golem に渡した `files` の全体と、足す設定を加える。
`style.toml` の新しい中身は、golem に渡した中身の後ろに、足す設定をそのままつないだものとする。
次の順の一つの計画として、今の `apply_writes` で書く。

1. `style.toml`（印があり、足す設定があるときだけ）
2. `.gm`
3. `manifest.toml`（章の登録を選んだときだけ）

`style.toml` を先に書くのは、途中のどの時点でも本を組めるようにするためである。
使われないスタイルが先に増えても紙面は変わらないが、`.gm` を先に書くと、足りないスタイルを指す時間ができる。

保存できたときの通知は、「01.gm を保存しました（style.toml に定理などの設定を足しました）」とする。
章も登録したときは、括弧の中に今の文と並べる。
印を外して保存したときは、「01.gm を保存しました。定理などの設定が足りないので、まだ組めません。もう一度「原稿に変換」を選ぶと足せます」と、消えない警告を出す。

### 途中で失敗したとき

| 起きたこと | 三つのファイル | 画面 |
| --- | --- | --- |
| 書く前に、どれかの中身がプレビューのときと違う | どれも変わらない | もう一度「原稿に変換」を選ぶように知らせる |
| どれかを書けず、書き戻せた | どれも書く前の中身 | 理由を知らせる |
| 書けず、書き戻しも確かめられない | 戻せなかったファイルだけが分からない | 今と同じく、そのパスを並べる |
| 書いている間に Aleph が終わった | 次にそのワークスペースで変換、移動、改名をする前に、書く前の中身に戻す | 今の復旧と同じ |

`style.toml` のシートは、すべてを書けた後にだけ変えるので、失敗しても、保存していない変更はシートに残る。

### style.toml を開いているとき

足す先は、ディスクではなくシートの今の中身とする。
保存していない変更があれば、整形せずに、足す設定と一緒に保存する。

書く間は `ctx.moveLocked` で、`style.toml` の自動保存と、外の変更への追従を止める。
書けたら、足す設定だけを一つの編集としてシートの末尾に入れ、保存済みの中身をディスクに合わせる。
書く間に利用者が続きを打っていれば、渡した中身を元として、[ADR 0063](0063-watch-files-changed-outside.md) の手続きで合わせる。
日本語の変換を始めていれば、確定を待ってから入れる。
止めていた間の外の変更を見落とさないように、最後にディスクを一度確かめる。

`style.toml` に足す保存では、次のときに、何も書かずに止める。

- ディスクの `style.toml` が、シートの保存済みの中身と違う：「style.toml がほかのアプリで変わっています。style.toml のシートで変更を確かめてから、もう一度「原稿に変換」を選んでください」
- `style.toml` のシートで日本語を変換している：「style.toml のシートで日本語の変換を確定してから、もう一度「原稿に変換」を選んでください」

`style.toml` のシートで ⌘Z を押すと、足した設定だけがシートから消え、先に書いていた変更は残る。
`.gm` と `manifest.toml` は戻らないので、消した状態を保存すれば原稿は組めなくなる。
もう一度取り込めば足せるが、`.gm` は上書きになるので、今のとおり差分で確かめる。

### 取り込みなおしとの関係

aleph [ADR 0368](0368-merge-a-reimported-manuscript.md)（草案、採択待ち）は、直した Markdown を今の `.gm` に合わせる。
その「実装しないこと」の節は `.tex` を外し、今のとおり上書きの差分を出す。
一方、足す設定ができるのは LaTeX だけである。
したがって、二つの流れは同じ取り込みでは動かず、この ADR は 0368 の有無によらず実装できる。

0368 と重なるのは、記録のある `.gm` を `.tex` で上書きしたときに記録を消す処理だけなので（「実装しないこと」の節）、記録は上の計画の `manifest.toml` の後に消す。

後の ADR が `.tex` の取り込みなおしを足すときは、0368 の「取り込みなおしの流れ」の節に次のとおり合わせる。

- 手順 3（新しい変換）の足す設定だけを使い、手順 2（元の変換）のものは捨てる。
- 手順 5 の画面にこの ADR の節を置き、手順 6 の計画の先頭に `style.toml` を置く。
- 著者の直しが 0 か所でも、足す設定があれば画面を出し、`style.toml` だけを書く。
- 「画面」の節の「元に戻す」では、ほかの章も使う `style.toml` を戻さない。

### 文書と実装の順

`docs/specifications.md` の「Markdown から gm への変換」の節に振る舞いを、「エラーと警告の文」の節に足した文を書く。
新しい呼び方を知らない golem では LaTeX の取り込みが止まるので、[golem root ADR 0855](https://github.com/tett23/golem/blob/main/docs/adr/0855-add-theorem-styles-on-latex-import.md) を先に実装し、同梱の golem の版を上げるのと同じリリースにこの ADR を入れる。

## 実装しないこと

- 足す設定を画面で直すこと。保存した後に、`style.toml` かスタイルパネルで直す。
- 今ある設定を変えること、消えた環境の設定を消すこと。
- 三つのファイルを、一度の操作で取り込みの前に戻すこと。

## 型とデータ構造

golem の標準出力の一行の JSON を次の形で読み、知らない `schema` は、対応していない golem と同じ扱いにする。

```rust
#[derive(Deserialize)]
struct LatexImport { schema: u32, gm: String, style: StyleAddition }

#[derive(Deserialize, Serialize)]
#[serde(tag = "status", rename_all = "kebab-case")]
enum StyleAddition {
    None,
    /// `toml` goes after the last byte of style.toml as it is.
    Append { toml: String, added: Vec<AddedStyle> },
    /// Golem would not append; `toml` is only to be shown.
    Blocked { reason: String, toml: String, added: Vec<AddedStyle> },
}

/// `example` is the head at chapter 1, number 1; `shares` is the head whose numbers it continues.
#[derive(Deserialize, Serialize)]
struct AddedStyle { environment: String, style: String, example: String, numbered: bool, shares: Option<String> }
```

画面は、プレビューと保存の要求に `drafts`（保存していないファイルのパスと中身）と `styleSaved`（`style.toml` のシートの保存済みの中身、開いていなければ `null`）を、保存の要求に印の `appendStyle` を加える。

## ほかの決定との関係

この ADR は、[ADR 0061](0061-valid-golem-from-markdown.md) の LaTeX の呼び方と保存で書くファイル、[ADR 0203](0203-check-every-argument-of-golem-and-shem.md) の `golem import latex` に許す引数を補う。
変換を golem に任せること、保存の前に見せること、版が違えば書かないこと、許した形だけを通すことは変えない。
採択したら、二つの ADR のステータスに記録する。

## 不変条件

- I1: 足した取り込みの後の `style.toml` は、取り込みの前にシート（開いていなければディスク）にあった中身で始まり、残りは画面の「足す内容」に等しい。
- I2: 足した直後に同じ原稿をもう一度取り込むと、足す設定は無く、`style.toml` のバイト列は変わらない。
- I3: 保存が失敗し、書き戻せたときは、`style.toml`、`.gm`、`manifest.toml` のバイト列は、どれも保存の前と等しい。
- I4: 人がやめたか、印を外したか、golem が足せないと答えた取り込みは、ディスクの `style.toml` もシートも変えない。
- I5: Aleph が動いているかぎり、保存の成否によらず、保存を押す前にシートにあった `style.toml` の変更は、シートかディスクに残る。
- I6: `style.toml` に足す保存では、ディスクの `style.toml` がシートの保存済みの中身と違えば、どのファイルも書かない。
- I7: 足した直後に `style.toml` のシートで一度取り消すと、シートの中身は、足す前のシートの中身に等しい。
- I8: 許可の検査を通る `golem import latex` は、原稿と本のフォルダーが読んでよい範囲にある、上の形だけである。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 定理の無い原稿 | 節を出さず、`style.toml` を書かない | I4 |
| `style.toml` が無い、空、末尾に改行が無い | 足して組める | I1 |
| 足した語を人が直してから二度目 | 直した語のまま | I2 |
| 保存していない変更がある `style.toml` | 変更と足す設定が、どちらもディスクに入る | I1, I5 |
| 上の状態で `.gm` か `manifest.toml` を書けない | ディスクは三つとも前のまま、シートに変更が残る | I3, I5 |
| プレビューの後に、外かシートで `style.toml` が変わる | 書かずに止める | I3, I6 |
| 書く間にシートで続きを打つ | 続きも足す設定も残る | I5 |
| 本の外の原稿、壊れた TOML、リンクの `style.toml` | 理由と「足す内容をコピー」を出す | I4 |
| 範囲の外の原稿、`--output out.gm`、重なる `--project` | golem を動かさない | I8 |

## 受けいれ条件

- A1: `\newtheorem` の五つの形を持つ `.tex` を、新しい本で「原稿に変換」し、章の登録だけを加えて選んで保存すると、何も直さずに dev のビルドが終了コード 0 で終わる。
- A2: 保存していない変更のある `style.toml` を開いたまま A1 を行うと、変更と設定の両方が残り、⌘Z で設定だけが消える。
- A3: 新しい呼び方を知らない golem では、更新を求める文が出て、どのファイルも変わらない。

## テスト設計

- I1、I3、I4、I6: `src-tauri/src/mdconvert/tests.rs` で、決まった JSON を返す代わりの golem と一時のフォルダーを使う。三つの書き込みのそれぞれで失敗を差しこみ、バイト列を比べる。
- I2、A1: 同じファイルで、本物の golem を使う。`style.toml` が無い、空、人が直した場合を試す。
- I5、I7: `app/mdconvert.test.ts` で、代わりの裏側とエディタを使い、成功、失敗、書く間の入力を試す。
- I8、A3: 許可の検査に、通る形と、一つずつ崩した形を渡す。A3 は、終了コード 2 を返す代わりの golem で確かめる。
- A2: 実機のアプリで一度確かめ、結果をプルリクエストに書く。

## トレードオフ

| 案 | 判断 |
| --- | --- |
| 足す設定を golem から受け取り、Aleph がまとめて書く | 採る |
| golem に `.gm` と `style.toml` を直接書かせる | 保存の前に見せられず、`manifest.toml` を含む書き戻しと、保存していない変更を扱えない |
| Aleph が警告の文から TOML を作る | 名前と番号の規則を二つの言語で持つことになる |
| `style.toml` のシートに入れるだけで、保存しない | `.gm` だけが先に保存され、失敗のときに二つがそろわない |
| 保存していない変更があれば、先に保存を求める | 取り込みを始めからやり直させる |

採る案では、利用者が保存する気のなかった `style.toml` の変更も一緒に保存される。
画面で知らせ、印を外せば避けられるので、受けいれる。

## 参考文献

- [golem root ADR 0835](https://github.com/tett23/golem/blob/main/docs/adr/0835-limit-latex-import-to-counted-commands.md)（取り込む命令の範囲）
- [golem root ADR 0855](https://github.com/tett23/golem/blob/main/docs/adr/0855-add-theorem-styles-on-latex-import.md)（足りない定理のスタイルを足す）
- aleph [ADR 0368](0368-merge-a-reimported-manuscript.md)（草案。取り込みなおすときに、編集者の直しを残す）
