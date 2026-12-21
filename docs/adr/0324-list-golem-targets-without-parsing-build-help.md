# ADR 0324: 出力形式のプレビューは golem の対応ターゲットをヘルプの文字列から読まない

Status: accepted-pending

## 文脈

出力形式のプレビューは、golem が作れるターゲットを `golem build --help` の出力から読む。
しかし、golem はヘルプの `--target` の行の形を変え、Aleph はどの形式も golem で出力できないと判断するようになった。
ヘルプの文は人が読むためのもので、golem の ADR はその文の形を約束していない。
文の形が変わるたびに Aleph の機能が黙って止まるのは、機械が読む契約を人が読む文に置いているためである。
この ADR は、対応ターゲットを機械が読むための golem の出力から得ると決める。

## 調査した事項

Aleph の `origin/main`（`9c02f2a`）と golem のリポジトリで、次のことを確かめた。

- `discoverGolem` は `golem build --help` と `golem --version` を走らせ、ヘルプの出力を `parseGolemTargets` に渡す（`app/preview/publication-view.ts:120-124`）。
- `parseGolemTargets` は、大文字と小文字を区別しない正規表現 `/--target\s+([a-z0-9|,-]+)/i` で `--target` の直後の語を取り、縦棒で分ける（`app/preview/publication.ts:164-173`）。
- `formatCliTarget` は、9 形式それぞれの候補のターゲット（`pdf`、`pdf-screen`、`epub-201`、`epub-30`、`epub`、`pptx`、`markdown`）が集合にあるときだけターゲットを返し、無ければ `null` を返す（`app/preview/publication.ts:141-161`）。
  ターゲットが無い形式には「この Golem では出力できません」を出す（`app/preview/publication.ts:193`）。
- golem は [golem root ADR 0689](https://github.com/tett23/golem/blob/main/docs/adr/0689-build-multiple-named-pdf-outputs.md) の実装（コミット `9a9c803a8`、2026-12-14）で、`--target` の metavar を `html|epub|text|pdf|pdf-screen` から `TARGET` に変えた（`git show 9a9c803a8 -- modules/golem-cli/app/Main.hs`）。
  そのため、`parseGolemTargets` は `TARGET` の一語だけの集合を返し、`formatCliTarget` はどの形式にも `null` を返す（コードから読んだこと）。
- golem の `501087e3f` の `modules/golem-cli/app` には、対応ターゲットを一覧で出すコマンドやオプションは無い（`git grep list-targets`）。

次のことは、GUI で一度ずつ確かめた。

- 2026-12-22 に golem main 501087e3f（`golem 0.1.0-rc4`）を `~/.local/bin/golem` に入れ、Aleph main 9c02f2a から作った検証用のアプリで monet-catalog を開くと、PDF/X-4 の出力情報は「Golem: golem」「PDF/X-4: 宣言 unavailable」となった。
- Aleph 1.0.0-rc7 が同梱する golem の `build --help` も `--target TARGET` を出すので、同梱のままでも同じことが起きる。

## 実装すること

- 対応ターゲットを、機械が読むための golem の出力から得る。golem に一覧を出すコマンドは今は無いので、golem に ADR を起こしてから使う（候補：`golem build --list-targets --format json`）。
- 一覧を得られないときは、形式ごとに「この Golem では出力できません」を出すのではなく、golem の版と、一覧を得られなかった理由を出力情報に出す（[ADR 0189](0189-say-what-to-do-next-in-error-messages.md)）。
- `parseGolemTargets` とヘルプの文字列の解析を消す。

## 実装しないこと

- golem のヘルプの文を元の形に戻すこと。
- 出力形式の一覧や、形式とターゲットの対応（`formatCliTarget`）を変えること。

## 不変条件

- I1: 出力形式のプレビューは、`golem build --help` の出力を読まない。
- I2: golem の一覧が対応と返したターゲットに当たる形式には、「この Golem では出力できません」を出さない。
- I3: 一覧を得られないときは、どの形式にも「この Golem では出力できません」を出さず、golem の版と一覧を得られなかった理由を出す。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 一覧が空 | どの形式にもターゲットが無い | I2 |
| 一覧が `pdf` だけ | PDF/X-4、PDF/A-2a、PDF/UA-1 にターゲットがあり、ほかの形式には無い | I2 |
| 一覧が 7 つの候補のターゲットすべて | 9 形式すべてにターゲットがある | I2 |
| 一覧のコマンドが失敗する golem | 版と失敗の理由を出す | I1, I3 |

## 受けいれ条件

- A1: macOS の Aleph で `golemPath` を `~/.local/bin/golem`（golem main）にし、monet-catalog の出力形式で PDF/X-4 と EPUB のプレビューが出ることを確かめる。

## テスト設計

- I1 は `app/preview/publication.test.ts` で、一覧の JSON から対応ターゲットを作る関数を確かめ、ヘルプの文字列を渡す経路が無いことを確かめる。
- I2 は、表の 1 行目から 3 行目の一覧を固定した入力にして、9 形式の `generatorSupported` を確かめる。
- I3 は、一覧のコマンドが失敗した結果を入力にして、出力情報の文を確かめる。
- A1 は手で確かめる。

## トレードオフ

golem に一覧を出すコマンドを足すまで、この ADR は実装できない。
代わりに、golem のヘルプの文が変わっても Aleph の出力形式は止まらなくなる。

## 参考文献

- [golem root ADR 0689](https://github.com/tett23/golem/blob/main/docs/adr/0689-build-multiple-named-pdf-outputs.md)
- [ADR 0189](0189-say-what-to-do-next-in-error-messages.md)
