# ADR 0131: 二字以上を選んで付けるルビを一つのグループルビにする

Status: accepted

## 文脈

熟字訓 (「五月雨」を「さみだれ」と読むなど) では、書き手は、選んだ語の全体に一つの読みを付けたい。
字ごとに読みを分けると、熟字訓の読みを正しく書けない。

Aleph でルビを付ける操作は二つある。
一つは、[ADR 0191](0191-editor-formatting-toolbar.md) の書式のツールバーのルビの項目である。
もう一つは、[ADR 0129](0129-app-context-menus.md) の右クリックのメニューで、Golem LSP が返すルビのコードアクションである。

この ADR は、どちらの操作でも、二字以上の選択に一つの読みを付けることを不変条件として決め、テストで固定する。

## 調査した事項

Golem の記法では、ルビのコマンドは親文字と読みを一つずつ持ち、組に入らない単独のルビは、親文字が二字以上ならグループルビとして組む ([Golem のマニュアルのルビ](https://github.com/tett23/golem/blob/c6b4236ae4dd780dfb5b4affc7c231d0fe92aa79/docs/markup.md#L1565-L1604))。

ツールバーのルビの項目は、選んだ語の全体を `[ruby 読み: 語]` で包む ([docs/specifications.md:594](https://github.com/tett23/aleph/blob/ca9b02ce07803b6fd2cff95fe6afcee938321d0c/docs/specifications.md#L594))。

右クリックのメニューは、選択範囲を一つの `range` にして `textDocument/codeAction` を求める ([app/lsp/context-actions.ts:7-21](https://github.com/tett23/aleph/blob/ca9b02ce07803b6fd2cff95fe6afcee938321d0c/app/lsp/context-actions.ts#L7-L21)、[app/lsp/mount.ts:305-317](https://github.com/tett23/aleph/blob/ca9b02ce07803b6fd2cff95fe6afcee938321d0c/app/lsp/mount.ts#L305-L317))。
Golem LSP は、同じ行の一つの段落の選択に「仮の読みでルビを付ける」コードアクションを返し、その編集は選択範囲を読みが「よみ」のルビに置き換える ([Golem の docs/specifications.md:10067-10069](https://github.com/tett23/golem/blob/26138780b1bdf1d7db4de74804e70248619a697a/docs/specifications.md#L10067-L10069))。

したがって、main の時点で、どちらの操作も二字以上の選択に一つのルビを付けている。
どちらの性質も、すでにテストで確かめている。
選択の全体を一つの `range` で渡すことは [app/context-menu.test.ts:65-78](https://github.com/tett23/aleph/blob/ca9b02ce07803b6fd2cff95fe6afcee938321d0c/app/context-menu.test.ts#L65-L78) が確かめている。
三字の「五月雨」を一つのルビで包むことは [app/format.test.ts:22-26](https://github.com/tett23/aleph/blob/ca9b02ce07803b6fd2cff95fe6afcee938321d0c/app/format.test.ts#L22-L26) ([ADR 0191](0191-editor-formatting-toolbar.md) I1) が確かめている。

Canvas の試験の画面には、「五月雨」を選んだときだけ出る「グループルビを適用（試験用）」の項目がある ([app/editor/canvas-trial/host.ts:192](https://github.com/tett23/aleph/blob/ca9b02ce07803b6fd2cff95fe6afcee938321d0c/app/editor/canvas-trial/host.ts#L192))。

## 実装すること

ツールバーのルビの項目と、右クリックのメニューのルビのコードアクションは、二字以上の選択に、選んだ文字の全体を親文字とする一つのルビを付ける。
右クリックのメニューは、選択範囲を分けずに一つの範囲で Golem LSP に渡し、LSP が返した編集をそのまま当てる。

振る舞いもテストも、main の時点で満たしている。
この ADR は、この性質を決めたことを記録し、後の変更で崩さないための根拠にする。
コードの変更はしない。

## 実装しないこと

- Aleph に読みの辞書を持たせること。読みは書き手が入れるか、Golem LSP が返す。
- 一字ずつ読みを付けるモノルビの操作。
- Canvas の試験の画面の項目を変えること。

## 不変条件

- I1: 右クリックのメニューのルビは、選択範囲の始まりと終わりを一つの `range` にして Golem LSP に渡す。
- I2: ツールバーのルビの項目は、選んだ文字の全体を一つの `[ruby 読み: 語]` の親文字にする。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 「五月雨」の三字を選んで右クリック | `range` が一つで、三字の始まりと終わりを指す | I1 |
| 一字の「雨」を選んで右クリック | `range` が一つで、その一字を指す | I1 |
| 「五月雨」を選んでツールバーのルビ、読み「さみだれ」 | `[ruby さみだれ: 五月雨]` | I2 |

## 受けいれ条件

- A1: `.gm` の原稿で「五月雨」を選び、右クリックのメニューの「仮の読みでルビを付ける」を選ぶと、三字の全体が一つのルビの親文字になる。

## テスト設計

I1 は app/context-menu.test.ts の `contextActionParams` のテストで、I2 は app/format.test.ts の [ADR 0191](0191-editor-formatting-toolbar.md) I1 のテストで確かめる。

A1 は、macOS のデバッグ版で、Golem LSP をつないだ `.gm` の原稿で手で確かめる。

## トレードオフ

振る舞いもコードも変えないので、この ADR の価値は、決定を記録することだけにある。
この ADR を却下しても、いまの振る舞いは変わらない。

## 参考文献

- [ADR 0129](0129-app-context-menus.md)
- [ADR 0191](0191-editor-formatting-toolbar.md)
- [Golem のマニュアルのルビ](https://github.com/tett23/golem/blob/c6b4236ae4dd780dfb5b4affc7c231d0fe92aa79/docs/markup.md#L1565-L1604)
