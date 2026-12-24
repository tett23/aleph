# ADR 0343: プレビューの領域に書けるのは、最後に始めた描画だけにする

Status: superseded [{"part":"別の本に変えたときに本体に出す「出力中…」","by":["docs/adr/0354-show-waits-longer-than-500-ms.md"],"kind":"replace"}]

## 文脈

プレビューのタブは、映すタブのシートに合わせて中身を変える（[ADR 0087](0087-preview-in-a-tab.md)）。
このタブの「出力形式」は、本を golem で組み、できた PDF や EPUB を見せる（[ADR 0259](0259-publication-output-previews.md)）。
ところが、組んでいる間に別の本へ移ると、前の本の結果が、今の本のプレビューの上に出る。

この不具合は、2026-12-23 に macOS の試験用ビルドで見つかった。

1. monet の本で PDF/X-4 を更新し、終わる前に別の本 locked のシートを開いた。locked のプレビューに monet のページと「出力情報」が残り、monet の更新が終わると、状態の文が「最新」に変わった。
2. locked の「出力形式」を押した後も monet のページが残った。状態は「更新失敗」になったが、理由は出なかった。
3. monet の処理が終わった後に更新ボタンを押すと、locked の正しい理由が出た。

書き手は、別の本のページを今の本の出力と読み違え、今の本の失敗の理由も読めない。

## 調査した事項

