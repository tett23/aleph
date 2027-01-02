# ADR 0325: 「分版」の計算を Worker で行い、画面のスレッドを止めない

Status: superseded [{"part":"依頼の順と古い結果 (ページを変えたときに届いた結果を捨てること、分版を確定より優先すること、失敗した分版を頼み直せること、途中で打ち切らないこと)","by":["docs/adr/0379-scroll-through-the-separated-pages.md"],"kind":"replace"},{"part":"画面 (二回目からの分版の間に前のページの版を残し、操作と保存を無効にすること)","by":["docs/adr/0379-scroll-through-the-separated-pages.md"],"kind":"replace"},{"part":"I2 (画面に入る分版は最後に選んだページと印刷条件のものだけ)","by":["docs/adr/0379-scroll-through-the-separated-pages.md"],"kind":"replace"},{"part":"I3 の「今の分版」","by":["docs/adr/0379-scroll-through-the-separated-pages.md"],"kind":"replace"}]

## 文脈

ページのモードの「分版」は、組んだ PDF の一ページを shem の WebAssembly のモジュール（shem.wasm）で版に分ける（[ADR 0243](0243-soft-proof-controls.md)）。
197 MB の PDF で「分版」を押すと、分版が終わらないまま WebView が読み直され、「画面の処理が止まったので、読み込みなおしました。…」の通知が出た。

原因は、分版が画面のスレッド（WebView のメインスレッド）を止めることである。
Aleph は、ページが 5 秒ごとに送る心拍を見張り、見えている WebView の心拍が 30 秒途切れると、WebKit の GPU のプロセス、次にコンテンツのプロセスを終わらせて読み直す（[ADR 0226](0226-recover-webviews-stuck-on-a-lost-gpu-process.md)、[ADR 0187](0187-light-page-previews-and-recover-from-webview-crashes.md)）。
分版が 30 秒を超えると、正しく計算している WebView も、止まった WebView として終わらされる。

そこで、この ADR は、「分版」の画面が使う shem.wasm の呼び出しをすべて Worker に移すと決める。

## 調査した事項

コードは `d7cf0a1` で読み、計測は 2026-12-22 に Mac13,1（メモリ 64 GB、macOS 27.0 26A428）で行った。
PDF は golem の samples の monet-catalog（197,061,742 バイト）、shem.wasm は `~/.local/bin/shem.wasm`（103,739,104 バイト）である。

### 終わらせたのは Aleph の見張りである

統合ログでは、WebKit のプロセスはどれも Aleph（PID 2532）の SIGKILL で終わっていた。

| 時刻 | launchd の記録 |
| --- | --- |
| 02:25:31.999 | `com.apple.WebKit.GPU [2536] exited due to SIGKILL \| sent by aleph[2532]` |
| 02:26:02.140 | `com.apple.WebKit.WebContent [2537] exited due to SIGKILL \| sent by aleph[2532]` |
| 02:27:27.482 | `WebContent [13330] exited due to SIGKILL \| sent by aleph[2532]` |

