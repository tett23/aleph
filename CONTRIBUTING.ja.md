# aleph への貢献

[English](CONTRIBUTING.md)

英語版が正です。
CONTRIBUTING.ja.md はその機械翻訳です。

## 開発環境

[adr-guard](https://github.com/tett23/adr-guard) v0.14.0 以降を入れ、clone したあとに git の hook を有効にします。
この設定はリポジトリに保存されないので、clone ごとに実行します。

```sh
cargo install --git https://github.com/tett23/adr-guard --tag v0.14.0
git config core.hooksPath .githooks
```

アプリケーションのツールチェーン（Rust、Node.js、Tauri）は ADR で決めます。

## 変更の進め方

1. ステータスの行を `Status: proposed` にして ADR を書き、レビューを受けます。レビューの前に ADR をコミットしません。
2. レビューで認められたら、ADR を `Status: proposed` のままコミットします。次のコミットで、実装の要る ADR はステータスを `accepted-pending` に、実装の要らない ADR は `accepted` にします。
3. ADR のテスト設計のテストを書き、失敗することを確かめます。
4. 変更を実装し、テストを通します。実装で、ADR のステータスを `accepted-pending` から `accepted` に変えます。ただし、手で確かめる受けいれ条件の結果をまだ記録していない ADR は変えません（[ADR](#adr) を参照）。
5. 同じプルリクエストで docs/specifications.md を更新します。README には仕様書が扱う内容を繰り返しません。README は、それ自身の内容（短い説明、開発の段階、Aleph の動かし方、開発の手順）が変わったときだけ更新します（[ADR 0272](docs/adr/0272-keep-the-specification-out-of-the-readme.md)）。
6. ブランチを push し、プルリクエストを開きます。
7. CI が通ったら、マージコミット（`--no-ff`）で `main` にマージします。

誤字の修正と、仕様を変えない文書の修正には ADR は要りません。

## ADR

- ADR は `docs/adr/` に置き、`0001-scope-and-formats.md` のように連番と読める kebab-case の名前を付けます。
- ADR は、`Status:` で始まるステータスの行をちょうど一つ持ちます。値は `proposed`、`accepted-pending`、`accepted`、`superseded [...]`、`superseded-pending [...]`、`rejected`、`discarded` のいずれかです。後の ADR に決定を変えられた ADR は `superseded`（実装を待つ ADR なら `superseded-pending`）にし、`Status: superseded [{"part":"...","by":["docs/adr/...md"]}]` のように、変わった部分と後の ADR のパスを JSON で書きます。pre-commit hook と CI はステータスの遷移を検査します。
- 人が手で確かめる受けいれ条件を持つ ADR は、実装を終えていても、その確かめの結果をすべて記録するまで `accepted-pending` のままにします。結果をプルリクエストか `docs/audits/` に記録する変更で、ステータスを `accepted` にします（[ADR 0212](docs/adr/0212-complete-manual-acceptance-procedures-and-section-shapes.md)）。
- コミット済みの ADR は、ステータスの行とリンクを除いて変えません。adr-guard が pre-commit hook と CI でこれを強制します。決定を変えるときは、古い ADR を置きかえる新しい ADR を書きます。
- 同じディレクトリの二つの ADR が同じ番号を持つことはありません。CI が `adr-guard check-numbers` でこれを検査し、`adr-guard renumber` で重複を直せます。
- ADR を破棄するときは、ステータスを `discarded` にし、理由を docs/specifications.md に書きます。
- ADR からソースコードを参照するときは、コミットのハッシュを含む GitHub の URL で書きます。`main` は rebase しないので、この URL は変わりません。
- ADR は、決定に使った文献を末尾に挙げます。
- ADR や文書を書いたあとは、`adr-guard links --fix` を実行して ADR の参照にリンクを付けます。
- ほかのリポジトリの ADR を参照するときは、`[tett23/adr-guard ADR 0019: ...](https://github.com/tett23/adr-guard/blob/main/docs/adr/...)` のように、リポジトリの名前と番号をまとめて GitHub へのリンクのテキストに入れます。adr-guard は `ADR NNNN` の直前の語を修飾子として読み、対象の無い修飾子付きの参照を報告します。

### 不変条件、受けいれ条件とテストの名前

ADR は不変条件と受けいれ条件に番号を付け、テストは確かめる番号を名前に書きます。決まりは、メンテナーの全リポジトリが共有するものです ([tett23/dotfiles ADR 0124](https://github.com/tett23/dotfiles/blob/main/docs/adr/0124-invariant-and-test-naming.md)、[ADR 0209](docs/adr/0209-name-invariants-and-tests-by-the-shared-rule.md))。
Aleph はモノレポではないので、ADR とテストの名前では `ADR` の前にモジュールの名前を置きません。

番号の決まりは次のとおりです。

- ADR は、不変条件に `I1`、`I2`、…、受けいれ条件に `A1`、`A2`、… と番号を付けます。ほかの文字 (`F5`、`S1`) は使いません。
- 番号は、ADR を最初にコミットした後は変えません。
- ほかの ADR の番号は `ADR NNNN I1` と書きます。ほかのリポジトリの ADR は、`dotfiles ADR 0124` のようにリポジトリを前に置きます。

ADR の不変条件の節は次の形にします。

- 各不変条件は、`- I1: ` の後に、テストが述語として書ける一文を置きます。
- 節の終わりに、境界の入力の表を一つ置きます。列は入力、期待、不変条件で、不変条件の列にはその入力で確かめる番号 (`I1`、`I1, I2`) を書きます。境界の入力は、空、一つ、ちょうど収まる、一つあふれる、などです。

テストは、確かめる番号を自分の名前の頭に書きます。外側のテストのまとまりが ADR を名前に持つときも省きません。

- 文字列の名前は `ADR NNNN I1: ` (受けいれ条件は `ADR NNNN A1: `) で始め、その後に確かめることを書きます。例: `test("ADR 0124 I1: an empty input returns empty", …)`。`app/fixtures/` の確かめのページも、確かめの名前を同じ形にします。
- Rust の `#[test]` の関数など識別子の名前は、`adrNNNN_i1_…` (`adrNNNN_a1_…`) とします。例: `adr0124_i1_empty_input_returns_empty`。
- 一つの ADR の複数の番号は、文字列では `, `、識別子では `_` でつなぎます (`ADR 0124 I1, I2: …`、`adr0124_i1_i2_…`)。二つの ADR の番号は、`ADR 0122 I1, ADR 0124 I2: …`、`adr0122_i1_adr0124_i2_…` と書きます。
- 後の ADR が前の ADR の不変条件を変えたときは、変えた不変条件のテストを、後の ADR とその番号で名付けます。
- コマンドで確かめられる受けいれ条件には、上の形の名前のテストを書きます。人の手が要るものは、ADR のテスト設計の手順に番号を書きます。
- 不変条件でも受けいれ条件でもない性質を確かめるテストは、名前に ADR の番号を書きません。代わりに、テストの直前の注釈に ADR を書きます (`// ADR 0081`)。

CI では `scripts/check-test-names.sh` が名前を確かめます。
このスクリプトは、テストのファイル (`*.test.ts`、`*.test.mjs`) と確かめのページ (`app/fixtures/`) の文字列のリテラルのうち `ADR NNNN` か `(docs/adr/NNNN)` を含むものと、Rust の `#[test]` の関数の名前のうち `adr` と四桁の数を含むものを読みます。
上の形で始まらない名前があれば失敗します。
Golem の ADR を指す `Golem ADR NNNN` で始まる名前と、番号の位置に `${…}` を置くテンプレート文字列は確かめません。
テストが試すコードに渡す入力など、名前でない文字列は、`scripts/check-test-names.allow` に `ファイル:文字列` の形で書きます。

## 言語

- コミットメッセージ、リリースノート、CHANGELOG は英語で書きます。
- ADR と docs/specifications.md は日本語で書きます。
- README.md と CONTRIBUTING.md は英語で書き、英語版を正とします。README.ja.md と CONTRIBUTING.ja.md はその機械翻訳です。英語版を変えるコミットは、同じコミットで翻訳も更新します。
- commit-msg hook と CI がこれを検査します。リンクの修正など、翻訳に影響しない変更では、コミットメッセージの最後の段落に `Translation-Unchanged: <理由>` のトレーラーを付けます。

## コード

- Rust では関数型のスタイルを優先します。
- TypeScript ではクラスを使いません。
- ライセンスに問題がなくここで書けるもののために、依存を足しません。ここで書き、本家と同じくらい厚いテストを付けます。
- コミットするスクリプトは、Linux の GNU 版の道具だけでなく、macOS の BSD 版の道具でも動くようにします。
- 不安定なテストを通るまで再実行しません。原因を見つけて直します。

## Git

- `main` を rebase しません。ブランチはマージされるまで rebase してかまいません。
- `--no-ff` でマージします。
- `v` で始まるタグはリリースです。`v0.1.0-rc1` のようなタグはプレリリースです。
- リリースノートは GitHub Releases に、追加、変更、削除、修正に分けて書きます。各変更には、そのプルリクエストと ADR を添え、ADR へのリンクは絶対リンクにします。
