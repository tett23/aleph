# ADR 0166: ライブラリのフォント見本を入力が止まってから描く

Status: accepted-pending

## 文脈

ライブラリの「検索」でカタログか取り込み済みのフォントを選ぶと、詳細欄に見本文の入力欄と見本が出る ([ADR 0164](0164-refine-the-catalog-font-specimen-panel.md)、[ADR 0180](0180-preview-imported-fonts.md))。
いまは、日本語の IME で変換しているあいだも、打つたびに見本を描き直す。
そのため、変換の途中の読みの文字が見本に出て、見本がちらつく。

この ADR は、ライブラリの「検索」の詳細欄の見本を、書き手が入力を止めてから描くようにする。

## 調査した事項

詳細欄の入力欄は、`input` のたびに見本の描画を呼ぶ ([app/library-ktav.ts:158-161](https://github.com/tett23/aleph/blob/ca9b02ce07803b6fd2cff95fe6afcee938321d0c/app/library-ktav.ts#L158-L161))。
IME の変換の始まりと終わり (`compositionstart`、`compositionend`) は扱っていない (`rg composition app/library-ktav.ts` で 0 件)。

見本の描画は `createSpecimenRenderer` が受け持つ ([app/font-specimen-canvas.ts:59-89](https://github.com/tett23/aleph/blob/ca9b02ce07803b6fd2cff95fe6afcee938321d0c/app/font-specimen-canvas.ts#L59-L89))。
これは、描画の要求に世代の番号を付け、最後の要求から 120 ミリ秒たってから Sofel に描かせる。
世代が古くなった結果は捨てる。
`mountSofelSpecimen` は、待っているあいだ (`busy`) に、前の見本を消して「フォント見本を描画しています…」を出す ([app/font-specimen-canvas.ts:105-111](https://github.com/tett23/aleph/blob/ca9b02ce07803b6fd2cff95fe6afcee938321d0c/app/font-specimen-canvas.ts#L105-L111))。

## 実装すること

### 待つ時間

「検索」の詳細欄の見本は、最後の編集か、IME の変換の確定から 1,000 ミリ秒たってから描く。
編集のたびに、待つ時間を数え直す。
1,000 ミリ秒は、変換の候補を選び直す間を見込んだ値である。

次の二つは待たずに描く。

- フォントを選んで詳細欄を開いたときの、最初の見本。
- 入力欄を空にしたときの、見本の消去。

### 変換のあいだ

IME の変換を始めたら、待っている描画と、まだ届いていない描画の結果を捨てる。
変換のあいだの文字は描かない。
変換を確定したら、確定した文字で待つ時間を数え始める。

### 待つあいだの表示

待っているあいだと描いているあいだは、同じフォントの前の見本を出し続ける。
フォントを切り替えたときは、前のフォントの見本を出さない。

### 範囲

この ADR は、「検索」の詳細欄の見本だけを変える。
ライブラリのフォントのアセットの詳細と拡大表示の見本 ([app/library-view.ts:338](https://github.com/tett23/aleph/blob/ca9b02ce07803b6fd2cff95fe6afcee938321d0c/app/library-view.ts#L338)、[app/library-view.ts:567](https://github.com/tett23/aleph/blob/ca9b02ce07803b6fd2cff95fe6afcee938321d0c/app/library-view.ts#L567)) と、見本のタブ ([ADR 0127](0127-font-specimen-editor-tabs.md)) の待つ時間は変えない。

## 実装しないこと

- 待つ時間を設定で変えること。
- 変換のあいだの文字を見本に出すこと。

## 不変条件

- I1: 編集による描画の要求は、最後の編集か変換の確定から 1,000 ミリ秒より前には送らない。
- I2: 変換を始めてから確定するまで、描画の要求を送らず、前の見本を出し続ける。
- I3: フォントの切り替えか次の編集で古くなった描画の結果は、表示しない。
- I4: 最初の見本と空欄の消去は、待たずに行う。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 最後の編集から 999 ミリ秒 | 要求を送らず、前の見本を出す | I1 |
| 最後の編集から 1,000 ミリ秒 | 要求を一度送る | I1 |
| 変換のあいだに 1,000 ミリ秒たつ | 要求を送らない | I2 |
| 変換を確定してから 1,000 ミリ秒 | 確定した文字で要求を一度送る | I1, I2 |
| 古い描画の結果が、次の編集の後に届く | その結果を表示しない | I3 |
| 描画のあいだに別のフォントを選ぶ | 前のフォントの結果を表示しない | I3 |
| フォントを選んで詳細欄を開く | 待たずに要求を送る | I4 |
| 入力欄を空にする | 待たずに見本を消す | I4 |

## 受けいれ条件

- A1: macOS の日本語 IME で見本文を打つと、変換のあいだは見本が変わらず、確定から約 1 秒後に確定した文字の見本が出る。

## テスト設計

テスト用の時計を使う TypeScript のテストで、待つ時間、変換のあいだの取り消し、古い結果の破棄、最初の見本と消去を確かめる (I1、I2、I3、I4)。

A1 は、macOS のデバッグ版で、カタログのフォントを選び、日本語の IME で変換と確定をして手で確かめる。

## トレードオフ

変換の途中の文字が見本に出なくなり、見本のちらつきが減る。
一方で、打ち終えてから見本が変わるまで約 1 秒待つ。
ほかの見本は 120 ミリ秒のままなので、場所によって待つ時間が違う。

## 参考文献

- [ADR 0092](0092-ime-escape-isolation.md)
- [ADR 0127](0127-font-specimen-editor-tabs.md)
- [ADR 0159](0159-render-font-specimens-with-sofel.md)
- [ADR 0164](0164-refine-the-catalog-font-specimen-panel.md)
- [ADR 0180](0180-preview-imported-fonts.md)
