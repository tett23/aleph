# ADR 0228: Canvas エディタでも文章の検査をする

Status: accepted-pending

## 文脈

[ADR 0030](0030-spelling-and-grammar.md) は、シートの表記と綴りを検査し、診断として出すと決めた。
この文章の検査は、エディタの拡張として通常のエディタにだけ取り付けていて、Canvas エディタでは動かない。

[ADR 0227](0227-run-panini-in-the-canvas-editor-and-reload-it.md) は、panini の検査を、通常のエディタと Canvas エディタの両方で動く「シートの検査」(`ctx.sheetChecks`) に移した。
そのとき、ほかのエディタの拡張は Canvas エディタで動かさないまま残し、それぞれ別の ADR で決めるとした。
メンテナーは、扱わないことにした機能も ADR にすることを求めた。

文章の検査は、本文を読んで診断を出すだけなので、シートの検査の形に収まる。
そこで、文章の検査もシートの検査に移し、Canvas エディタでも動かす。

## 調査した事項

調べた版は 402da89 と、[ADR 0227](0227-run-panini-in-the-canvas-editor-and-reload-it.md) を入れた main である。

- 文章の検査は、エディタの拡張として登録している ([app/proofreadmount.ts:63](https://github.com/tett23/aleph/blob/402da89/app/proofreadmount.ts#L63))。
  対象は `gm`、`md`、`txt` である ([app/proofreadmount.ts:14](https://github.com/tett23/aleph/blob/402da89/app/proofreadmount.ts#L14))。
- 拡張は、取り付けた直後に一度検査し ([app/proofreadmount.ts:79](https://github.com/tett23/aleph/blob/402da89/app/proofreadmount.ts#L79))、その後は本文が変わってから 700 ミリ秒待って検査する。
  本文を `core.text()` で読み、出どころ `proofread` の診断を `setDiagnostics` で出す ([app/proofreadmount.ts:26-87](https://github.com/tett23/aleph/blob/402da89/app/proofreadmount.ts#L26-L87))。
  英語の綴りは Rust の側に尋ねる。
- `style.toml` を保存してそのプロジェクトの縦書きの値が変わると、そのプロジェクトのシートを検査し直す ([app/proofreadmount.ts:91-102](https://github.com/tett23/aleph/blob/402da89/app/proofreadmount.ts#L91-L102))。
- 30 万字を超えるシートは検査しない。
  ステータスバーには、表示しているシートが最後の検査で長かったと記録されていて、設定の文章の検査が入っているときに「長いため文章の検査をしていません」と出す ([app/proofreadmount.ts:104-108](https://github.com/tett23/aleph/blob/402da89/app/proofreadmount.ts#L104-L108))。
  長いシートの記録は `TextEditor` を鍵にし、検査のときにだけ変わる ([app/proofreadmount.ts:20-37](https://github.com/tett23/aleph/blob/402da89/app/proofreadmount.ts#L20-L37))。
  Canvas エディタは `edit` に `null` を返す ([app/editor/canvas-trial/host.ts:429](https://github.com/tett23/aleph/blob/402da89/app/editor/canvas-trial/host.ts#L429))。
- Canvas エディタは、エディタの拡張を取り付けない ([app/editor/host.ts:44](https://github.com/tett23/aleph/blob/402da89/app/editor/host.ts#L44))。
- Canvas エディタから文章の検査を外すと決めた ADR は無い。

## 実装すること

- 文章の検査を、`ctx.editorPlugins` から `ctx.sheetChecks` ([ADR 0227](0227-run-panini-in-the-canvas-editor-and-reload-it.md)) に移す。
  対象、検査の時機 (エディタを作った直後に一度と、本文が変わってから 700 ミリ秒の後)、出どころの名前、縦書きの値が変わったときの検査し直しは、今のとおりとする。
- 長いシートの記録をやめる。
  ステータスバーは、表示しているシートの今の本文が 30 万字を超えていて、設定の文章の検査が入っているときに、「長いため文章の検査をしていません」と出す。
  エディタの種類によらず、同じ判定とする。
- Canvas エディタでは、文章の検査の診断を、[ADR 0227](0227-run-panini-in-the-canvas-editor-and-reload-it.md) のとおり余白の印、吹き出し、キーボードのホバー、読み上げ、下部パネルの「問題」に出す。
- 仕様書の文章の検査の節に、Canvas エディタでも動くことと、ステータスバーの判定を書く。

## 実装しないこと

- 診断の範囲に下線を引くこと。
  Canvas エディタは、診断を行の印として出し、範囲には線を引かない。
- 本文が変わったときに、Canvas エディタで文章の検査の診断の位置を動かすこと ([ADR 0227](0227-run-panini-in-the-canvas-editor-and-reload-it.md) のとおり捨てる)。

## 不変条件

- I1：文章の検査の登録は、`gm`、`md`、`txt` のシートには検査を返し、ほかの種類のシートには `null` を返す。
- I2：検査は、エディタを作った直後に一度動き、その後は、本文が最後に変わってから 700 ミリ秒の後に一度だけ動く。
- I3：ステータスバーの「長いため文章の検査をしていません」は、表示しているシートの今の本文が 30 万字を超え、文章の検査が入っているときだけ出る。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `gm` のシート | 検査を返す | I1 |
| `toml` のシート | `null` | I1 |
| エディタを作った直後 | 検査は 1 回 | I2 |
| 作った後に本文を 3 回続けて変え、最後から 700 ミリ秒 | 作った後の検査を除いて 1 回 | I2 |
| 作った後に本文を変えて 699 ミリ秒 | 作った後の検査を除いて 0 回 | I2 |
| 300,000 字、検査が入っている | 出ない | I3 |
| 300,001 字、検査が入っている | 出る | I3 |
| 300,001 字、検査が切れている | 出ない | I3 |

## 受けいれ条件

- A1：描画方式を Canvas にし、英語の綴りの誤りを含む `.md` を開くと、その行の余白に印が出て、印に重ねると文章の検査の診断が出る。
- A2：描画方式を Canvas にし、30 万字を超える `.txt` を開くと、ステータスバーに「長いため文章の検査をしていません」が出る。

## テスト設計

- I1 と I2 は、検査の登録と検査を、時計と検査の口を差し替えて node のテストで確かめる。
- I3 は、ステータスバーの判定の関数を node のテストで確かめる。
- テストの名前は `ADR 0228 I<番号>: ` で始める。
- A1 と A2 は、試験用の識別子でビルドした Aleph で手で確かめる。
  1. 設定で描画方式を Canvas にし、文章の検査を入れる。
  2. `Teh quick fox.` を含む `.md` を開き、その行の余白の印と、印に重ねたときの吹き出しを確かめる (A1)。
  3. 30 万 1 字の `.txt` を開き、ステータスバーの文を確かめる (A2)。

## トレードオフ

- Canvas エディタでは、本文を変えると文章の検査の印が消え、700 ミリ秒の後に戻る。
  通常のエディタより印がちらつく。
- 範囲の下線が無いので、行の中のどこが指摘されたかは、吹き出しの文で読む。
- ステータスバーの判定を今の本文で行うので、30 万字の境を越えた直後は、検査が動く前でも文が変わる。

## 参考文献

- [ADR 0030: 表記と綴りの検査](0030-spelling-and-grammar.md)
- [ADR 0227: Canvas エディタでも panini で検査し、panini の行に「再読み込み」を置く](0227-run-panini-in-the-canvas-editor-and-reload-it.md)
