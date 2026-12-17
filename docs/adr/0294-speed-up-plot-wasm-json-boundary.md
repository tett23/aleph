# ADR 0294: プロットデータの WebAssembly 境界における JSON 変換と構造体確保を高速化する

Status: accepted-pending

## 文脈

[ADR 0280](0280-run-plot-data-rules-in-the-webview-rust-core.md) は、プロットデータの規則を WebView 内の Rust 実装（`canvas-engine`）へ移し、1000 行時の `parsePlot` 中央値を 50 ms 以下、1000 行時の `writePlot` 中央値を 50 ms 以下にする予算を定めた。
しかし、クリーン環境での再計測では、1000 行時の `parseMsMedian` が 17.6〜47.6 ms に達し、予算上限の 50 ms に対する余裕が乏しい。
実際、並列ビルド等の負荷がかかった前回計測では `parseMsMedian` が 302.396 ms まで悪化し、予算を超過した。

この問題は、JavaScript 側の `JSON.stringify` や `JSON.parse` ではなく、Rust 側の WebAssembly 境界における大量の `HashMap<String, String>` 確保と `serde_json` による汎用変換から生じている。
本 ADR では、指示者の「JSON は `serde` より高速なライブラリを使ってよい」という方針を踏まえ、公開 API の互換性を保ったまま `canvas-engine` のプロット境界を高速化する方法を決める。

## 調査した事項

この節の事実は、Aleph の `67bc7e8` および `docs/benchmarks/` の計測記録で確かめた。

### 処理時間の内訳

[プロットデータ規則のクリーン環境での再計測と内訳調査（2026-12-18）](../benchmarks/2026-12-18-plot-data-rules-clean-recheck.md) によると、1000 行時の内訳は次のとおりである。

- `./bench/plot/run` の 1000 行時の中央値は、`redrawMsMedian` が 1.082 ms、`parseMsMedian` が 47.607 ms、`writeMsMedian` が 13.757 ms、`ipcCalls` が 0 回であった。
- 段階別計測（1000 行、中央値）では、`parsePlot` 全体が 43.845 ms（別回 17.597 ms）であったのに対し、JavaScript 側の `JSON.stringify` は 0.250 ms、`JSON.parse` は 2.937 ms に過ぎなかった。

### 現在の実装とボトルネック

現在の `canvas-engine` におけるプロット境界の実装は、次の箇所にある。

