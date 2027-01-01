# エラーのコードの画面での確かめ

[ADR 0376](../adr/0376-give-aleph-errors-codes.md) の A1 と A2 を、2027-01-01 に、Tauri のデバッグ版の画面で確かめた。
どちらも満たした。

## 環境

- Aleph は、段階 2 の枝のコミット `b67b288d` から作ったデバッグ版である。識別子と設定は、普段使う Aleph と分けた。
- 本は、golem の見本『安定から考える化学入門』の写しである。本の並びに無い `chapters/unlisted.gm` を足し、`chapters/05.gm` の末尾に未知のコマンドを二つ書いた。
- プレビューは、「本組」の「シート」で見た。

## 結果

| 条件 | したこと | プレビュー | 通知 |
| --- | --- | --- | --- |
| A1 | `chapters/unlisted.gm` を開いた | `error[A03016]` の文と、`error[A03017]` の理由が出た（[画像](2027-01-01-adr-0376-error-codes/a1-preview.jpg)） | 同じ二つのコードが出た（[画像](2027-01-01-adr-0376-error-codes/a1-notification.jpg)） |
| A2 | `chapters/05.gm` を開いた | `error[A03016]` の文と、golem の `G02022` の文が二つ出た（[画像](2027-01-01-adr-0376-error-codes/a2-preview.jpg)） | 同じコードが出た（[画像](2027-01-01-adr-0376-error-codes/a2-window.jpg) の右下） |

条件に無いことも一つ確かめた。
壊れた PDF をファイルツリーで開くと、`error[A11029]` の文が出た（[画像](2027-01-01-adr-0376-error-codes/pdf-not-drawable.jpg)）。

## 確かめていないこと

- 「出力形式」の画面は見ていない。この画面は、golem の診断を `A` のコードの文なしで出す。
- Windows と Linux では動かしていない。
