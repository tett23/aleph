# ADR 0274: 直接開いた PDF を先頭のページから描き、見える範囲だけを読む

Status: accepted-pending

## 文脈

メンテナーは、ファイルツリーから PDF を開いたときのプレビューが重いと報告した。
原稿のページプレビューは重くないという。
ファイルツリーから開いた PDF と、シートのウィンドウに移した PDF（[ADR 0196](0196-move-sheet-tabs-to-a-separate-window.md)）は、どちらも `app/preview/pdf.ts` の `drawPdf` で描かれる。
この ADR では、この二つをまとめて **直接開いた PDF** と呼ぶ。

[ADR 0187](0187-light-page-previews-and-recover-from-webview-crashes.md) は、原稿のページプレビューを、見える範囲の画像だけを読む形に変えた。
直接開いた PDF は、その ADR の対象の外にあり、すべてのページを描き終えてから、すべてのページの画像を一度に読む形のままである。
この ADR は、直接開いた PDF の描き方と読み方を決める。

## 調査した事項

この節には、ソースと計測で確かめたことだけを書く。
ソースは main のコミット `89248fb` で読んだ。

### 直接開いた PDF の経路

ファイルツリーから開いた PDF は、エディタの代わりに `drawPdf` で描かれ、外でファイルが変わると描き直される ([mount.ts:576-584](https://github.com/tett23/aleph/blob/89248fbcff198c9ed50fcb91a955d17c05fc4353/app/preview/mount.ts#L576-L584))。
`drawPdf` は、`rasterizePdf` で shem にすべてのページを描かせてから、すべての PNG を `pngPage` で IPC のバイト列として読み、Blob の URL にする ([pdf.ts:76-94](https://github.com/tett23/aleph/blob/89248fbcff198c9ed50fcb91a955d17c05fc4353/app/preview/pdf.ts#L76-L94))。
読んだ画像は、`renderPageImages` が、すべてのページの `<img>` に `src` を与えて一度に DOM に入れる ([render.ts:92-101](https://github.com/tett23/aleph/blob/89248fbcff198c9ed50fcb91a955d17c05fc4353/app/preview/render.ts#L92-L101))。
Blob の URL は、次に描き直すか閉じるまで、すべてのページのぶんを持ち続ける。
同じ PDF の描画は、`withLock("pdf\n" + path, …)` で一つずつ行う ([pdf.ts:75](https://github.com/tett23/aleph/blob/89248fbcff198c9ed50fcb91a955d17c05fc4353/app/preview/pdf.ts#L75))。
描けなかったときに既定の PDF アプリで開くボタンを出す `fallback` は、すでに一度描けていれば何もしない ([pdf.ts:64-74](https://github.com/tett23/aleph/blob/89248fbcff198c9ed50fcb91a955d17c05fc4353/app/preview/pdf.ts#L64-L74))。

`rasterizePdf` が使う一時のディレクトリは、Rust の `temp_dir` が呼ばれるたびに消してから作り直す ([lib.rs:1450-1458](https://github.com/tett23/aleph/blob/89248fbcff198c9ed50fcb91a955d17c05fc4353/src-tauri/src/lib.rs#L1450-L1458))。
そのため、同じ PDF を開き直すたびに、shem はすべてのページを描き直す。
解像度は、ペインの幅を A4 の幅（8.27 インチ）で割って決める ([pdf.ts:54](https://github.com/tett23/aleph/blob/89248fbcff198c9ed50fcb91a955d17c05fc4353/app/preview/pdf.ts#L54))。

原稿のページプレビューは、`preparePages` ([render.ts:242-303](https://github.com/tett23/aleph/blob/89248fbcff198c9ed50fcb91a955d17c05fc4353/app/preview/render.ts#L242-L303)) と `createPageLoader` ([page-loader.ts:72](https://github.com/tett23/aleph/blob/89248fbcff198c9ed50fcb91a955d17c05fc4353/app/preview/page-loader.ts#L72)) で、見える範囲とその前後の `PREFETCH`（2）ページずつだけを読み、見える範囲から `RELEASE`（10）ページ以上離れたページの画像を手放す。
shem にすべてのページを描かせる点は、原稿のページプレビューも同じである ([mount.ts:254](https://github.com/tett23/aleph/blob/89248fbcff198c9ed50fcb91a955d17c05fc4353/app/preview/mount.ts#L254))。
ただし、原稿のページプレビューは描いているあいだも前の版のページを出したままにする。

### shem の描画の時間

計測には、Golem のリポジトリにある 516 ページの PDF（`docs/research/acrobat-preflight-fixtures/practical/golem-user-manual-head-adapted.pdf`、7.7 MB、A5）を使った。
計測した機械は、メンテナーの Mac（dione4）である。
234 dpi は、幅 1000 CSS px のペインを画面の倍率 2 で見たときに、今の `autoDpi` が返す値である。

| コマンド | 時間（real） | 出力 |
| --- | --- | --- |
| `shem render --dpi 150 m.pdf r150` | 4.33 s | 516 枚、108 MB |
| `shem render --dpi 234 m.pdf r234` | 8.33 s | 516 枚、190 MB、1 枚 1364 × 1935 px |
| `shem render --dpi 234 --pages 1-3 m.pdf p3` | 0.18 s | 3 枚 |
| `shem render --dpi 234 --pages 1-4 m.pdf p4`（3 回） | 0.11、0.12、0.15 s | 4 枚 |

shem のヘルプによれば、`--pages` は描くページを選び、描く前の読み込みと確かめも選んだページだけに行う。
ページの数より大きいページを `--pages` で指定すると、shem は `page 4 does not exist: the document has 3 pages` と出して終了コード 1 で終わり、ファイルを書かない。
同じ名前のファイルは一時の名前で書いてから置き換え、ほかのファイルは残す。

### WebView での読み込み

画面の側の読み込みは、macOS の WKWebView で、リポジトリの `scripts/check-diff-hover-webkit.sh` に、計測のためのページを渡して比べた。
計測のページは、shem の呼び出しを何もしない関数に替え、`readBytes` に 234 dpi の実際のページの PNG（436 KB）の写しを返させる。
そのため、IPC でバイト列を渡す時間は、この計測に含まれない。
ペインは 880 × 640 px とし、516 ページを、今の `drawPdf` と、原稿のページプレビューの `preparePages` で出した。

| 経路 | 最初のページが見えるまで | 最大のフレームの間隔 | `readBytes` の回数 | Blob の URL を持つ `<img>` |
| --- | --- | --- | --- | --- |
| `drawPdf`（3 回） | 399、619、355 ms | 198、310、143 ms | 516 | 516 |
| `preparePages`（3 回） | 103、77、49 ms | 36、29、28 ms | 3 | 3 |

1364 × 1935 px のページを RGBA でデコードすると、1364 × 1935 × 4 バイトで、1 ページあたり約 10.6 MB になる。この値は計算で求めたもので、計測していない。

### 原因の見立て

推測では、体感の重さの多くは、開くたびに shem がすべてのページを描き終えるまで何も出ないこと（上の PDF で約 8 秒）にある。
推測では、描き終えた後の重さは、516 ページぶんの PNG（190 MB）を IPC で一度に読み、すべての画像を持ち続けることにある。上の計測は IPC を含まないので、実機の重さはこれより大きいと見る。

## 実装すること

### 先頭のページを先に描く

- 直接開いた PDF を描くとき（`media` と `trim` のどちらの描画でも）は、まず shem に先頭の 4 ページだけを描かせる（`--pages 1-4`）。これを **一段目** と呼ぶ。
- 一段目が描けたら、その 4 ページの表示に差し替え、ページの上の操作の欄（`.book-file-head`）に「残りのページを描いています…」と出す。差し替えの時点は、下の「見える範囲だけを読む」と同じく、見える範囲の画像のデコードが揃った時点とする。
- 続けて、一段目と同じディレクトリに、すべてのページを描かせる。これを **二段目** と呼ぶ。二段目はディレクトリを消して作り直さない（`temp_dir` を呼ばない）。shem は同じ名前のファイルを一時の名前で書いてから置き換えるので、一段目の表示が読むファイルは、二段目のあいだも読める。
- 二段目が描けたら、すべてのページの表示に差し替え、操作の欄の知らせを消す。差し替えでは、今の `renderPageImages` と同じく、上端に見えていたページの位置を保つ。
- 一段目が描けなかったときは、理由を問わず知らせを出さず、二段目に進む。ページが 4 より少ない PDF は、この経路を通る。
- 一段目の表示は、今の `painted`（描けた表示の種類）を変えない。二段目が描けなかったときは、一段目の表示を捨て、一段目を行わなかったときと同じ状態から、今の失敗の扱いを行う。前に描けた表示があれば、それに戻して知らせを出し、無ければ既定の PDF アプリで開くボタンを出す。
- 一段目と二段目は、今の `withLock("pdf\n" + path, …)` の一回の中で続けて行う。
- `rasterizePdf` は、描くページの範囲と、ディレクトリを作り直すかどうかを受け取る形に変える。

### 見える範囲だけを読む

- 直接開いた PDF のページの画像も、[ADR 0187](0187-light-page-previews-and-recover-from-webview-crashes.md) と同じ決まりで読む。見える範囲とその前後の 2 ページずつを読み、見える範囲からの距離が 10 ページ以上のページの画像は、Blob の URL を手放して `<img>` を空にする。実装は `createPageLoader` を使う。
- ページの枠の大きさは、画像を読む前に、そのページの PNG の幅と高さから決める。ページごとに大きさが違う PDF でも、枠はページごとの大きさを持つ。
- PNG の幅と高さは、新しいアプリのコマンド `png_sizes` で読む。`png_sizes` は、パスの並びを受け取り、各ファイルの先頭の 24 バイトだけを読む。先頭の 8 バイトが PNG の署名で、13 から 16 バイト目が `IHDR` で、17 から 20 バイト目（幅）と 21 から 24 バイト目（高さ）がともに 1 以上なら、その幅と高さを返す。一つでもこれに当たらないか読めないファイルがあれば、誤りを返す。パスは `read_bytes` と同じく読める範囲と照らし、範囲の外のパスがあれば誤りを返す。
- `read_bytes` を許すウィンドウの組は `window-main`、`window-preview`、`window-tab` である。`png_sizes` は、直接開いた PDF を描く `window-main` と `window-tab` に許し、原稿のページプレビューだけを出す `window-preview` には許さない。
- 差し替えは、見える範囲の画像のデコードが揃った時点で行い、範囲の外のページは差し替えた後に読む。範囲の外のページを読めなかったときは、原稿のページプレビューと同じ `PAGE_FAILED`（「このページを読み込めませんでした」）をそのページの枠に出し、ほかのページは表示したままにする。
- 見える範囲の画像を読めなかったときは、その段の描画が失敗したものとして扱う。一段目なら二段目に進み、二段目なら上の「先頭のページを先に描く」の失敗の扱いに従う。

### shem の引数

- `tool` コマンドの `shem render` に、`--pages <範囲>` を許す（[ADR 0203](0203-check-every-argument-of-golem-and-shem.md) の表を補う）。値は `1-<正の整数>` の形だけとする。
- 仕様書の [ADR 0203](0203-check-every-argument-of-golem-and-shem.md) の表の `shem render` の行に、`--pages` を足す。今の表に無い `--box trim`（[ADR 0271](0271-show-facing-pages-and-gutter-warnings.md) が足した）も、同じ変更で足す。

### ほかの ADR との関係

- [ADR 0214](0214-share-app-commands-between-sheet-and-tab-windows.md) I2 の和集合と、[ADR 0205](0205-limit-app-commands-per-window.md) の表の `main`、`sheet-*`、`tab-*` の行に、`png_sizes` を足す。採択するときに、この二つのステータスに `"kind":"supplement"` の部分を足して記録する。部分の superseded に supplement を足す形は、[ADR 0266](0266-limit-plot-timeline-calculations-to-plot-windows.md) が 0205 に記録した形に倣う。
- [ADR 0203](0203-check-every-argument-of-golem-and-shem.md) の表への `--pages` の追加も、同じく記録する。
- 仕様書の「PDF と画像はエディタの代わりに出す」の項に、描く順と読む範囲を書く。

## 実装しないこと

- 開き直したときに、前に描いた PNG を使い回すこと。PDF が変わっていないことを確かめるには、ファイルの更新の時刻か中身を Rust から受け取る手段が要り、この ADR の範囲を超える。
- 解像度の計算に、PDF の実際のページの幅を使うこと。今の A4 の幅の仮定は変えない。
- 原稿のページプレビューの描き方を変えること。
- 先頭の 4 ページの後を、さらに区切って少しずつ描くこと。

## 不変条件

- I1: 直接開いた PDF で、見える範囲からの距離が 10 ページ以上のページの `<img>` は、Blob の URL を持たない。
- I2: 直接開いた PDF のページの枠の縦横の比は、そのページの PNG の縦横の比に等しく、画像を読む前と読んだ後と手放した後で変わらない。
- I3: 直接開いた PDF の各段の表示に差し替えるまでの `readBytes` の呼び出しは、その段のページのうち、`estimateVisible` が見える範囲と見積もったページ（差し替える前に表示があれば、そのとき見えていたページ）の数以下である。
- I4: 直接開いた PDF の一回の描画で、shem の最初の呼び出しは `--pages 1-4` を持ち、それが成功したときは、二段目の shem の呼び出しが終わる前に、一段目のページの表示に差し替わる。
- I5: 先頭の 4 ページの描画が失敗しても、すべてのページの描画は行われ、その結果だけが表示を決める。
- I6: 二段目が失敗したとき、`painted` と表示は、一段目を行わなかった場合と同じになる。
- I7: `png_sizes` は、入力のパスと同じ数と順の幅と高さを返すか、誤りを返す。上の「見える範囲だけを読む」の署名、`IHDR`、1 以上の幅と高さの条件に当たらないファイルか、読める範囲の外のパスが一つでもあれば、誤りを返す。
- I8: 二段目は、一段目のディレクトリを消さない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 1 ページの PDF | 先頭の 4 ページの描画が失敗し、すべてのページの描画で 1 ページを出す | I4, I5 |
| ちょうど 4 ページの PDF | 先頭の 4 ページを出し、すべてのページの描画の後も 4 ページのまま | I4 |
| 5 ページの PDF | 先頭の 4 ページを出した後、5 ページに差し替える | I4 |
| 300 ページの PDF を先頭で開く | 差し替えまでに読むのは見える範囲だけで、10 ページ以上離れたページは URL を持たない | I1, I3 |
| 大きさの違うページが混ざる PDF | 各枠がそのページの比を持ち、読んでも手放しても変わらない | I2 |
| 先頭の 4 ページは描けるが、すべてのページは描けない PDF | 既定の PDF アプリで開くボタンを出し、4 ページを残さない | I6 |
| `png_sizes` に空の並び | 空の並びを返す | I7 |
| `png_sizes` に 23 バイトのファイル | 誤り | I7 |
| `png_sizes` に JPEG のファイル | 誤り | I7 |
| `png_sizes` に署名だけ正しく、幅が 0 の 24 バイトのファイル | 誤り | I7 |
| `png_sizes` に読める範囲の外のパス | 誤り | I7 |
| 一段目が描けた後の二段目の開始 | 一段目のディレクトリの PNG が残っている | I8 |
| `shem render --pages 1-4` | 許す | （引数の確かめ） |
| `shem render --pages 2-4`、`--pages 1`、`--pages 1-0` | 拒む | （引数の確かめ） |

## 受けいれ条件

- A1: メンテナーが、ビルドしたアプリで、上の 516 ページの PDF をファイルツリーから開き、先頭のページが 1 秒以内に出ることと、すべてのページを描いた後に末尾までスクロールしても引っかかりが目立たないことを確かめる。

## テスト設計

- I1、I2、I3 は、WKWebView で動く確認のページ `app/fixtures/page-preview.ts` に、直接開いた PDF の確かめを足す。今の直接開いた PDF の確かめと同じく `api.listDir` を差し替え、300 ページを返させ、`api.pngSizes` に一部のページだけ大きさの違う幅と高さを返させて、枠の比、`readBytes` の回数、スクロールした後の URL の有無を確かめる。
- I4、I5、I6、I8 は、同じページで、`api.tool` の偽物が `--pages` の有無で結果を変え、表示の順、最後の表示、`api.tempDir` の呼び出しの回数を確かめる。
- I7 は、Rust の `#[test]` で、一時のディレクトリに置いた PNG、23 バイトのファイル、JPEG の署名のファイルで確かめる。
- `--pages` の引数の確かめは、`src-tauri/src/guard.rs` の今のテストに、許す形と拒む形を足す。
- `png_sizes` を許すウィンドウは、`src-tauri/tests/adr0205_window_commands.rs` の期待する集合に足して確かめる。
- テストを先に書き、今の main で失敗することを確かめてから実装する。
- A1 は手で確かめ、結果を PR に書く。

## トレードオフ

- 先頭の 4 ページを先に描くので、すべてのページを描き終えるまでの時間は、shem を一回多く呼ぶぶん延びる。上の PDF では、一段目の shem は 0.11 から 0.15 秒で終わった。最初のページが出るまでの shem の時間を約 8 秒から 0.2 秒未満に縮めることを優先する。画面の側の読み込みと IPC の時間は、この比べに含まない。
- 先頭の 4 ページを出しているあいだに 5 ページ目より後へスクロールしても、ページは無い。すべてのページを描き終えるまで待つことになる。
- 先頭の 4 ページは描けて、残りのどこかが shem の対応外のときは、一度ページが出た後に、既定の PDF アプリで開くボタンに替わる。描けない PDF だと分かるのは遅れないが、表示は一度入れ替わる。
- `png_sizes` という新しいコマンドを足す。最初の PNG の大きさをすべての枠に使えばコマンドは要らないが、大きさの違うページが混ざると、読むたびに枠が変わってスクロールの位置が動く。画像の出入りで枠が変わらず、スクロールの位置が動かないことを優先する。原稿のページプレビューでは、[ADR 0187](0187-light-page-previews-and-recover-from-webview-crashes.md) I2 が同じことを決めている。

## 参考文献

- `shem --help` の `render` の `--pages`、`--jobs` と、出力のファイルの書き方の説明を、dione4 の `~/.local/bin/shem` で読んだ。
- W3C, Portable Network Graphics (PNG) Specification (Third Edition) の 5.2 PNG signature と 11.2.1 IHDR Image header を、署名と IHDR の位置の根拠とした。https://www.w3.org/TR/png-3/
