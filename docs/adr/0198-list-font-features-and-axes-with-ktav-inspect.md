# ADR 0198: フォント見本の機能と可変軸の一覧を ktav font inspect で読む

Status: superseded [{"part":"軸で出すスタイル","by":[],"kind":"note","note":"選んでいるフェイスの軸で Regular を出すのは、そのフェイスに wght の軸があるときだけとする。wght の軸が無ければ wght を既定の値にできないためで、仕様書はこの扱いで書いている。"}]

## 文脈

[ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md) は、ライブラリの詳細欄の見本で、OpenType の機能と可変軸を試せるようにすると決めた。
ただし、機能と可変軸の一覧は、Sofel に一覧のサブコマンドを足してから読むとし、それまでは欄を実装しないとした。
以下では、[ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md) と同じく、OpenType の GSUB と GPOS の機能を**機能**、`fvar` の軸を**可変軸**と呼ぶ。

同梱の ktav は v1.0.0-rc7 になり、`ktav font inspect` で、フェイスの可変軸と機能を読めるようになった。
この ADR は、一覧を Sofel ではなく ktav から読むことにして、機能と可変軸の欄を実装できるようにする。
あわせて、一覧を読む時点と対象、機能の指定の形、軸で出すスタイル、一覧を読めないときの扱いを決める。

この ADR は、[ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md) の次の部分を置き換える。

- 「機能」の節。指定の形をチェックボックスから三つの選択肢に変える。
- 「可変軸とスタイル」の節。名前付きインスタンスで出すスタイルを先送りにし、軸で出すスタイルの値と選び方を決める。
- 「一覧を読めないとき」の節。一覧の読み元を ktav に変える。
- 「不変条件」の節のうち、I5 と境界の表。
- 「受けいれ条件」の節と「テスト設計」の節。

[ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md) の「詳細欄の並び」の節、「実装しないこと」の節、I1 から I4 は、そのまま残る。
以下で番号だけを書いた不変条件 (I1 など) は、この ADR のものを指す。

## 調査した事項

### いまの Aleph

[ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md) のうち、実装したのは、詳細欄の並びと、同じファミリーの実際のフェイスで出すスタイルだけである ([app/library-ktav.ts:104-105](https://github.com/tett23/aleph/blob/7b62baae7eb474b22d7dd774620456cd2e4a74e7/app/library-ktav.ts#L104-L105))。
折りたたみ「機能と可変軸」は、指定できない理由の一文だけを出す ([app/library-ktav.ts:295-298](https://github.com/tett23/aleph/blob/7b62baae7eb474b22d7dd774620456cd2e4a74e7/app/library-ktav.ts#L295-L298))。
カタログのフォントでは、見本のファイルは「見本をダウンロード」を押してから取得する ([app/library-ktav.ts:271](https://github.com/tett23/aleph/blob/7b62baae7eb474b22d7dd774620456cd2e4a74e7/app/library-ktav.ts#L271))。

見本を描くファイルは、`ktav_library::specimen` が返す `Specimen` のパスとフェイスの番号で決まる ([src-tauri/src/ktav_library.rs:422-425](https://github.com/tett23/aleph/blob/7b62baae7eb474b22d7dd774620456cd2e4a74e7/src-tauri/src/ktav_library.rs#L422-L425)、[486-491](https://github.com/tett23/aleph/blob/7b62baae7eb474b22d7dd774620456cd2e4a74e7/src-tauri/src/ktav_library.rs#L486-L491))。
Aleph は、そのファイルを Sofel の `render` に `--ppem`、`--face`、`--text` で渡す ([src-tauri/src/sofel_specimen.rs:93-103](https://github.com/tett23/aleph/blob/7b62baae7eb474b22d7dd774620456cd2e4a74e7/src-tauri/src/sofel_specimen.rs#L93-L103))。
Aleph は、ktav を呼ぶとき、いつも `--state-dir` と `--json` を付ける ([src-tauri/src/ktav_library.rs:79-82](https://github.com/tett23/aleph/blob/7b62baae7eb474b22d7dd774620456cd2e4a74e7/src-tauri/src/ktav_library.rs#L79-L82))。

同梱の版は、ktav が v1.0.0-rc7、Sofel が v1.0.0-rc1 である ([tools.versions:9-10](https://github.com/tett23/aleph/blob/7b62baae7eb474b22d7dd774620456cd2e4a74e7/tools.versions#L9-L10))。
ktav v1.0.0-rc7 は、sofel のクレートを v1.0.0-rc3 で使う ([ktav の Cargo.toml:16-20](https://github.com/tett23/ktav/blob/55136094145b66940e24275200dc8c1103139635/Cargo.toml#L16-L20))。
つまり、一覧を読む sofel と、見本を描く Sofel の版は違う。

### ktav font inspect

`ktav font inspect` の対象は、フォント ID か、`--file PATH [--face N]` のどちらか一つである ([tett23/ktav ADR 0033](https://github.com/tett23/ktav/blob/55136094145b66940e24275200dc8c1103139635/docs/adr/0033-inspect-validate-shape-and-render-font-files.md) の 128 行から 135 行)。
`--json` の出力は、`source` と `faces` (フェイスの配列) を持つ一つのオブジェクトである (同じ ADR の 198 行から 199 行)。
`--face` を渡すと、`faces` の要素は一つになる (下の実行の結果)。

フェイスごとの値のうち、この ADR が使うものは次のとおりである (同じ ADR の 165 行から 196 行)。

- `axes`: 軸ごとの `tag`、`min`、`default`、`max`。`fvar` が無いときは空の配列。
- `gsub` と `gpos`: `status` (`missing`、`unreadable`、`present`)、`complete` (sofel がスクリプトと機能を列挙し終えたか)、`scripts`。`scripts` の各要素は `languages` を持ち、言語ごとに `required` (必須の機能の参照か `null`) と `features` (機能の参照の配列) を持つ。機能の参照は `index` と `tag` を持ち、`tag` は番号から引けないときに `null` になる。
- sofel がフェイスを読めないときは、`gsub` と `gpos` が `null` になる。

[tett23/ktav ADR 0033](https://github.com/tett23/ktav/blob/55136094145b66940e24275200dc8c1103139635/docs/adr/0033-inspect-validate-shape-and-render-font-files.md) の「inspect」の節は、[tett23/ktav ADR 0037](https://github.com/tett23/ktav/blob/55136094145b66940e24275200dc8c1103139635/docs/adr/0037-settle-font-probe-details.md) が補っている。
補ったのは人が読める出力の書き方で、`--json` の出力では空の配列と `null` を区別するという決まりは変わらない ([tett23/ktav ADR 0037](https://github.com/tett23/ktav/blob/55136094145b66940e24275200dc8c1103139635/docs/adr/0037-settle-font-probe-details.md#L136) の 136 行)。

ktav v1.0.0-rc7 の実行ファイルで、次のことを確かめた。

- `ktav --state-dir DIR --json font inspect --file /System/Library/Fonts/SFNS.ttf --face 0` は終了コード 0 で終わり、フェイスを一つ返した。`axes` のタグは `wdth`、`opsz`、`GRAD`、`wght` で、`wght` は `min` が 1.0、`default` が 400.0、`max` が 1000.0 だった。`gpos` の機能のタグは `kern` と `ss09` だった。`--state-dir` の DIR にはファイルを作らなかった。
- `/System/Library/Fonts/Supplemental/Georgia.ttf` では、`axes` が空の配列、`gsub` の `status` が `present`、`gpos` の `status` が `missing` だった。
- `/System/Library/Fonts/Helvetica.ttc` の `--face 1` では、スタイルが `Bold` のフェイスを一つ返し、`gsub` と `gpos` の `status` はどちらも `missing` だった。
- 同じファイルの `--face 99` では、終了コード 1 で終わり、`{"code":"invalid_font","message":"Face 99 does not exist; the file has 6 faces."}` を出した。
- どの出力にも、名前付きインスタンスの一覧は無かった。

### Sofel

統合した `sofel` の `render` は、`--text` で描くときに `--features` を受けつけ、`shape` と同じ関数で読む ([sofel の crates/sofel-cli/src/render.rs:115-125](https://github.com/tett23/sofel/blob/2b48ba044df88c313cdf45efec82651caf71032b/crates/sofel-cli/src/render.rs#L115-L125))。
その関数は、並びをカンマと空白で区切り、読めない項目を捨てる ([sofel の crates/sofel-cli/src/shape.rs:626-642](https://github.com/tett23/sofel/blob/2b48ba044df88c313cdf45efec82651caf71032b/crates/sofel-cli/src/shape.rs#L626-L642))。
項目は、`kern` (オン) と `-liga` (オフ) の形をとる ([sofel の crates/sofel-cli/src/shape.rs:61](https://github.com/tett23/sofel/blob/2b48ba044df88c313cdf45efec82651caf71032b/crates/sofel-cli/src/shape.rs#L61))。
可変軸の座標は `--variations` で受けつけ、`wght=500,wdth=75` のようにカンマで区切る ([sofel の crates/sofel-cli/src/variation_options.rs:6-10](https://github.com/tett23/sofel/blob/2b48ba044df88c313cdf45efec82651caf71032b/crates/sofel-cli/src/variation_options.rs#L6-L10))。

Sofel v1.0.0-rc3 は、`info` のサブコマンドで、フェイスの名前、ライセンスの記録、機能を出す ([sofel の crates/sofel-cli/src/info.rs:19-24](https://github.com/tett23/sofel/blob/2f5230cddd8e9a8a93df8f3004d5e3a59ed342a9/crates/sofel-cli/src/info.rs#L19-L24))。
`info.rs` と `info/machine.rs` を `axes`、`fvar`、`axis` で検索したが、一致する行は無かった。
つまり、`sofel info` は機能を出すが、可変軸を出さない。

## 実装すること

### 一覧を読む時点と対象

Aleph は、見本のファイルを得たときに、可変軸と機能の一覧を読む。
取り込み済みのフォントでは行を選んで見本を読み込んだとき、カタログのフォントでは見本の取得を終えたときである。
それまでは、折りたたみに「見本を取得すると、機能と可変軸を指定できます」と出す。

一覧は、見本の描画と同じファイルとフェイスの番号を `ktav font inspect --file PATH --face N` に渡して読む。
フォント ID ではなくファイルで読むのは、Sofel が描くのと同じバイト列から一覧を作るためである。
ktav の呼び出しは、ほかの呼び出しと同じく `--state-dir` と `--json` を付け、出力の `faces` の最初の要素を使う。

`ktav_library::specimen` は、返した `Specimen` のパスとフェイスの番号の組を、アプリを終えるまで覚えておく。
一覧を読む Tauri のコマンドは、パスとフェイスの番号を受け取り、その組が覚えた組のどれかで、ファイルがいまもあるときだけ ktav を呼ぶ。
それ以外のときは、ktav を呼ばずにエラーを返す。
このコマンドは、フォントを取得しない。

一覧は保存せず、見本のファイルを得るたびに読む。
一覧を読んでいる間にほかのフェイスを選んだときは、前のフェイスの一覧を捨てる。

対象は、[ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md) と同じく、見本を描ける「検索」と「取り込み」の詳細欄のフェイス (カタログと取り込み済みのフォント) である。

### 機能の一覧

機能の一覧は、`gsub` と `gpos` のすべてのスクリプトと言語の、`required` と `features` の機能のタグを合わせて作る。
同じタグは一つにまとめ、`tag` が `null` の参照は除く。
並びは、タグの文字列の昇順とする。

機能ごとに、「既定」「オン」「オフ」の三つから一つを選べるようにする。
初めは、どの機能も「既定」である。
「既定」の機能は Sofel に渡さず、Sofel の判断に任せる。
「オン」の機能は `tag`、「オフ」の機能は `-tag` として、一覧の順にカンマで区切って `--features` に並べる。
「既定」でない機能が無いときは、`--features` を渡さない。

チェックボックスにしないのは、どの機能が既定でオンになるかが、スクリプトと Sofel のシェーピングで決まり、Aleph からは分からないためである。
チェックボックスの初めの状態を Aleph が決めると、描いた字形と食い違うことがある。

### 機能の名前

機能の名前は、次の順に決める。

1. `ss01` から `ss20` は「スタイルセット N」、`cv01` から `cv99` は「字形の変種 N」とする。N は、先頭の 0 を省いた十進の数である (`ss01` は「スタイルセット 1」)。
2. それ以外のタグは、Aleph が持つ名前の表で引く。
3. 表に無いタグは、名前を出さない。

名前の表は、OpenType Layout tag registry に登録されたタグに、日本語の名前を付けたものである。
表には、少なくとも次のタグを入れる。

| タグ | 名前 |
| --- | --- |
| `calt` | 前後関係に依存する字形 |
| `dlig` | 任意の合字 |
| `frac` | 分数 |
| `kern` | カーニング |
| `liga` | 標準の合字 |
| `lnum` | ライニング数字 |
| `locl` | 地域の字形 |
| `onum` | オールドスタイル数字 |
| `palt` | プロポーショナル幅 |
| `pnum` | プロポーショナル数字 |
| `smcp` | スモールキャップ |
| `tnum` | 等幅数字 |
| `vert` | 縦書きの字形 |
| `zero` | スラッシュ付きのゼロ |

名前のある機能は、タグと名前を併せて出し、名前の無い機能はタグだけを出す。
読み上げのラベルも、画面と同じタグと名前にする。

### 可変軸

軸ごとに、タグ、登録された名前、いまの値、最小、既定、最大の値を出し、スライダーと数の入力で値を変えられるようにする。
登録された名前は、`wght` の「太さ」、`wdth` の「幅」、`ital` の「イタリック」、`slnt` の「傾き」、`opsz` の「光学サイズ」とし、ほかの軸はタグだけを出す。
初めの値は、`default` である。

軸の値は、小数第 2 位までの数とする。
スライダーの刻みは 1 とし、数の入力は小数第 2 位までを受けつけ、それより細かい桁は四捨五入する。
最小より小さい値と最大より大きい値は、それぞれ最小と最大に丸める。
数でない入力と空の入力は、前の値に戻す。

`--variations` には、丸めた後の値が `default` と違う軸だけを、`inspect` の `axes` の順に `tag=value` でカンマで区切って並べる。
`value` は、末尾の 0 と小数点を省いた十進で書く (`700`、`12.5`)。
値が `default` と違う軸が無いときは、`--variations` を渡さない。

### 描き直し

機能の選択か軸の値を変えると、見本を描き直す。
描き直すまでの待ちは、見本文の編集と同じく、最後の変更から 1,000 ミリ秒とする ([ADR 0166](0166-debounce-catalog-font-specimens.md))。

### 軸で出すスタイル

「スタイル」の選択肢 (Regular、Bold、Italic、Bold Italic) は、次の順に出し方を決める。

1. そのスタイルの実際のフェイスが、同じファミリー、入手元、版にあれば、そのフェイスで出す ([ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md) で実装済みのとおり)。
2. 無ければ、選んでいるフェイスの軸で出せるかを、次の表で調べる。

| スタイル | 選んでいるフェイスの条件 | 軸の値 |
| --- | --- | --- |
| Regular | Italic でない | `wght` を `default` |
| Bold | Italic でなく、`wght` の範囲が 700 を含む | `wght=700` |
| Italic | Italic であるか、`ital` の範囲が 1 を含む | Italic でなければ `ital=1` |
| Bold Italic | Italic であるか `ital` の範囲が 1 を含み、`wght` の範囲が 700 を含む | `wght=700`、Italic でなければ `ital=1` |

3. どちらでも出せないスタイルは、選べない。

選んでいるフェイスが Italic かどうかは、[ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md) の実装と同じく、スタイルの名前で決める。
スタイルの名前が四つのどれでもないフェイスでは、軸で出すスタイルを使わない。
一覧を読み終える前と、一覧を読めなかったときも、軸で出すスタイルを選べない。

軸で出すスタイルを選ぶと、表の軸の値をスライダーに置き、表に無い軸と機能の指定は変えない。
軸で出すスタイルを選んだ後に、`wght` と `ital` のスライダーを手で変えても、スタイルの選択は変えない。
同じく、軸の値を手で 700 にしても、スタイルの選択を Bold に変えない。
描画の要求は、スタイルの選択ではなく、いまのスライダーの値から作る。

実際のフェイスを替えたとき (1 で出すスタイルを選んだときを含む) は、機能と軸の指定をすべて外し、新しいフェイスの一覧を読み直す。

折りたたみの中に「機能と可変軸を既定に戻す」のボタンを置く。
このボタンは、機能をすべて「既定」に、軸をすべて `default` に戻し、スタイルの選択を選んでいるフェイスのスタイルに戻す。
見本文は戻さない。
見本文の「既定に戻す」は、機能と軸の指定を変えない。

### 一覧を読めないとき

`inspect` が失敗したとき (ktav が無い、終了コードが 0 でない、出力を読めない) は、折りたたみに「このフェイスの機能と可変軸を読めませんでした」と、ktav のエラーのメッセージを出す。
そのときも、見本文、実際のフェイスで出すスタイル、描画は使える。

`inspect` が成功したときは、テーブルごとに次のように扱う。

| 値 | 扱い |
| --- | --- |
| `gsub` か `gpos` が `null` | そのテーブルの機能を一覧に足さず、「機能の一覧を読めません」と出す |
| `status` が `unreadable` | そのテーブルの機能を一覧に足さず、「GSUB を読めません」か「GPOS を読めません」と出す |
| `status` が `missing` | そのテーブルの機能を一覧に足さない。理由は出さない |
| `complete` が `false` | 読めた機能を一覧に出し、「機能の一覧は途中までです」と出す |
| 機能も可変軸も無い | 「このフェイスには OpenType の機能も可変軸もありません」と出す |

## 実装しないこと

- 名前付きインスタンスでスタイルを出すこと。`inspect` が名前付きインスタンスを返さないので、返すようになってから別の ADR で扱う。
- `slnt` の軸で Italic を出すこと。どの角度を Italic とするかの決まりが無いので、`slnt` はスライダーで変えるだけにする。
- 選んでいるフェイスとは別の実際のフェイスに替えて、その軸でスタイルを出すこと。別のフェイスの軸は、そのフェイスの一覧を読むまで分からないためである。たとえば、Roman と Italic を別のファイルにした可変フォントで Roman を選んでいるときは、Bold Italic を選べない。Italic のフェイスに替えると選べる。
- フォントの `name` テーブルにある、スタイルセットや字形の変種の固有の名前を出すこと。`inspect` が返さないので、Aleph の名前だけを使う。
- `morx` などの AAT の機能を出すこと。`inspect` は GSUB と GPOS だけを返す。
- 機能や可変軸の指定を保存すること ([ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md) のとおり)。
- 一覧を読むために、フォントを取得すること。
- Sofel の `info` で機能を読むこと。可変軸を読めないので、ktav の一つの呼び出しで両方を読む。

## 不変条件

- I1: 機能の一覧は、そのフェイスの `inspect` の `gsub` と `gpos` に現れる `null` でないタグの集合に等しく、重複が無く、昇順である。
- I2: 描画の要求の `--features` は、「既定」でない機能だけを、一覧の順に、オンは `tag`、オフは `-tag` で並べたものである。どの機能も「既定」なら、`--features` を渡さない。
- I3: 描画の要求の `--variations` は、丸めた後の値が `default` と違う軸だけを、`axes` の順に、`min` 以上 `max` 以下の値で並べたものである。どの軸も `default` なら、`--variations` を渡さない。
- I4: 一覧を読む Tauri のコマンドは、`ktav_library::specimen` が返したパスとフェイスの番号の組でないときと、そのファイルが無いときは、ktav を呼ばない。
- I5: 軸で出すスタイルは、そのスタイルの実際のフェイスが無く、選んでいるフェイスの一覧を読み終えていて、「軸で出すスタイル」の表の条件を満たすときだけ選べる。
- I6: 欄に出す一覧は、いま選んでいるフェイスの `inspect` の結果だけから作る。
- I7: `inspect` が失敗しても、見本文、実際のフェイスで出すスタイル、描画は使える。
- I8: 欄に出す理由の文は、`inspect` の結果ごとに「一覧を読めないとき」の節の文と一致する。
- I9: 「機能と可変軸を既定に戻す」の後の描画の要求は、`--features` と `--variations` を持たない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `gsub` と `gpos` がどちらも `missing` で、`axes` が空 | 機能も軸も出さず、「このフェイスには OpenType の機能も可変軸もありません」と出す | I1, I8 |
| `gsub` と `gpos` の両方に `kern` がある | `kern` を一つだけ出す | I1 |
| `required` だけに現れるタグ | 一覧に出す | I1 |
| `tag` が `null` の参照 | 一覧に出さない | I1 |
| `gsub` が `null` | 「機能の一覧を読めません」と出す | I8 |
| `gpos` の `status` が `unreadable` | `gpos` の機能を足さず、「GPOS を読めません」と出す | I1, I8 |
| `complete` が `false` | 読めた機能と「機能の一覧は途中までです」を出す | I1, I8 |
| どの機能も「既定」 | `--features` を渡さない | I2 |
| `liga` を「オフ」、`ss01` を「オン」 | `--features=-liga,ss01` を渡す | I2 |
| `wght` を `default` のまま | `--variations` を渡さない | I3 |
| `wght` に `max` を超える値を入れる | `max` の値で `--variations` に渡す | I3 |
| `wght` に `min` より小さい値を入れる | `min` の値で `--variations` に渡す | I3 |
| `opsz` に 12.345 を入れる | `opsz=12.35` を渡す | I3 |
| `wght` に数でない文字列を入れる | 前の値のまま描く | I3 |
| `wght` の `max` が 700 ちょうどで、Bold のフェイスが無い | Bold を選べ、`wght=700` で描く | I5 |
| `wght` の `max` が 699 で、Bold のフェイスが無い | Bold を選べない | I5 |
| Bold の実際のフェイスと `wght` の両方がある | 実際のフェイスに替えて描く | I5 |
| `ital` が無く、`slnt` だけがあり、Italic のフェイスが無い | Italic を選べない | I5 |
| Italic のフェイスを選んでいて、`wght` の範囲が 700 を含み、Bold Italic のフェイスが無い | Bold Italic を選べ、そのフェイスで `wght=700` で描く | I5 |
| Roman を選んでいて、`ital` が無く、Bold Italic のフェイスが無い | Bold Italic を選べない | I5 |
| 一覧を読み終える前 | 軸で出すスタイルを選べない | I5 |
| 見本のファイルでないパスで一覧のコマンドを呼ぶ | ktav を呼ばずにエラーを返す | I4 |
| 覚えたパスでも、ファイルが消えている | ktav を呼ばずにエラーを返す | I4 |
| 一覧を読む間に別のフェイスを選ぶ | 前のフェイスの一覧を出さない | I6 |
| ktav が終了コード 1 で終わる | 理由を出し、見本文と描画を使える | I7, I8 |
| 軸で Bold を選んだ後に「機能と可変軸を既定に戻す」を押す | スタイルの選択を戻し、`--variations` を渡さない | I9 |

## 受けいれ条件

- A1: macOS のデバッグ版で、取り込んだ可変フォント (Source Serif 4 など) の見本を開くと、折りたたみに機能と可変軸が並ぶ。`liga` を「オフ」にすると合字が解け、`wght` を動かすと太さが変わり、Bold のフェイスが無いときも Bold を選ぶと太く描かれる。

## テスト設計

TypeScript のテストで、`inspect` の出力の JSON から機能の一覧と理由の文を作ること (I1、I8) と、欄の指定から `--features` と `--variations` を作ること (I2、I3、I9) を確かめる。
入力は、境界の表の行ごとに作った JSON とする。
同じテストで、軸で出すスタイルを選べる条件 (I5) と、`inspect` が失敗したときに見本文と描画の操作が残ること (I7) を確かめる。
フェイスを替えたときに前の結果を捨てることは、結果を返す順を入れ替えた偽の呼び出しで確かめる (I6)。

Rust のテストで、一覧のコマンドが、覚えていない組と消えたファイルを拒み、そのとき ktav を呼ばないことを確かめる (I4)。
ktav の代わりに、呼ばれた引数を記録する試験用のスクリプトを使う。

A1 は、macOS のデバッグ版で、可変フォントを取り込んで手で確かめる。

## トレードオフ

ktav の一つの呼び出しで機能と可変軸の両方を読めるので、Sofel の対応を待たずに欄を実装できる。
一方で、一覧を読む sofel (ktav の中の v1.0.0-rc3) と、描く Sofel (同梱の v1.0.0-rc1) の版が違う。
そのため、一覧に出た機能を、描く側の Sofel が扱えないことがありうる (未確認)。

機能を三つの選択肢にすると、既定の振る舞いを Aleph が推し量らずに済む。
一方で、チェックボックスより操作の数が増え、どの機能が既定でオンかは画面から分からない。

名前付きインスタンスと `slnt` で出すスタイルを先送りにするので、`wght` か `ital` を持たない可変フォントでは、軸で出すスタイルを選べない。
また、スタイルの選択と軸の値を連動させないので、軸を手で動かした後は、選択と描いた字形が合わないことがある。

## 参考文献

- [ADR 0159](0159-render-font-specimens-with-sofel.md)
- [ADR 0160](0160-manage-and-bundle-sofel.md)
- [ADR 0166](0166-debounce-catalog-font-specimens.md)
- [ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md)
- [ADR 0171](0171-manage-the-font-specimen-cache.md)
- [ADR 0180](0180-preview-imported-fonts.md)
- [tett23/ktav ADR 0033](https://github.com/tett23/ktav/blob/55136094145b66940e24275200dc8c1103139635/docs/adr/0033-inspect-validate-shape-and-render-font-files.md)
- [tett23/ktav ADR 0037](https://github.com/tett23/ktav/blob/55136094145b66940e24275200dc8c1103139635/docs/adr/0037-settle-font-probe-details.md)
- [OpenType Layout tag registry](https://learn.microsoft.com/en-us/typography/opentype/spec/featuretags)
- [OpenType design-variation axis tag registry](https://learn.microsoft.com/en-us/typography/opentype/spec/dvaraxisreg)
- [OpenType fvar table](https://learn.microsoft.com/en-us/typography/opentype/spec/fvar)
