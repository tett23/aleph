# ADR 0335: 見本の本の試しで、PDF/X-4 を検査していないことを画面に示す

Status: accepted-pending

## 文脈

見本の本の「組版と panini 校正を試す」（以下「試し」）は、`golem preflight` が 0 で終わると、入稿条件を「合格」と出す（[ADR 0326](0326-give-sample-books-a-body-font-and-show-trial-errors.md)）。
しかし、見本の `preflight.toml` は、PDF/X-4（印刷用の PDF の規格）の検査 `pdf-x` を `off` にする（[ADR 0331](0331-check-sample-books-with-preflight-keys-golem-accepts.md)）。
検査を外したことは設定の注釈と仕様書だけに書かれ、画面の「合格」からは分からない。
そこで、この ADR は、検査を外したことを「合格」の横に出すと決める。

## 調査した事項

Aleph では、`Preflight` 型の `Passed` は値を持たず、終了コード 0 だけで決まる（[publication_library.rs#L1414-L1420](https://github.com/tett23/aleph/blob/75cf1e203b585826b45c8f396860f19b27a8b7a2/src-tauri/src/publication_library.rs#L1414-L1420)）。
画面は「入稿条件 (preflight): 」の後に「合格」「不合格」「未実行」のどれかを出す（[publication-library.ts#L249-L250](https://github.com/tett23/aleph/blob/75cf1e203b585826b45c8f396860f19b27a8b7a2/app/publication-library.ts#L249-L250)）。

golem は、`tools.versions` が指す v0.1.0-rc4 の配布物を、2026-12-22 に見本「学術書」で動かした。
この見本は印刷所の ICC プロファイルを持たないので、`pdf-x` が働けば G09014 が出る。

| `preflight.toml` | 終了コード | G09014 |
| --- | --- | --- |
| [ADR 0331](0331-check-sample-books-with-preflight-keys-golem-accepts.md) の設定（`print` と `basic` のどちらを基にしても） | 0 | 無し |
| ファイルが無い、空、`based-on` が `print` か `basic` で `[pdf-x]` が無い | 1 | エラー |
| `based-on = "print"` で `pdf-x` が `warning` | 0 | 警告 |
| `based-on = "none"` だけ | 0 | 無し |
| `based-on = "none"` で `pdf-x` が `error` | 1 | エラー |

golem は、外した検査を出力に示さない。
[ADR 0331](0331-check-sample-books-with-preflight-keys-golem-accepts.md) の設定では、`--format json` の出力は空の配列 `[]` であり、人向けの要約にも `pdf-x` を外したことは出ない。
要約の「PDF/X-4 の適合の判定ではない」という文は、`pdf-x` が働いたときにも出るので、目印にならない。

golem の main には、`pdf-x` を外した組み込みの設定 `screen` もある（[Rules.hs#L193](https://github.com/tett23/golem/blob/2f7396a4fbff15a5553e3cb199cd443f62927937/modules/golem-preflight/src/Golem/Preflight/Rules.hs#L193)）。

## 実装すること

- Rust は、試しのフォルダの `preflight.toml` から `pdf-x` が働くかを判定し、`Passed` に載せる。「再検査」でも読み直すので、設定を変えれば表示も変わる。
- 画面は、「合格」で `pdf-x` が働かないときに、次の添え書きと案内を出す。案内は警告の色にしない。
- `docs/specifications.md` の試しの入稿条件の段落に、この表示と判定の決まりを書く。

```text
組版・校正の結果: …
入稿条件 (preflight): 合格（PDF/X-4 は未検査）
印刷所に PDF/X-4（印刷用の PDF の規格）で入稿する本では、preflight.toml の先頭の説明に従って設定を直してください。
[再検査]
```

判定は、次の順で行う。

1. `[pdf-x]` に `severity` があれば、`off` のときは働かず、ほかの値のときは働くとする。
2. `severity` が無ければ、`based-on` が無いか `print` か `basic` のときは働き、ほかの値のときは働かないとする。`preflight.toml` が無いときは働くとする。
3. Aleph が `preflight.toml` を読めなければ、働かないとする。知らない設定と読めないファイルで、検査したように見せないためである。

## 実装しないこと

- 「不合格」と「未実行」の表示を変えること。添え書きは「合格」の意味を狭めるためのもので、この二つでは、先に直す理由を今の画面の文が示す。
- golem の出力と、見本の `preflight.toml` を変えること。
- `pdf-x` のほかの外した検査や、`golem preflight` の警告を画面に出すこと。
- `docs/glossary.md` に語を足すこと。新しい画面の要素は無い。

## 型とデータ構造

`Preflight::Passed` を `Passed { pdf_x_checked: bool }` にし、TypeScript の型も `{ status: "passed"; pdf_x_checked: boolean }` にする。

## 不変条件

- I1: `Passed` で `pdf_x_checked` が偽なら、「合格（PDF/X-4 は未検査）」と案内が出る。
- I2: `Passed` で `pdf_x_checked` が真のとき、「不合格」のとき、「未実行」のときは、添え書きも案内も出ない。
- I3: golem が受け付ける `preflight.toml` では、`pdf_x_checked` の判定が真であることと、ICC プロファイルの無い見本で G09014 が出ることが一致する。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 作ったままの見本で「合格」 | 偽。添え書きと案内が出る | I1, I3 |
| `pdf-x` が `warning` で「合格」 | 真。「合格」だけが出る | I2, I3 |
| `preflight.toml` が無い、空 | 真 | I3 |
| `based-on = "none"` だけ | 偽 | I3 |
| `based-on = "none"` で `pdf-x` が `error` | 真 | I3 |
| 行のはみ出しで「不合格」、組めずに「未実行」 | 今の表示のまま | I2 |

## 受けいれ条件

- A1: macOS の Aleph で縦組み文芸の試しを押すと、「合格（PDF/X-4 は未検査）」と案内が出る。

## テスト設計

- I1 と I2 は、`app/publication-library.test.ts` で、`Preflight` の値ごとに描いた HTML を調べる。
- I3 は、表の設定ごとに同梱の golem を動かす `adr0335_i3_…` で確かめる。`#[ignore]` を付け、`scripts/run-ignored-adr-tests.sh` の `golem_tests` に足す。
- 11 冊の設定、知らない `based-on`、読めないファイルがどれも偽になることは、golem を使わない単体テストで確かめる。
- A1 は手で確かめる。[ADR 0331](0331-check-sample-books-with-preflight-keys-golem-accepts.md) A1 と同じ操作なので、一度に確かめられる。

## トレードオフ

| 「未検査」の根拠 | 判断 |
| --- | --- |
| (a) Rust が `preflight.toml` を読む | 採る。設定に追従し、Aleph だけの変更で済む |
| (b) golem の出力から読む | 採らない。今の出力に無く、golem の変更とリリースを待つことになる |
| (c) 見本では固定で出す | 採らない。`pdf-x` を戻して「再検査」しても「未検査」と出る |

(a) の代償は、`based-on` ごとの既定値という golem の知識を、Aleph が一部だけ写すことである。
`severity = "off"` だけを見れば写さずに済むが、`none` を基にした設定で「未検査」が抜ける。
そこで、golem の版を上げて既定値がずれたときは、I3 のテストで見つける。
golem が外した検査を出力するようになれば、(b) に替えられる。

## 参考文献

- [ADR 0326](0326-give-sample-books-a-body-font-and-show-trial-errors.md)
- [ADR 0331](0331-check-sample-books-with-preflight-keys-golem-accepts.md)
