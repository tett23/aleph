# ADR 0268: この Mac で試し描きできる絵文字を合成候補と分ける

Status: superseded [{"part":"この Mac での絵文字の見本","by":["docs/adr/0273-remove-the-local-apple-color-emoji-preview.md"]}]

## 文脈

合成フォントの作成時に、利用者が Apple Color Emoji の見本を確認できるようにする。
同じ画面で合成に使う書体も選ぶため、見本として選ぶ操作と、合成レシピに書体を加える操作を分ける。

## 調査した事項

現在の合成フォームは検索結果から、文字種ごとの書体を選ぶ。
[ADR 0193](0193-emoji-in-composite-fonts.md) は、Golem で描画できる単色の絵文字の合成を定めている。
ktav は macOS のシステム付属 Apple Color Emoji に対し、試し描きの可否を `font inspect` で返し、Core Text を使ってローカルの PNG を出力できる。
[合成フォーム](https://github.com/tett23/aleph/blob/a176709e775424a594b0378dd5667c25edb40fe1/app/library-ktav-compose.ts)、
[ktav ADR 0057](https://github.com/tett23/ktav/blob/fcb9f5e6d52a2925144058ba17d1b3bdb4a52d56/docs/adr/0057-preview-apple-color-emoji-on-macos.md)

## 実装すること

絵文字の見本用に「この Mac でプレビュー」を置く。
設定済みの ktav に、選んだ書体 ID を渡して検査し、`emoji.local_preview_backend` が `core-text` のときだけこの候補として扱う。
利用者が指定した見本文字列を一続きで `font render --backend core-text` に渡し、一時ファイルに出た PNG を画面内に表示する。
書体を切り替えた場合は古い応答を捨て、画面を閉じたときに一時ファイルを破棄する。
描画できない文字列には ktav の診断を表示する。

合成候補には、`emoji.mapped > 0` かつ `emoji.composable.accepted` の技術条件と、Aleph が出力できる絵文字の書体の条件を適用する。
書き出し前には ktav の合成事前検査を行う。
合成レシピの `emoji` は合成候補の選択から作る。

## 実装しないこと

システムの絵文字フォントや見本 PNG の共有、カラー絵文字フォントの合成条件の変更は扱わない。

## 不変条件

- I1: 見本を選ぶ前後で、合成レシピは等しい。
- I2: 合成候補は、絵文字の写像を持ち、ktav の合成技術判定と Aleph の出力条件を満たす。
- I3: Core Text の候補にできるのは、ktav が対象フェイスに `core-text` を返した場合に限る。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| macOS のシステム Apple Color Emoji | 見本候補に出る | I1、I3 |
| 合成可、写像あり、Aleph で出力できる書体 | 合成候補に出る | I2 |
| 同名の別フェイス、または Core Text 非対応機 | Core Text の候補に出ない | I3 |
| ktav が描画を拒んだ文字列 | 診断を表示し、合成レシピを保持する | I1 |

## 受けいれ条件

- A1: macOS で Apple Color Emoji の肌色付き ZWJ の見本が表示され、その前後で合成レシピは等しい。
- A2: 合成できる単色の絵文字書体を別に選べ、画面で選んだ書体が合成レシピに入る。

## テスト設計

`adr0268_i1_i2_i3` は見本用・合成用・対象外の検査結果を入力し、候補とレシピを比べる。
A1 と A2 は同じ Mac の画面で、Core Text 対応の ktav を設定して確認する。

## トレードオフ

判定と描画を ktav に任せることで、Aleph 側で Apple Color Emoji の形式を解釈する処理を減らせる。
見本を変更するたびに、レンダリング用のプロセスを起動する時間がかかる。

## 参考文献

- [ktav ADR 0043](https://github.com/tett23/ktav/blob/fcb9f5e6d52a2925144058ba17d1b3bdb4a52d56/docs/adr/0043-report-emoji-coverage-in-font-inspect.md)
- [ktav ADR 0057](https://github.com/tett23/ktav/blob/fcb9f5e6d52a2925144058ba17d1b3bdb4a52d56/docs/adr/0057-preview-apple-color-emoji-on-macos.md)
