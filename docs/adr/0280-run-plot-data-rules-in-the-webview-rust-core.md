# ADR 0280: プロットのデータの規則を WebView 内の Rust の実装で行う

Status: accepted-pending

## 文脈

[ADR 0116](0116-own-domain-logic-in-rust.md) は、プロットのデータ（CSV の解釈結果と書き出すデータ）を Rust へ移す対象に挙げ、移した処理の TypeScript 実装を取り除くと決める。
同じ ADR は、ポインタの移動やキー入力ごとに動く純粋な処理を移すときは、移行前後の応答時間と IPC の回数を計測してから切り替え、別の実行方式が必要になった場合はその方式を ADR で決めると定める。
プロットの規則は、メインウィンドウのほかに、プロットのウィンドウ（`plot-*`）とプロットのタブのウィンドウ（`tab-plot-*`）でも動く。
この二つのウィンドウが呼べる app コマンドの組は、[ADR 0205](0205-limit-app-commands-per-window.md)、[ADR 0214](0214-share-app-commands-between-sheet-and-tab-windows.md)、[ADR 0266](0266-limit-plot-timeline-calculations-to-plot-windows.md) が固定している。
そのため、プロットの規則を Tauri の app コマンドとして Rust に置くと、この二つのウィンドウの許可を広げることになり、[ADR 0116](0116-own-domain-logic-in-rust.md) の決定だけでは移せない。
この ADR は、[ADR 0264](0264-share-the-rust-delimited-text-codec-in-the-webview.md) と同じく [ADR 0116](0116-own-domain-logic-in-rust.md) の「移行中に保つ振る舞い」を補い、プロットの規則を、[ADR 0264](0264-share-the-rust-delimited-text-codec-in-the-webview.md) が CSV と TSV の変換に使う WebView 内の Rust の実装へ移すと決める。

## 調査した事項

この節の事実は、Aleph の `2f377dd` で確かめた。

