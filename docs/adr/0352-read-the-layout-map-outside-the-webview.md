# ADR 0352: レイアウトの対応表を WebView の外で読み、要る分だけを渡す

Status: accepted-pending

## 文脈

ページのプレビューは、組みなおすたびに、Golem の `layout-map.json`（PDF の中の位置と原稿の位置の対応表。以下、対応表）を丸ごと WebView に読み込む。
606 ページの Golem のマニュアル（以下 manual）では、対応表が 95.3 MB になる。
読み込みと解釈で、画面が 0.54〜0.62 秒止まる（[調査](../research/2026-12-23-preview-slowness.md)）。

メモリも増える。
manual を開いた直後の WebContent の RSS は、対応表の無かった旧版より約 0.7 GB 大きい。
調査は、主に対応表を持つ分だと推測している。

そこで、対応表を Rust の側で、メインスレッドの外で読み、詰めた形で持つ。
WebView には小さい表だけを渡し、文字ごとの配置（以下 run）は、要るときに要る分だけを渡す。

実装の順は、[ADR 0349](0349-show-page-images-pixel-for-pixel.md)、[ADR 0353](0353-stop-a-build-that-a-newer-save-replaced.md)、この ADR、[ADR 0351](0351-keep-only-nearby-page-frames-in-the-dom.md) とする。
[ADR 0349](0349-show-page-images-pixel-for-pixel.md) と [ADR 0353](0353-stop-a-build-that-a-newer-save-replaced.md) は、対応表を読むのと同じ `runPages` を変えるので、その後の形に合わせる。

## 調査した事項

