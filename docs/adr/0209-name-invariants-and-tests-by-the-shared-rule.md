# ADR 0209: 不変条件の番号とテストの名前を共通の決まりの形にそろえる

Status: accepted

## 文脈

メンテナーの全リポジトリの決まりは、不変条件と受けいれ条件の番号と、それを確かめるテストの名前の形を定める ([tett23/dotfiles ADR 0124](https://github.com/tett23/dotfiles/blob/main/docs/adr/0124-invariant-and-test-naming.md))。
不変条件は `I1`、受けいれ条件は `A1` と番号を付ける。
テストの名前は、文字列なら `ADR 0124 I1: …`、識別子なら `adr0124_i1_…` で始める。
決まりは、各リポジトリで一度だけ、今ある ADR の番号とテストの名前をこの形に書き換えることも求める。

2026-12-08 の ADR 違反の監査 ([docs/audits/2026-12-08-conformance-audit.md](../audits/2026-12-08-conformance-audit.md)) は、Aleph がこの書き換えを済ませていないことを指摘した (指摘 7 から 11)。
[ADR 0065](0065-tree-create-and-convert.md) から 0075 の不変条件は `1.` の形で番号を付けている。
テストの名前には、`ADR 0073 invariant 2: …`、`Aleph ADR 0136 I1: …`、`ADR 0081: …` など、決まりの形でないものが残っている。
名前の形がそろっていないと、監査は番号からテストを引けず、不変条件にテストがあるかを機械で確かめられない。

Aleph のリポジトリの文書には、この決まりが書かれていない (`rg -ln "dotfiles ADR 0124" docs CONTRIBUTING.md CLAUDE.md` は 0 件)。
この ADR は、決まりを Aleph に入れ、今ある ADR とテストの名前を一度だけ書き換える。

## 調査した事項

確かめたのは、コミット [626bca1](https://github.com/tett23/aleph/tree/626bca1) である。
数は、`app`、`src-tauri/src`、`canvas-engine/src`、`scripts`、`bench` を `rg -n --pcre2 <式> | wc -l` で数えた行の数である。

| 形 | 式 | 行の数 |
| --- | --- | --- |
| `ADR 0065` から `ADR 0075` の `invariant N` の形 | `ADR 00(6[5-9]\|7[0-5]) invariants? [0-9]` | 49 |
| `0072 conditions N` の形 | `0072 conditions` | 3 |
| `Aleph ADR` の修飾子 (テストのほかの注釈も含む) | `Aleph ADR [0-9]{4}` | 57 |
| 番号の無い文字列の名前 `ADR NNNN: …` | `(test\|it\|describe\|check)\(\s*["'\x60]ADR [0-9]{4}: ` | 73 |
| 番号の無い識別子の名前 `adrNNNN_…` (`#[test]` の関数だけ) | `fn adr[0-9]{4}_(?!(i\|a)[0-9])` の一致のうち、直前の行が `#[test]` のもの | 19 |
| 古い識別子の名前 `adr_NNNN_…` | `fn adr_[0-9]{4}_` | 11 |
| 番号が末尾の `(docs/adr/NNNN)` にある名前 | `(test\|it)\(\s*["'\x60][^"'\x60]*\(docs/adr/[0-9]{4}\)["'\x60]` | 35 |
| `ADR 0081 judging:` などの、番号の代わりに語を置く名前 | `ADR 0081 (judging\|regressions\|default model):` | 18 |
| 区切りが `/` の名前 | `ADR [0-9]{4} I[0-9]+/ADR` | 1 |
| Golem の ADR を `Golem ADR 0338 R2` と書く名前 | `Golem ADR [0-9]{4} R` | 7 |
| 番号と `: ` のあいだに語を置く名前 | `ADR [0-9]{4} [IA][0-9]+(, [IA][0-9]+)* \(\$\{` | 6 |

- [ADR 0065](0065-tree-create-and-convert.md)、[0066](0066-chapter-membership-and-export.md)、[0067](0067-tree-visibility-and-directories.md)、[0069](0069-build-log-and-reveal.md)、[0070](0070-rename-sheets-and-folders-from-tree.md)、[0072](0072-refresh-pages-on-explicit-save.md)、[0073](0073-contextual-editor-shortcuts.md)、[0074](0074-reorder-workspace-projects.md)、[0075](0075-file-character-count.md) の不変条件の節は、番号を `1.`、`2.` の形で付ける (監査の指摘 7)。
  [ADR 0068](0068-emet-repl-panel.md) と 0071 のファイルは無い。
- `invariant` の名前は、番号を `and` や範囲でつなぐものを含む (`ADR 0069 invariants 1 and 2`、[app/buildlog.test.ts:6](https://github.com/tett23/aleph/blob/626bca1/app/buildlog.test.ts#L6)、`ADR 0070 invariants 1-3`、[app/ui/tree.test.ts:7](https://github.com/tett23/aleph/blob/626bca1/app/ui/tree.test.ts#L7)、`0072 conditions 1–5`、[app/preview/page-saves.test.ts:37](https://github.com/tett23/aleph/blob/626bca1/app/preview/page-saves.test.ts#L37))。
- 確かめのページは、テストの名前を `check(条件, "ADR 0169 I5: …")` の第二引数に書く ([app/fixtures/catalog-specimen.ts:331](https://github.com/tett23/aleph/blob/626bca1/app/fixtures/catalog-specimen.ts#L331))。
  node のテストにも、`assert` の文に `"Aleph ADR 0163 A1"` と書くものがある ([app/ui/tree.test.ts:153](https://github.com/tett23/aleph/blob/626bca1/app/ui/tree.test.ts#L153))。
- [ADR 0195](0195-draw-the-canvas-gutter-in-the-canvas.md) の確かめのページは、`` `ADR 0195 I1 (${name}): …` `` のように、番号と `: ` のあいだに語を置く ([app/fixtures/canvas-gutter.ts:59](https://github.com/tett23/aleph/blob/626bca1/app/fixtures/canvas-gutter.ts#L59))。
- [ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md) I5 を名前に持つテストが二つある ([app/library-ktav.test.ts:108](https://github.com/tett23/aleph/blob/626bca1/app/library-ktav.test.ts#L108)、[app/fixtures/catalog-specimen.ts:331](https://github.com/tett23/aleph/blob/626bca1/app/fixtures/catalog-specimen.ts#L331))。
  [ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md) I5 は [ADR 0198](0198-list-font-features-and-axes-with-ktav-inspect.md) が置き換えた ([docs/adr/0198-list-font-features-and-axes-with-ktav-inspect.md:15-23](0198-list-font-features-and-axes-with-ktav-inspect.md))。
  二つのテストは、可変軸の無いフェイスで、実際のフェイスの無いスタイルを選べないことを確かめる。
  これは、[ADR 0198](0198-list-font-features-and-axes-with-ktav-inspect.md) I5 の「表の条件を満たすときだけ選べる」のうち、条件を満たさない場合に当たる。
- [ADR 0109](0109-cut-and-paste-in-the-tree.md) のテストの一つは、番号をデータから組み立てる (`` `ADR 0109 ${c.numbers}: …` ``、[app/tree-clip.test.ts:52](https://github.com/tett23/aleph/blob/626bca1/app/tree-clip.test.ts#L52))。
  データの `numbers` は `"I3"` などで、組み立てた名前は決まりの形になる。

## 実装すること

### 決まりを Aleph に入れる

CONTRIBUTING.md の ADR の節に、不変条件と受けいれ条件の番号とテストの名前の決まりを書く。
中身は [tett23/dotfiles ADR 0124](https://github.com/tett23/dotfiles/blob/main/docs/adr/0124-invariant-and-test-naming.md) の「番号」「不変条件の節の形」「テストの名前」のとおりとし、Aleph はモノレポでないので修飾子を付けないことを添える。
同じコミットで CONTRIBUTING.ja.md も訳し直す。

### 今ある ADR の番号を書き換える

[ADR 0065](0065-tree-create-and-convert.md)、[0066](0066-chapter-membership-and-export.md)、[0067](0067-tree-visibility-and-directories.md)、[0069](0069-build-log-and-reveal.md)、[0070](0070-rename-sheets-and-folders-from-tree.md)、[0072](0072-refresh-pages-on-explicit-save.md)、[0073](0073-contextual-editor-shortcuts.md)、[0074](0074-reorder-workspace-projects.md)、[0075](0075-file-character-count.md) の不変条件の節の `1.`、`2.` を、`- I1:`、`- I2:` に書き換える。
受けいれ条件に番号の無い一覧があれば、同じく `A1` の形にする。
書き換えるのは番号だけで、不変条件の中身、境界の表、ほかの節は変えない。

この書き換えは、書き換えだけの一つのコミットにする。
pre-commit hook は `ADR_GUARD_ALLOW="dotfiles ADR 0124"` で、CI はコミットのメッセージのトレーラー `ADR-Guard-Allow: dotfiles ADR 0124` で許す。

### テストの名前を書き換える

上の表の形の名前を、次のとおり書き換える。

- `ADR NNNN invariant N` と `0072 conditions N` は、`ADR NNNN IN` にする。
  二つ以上の番号は、`and` と範囲 (`1-3`、`1–5`) を開いて、`ADR 0073 I1, I3, I5: …` の形でつなぐ。
- `Aleph ADR NNNN` は、テストの名前でも注釈でも `ADR NNNN` にする。
- 区切りが `/` や `;` のものは、`, ` にする (`ADR 0123 I1, I2: …`)。
- `adr_NNNN_N_…` は、`adrNNNN_iN_…` にする。
- 番号と `: ` のあいだに語を置くもの (`` `ADR 0195 I1 (${name}): …` ``) は、語を `: ` の後に移す (`` `ADR 0195 I1: (${name}) …` ``)。
- 番号が末尾の `(docs/adr/NNNN)` にあるもの、番号の代わりに語を置くもの、番号の無いものは、テストの中身を読んで、確かめている不変条件か受けいれ条件の番号を決め、名前の頭に置く。
- 番号を決められないテスト (不変条件でも受けいれ条件でもない性質を確かめるもの) は、名前から ADR の番号を外し、テストの直前の注釈に `ADR NNNN` を書く。
- 置き換えられた不変条件の番号を名前に持つテストは、置き換えた側の ADR の番号に付け直す。
  [ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md) I5 の二つのテストは、中身を変えずに `ADR 0198 I5: …` にする。

番号を決められず、注釈に移すか付け直すかも決められないテストは書き換えず、`scripts/check-test-names.allow` に `ファイル:名前` の形で一行ずつ書く。
同じ一覧をプルリクエストに書き、指示者に示す。

### 名前の形を CI で確かめる

`scripts/check-test-names.sh` を足し、CI の `app` ジョブで動かす。
スクリプトは、次の二つを拾う。

- テストのファイル (`*.test.ts`、`*.test.mjs`) と確かめのページ (`app/fixtures/` の `.ts` と `.mjs`) の文字列のリテラルのうち、`ADR` と四桁の数を含むもの。`test` や `check` の引数に限らず、`assert` の文も含む。
- Rust の `#[test]` の関数の名前のうち、`adr` と四桁の数を含むもの。

拾ったものが次のどちらかの形で始まらなければ、ファイルと行を出して失敗する。

- 文字列: `^(ADR [0-9]{4} [IA][0-9]+(, [IA][0-9]+)*)(, ADR [0-9]{4} [IA][0-9]+(, [IA][0-9]+)*)*: `
- 識別子: `^adr[0-9]{4}(_[ia][0-9]+)+(_adr[0-9]{4}(_[ia][0-9]+)+)*_`

`Golem ADR NNNN` で始まるもの (Golem の ADR を指す名前) は、検査から外す。
`Aleph ADR NNNN` は Aleph 自身の ADR なので、外さない。
番号の位置に `${…}` を置くテンプレート文字列 (`` `ADR 0109 ${c.numbers}: …` ``) は、検査から外す。
`scripts/check-test-names.allow` に書いたものも、検査から外す。

## 実装しないこと

- [ADR 0065](0065-tree-create-and-convert.md) から 0075 の境界の表に「不変条件」の列を足すこと。
  決まりの書き換えは番号とテストの名前に限られ、表の形は中身の一部である。
- ほかのリポジトリの ADR の番号の形 (Golem の `R2` など) を変えること。
- テストの中身を変えること。
- 番号の無いテストに、確かめていない不変条件の番号を付けること。

## 不変条件

- I1: [ADR 0065](0065-tree-create-and-convert.md)、[0066](0066-chapter-membership-and-export.md)、[0067](0067-tree-visibility-and-directories.md)、[0069](0069-build-log-and-reveal.md)、[0070](0070-rename-sheets-and-folders-from-tree.md)、[0072](0072-refresh-pages-on-explicit-save.md)、[0073](0073-contextual-editor-shortcuts.md)、[0074](0074-reorder-workspace-projects.md)、[0075](0075-file-character-count.md) の不変条件の節の各項目は、`I` と数で番号が付いている。
- I2: `scripts/check-test-names.sh` は、ADR と四桁の数を含むテストの名前が決まりの形でないとき、そのファイルと行を出して 0 でない終了コードで終わる。
- I3: `scripts/check-test-names.sh` は、決まりの形の名前、`Golem ADR` の名前、番号の位置に `${…}` を置く名前、許しの一覧に書いた名前、ADR を含まない名前だけのとき、終了コード 0 で終わる。
- I4: リポジトリのテストの名前に対して、`scripts/check-test-names.sh` は終了コード 0 で終わる。
- I5: 置き換えられた不変条件の番号 ([ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md) I5) を、文字列の `ADR 0169 I5` か識別子の `adr0169_i5` の形で名前に持つテストは無い。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| テストの無い空のディレクトリ | 終了コード 0 | I3 |
| `test("ADR 0124 I1: x")` | 終了コード 0 | I3 |
| `test("ADR 0122 I1, ADR 0124 I2, I3: x")` | 終了コード 0 | I3 |
| `fn adr0124_i1_x()` | 終了コード 0 | I3 |
| `test("Golem ADR 0338 R2: x")` | 終了コード 0 | I3 |
| `` test(`ADR 0109 ${c.numbers}: x`) `` | 終了コード 0 | I3 |
| `` check(c, `ADR 0195 I1: (${name}) x`) `` | 終了コード 0 | I3 |
| 許しの一覧に書いた `test("ADR 0081: x")` | 終了コード 0 | I3 |
| `` check(c, `ADR 0195 I1 (${name}): x`) `` | 失敗する | I2 |
| `check(c, "ADR 0169: x")` | 失敗する | I2 |
| `assert.ok(x, "Aleph ADR 0163 A1")` | 失敗する | I2 |
| `test("ADR 0124: x")` | 失敗し、ファイルと行を出す | I2 |
| `test("ADR 0073 invariant 2: x")` | 失敗する | I2 |
| `test("Aleph ADR 0136 I1: x")` | 失敗する | I2 |
| `test("ADR 0123 I1/ADR 0123 I2: x")` | 失敗する | I2 |
| `test("x (docs/adr/0019)")` | 失敗する | I2 |
| `fn adr_0070_1_x()` | 失敗する | I2 |
| `fn adr0081_x()` | 失敗する | I2 |
| リポジトリの今のテスト | 終了コード 0 | I4 |
| リポジトリのテストと確かめのページ | `ADR 0169 I5` と `adr0169_i5` が 0 件 | I5 |
| [ADR 0065](0065-tree-create-and-convert.md) から 0075 の不変条件の節 | 各項目が `I` の番号を持つ | I1 |

## 受けいれ条件

なし。
どの性質も自動のテストで確かめる。

## テスト設計

I1 は、[ADR 0065](0065-tree-create-and-convert.md) から 0075 の不変条件の節を読み、各項目が `- I<数>:` で始まることを確かめる node のテストで確かめる。
I2 と I3 は、境界の表の行ごとに一時のディレクトリにテストのファイルを置き、`scripts/check-test-names.sh` を動かす node のテストで確かめる。
I4 は、スクリプトをリポジトリに対して動かし、終了コードが 0 であることを確かめる node のテストで確かめる。
I5 は、`app`、`src-tauri/src`、`canvas-engine/src` のテストと確かめのページに `ADR 0169 I5` と `adr0169_i5` が無いことを確かめる node のテストで確かめる。
どちらのテストも、CI の `app` ジョブの node のテストとして動く。
テストの名前は `ADR 0209 I1: …` の形にする。

## トレードオフ

- 番号の無い 100 件ほどのテストを一件ずつ読むので、書き換えに時間がかかる。
  しかし、読まずに機械的に番号を付けると、確かめていない不変条件にテストがあるように見え、監査の意味が無くなる。
- 名前の検査は正規表現で行うので、テストの名前を変数に入れて渡す書き方は拾えない。
  今のリポジトリにある形は、番号の位置に `${…}` を置くテンプレート文字列の一件だけで、検査から外しても困らない。

## 参考文献

- [docs/audits/2026-12-08-conformance-audit.md](../audits/2026-12-08-conformance-audit.md)
- [tett23/dotfiles ADR 0124: ADR の不変条件と受けいれ条件の番号と、テストの名前の付け方をそろえる](https://github.com/tett23/dotfiles/blob/main/docs/adr/0124-invariant-and-test-naming.md)
- [ADR 0169: ライブラリのフォント見本で OpenType の機能と可変軸を試せるようにする](0169-organize-the-font-specimen-and-expose-type-controls.md)
- [ADR 0198: フォント見本の機能と可変軸の一覧を ktav font inspect で読む](0198-list-font-features-and-axes-with-ktav-inspect.md)