- WebAssembly 境界のディスパッチは、`canvas-engine/src/wasm.rs` の `dispatch` が `serde_json::from_slice::<Request>(&session.request)` でリクエスト全体をデコードし、`execute` が `serde_json::to_vec` でレスポンスをエンコードする。 [wasm.rs](https://github.com/tett23/aleph/blob/67bc7e83857808008802d004f9c0f370935bf329/canvas-engine/src/wasm.rs#L143-L194)
- `plot::parse` は、1000 行×14 列（固定 13 列と追加 1 列）のすべてについて `HashMap<String, String>` を 1 行ごとに確保し、キー文字列と値文字列を複製して挿入する。 [plot.rs](https://github.com/tett23/aleph/blob/67bc7e83857808008802d004f9c0f370935bf329/canvas-engine/src/plot.rs#L56-L93)
- `plot::write` は、`Request::WritePlot` として `Vec<HashMap<String, String>>` を `serde_json` でデコードした後に各行の `HashMap` を走査する。 [plot.rs](https://github.com/tett23/aleph/blob/67bc7e83857808008802d004f9c0f370935bf329/canvas-engine/src/plot.rs#L95-L121)
- `plot::split_cells` は、描画のたびにセル文字列の配列を JSON 往復する。 [plot.rs](https://github.com/tett23/aleph/blob/67bc7e83857808008802d004f9c0f370935bf329/canvas-engine/src/plot.rs#L135-L137)

### ビルドターゲットと依存クレートの制約

`canvas-engine` は `wasm32-unknown-unknown` ターゲットでコンパイルし、WebView 内で動作させる。
現在の `canvas-engine/Cargo.toml` には、`serde = "=1.0.228"`、`serde_json = "=1.0.150"`、`unicode-segmentation = "=1.13.3"` のみが厳密バージョン固定で登録されている。 [Cargo.toml](https://github.com/tett23/aleph/blob/67bc7e83857808008802d004f9c0f370935bf329/canvas-engine/Cargo.toml#L15-L18)
そのため、x86_64 や aarch64 のホスト CPU 向け SIMD 命令に依存する `sonic-rs` のような JSON パーサーは採用できず、`wasm32-unknown-unknown` でビルドおよび実行できる高速パーサー（`jiter` 等）または直接バイト列処理を用いる必要がある。

### JavaScript 側の呼び出し契約

JavaScript 側の `app/editor/canvas-trial/core.ts` は、`JSON.stringify({ op, ...fields })` を UTF-8 で Wasm のリクエストバッファへ書き込み、`dispatch()` の返り値から UTF-8 の JSON 文字列を取り出して `JSON.parse` する。 [core.ts](https://github.com/tett23/aleph/blob/67bc7e83857808008802d004f9c0f370935bf329/app/editor/canvas-trial/core.ts#L15-L24)
公開 API である `app/plot/data.ts` の `PlotRow`、`Plot`、`parsePlot`、`writePlot`、`namesCell`、`namesCells`、`linesCell` は、この `delimitedRequest` を通じて呼び出される。 [data.ts](https://github.com/tett23/aleph/blob/67bc7e83857808008802d004f9c0f370935bf329/app/plot/data.ts#L34-L52)

## 実装すること

### `canvas-engine` のプロット境界の置き換え

`canvas-engine` のプロット境界（`parse_plot`、`write_plot`、`split_plot_cells`）において、`HashMap<String, String>` の大量確保と `serde_json` による汎用変換を廃止する。
代わりに、ゼロコピーまたはストリーミング型の高速 JSON 読み取りと、文字列バッファへの直接 JSON 書き出しへ置き換える。

具体的には、次の三つの処理を変更する。

- `parse_plot` は、CSV 文字列の読み取りに `HashMap<String, String>` を経由せず、列のキー配列と行ごとのセル値を保持したまま、単一の出力バッファへ JSON（`{"rows":[...],"extras":[...]}`）を直接書き出す。
- `write_plot` は、リクエスト JSON から `rows` と `extras` を `HashMap<String, String>` に展開せず、ストリーミング型の高速 JSON パーサー（`jiter` 等の `wasm32-unknown-unknown` 互換クレート）または専用のバイト列走査で読み取り、直接 CSV 文字列へ書き出す。
- `split_plot_cells` は、`texts` と `kind` を同様に高速な JSON 読み取りで受け取り、分割結果の配列を出力バッファへ直接 JSON 書き出しする。

出力バッファへの直接 JSON 書き出しでは、RFC 8259 に従って文字列内の `"`、`\`、改行、タブ、その他の制御文字（`U+0000`〜`U+001F`）を正しくエスケープする。
`wasm.rs` の `dispatch` では、`plot` 系のリクエストを `serde_json::from_slice::<Request>` の前に軽量な `op` 判定または高速パーサーで分岐させ、プロット境界では `serde_json` の中間ツリーや汎用デシリアライズを通さない。
さらに、`delimited`（`parse_delimited`、`write_delimited`）やエディタ本体の `Request`・レスポンスを含む `canvas-engine` の他の JSON 境界についても、同じ高速 JSON パーサーと直接 JSON 書き出しへ順次置き換え、`serde_json` への依存を削減または廃止してよい。

### 依存クレートの選定とバージョン固定

高速 JSON パーサーとして外部クレート（例として `jiter`）を追加する場合は、`wasm32-unknown-unknown` ターゲットでコンパイルおよび動作することを確かめる。
さらに、`canvas-engine/Cargo.toml` には既存クレートと同様に `=x.y.z` の形式で厳密にバージョンを固定し、ライセンスがリポジトリの方針と衝突しないことを確かめる。

### 互換性の維持と性能目標

JavaScript 側の公開 API（`app/plot/data.ts` の `Plot`、`PlotRow`、`parsePlot`、`writePlot`、`namesCell`、`namesCells`、`linesCell`）の引数、戻り値、および例外の型は変更しない。
[ADR 0280](0280-run-plot-data-rules-in-the-webview-rust-core.md) の既存テスト（`adr0280_i1`〜`adr0280_i4` および `app/plot/data.test.ts`）がすべて同じ結果で通ることを維持する。

そのうえで、`./bench/plot/run` における 1000 行時の `parseMsMedian` を予算上限（50 ms）に対して十分な余裕のある水準（20 ms 以下）まで短縮し、計測結果を `docs/benchmarks/` に新しい記録として残す。

## 実装しないこと

- `app/plot/data.ts` の公開 API の型、引数、戻り値の構造（`PlotRow` や JSON のスキーマ）の変更。
- プロットの CSV 書式、固定列のキー、ECMAScript 空白の規則（[ADR 0280](0280-run-plot-data-rules-in-the-webview-rust-core.md)）の変更。
- `plot-*` および `tab-plot-*` のウィンドウ権限や Tauri の app コマンドの変更。
- `docs/budgets.md` に記録された予算値（50 ms）の変更。

## 型とデータ構造

`parse_plot` の内部表現では、`Vec<HashMap<String, String>>` を廃止し、見出しのキー名配列と各行のセル配列を用いるか、あるいは JSON 出力バッファへ直接書き出す。
たとえば、`parse_plot` が行のマップを組み立てずに済むよう、列ごとのキー名と列位置の対応を一度だけ求め、各行についてはその対応に従って JSON オブジェクトのキーと値を出力バッファへ書き出す。

`write_plot` の入力である `{"op":"write_plot","rows":[...],"extras":[...]}` は、`extras` が `rows` の後ろに現れる場合にも対応できるよう、各行のキーと値へのスライス参照（または行内キー走査）を低確保で保持してから、[ADR 0280](0280-run-plot-data-rules-in-the-webview-rust-core.md) と同じ列順（固定 13 列に続いて `extras` の順）で CSV を書き出す。
固定 13 列のキーは既知であるため、行内のキーが固定列に一致する場合はヒープ確保なしに固定スロットへ割り当てられる。

## 不変条件

- I1: 任意の CSV 文字列に対して、高速化後の `parse_plot` が返す JSON を JavaScript の `JSON.parse` で解釈した `Plot`（`rows` と `extras`）は、変更前の `parse_plot` が返す結果と一致する。
- I2: 任意の `rows` と `extras` に対して、高速化後の `write_plot` が返す CSV 文字列は、変更前の `write_plot` が返す結果と一致する。
- I3: 任意のセル配列 `texts` と `kind` に対して、高速化後の `split_plot_cells` が返す JSON を JavaScript の `JSON.parse` で解釈した結果は、変更前の `split_plot_cells` が返す結果と一致する。
- I4: `canvas-engine` は `wasm32-unknown-unknown` ターゲットでコンパイルおよび実行でき、追加する外部クレートは `canvas-engine/Cargo.toml` で `=x.y.z` の厳密バージョン固定を持つ。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 空の CSV 文字列 | `{"rows":[],"extras":[]}` と等価な `Plot` を返す | I1 |
| 見出しに同じ列名が重複する CSV | 変更前と同じく後の列の値を採用し、`extras` には重複したまま返す | I1 |
| `"`、`\`、改行、タブ、制御文字を含むセルや追加列名 | RFC 8259 に従って正しくエスケープされ、元の文字列に復元される | I1, I3 |
| `rows` 内のキーの並び順が列順と異なる `write_plot` 入力 | 固定 13 列に続いて `extras` の順で CSV を書き出す | I2 |
| `extras` が `rows` より先に現れる、または後に現れる `write_plot` 入力 | どちらの順序でも同じ CSV 文字列を返す | I2 |
| 空配列または空文字や空白のみのセルを含む `split_plot_cells` 入力 | 変更前と同じ要素配列の配列を返す | I3 |
| `wasm32-unknown-unknown` ターゲットでのビルド | SIMD 非依存のままエラーなくビルドと実行ができる | I4 |

## 受けいれ条件

- A1: `canvas-engine` のユニットテスト（`adr0280_i1`〜`adr0280_i4` および本 ADR で追加するテスト）と `app/plot/data.test.ts` の既存テストがすべて通る。
- A2: `wasm32-unknown-unknown` でビルドした Wasm バイナリを用いて `./bench/plot/run` を実行したとき、1000 行時の `parseMsMedian` が 20 ms 以下であり、`docs/budgets.md` のプロットに関する四つの予算（`redrawMsMedian <= 16`、`parseMsMedian <= 50`、`writeMsMedian <= 50`、`ipcCalls <= 0`）をすべて満たし、計測結果を `docs/benchmarks/` に記録する。

## テスト設計

`I1`〜`I3` については、既存の `adr0280_i1_…`〜`adr0280_i4_…` に加えて、`wasm::dispatch` 相当の JSON 境界を通すテスト（`adr0294_i1_…`、`adr0294_i2_…`、`adr0294_i3_…`）を `canvas-engine` に追加する。
これらのテストでは、上の境界入力表にある `"`、`\`、改行、タブ、制御文字、日本語文字列、重複列名、および `write_plot` のキー順序違いの入力を使い、直接 JSON 書き出しの結果を `serde_json::from_slice` で解釈して従来の出力と一致することを確かめる。

`I4` については、`cargo check --target wasm32-unknown-unknown`（および Wasm ビルド手順）が通ることと、`canvas-engine/Cargo.toml` の新規依存が厳密バージョン固定であることを確かめる。
`A1` は `cargo test` と `app/plot/data.test.ts` の実行で確かめる。
`A2` は `./bench/plot/run` を実行して数値を確認し、`docs/benchmarks/` へ記録する。

## トレードオフ

`wasm32-unknown-unknown` 互換の高速 JSON 読み取りと直接 JSON バッファ書き出しを採ることで、JavaScript 側の公開 API や JSON スキーマを変更せずに、ボトルネックである大量の `HashMap` 確保と `serde_json` の汎用変換を取り除ける。
一方で、直接 JSON 書き出しにおける文字エスケープの正しさを自前でテストする必要が生じるが、プロットデータの JSON 構造は文字列と配列とフラットなオブジェクトに限られるため、実装と検証の範囲は小さく抑えられる。

代替案として、JavaScript 側と Wasm 側の通信形式を JSON から列配列や独自バイナリプロトコルへ変更する案がある。
しかし、その案は `app/editor/canvas-trial/core.ts` と `app/plot/data.ts` の境界設計を大きく変える必要があり、段階的計測では JavaScript 側の `JSON.stringify`（0.250 ms）と `JSON.parse`（2.937 ms）が十分に速いことが分かっているため、JSON 境界を保つ本方式を採る。

また、`sonic-rs` 等のホスト向け SIMD 依存パーサーは、x86_64 や aarch64 の命令に依存し `wasm32-unknown-unknown` ターゲットの汎用ビルドと相容れないため、採らない。

## 参考文献

- [ADR 0280](0280-run-plot-data-rules-in-the-webview-rust-core.md)
- [ADR 0264](0264-share-the-rust-delimited-text-codec-in-the-webview.md)
- [プロットデータ規則のクリーン環境での再計測と内訳調査（2026-12-18）](../benchmarks/2026-12-18-plot-data-rules-clean-recheck.md)
- [2026-12-18-plot-data-rules-clean-recheck.json](../benchmarks/2026-12-18-plot-data-rules-clean-recheck.json)
