# ADR 0225: 設定の画面に「実験的な機能」の群を置く

Status: accepted-pending

## 文脈

設定の画面の左の並びは、「オプション」と「Golem」の二つの群に分かれている。
群の見出しの下に、節の名前が並ぶ。

[ADR 0223](0223-proofread-with-panini-as-an-experiment.md) は、panini で文章を検査する実験的な機能を足し、その設定を「オプション」の群の「実験的な機能」の節に置いた。
アシスタントの節と Aleph プラグインの節も、「オプション」の群にある。
Aleph プラグインは、仕様書で実験的な機能と書いている。

メンテナーは、panini を有効にする場所を見つけにくいと述べ、panini を「Golem」と同じ段の並びに出すことを求めた。
続けて、アシスタントと Aleph プラグインも実験的な機能に移すことを求めた。
そこで、左の並びに「実験的な機能」の群を足し、panini、アシスタント、Aleph プラグインの節をその下に置く。

## 調査した事項

調べた版は ca9b93f である。

- 設定の左の並びは、節の `group` が初めて現れた順に群の見出しを出し、その下に、節を登録した順に節の名前を並べる ([app/ui/settings.ts:21-26](https://github.com/tett23/aleph/blob/ca9b93f/app/ui/settings.ts#L21-L26))。
- 節の登録は、app/main.ts の呼び出しの順で行う。
  最初の「オプション」の節は 168 行目で、「Golem」の群の最初の節 (`mountTools`) は 222 行目で登録する。
  アシスタントの節 (`mountAssistantSettings`) は 223 行目、panini の節 (`mountPanini`) は 274 行目、Aleph プラグインの節 (`mountPlugins`) は 313 行目で登録する ([app/main.ts:168](https://github.com/tett23/aleph/blob/ca9b93f/app/main.ts#L168)、[222-223](https://github.com/tett23/aleph/blob/ca9b93f/app/main.ts#L222-L223)、[274](https://github.com/tett23/aleph/blob/ca9b93f/app/main.ts#L274)、[313](https://github.com/tett23/aleph/blob/ca9b93f/app/main.ts#L313))。
- 三つの節の `id`、名前、群は次のとおりである。
  - panini：`experimental`、「実験的な機能」、「オプション」 ([app/paninimount.ts:49-52](https://github.com/tett23/aleph/blob/ca9b93f/app/paninimount.ts#L49-L52))。
  - アシスタント：`assistant`、「アシスタント」、「オプション」 ([app/assistant/models.ts:113-116](https://github.com/tett23/aleph/blob/ca9b93f/app/assistant/models.ts#L113-L116))。
  - Aleph プラグイン：`plugins`、「Aleph プラグイン」、「オプション」 ([app/plugins/mount.ts:144-146](https://github.com/tett23/aleph/blob/ca9b93f/app/plugins/mount.ts#L144-L146))。
- 仕様書は、「実験的な機能」の節を「オプション」の群に置くと書く ([docs/specifications.md:369-373](https://github.com/tett23/aleph/blob/ca9b93f/docs/specifications.md#L369-L373))。
  panini の検査が失敗したときの誤りの文も、「実験的な機能」の節に出すと書く ([docs/specifications.md:556](https://github.com/tett23/aleph/blob/ca9b93f/docs/specifications.md#L556)、[563](https://github.com/tett23/aleph/blob/ca9b93f/docs/specifications.md#L563))。
- README.md と README.ja.md の 102 行目は、panini を設定の「オプション」の「実験的な機能」で有効にすると書く。
  116 行目と 118 行目は、アシスタントの使い方を書き、実験的な機能とは書かない。
- 仕様書は、アシスタントのモデルを設定の「オプション」の「アシスタント」の節からダウンロードすると書く ([docs/specifications.md:435](https://github.com/tett23/aleph/blob/ca9b93f/docs/specifications.md#L435))。
- 設定の画面が初めに開く節は、登録した最初の節 (「一般」) である ([app/ui/settings.ts:11](https://github.com/tett23/aleph/blob/ca9b93f/app/ui/settings.ts#L11))。
- コマンドパレットは、設定の節ごとに `設定：<節の名前>` のコマンドを出す ([app/palette.ts:186](https://github.com/tett23/aleph/blob/ca9b93f/app/palette.ts#L186))。

## 実装すること

### 群と節

- 三つの節の群は、それぞれの節を登録するところ (`mountPanini`、`mountAssistantSettings`、`mountPlugins`) で「実験的な機能」に変える。
  群の名前は、app/ui/settings.ts が書き出す一つの定数にし、三つの節はその定数を使う。
- 左の並びは、節の一覧から群と節の並びを返す純粋な関数で作る。
  この関数は節の群と名前を変えず、並べる順だけを決める。
- 設定の左の並びの群を、上から「オプション」、「Golem」、「実験的な機能」の順にする。
  群の順は、節を登録した順によらず、この順に固定する。
  三つのほかの群の節があれば、その群は三つの後に、初めて現れた順に並べる。
- 「実験的な機能」の群には、上から「panini」、「アシスタント」、「Aleph プラグイン」の三つの節を置く。
  - panini の節は、名前を「実験的な機能」から「panini」に変える。`id` は `experimental` のまま変えない。
  - アシスタントの節と Aleph プラグインの節は、名前と `id` を変えない。
- 「実験的な機能」の群の中の順も、登録した順によらず、この順に固定する。
  この群に三つのほかの節があれば、三つの後に、登録した順に並べる。
- ほかの群の中の順は、今のとおり登録した順とする。
- 「オプション」の群には、この三つの節を残さない。

### 節の中身

- panini の節の中身は変えない。
  トグル「panini で文章を検査する」、パスの行、注記「実験的な機能で、将来のリリースで変えるか廃止する場合があります。」と、誤りの文の出し方は、[ADR 0223](0223-proofread-with-panini-as-an-experiment.md) のとおりとする。
- アシスタントの節の先頭に、同じ注記「実験的な機能で、将来のリリースで変えるか廃止する場合があります。」を足す。
  モデルの一覧を読めたときも、読めずに誤りの文を出すときも、注記を先頭に出す。
  ほかの中身は変えない。
- Aleph プラグインの節は、今の注記を持つので、中身を変えない。

### 文書とそのほか

- 仕様書の設定の節を書き換える。
  - 左の並びの三つの群とその順、「実験的な機能」の群の三つの節とその順を書く。
  - 「実験的な機能」の節を「オプション」の群に置くと書いた段落を、「実験的な機能」の群の「panini」の節の段落に直す。
  - 「文章の検査」の「panini による検査（実験的な機能）」の、トグルと誤りの文の場所を「panini」の節に直す。
  - アシスタントは実験的な機能で、将来のリリースで変えるか廃止する場合があると、アシスタントの節に書く。
  - モデルのダウンロードの場所 (設定の「オプション」の「アシスタント」の節) を、「実験的な機能」の群の「アシスタント」の節に直す。
- README.md と README.ja.md を直す。英語版と日本語版は、同じコミットで直す。
  - 102 行目の panini の場所を、英語版は Settings → “実験的な機能” (Experimental features) → “panini” に、日本語版は設定の「実験的な機能」→「panini」に直す。
  - 116 行目の文の頭に、英語版は “As an experiment,”、日本語版は「実験的な機能として、」を添える。
- コマンドパレットの `設定：実験的な機能` は、`設定：panini` に変わる。
- app/paninimount.ts の先頭のコメントの節の名前を直す。


### 修正する ADR のステータス

この ADR を採択するとき、[ADR 0223](0223-proofread-with-panini-as-an-experiment.md) のステータスを次の値にする。
0223 がそのときまでに `accepted` になっていれば、`superseded-pending` の代わりに `superseded` とする。

```
superseded-pending [{"part":"実装すること の 設定","by":["docs/adr/0225-add-an-experimental-group-to-settings.md"]},{"part":"実装すること の 文書","by":["docs/adr/0225-add-an-experimental-group-to-settings.md"]},{"part":"テスト設計 の A1 の手順","by":["docs/adr/0225-add-an-experimental-group-to-settings.md"]}]
```

0223 の A1 の手順の「実験的な機能」の節は、「実験的な機能」の群の「panini」の節と読み替える。

## 実装しないこと

- アシスタントと Aleph プラグインの振る舞いを変えること。
- 設定の値 (`experimentalPanini`、`paniniPath` など) の名前と扱いを変えること。
- 「Golem・shem・ktav・Sofel」の節に panini の行を足すこと。
  panini の行はトグルと注記を持ち、ほかの道具の行 (版の表示と「再読み込み」) と形が違う。
- panini の版を出すこと。
  手元の panini (`~/.local/bin/panini`) は、`panini --version` に `Unknown command: --version` を返す。

## 不変条件

I1、I2、I5、I6 は並びを作る関数の出力について、I3、I4 は三つの節の登録について成り立つ。

- I1: 群の並びは「オプション」、「Golem」、「実験的な機能」の順である。どの節をどの順で登録しても変わらない。
- I2: 「実験的な機能」の群の節は、`experimental`、`assistant`、`plugins` の順である。登録の順によらない。
- I3: `mountPanini`、`mountAssistantSettings`、`mountPlugins` が登録する節の群は「実験的な機能」である。
- I4: `id` が `experimental` の節の名前は「panini」である。
- I5: 「実験的な機能」の群でない節の、群の中の順は、登録の順のままである。
- I6: 三つのほかの群は「実験的な機能」の後に初めて現れた順で並び、「実験的な機能」の群の三つのほかの節は三つの後に登録の順で並ぶ。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 今の main.ts の順で登録した節の一覧 | 群は「オプション」「Golem」「実験的な機能」、最後の群は panini、アシスタント、Aleph プラグイン | I1, I2 |
| 偽の `ctx` に三つの節を登録した後の `settings` | 三つとも群は「実験的な機能」、`experimental` の名前は「panini」 | I3, I4 |
| Aleph プラグインの節を最初に登録した一覧 | 群の順と、実験的な機能の群の中の順は変わらない | I1, I2 |
| 「実験的な機能」の群の節が一つも無い一覧 | 群の見出しは「オプション」と「Golem」だけ | I1 |
| 「オプション」の節 A、B をこの順に登録した一覧 | 「オプション」の群は A、B の順 | I5 |
| 群「X」の節を最初に登録した一覧 | 群は「オプション」「Golem」「実験的な機能」「X」の順 | I1, I6 |
| 「実験的な機能」の群に `id` が `z` の節を最初に登録した一覧 | その群は `experimental`、`assistant`、`plugins`、`z` の順 | I2, I6 |

## 受けいれ条件

- A1: ビルドしたアプリの設定の画面で、左の並びの最後に「実験的な機能」の群があり、その下に「panini」、「アシスタント」、「Aleph プラグイン」がこの順に並ぶ。「panini」を押すとトグル、パスの行、注記が出て、「アシスタント」を押すと先頭に注記が出る。

## テスト設計

- I1、I2、I5、I6 は、TypeScript のテストで、並びを作る関数に節の一覧を渡して確かめる。
  節の一覧は、`id`、`label`、`group` だけを持つ偽の値で作る。
- I3、I4 は、TypeScript のテストで、偽の `ctx` に `mountPanini` と `mountAssistantSettings` を呼び、`settings` に入った節の `group` と `label` を確かめる。
  `mountPlugins` は節を登録する前に API を待つので、節の定義を返す関数を切り出し、その戻り値の `group` を確かめる。
- テストの名前は `ADR 0225 I1: …` の形にする。
- A1 は、メンテナーが手で確かめる。
  1. ビルドしたアプリで設定の画面を開く。
  2. 左の並びの最後に「実験的な機能」の群があり、「panini」、「アシスタント」、「Aleph プラグイン」の順に並ぶことを見る。
  3. 「panini」を押し、トグル、パスの行、注記が出ることを見る。
  4. 「アシスタント」を押し、先頭に注記が出ることを見る。

## トレードオフ

- アシスタントを実験的な機能と呼ぶので、使い手は、将来変わるか無くなる機能として読む。
  アシスタントの振る舞いは変えない。
- 群の順と、「実験的な機能」の群の中の順を、登録の順から切り離して決める。
  後で節を足す人は、並びを作る関数の決まりを知る必要がある。
  その代わり、main.ts の呼び出しの順を変えても、群の順は動かない。

## 参考文献

- [ADR 0223](0223-proofread-with-panini-as-an-experiment.md)
- [ADR 0017](0017-aleph-plugins.md)
