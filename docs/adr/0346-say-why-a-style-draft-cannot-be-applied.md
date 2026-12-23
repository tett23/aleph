# ADR 0346: スタイルパネルで「適用」を押せない理由を、必ずパネルに出す

Status: accepted-pending

## 文脈

スタイルパネルは、変更を golem で試し組みし、`style.toml` にエラーがあるあいだは「適用」を押せなくする（[ADR 0254](0254-style-panel.md)）。
ところが、試し組みだけが見つけるエラーでは、理由がどこにも出ない。

この不具合は、2026-12-23 に macOS の試験用ビルドで見つかった。
本全体の文字サイズを、行送りより大きい 60pt にすると、「適用」が押せなくなった。
同じ入力で golem を動かすと、試し組みは G07155「字数、行数、段数は 1 以上、行送りは文字の大きさ以上にしてください」を返した。
しかし、この文はパネルにも、下部パネルの問題タブにも出なかった。

## 調査した事項

Aleph は [8509c59](https://github.com/tett23/aleph/tree/8509c5907598151bb83e8ba0a5353a89ecd284e3) を読み、golem は手元の `0.1.0-rc4`（`--snapshot-stdin` と `--no-output` を持つビルド）を macOS で動かした。

### 止める条件と、出す理由が別に書いてあること

パネルは、変更のたびに `golem kinsoku` と、試し組みの `golem build` を動かす。
「適用」を止めるかは [`settles`](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/style-panel-model.ts#L125-L127) が決め、理由は次の三か所が別々に選ぶ。

- [`statusHtml`](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/stylepanel.ts#L200-L210)（「適用」の上）
- [`kinsokuHtml`](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/stylepanel.ts#L134-L164)（禁則の節）
- [`framesHtml`](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/stylepanel.ts#L166-L198)（続きの節）

その結果、止めるのに理由を出さない組がある。
表の列は、パネルで選んでいる対象である。

| 止める原因 | 本全体、段落 | 文字 | フレーム |
| --- | --- | --- | --- |
| golem が対応しない、試し組みの出力を読めない | 出る | 出る | 出る |
| `golem kinsoku` のエラー | 出る | 出ない | 出ない |
| 試し組みが返す `style.toml` のエラー（G03390 から G03394） | 出ない | 出ない | 出る |
| 試し組みが返す `style.toml` のほかのエラー | 出ない | 出ない | 出ない |

問題タブに渡すのは、[試し組みの診断のうち、あふれ（G07139）だけ](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/stylepanel.ts#L103-L108)である。

### 二つのコマンドが返すエラー

小さなプロジェクトで、誤りのある `style.toml` を、パネルと同じ引数の二つのコマンドに渡した。

| `style.toml` の誤り | `golem kinsoku` | 試し組み |
| --- | --- | --- |
| 文字サイズが行送りより大きい | エラーなし | G07155（1 行） |
| 長さの書き方の誤り | G03006 | 同じ行、同じ文の G03006 |
| 無い禁則の集合を選ぶ | G03395 | 同じ行、同じ文の G03395 |
| フレームの続きの循環 | G03391 | 同じ行、同じ文の G03391 |

多くのエラーは両方が返す。
そのため、二つの答えのエラーを並べるだけでは、同じ文が二度出る。

## 実装すること

止める条件と理由を、一つの関数から得る。

- `blockReasons(r)` を足す。二つの答えから「適用」を止める理由を集め、同じ文は一つにする。
- `settles` は、答えが今の版のもので、`blockReasons` が空のときだけ真とする。
- `statusHtml` は、`blockReasons` の文をすべて「適用」の上に出す。どの対象（本全体、段落、文字、フレーム）を選んでいても同じとする。
- エラーは「<行> 行：<golem の文>（<コード>）」の形で書く。禁則の節で今使っている形である。
- 禁則の節と続きの節からは、同じエラーの行を消す。G03396 の「競合」の行は、字と符号位置を示すので残す。
- `docs/specifications.md` の「スタイルパネル」の「適用と破棄」に、押せない理由を「適用」の上に出すことを書く。「続き」の項の、G03390 から G03394 を理由として示す文も、出す場所を合わせて直す。ADR の一覧にも、この ADR の行を足す。

## 実装しないこと

- `style.toml` のエラーを問題タブに渡すこと。診断の行は、まだ適用していない下書きの行である。エディタの `style.toml` と行がずれると、押したときに違う場所が開く。
- 原稿など、`style.toml` のほかのファイルのエラーをパネルに出すこと。「適用」を止めないからである。
- golem の文を Aleph で書きかえること。G07155 の位置は 1 行 1 桁だが、そのまま示す。
- 「適用」を押せる条件を変えること。

## 型とデータ構造

`app/style-panel-model.ts` に置く。
`KinsokuView` の `errors` は使わなくなるので消す。

```ts
/** Why an answer keeps the changes from being applied, each reason once; empty when it does not. */
export const blockReasons = (r: Result): string[];

export const settles = (r: Result, current: number): boolean =>
  showable(r, current) && blockReasons(r).length === 0;
```

## 不変条件

- I1: 今の版の答えがそろっているとき、`settles` が偽なら `blockReasons` は一つ以上の文を返し、真なら空を返す。
- I2: `blockReasons` は、同じ文を二度返さない。
- I3: `blockReasons` は、試し組みの `style.toml` のエラーと、`golem kinsoku` が失敗したときの診断を、一つも落とさない。
- I4: `settles` の値は、どの答えの組でも、この ADR の前と同じである。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 両方ともエラーなし | 空 | I1, I4 |
| 試し組みだけが G07155 を返す | 一つ | I1, I3, I4 |
| 両方が同じ行、同じ文の G03006 を返す | 一つ | I2, I3 |
| 両方が G03006 を返し、行が違うものが二つある | 二つ | I2, I3 |
| `golem kinsoku` が診断の形でない文で失敗する | その文 | I1, I3 |
| 試し組みの出力を JSON として読めない | その文 | I1, I4 |
| 試し組みも `golem kinsoku` も対応しない | 理由が一つずつ | I1, I4 |
| 試し組みが警告か、原稿のエラーだけを返す | 空 | I1, I4 |

## 受けいれ条件

- A1: `node --test` が成功する。
- A2: macOS の Aleph で、本全体の文字サイズを 60pt にすると、「適用」の上に G07155 の文が一度だけ出る。対象を「文字」に変えても残り、10pt に戻すと消えて、「適用」を押せる。

## テスト設計

- I1 から I4 は、`app/style-panel-model.test.ts` に `ADR 0346 I1: …` の形の名前で書く。答えは、`readKinsoku` と `readTrial` に golem の出力の写しを渡して作る。
- I4 は、`settles` の前の式をテストに写し、表のすべての入力で比べる。
- 今あるテスト「a setting error of the trial is kept apart, and the panel does not settle on it」は変えない。
- A2 は手で確かめ、監査の記録に残す。A2 の前に `line-pitch` が 60pt より小さいことを確かめる。

## 案の比較

| 案 | 評価 |
| --- | --- |
| 止める条件を、理由の一覧から決める（勧め） | 理由の無いまま止めることが、作りの上で起きない |
| `statusHtml` に、試し組みの `style.toml` のエラーを足すだけにする | 変える行は最も少ない。しかし、禁則の節や続きの節と同じ文が二度出る。文字とフレームでは、`golem kinsoku` のエラーだけのときに理由が出ないまま残る |
| 問題タブにだけ出す | 行へ移れるように見えるが、下書きの行なので、違う場所を開くことがある |

## トレードオフ

- 禁則や続きのエラーは、それぞれの節ではなく、パネルの下の「適用」の上に出る。直す欄からは離れるが、押せないボタンのすぐ上で理由を読める。
- 試し組みを待つ間は、今のとおり前の版の理由が残る。

## 参考文献

なし
