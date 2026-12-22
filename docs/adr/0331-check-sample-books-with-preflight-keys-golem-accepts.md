# ADR 0331: 見本の本の入稿条件を、golem が受け付けるキーで書く

Status: accepted-pending

## 文脈

見本の本の試しは、[ADR 0326](0326-give-sample-books-a-body-font-and-show-trial-errors.md) により、`golem preflight` の結果で入稿条件の合否を出す。
しかし、11 冊の見本はどれも、組めるのに入稿条件が「不合格」になる。
原因は、Aleph が見本に書く `preflight.toml` のキーを、golem が知らないことである。

キーを直すだけでは合格しない。
見本は出力インテント（印刷の条件を表す ICC プロファイル）を持たず、golem の既定の設定 `print` は、それを PDF/X-4 の要件の不足としてエラーにするからである。
そこで、この ADR は、見本が満たすべき入稿条件を決め直し、同梱の golem で確かめ続けると決める。

## 調査した事項

### キーの出どころ

二つのキー `require_fonts` と `max_overfull_pt` は、golem が受け付けたことの無いキーである。

- Aleph では、[ADR 0247](0247-publication-library.md) の実装のコミット 5a41a5f で入った（[publication_library.rs#L397](https://github.com/tett23/aleph/blob/5a41a5f68996894a6cf92a4d0bdf8e27baac95b6/src-tauri/src/publication_library.rs#L397)）。同じ ADR は、キーの名前を決めていない。
- golem では、全ブランチの履歴を `git log --all -S` で調べても、`require_fonts`、`max_overfull`、それらをハイフンでつないだ綴りのどれも、`modules/` と `docs/` に現れたことが無い。
- golem の設定は、`based-on` と、検査ごとの表（`severity` としきい値）で書く（[v0.1.0-rc4 の Rules.hs#L274-L298](https://github.com/tett23/golem/blob/40eb98ce0abc39c8b11db3c09389b98e8e2efe05/modules/golem-preflight/src/Golem/Preflight/Rules.hs#L274-L298)）。

二つのキーの名前が表す条件には、golem の検査が当たる（名前からの推測。5a41a5f に意図の説明は無い）。
`require_fonts` には `font-embedding` と `glyph-missing` が当たり、どちらも `basic` と `print` でエラーである。
`max_overfull_pt = 0.0` には `overfull-lines` が当たるが、こちらは `basic` と `print` で警告にとどまる。

### 11 冊の結果

2026-12-22 に、[366a6a1](https://github.com/tett23/aleph/tree/366a6a1c86f6174a90946514075b56dabd52136b) の `SAMPLES` から 11 冊の原稿と設定を作り、設定を変えて `golem preflight` を動かした。
golem は、Aleph が同梱する v0.1.0-rc4 の配布物と、[tett23/golem root ADR 0767](https://github.com/tett23/golem/blob/2f7396a4fbff15a5553e3cb199cd443f62927937/docs/adr/0767-map-cff-cids-through-charset-in-preflight.md) の修正を含む main のビルド（以下「新しい golem」）を使った。
終了コードとエラーは、どの行も 11 冊で同じだった。

| 設定 | v0.1.0-rc4 | 新しい golem |
| --- | --- | --- |
| 今の `preflight.toml` | 1（G09001 が 2 件） | 1（G09103 が 2 件） |
| `preflight.toml` 無し（`print`） | 1（G09014 が 1 件） | 1（G09014 が 1 件） |
| `based-on = "screen"` | 1（G09001 が 1 件） | 0 |
| 「型とデータ構造」の設定 | 0 | 0 |
| `preflight.toml` 無しで、`[color] intent` に golem の試験用の ICC プロファイル | 0 | 0 |

`screen` は、`basic` から PDF/X-4 の検査を外した設定で、v0.1.0-rc4 には無い（[2f7396a4f の Rules.hs#L193](https://github.com/tett23/golem/blob/2f7396a4fbff15a5553e3cb199cd443f62927937/modules/golem-preflight/src/Golem/Preflight/Rules.hs#L193)）。

「型とデータ構造」の設定で、縦組み文芸と論文（人文系）の本文に 200 字の `W` を 1 行足すと、両方の golem で、どちらの見本も G09013 のエラーになり、1 で終わった。

`preflight.toml` 無しの設定で古い main のビルドが出す G09113（埋め込みフォントの対応）は golem の誤検出で、golem root ADR 0767 の修正で直っている。
この修正より前の main のビルドは 1 冊に 7 から 33 件の G09113 を出したが、新しい golem は 1 件も出さなかった。
v0.1.0-rc4 は、この検査を持たない。

### ICC プロファイル

見本に同梱できる印刷用の ICC プロファイルは、見つけていない。

- golem のリポジトリにある ICC プロファイルは、試験用の `golem-test-cmyk.icc`（MIT）だけである。その説明は「It describes no real press」と書き、印刷する本には印刷所のプロファイルを使うように求める（[README](https://github.com/tett23/golem/blob/40eb98ce0abc39c8b11db3c09389b98e8e2efe05/scripts/ci/testdata/conformance/README.md)）。
- golem の見本 `monet-catalog` は Japan Color 2001 Coated を使うが、プロファイルを再配布に含めず、使う人に用意させる（[README#L69](https://github.com/tett23/golem/blob/2f7396a4fbff15a5553e3cb199cd443f62927937/samples/monet-catalog/README.md#L69)）。

## 実装すること

- 見本の `preflight.toml` を、次の「型とデータ構造」の内容にする。用途が「論文」の 6 冊は `basic`、ほかの 5 冊は `print` を基にする。
- どの見本でも、PDF/X-4 の検査（`pdf-x`）を `off` にし、行のはみ出し（`overfull-lines`）をエラーにする。
- `preflight.toml` の注釈に、PDF/X-4 で入稿する本で変える箇所を書く。見本の設定を自分の本へ写した人が、検査を外したまま入稿しないためである。
- 同梱の golem で 11 冊の `golem preflight` を動かすテストを、`scripts/run-ignored-adr-tests.sh` の `golem_tests` に足す。
- `docs/specifications.md` の見本の本の節に、二つの設定と、PDF/X-4 を検査しないことを書く。

## 実装しないこと

- 見本の本の種類、用途、本文を変えること。[ADR 0326](0326-give-sample-books-a-body-font-and-show-trial-errors.md) も同じことを実装しないと決めている。この ADR が変えるのは検査の設定だけなので、その決定と矛盾しない。
- 見本の `style.toml` に `[color] intent` を書くこと。
- golem に二つのキーを足すこと、golem の組み込みの設定を変えること。
- すでに作業先へ写した見本の `preflight.toml` を書き換えること。

## 型とデータ構造

「論文」のほかの 5 冊の `preflight.toml` は、次のとおりとする。
「論文」の 6 冊では、`based-on` の値だけを `"basic"` に替える。

```toml
# PDF/X-4 で入稿する本では、style.toml の [color] に intent（印刷所が指定する
# ICC プロファイル）を書き、based-on を "print" にして、[pdf-x] の表を消す。
based-on = "print"

[pdf-x]
severity = "off"

[overfull-lines]
severity = "error"
```

## 不変条件

- I1: `SAMPLES` のどの見本も、Aleph が同梱する golem で `golem preflight` が 0 で終わる。
- I2: 行長からはみ出す行を足した見本は、Aleph が同梱する golem で `golem preflight` が 1 で終わる。
- I3: 見本の `preflight.toml` が `off` にする検査は、`pdf-x` だけである。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 作ったままの 11 冊 | どれも終了コード 0 | I1 |
| `print` を基にする見本と `basic` を基にする見本に、はみ出す行を 1 行ずつ足す | どちらも終了コード 1 で、G09013 が出る | I2 |
| 11 冊の `preflight.toml` | `severity = "off"` は `[pdf-x]` の 1 か所 | I3 |

## 受けいれ条件

- A1: macOS の Aleph で 11 冊の見本の「組版と panini 校正を試す」を押すと、どれも入稿条件が「合格」になる。

## テスト設計

- I1 は、`adr0331_i1_…` で確かめる。11 冊を一時フォルダに作り、`ALEPH_TEST_GOLEM` の golem で `golem preflight` を動かす。
- I2 は、`adr0331_i2_…` で確かめる。縦組み文芸と論文（人文系）の本文に 200 字の `W` を 1 行足して、同じように動かす。
- I1 と I2 のテストは `#[ignore]` を付け、CI の `checks-macos` のジョブで動かす。このジョブの `scripts/run-ignored-adr-tests.sh` は、`tools.versions` に書いた golem を取得して使う。したがって、golem の版を上げる変更でも、設定のずれが見つかる。`golem_tests` への書き忘れは、[ADR 0211](0211-run-every-numbered-check-in-ci.md) I2 のテストが見つける。
- I3 は、`build_sample_files` の結果を読む単体テスト `adr0331_i3_…` で確かめる。
- A1 は手で確かめる。

## トレードオフ

「合格」は、PDF/X-4 の要件を満たすことを意味しない。
PDF/X-4 に適合させるには印刷の条件に合う ICC プロファイルが要り、それは印刷所ごとに決まる。
そのため、見本では検査から外し、そのことを注釈と仕様書に書く。

試験用の ICC プロファイルを同梱すれば、`print` のままで合格する。
しかし、実在しない印刷の条件を宣言した PDF を「合格」と示すことになるので、採らない。

論文の 6 冊で `screen` を基にすれば `[pdf-x]` の表は要らないが、同梱の v0.1.0-rc4 が受け付けないので、採らない。
11 冊すべてで `basic` を基にすれば、設定は一つで済む。
しかし、塗り足しや断裁の危険域の検査が外れ、印刷する本の入稿条件を示す見本にならないので、5 冊は `print` を基にする。
論文は PDF のまま提出することが多いと考え（推測）、塗り足しなどの印刷の条件を課さない。

ユーザーが設定で選んだ golem は、I1 の対象ではない。
G09113 を誤検出する開発中の golem を選ぶと、`print` を基にする 5 冊は不合格になる。

## 参考文献

- [ADR 0211](0211-run-every-numbered-check-in-ci.md)
- [ADR 0247](0247-publication-library.md)
- [ADR 0326](0326-give-sample-books-a-body-font-and-show-trial-errors.md)
- [tett23/golem root ADR 0767](https://github.com/tett23/golem/blob/2f7396a4fbff15a5553e3cb199cd443f62927937/docs/adr/0767-map-cff-cids-through-charset-in-preflight.md)