初めの二つの間は約 30 秒である。
三つ目は二回目の試行で、URL スキームの読み込みが終わった 02:26:57.766 の約 29.7 秒後である。
どちらも、見張りの 30 秒（[stall.rs](https://github.com/tett23/aleph/blob/d7cf0a1c663b5dbec24c637d5fa8a935ce129cd5/src-tauri/src/stall.rs#L10) の `STALL`）と合う。

そのため、三つともメモリの上限による終了ではない。
WebKit のログ（30 秒間隔）で、コンテンツのプロセス 2537 のメモリは最大 341 MB だった。

### 分版にかかる時間とメモリ

Aleph の `createShemBackend` と同じ順の呼び出しを、Aleph の外で動かした。
対象は 1 ページ目、144 dpi である。
「分版」が使う dpi はページのプレビューの dpi（[mount.ts](https://github.com/tett23/aleph/blob/d7cf0a1c663b5dbec24c637d5fa8a935ce129cd5/app/preview/mount.ts#L704) の `data.dpi`）で、読み直しが起きたときの値は確かめていない。

| 動かした場所 | 結果 |
| --- | --- |
| Node v26.15.0 | `shem_proof_prepare` は成功（戻り値 1）。2 回の経過は 346 秒と 296 秒、後者の CPU 時間は 101.7 秒。Wasm のメモリは `shem_open` の後に 497 MB、`shem_proof_prepare` の後に 802 MB |
| 小さな見えるウィンドウの WKWebView のメインスレッド（見張りなし） | 落ちずに 94.6 秒で終わり、`shem_proof_prepare` は成功（戻り値 1）。CPU 時間は約 92 秒、コンテンツのプロセスの `phys_footprint` は最大 1,251 MB |
| 同じ WKWebView の Worker | `shem_proof_prepare` は 87.4 秒で成功（戻り値 1）。その間、メインスレッドの 100 ms 間隔のタイマーの間隔は最大 129 ms |

Node の計測のとき、Mac はほかの作業で CPU の空きが 0 % だった。
しかし、CPU 時間は約 100 秒なので、負荷が無くても 30 秒を超える。
見張りの無い WebKit では、30 秒を超えても落ちずに最後まで終わった。
時間はページで大きく変わり、解像度ではほとんど変わらない。Node での CPU 時間は、10 ページ目（144 dpi）が 10.8 秒、1 ページ目の 72 dpi が 99.3 秒だった。

ウィンドウが見えない間は、WebKit がコンテンツのプロセスを休止させ、Worker の分版は進まなかった。
見張りは見えている WebView だけを対象にするので、この休止で WebView が終わらされることはない。

### 分版の途中の打ち切り

走っている分版は、`Worker.terminate()` では止まらない。
同じ WKWebView の見えるウィンドウで、分版を始めて約 10 秒の時点で呼ぶと、呼び出しは 0 ms で戻ったが、コンテンツのプロセスの CPU 時間は 3 回とも増え続けた。
最後まで見た 1 回では、CPU 時間の増加は、分版を最後まで計算し終える約 86 秒で止まった（呼んでから約 95 秒後）。
RSS は約 1.4 GB で、その後の 30 秒は下がらなかった。

### 今のコード

- 「分版」の画面は、shem.wasm の読み込みと `createShemBackend` を画面のスレッドで行う（[view.ts](https://github.com/tett23/aleph/blob/d7cf0a1c663b5dbec24c637d5fa8a935ce129cd5/app/preview/proof/view.ts#L313-L335)）。分版と、設定を変えるたびの確定の画素の計算も、同期の呼び出しである（[controller.ts](https://github.com/tett23/aleph/blob/d7cf0a1c663b5dbec24c637d5fa8a935ce129cd5/app/preview/proof/controller.ts#L30-L63)）。
- WebGL2 の概算は、`backend.handle()` で得た Wasm のメモリから、色の変換表と版の値を直に読む（[gpu.ts](https://github.com/tett23/aleph/blob/d7cf0a1c663b5dbec24c637d5fa8a935ce129cd5/app/preview/proof/gpu.ts#L115-L136)）。
- 「インキ量」は、すでに分版を Worker で行う（[ADR 0323](0323-show-ink-coverage-under-the-pointer-in-the-page-preview.md)、[readout-worker.ts](https://github.com/tett23/aleph/blob/d7cf0a1c663b5dbec24c637d5fa8a935ce129cd5/app/preview/proof/readout-worker.ts)）。この Worker は、出力インテントでの分版だけを頼まれた順に行い、確定の画素は作らない。

## 実装すること

### Worker

「分版」の画面は、専用の Worker（module の Worker）を使う。
shem.wasm の読み込み、PDF を開くこと、分版、版の取り出し、概算の変換表の用意、確定の画素と PNG の計算は、すべてこの Worker で行う。

「インキ量」の Worker とは分ける。
共有すると、「インキ量」の分版が終わるまで「分版」が待たされ、「分版」を閉じても「インキ量」のために Worker を残すことになるからである。
`instantiateProof` と `createShemBackend` は、二つの Worker が同じものを使う。

画面のスレッドは、shem.wasm と PDF のバイト列を読み、複製せずに Worker へ転送（transfer）する。
選んだ ICC プロファイルは、名前の表示と次の分版にも使うので、転送せずに複製を渡す。

### 分版の結果と概算

Worker は、一回の分版の結果として、版の一覧、すべての版の値、概算の変換表、紙白に関する二つの値（用紙色の拡張の有無、媒体白点の有無）をまとめて返す。
版の値と変換表は、Wasm のメモリから写したものを転送する。

`prepareApproximation` は、Wasm の関数とメモリの代わりに、この変換表と版の値を受け取る。
画面のスレッドは両方を持ち続け、GPU のコンテキストを失ったときも Worker に頼まずに概算を描き直す。
`backend.handle()` は無くす。
変換表を用意できないときは変換表を空で返し、今と同じく概算を出さずに確定を待つ。

### 依頼の順と古い結果

Worker に送って答えを待つ依頼は、分版と確定を合わせて一つまでとする。
答えを待つ間に出た依頼は、最も新しいものだけを残し、分版の依頼を確定の依頼より優先する。

- **分版**：答えを待つ間にページか印刷条件が変わったら、届いた結果を捨て、残した依頼を送る。最後に送った分版と同じ入力に戻ったときは、残した依頼を消し、届いた結果を使う。失敗した分版は、同じ入力でも頼み直せる。
- **確定**：今の分版の、今の世代（[ADR 0243](0243-soft-proof-controls.md)）の結果だけを受ける。分版の依頼がある間は、確定を頼まない。

走っている分版は途中で打ち切らない。
`terminate()` を呼んでも計算が残るので、ページを変えるたびに Worker を作り直すと、計算とメモリが積み重なる。
保存は、今と同じく、確定した今の世代の PNG だけを書く。

### 画面

shem.wasm と PDF を読む間は、今と同じ「分版を準備しています…」を出す。
分版を頼んでから結果が届くまでは、「分版しています…（12 秒）。大きな PDF では数分かかることがあります」のように、頼んでからの秒数を 1 秒ごとに改めて出す。

初めての分版の間は、この文と「通常表示に戻る」だけを出す。
二回目からは前のページの版を残し、ページ、印刷条件、「通常表示に戻る」のほかの操作と保存を無効にする。

### 画面を閉じる操作と Worker の数

「通常表示に戻る」は、分版の途中でもすぐに画面を閉じる。
閉じた画面には、その後に届いた結果を何も入れない。

「分版」の Worker は、一つの WebView（画面のスレッド）で同時に一つまでとする。
走っている計算は止められないので、閉じて開き直すたびに Worker を作ると、計算が増えていくからである。
Aleph のウィンドウは WebView を一つずつ持つので、ウィンドウの間では数えない。
一つの WebView では「分版」の画面も一つとし、別の場所で開いたら前の画面を閉じる。

閉じたときの Worker の扱いは、計算しているかで分ける。

- **答えを待つ依頼が無いとき**：すぐに `terminate()` で終わらせる。
- **答えを待つ依頼があるとき**：Worker を残し、答えが届いたら終わらせる。

Worker が残っている間に「分版」を開くと、同じ PDF かで分ける。
同じ PDF とは、組んだ PDF と shem.wasm のバイト列の SHA-256 が、どちらも残っている Worker に渡したものと等しいことをいう。
組み直すと同じパスでも中身が変わるので、パスでは見分けない。

- **同じ PDF のとき**：残っている Worker を引き継ぐ。走っている分版が同じページと印刷条件なら、その結果を使い、秒数も初めに頼んだときから数える。違うなら、上の「依頼の順と古い結果」のとおり、終わってから頼む。
- **違う PDF のとき**：「前の分版の計算が終わるのを待っています…（12 秒）。終わると、この PDF の分版を始めます」と「通常表示に戻る」を出す。前の答えが届いたら、前の Worker を終わらせてから新しい Worker を作る。

### 失敗したとき

shem が理由を返した失敗では、今の文（`intentFailed`、`profileFailed`、`proofMissing`、`PROOF_NOT_WASM`）と操作をそのまま使う。

Worker を読み込めないとき、Wasm の実行が例外で止まったとき、メッセージを受け取れないときは、Worker を終わらせる。
画面には、[ADR 0189](0189-say-what-to-do-next-in-error-messages.md) に従って次の文と「通常表示に戻る」を出す。

> 分版の処理が途中で止まったため、分版を表示できません。「通常表示に戻る」を押してから、もう一度「分版」を押してください（<理由>）

### モジュールと文書

Worker の本体とメッセージの型は `app/preview/proof/proof-worker.ts` に、依頼の順、結果の選び方、Worker の数と引き継ぎは DOM に触れない `app/preview/proof/proof-client.ts` に置く。
仕様書の「ページの分版」に、Worker で行うこと、待つ間の表示、閉じたときと止まったときの振る舞いを書く。

## 実装しないこと

- 見張りの 30 秒を変えること。延ばすと、本当に止まった WebView が戻るまでの時間も延びる。
- shem の分版を速くすること。CPU で 100 秒前後かかる計算は、shem の側の別の仕事とする。
- 分版の時間と PDF の大きさに上限を置くこと。上限の時間を置かないので、`docs/budgets.md` は変えない。
- 「インキ量」の Worker と、製本 3D の shem.wasm の呼び出しを変えること。

## 型とデータ構造

```text
Input      = {page: Nat, dpi: Nat, profile: Bytes?}
ToWorker   = Open {wasm: Bytes, pdf: Bytes}
           | Separate {id: Nat, input: Input}
           | Confirm {id: Nat, proof: Proof}
FromWorker = Separated {id: Nat, manifest: Manifest, planes: List<Uint16Array>, approx: Bytes?,
                        supportsPaperColor: Bool, hasMediaWhite: Bool}
           | Confirmed {id: Nat, generation: Nat, rgba: Bytes, png: Bytes}
           | Failed {id: Nat, message: Text}    -- shem が理由を返した失敗
           | Unusable {message: Text}           -- shem.wasm を読めない、関数が足りない
           | Stopped {reason: Text}             -- Wasm の例外など。Worker はもう使わない
```

`id` は依頼ごとに 1 ずつ増える番号で、答えは依頼と同じ `id` を持つ。

## 不変条件

- I1: 分版の間も、画面のスレッドは止まらず、心拍が続く。すなわち、「分版」の画面のスレッドは shem.wasm の関数を一度も呼ばず、Worker が答えなくても、分版、設定の変更、閉じる操作はすぐに戻る。
- I2: 答えを待つ依頼は常に一つ以下で、画面に入る分版は最後に選んだページと印刷条件のものだけである。
- I3: 確定になる画素は、今の分版の今の世代のものだけである。
- I4: 「分版」の Worker は、一つの WebView で同時に一つまでであり、画面が閉じていて答えを待つ依頼が無い Worker は残らない。
- I5: Worker を通した版の値、確定の画素、PNG は、同じ入力で `createShemBackend` を直に呼んだ結果とバイト単位で等しい。
- I6: Worker が止まると、待つ間の表示は消え、理由と次の一手の文と「通常表示に戻る」が出る。
- I7: 画面を閉じた後に届いたメッセージは、閉じた画面も、その後に開いた違う PDF の画面も変えない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| Worker が分版に答えないまま 31 秒たつ | タイマーが動き続け、秒数の表示が進む | I1 |
| 1 ページ目の分版の間に、2、3 ページ目を順に選ぶ | 1 ページ目の結果を捨て、3 ページ目だけを頼む | I2 |
| 2 ページ目の分版の間に、3 ページ目を選んでから 2 ページ目に戻す | 新しい依頼は 0 回で、2 ページ目の結果を使う | I2 |
| 1 ページ目を表示し、2 ページ目の分版の間に 1 ページ目に戻す | 1 ページ目を分け直す | I2 |
| 確定の計算の間に、版の表示を 3 回切り替える | 届いた画素を捨て、最後の世代の確定を 1 回だけ頼む | I2, I3 |
| 計算していないときに閉じる | すぐに `terminate()` を 1 回呼ぶ | I4 |
| 分版の途中で閉じ、その後に結果が届く | 届くまで `terminate()` は 0 回、届くと 1 回で、画面は変わらない | I4, I7 |
| 分版の途中で閉じ、同じ PDF で開き直すことを 3 回繰り返す | 作った Worker は 1 つ、分版の依頼は 1 回で、その結果が最後の画面に入る | I4 |
| 分版の途中で閉じ、同じパスで中身の違う PDF を開く | 待つ文を出し、前の答えが届いてから前の Worker を終わらせて新しい Worker を作る。前の結果は入らない | I4, I7 |
| 違う PDF を待つ間に閉じ、その後に前の答えが届く | 新しい Worker を作らず、残りは 0 | I4 |
| 確定の計算の途中で閉じて同じ PDF で開き直し、前の確定が届く | 前の画素を捨てる | I3, I7 |
| 版が 4 つの PDF と、特色を含む PDF | 直に呼んだ結果と等しい | I5 |
| 初めての分版と二回目の分版で Worker が止まる | どちらも文と「通常表示に戻る」 | I6 |

## 受けいれ条件

- A1: macOS の Aleph で monet-catalog を本組で組み、ウィンドウを見えるままにして「分版」を押すと、分版が最後まで進んで版の一覧と「確定」が出る。その間、読み直しの通知は出ず、統合ログに `sent by aleph` を含む WebKit のプロセスの終了が無い。
- A2: A1 の分版の途中で「通常表示に戻る」を押すと、ページのプレビューにすぐ戻ってスクロールできる。もう一度「分版」を押すと、秒数が続きから進んで版が出る。分版の途中で閉じたまま待つと、分版が終わる頃にコンテンツのプロセスの CPU 使用率が下がる。

## テスト設計

テストは `npm test` で動かし、名前は `ADR 0325 I1: …` の形とする。

- I1 から I4 と、I6、I7 は、答える時機を選べる偽の Worker と偽の時計を `proof-client.ts` に渡し、表の順に操作して、作った Worker の数、`terminate()` の回数、送った依頼、受けた結果、表示の文を確かめる。
- I1 は、加えて、`view.ts`、`controller.ts`、`gpu.ts`、`proof-client.ts` が `instantiateProof` と `createShemBackend` を import しないことを確かめる。
- I5 は、`shem.test.ts` と同じ shem.wasm とテスト用 PDF で、Worker のメッセージの処理を直に呼び、`createShemBackend` の結果と比べる。
- [ADR 0243](0243-soft-proof-controls.md) と [ADR 0284](0284-preview-paper-color-and-thickness.md) のテストは、確かめる性質を変えず、非同期の呼び出しに合わせる。
- A1 と A2 は手で確かめ、dpi、分版の秒数、ログの検索の結果を PR か `docs/audits/` に記録する。分版が 30 秒以内に終わったときは、見張りを避けたことの確かめにならないので、30 秒を超えるページか dpi で確かめ直す。

## トレードオフ

- 分版は速くならない。画面は動き続けるが、大きな PDF では版が出るまで数分待つことがある。
- 分版の途中でページを変えても、走っている分版が終わるまで次は始まらない。変えるたびに Worker を作り直せばすぐに始められるが、打ち切ったはずの計算が残って CPU とメモリを使い続けるので採らない。
- 「インキ量」をオンにしたまま「分版」を開くと、二つの Worker が shem.wasm と PDF を別々に持ち、メモリをその分多く使う。
- 分版の途中で閉じても、計算が終わるまで CPU とメモリを使う。そのまま違う PDF で「分版」を開くと、前の計算が終わるまで待たされ、その間は両方の PDF のバイト列をメモリに持つ。
- 「分版」を開くたびに、PDF と shem.wasm の SHA-256 を計算する時間が加わる。
- PDF の大きさの上限と、一ページを Rust の側で抜き出す案は採らない。読み直しの原因はメモリではなく、どちらも画面のスレッドで計算する限り 30 秒の問題を残す。

## 参考文献

- [ADR 0187](0187-light-page-previews-and-recover-from-webview-crashes.md)
- [ADR 0189](0189-say-what-to-do-next-in-error-messages.md)
- [ADR 0226](0226-recover-webviews-stuck-on-a-lost-gpu-process.md)
- [ADR 0243](0243-soft-proof-controls.md)
- [ADR 0284](0284-preview-paper-color-and-thickness.md)
- [ADR 0323](0323-show-ink-coverage-under-the-pointer-in-the-page-preview.md)
