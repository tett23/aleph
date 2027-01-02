# ADR 0353: 新しい要求に代わられたページの組版を、途中で止める

Status: superseded [{"part":"ページの Golem を `tool_stoppable` で止めること","by":["docs/adr/0377-keep-previews-out-of-the-build-folder.md"]},{"part":"I4 と境界の表の `build` が指す場所","by":["docs/adr/0377-keep-previews-out-of-the-build-folder.md"]},{"part":"止められる道具と、Aleph を終えるときの停止","by":["docs/adr/0374-go-on-when-a-latex-import-stops.md"],"kind":"supplement"}]

## 文脈

ページのプレビューは、`golem build` で PDF を組み、`shem render` で画像にする（[ADR 0010](0010-previews.md)）。
この途中で新しい保存があると、Aleph は新しい要求を一つだけ待たせ、今の組版が終わってから始める。
今の組版の結果は、終わっても使わずに捨てる。

そのため、長い本では、捨てると決まった組版を最後まで待つ。
[調査](../research/2026-12-23-preview-slowness.md)では、606 ページの manual の PDF の組版に 1 回 50 CPU 秒前後かかった。
新しいページが出るのも、そのぶん遅れる。

古い組版を止めることは、[ADR 0056](0056-wait-before-building-pages.md) と [ADR 0062](0062-run-programs-off-the-main-thread.md) が「実装しないこと」に置き、[ADR 0062](0062-run-programs-off-the-main-thread.md) は「必要になったら別の ADR で扱う」とした。
この ADR でそれを決める。

## 調査した事項