Aleph は [8509c59](https://github.com/tett23/aleph/tree/8509c5907598151bb83e8ba0a5353a89ecd284e3) を読んだ。

### 本ごとの世代では、本の切り替えが分からないこと

プレビューの見出し（`head`）と本体（`body`）の要素は一組だけで、どの本の描画も同じ要素に書く。
一方、古い結果を捨てる守りは、本ごとの値だけを見る。

- [`loadAndRender`](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/preview/publication-view.ts#L289-L303) は、本ごとの状態（`PublicationSession`）の `generation` を一つ進めて、出力を頼む。
- ビルドと SHA-256 の計算の後で、[`shouldAcceptResponse`](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/preview/publication.ts#L296-L304) が、プロジェクト、世代、形式、出力先を比べる。比べる相手は同じ本の状態なので、別の本へ移っても一致し、結果を受け入れる。

### 守りの無い待ちがあること

次の待ちの後では、同じ本の中の世代も確かめずに書く。

| 待つもの | 後で書くもの |
| --- | --- |
| [golem のターゲットの一覧](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/preview/publication-view.ts#L167) | 見出しの全体と、ビルドの開始 |
| [PDF の検査と、ページの画像化](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/preview/publication-view.ts#L363-L365) | ページと「出力情報」 |
| [PPTX の読み取り](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/preview/publication-view.ts#L400-L411) | スライド |
| [Markdown の読み取り](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/preview/publication-view.ts#L436-L438) | 原文と表示 |

「文脈」の 2 は、画像化の後に守りが無いことで説明できる。
locked が失敗の理由を書いた後に、monet の画像化が終わり、本体を monet のページで置き換える。

### 再現

`drawPublicationOutput` を、同じ見出しと本体の代わりの要素に、二つの本で続けて呼んだ。
golem と shem の答えは、テストから好きな順に返した。
次の四つが、どれも起きた。

- 前の本のビルドが後から終わると、今の本の状態の文が「出力中…」から「最新」に変わる。
- 前の本の画像化が後から終わると、今の本の失敗の理由が、前の本のページに置き換わる。
- 前の本のページは、今の本の答えが出るまで消えない。
- ターゲットの一覧を待っていた前の本の描画が、一覧が届いた後でビルドを始める。

### ほかの表示との行き来

本文とページの表示は、[自分の世代の守り](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/preview/update.ts#L90-L102)を持つ。
しかし、[「出力形式」に入る処理](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/preview/mount.ts#L464-L486)は、この守りに切り替えを伝えない。
何も映さないときの処理は、[`tab.updates.reset()` で伝えている](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/preview/mount.ts#L496-L506)。
そのため、準備中の本文やページが、後から出力の上に出るおそれがある。
これはコードから読んだ推測で、再現していない。

## 実装すること

プレビューの本体ごとに、最後に始めた描画を一つ覚える。
「描画」は、`drawTab` か `drawPublicationOutput` の一回の呼び出しと、そこから始まる待ちのすべてを指す。
見出しと本体に書けるのは、その描画だけとする。

- `beginPreviewDraw(body, project)` を足す。呼ぶたびに新しい描画を最後の描画として覚え、自分がまだ最後かを答える関数 `live` を返す。
- `drawPublicationOutput` は、初めに `beginPreviewDraw` を呼ぶ。「出力形式」でない表示を描くときも、`drawTab` が `project` を `null` にして呼ぶ。
- `drawPublicationOutput` と `loadAndRender` は、どの待ちの後でも、`live` でなければ見出しと本体に書かずに終わる。ビルドを始める前の待ちなら、ビルドも始めない。同じ本の中の世代も、どの待ちの後でも確かめる。
- 前の描画が別の本のものか、「出力形式」でない表示なら、見出しと本体をすぐに空にし、本体に「出力中…」と出す。同じ本の出力を描きなおすときは、今のとおり、前のページを答えが出るまで残す。
- 見出しのボタンと形式の選択は、`live` でなければ何もしない。
- 「保存して更新」の後は、`drawPublicationOutput` を直接呼ばず、プレビューのタブを描きなおす。保存を待つ間に本を変えても、変えた後の本が出る。
- 「出力形式」に入るときも、何も映さないときと同じく、本文とページの更新を `tab.updates.reset()` で止め、`tab.revision` と `tab.error` を空にする。
- `docs/specifications.md` の「出力形式のプレビュー」の「取得と更新」に、別の本や別の表示へ変えた後は前の結果を描かないことと、別の本に変えると前の本の中身をすぐに消すことを書く。ADR の一覧にも、この ADR の行を足す。

ビルドの結果は、画面に出さないときも、今のとおり本ごとの状態に記録する。
記録しないと、固定ビルド（ビルド結果の「プレビューで開く」から開いた出力）の状態が「出力中」のまま残り、その本に戻ったときに状態の文が「出力中…」から変わらなくなる。

## 実装しないこと

- 走っている golem と shem を止めること。結果を描かなければ、この不具合は起きない。
- 前の本に戻ったときに、終わっていた結果を使い、ビルドを省くこと。今のとおり、描くたびにビルドする。
- 別の本に移ったときに、前の本の EPUB の表示部を閉じること。今も閉じるのは、同じ本を描きなおすときだけである。見た目には出ない。

## 型とデータ構造

`app/preview/publication-view.ts` に置く。

```ts
/** The last draw begun on each preview region: only it may write the region. `project` is null for the text and the pages. */
const draws = new WeakMap<HTMLElement, { project: string | null }>();

/** `switched`: the region held another book's output, or none. */
export const beginPreviewDraw = (body: HTMLElement, project: string | null): { switched: boolean; live: () => boolean };
```

## 不変条件

- I1: 同じ本体に二つの描画を順に始めると、後の描画を始めた後は、「出力形式」の前の描画が、見出しも本体も変えない。
- I2: 別の本の「出力形式」を描き始めた時点で、見出しと本体に前の本の中身は無い。
- I3: 同じ本の中で新しい要求を始めた後は、前の要求の結果が見出しも本体も変えない。
- I4: ターゲットの一覧を待つ間に次の描画が始まったら、前の描画はビルドを始めない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 本が一つで、描画も一回 | 今と同じ中身が出る | I1 |
| 本 A のビルド中に本 B を描き、A のビルドが終わる | B の状態の文は変わらない | I1 |
| A の画像化の間に B を描いて B が失敗し、A の画像化が終わる | B の理由が残る | I1 |
| A の出力を出し終えてから B を描く | B の答えを待つ間、A のページも「出力情報」も無い | I2 |
| A、B、A の順に描き、初めの A の結果が最後に届く | 二回目の A の中身が残る | I1, I3 |
| 同じ本で PDF の画像化の間に EPUB 3.3 を選ぶ | PDF のページは出ない | I1, I3 |
| 同じ本の Markdown で、読み取りの間に表示の切り替えをもう一度押す | 後の表示が残る | I3 |
| A がターゲットの一覧を待つ間に B を描く | A のビルドは始まらない | I1, I4 |
| 「出力形式」の画像化の間に「本文」へ戻す | 本文が残る | I1 |

## 受けいれ条件

- A1: `node --test` が成功する。
- A2: macOS の Aleph で、monet の PDF/X-4 の更新中に、フォントの許可が無い別の本を開いて「出力形式」を押す。monet のページはすぐに消え、別の本の理由が出て、monet の処理が終わった後も残る。

## テスト設計

- I1 から I4 は、`app/preview/publication-view.test.ts` を新しく作り、表の行ごとに確かめる。[`dismiss-overlays.test.ts`](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/ui/dismiss-overlays.test.ts) と同じく、Vite でモジュールを読み、要素と `invoke` を代わりのものにする。golem と shem の答えは、テストが順を決めて返す。
- 最後の行は、「本文」の描画の代わりに `beginPreviewDraw(body, null)` を呼んで確かめる。
- `tab.updates.reset()` を呼ぶことは、A2 のときに、ページの更新中に「出力形式」を押して手で確かめる。
- A2 は手で確かめ、監査の記録に残す。

## 案の比較

| 案 | 評価 |
| --- | --- |
| 本体ごとに最後の描画を覚える（勧め） | 本の切り替え、形式の切り替え、表示の切り替えを、一つの守りで扱える |
| 世代を全部の本で一つにする | 変える行は最も少ない。しかし、世代が進むのはビルドを始めるときなので、対応していない形式を開いたときや、「本文」に戻したときに、前の描画を止められない |
| 待ちの後に、映すシートの本を `shownDoc` で確かめる | 本の切り替えだけは防げる。A、B、A の順に戻ると、初めの A の結果を受け入れる |
| 本ごとに見出しと本体の要素を分ける | 前の本に戻ったとき、すぐに出せる。しかし、隠した要素の破棄と、メモリの扱いを決める必要がある |

## トレードオフ

- 別の本に変えると、答えが出るまで「出力中…」だけになる。前の本のページを残すより、読み違えないことを優先する。
- 待ちを足す人は、その後に守りも書く必要がある。書き忘れは型では防げず、テストで見つける。

## 参考文献

なし
