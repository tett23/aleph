# ページプレビューの重さを直す四つの変更の、前と後の計測（2026-12-23）

[ADR 0350](../adr/0350-run-preflight-only-when-asked.md)、[ADR 0351](../adr/0351-keep-only-nearby-page-frames-in-the-dom.md)、[ADR 0352](../adr/0352-read-the-layout-map-outside-the-webview.md)、[ADR 0353](../adr/0353-stop-a-build-that-a-newer-save-replaced.md) を実装する前と後の Aleph で、606 ページの本を動かして測った記録である。
[ADR 0351](../adr/0351-keep-only-nearby-page-frames-in-the-dom.md) の A2 と、[ADR 0352](../adr/0352-read-the-layout-map-outside-the-webview.md) の A2、A3 を確かめる。
全部の値は [summary.txt](2026-12-23-preview-redraw-fixes/summary.txt) にある。

## 計測条件

- 前の版：`7372f343`。[ADR 0349](../adr/0349-show-page-images-pixel-for-pixel.md) の実装を含み、四つの変更は含まない。
- 後の版：`280a8076`。四つの変更をすべて含む。
- 計測の道具：両方の版に [instrumentation.patch](2026-12-23-preview-redraw-fixes/instrumentation.patch) を当ててリリースビルドした。このパッチは、背面に置いたウィンドウが WebKit に遅くされないように、タイマーの間引きも止める。
- 本：golem の `manual`（606 ページ）のコピー。
- ウィンドウ：背面に置き、プレビューの枠は 927×1046 px、画面の倍率は 1。
- 機械：Mac Studio（Apple M1 Max、64 GB）、macOS 27.0、golem 0.1.0-rc4、shem 0.1.0-rc13。
- 手順：[loop2.sh](2026-12-23-preview-redraw-fixes/loop2.sh) と [gui_run.py](2026-12-23-preview-redraw-fixes/gui_run.py) で、二つの版を交互に 3 回ずつ動かした。集計は [report.py](2026-12-23-preview-redraw-fixes/report.py) で行った。

ほかの作業が同じ機械で動いていた。
各回は CPU の空きが 5% 以上になるのを待って始めたが、組版の時間は回によって大きくばらつく。
値は 3 回の中央値である。更新と再保存は、1 回の実行で 2 回ずつ行うので、6 回の中央値になる。

## スクロールと拡大縮小

[ADR 0351](../adr/0351-keep-only-nearby-page-frames-in-the-dom.md) の A2 を満たした。
目標は自動の解像度だけに置いてある。

| 指標 | 解像度 | 目標 | 前 | 後 |
| --- | --- | --- | --- | --- |
| 速いスクロールで 50 ms を超えたフレーム（120 中） | 自動 | 6 以下 | 0 | 0 |
| 拡大の 1 フレーム | 自動 | 50 ms 以下 | 226 ms | 33 ms |
| 縮小の 1 フレーム | 自動 | 50 ms 以下 | 227 ms | 33 ms |
| 速いスクロールで 50 ms を超えたフレーム（120 中） | 600 dpi | なし | 56 | 1 |
| 拡大の 1 フレーム | 600 dpi | なし | 189 ms | 33 ms |
| 縮小の 1 フレーム | 600 dpi | なし | 187 ms | 33 ms |

自動の解像度の速いスクロールは、前の版でも引っかかっていない。
この計測では、画面の更新が 1 秒に 60 回の回と 30 回の回があり、後の版の拡大縮小の 33 ms は 30 回の側の 1 フレームにあたる。

## 対応表の読み込み

[ADR 0352](../adr/0352-read-the-layout-map-outside-the-webview.md) の A2 を、本を開いて二回更新する実行で満たした。
対応表の本文（約 95 MB）は、後の版では WebView に渡っていない。
次の表の停止は、対応表を開いているあいだに重なったものの最大である。

| 指標 | 前 | 後 |
| --- | --- | --- |
| WebView のメインスレッドの停止 | 252 ms | 0 ms |
| 本体のメインスレッドの停止 | 179 ms | 0 ms |

保存を重ねる実行では、後の版の 3 回のうち 1 回で、対応表を開いているあいだに本体のメインスレッドが 56 ms 止まった。
A2 の手順の外であり、対応表を開く処理が原因かは調べていない。

A3 の RSS は次のとおりである。

| 時点 | プロセス | 前 | 後 |
| --- | --- | --- | --- |
| 開いた後 | WebContent | 1,005 MB | 184 MB |
| 開いた後 | 本体 | 333 MB | 235 MB |
| 二回更新した後 | WebContent | 1,986 MB | 236 MB |
| 二回更新した後 | 本体 | 354 MB | 283 MB |

「開いた後」は、ページがそろって 3 秒待った時点で、二回更新した実行の途中の値である。summary.txt には無い。
WebContent の減りには、[ADR 0351](../adr/0351-keep-only-nearby-page-frames-in-the-dom.md) で枠を減らした分も含まれる。二つの分は分けて測っていない。

## 組版中の再保存と CPU 時間

保存の 4 秒後にもう一度保存し、二回目の保存から新しいページがそろうまでを測った。
[ADR 0353](../adr/0353-stop-a-build-that-a-newer-save-replaced.md) が古い組版を止め、[ADR 0350](../adr/0350-run-preflight-only-when-asked.md) が保存後の preflight を走らせなくなった、二つの変更を合わせた値である。

| 指標 | 前 | 後 |
| --- | --- | --- |
| 再保存からページがそろうまで | 65 秒 | 42 秒 |
| 再保存の実行での golem の CPU 時間の合計 | 384 秒 | 166 秒 |
| 二回更新した実行での golem の CPU 時間の合計 | 272 秒 | 170 秒 |
| 自動の preflight の起動（二回更新した実行） | 3 回 | 0 回 |

## 変わらなかったもの

一回だけ保存したときに、保存から新しいページがそろうまでの時間は縮んでいない（前は 35 秒、後は 37 秒）。
この時間のほとんどは golem の組版であり、四つの変更はそこに触れていない。

本を開いてからページがそろうまでは、回ごとのばらつきが 28 秒から 75 秒と大きく、縮んだとは言えない。

## 確かめていないこと

- [ADR 0351](../adr/0351-keep-only-nearby-page-frames-in-the-dom.md) の A3（ホイールとスクロールバーのつまみで速く動かし、止めた後に空のページが残らないこと）は、この計測では確かめていない。
- Windows と Linux では測っていない。