Aleph は [38ed9dc0](https://github.com/tett23/aleph/tree/38ed9dc0439ee7173abaabce0d6d51d300e57ddd)、golem は [e5bad92e](https://github.com/tett23/golem/tree/e5bad92ee26f648eaebcf4f1bb718a348419744f) を読んだ。
プロセスを止める実験はしていない。

### 代わられた組版の結果は、今も使われない

- 新しい要求が来ると、[その時点で世代が進み、要求は `queued` に入る](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/mount.ts#L237-L250)。
- 走っている側は、[golem と shem のどちらの後でも世代を確かめ](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/mount.ts#L307-L335)、古ければページも誤りも出さずに終わる。
- 次の要求は、[走っている側が終わったとき](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/mount.ts#L344-L353)に始まる。
- 走っているあいだの描き直しだけの要求、保存した中身が変わらない要求、組みなおしの要求がすでに `queued` にあるときの保存の要求は、[世代を進めずに捨てる](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/mount.ts#L230-L232)。

したがって、組み終わる前に保存を重ねるとページが一度も新しくならないことは、今も起きる。
「出力形式」のプレビューの [ADR 0343](0343-let-only-the-latest-draw-write-the-preview.md) も、最後に始めた描画だけに書かせ、古い結果を捨てる。走っている golem と shem を止めることは、範囲の外に置いた。

### golem を途中で止めても、前の PDF は消えない

golem だけを見ると、途中で止めたときに PDF が無くなりうる。
golem は `build/pdf` を[空にしてから、`pages.json`、レイアウトマップ、PDF を順に書く](https://github.com/tett23/golem/blob/e5bad92ee26f648eaebcf4f1bb718a348419744f/modules/golem-driver/src/Golem/Driver.hs#L2278-L2292)ためである。

しかし、Aleph から動かすビルドは、この書き込みをプロジェクトの中で行わない。

- Aleph は、`text` だけのビルドを除き、golem に [一時フォルダを `--staging-dir` で渡す](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/src-tauri/src/font_output.rs#L618-L628)。golem は[出力先をその一時フォルダに替える](https://github.com/tett23/golem/blob/e5bad92ee26f648eaebcf4f1bb718a348419744f/modules/golem-driver/src/Golem/Driver.hs#L970)。
- golem が成功して終わった後に、Aleph が[ロックを取り、前の `build` と合わせたフォルダを作り、入力を確かめなおしてから、改名で入れ替える](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/src-tauri/src/font_output/publish.rs#L196-L315)。macOS では一回の改名で二つを入れ替え、Windows では[前の `build` をよけてから新しいものを置く](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/src-tauri/src/platform/relative/replace.rs#L42-L63)。golem が失敗すれば、[何も置かない](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/src-tauri/src/font_output.rs#L859-L866)。

ほかに golem がプロジェクトの中に書くのは、ゲラの組版のキャッシュ（`.golem/cache/galley`）である。
これは一時の名前に書いてから改名する（[章の評価](https://github.com/tett23/golem/blob/e5bad92ee26f648eaebcf4f1bb718a348419744f/modules/golem-evaluate/src/Golem/Evaluate/Cache.hs#L127-L136)、[版面](https://github.com/tett23/golem/blob/e5bad92ee26f648eaebcf4f1bb718a348419744f/modules/golem-typeset/src/Golem/Typeset/GalleyCache.hs#L128-L180)）ので、止めても書きかけは読まれない。`.tmp` のファイルは残りうる。

### shem は、ふつうは出していない側のフォルダに描く

ページの画像は[二つのフォルダに交互に描き](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/mount.ts#L325-L328)、描く前に[フォルダを空にする](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/src-tauri/src/lib.rs#L2002-L2010)。
同じ種類と同じ PDF 出力の描画が続くかぎり、途中で止めても出ているページの画像は変わらず、書きかけの画像は次に描くときに消える。

ただし、フォルダの名前は[プロジェクトと 0 か 1 の番号だけ](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/pdf.ts#L26-L31)で決まり、本組とゲラ、PDF 出力の別が無い。
番号は[同じ種類と同じ PDF 出力の前の結果](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/mount.ts#L273-L274)から決まり、無ければ 0 になる。
そのため、ゲラや別の PDF 出力へ切り替えた直後の描画は、切り替える前のページのフォルダを空にしうる。
その描画を途中で止めると、前のページの画像が欠けたまま残る。

この名前を前提にするコードは、`rasterizePdf` のほかに見つからなかった。
古いフォルダを掃除する処理は無い。
画像を読む許可は、[キャッシュのフォルダの全体](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/src-tauri/src/lib.rs#L248-L261)に与えている。

### フォントの許諾の確かめ

golem は組む前にフォントの計画を出し、Aleph の答えを待つ。
そのあいだに Aleph は、[フォントごとに ktav を動かして許諾を確かめる](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/src-tauri/src/font_output.rs#L826-L859)。
個別の許可があるフォントは、`build` を入れ替える直前にも確かめなおす。
この ktav は[最後まで待つ形](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/src-tauri/src/ktav_library.rs#L516-L518)で起動しており、途中で止められない。

### 止める仕組み

- [`platform::spawn_group` と `Group::kill`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/src-tauri/src/platform/unix.rs#L187-L212) は、道具とその子孫をまとめて止める。Windows では Job Object を使う（[ADR 0340](0340-stop-process-trees-on-windows-with-job-objects.md)）。
- ページのビルドは、[これを使わずに golem を起動する](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/src-tauri/src/font_output.rs#L618-L634)。画面から止める命令も無い。
- 画面の側では、プロジェクトの `build` に書く処理が[頼まれた順に一つずつ走る](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/buildlock.ts#L1-L17)。ページの組版が止まれば、待っていた手動のビルドや本文の組版も早く始まる。

## 実装すること

### 実装の順

ページのプレビューの ADR は、[ADR 0349](0349-show-page-images-pixel-for-pixel.md)、この ADR、[ADR 0352](0352-read-the-layout-map-outside-the-webview.md)、[ADR 0351](0351-keep-only-nearby-page-frames-in-the-dom.md) の順に実装する。

[ADR 0349](0349-show-page-images-pixel-for-pixel.md) の実装は、まだマージされていない。
2026-12-23 の時点では、ページの描画を関数 `drawFor` に移し、通常の画像と「仕上がり」の画像を描くあいだの世代の確かめを無くしている。
この ADR は、その形に足すことを前提とする。

### いつ止めるか

- ページの要求が走っているあいだに、同じプロジェクトと同じ種類（本組かゲラ）の新しい要求が `queued` に入ったら、走っている要求の golem か shem を止める。
- 今も捨てている要求（描き直しだけの要求、保存した中身が変わらない要求）では、止めない。`queued` に組みなおしの要求があるときの保存の要求も、今と同じく捨てる。待っている要求が、始まる時点の最新の中身を組むためである。
- shem も止める。manual の 600 dpi の描画は 34.6 CPU 秒かかり、golem だけを止めたのでは、描画の途中の保存で同じ待ちが残る。
- 止めた要求は、続きのプロセスを起動しない。golem と shem を起動する直前に、毎回、世代を確かめる。`--source-map` を断られた後の組みなおしと、「仕上がり」の画像の描画も含む。`drawFor` の中の、通常の画像と「仕上がり」の画像のあいだでも確かめる。
- 次の要求は、止めたプロセスが終わってから、今と同じ順番待ちに入る。先に待っている手動のビルドや本文の組版は追い越さない。

### 止めかた

- Rust に、止められる起動の命令 `tool_stoppable` と、止める命令 `stop_tool` を足す。画面は、起動の前に `new_stop` で番号をもらう。番号を先に作るので、起動の命令より先に止める命令が届いても、道具は起動しない。
- 三つの命令は、メインのウィンドウだけに許す（[ADR 0205](0205-limit-app-commands-per-window.md)）。`src-tauri/build.rs` の一覧と、`src-tauri/permissions/windows.toml` の `window-main` に足す。
- 番号は次のときに `Stops` から消す。`Stops` に無い番号の起動は、道具を動かさずに、止めたものとして返す。
  - 起動した道具の処理が、成功、失敗、停止のどれかで終わったとき。
  - まだ起動していない番号に、止める命令が届いたとき。画面は、番号をもらった後に使わないと決めたときも、止める命令を送る。
  - WebView を読み直したとき。画面は読み込みごとに作る名前を `new_stop` に渡す。前と違う名前が来たら、前の名前の番号をすべて止めて消す。読み直した画面は、前の結果を受け取れず、前の順番待ちも持たないためである。
- 止められる起動では、golem と shem を `platform::spawn_group` で起動し、`Group::kill` で子孫ごと止め、終わりを待って回収する。回収した後のプロセス番号には、信号を送らない。
- golem が終わった後は、`publish::outputs` の最初の改名の直前まで、止める命令に従い、何も置かずに終わる。確かめるのは、ロックを取った後、一時フォルダへの合成の後、入力の確かめなおし（`recheck`）の後の三か所である。最初の改名を始めた後は、最後まで進めて成功を返す。Windows では、改名の途中で止めると `build` が無くなるためである。
- 許諾の確かめの途中では、golem をすぐに止める。動いている ktav は止めずに終わりを待ち、次の ktav は起動しない。
- golem に渡した一時フォルダと、合成に使う一時フォルダは、止めたときも消す。
- 止めたことは、失敗と別の結果（`null`）で返す。通知、プレビューの誤り、ビルドログ、下部パネルのどれにも出さない。

ページのプレビューのほかは、今の `tool` を使い、止められない。
[ADR 0349](0349-show-page-images-pixel-for-pixel.md) が足す、別ウィンドウの大きさに合わせた描画（`drawForViewer`）も、止めない。

### 画像のフォルダ

ページの画像のフォルダの名前に、本組かゲラかと、PDF 出力の名前のハッシュを足す。
番号の 0 と 1 は、その組ごとに交互に使う。
止めた描画が、ほかの種類や PDF 出力のページの画像を消さないようにするためである。

### 文書

`docs/specifications.md` の「シートのプレビュー」の「ページ」に、新しい要求が今の組版を止めることと、前の PDF が残ることを書く。`platform::spawn_group` を使う道具の説明に、ページの golem と shem を足す。ADR の一覧にも、この ADR の行を足す。

[ADR 0056](0056-wait-before-building-pages.md) と [ADR 0062](0062-run-programs-off-the-main-thread.md) のステータスに、「実装しないこと」に置いた古い組版の停止をこの ADR が決めたことを、補足（`supplement`）として記録する。

## 実装しないこと

- 手動のビルド、本文の組版、「出力形式」のプレビュー、check、lint、preflight、LSP を止めること。
- ほかのプロジェクトのビルドを止めること。プレビューを別の本に移したときに、前の本の組版を止めることも含む。
- 描き直しの要求で、走っている shem を止めること。ページの画像を画素の大きさで出す決定（[ADR 0349](0349-show-page-images-pixel-for-pixel.md)）も、これを範囲の外に置いている。
- 組版の途中までの結果を、次の組版に使うこと。
- 書き続けるあいだの保存に、組版を始める最短の間隔を設けること。

## 型とデータ構造

```rust
/// Runs that the page preview can stop, by the number that `new_stop` gave.
struct Stops(Mutex<Kept>);
struct Kept { page: String, next: u64, runs: HashMap<u64, Arc<AtomicBool>> }

/// `page` names one load of the webview; a new name stops the runs of the one before.
fn new_stop(page: String) -> u64;
/// None when the run was stopped, or when `stop` is not kept.
async fn tool_stoppable(stop: u64, name: String, cwd: String, args: Vec<String>) -> R<Option<process::Out>>;
/// Does nothing for a run that has ended.
fn stop_tool(stop: u64);
```

```ts
type PageBuild = { /* 今の項目 */ stop: (() => void) | null };
```

`tool_stoppable` の引数は、`tool` と同じ検査（[ADR 0203](0203-check-every-argument-of-golem-and-shem.md)）を通す。

## 不変条件

- I1: 要求が `queued` に入ると、同じプロジェクトと同じ種類の走っている要求の golem か shem は、子孫も含めて終わる。
- I2: 代わられた要求は、代わられた後に golem も shem も起動しない。
- I3: ページのプレビューの要求は、ほかの命令で起動したプロセスと、ほかのプロジェクトや種類のプロセスを終わらせない。
- I4: 要求をどの時点で止めても、止める処理が終わった後の `build` の中身は、止める前と同じか、golem が成功して書いた新しい中身のどちらかである。
- I5: 止めた要求は、ページも誤りも通知も出さない。
- I6: `queued` の要求は、走っている側が終わった後に、代わられないかぎりちょうど一回始まり、始まる時点の保存済みの中身を組む。
- I7: ページの描画は、ほかの種類や PDF 出力の、最後に成功したページの画像を変えない。
- I8: 起動した処理がすべて終わり、使わない番号に止める命令を送った後、`Stops` に番号は残らない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 組版が走っていないときの要求 | 何も止めず、すぐ始まる | I3, I6 |
| golem の途中で保存を一回 | golem が終わり、次の golem が一回起動する | I1, I2, I6 |
| golem の途中で、中身の違う保存を三回 | 止めるのは一回で、待っている一つの要求が、始まる時点の最新の中身で一回だけ始まる | I1, I6 |
| shem の途中で保存する | shem が終わり、「仕上がり」の shem は起動しない | I1, I2 |
| 起動の命令より先に止める命令が届く | プロセスは起動せず、番号も残らない | I2, I8 |
| 走っている途中で WebView を読み直し、ページを頼む | 前の道具が終わり、前の番号が消える | I1, I8 |
| 道具が終わった後に止める命令が届く | 何もしない | I3 |
| `recheck` の後、最初の改名の前に止める | `build` は前の中身のまま | I4 |
| 最初の改名を始めた後に止める | 入れ替えは終わり、新しい中身になる | I4 |
| 許諾を確かめる ktav の途中で止める | golem はすぐ終わり、ktav は最後まで動き、次の ktav は起動しない | I1, I2, I4 |
| 本組を出したままゲラに切り替え、ゲラの描画を止める | 本組のページの画像は、すべて残る | I7 |
| 前の PDF があり、golem を止め、次の golem が失敗する | 前の PDF が `build/pdf` に残る | I4 |
| 描き直しだけの要求が組版の途中に来る | 止めない | I1, I3 |
| 手動のビルドを待つあいだに要求が代わる | 手動のビルドは続き、古い要求は golem を起動しない | I2, I3 |

## 受けいれ条件

- A1: macOS と Windows の CI で、`node --test` と `cargo test` が成功する。

## テスト設計

- 要求の順番（I1、I2、I3、I5、I6）は、`runPages` の始めかたと止めかたを、golem と shem の起動を引数で受ける関数に分け、`node --test` で確かめる。`--source-map` を断られた直後に代わられる場合も含める。
- プロセス（I1、I2、I3）は、子を起こして待つ偽の道具を `tool_stoppable` と同じ関数で動かし、止めた後に子も終わることを `cargo test` で確かめる。[`run_until` のテスト](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/src-tauri/src/process.rs#L275-L290)と同じく、出力のパイプが閉じることで見る。I3 は、二つの道具を同時に起動して片方だけを止め、もう片方が最後まで動いて出力を返すことを見る。
- I7 は、フォルダの名前を作る関数が、種類、PDF 出力、番号の違う組ごとに違う名前を返すことを `node --test` で確かめる。I8 は `cargo test` で確かめる。三つの命令の許可は、[ADR 0205](0205-limit-app-commands-per-window.md) のテスト（`src-tauri/tests/adr0205_window_commands.rs`）が見る。
- I4 は、`src-tauri/src/font_output/tests.rs` の偽の golem を使う。計画を出す前、許諾を確かめる ktav の途中、一時フォルダに書いた後、`recheck` の後で最初の改名の前、の四つの時点で止め、`build` が前のままで、一時フォルダが残らないことを見る。最初の改名の後に止める命令を出す場合は、新しい中身になり、成功を返すことを見る。

## 案の比較

| 案 | 評価 |
| --- | --- |
| 代わられた時点で子孫ごと止める（勧め） | 捨てる組版の CPU 時間と待ちがなくなる。結果は今も捨てているので、見えるものは減らない |
| 今のとおり最後まで走らせる | 仕組みを足さずに済む。長い本では、捨てる組版を待ち続ける |
| 代わられても、終わった結果を一度出す | 書き続けても、ときどきページが新しくなる。次の組版の始まりは早くならず、古いページを新しいものと読み違えうる |
| golem だけを止める | shem の途中の保存では、今と同じだけ待つ |

## トレードオフ

- 組み終わる前に保存を重ねると、ページは新しくならない。これは今と同じである。止めると一回ごとの待ちが短くなるので、今より起きやすくはならない。自動保存では、最後の編集から 5 秒は組版を始めない（[ADR 0056](0056-wait-before-building-pages.md)）。
- 組み終わる直前の組版も止める。残りの時間は分からないので、区別しない。
- 別ウィンドウの大きさに合わせた描画（`drawForViewer`）は止めない。この描画も、プロジェクトの順番待ちを取って走る。その途中で保存すると、次の組版は描画が終わるまで待つ。
- 許諾を確かめる ktav の途中で止めると、次の組版は、その ktav が終わるまで待つ。かかる時間は測っていない。
- 画像のフォルダの種類が増えるので、キャッシュの使う量が増える。古いフォルダを消す仕組みは、今も無い。
- 止めた golem が自分で作った一時のファイルは、消えずに残りうる。
- 待ち時間がどれだけ縮むかは、測っていない。減る CPU 時間は、止めた時点で残っていたぶんである。manual では、1 回につき最大で組版の 50 CPU 秒前後となる見込みで、これは命令を単体で測った値からの計算である。

## 参考文献

なし
