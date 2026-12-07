# ADR 0200: ツールバーのタイトルを項目の上限に数える

Status: accepted-pending

## 文脈

[ADR 0199](0199-customize-the-toolbar-and-context-menus.md) は、ツールバーの並び (`config.json` の `toolbar`) の項目を、区切りを除いて 20 個までとした。
ところが、[ADR 0199](0199-customize-the-toolbar-and-context-menus.md) の中で、タイトル (`toolbar.title`) をこの 20 個に数えるかが食い違っている。

- 「ツールバーの項目」の節は「並びの項目は、区切りを除いて 20 個まで」とし、不変条件 I6 は、読み込んだ後の並びが区切りを除いて 20 個以下であるとする。この書き方では、タイトルも 20 個に入る。
- 境界の表の行「`toolbar` が `toolbar.title` を除いて 20 個で、`toolbar.title` が無い」の期待は、「タイトルを足し、20 個めの項目を残す」である。この期待どおりに読むと、並びはタイトルを含めて 21 個になり、I6 と合わない。
- 「設定の読み込み」の手順 5 は、「`toolbar.title` を残して、21 個めから後の項目を捨てる」とする。この書き方では、タイトルが 21 個めにあっても残り、並びはタイトルを含めて 21 個になる。

実装は、この二つの書き方を場所によって使い分けている。
そのため、設定の画面では 20 個で「追加」を止めるのに、`config.json` を手で書くと 21 個の並びを読み込める。

この ADR は、タイトルを 20 個の上限に数えると決め、読み込みの手順をそれに合わせる。

## 調査した事項

