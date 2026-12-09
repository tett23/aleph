# ADR 0232: Canvas エディタで画像を貼り付ける

Status: superseded-pending [{"part":"実装すること","by":["docs/adr/0233-tell-when-a-pasted-image-cannot-be-inserted.md"],"kind":"supplement"}]

## 文脈

[ADR 0031](0031-paste-images.md) は、クリップボードの画像をシートに貼り付けると、画像をファイルに書き、その参照をシートに差し込むと決めた。
この処理は、エディタの拡張として通常のエディタにだけ取り付けている。
Canvas エディタには、画像の貼り付けを受ける処理が無い。

[ADR 0227](0227-run-panini-in-the-canvas-editor-and-reload-it.md) は、Canvas エディタで動かない拡張を、それぞれ別の ADR で決めるとした。
メンテナーは、扱わないことにした機能も ADR にすることを求めた。
そこで、Canvas エディタでも、通常のエディタと同じく画像を貼り付けられるようにする。

## 調査した事項

調べた版は 402da89 である。

- 画像の貼り付けの拡張は、どの種類のシートにも付き、通常のエディタの本文の要素の `paste` を、捕捉の段で受ける ([app/pasteimagemount.ts:45](https://github.com/tett23/aleph/blob/402da89/app/pasteimagemount.ts#L45)、[58](https://github.com/tett23/aleph/blob/402da89/app/pasteimagemount.ts#L58))。
  クリップボードに文字が無く画像があるときだけ、既定の貼り付けを止める ([app/pasteimagemount.ts:51-53](https://github.com/tett23/aleph/blob/402da89/app/pasteimagemount.ts#L51-L53))。
- 貼り付けられるのは、プロジェクトの章の `gm` と `md` である。
  ほかのシートでは、プロジェクトの外の `gm` なら Golem のプロジェクトの章に貼るように、ほかの種類なら「画像を貼り付けられるのは .gm と .md のシートです」とトーストで知らせる ([app/pasteimagemount.ts:27-28](https://github.com/tett23/aleph/blob/402da89/app/pasteimagemount.ts#L27-L28))。
- 貼り付けを始めたときのキャレットの行の番号を覚え ([app/pasteimagemount.ts:29](https://github.com/tett23/aleph/blob/402da89/app/pasteimagemount.ts#L29))、画像をファイルに書いた後、その時点の本文で差し込む位置を求めて、一つの編集で参照を差し込む ([app/pasteimagemount.ts:37-38](https://github.com/tett23/aleph/blob/402da89/app/pasteimagemount.ts#L37-L38))。
  版は確かめない。
  画像を書けなかったときは、エラーの通知を出す ([app/pasteimagemount.ts:55](https://github.com/tett23/aleph/blob/402da89/app/pasteimagemount.ts#L55))。
- Canvas エディタには、`paste` を受ける処理が無い。
  文字の貼り付けは、入力を受ける `textarea` ([app/editor/canvas-trial/view.ts:52](https://github.com/tett23/aleph/blob/402da89/app/editor/canvas-trial/view.ts#L52)) の既定の入力を、入力の処理が本文に入れて行う ([app/editor/canvas-trial/view.ts:859-869](https://github.com/tett23/aleph/blob/402da89/app/editor/canvas-trial/view.ts#L859-L869))。
  画像だけを貼り付けたときに何が起きるかは未確認である。
- Canvas エディタは、外からの一つの編集を差し込む `applyEdit(edit, revision, reveal)` を持ち ([app/editor/canvas-trial/view.ts:991](https://github.com/tett23/aleph/blob/402da89/app/editor/canvas-trial/view.ts#L991))、選択を `selection()` で、本文の版を `revision()` で返す。
  エンジンは、渡した版が今の版と違うときと、変換の途中のときに、編集を入れない ([canvas-engine/src/lib.rs:305-307](https://github.com/tett23/aleph/blob/402da89/canvas-engine/src/lib.rs#L305-L307))。
  `applyEdit` は、入れたかどうかを返さない。

## 実装すること

- 画像の貼り付けの処理のうち、クリップボードの中身を読んで画像を書き、差し込む文字と位置を決める部分を、エディタの種類によらない関数に分ける。
- Canvas エディタの入力の `textarea` の `paste` を、捕捉の段で受ける。
  クリップボードに文字が無く画像があるときは、シートの種類によらず既定の貼り付けを止め、通常のエディタと同じ処理に渡す。
  貼り付けられないシートでは、通常のエディタと同じトーストで知らせる。
  それ以外は、今のとおり既定の貼り付けに任せる。
- 貼り付けを始めたときのキャレットの行の番号を覚え、画像を書いた後、その時点の本文で差し込む位置を求め、その時点の版で `applyEdit` を呼ぶ。
  呼ぶ前後の `revision()` が同じなら、差し込めなかったとみなす。
  変換の途中で差し込めなかったときは、変換が終わったときに、同じ手順でもう一度差し込む。
- 仕様書の画像の貼り付けの節に、Canvas エディタでも貼り付けられることを書く。

## 実装しないこと

- 画像のファイルのドラッグとドロップを Canvas エディタで受けること。
- 画像の貼り付けの後に、Canvas エディタの中に画像を描くこと。

## 不変条件

- I1：Canvas エディタは、クリップボードに文字が無く画像があるときだけ、シートの種類によらず既定の貼り付けを止める。
- I2：差し込みは、覚えた行の番号と、差し込む時点の本文と版で行う一つの編集である。
- I3：変換の途中で差し込めなかったときは、変換が終わったときに一度だけ差し込む。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `md`、画像だけ | 既定を止めて貼り付ける | I1 |
| `md`、文字と画像 | 既定に任せる | I1 |
| `txt`、画像だけ | 既定を止めて、トーストで知らせる | I1 |
| 画像を書くあいだに本文が変わらない | 覚えた行の後ろに一つの編集で入る | I2 |
| 画像を書くあいだに前の行に 1 行足した | 今の本文で求めた位置に一つの編集で入る | I2 |
| 差し込むときが変換の途中 | 変換が終わった後に 1 回入る | I3 |

## 受けいれ条件

- A1：描画方式を Canvas にし、プロジェクトの章の `.md` で画像をコピーして ⌘V を押すと、画像のファイルができ、キャレットの行の後ろに参照が入る。
- A2：描画方式を Canvas にし、文字をコピーして ⌘V を押すと、今のとおり文字が入る。

## テスト設計

- I1 は、既定の貼り付けを止めるかを決める関数を node のテストで確かめる。
- I2 と I3 は、差し込みの部分を、画像を書く処理と `applyEdit` と `revision()` を差し替えて node のテストで確かめる。
- テストの名前は `ADR 0232 I<番号>: ` で始める。
- A1 と A2 は、試験用の識別子でビルドした Aleph で手で確かめる。
  クリップボードを使うので、確かめる前にメンテナーの許しを得る。
  1. 設定で描画方式を Canvas にする。
  2. 画像をクリップボードにコピーし、プロジェクトの章の `.md` で ⌘V を押し、画像のファイルと参照の行を確かめる (A1)。
  3. 文字をクリップボードにコピーし、同じシートで ⌘V を押し、文字が入ることを確かめる (A2)。

## トレードオフ

- 差し込む位置を、通常のエディタと同じく差し込む時点の本文で求めるので、画像を書くあいだに覚えた行の前が変わると、利用者の思った行とずれることがある。
  通常のエディタと振る舞いを揃えることを選んだ。

## 参考文献

- [ADR 0031: クリップボードの画像を貼り付けて添付する](0031-paste-images.md)
- [ADR 0227: Canvas エディタでも panini で検査し、panini の行に「再読み込み」を置く](0227-run-panini-in-the-canvas-editor-and-reload-it.md)
