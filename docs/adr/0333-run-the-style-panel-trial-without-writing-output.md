# ADR 0333: スタイルパネルの試し組みは、成果物を書かずに診断だけを受け取る

Status: accepted-pending

## 文脈

スタイルパネルの試し組みは、保存前の `style.toml` と原稿を golem に組ませ、あふれなどの診断をパネルに出す機能である（[ADR 0254](0254-style-panel.md)）。
今の試し組みは、フォントの検査を通らずに、プロジェクトの `build/pdf/` に PDF を書く。
そのため、検査を通った PDF が、保存前の内容を組んだ検査なしの PDF に置き換わる。
この ADR は、試し組みが成果物を書かないようにする。

## 調査した事項

Aleph は [079ea46](https://github.com/tett23/aleph/tree/079ea463b8b56536304012a09c9dc879ff11d2be)、golem は [c2393f8](https://github.com/tett23/golem/tree/c2393f8905d617cc15f494fb10f4fed37f138549) のコードを読んだ。

### 試し組みは、決めた例外ではないこと

- [ADR 0178](0178-check-font-licenses-and-digests-before-output.md) は、「プレビューの処理も、PDF や HTML の出力ファイルを生成するときは同じ検査を通す」と決めた。例外に挙げたのは、既存のファイルを開く操作である。
- [ADR 0179](0179-confirm-output-permission-for-one-font-edition.md) は、出力のたびに [ADR 0178](0178-check-font-licenses-and-digests-before-output.md) の照合を行うと決め、試し組みに触れていない。
- [ADR 0254](0254-style-panel.md) は、`--snapshot-stdin` で試し組みをすると決めたが、出力の置き場にもフォントの検査にも触れていない。
- 仕様書は、試し組みが `build/` に書くことを、ほかのビルドと順に走らせる理由として書いている（[specifications.md:1790](https://github.com/tett23/aleph/blob/079ea463b8b56536304012a09c9dc879ff11d2be/docs/specifications.md?plain=1#L1790)）。検査を省く理由は書いていない。

### Aleph の経路

- `tool_input` は、引数を許可表と照らした後、`font_output::build` を通さずに golem を動かす（[lib.rs:3641-3657](https://github.com/tett23/aleph/blob/079ea463b8b56536304012a09c9dc879ff11d2be/src-tauri/src/lib.rs#L3641-L3657)）。
- 許可表は `--snapshot-stdin` の無い `build` も通すので、`tool_input` に `build --target pdf` を渡しても検査を通らない。
- パネルは、試し組みの終了コードと標準エラー出力だけを読み、PDF を開かない（[style-panel-model.ts:103-136](https://github.com/tett23/aleph/blob/079ea463b8b56536304012a09c9dc879ff11d2be/app/style-panel-model.ts#L103-L136)）。

### golem の振る舞い

手元の `golem 0.1.0-rc4` を、小さなプロジェクトで動かした。

- `--profile prod` で PDF を作った後に、パネルと同じ引数で試し組みをすると、`build/pdf/` の PDF の SHA-256 が変わった。
- `--snapshot-stdin` に `--font-approval --staging-dir` を足すと、計画を出さず、許可を待たず、作業先ではなく `build/pdf/` に書いて、終了コード 0 で終わった。
- `--snapshot-stdin` に `--check-font-licenses` と、必ず失敗する ktav を足しても、`build/pdf/` に書いて終了コード 0 で終わった。
- この二つの原因は、`--snapshot-stdin` の分岐がフォントの検査の指定を見ないことである（[Main.hs:524](https://github.com/tett23/golem/blob/c2393f8905d617cc15f494fb10f4fed37f138549/modules/golem-cli/app/Main.hs#L524)）。
- `--snapshot-stdin` は標準入力を終わりまで読む（[Main.hs:1028-1038](https://github.com/tett23/golem/blob/c2393f8905d617cc15f494fb10f4fed37f138549/modules/golem-cli/app/Main.hs#L1028-L1038)）。`--font-approval` は、同じ標準入力から許可を 1 行読む。今の形のままでは、二つを同時に使えない。
- golem には、PDF をファイルに書かずメモリの上で組む経路がある（[Driver.hs:2205](https://github.com/tett23/golem/blob/c2393f8905d617cc15f494fb10f4fed37f138549/modules/golem-driver/src/Golem/Driver.hs#L2205)）。この経路を使う `golem preflight` は、`build/` を作らなかった。
- 知らないオプション `--no-output` を渡すと、何も書かずに終了コード 2 で終わり、「未知のオプションです: --no-output」と出した。

## 案の比較

| 案 | 判断 |
| --- | --- |
| (a) golem に、成果物を書かない試し組みを足す | 採る |
| (b) golem で `--snapshot-stdin` と `--font-approval` を一緒に使えるようにし、試し組みも `font_output::build` に通す | 採らない |
| (c) 試し組みを検査の例外と決め、今のまま `build/` に書く | 採らない |
| (d) Aleph がプロジェクトを一時フォルダに写し、そこで試し組みをする | 採らない |

(a) では成果物ができないので、[ADR 0178](0178-check-font-licenses-and-digests-before-output.md) の検査の対象が生じない。
パネルが使うのは診断だけなので、失うものも無い。

(b) は、誰も見ない PDF のために、標準入力の取り決めを変え、編集のたびに ktav を動かすことになる。
フォントの許可が済んでいない本では試し組みが止まり、禁則やフレームの編集も適用できなくなる。

(c) は、検査なしの PDF が配布用の場所に残る。
(d) は golem を変えずに済むが、編集のたびに画像とフォントを含む本の全体を写すことになる。

## 実装すること

### golem の側

golem の新しい ADR（golem root ADR 0776、提案中）で、次のことを決める。

- `golem build --snapshot-stdin` に `--no-output` を足す。`build/` の下に何も書かず、消しもしない。診断と終了コードは、`--no-output` の無い試し組みと同じにする。ただし、書く先の状態だけで決まる診断（G08013、G08104、G08136）と、書き込みの失敗は出さない。
- `--snapshot-stdin` の無い `--no-output` は、終了コード 2 で拒む。
- `--snapshot-stdin` と、`--font-approval`、`--staging-dir`、`--check-font-licenses` のどれかの組は、終了コード 2 で拒む。今は黙って無視している。
- `manifest.toml` に `check = "ktav"` のある本では、`--no-output` の無い試し組みを終了コード 1 で止め、`--no-output` のある試し組みは ktav を呼ばずに組む。

### Aleph の側

- パネルの試し組みの引数に `--no-output` を足す。
- `tool_input` は、`golem build` を `--snapshot-stdin` と `--no-output` の両方があるときだけ通す。許可表の `build` に `--no-output` を足し、`tool` は今と同じく `--snapshot-stdin` を拒み、`--no-output` も拒む。
- `--no-output` を知らない golem には、試し組みに対応しないという今の理由の文を出し、「適用」を押せないままにする。文には、`--no-output` を決めた golem の ADR の番号を挙げる。引数を減らして動かしなおすことはしない。
- 試し組みをほかのビルドと順に走らせることは変えない。成果物の取り合いは無くなるが、同時に走る組版を増やさないためである。
- `docs/specifications.md` のスタイルパネルの節を直し、試し組みが成果物を書かないことと、要る golem の版を書く。

### 実装の順

golem の変更を先に出す。
golem だけを先に新しくすると、`check = "ktav"` の本では、`--no-output` を付けない今のパネルの試し組みが止まる。そのため、同梱の golem の版を上げるのは、この ADR の実装と同じリリースにする。
この ADR は `font_output` を変えないので、[ADR 0330](0330-build-output-previews-in-a-folder-rust-chooses.md) と [ADR 0332](0332-publish-named-pdfs-after-their-font-check.md) のどちらの前でも後でも実装できる。

## 実装しないこと

- 試し組みの版面をパネルかページプレビューに出すこと。出すときは、フォントの検査を通す経路を別の ADR で決める。
- 本文とページのプレビューの経路を変えること。
- 過去の試し組みが `build/pdf/` に残した PDF を探して消すこと。

## CLI の呼び出しとヘルプ

```console
$ golem build --target pdf --profile dev --format json --snapshot-stdin --no-output < draft.json
```

golem の `golem build --help` には次の行を足す。

```text
  --no-output              成果物を書かずに診断だけを出す（--snapshot-stdin と使う）
```

## 不変条件

- I1: 試し組みの前後で、成功と失敗のどちらでも、プロジェクトの `build/` のファイルの一覧とバイト列は同じである。
- I2: `tool_input` は、`--snapshot-stdin` か `--no-output` が欠けた `golem build` では golem を起動しない。
- I3: `check = "ktav"` の無い、`build/pdf/` に書ける本では、同じ入力の試し組みの診断と終了コードは、`--no-output` の有無で変わらない。
- I4: golem が `--no-output` を知らなければ、パネルは理由を出し、変更の適用を許さない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `build/` が無いプロジェクト | 診断が出て、`build/` は無いまま | I1 |
| `prod` で作った `build/pdf/` がある | 同じバイト列で残る | I1 |
| 下書きの `style.toml` が TOML として読めない | エラーを出し、`build/pdf/` は残る | I1, I3 |
| フレームのあふれ（G07139）が一つある | `--no-output` の有無で同じ診断を出す | I3 |
| 診断が無い | どちらも `[]` と終了コード 0 | I3 |
| `tool_input` に `build --target pdf` | 拒む | I2 |
| `tool_input` に `build … --snapshot-stdin` だけ | 拒む | I2 |
| 終了コード 2 と「未知のオプションです: --no-output」 | 理由を出し、「適用」を押せない | I4 |

## 受けいれ条件

- A1: `--no-output` のある golem で、許可の済んでいないフォントを使う本の `style.toml` をパネルで変えると、試し組みの診断が出て、`build/` の全ファイルの SHA-256 は変わらない。

## テスト設計

- I1 と I3 は、`ALEPH_TEST_GOLEM` の golem を使う Rust のテストで、表の行ごとに `build/` と診断を比べる（`adr0333_i1_…`、`adr0333_i3_…`）。golem の側にも、同じ二つの性質のテストを置く。
- I2 は、`tool_input` の引数の検査を関数に分け、`guard.rs` のテストで表の行を確かめる。`--snapshot-stdin` だけの `build` を許す今のテストの行は、拒むほうに移す。
- I4 は、`app/style-panel-model.test.ts` に `--no-output` を知らない golem の答えを足して確かめる。
- A1 は macOS の Aleph で手で確かめる。パネルで変える前と後に `find build -type f -exec shasum -a 256 {} +` の結果を比べる。

## トレードオフ

- `--no-output` の無い golem では、今は動く試し組みが止まる。検査なしの PDF を成果物の場所に書き続けるより、版を上げてもらうほうを選ぶ。
- 許可の済んでいないフォントでも、試し組みの診断は出る。そのフォントを含むファイルはできず、実際のビルドは今と同じく検査で止まる。

## 参考文献

- [ADR 0203](0203-check-every-argument-of-golem-and-shem.md)
- [tett23/golem ADR 0591](https://github.com/tett23/golem/blob/c2393f8905d617cc15f494fb10f4fed37f138549/docs/adr/0591-build-with-externally-approved-font-inputs.md)
- [tett23/golem ADR 0674](https://github.com/tett23/golem/blob/c2393f8905d617cc15f494fb10f4fed37f138549/docs/adr/0674-frame-overflow-severity.md)
- [tett23/golem ADR 0675](https://github.com/tett23/golem/blob/c2393f8905d617cc15f494fb10f4fed37f138549/docs/adr/0675-custom-kinsoku.md)