確かめたのは、コミット [148d16c](https://github.com/tett23/aleph/tree/148d16c32b93a6e1d0c0c512d278962c47eba019) の実装である。

- 設定の画面の「追加」の可否 `canAdd` は、区切りを除いた項目の数が 20 より少ないときだけ真を返す。数える項目には、タイトルも入る ([app/toolbar-menus.ts:36-38](https://github.com/tett23/aleph/blob/148d16c32b93a6e1d0c0c512d278962c47eba019/app/toolbar-menus.ts#L36-L38))。
- 読み込みの `readToolbar` は、タイトルが無ければ末尾に足してから `cut` を呼ぶ ([app/toolbar-menus.ts:57-62](https://github.com/tett23/aleph/blob/148d16c32b93a6e1d0c0c512d278962c47eba019/app/toolbar-menus.ts#L57-L62))。
- `cut` は、区切りを除いて初めから 20 個の項目を残し、タイトルはどの位置にあっても残す ([app/toolbar-menus.ts:47-55](https://github.com/tett23/aleph/blob/148d16c32b93a6e1d0c0c512d278962c47eba019/app/toolbar-menus.ts#L47-L55))。
  そのため、タイトルが区切りを除いて 21 個め以降にあると、タイトルを含めて 21 個が残る。
- テストは、タイトルの無い 20 個の並びが、タイトルを足して 21 個になることを確かめている ([app/toolbar-menus.test.ts:48-56](https://github.com/tett23/aleph/blob/148d16c32b93a6e1d0c0c512d278962c47eba019/app/toolbar-menus.test.ts#L48-L56))。
  同じテストは、`["toolbar.title", …21 個]` の並びが、タイトルと 19 個の 20 個になることも確かめている。
- 仕様書の読み込みの手順 5 は、この実装のとおり、「タイトルが 21 個めより後にあったときは、タイトルと初めの 20 個を残す」と書いている ([docs/specifications.md:613](https://github.com/tett23/aleph/blob/148d16c32b93a6e1d0c0c512d278962c47eba019/docs/specifications.md?plain=1#L613))。

## 実装すること

ツールバーの並びの上限の 20 個には、タイトルを数える。
[ADR 0199](0199-customize-the-toolbar-and-context-menus.md) の「設定の読み込み」の手順 5 を、次のとおりに替える。

5. `toolbar` の並びが、区切りを除いて 20 個を超えたら、`toolbar.title` と、`toolbar.title` を除いた初めの 19 個の項目を残し、ほかの項目を捨てる。区切りは捨てず、残した項目との順も変えない。

手順 1〜4 は変えない。
手順 4 で末尾にタイトルを足した並びにも、この手順 5 を当てる。
`contextMenus` の並びの手順 5 は、[ADR 0199](0199-customize-the-toolbar-and-context-menus.md) のとおり、区切りを除いて初めの 20 個の項目を残す。

あわせて、[ADR 0199](0199-customize-the-toolbar-and-context-menus.md) の境界の表の行「`toolbar` が `toolbar.title` を除いて 20 個で、`toolbar.title` が無い」を、この ADR の表の行「`toolbar` がタイトルを除いて 20 個で、タイトルが無い」に替える。

設定の画面の「追加」の可否は、いまの実装 (タイトルを数える) のまま変えない。
仕様書の読み込みの手順 5 も、この ADR に合わせて直す。

## 実装しないこと

- 上限の数を 20 から変えること。
- `contextMenus` の上限と読み込みを変えること。
- 読み込みで項目を捨てたことを、書き手に知らせること。[ADR 0199](0199-customize-the-toolbar-and-context-menus.md) も知らせないので、この ADR でも知らせない。

## 不変条件

[ADR 0199](0199-customize-the-toolbar-and-context-menus.md) の I3 と I6 は、この ADR の後も成り立つ。
[ADR 0199](0199-customize-the-toolbar-and-context-menus.md) の I7 は、手順 5 で上限を超えた項目を捨てる場合を除いて成り立つ。
この ADR は、`toolbar` の読み込みについて、次の性質を加える。
この節と表の I は、この ADR の番号であり、[ADR 0199](0199-customize-the-toolbar-and-context-menus.md) の同じ番号とは別の性質を指す。

- I1: 読み込んだ後の `toolbar` の並びは、区切りを除いて、`toolbar.title` を含めて 20 個以下である。
- I2: 手順 1〜4 の後の `toolbar` が、区切りを除いて、`toolbar.title` を含めて 20 個以下なら、手順 5 は項目を捨てない。
- I3: 手順 1〜4 の後の `toolbar` が、区切りを除いて 20 個を超えるとき、読み込んだ後の `toolbar.title` 以外の項目は、手順 1〜4 の後の `toolbar.title` 以外の項目の初めの 19 個と、同じ順で等しい。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `toolbar` が `["toolbar.title"]` | そのまま読む | I1, I2 |
| `toolbar` がタイトルと 19 個 | そのまま読む | I1, I2 |
| `toolbar` がタイトルを除いて 19 個で、タイトルが無い | 末尾にタイトルを足し、20 個にする | I1, I2 |
| `toolbar` がタイトルを除いて 20 個で、タイトルが無い | 末尾にタイトルを足し、タイトルを除いて 20 個めの項目を捨てる | I1, I3 |
| `toolbar` がタイトルと 20 個で、タイトルが先頭 | タイトルを除いて 20 個めの項目を捨てる | I1, I3 |
| `toolbar` が 25 個とタイトルで、タイトルが末尾 | 初めの 19 個とタイトルを残す | I1, I3 |
| `toolbar` がタイトルと 20 個で、あいだに区切りが三つ | 区切りを三つとも残し、タイトルを除いて 20 個めの項目を捨てる | I1, I3 |
| `toolbar` がタイトルと 19 個と、同じ ID の重なり 1 個 | 手順 3 で重なりを捨て、残りをそのまま読む | I1, I2 |
| `toolbar` が 20 個とタイトルで、タイトルが 21 個め | 初めの 19 個とタイトルを残す | I1, I3 |

## 受けいれ条件

- A1: `config.json` の `toolbar` に、タイトルを除いて 20 個のコマンドを、タイトル無しで書いてアプリを開くと、ツールバーに出る項目と設定の「ツールバー」の一覧は、初めの 19 個とタイトルになり、「追加」は無効になる。

## テスト設計

TypeScript のテストで、`readToolbar` を、境界の表の行ごとの入力で確かめる (I1、I2、I3)。
テストの名前は `ADR 0200 I1: …` の形にする。
[ADR 0199](0199-customize-the-toolbar-and-context-menus.md) の I3、I6 のテストのうち、21 個を残すことを確かめる部分 ([app/toolbar-menus.test.ts:48-56](https://github.com/tett23/aleph/blob/148d16c32b93a6e1d0c0c512d278962c47eba019/app/toolbar-menus.test.ts#L48-L56)) は、この ADR のテストに替え、名前を ADR 0200 の番号に付け直す。

A1 は手で確かめる。

1. `config.json` を控える。
2. `toolbar` に、`toolbar.title` を除いた 20 個の登録されたコマンドの ID を書く。
3. アプリを開き、ツールバーの項目を数え、書いた 20 個めのコマンドが無く、タイトルが末尾にあることを確かめる。
4. 設定の「ツールバーとメニュー」を開き、「ツールバー」の一覧が同じ 20 個で、「追加」が無効であることを確かめる。
5. 控えた `config.json` を戻す。

## トレードオフ

タイトルを数えると、書き手が足せるコマンドと組み込みの項目は、タイトルのほかに 19 個になる。
[ADR 0199](0199-customize-the-toolbar-and-context-menus.md) の上限の 20 個は、項目を収めるためではなく、設定の画面の一覧を扱える長さに抑えるためのものである。
そのため、一覧に実際に並ぶ行の数 (タイトルの行を含む) を 20 に抑えるほうが、その目的に合う。

逆に、タイトルを数えない決め方もありえた。
その場合は、「追加」の可否を直し、一覧は区切りを除いて 21 行まで並ぶ。
しかし、タイトルは外せず、いつも一覧にある行なので、上限の数から除くと「20 個まで」という説明と画面の行の数が合わなくなる。

読み込みで捨てる項目は、20 個めの一つだけ増える。
`config.json` を手で書いてちょうど 20 個のコマンドを置いた書き手は、末尾の一つを失う。
設定の画面からはこの並びを作れないので、影響は手で書いた設定に限られる。

## 参考文献

- [ADR 0199: ツールバーとコンテキストメニューを利用者が変えられるようにする](0199-customize-the-toolbar-and-context-menus.md)