コードは [38ed9dc0](https://github.com/tett23/aleph/tree/38ed9dc0439ee7173abaabce0d6d51d300e57ddd) を読んだ。

### 今の読み方

- [`readLayout`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/page-link.ts#L42-L51) は、対応表と `pages.json` を `read_text` で、PDF を `read_bytes` で受け取り、対応表の `pdfSha256` を PDF の SHA-256 と比べる。
- `read_text` と `read_bytes` は[同期のコマンド](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/src-tauri/src/lib.rs#L1296-L1315)である。
- [`parseLayoutMap`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/layout-map.ts#L55-L74) は、`JSON.parse` の後に全部の run を検査する。版が 1 でないか、形が合わなければ、表が無いものとして扱う。Windows では、[`file` と `name` の区切りを `/` に直す](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/path.ts#L15-L19)。
- 読んだ表は、プロジェクトと、ゲラか本組かの組ごとに[ページのモジュールが持つ](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/page-link.ts#L53-L67)。組みなおしが成功すると置き換わるが、プロジェクトのシートを閉じても消えない。出しているページの結果（[`lastGoodPages`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/mount.ts#L106)）も、[同じ所で置き換わる](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/mount.ts#L339-L340)だけで、消す箇所は無い。
- シートの先頭への移動は、[一度だけ試す](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/update.ts#L63-L67)。そのときに表が無ければ、後で表が届いても移動しない。
- 組みなおしているあいだは、ページのデータが無いので、[クリックを受け付けない](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/mount.ts#L742-L746)。成功した後は、画像の差し替えを待たずに、新しい版の番号と表でクリックを受け付ける。
- 対応表を読むのは、ページを組むメインのウインドウだけである。別ウインドウのプレビューは読まない。

### 表を使う箇所

表を使う箇所を `rg` で探し、すべて読んだ。
どの箇所も、run の全部は要らない。

| 箇所 | 使うもの |
| --- | --- |
| シートの先頭への移動（[`pageLocator`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/page-jump-mount.ts#L39-L45)） | そのファイルの最初の本文の run、ページの矩形。同期で答えが要る |
| 「ページへ」（[`toPage`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/page-jump-mount.ts#L65-L84)） | 原稿の SHA-256、キャレットのバイトを含む run |
| 「原稿へ」とクリック（[`toSource`、`open`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/page-jump-mount.ts#L86-L116)） | 一つのページの run、原稿の SHA-256 |
| ゲラと本組の切り替え（[`captureCenterAnchor`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/mount.ts#L584-L603)、[`centerSourceRange`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/galley-mode.ts#L124-L161)） | 一つのページの本文の run |
| 切り替えた後の位置（[mount.ts](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/mount.ts#L781-L792)、[`resolveTargetPlace`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/galley-mode.ts#L163-L188)） | 原稿の範囲と重なる run、ファイルの最初の本文の run、表の最初の run |
| 区切りの印（[`breaksOf`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/editor/page-breaks.ts#L34-L56)） | ページと段の始まり、段の最初の run の由来のファイル |
| ページ・段組での編集（[`regionsOf`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/editor/page-breaks.ts#L86-L126)、[`buildPagedRegions`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/editor/paged-view.ts#L53-L85)） | 上に加えて、段ごとの、そのファイルの最初の本文の位置と、ほかのファイルの名前 |
| 仕上がり表示のインキ量（[`trimOffset`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/proof/readout.ts#L101-L108)） | ページの矩形だけ |

### 表の大きさ

対応表の大きさは、ほとんどが run である。
手元の golem の `manual/build/pdf/` と `samples/math/logic/build/pdf/` にあった、2026-12-23 の二つの対応表を、Python で数えた。
logic は、数式の多い 108 ページの本である。

| | manual | logic |
| --- | ---: | ---: |
| ファイル（バイト） | 95,269,903 | 9,293,153 |
| ページ | 606 | 108 |
| run | 407,180 | 65,236 |
| 由来を持つ run（どれも由来は一つ） | 374,776 | 11,025 |
| 1 ページの run の最大 | 1,140 | 892 |
| run を除いた残りの JSON（バイト） | 220,308 | 38,724 |

### Rust の側にあるもの

- `serde` と `serde_json` は[すでに依存にある](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/src-tauri/Cargo.toml#L21-L22)。[SHA-256](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/src-tauri/src/sha256.rs#L80-L87) は自前のものがある。
- 時間のかかる仕事を専用のスレッドで動かす[関数](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/src-tauri/src/lib.rs#L297-L303)がある（[ADR 0062](0062-run-programs-off-the-main-thread.md)）。
- 開いた EPUB は、[ウインドウの名前と番号の組で引く](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/src-tauri/src/epub.rs#L252-L329)。

## 実装すること

### 開く

Rust に、PDF のパスを受け取って対応表を開くコマンド `layout_map_open` を足す。
対応表のパスは WebView から受け取らず、PDF と同じフォルダの `layout-map.json` とする。

読み込み、検査、詰め替え、PDF のハッシュとの照合は、すべてメインスレッドの外で行う。
検査の条件と、Windows の区切りの直し方は、「トレードオフ」に書く数の範囲と書き方を除いて、今の `parseLayoutMap` と同じにする。
表が無い、壊れている、版が違う、PDF のハッシュが合わない（[ADR 0238](0238-scroll-preview-to-the-selected-source-file.md) I4）のどれでも、これまでどおり「表が無い」とし、組みなおしは失敗させない。

成功したら、番号と小さい表（`LayoutIndex`）を返す。
小さい表には、run のほかの全部と、次の三つを入れる。

- 段ごとの、最初の run の由来のファイル
- ファイルごとの、由来のどれかがそのファイルである、最初の本文の run
- 由来を持つ最初の本文の run。無ければ、表の最初の run

これで、シートの先頭への移動、区切りの印、インキ量は、問い合わせずに、今と同じく同期で答えられる。
`pages.json` は、manual でも 41 KB なので、今のまま WebView で読む。

### 問い合わせる

run を返す問い合わせは、三つとする。

| コマンド | 返すもの | 使う箇所 |
| --- | --- | --- |
| `layout_map_page` | 一つのページの全部の run | クリック、「原稿へ」、画面の中央の位置 |
| `layout_map_touching` | 由来が、ファイルの中のバイトの範囲に重なるか接する run | 「ページへ」、切り替えた後の位置 |
| `layout_map_columns` | 段ごとの、ファイルの最初の本文の位置と、ほかのファイルの名前 | ページ・段組での編集 |

どの run を選ぶかの決まり（本文、ルビ、再掲の順、面積の順など）と座標の計算は、TypeScript に残す。
今の純粋な関数が、表の全部の代わりに、返ってきた run を受け取る。
`layout_map_touching` は端が接する run も返し、含むかどうかは今の関数が決める。

問い合わせも、メインスレッドの外で行う。索引は作らず、run を先頭から順に見る。

### 答えを待つあいだに変わったとき

答えを使う前に、問い合わせたときの状況が続いているかを確かめ、変わっていれば捨てる。

- 移動は、表示中の版の番号と、問い合わせの通番を比べる。通番は、`link.issue` の番号とは別に設け、問い合わせる前に進める。答えが最新の通番のもので、移動先があるときだけ、`link.issue` を呼ぶ。先に呼ぶと、余白のクリックでも、送り返しを止める記録（`echoes`）が消えるためである（[ADR 0238](0238-scroll-preview-to-the-selected-source-file.md) I5）。
- ページ・段組での編集は、原稿の版と表の番号を比べる。
- ゲラと本組の切り替えは待たない。押したときの中央の位置（ページと座標）を控えて、すぐに切り替える。元の表への問い合わせは並行して進め、新しいページを差し替える前に、切り替え先の表への問い合わせと合わせて答えを揃える。答えが無ければ、今と同じくファイルの先頭、文書の先頭の順に使う。

すでに手放した番号への問い合わせは、エラーではなく「無い」を返す。
利用者が明示した移動なら、表が無いときと同じ理由を出す。

### 替えると手放す

表は、出しているページの結果（`lastGoodPages`）と同じあいだ持つ。
この結果は、組みなおしが成功したときに置き換わるだけで、シートを閉じても消えない。
そのため、シートを開きなおして前のページを出すときも、組みなおさずに、そのシートの先頭へ移動できる。

新しい表に替えるのは、今と同じく、組みなおしと描画が成功し、`setLayout` を呼ぶ時点とする。
対応表は、次のときに手放す（`layout_map_close`）。

- 新しい表に替えたとき、前の表を手放す。
- 開いた後で組みなおしが失敗したか、古くなったか、止められたとき、使わなかった表をすぐ手放す。
- メインのウインドウの画面を読みこむとき、そのウインドウの表を全部手放す。WebView が落ちて読み直したときに、番号を失った表を残さないためである。

表を開いている途中で画面が読み直されても、表を残さない。
Rust はウインドウごとに世代を持ち、表を全部手放すたびに世代を進める。
開き始めたときと世代が違えば、読み終えた表は登録せずに捨てる。

表を替えてから新しいページの画像に差し替わるまでの短いあいだは、クリックと「ページへ」で動かさない。
出ているページの印（`data-generation`）の版が、最新の結果の版と違うことで見分ける。
今は、このあいだに限り、前のページの画像の位置を新しい表で探してしまう。

### 信頼の境界

WebView から来る値は信じない（[ADR 0042](0042-ipc-trust-boundary.md)）。

- PDF と対応表のどちらのパスも、読んでよい範囲にあるかを Rust で確かめる。
- 番号は、開いたウインドウのものだけを受け付ける。ほかのウインドウの番号には「無い」を返す。
- 問い合わせのファイル名は、表の中の名前と比べるだけで、パスとして使わない。範囲の外のページやバイトには、空の答えを返す。
- 五つのコマンドを許すのは、メインのウインドウだけとする（[ADR 0205](0205-limit-app-commands-per-window.md)）。別ウインドウの許可は増やさない。

### 文書

`docs/specifications.md` の「ページでのシートへの移動と原稿との往復」と、区切りの印とページ・段組での編集の段落に、読む場所、表を持つあいだ、画像の差し替えを待つあいだは動かさないことを書き、ADR の一覧にこの ADR の行を足す。
ほかの ADR の決定は変わらない。

## 実装しないこと

- Golem が対応表を書く時間（manual で約 25 CPU 秒）を減らすことと、対応表の形式を変えること。これは Golem の側で決める。
- 別ウインドウのプレビューで、原稿との往復をできるようにすること。
- ほかのファイルの `read_text` と `read_bytes` をメインスレッドから外すこと。
- 詰めた表をディスクに残すこと。

## 型とデータ構造

Rust の側は、文字列をファイル名の表にまとめ、run と由来を別の配列に置く。

```rust
struct PackedRun { rect: [i32; 4], page: u32, column: u32 /* 0: none */, first_source: u32, source_count: u16, role: Role }
struct PackedSource { file: u32, start: [u32; 3], end: [u32; 3] } // byte, line, column
struct Table { files: Vec<String>, runs: Vec<PackedRun>, sources: Vec<PackedSource> }

/// The tables open, by number; each belongs to the window that opened it.
/// `generations` counts how often each window closed all of its tables.
struct Tables(Mutex<State>);
struct State { next: u64, open: BTreeMap<u64, (String, Arc<Table>)>, generations: BTreeMap<String, u64> }

async fn layout_map_open(pdf: String) -> R<Option<LayoutIndex>>;
async fn layout_map_page(id: u64, page: u32) -> R<Option<Vec<Run>>>;
async fn layout_map_touching(id: u64, file: String, start: u32, end: u32) -> R<Option<Vec<Run>>>;
async fn layout_map_columns(id: u64, file: String) -> R<Option<Vec<ColumnFirst>>>;
/// None closes every table of the window.
async fn layout_map_close(id: Option<u64>) -> R<()>;
```

WebView の側の `Source` と `MapPage` は、今の型のままとする。
`Run` からは、どこも使っていない `lineId` を除く。Rust は、`lineId` を検査した後に捨てる。
`Run` の `id` は、`runs` の中の番号から戻す。

```ts
export type LayoutIndex = {
  id: number; pdfSha256: string; mode: "galley" | "final";
  inputs: { name: string; sha256: string }[];
  /** Each page as in the table, and the file of each column's first run. */
  pages: (MapPage & { firstFileByColumn: (string | null)[] })[];
  firstBodyRuns: { file: string; run: Run }[];
  /** The first body run with a source, or else the first run. */
  firstRun: Run | null;
};
export type ColumnFirst = { page: number; column: number; start: Position | null; otherFile: string | null };
export type PageLayout = { map: LayoutIndex | null; pagesJson: PageStartEntry[] };
```

この形で計算すると、manual の run と由来は約 24 MB になる（32 バイト × 407,180 ＋ 28 バイト × 374,776）。
`PackedRun` の中身は 31 バイトで、4 バイトの境界に揃えて 32 バイトになる。

## 不変条件

- I1: 出ているページと表の版が同じとき、同じ対応表と同じ操作に対して、移動先、選ぶ原稿の範囲、区切りの印、編集の区画、インキ量の位置は、表の全部を WebView で読む今の実装と同じである。
- I2: 小さい表の JSON は、run の数に比例する部分を持たない。
- I3: PDF のハッシュが合わない表、版が 1 でない表、検査に通らない表からは、番号を返さない。
- I4: 出ているページと表の版が違うときのクリックと「ページへ」、および、問い合わせた後に版か通番が変わったときの答えでは、画面も選択も動かない。
- I5: 組みなおしていないとき、プロジェクトとモードの一つの組について持つ表は、最後に成功した組みなおしの表だけで、多くて一つである。組みなおし中は、それに一つを加えた、多くて二つである。
- I6: 手放した番号、ほかのウインドウの番号、範囲の外のパスからは、run も小さい表も返らない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| run が無く、ページが一つの表 | 開ける。移動先は無い | I1, I2 |
| 対応表が無い、途中で切れた JSON、版が 2、PDF だけが新しい、段の最初の run が別の段を指す | 表が無いものとして、ページだけを出す | I3 |
| キャレットがファイルの末尾にある | 直前の文字の run を選ぶ | I1 |
| 矩形の左の端と右の端をクリックする | 左は当たり、右は当たらない | I1 |
| ページ 0、最後の次のページ、表に無いファイル | 空の答え | I6 |
| クリックの答えが、組みなおした後に届く | 動かない | I4 |
| A、B と続けてクリックし、A の答えが後に届く | B だけへ移る | I4 |
| 描画が失敗した組みなおしを三回続ける | 表は、表示中の一つだけ | I5 |
| 最後のシートを閉じ、同じシートを開きなおす | そのファイルの最初の行が見える | I1, I5 |
| 組みなおしが成功し、新しい画像に差し替わる前に、前のページをクリックする | 動かない | I4 |
| 余白をクリックする | 動かず、送り返しを止める記録も残る | I1 |
| WebView が落ちて読み直す | 前の番号は使えず、表も残らない | I5, I6 |
| 表を開いている途中で、画面を読み直す | 読み終えた表は登録されない | I5, I6 |

## 受けいれ条件

- A1: `node --test` と `cargo test` が成功する。
- A2: 調査の [`gui_run.py`](../research/2026-12-23-preview-slowness/gui_run.py) と [`instrumentation.patch`](../research/2026-12-23-preview-slowness/instrumentation.patch) で manual を開き、二回更新したとき、WebView が対応表の本文を受け取らず、対応表を開く処理が、本体と WebView のメインスレッドをどちらも 50 ms より長く止めない。
- A3: A2 の実行で、開いた後と更新の後の WebContent と本体の RSS を、実装の前と後で記録する。

A3 に合否の値は置かない。
0.7 GB の増分が対応表によることは推測で、停止とメモリがどれだけ減るかも未計測だからである。

## テスト設計

- I1 は、同じ JSON の対応表を `cargo test` と `node --test` の両方で読んで確かめる。表は `app/preview/layout-map-fixture.ts` で作り、ファイルとして置く。Rust は、三つの問い合わせの答えを、全部の run を素朴に絞った結果と比べる。Node は、`page-jump.test.ts`、`galley-mode.test.ts`、`page-breaks.test.ts`、`readout.test.ts` の今の期待をそのまま使う。
- I2 は、run だけを 10 倍に増やした表で、小さい表の大きさが変わらないことを `cargo test` で確かめる。
- I3、I5、I6 は、一時フォルダの PDF と対応表と、表の置き場（`Tables`）を使って `cargo test` で確かめる。検査に通らない表は、`parseLayoutMap` の条件を一つずつ破って作る。
- I4 は、応答の順を変えられる偽のコマンドを使い、`node --test` で確かめる。
- 同じ偽のコマンドで、ゲラと本組の切り替えの答えが画像の差し替えの準備より前に届く場合、後に届く場合、答えが無い場合と、シートを開きなおした直後の追従も確かめる。
- A2 と A3 のパッチは `1431c16f` に当てるものなので、測る版に合わせて直す。結果は `docs/benchmarks/` に置く。エージェントが行ってよく、メンテナーの手の確かめは無い。

## トレードオフ

- クリックと移動が非同期の問い合わせを挟み、答えが届くまで動かない。1 ページの run は手元の二つの本で多くて 1,140 個なので、遅れは小さいと見ているが、未計測である。
- 本体のメモリは増える。WebView で持つより小さいと見込む。読み込むあいだは、JSON の本文も本体のメモリに載る。
- 表は、シートを閉じても残る。manual なら約 24 MB で、ページを出したプロジェクトの数だけ増える。閉じたときに手放すと、開きなおした直後の移動に間に合わないので、残すほうを採る。
- 32 ビットに収まらない数（座標で約 32,768 pt、原稿で 4 GiB を超える値）と、小数点の付いた整数（`1.0`）を持つ対応表は、今と違って壊れたものとして扱う。Golem が書く表には現れないと見ている。
- WebView の Worker で解釈すれば停止は減らせるが、95 MB の受け渡しと、run を WebContent に持つことが残るので採らない。

## 参考文献

- [ページのプレビューが重い原因](../research/2026-12-23-preview-slowness.md)
- [Golem root ADR 0663](https://github.com/tett23/golem/blob/1bb7a04519f4524a16e114efef664ec8fca34b9b/docs/adr/0663-layout-source-map.md)