プロットの規則は `app/plot/data.ts` にある。 [data.ts](https://github.com/tett23/aleph/blob/2f377dd8f3e6dd264c66af00a51fc4f1a8915726/app/plot/data.ts#L4-L63)
固定の列は `PLOT_COLUMNS` の 13 列で、各列はキーと画面の名前を持つ。
`parsePlot` は CSV を見出しと行に分ける。見出しの前後の空白を除き、固定の列のキーにない見出しを追加の列とし、空の見出しの列を捨て、どのセルも空白だけの行を捨てる。
`writePlot` は、固定の列、追加の列の順にキーを並べた見出しと、その順のセルで CSV を書く。
`namesCell` はセルを改行、`;`、`；`、`、`、`,` で分け、`linesCell` は改行、`;`、`；` で分ける。どちらも各要素の前後の空白を除き、空の要素を捨てる。
CSV の構文解析と書き出しそのものは、[ADR 0264](0264-share-the-rust-delimited-text-codec-in-the-webview.md) に従ってすでに `app/csv.ts` から WebAssembly の Rust 実装を同期的に呼ぶ。 [csv.ts](https://github.com/tett23/aleph/blob/2f377dd8f3e6dd264c66af00a51fc4f1a8915726/app/csv.ts#L22-L26) [wasm.rs](https://github.com/tett23/aleph/blob/2f377dd8f3e6dd264c66af00a51fc4f1a8915726/canvas-engine/src/wasm.rs#L157-L162)

プロットの規則を呼ぶ箇所は次のとおりである。

- `parsePlot` と `writePlot` は、プロットの表を開くときと保存するときに `app/plot/view.ts` から呼ばれる。 [読み込み](https://github.com/tett23/aleph/blob/2f377dd8f3e6dd264c66af00a51fc4f1a8915726/app/plot/view.ts#L418) [保存](https://github.com/tett23/aleph/blob/2f377dd8f3e6dd264c66af00a51fc4f1a8915726/app/plot/view.ts#L178)
- `parsePlot` は、メインウィンドウの `plotRows` でも呼ばれる。`plotRows` は、予定字数、アシスタントの文脈、キーワードの集計に行を渡す。 [mount.ts](https://github.com/tett23/aleph/blob/2f377dd8f3e6dd264c66af00a51fc4f1a8915726/app/plot/mount.ts#L26-L31)
- `namesCell` は、プロットの表を描くたびに、各行のサブプロットのセルに対して呼ばれる。 [view.ts](https://github.com/tett23/aleph/blob/2f377dd8f3e6dd264c66af00a51fc4f1a8915726/app/plot/view.ts#L202) [view.ts](https://github.com/tett23/aleph/blob/2f377dd8f3e6dd264c66af00a51fc4f1a8915726/app/plot/view.ts#L212)
- 視点人物、登場人物、場所のセルの `namesCell` と、`linesCell` は、アシスタントの文脈とキーワードの集計だけが呼ぶ。 [attach.ts](https://github.com/tett23/aleph/blob/2f377dd8f3e6dd264c66af00a51fc4f1a8915726/app/attach.ts#L172-L179) [keywords.ts](https://github.com/tett23/aleph/blob/2f377dd8f3e6dd264c66af00a51fc4f1a8915726/app/keywords.ts#L32)

WebAssembly の実装を読み込めないときの今の振る舞いは次のとおりである。

- ウィンドウの初期化は、読み込みに失敗すると `DELIMITED_UNAVAILABLE` の通知を出し、そのままウィンドウを開く。 [main.ts](https://github.com/tett23/aleph/blob/2f377dd8f3e6dd264c66af00a51fc4f1a8915726/app/main.ts#L334-L335)
- プロットの表は、読み込みが終わっていなければ、表を作らずに同じ文を出す。 [view.ts](https://github.com/tett23/aleph/blob/2f377dd8f3e6dd264c66af00a51fc4f1a8915726/app/plot/view.ts#L117-L122)
- `plotRows` は、読み込みが終わっていなければ空の行を返す。 [mount.ts](https://github.com/tett23/aleph/blob/2f377dd8f3e6dd264c66af00a51fc4f1a8915726/app/plot/mount.ts#L27)

ウィンドウの許可は次のとおりである。

- `plot-*` が呼べるのは、すべてのウィンドウに共通する組に `config_load`、`read_text`、`write_text`、`plot_timeline` を足したものである。 [テスト](https://github.com/tett23/aleph/blob/2f377dd8f3e6dd264c66af00a51fc4f1a8915726/src-tauri/tests/adr0205_window_commands.rs#L196-L197)
- `tab-plot-*` が呼べるのは、[ADR 0214](0214-share-app-commands-between-sheet-and-tab-windows.md) のシートとタブのウィンドウの組に `plot_timeline` を足したものである。 [テスト](https://github.com/tett23/aleph/blob/2f377dd8f3e6dd264c66af00a51fc4f1a8915726/src-tauri/tests/adr0205_window_commands.rs#L275-L283)
- `src-tauri` は CSV の構文解析器を持たず、WebAssembly の実装がある `canvas-engine` に依存していない。

## 実装すること

### 実行する場所

プロットのデータの規則は、[ADR 0264](0264-share-the-rust-delimited-text-codec-in-the-webview.md) と同じ WebAssembly の Rust 実装に置き、WebView から同期的に呼ぶ。
Tauri の app コマンドは足さず、どのウィンドウの許可も変えない。
移す規則は、固定の列のキーの並び、CSV からプロットへの解釈（`parsePlot`）、プロットから CSV への書き出し（`writePlot`）、セルの分け方（`namesCell` と `linesCell`）である。

### 呼び出しの形

この節では、プロットの各行を **行**（`rows` の要素、列のキーから値への対応）と呼び、追加の列のキーの並びを `extras` と呼ぶ。
`canvas-engine` の要求に、固定の列、プロットの解釈、プロットの書き出し、セルの分割の四つを足す。

- 固定の列の要求は、固定の列のキーを表の順に返す。
- プロットの解釈は CSV の文字列を受け、`rows` と `extras` を返す。
- プロットの書き出しは `rows` と `extras` を受け、CSV の文字列を返す。
- セルの分割は、セルの文字列と分け方（`Names` か `Lines` か）を受け、分けた要素の並びを返す。

固定の列のキーの並びは Rust の一箇所に置く。
画面の側は、ウィンドウの初期化で固定の列のキーを受け取り、キーごとの画面の名前と幅だけを `app/plot/data.ts` に持つ。
`app/plot/data.ts` の `parsePlot`、`writePlot`、`namesCell`、`linesCell` は、名前と型を保ったまま、中身を WebAssembly の呼び出しに替える。
CSV の構文解析と書き出しは、Rust の中で [ADR 0264](0264-share-the-rust-delimited-text-codec-in-the-webview.md) の実装をそのまま使う。
前後の空白を除く規則は、移行前の JavaScript の `String.prototype.trim` と同じ文字の集合（ECMAScript の WhiteSpace と LineTerminator。U+FEFF を含み、U+0085 を含まない）とする。

### 読み込めないときの振る舞い

WebAssembly の実装を読み込めないときの振る舞いは、今のまま保つ。
ウィンドウは通知を出して開き、プロットの表は表を作らずに通知の文を出し、`plotRows` は空の行を返す。
`namesCell` と `linesCell` に渡るセルは、どれも読み込みが終わった後の `parsePlot` が返した行のセルなので、読み込みの前に呼ばれることはない。
この前提が崩れて読み込みの前に呼ばれたときは、`DELIMITED_UNAVAILABLE` の例外を投げる。

### 切り替えの順序

切り替えは、記録、計測、切り替えの三段で進める。
最初に、今の TypeScript の結果を記録した入力の組を作り、Rust の結果と比べるテストを書く。
次に、移行前の実装で、下の予算の指標を計って記録する。
Rust の実装を足して同じ指標を計り、予算を満たしてから、四つの規則を同じ変更で切り替え、TypeScript の実装を取り除く。
予算を満たさないときは、描画の単位で各行のサブプロットのセルをまとめて分ける要求を足し、計り直す。
計測の数値は、移行前と移行後の両方を `docs/benchmarks/` に記録する。

### 予算

[ADR 0116](0116-own-domain-logic-in-rust.md) の求める計測を、次の予算として決め、`docs/budgets.md` に足す。
計測は、行が 10 のプロットと 1000 のプロットで行う。

| 名前 | 指標と単位 | 比較 | 値 |
| --- | --- | --- | --- |
| プロットの描き直し | 行が 1000 のプロットで、セルを一つ編集してから表を描き直すまでの時間の中央値 (ミリ秒) | `<=` | 16 |
| プロットの読み込み | 行が 1000 の CSV に `parsePlot` をかける時間の中央値 (ミリ秒) | `<=` | 50 |
| プロットの保存 | 行が 1000 のプロットに `writePlot` をかける時間の中央値 (ミリ秒) | `<=` | 50 |
| プロットの IPC | 表を開いてからセルを一つ編集して保存するまでに、規則のために増える app コマンドの呼び出しの回数 | `<=` | 0 |

予算の確かめは CI の結果を待たず、満たさないときは issue を立てて追う。

## 実装しないこと

- Tauri の app コマンドの追加と、ウィンドウごとの許可の変更。
- `src-tauri` から `canvas-engine` への依存の追加と、CSV の構文解析器の二つ目の実装。
- 行の移動、行の挿入、列の幅、新しい行の初期値、追加できる列の名前の判定の移動。これらは表の操作と表示の状態を扱う処理で、[ADR 0116](0116-own-domain-logic-in-rust.md) が TypeScript に割り当てる「入力イベント」と「表示に必要なデータの受け渡し」に含めて、この ADR では移さない。
- `targetRow`（予定字数のセルを数に直す処理）の移動。この処理はメインウィンドウだけで動き、結果をすでに Rust の `plot_targets` へ渡している。JavaScript の `Number()` の解釈を Rust で写す利点が小さいため、`plot_targets` の入力を変えるときに別の ADR で扱う。
- プロットの CSV の書式、列のキー、セルの区切りの文字の変更。

## 型とデータ構造

```rust
// canvas-engine/src/wasm.rs の Request に足すバリアント
enum Request {
    // ...
    PlotColumns,
    ParsePlot { text: String },
    WritePlot { rows: Vec<BTreeMap<String, String>>, extras: Vec<String> },
    SplitPlotCell { text: String, kind: PlotCellKind },
}

enum PlotCellKind { Names, Lines }

// PlotColumns の応答は Vec<String>（固定の列のキー、表の順）
// ParsePlot の応答
struct Plot { rows: Vec<BTreeMap<String, String>>, extras: Vec<String> }
// WritePlot の応答は String、SplitPlotCell の応答は Vec<String>
```

画面の側の型 `Plot`、`PlotRow` は今のまま保つ。

## 不変条件

- I1: 同じ CSV の文字列に対して、Rust のプロットの解釈は、移行前の `parsePlot` と同じ `rows` と `extras` を返す。
- I2: 同じ `rows` と `extras` に対して、Rust のプロットの書き出しは、移行前の `writePlot` と同じ文字列を返す。
- I3: 同じセルの文字列に対して、Rust のセルの分割は、移行前の `namesCell` と `linesCell` と同じ要素の並びを返す。
- I4: `extras` が重複せず、固定の列のキーとも空の名前とも重ならず、各行が前後の空白を除いて空でないセルを一つ以上持ち、固定の列と `extras` にないキーを持たないとき、プロットの書き出しの結果を解釈すると、同じ `rows` と `extras` に戻る。
- I5: `plot-*` と `tab-plot-*` のウィンドウが呼べる app コマンドの組は、移行の前後で同じである。
- I6: 画面の側の固定の列のキーの並びは、Rust の固定の列の要求が返す並びと同じである。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 空の文字列 | `rows` も `extras` も空 | I1 |
| 見出しの行だけ | `rows` は空、見出しにある追加の列は `extras` に残る | I1 |
| どのセルも空か空白だけの行を含む CSV | その行を捨てる | I1 |
| 見出しより短い行、長い行 | 足りないセルは空、余るセルは捨てる | I1 |
| 前後に空白がある見出し、空の見出し | 空白を除いたキーにし、空の見出しの列を捨てる | I1 |
| 同じ見出しが二つある CSV | 移行前と同じく、行には後の列の値を使い、`extras` には重複したまま返す | I1 |
| 見出しに固定の列のキーがある CSV | 固定の列として扱い、`extras` に入れない | I1 |
| `extras` に固定の列のキーを含む書き出し | 移行前と同じく、見出しにそのキーを二度書く | I2 |
| 引用符と改行を含むセル | 一つのセルとして解釈し、書き出しで同じ引用符の形に戻る | I1, I2, I4 |
| `山田、佐藤；鈴木`（`Names` と `Lines`） | `Names` は三つの要素、`Lines` は `山田、佐藤` と `鈴木` の二つの要素 | I3 |
| 前後に空白があるセル、区切りだけのセル | 空白を除き、空の要素を捨てる | I3 |
| U+3000 と U+FEFF で囲まれた名前 | どちらも除いた名前を返す | I3 |
| U+0085 で囲まれた名前 | U+0085 を除かずに返す | I3 |
| 移行の前後の許可の一覧 | 同じ | I5 |
| 画面の側の固定の列と Rust の固定の列 | 同じ並び | I6 |

## 受けいれ条件

- A1: プロットのウィンドウ、プロットのタブ、メインウィンドウのプロットで、表を開く、セルを編集する、行を足す、保存する、開き直すの結果が移行前と一致する。
- A2: 「予算」の節の四つの予算を満たす。

## テスト設計

`app/plot/data.test.ts` の入力と、上の境界の表の入力で、移行前の TypeScript の結果を JSON に記録する。
Rust の単体テスト（`adr0280_i1_…` から `adr0280_i4_…`）で、その JSON と Rust の結果を比べる。
I4 は、境界の表の入力と、前提を満たすように生成した入力で、書き出してから解釈し直した結果を比べる。
I5 は、`src-tauri/tests/adr0205_window_commands.rs` の今のテストがそのまま通ることで確かめる。
I6 は、画面の側のテスト（`ADR 0280 I6: …`）で、WebAssembly を読み込んで固定の列の要求の結果と比べる。
画面の側は、`app/plot/data.ts` の今のテストを、WebAssembly を読み込んだうえで通す。
A2 は、`bench/plot/run` を足して四つの指標を計り、予算の一覧の計測のコマンドに書く。
A1 は、デバッグ版の Aleph で、三つの開き方それぞれについて手で確かめる。

## トレードオフ

この方式では、IPC もウィンドウの許可の変更も増やさずに、プロットの規則を Rust の一箇所に置ける。描画のたびに動くサブプロットのセルの分割も、同期のまま呼べる。
一方で、WebAssembly の境界でセルの文字列を JSON に直す手間が、描画のたびに加わる。予算を満たさないときは、描画の単位でまとめて分ける要求を足して手間を減らす。
Tauri の app コマンドとして置く方式は、ファイルの読み書きと規則を Rust の側でまとめられる。しかし、`plot-*` と `tab-plot-*` の許可を広げ、`src-tauri` に CSV の二つ目の実装か `canvas-engine` への依存を足すことになるので、採らない。

## 参考文献

- [ADR 0116](0116-own-domain-logic-in-rust.md)
- [ADR 0205](0205-limit-app-commands-per-window.md)
- [ADR 0214](0214-share-app-commands-between-sheet-and-tab-windows.md)
- [ADR 0264](0264-share-the-rust-delimited-text-codec-in-the-webview.md)
- [ADR 0266](0266-limit-plot-timeline-calculations-to-plot-windows.md)
- [String.prototype.trim (ECMAScript 2025)](https://tc39.es/ecma262/2025/#sec-string.prototype.trim)
