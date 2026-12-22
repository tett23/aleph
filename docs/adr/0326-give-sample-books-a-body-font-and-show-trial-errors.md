# ADR 0326: 見本の本に本文のフォントを書き、試しの失敗の理由を出す

Status: accepted-pending

## 文脈

ライブラリの「見本の本」は、用途ごとの見本のプロジェクトを作り、「見本を開く」と「組版と panini 校正を試す」を置く（[ADR 0247](0247-publication-library.md)、[ADR 0322](0322-rename-the-purpose-category-to-sample-books.md)）。
しかし、見本の `style.toml` には本文のフォントが無く、golem は本文のフォントが無いと G08007 で止まるので、見本の本は今の golem では組めない。
さらに、試しの画面は失敗の理由を出さず、組めなかったときにも入稿条件を「合格」と出す。
この ADR は、見本の本を組めるようにし、試しの失敗の理由と入稿条件を正しく出すと決める。

## 調査した事項

Aleph の `origin/main`（`9c02f2a`）のコードで、次のことを確かめた。

- 見本は `src-tauri/src/publication_library.rs` の `SAMPLES`（240-373 行）の 11 冊である。
- 見本の `style.toml` は `[page]`、`[page.grid]`、`[masters.body]` を書き、`[fonts.body]` を書かない（`src-tauri/src/publication_library.rs:420-423`）。
- `execute_trial` は `run_build` と `run_panini` の `Err` の文を捨て、`build_ok` などの真偽だけを `TrialResult` に入れる（`src-tauri/src/publication_library.rs:751-780`）。
- `run_preflight` は `preflight.toml` があるかだけを返す（`src-tauri/src/lib.rs:567-569`）。
  そのため、組めなかったときにも入稿条件は「合格」になる（コードから読んだこと）。

次のことは、2026-12-22 に GUI と端末で確かめた。

- Aleph main 9c02f2a から作った検証用のアプリで、縦組み文芸の「組版と panini 校正を試す」を押すと、結果は「組版・校正の結果: 失敗」と「入稿条件 (preflight): 合格」だけで、理由は出なかった。
- 作られた試しのフォルダ（`$TMPDIR/aleph-publication-trials/tategumi-bungei-…`）で `golem build` を動かすと、golem main 3d5f4ddd1 でも、Aleph 1.0.0-rc7 の同梱の golem でも、`style.toml:1:1: error[G08007]: style.toml に本文のフォントがありません。[fonts.body] を書いてください` で終わった。
  したがって、この問題は `~/.local/bin` の golem に限らない。

## 実装すること

- 見本の本の `style.toml` に `[fonts.body]` を書く。フォントは Noto Serif JP Regular (SIL Open Font License 1.1) とし、フォントのファイルとライセンスの文を `src-tauri/resources/` に入れて Aleph に同梱する。見本のプロジェクトを作るときは、両方をその `fonts/` に写す。
- `execute_trial` は、組版と panini 校正の失敗の文を `TrialResult` に持ち、画面は何が起きたかと次にすること（[ADR 0189](0189-say-what-to-do-next-in-error-messages.md)）を出す。
- 入稿条件は、`preflight.toml` があるかではなく、`golem preflight` の結果で決める。組めなかったときは「未実行」と出す。

## 実装しないこと

- 見本の本の種類、用途、本文を変えること。
- golem の G08007 の判定を変えること。

## 不変条件

- I1: `SAMPLES` の 11 冊の見本の本は、どれも Aleph の使う golem で `golem build` が 0 で終わる。
- I2: 試しが失敗したとき、画面に失敗した段（組版または panini 校正）とその文が出る。
- I3: 組版が失敗したとき、入稿条件を「合格」と出さない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 縦組み文芸の「組版と panini 校正を試す」 | 組めて、panini の指摘か指摘ゼロが出る | I1 |
| golem が G08007 で止まる見本 | 「組版」の失敗と golem の文が出る | I2 |
| 組めなかった試し | 入稿条件は「未実行」 | I3 |

## 受けいれ条件

- A1: macOS の Aleph で 11 冊の見本の「組版と panini 校正を試す」を押し、どれも失敗にならないことを確かめる。

## テスト設計

- I1 は、`SAMPLES` から作った各見本を一時フォルダに置き、CI の golem で `golem build` を動かす結合テストで確かめる。
- I2 と I3 は、失敗する `TrialRunner` の偽物を渡す `execute_trial` の単体テストで確かめる。
- A1 は手で確かめる。

## トレードオフ

フォントは、ktav のカタログから取得せずに、Aleph に同梱する。
同梱すれば、オフラインでも見本を組め、結合テストもネットワークに依らない。
その代わりに、Aleph の配布物はフォントの分だけ、約 6.2 MB 大きくなる。
この増分は、同梱済みの `shem.wasm` の約 104 MB に比べて小さい。
見本のプロジェクトも、フォントを写す分だけ、一つにつき約 6.2 MB 大きくなる。

ktav から取得する案は、配布物を大きくしないが、見本を組む前にネットワークからの取得が要るので採らない。

## 参考文献

- [ADR 0189](0189-say-what-to-do-next-in-error-messages.md)
- [ADR 0247](0247-publication-library.md)
- [ADR 0322](0322-rename-the-purpose-category-to-sample-books.md)
