# ADR 0350: preflight は、人が求めたときだけ走らせる

Status: accepted-pending

## 文脈

Aleph は、プロジェクトのシートを初めて開いたときと、`.gm`、`.emet`、`.toml`、`.json` を保存した 2.5 秒後に、lint と preflight を続けて裏で走らせる（[ADR 0015](0015-diagnostics-and-search.md)、[ADR 0021](0021-json-files.md)）。
preflight は、入稿の前に PDF を検査する命令で、検査のために本の全体を組む。

長い本では、この preflight が保存のたびにプレビューのビルドと CPU とメモリを取り合う。
[調査](../research/2026-12-23-preview-slowness.md)では、606 ページの manual で、保存から更新までの CPU 時間の 26% を preflight が占めた。
この割合は、golem の命令を単体で測った値と、Aleph の中で測った値を組み合わせて求めたものである。
[ADR 0015](0015-diagnostics-and-search.md) も「長い原稿では遅くなりうる」とトレードオフに書いている。

一方、preflight の結果が要るのは、おもに入稿の前である。
原稿を直しているあいだ、保存のたびに検査しなおす必要は小さい。

## 調査した事項

Aleph は [38ed9dc0](https://github.com/tett23/aleph/tree/38ed9dc0439ee7173abaabce0d6d51d300e57ddd)、golem は [e5bad92e](https://github.com/tett23/golem/tree/e5bad92ee26f648eaebcf4f1bb718a348419744f) を読んだ。
数値は上の調査から引いた。この ADR のための計測はしていない。

### 費用

- 単体で動かした preflight は、manual で 36.8 CPU 秒、17.6 秒、RSS 4.6 GB、108 ページの logic で 5.4 CPU 秒だった。lint は、manual で 3.3 CPU 秒、logic で 0.2 CPU 秒だった。
- Aleph の中では、preflight はプレビューのビルドと同時に走る。manual では 20〜60 秒かかった。ビルドがそのために何秒遅れるかは測っていない。
- preflight は [prod のプロファイルで本を組み、PDF をメモリに置く](https://github.com/tett23/golem/blob/e5bad92ee26f648eaebcf4f1bb718a348419744f/modules/golem-driver/src/Golem/Driver.hs#L1398-L1399)。プレビューのビルドは dev で組むので、結果を共有しない。

### 走るきっかけ

- 開いたときと保存の後は、[`background`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/diag/mount.ts#L167-L198) が lint と preflight を順に走らせる。
- 同じ `background` を、ワークスペース全体の置換の後（[ADR 0041](0041-checks-after-replacing.md)）と、共有ライブラリからフォントをコピーした後（[ADR 0315](0315-copy-missing-fonts-from-diagnostics.md)）にも、[`diagHooks.recheck`](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/diag/mount.ts#L174-L181) から呼ぶ。
- 人の操作で走るのは、サイドバーの「診断」だけである。ステータスバーの「preflight」を押すと、[下部パネルを開くだけ](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/diag/mount.ts#L161-L165)で、検査は走らない。

### 不足フォントの診断

- 不足フォントの診断（`G08002`、`G03010`）は、golem の [check と、PDF を組む処理](https://github.com/tett23/golem/blob/e5bad92ee26f648eaebcf4f1bb718a348419744f/modules/golem-driver/src/Golem/Driver.hs#L1541-L1560)が出す。lint は出さない。
- 下部パネルは、[同じ位置で同じ文言の診断を、先に来た一つにまとめる](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/problems.ts#L71-L76)。結果は [check、lint、preflight の順](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/diag/mount.ts#L136-L141)に渡す。そのため、check の行が出ているあいだ、同じ文言の preflight の行は隠れる。check の行だけを更新すると、隠れていた古い preflight の行が現れる。

### 外での変更

Aleph の外でファイルが変わると、開いているシートには[その中身を保存済みとして取り込む](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/watchmount.ts#L43-L51)。
この取り込みも、[保存の後と同じ検査](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/diag/mount.ts#L185-L198)を始める。
開いていないファイルが外で変わったときは、始めない。

### 結果の示しかた

- 結果は、走らせた時刻とともに[プロジェクトと種類ごとに一つ](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/diag/mount.ts#L18-L30)持つ。結果の後に保存があったかは持たない。
- ステータスバーでは、[まだ走らせていないときと合格のときの違いが色だけ](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/diag/mount.ts#L150-L160)で、文字はどちらも「● preflight」である。
- 実行できなかった結果は、[色が赤で、件数は 0](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/diag/parse.ts#L95-L103) になる。文字は合格と同じになる。

### 入稿と書き出しの経路

preflight を必ず走らせる経路は、今も無い。

- 手動のビルド（[ADR 0058](0058-build-from-aleph.md)）は、[`golem build` だけ](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/projectbuildmount.ts#L154-L160)を動かす。
- 「出力形式」のプレビュー（[ADR 0259](0259-publication-output-previews.md)）も、[ビルドだけ](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/app/preview/publication-view.ts#L342)を頼む。
- golem の側でも、preflight の検査は [`golem preflight` の命令からだけ](https://github.com/tett23/golem/blob/e5bad92ee26f648eaebcf4f1bb718a348419744f/modules/golem-cli/app/Main.hs#L543-L545)呼ばれる。
- Aleph が自分から preflight を走らせるほかの場所は、[見本の本の試し](https://github.com/tett23/aleph/blob/38ed9dc0439ee7173abaabce0d6d51d300e57ddd/src-tauri/src/lib.rs#L606-L612)だけである。

今は、裏で走った結果がステータスバーに出るので、書き手が何もしなくても誤りに気づける。

## 実装すること

### 自動で走らせるもの

- プロジェクトのシートを初めて開いたときと、保存の 2.5 秒後には、lint だけを走らせる。
- 置換の後も、lint だけを走らせ、preflight の結果は古いものとして扱う。[ADR 0041](0041-checks-after-replacing.md) が再検査を決めた理由は、開いていないファイルの置換では保存の知らせが起きず、診断が置換の前のまま残ることだった。古いと示せば、書き手は前の結果を今のものと読み違えない。置換は多くのプロジェクトをまたぎうるので、preflight の費用も大きい。
- フォントのコピーの後も、lint だけを走らせ、preflight の結果は古いものとして扱う。ただし、人がコピーを頼み、保っている preflight の結果に不足フォントの診断があれば、押した場所によらず、lint の後に preflight も走らせる。[ADR 0315](0315-copy-missing-fonts-from-diagnostics.md) A1 は、どの行から押しても、解消した診断が自動で更新されることを求めている。コピーは不足を直す操作なので、preflight を走らせるのもこの一回で済む。コピーしたときに preflight が走っていれば、その結果を待ってから同じく決める。

### 人が求めたとき

preflight は、次の操作で走らせる。

- ステータスバーの「preflight」を押す。下部パネルを開き、結果が無いとき、古いとき、実行できなかったときは preflight を走らせる。結果が新しければ、開くだけにする。
- サイドバーの「診断」で preflight を選ぶ。今と同じく、結果が無いときだけ走らせる。古い結果は、そのまま読める。
- 「診断」の「もう一度実行する」を押す。検査する PDF を選びなおしたときも、今と同じく走らせる。

### 古い結果

- 結果は、**古い** かどうかを持つ。検査を始めた後に、そのプロジェクトで次のどれかがあれば、古いとする。検査の途中であったときも、その結果は出たときから古い。
  - 開いている `.gm`、`.emet`、`.toml`、`.json` のシートの、保存済みの中身が変わった。Aleph での保存と、外での変更の取り込みを含む。
  - 置換が、これらの拡張子のファイルを書き換えた。
  - フォントを一つ以上コピーした。
- 古くなった結果は消さない。もう一度走らせた結果が出たときに置き換える。

ステータスバーの表示は次のとおりとする。走らせていないこと、実行できなかったこと、合格を、色だけでなく文字でも分ける。

| 状態 | 文字 | 色 |
| --- | --- | --- |
| 走らせていない | ○ preflight 未実行 | 付けない |
| 実行中 | ● preflight… | 薄くする |
| 新しい結果 | ● preflight（件数があれば添える） | 今のとおり |
| 実行できなかった（古いときも） | ● preflight 実行できません | 赤 |
| 古い結果 | ● preflight（件数があれば添える）（古い） | 付けない |

- 「診断」のパネルでは、時刻と件数の後に「この後に保存した変更は検査していません」と添える。
- 下部パネルでは、古い結果の行の出どころを「preflight（古い）」とし、「問題をコピー」の文にも同じく書く。同じ位置に同じ文言の新しい診断があるときは、新しいほうを残す。行の `source` の値は `preflight` のまま変えない。不足フォントのボタンが、この値を見て出るためである。

### 文書

- `docs/specifications.md` の「診断と検索」と「下部パネル」、置換と JSON の節にある「lint と preflight」、不足フォントのコピーの後の再検査の説明を直す。ADR の一覧にも、この ADR の行を足す。
- [ADR 0015](0015-diagnostics-and-search.md)、[ADR 0021](0021-json-files.md)、[ADR 0041](0041-checks-after-replacing.md)、[ADR 0055](0055-problems-panel.md)、[ADR 0315](0315-copy-missing-fonts-from-diagnostics.md) のステータスに、この ADR が変えた部分を書く。

## 実装しないこと

- lint と check の走らせかたを変えること。
- 手動のビルドや「出力形式」の更新に、preflight を挟むこと。prod でのビルドの後に勧めるかは、別に決める。
- 開いていないファイルが外で変わったことや、`.gm` などでないファイル（画像、手で差し替えたフォントなど）の変更で、結果を古いとすること。今も、これらの変更では検査は走らない。
- 走っている preflight を止めること。
- golem の preflight を速くすること。

## 型とデータ構造

```ts
// app/diag/mount.ts
/** Changes seen per project; a result is stale when its run started before the last one. */
const changes = new Map<string, number>();
type Kept = { result: Result; at: string; change: number };

// app/problems.ts: Problem に足す
stale?: boolean;
```

## 不変条件

- I1: シートを開く、保存する、置換する、のどれでも、`golem preflight` は起動しない。
- I2: preflight の結果が無いか、古いか、実行できなかったときにステータスバーの「preflight」を押すと、`golem preflight` がちょうど一回起動する。新しい結果があるときと実行中は起動しない。
- I3: preflight の結果は、その検査を始めた後に、対象の拡張子の開いているシートの保存済みの中身が変わる（外の変更の取り込みを含む）、置換が対象の拡張子のファイルを書き換える、フォントを一つ以上コピーする、のどれかがあれば、かつそのときだけ、古いとなる。
- I4: 古くなった結果の診断は、次の結果が出るまで、件数も中身も変わらない。
- I5: 走らせていない、新しい、古い、実行できなかったの四つの状態で、ステータスバーの文字は互いに異なる。
- I6: 開いたとき、保存の後、置換の後、フォントのコピーの後の lint は、今と同じ回数だけ走る。
- I7: 人が頼んだコピーの後に preflight が一回走るのは、一つ以上コピーし、保っている preflight の結果に不足フォントの診断（`isMissingFontProblem`）があるとき、かつそのときだけである。押した場所によらない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| プロジェクトを開くだけ | lint が一回。「○ preflight 未実行」と出る | I1, I5, I6 |
| 一度も走らせずに `.gm` を保存する | lint が一回。「未実行」のまま | I1, I3 |
| 診断が 0 件の結果の後に `.toml` を保存する | 「● preflight（古い）」になり、緑でない | I3, I5 |
| 検査の途中で保存する | 結果は出たときから古い | I3 |
| 開いている `.gm` が外で書き換えられ、取り込まれる | lint が一回走り、preflight の結果は古くなる | I1, I3, I6 |
| 開いていない `.gm` が外で書き換えられる | 何も走らず、古くならない | I1, I3 |
| `.md` だけを保存する | 古くならない | I3 |
| 二つの本の片方だけを保存する | もう片方の結果は新しいまま | I3 |
| 3 件の結果が古くなる | 3 件とも下部パネルに残る | I4 |
| 結果が JSON でなく、終了コードが 1 | 「● preflight 実行できません」と赤で出て、押すと走る | I2, I5 |
| 実行中にもう一度押す | 起動は増えない | I2 |
| check の行から一つコピーし、preflight の結果にも同じ不足がある | check、lint、preflight が一回ずつ走る | I6, I7 |
| 右サイドバーの「不足フォントをコピー」で一つコピーし、preflight の結果に不足フォントの診断が無い | lint が走り、preflight は走らず古くなる | I3, I6, I7 |
| 一度も走らせずに、check の行から一つコピーする | preflight は走らず、「未実行」のまま | I5, I7 |
| preflight の途中で一つコピーし、出た結果に不足フォントの診断がある | その後に preflight が一回走る | I3, I7 |
| preflight の行から押し、コピーが 0 件 | どちらも走らない | I6, I7 |

## 受けいれ条件

- A1: `node --test` が成功する。

## テスト設計

- I1 から I4 と I6 は、`app/diag/mount.test.ts` に足す。[ADR 0343](0343-let-only-the-latest-draw-write-the-preview.md) のテストと同じく Vite でモジュールを読み、`invoke` と時計を代わりのものにして、golem に渡した引数を数える。検査の途中の保存は、golem の答えをテストから返して作る。
- I5 は、状態からステータスバーの文字と色を返す、DOM に触れない関数に分けて確かめる。
- I7 は、`app/missing-fonts.test.ts` に足す。[ADR 0315](0315-copy-missing-fonts-from-diagnostics.md) I6 のテストのうち、preflight の行の後に再実行の案内を出さないことは変えない。preflight の結果を保つ側の判断は、`app/diag/mount.test.ts` で確かめる。
- 下部パネルの出どころの文字、コピーの文、重なった診断の残しかたは、`app/problems.test.ts` に足す。

## 案の比較

| 案 | 評価 |
| --- | --- |
| 求めたときだけ走らせ、古い結果を示す（勧め） | 保存のたびの費用がなくなる。走らせ忘れの危険が残る |
| プレビューのビルドの結果を使いまわす | プレビューは dev、preflight は prod で組むので、同じ PDF ではない。検査は PDF のほかに、golem がメモリに持つ紙面の情報も読む。golem の変更が要る |
| ビルドが終わってから順番に走らせる | 同時に使うメモリは減るが、CPU 時間の合計は減らない。次の保存のビルドとは、やはり重なりうる |
| 保存からの間隔を延ばす | 書き続けるあいだの回数は減る。手を止めるたびに 36.8 CPU 秒を使うことは変わらない |

## トレードオフ

- 入稿の前に preflight を走らせ忘れる危険が増える。今は、誤りがあれば裏の結果で気づけた。この ADR の後は、走らせないかぎり気づけない。「未実行」と「（古い）」を文字で出して補うが、ビルドは止めない。
- 結果が出るまで待つ。manual では単体で 17.6 秒かかる。
- 画像の変更と、開いていないファイルの外での変更では、結果は古いと示されない。「診断」のパネルの時刻で見分ける。
- 保存 1 回あたりの CPU 時間は、manual で 36.8 秒、logic で 5.4 秒減る見込みである。これは命令を単体で測った値からの計算である。プレビューの更新の待ち時間がどれだけ縮むかは、測っていない。

## 参考文献

なし
