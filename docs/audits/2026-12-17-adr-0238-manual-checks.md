# [ADR 0238](../adr/0238-scroll-preview-to-the-selected-source-file.md) の受けいれ条件の確かめ（一部確認）

macOS で、`main` の隔離識別子 `dev.tett23.aleph.accept` のデバッグ版を起動し、[ADR 0238](../adr/0238-scroll-preview-to-the-selected-source-file.md) の受けいれ条件の一部を確かめた。
A2 の別ウィンドウでのページ画像表示が未確認のため、同 ADR のステータスは `accepted-pending` のまま保留する。

## 環境

- macOS、隔離識別子 `dev.tett23.aleph.accept` のデバッグ版（`main`）。
- 外部ツールはローカル HEAD バイナリ（`golem` `38116c49a`、`shem` `9eb06bc`、`panini-lint` `f31bdad`、`ktav` `bb199f3`）。

## 結果（一部確認）

| 条件 | 確認内容 |
| --- | --- |
| A1 | `sample-book` で `chapters/02.gm` と `chapters/01.gm` を切り替えると、本文プレビューがそれぞれ「第二章」「第一章 はじめに」へ移ることを確認した。 |
| A2（一部） | `02.gm` でページプレビューのタブに「第二章」が表示されること、および `preview.window` コマンドで別ウィンドウ「ページ — sample-book」が開くことを確認した。 |
| A3 | [page-jump.test.ts](../../app/preview/page-jump.test.ts#L48)（`ADR 0238 I5, A3: a round trip on a rotated vertical page moves each side once and shows the same place again`）が `node --test` で合格することを確認した。 |

## 未確認・保留

- A2 の別ウィンドウでのページ画像表示（`fonts/NotoSerifJP-Regular.otf` が `ktav` で `embedded_license_incomplete` となり再組版が停止したため未確認）。
