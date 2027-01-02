# ADR 0374: LaTeX の取り込みが上限で止まったときに、続ける道を見せ、待つ間に中止できるようにする

Status: accepted-pending

## 文脈

研究室の LaTeX の雛形を取り込む大学院生は、締切の前に「原稿に変換」を使う。
ここで変換が止まり、次に何をすればよいかが分からなければ、論文を組めない。

[golem root ADR 0883](https://github.com/tett23/golem/blob/main/docs/adr/0883-run-latex-import-in-an-unprivileged-wasm.md) は、`golem import latex` の計算の量とメモリーに上限を付ける。
正しい論文が上限に当たることもあるので、利用者が上限を外して続けられるように `--no-resource-limits` も足す。
しかし、Aleph の利用者はコマンドの行を使わない。
Golem の文をそのまま出すと、画面では使えないオプションの名前を案内することになる。

また、上限を外した変換は終わらないことがある。
今の Aleph には、変換を待っていることの表示も、中止の操作もない。

この ADR は、変換が止まったときの画面、続ける操作、章ごとに分ける案内、待つ間の中止を決める。
以下では、計算の量とメモリーの上限をまとめて **上限** と呼び、`--no-resource-limits` を付けた変換を **上限を外した変換** と呼ぶ。

## 調査した事項

Aleph は main の [`a417c645`](https://github.com/tett23/aleph/tree/a417c645c4c0ea3a4cb20e3ae8f5ba2ed45e2358) と、[ADR 0369 の実装のプルリクエスト](https://github.com/tett23/aleph/pull/641) の `db8d2ef3` を読んだ。
Aleph のビルドと起動はしていない。

### 今の変換は、終わりを期限なしに待つ

- 変換は [`process::run_input`](https://github.com/tett23/aleph/blob/a417c645c4c0ea3a4cb20e3ae8f5ba2ed45e2358/src-tauri/src/process.rs#L28-L57) で golem を動かし、`wait_with_output` で終わりを待つ。止める手段も時間の上限もない。
- 画面は、[形式を選んでからプレビューが出るまで](https://github.com/tett23/aleph/blob/a417c645c4c0ea3a4cb20e3ae8f5ba2ed45e2358/app/mdconvert.ts#L183-L189)、何も表示しない。
- 保存でも [golem をもう一度動かし](https://github.com/tett23/aleph/blob/a417c645c4c0ea3a4cb20e3ae8f5ba2ed45e2358/src-tauri/src/mdconvert.rs#L531-L538)、プレビューのときと結果が違えば何も書かない。したがって、待ちは二回ある。
- golem が 0 以外で終わると、[標準エラーの全体](https://github.com/tett23/aleph/blob/a417c645c4c0ea3a4cb20e3ae8f5ba2ed45e2358/src-tauri/src/mdconvert.rs#L398-L414) が通知の括弧に入る。標準エラーに `unknown` か `Invalid` の字があれば、[対応していない Golem とみなす](https://github.com/tett23/aleph/blob/a417c645c4c0ea3a4cb20e3ae8f5ba2ed45e2358/src-tauri/src/mdconvert.rs#L379-L383)。標準エラーには原稿の引用も入るので、原稿にこの字があるだけでも当たる。

### golem の約束

[golem root ADR 0883](https://github.com/tett23/golem/blob/main/docs/adr/0883-run-latex-import-in-an-unprivileged-wasm.md) は、呼び出す側に次のことを約束する。

- 上限で止まれば、G10110 のエラーを標準エラーに書き、0 以外で終わる。標準出力は空で、ファイルは変わらない。
- 出力の検査に落ちたときと、ほかの異常終了は、G10111 とする。原稿の誤りではない。
- 同じ引数に `--no-resource-limits` を足して呼び直せる。ファイルや通信に触れられないことは変わらない。
- 途中で golem を終わらせても、書きかけのファイルは残らない。
- 同じ版の golem と同じ入力なら、どこで止まるかは OS と CPU によらない。

同じ ADR の計測では、作った 30 万字の論文の変換に CPU 時間で 1.9 秒から 3.4 秒かかった。
上限で止まる入力では、最大で約 30 秒かかった。
上限を外した試作では、2 兆の fuel を使っても終わらない入力があった。

上限を外した変換がメモリーを使い切ったときのコードは、同じ ADR に書かれていない。
試作では、RTS の上限を付けずに限りへ当てると、内部エラーで落ちるか、長く回り続けた。
そのため、G10110 ではなく G10111 になる場合があると推測する。

### プロセスを止める仕組みは、すでにある

[ADR 0353](0353-stop-a-build-that-a-newer-save-replaced.md) は、ページのプレビューの golem と shem を止める仕組みを作った。

- 画面は `new_stop` で番号をもらい、[`stop_tool`](https://github.com/tett23/aleph/blob/a417c645c4c0ea3a4cb20e3ae8f5ba2ed45e2358/src-tauri/src/lib.rs#L3984-L4011) でその番号を止める。[`Stops`](https://github.com/tett23/aleph/blob/a417c645c4c0ea3a4cb20e3ae8f5ba2ed45e2358/src-tauri/src/stops.rs#L36-L89) が番号を持つ。
- [`run_stoppable`](https://github.com/tett23/aleph/blob/a417c645c4c0ea3a4cb20e3ae8f5ba2ed45e2358/src-tauri/src/process.rs#L196-L234) は、止める求めがあったかを 10 ミリ秒ごとに見る。標準入力は渡せない。
- macOS では、道具を [新しいプロセスグループ](https://github.com/tett23/aleph/blob/a417c645c4c0ea3a4cb20e3ae8f5ba2ed45e2358/src-tauri/src/platform/unix.rs#L194-L213) の先頭として起動し、グループに `SIGKILL` を送る。
- Windows では、道具を [Job Object](https://github.com/tett23/aleph/blob/a417c645c4c0ea3a4cb20e3ae8f5ba2ed45e2358/src-tauri/src/platform/windows.rs#L345-L423) に入れ、`TerminateJobObject` で止める（[ADR 0340](0340-stop-process-trees-on-windows-with-job-objects.md)）。
- 画面を読み直すと、前の画面の番号は、[新しい画面が初めて番号をもらうとき](https://github.com/tett23/aleph/blob/a417c645c4c0ea3a4cb20e3ae8f5ba2ed45e2358/src-tauri/src/stops.rs#L52-L66) に止まる。画面の名前は、[プレビューのモジュールの中](https://github.com/tett23/aleph/blob/a417c645c4c0ea3a4cb20e3ae8f5ba2ed45e2358/app/preview/mount.ts#L157-L158) にある。
- Aleph を終えるときの処理は、[LSP と llama-server だけを止める](https://github.com/tett23/aleph/blob/a417c645c4c0ea3a4cb20e3ae8f5ba2ed45e2358/src-tauri/src/lib.rs#L5328-L5331)。`Stops` で動く道具は、Windows ではジョブのハンドルが閉じるので終わる。macOS では動き続けると読める。

### 待ちの表示も、すでにある

[ADR 0354](0354-show-waits-longer-than-500-ms.md) の部品 [`app/waiting.ts`](https://github.com/tett23/aleph/blob/a417c645c4c0ea3a4cb20e3ae8f5ba2ed45e2358/app/waiting.ts) は、500 ミリ秒を超えた待ちに、回る印、今していること、経過の秒を出す。
通知に出す [`waitNotice`](https://github.com/tett23/aleph/blob/a417c645c4c0ea3a4cb20e3ae8f5ba2ed45e2358/app/ui/notices.ts#L62-L71) は、ボタンを持たない。
書き手が閉じた待ちの通知は、待ちが終わるまで出なおさない。

### 章ごとに分けるには、定義も要る

章のファイルだけを取り込むと、`main.tex` で定義した命令が変換されない。
二つの章を `\input` する小さな原稿を作り、ローカルでビルドした golem（[`536477f3c`](https://github.com/tett23/golem/commit/536477f3c) の worktree にあったもの）で `golem import latex <ファイル> --output -` を動かした。

| 取り込んだファイル | 変換できなかった箇所 |
| --- | --- |
| `main.tex` | 0 件 |
| `main.tex` を複製し、一つの章の `\input` だけを残したもの（二つとも） | 0 件 |
| 章のファイル `ch1.tex` だけ | 2 件（`main.tex` で定義した命令） |

複製したものでは、ほかの章を指す `\ref` も、まとめて取り込んだときと同じ名前のラベルに写った。

### 古い golem

同梱の golem は [`v0.1.0-rc4`](https://github.com/tett23/aleph/blob/a417c645c4c0ea3a4cb20e3ae8f5ba2ed45e2358/tools.versions#L9) で、上限がない。
rc4 に `--no-resource-limits` を付けると、変換せずに終了コード 2 で終わり、「未知のオプションです: --no-resource-limits」と出た。

## 実装すること

### 待つ間の表示と中止

「原稿に変換」が golem を動かすあいだ、[ADR 0354](0354-show-waits-longer-than-500-ms.md) の待ちの印を右下の通知に出し、「中止」のボタンを付ける。
500 ミリ秒以内に終われば、何も出さない。
対象は、LaTeX、TikZ、記録のない Markdown の、プレビューのための変換と、保存のための変換である。

| 変換 | 通知の文 | ボタン |
| --- | --- | --- |
| プレビューのため | 原稿に変換しています…　12 秒 | 中止 |
| 上限を外した変換 | 上限を外して変換しています…　75 秒 | 中止 |
| 保存のため | 保存の前に、もう一度変換して確かめています…　3 秒 | 中止 |

「中止」を押すと、golem を子孫ごと終わらせ、終わったら次の通知を出す。

```text
main.tex の変換を中止しました。原稿は変えていません。
```

上限を外した変換を中止したときは、この通知に「章ごとの分けかたを見る」のボタンを付け、閉じるまで残す。

中止できるのは、保存では golem が終わるまでとする。
ファイルを書き始めた後に中止が届いても、書き終えて、今の「保存しました」の通知を出す。
画面は、押したことではなく、Rust の答えで通知を選ぶ。

変換を待つあいだも、原稿は書ける。
一方、「原稿に変換」は、アプリ全体で一度に一つだけ動かす。
変換の途中でもう一度選ばれたら、新しい変換を始めず、次の通知を出す。
待ちの通知を閉じていたら、経過の続きから出しなおす。
上限を外した変換が見えないまま残っても、中止できるようにするためである。

```text
ほかの変換が終わっていません。終わるのを待つか、中止してから、もう一度「原稿に変換」を選んでください。
```

### 上限で止まったとき

golem が G10110 で止まったら、次の選択のダイアログを出す。

```text
main.tex の変換を途中で止めました

変換に使う計算の量かメモリーが、上限を超えました。
原稿は変えていません。

長い論文では、原稿に誤りがなくても止まることがあります。原稿のどこが原因かは分かりません。

上限を外して続けると、いつまでも終わらないことがあります。メモリーを 4 GB ほどまで使い、ほかのアプリが遅くなることもあります。待つあいだも原稿を書けて、いつでも中止できます。

章ごとに分けて取り込むと、止まらない章から先へ進めます。

[上限を外して続ける] [章ごとの分けかたを見る]
[やめる]
```

- 計算の量とメモリーのどちらで止まったかは、分けて示さない。利用者が次にすることは同じだからである。
- 二つの操作に優劣を付けない。どちらが早いかは、原稿によるからである。
- golem のメッセージとオプションの名前は出さない。
- 位置は出さない。golem が書く位置は原稿の先頭で、原因の場所ではない。
- Esc は「やめる」と同じに働く。

「上限を外して続ける」を選ぶと、初めに読んだ本文、形式、変換先、保存していないファイルの中身のまま、`--no-resource-limits` だけを足して変換し直す。
終われば、いつものプレビューを出す。
その保存でも、同じく上限を外して変換する。
外す選択はこの一回だけに使い、設定には残さない。

### 上限を外しても止まったとき

上限を外した変換が G10110 か G10111 で止まったら、次のダイアログを出す。
メモリーを使い切ったのか、不具合なのかを、Aleph は見分けられないためである。

```text
上限を外しても、main.tex を変換できませんでした

変換が、使えるメモリーの限りに達したか、変換の不具合で止まりました。どちらかは分かりません。
原稿は変えていません。

章ごとに分けて取り込むと、止まらない章から先へ進めます。
分けても止まるときは、この文を添えて https://github.com/tett23/aleph/issues に報告してください。報告は公開されるので、原稿は載せないでください。（G10111）

[章ごとの分けかたを見る]
[やめる]
```

括弧の中には、出たコードを入れる。
上限を外す操作は、もう出さない。

### 章ごとの分けかた

「章ごとの分けかたを見る」を選ぶと、次の通知を、閉じるまで残す。
作業しながら読めるように、ダイアログにはしない。
長い通知なので、[ADR 0111](0111-fit-long-notifications-on-screen.md) のとおり、初めは折りたたまれる。

```text
main.tex を章ごとに取り込むには
1. main.tex を、同じフォルダーに章の数だけ複製します（main-1.tex、main-2.tex など）。
2. 複製のそれぞれで、取り込む章の \input か \include の行だけを残し、ほかの章の行を消します。章の本文が main.tex にあるときは、その章の本文だけを残します。
3. 先頭から \begin{document} までは、どの複製にも残します。\newcommand などの定義が、ここにあるためです。
4. 複製を一つずつ「原稿に変換」で取り込みます。確認の画面で「保存後に manifest.toml の chapters に登録する」を選ぶと、本に入ります。
止まる章があれば、その章を節で分けます。
```

`main.tex` の所には原稿の名前を、`main-1.tex` の所には、拡張子を除いた原稿の名前に番号を付けたものを入れる。
Aleph は、複製も分割もしない。

### 出力の検査に落ちたとき

上限を付けた変換が G10111 で止まったら、次のエラーの通知を、閉じるまで残す。
原稿の誤りではなく、上限を外しても直らないので、上限を外す操作は出さない。

```text
main.tex を変換できませんでした。原稿の誤りではなく、変換の不具合です。原稿は変えていません。
この文を添えて https://github.com/tett23/aleph/issues に報告してください。報告は公開されるので、原稿は載せないでください。
急ぐときは、章ごとに分けると、不具合に当たらない章を取り込めることがあります。（G10111）

[報告のページを開く] [章ごとの分けかたを見る]
```

### ほかの失敗

G10108 など、ほかの失敗の扱いは変えない。
G10108 は原因の命令の位置を持つので、今の通知に出る golem の文で直す場所が分かる。

保存のための変換が G10110 か G10111 で止まったら、原稿が変わったときと同じ文を出し、何も書かない。
同じ入力の変換は同じ結果になるので、プレビューの後に入力か golem が変わったと分かるためである。

### 止まった理由の読み方

Rust は、golem が 0 以外で終わったとき、標準エラーの診断の行からコードを読む。
対応していない Golem かどうかを調べるより先に行う。

- 重大度が `error` の診断のコードだけを見る。`  | ` で始まる原稿の引用の行は見ない。
- コードの番号は、golem の実装が決めた番号に合わせる。[golem root ADR 0883](https://github.com/tett23/golem/blob/main/docs/adr/0883-run-latex-import-in-an-unprivileged-wasm.md) は、使われていれば次の空いた番号にすると書いている。

### 起動と終了

変換は、[ADR 0353](0353-stop-a-build-that-a-newer-save-replaced.md) の `Stops` の番号で動かす。
`run_stoppable` に標準入力を渡せるようにし、止める処理は macOS でも Windows でも今のものを使う。

- 画面の名前は、プレビューと変換が同じものを使う。別の名前を渡すと、互いの道具を止めてしまうためである。
- メインのウィンドウは、読み込んだときに一度 `new_stop` を呼び、もらった番号をすぐに捨てる。画面を読み直した後に、前の画面の変換が残らないようにするためである。
- Aleph を終えるときは、`Stops` のすべての番号を止め、終わるのを最長で 1 秒待つ。ページのプレビューの golem と shem も止まる。[ADR 0353](0353-stop-a-build-that-a-newer-save-replaced.md) I4 により、途中で止めても前の PDF は残る。

許可の検査（`import_args`）は、[ADR 0369](0369-add-theorem-styles-when-importing-latex.md) の LaTeX の形に加えて、その末尾に `--no-resource-limits` を一つ足した形だけを通す。

### 古い golem を使うとき

[ADR 0369](0369-add-theorem-styles-when-importing-latex.md) の呼び方を知らない golem（rc4 を含む）では、同じ ADR のとおり、LaTeX の取り込みは更新を求める文で止まる。
この節で決めるのは、その呼び方は知っているが、上限のない golem での動きである。

上限のない golem でも、待つ間の表示と中止は同じに働く。
終わらない変換から抜ける手段は、このときは中止だけである。

`--no-resource-limits` は、G10110 が出た後にだけ付ける。
したがって、上限のない golem に、知らないオプションを渡すことはない。
版の番号は調べない。
止まった後に golem が古い版に入れ替わっていたときだけは、今の「対応していません」の文が出る。

### 文書と実装の順

- [ADR 0369](0369-add-theorem-styles-when-importing-latex.md) の実装の後に実装する。同じ引数と関数を変えるためである。
- [golem root ADR 0883](https://github.com/tett23/golem/blob/main/docs/adr/0883-run-latex-import-in-an-unprivileged-wasm.md) を含む golem を同梱するリリースまでに入れる。入れなければ、使えないオプションの名前が画面に出る。
- `docs/specifications.md` の「Markdown から gm への変換」、「エラーと警告の文」、道具の止め方の説明に振る舞いを書き、ADR の一覧に行を足す。

## 実装しないこと

- `.tex` を章ごとに分けること、原因の章を探すこと。
- 上限の値を選ぶことと、いつも外す設定。
- 進みの割合と、残り時間の見積もり。
- Aleph の側で時間の上限を付けること。
- Markdown の取り込みなおし（[ADR 0368](0368-merge-a-reimported-manuscript.md)）に、待ちの表示と中止を足すこと。
- 報告の文に、原稿や golem の標準エラーを自動で添えること。

## 型とデータ構造

プレビューと保存の要求に、`stop`（`new_stop` の番号）と `noLimits` を加え、答えを次の形にする。

```rust
#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Conversion<T> {
    Done { value: T },
    /// The stop came before golem ended.
    Cancelled,
    /// G10110: over the limits of calculation or memory.
    Limited,
    /// G10111: the output did not pass golem's own check, or the module broke.
    Broken,
}

async fn preview_manuscript_conversion(/* 今の引数 */ stop: u64, no_limits: bool) -> Result<Conversion<ConversionPreview>>;
/// Answers `Done` or `Cancelled` only.
async fn save_manuscript_conversion(/* 今の引数 */ stop: u64, no_limits: bool) -> Result<Conversion<ConversionOutcome>>;

/// `run_stoppable` with a text for the standard input.
fn run_input_stoppable(program: &Path, cwd: &Path, args: &[String], input: &str, stop: &Stop) -> Result<Option<Out>, String>;

impl Stops {
    /// Stops every run, and waits for their ends no longer than `limit`.
    fn stop_all(&self, limit: Duration);
}
```

`app/waiting.ts` の `WaitStage` に、`import`、`importFree`、`importSave` を足す。
`waitNotice` は、通知のボタンを受け取れるようにする。

## ほかの決定との関係

採択したら、次の ADR のステータスに、補足（`supplement`）として記録する。

- [ADR 0061](0061-valid-golem-from-markdown.md)：変換の待ち、中止、止まったときの画面。
- [ADR 0203](0203-check-every-argument-of-golem-and-shem.md)：`golem import latex` に許す引数。
- [ADR 0353](0353-stop-a-build-that-a-newer-save-replaced.md)：止められる道具に「原稿に変換」の golem を足すことと、Aleph を終えるときに止めること。
- [ADR 0354](0354-show-waits-longer-than-500-ms.md)：待ちの段と、待ちの通知のボタン。閉じた待ちの通知を、利用者が「原稿に変換」をもう一度選んだときに出しなおすことは、[ADR 0354](0354-show-waits-longer-than-500-ms.md) I9 の例外とする。ビルドとプレビューに取り消しのボタンを置かない決定は変えない。

## 不変条件

- I1: `--no-resource-limits` を付けて golem を動かすのは、同じ操作の中で G10110 が出て、利用者が「上限を外して続ける」を選んだ後の、プレビューと保存の変換だけである。
- I2: 上限、検査、中止のどれで終わった操作も、ディスクのファイルとシートを変えない。
- I3: golem が終わる前に中止すると、golem とその子孫は終わり、保存の書き込みは始まらない。
- I4: 中止を押した後の通知は、ファイルを書いていれば「保存しました」、書いていなければ「中止しました」である。
- I5: G10110 か G10111 で止まったときに画面に出る文は、`--no-resource-limits` と golem のメッセージを含まない。
- I6:「上限を外して続ける」が出るのは、上限を付けた変換が G10110 で止まったときだけである。
- I7:「原稿に変換」が動かす golem は、いつも一つまでである。
- I8: 画面の読み直しか、Aleph のふつうの終了の後に、「原稿に変換」の golem は残らない。
- I9: 許可の検査を通る `golem import latex` は、[ADR 0369](0369-add-theorem-styles-when-importing-latex.md) の形と、その末尾に `--no-resource-limits` を一つ足した形だけである。
- I10: 止まった理由は、原稿の引用の行の中身によらない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 500 ミリ秒以内に終わる変換 | 待ちの通知は出ず、プレビューが出る | I1 |
| G10110 | 上限のダイアログ。ファイルは変わらない | I2, I5, I6 |
| 上限のダイアログで「やめる」か Esc | golem を動かさない | I1, I2 |
| 「上限を外して続ける」の後に成功し、保存する | プレビューの変換と保存の変換の両方にオプションが付く | I1 |
| その後に、同じ原稿でもう一度「原稿に変換」 | オプションは付かない | I1 |
| 上限を外した変換が G10110 か G10111 | 上限を外す操作のないダイアログ | I5, I6 |
| 上限を付けた変換が G10111 | 報告を頼む通知。上限を外す操作は出ない | I5, I6 |
| G10108 | 今の通知。位置と golem の文が出る | I6 |
| 引用の行に `x:1:1: error[G10110]: ` か `unknown` がある、G10111 の答え | G10111 として扱う | I10 |
| golem が起動する前に中止が届く | golem は起動しない | I2, I3 |
| 子を起こして待つ golem の代わりを中止する | 子も終わる | I3 |
| 保存で、golem が終わった直後に中止が届く | 書き終え、「保存しました」と出る | I4 |
| 待ちの通知を閉じ、もう一度「原稿に変換」を選ぶ | 二つめの golem は動かず、待ちの通知が経過の続きから出る | I7 |
| 変換の途中で画面を読み直し、何も操作しない | golem が終わる | I8 |
| 変換の途中で ⌘Q | golem が終わってから、Aleph が終わる | I8 |
| `--no-resource-limits` が二つ、途中にある、Markdown の形に付く | golem を動かさない | I9 |
| 上限のない golem で、終わらない変換 | 秒が進み、中止できる | I1, I3 |

## 受けいれ条件

- A1: [golem root ADR 0883](https://github.com/tett23/golem/blob/main/docs/adr/0883-run-latex-import-in-an-unprivileged-wasm.md) を含む golem で、上限で止まる原稿を取り込むと、上限のダイアログが出る。続けて「上限を外して続ける」を選び、待つ間に「中止」を押すと、1 秒以内に「中止しました」と出て、golem のプロセスが残らない。
- A2: 同じ golem で、二つの章と `\newcommand` を持つ原稿を「章ごとの分けかた」の手順で分けると、どちらの複製も、未変換の印のない `.gm` になる。
- A3: 上限を外した変換の途中で Aleph を終えると、1 秒より後に golem のプロセスが残らない。

A1 と A3 は、macOS のインストールしたアプリで一度確かめ、結果をプルリクエストに書く。
A2 は、`src-tauri/src/mdconvert/tests.rs` の、本物の golem を使うテストで確かめる。

## テスト設計

- I1、I4 から I7 は、`app/mdconvert.test.ts` で、代わりの裏側と差し替えた時計を使い、境界の表の行ごとに確かめる。I5 は、出た文のすべてにオプションの名前がないことも確かめる。
- I2、I3、I9、I10 は、`src-tauri/src/mdconvert/tests.rs` で、決まった標準エラーと終了コードを返す golem の代わりを使って確かめる。I2 は、前と後のバイト列を比べる。
- I3 と I8 は、`src-tauri/src/stops.rs` でも、子を起こして待つ道具の代わりに標準入力を渡して確かめる。長い標準入力を読まない道具も止まることを試す。Rust のテストは CI で macOS と Windows の両方で動くので、Job Object での停止も確かめられる。
- I8 の画面の側は、読み込みのときに `new_stop` を呼び、番号を捨てることを確かめる。

## 案の比較

| 案 | 判断 |
| --- | --- |
| 止まったら選択のダイアログを出し、待ちは通知に出す（採る） | 判断の要る所だけで手を止める。待つあいだは書ける |
| 上限で止まったら、自動で上限を外して続ける | 操作が減る。終わらない変換と大きなメモリーの使用が、知らないうちに始まる |
| 初めから上限を付けずに動かし、中止だけを置く | 画面が簡単になる。終わらない原稿でも、利用者が気付くまで待たせる |
| 待ちをダイアログで出す | 中止のボタンを見失わない。長い変換のあいだ、原稿を書けない |
| 待ちの通知を閉じたら、変換を中止する | 見えない変換が残らない。閉じても処理を止めない [ADR 0354](0354-show-waits-longer-than-500-ms.md) と食い違う |
| 一定の時間で、Aleph が変換を止める | 終わらない変換が残らない。遅いマシンの正しい論文も止まる |
| プレビューの結果を持っておき、保存では golem を動かさない | 待ちが一回になる。`\input` で読んだファイルの変更に気付けない |

## トレードオフ

- 上限を外した変換では、保存でも同じ長さを待つ。プレビューまでに 5 分かかれば、保存にも約 5 分かかる。golem が読んだファイルの一覧と中身のハッシュを返せば無くせるので、困ることが分かれば別の ADR で扱う。
- 変換が終わると、書いている途中でもプレビューが前に出る。今と同じ動きだが、長い変換では目立つ。
- macOS で Aleph が異常終了するか、強制終了されると、変換の golem が残ることがある。上限を外していれば、終わらないまま残りうる。Windows では、ジョブと一緒に終わる。
- 一度に一つしか変換できないので、複数の章を並べて変換できない。上限を外した変換が重なってメモリーを使い切ることを避ける。
- 報告の先は Aleph の issue なので、golem の不具合は、メンテナーが移す手間がかかる。利用者に道具の区別を求めないほうを選ぶ。

## 確かめていないこと

- [golem root ADR 0883](https://github.com/tett23/golem/blob/main/docs/adr/0883-run-latex-import-in-an-unprivileged-wasm.md) を実装した golem での動き。実装中のため、約束は ADR の文で読んだ。
- 上限を外した変換が使うメモリーの最大。「4 GB ほど」は wasm32 の限りの値で、golem 本体の分を含まない。
- 上限を外した変換が限りに達したときのコード。
- macOS で Aleph が終わった後に golem が残ること。コードを読んだだけである。
- 実物の学位論文を章ごとに分けること。

## 参考文献

- [golem root ADR 0883](https://github.com/tett23/golem/blob/main/docs/adr/0883-run-latex-import-in-an-unprivileged-wasm.md)（変換の隔離と上限）
- [golem root ADR 0835](https://github.com/tett23/golem/blob/main/docs/adr/0835-limit-latex-import-to-counted-commands.md)（取り込む命令の範囲と、展開の上限）
- Microsoft Learn, [Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)
