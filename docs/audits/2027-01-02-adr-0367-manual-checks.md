# 加工のファイルの version 2 の macOS 確認（2027-01-02）

[ADR 0367](../adr/0367-read-version-2-of-the-finishing-files.md) の A1 と A2 を、Golem と shem の実際の出力で確認した。
どちらも満たした。
A4 の `die.pdf` も、同じ画面で確かめた。

A3 の、[shem ADR 0146](https://github.com/tett23/shem/blob/main/docs/adr/0146-preview-die-cut-covers.md) の無い shem での案内は、この確認では見ていない。
A3 は `app/preview/finishing.test.ts` と `app/preview/redraw.test.ts` が自動で確かめる。

## 条件

- macOS 27.0（26A428）
- Aleph 1.0.0-rc7 のデバッグ版。普段の Aleph と設定が混ざらないように、別の identifier を付けた。2027-01-02 の 03:01 に作ったもので、[ADR 0367](../adr/0367-read-version-2-of-the-finishing-files.md) の実装を含む。元にしたコミットは控えていない。
- golem：同梱の golem は version 2 を書かないので、[golem root ADR 0843](https://github.com/tett23/golem/blob/main/docs/adr/0843-cut-pages-to-a-die-shape.md) までを実装した main のビルドを、設定で選んだ。
- shem：0.1.0-rc14。同梱のものと同じ版である。

操作は、アプリの窓に自動操作でクリックとドラッグを送って行った。

## A1：加工の版の用途と材料

幅 60 mm の面を二つ並べた 1 ページの本を、version 2 の `plates.json` つきで組んだ。
版は、切る線、材料つきの箔、材料の無い箔、デボスの四つである。

「分版」で版の説明を開くと、次のとおりに出た（[画面](2027-01-02-adr-0367-manual-checks/plates.jpg)）。

| 版 | `plates.json` の用途 | 画面の用途 | 画面の材料 |
| --- | --- | --- | --- |
| Die Cut | `cut` | 加工：切る線（刷らない線） | 出ない |
| Foil Gold | `foil` | 加工：箔 | ツヤ消し金 No.8 |
| Foil Silver | `foil` | 加工：箔 | 出ない |
| Title Deboss | `deboss` | 加工：デボス | 出ない |

ページのプレビューで「インキ量」をオンにして紙面を指すと、浮き札は四つの版をどれも「加工」の行に出した（[画面](2027-01-02-adr-0367-manual-checks/floating-tag.jpg)）。
何も無い所では、どの版も 0% である。
箔の文字を指すと Foil Gold だけが、切る線を指すと Die Cut だけが、0% でない値になった。

## A2：型のある表紙

`golem cover` で作った三つの表紙を開いた。
「仕上がり」には、どれも型で抜いた後の画像が出た。
「塗り足し」は一つ目と二つ目で見て、どちらも抜く前の画像が出た。

| 表紙 | 状態欄の型 | 状態欄の背幅 |
| --- | --- | --- |
| 四つの角丸と窓、背幅を明示 | 型：角丸 8 mm（4 か所）、窓 1 | 背幅 5 mm（明示） |
| 輪郭と窓、背幅を明示 | 型：輪郭あり、窓 1 | 背幅 5 mm（明示） |
| 四つの角丸と窓、背幅を `production.json` から求める | 型：角丸 8 mm（4 か所）、窓 1 | 背幅 5 mm（束幅 4 mm、補正 1 mm） |

三つ目の「仕上がり」の画面は[この画像](2027-01-02-adr-0367-manual-checks/round-cover.jpg)である。

## A4：表紙の隣の `die.pdf`

三つ目の表紙の隣の `die.pdf` を開くと、表紙の確認ではなく、「単ページ」と「見開き」のある通常の PDF の表示になった。
