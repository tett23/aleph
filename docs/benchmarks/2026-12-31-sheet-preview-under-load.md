# 混んでいるマシンでの、開いているシートのプレビューの時間（2026-12-31）

[ADR 0361](../adr/0361-preview-only-the-open-sheet.md) のシートのプレビューが、ほかの作業で CPU が埋まっているマシンで何秒かかるかを測った記録である。
[ADR 0361](../adr/0361-preview-only-the-open-sheet.md) の A1 は空いたマシンでの計測を求めるので、この記録では A1 を確かめたことにならない。

## 計測条件

- マシン：Mac Studio（Apple M1 Max、10 コア、64 GB）、macOS 27.0。
- 混み具合：コンパイラなど、ほかの作業のプロセスが動いていた。更新を測ったあいだの 1 分の load average は 126 から 147 だった。CPU の空きは『化学入門』（chemistry）で 3%、ほかの 4 冊で 0% だった。
- golem：シートの組版（[golem の root ADR 0830](https://github.com/tett23/golem/blob/main/docs/adr/0830-build-only-the-open-sheet-in-the-language-server.md)）の実装の枝を、main に入る前にビルドしたもの。
- aleph：`d686e56c` の LSP クライアント（`app/lsp/client.ts`）。
- shem：0.1.0-rc13。
- 手順：[measure.sh](2026-12-31-sheet-preview-under-load/measure.sh) と [time.ts](2026-12-31-sheet-preview-under-load/time.ts) で、`golem lsp` にシートを開き、本文に文を足して `golem/sheetPdf` を求めることを 5 回繰り返した。毎回、できた PDF の初めの 4 ページを `shem render` で 144 dpi の画像にした。

aleph の画面は動かしていない。
下の表の「表示まで」は、aleph が入力の後に待つ 0.3 秒、組版の中央値、描画の中央値を足した値であり、画像を画面で差し替える時間を含まない。

## 結果

一文を直してから新しいページの画像ができるまでは、3.8 秒から 7.5 秒だった。
空いたマシンでの目標は 3 秒であり、混んでいるマシンでは 5 枚ともこれを超えた。
値は 5 回の中央値で、各回の値は [output.txt](2026-12-31-sheet-preview-under-load/output.txt) にある。

| 本とシート | ページ | 組版 | 組版の CPU 時間 | 初めの 4 ページの描画 | 表示まで |
| --- | --- | --- | --- | --- | --- |
| math/logic `05-relations.gm` | 12 | 3.93 秒 | 1.16 秒 | 0.07 秒 | 4.30 秒 |
| law-philosophy `chapters/07.gm` | 25 | 7.09 秒 | 1.69 秒 | 0.09 秒 | 7.47 秒 |
| regex-engine `chapters/03-automata.gm` | 14 | 6.05 秒 | 1.37 秒 | 0.18 秒 | 6.53 秒 |
| manual `chapters/02-basics.gm` | 11 | 5.75 秒 | 1.74 秒 | 0.10 秒 | 6.14 秒 |
| chemistry `chapters/05.gm` | 8 | 3.43 秒 | 1.59 秒 | 0.07 秒 | 3.80 秒 |

組版が使った CPU 時間は 1.2 秒から 1.7 秒で、壁時計の時間はその 2.2 倍から 4.4 倍だった。
差は、ほかのプロセスに CPU を譲っているあいだの待ちだと考えられるが、内訳は測っていない。

## 開いた直後

サーバーを起動してから最初の応答までには、本の全体を評価するので、更新より長くかかる本がある。
この応答は、フォントの確認を求めるもので、組版を含まない。
値は 1 回だけ測った。

| 本 | 最初の応答まで |
| --- | --- |
| math/logic | 2.6 秒 |
| law-philosophy | 4.8 秒 |
| regex-engine | 7.8 秒 |
| manual | 18.5 秒 |
| chemistry | 177.3 秒 |
