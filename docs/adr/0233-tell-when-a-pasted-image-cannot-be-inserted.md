# ADR 0233: 貼り付けた画像の参照を差し込めなかったときに知らせる

Status: accepted-pending

## 文脈

[ADR 0232](0232-paste-images-in-the-canvas-editor.md) は、Canvas エディタでも画像を貼り付けられるようにした。
Canvas エディタは、画像をファイルに書いた後、シートに参照を差し込む。
差し込みがエンジンに断られたときは、IME の変換が終わるのを待って、一度だけ差し込み直す。

しかし、差し込めなかったとき、Aleph は何も知らせない。
画像のファイルはできているのに、シートに参照が入らず、書き手は何が起きたかを知る手がかりを持たない。
[ADR 0232](0232-paste-images-in-the-canvas-editor.md) の実装では、知らせる文を一度足したが、画面に届く文は仕様書の一覧に載せる決まり ([ADR 0189](0189-say-what-to-do-next-in-error-messages.md)) があり、ADR に無い文だったので外した。
メンテナーは、この場合の知らせ方を ADR で決めることを求めた。

## 調査した事項

調べた版は 135c80b である。

- 貼り付けは、エディタによらず `pasteImage` が受け持つ ([app/pasteimagemount.ts:43-61](https://github.com/tett23/aleph/blob/135c80b/app/pasteimagemount.ts#L43-L61))。
  画像を書いた後、エディタから渡された `insert` を呼び、差し込めたときだけ成功のトーストを出す。
  差し込めなかったときは何もしない。
  画像を書けなかったときは、「貼り付けた画像をファイルに書けませんでした。…」のエラーの通知を出す。
- `pasteAtLine` は、書いた画像の参照を内側で使い、差し込めたかどうかだけを返す ([app/pasteimage.ts:70-74](https://github.com/tett23/aleph/blob/135c80b/app/pasteimage.ts#L70-L74))。
  参照は、`.md` ではシートのフォルダからの `images/<名前>`、`.gm` ではプロジェクトからの `images/<名前>` である ([app/pasteimage.ts:22-26](https://github.com/tett23/aleph/blob/135c80b/app/pasteimage.ts#L22-L26)、[app/pasteimagemount.ts:31-33](https://github.com/tett23/aleph/blob/135c80b/app/pasteimagemount.ts#L31-L33))。
- 通常のエディタの `insert` は、いつも差し込み、`true` を返す ([app/pasteimagemount.ts:68-72](https://github.com/tett23/aleph/blob/135c80b/app/pasteimagemount.ts#L68-L72))。
- Canvas エディタの `insert` は `insertOnce` で、次のときに `false` を返す ([app/editor/canvas-trial/paste-image.ts:28-32](https://github.com/tett23/aleph/blob/135c80b/app/editor/canvas-trial/paste-image.ts#L28-L32)、[app/editor/canvas-trial/host.ts:207-211](https://github.com/tett23/aleph/blob/135c80b/app/editor/canvas-trial/host.ts#L207-L211))。
  - エンジンが差し込みを断り、変換の途中でもないとき。
    エンジンが断るのは、版が違うとき、変換の途中のとき、位置が逆のときだけで ([canvas-engine/src/lib.rs:305-307](https://github.com/tett23/aleph/blob/135c80b/canvas-engine/src/lib.rs#L305-L307))、`insertOnce` は今の版を渡すので、このときはまず起きない。
  - 変換が終わった後の差し込み直しも断られたとき (続けて別の変換が始まったときなど)。
  - 画像を書いているあいだに、Canvas エディタが閉じられたとき。
- 変換の終わりを待つ差し込みは、Canvas エディタを閉じると呼ばれないまま残る。
  待つ関数は `host.ts` の中の列 `afterComposition` に積まれ、`onCompositionEnd` でだけ呼ばれる ([app/editor/canvas-trial/host.ts:199-206](https://github.com/tett23/aleph/blob/135c80b/app/editor/canvas-trial/host.ts#L199-L206)、[647-651](https://github.com/tett23/aleph/blob/135c80b/app/editor/canvas-trial/host.ts#L647-L651))。
  `destroy()` はこの列を扱わず ([app/editor/canvas-trial/host.ts:549-567](https://github.com/tett23/aleph/blob/135c80b/app/editor/canvas-trial/host.ts#L549-L567))、閉じると `compositionend` の受け手も外れる ([app/editor/canvas-trial/view.ts:131-132](https://github.com/tett23/aleph/blob/135c80b/app/editor/canvas-trial/view.ts#L131-L132))。
  そのため、`pasteImage` の結果は決まらず、成功のトーストも出ない。
- 画面に届く文は、仕様書の「エラーと警告の文」の一覧に載せ、何が起きたかと次の一手を書く ([ADR 0189](0189-say-what-to-do-next-in-error-messages.md))。
  一覧に無い文は、`app/error-messages-check.ts` の検査で落ちる。
  貼り付けの文は、一覧の「ファイル」の種類に置き、その対象のファイルに `app/pasteimagemount.ts` が含まれる ([docs/specifications.md:1509](https://github.com/tett23/aleph/blob/135c80b/docs/specifications.md?plain=1#L1509))。

## 実装すること

- `pasteAtLine` は、差し込めたかどうかに加えて、書いた画像の参照を返す。
- `pasteImage` は、画像を書けたのに差し込めなかったとき、次のエラーの通知を、消えない通知として出す。
  `<参照>` には、差し込むはずだった参照 (`.md` はシートのフォルダから、`.gm` はプロジェクトからのパス) を、`、` でつないで入れる。

  `貼り付けた画像を保存しましたが、シートに参照を差し込めませんでした。シートを開き、次の画像への参照を書いてください：<参照>`

- 変換の終わりを待つ差し込みの列を、登録、変換の終わりでの呼び出し、閉じたときの後始末を持つ関数として `paste-image.ts` に分ける。
  Canvas エディタは、`destroy()` のときに、待っている差し込みを、差し込めなかったとして終える。
- 仕様書の「エラーと警告の文」の「ファイル」の一覧にこの文を足す。
  画像の貼り付けの節の「差し込めたときだけ、通常のエディタと同じトーストを出す」に続けて、差し込めなかったときの通知を書く。
- [ADR 0232](0232-paste-images-in-the-canvas-editor.md) のステータスの行を、`superseded-pending [{"part":"実装すること","by":["docs/adr/0233-tell-when-a-pasted-image-cannot-be-inserted.md"],"kind":"supplement"}]` にする。

## 実装しないこと

- 差し込めなかったときに、書いた画像のファイルを消すこと。
  画像は書き手がクリップボードから貼ったものであり、消すと取り戻せない。
- 二度目の差し込み直し。
  変換の終わりを待っても断られるのは、続けて別の変換が始まったときなどで、待ち続けると差し込む位置が書き手の思った位置から離れていく。
- 差し込めなかった理由ごとに文を分けること。
  どの理由でも、画像は保存済みで、書き手が参照を書けば済むためである。

## 不変条件

- I1：`pasteImage` は、画像を書けて差し込めなかったとき、上の文の通知を一度だけ出し、成功のトーストを出さない。
- I2：差し込めたときは、この通知を出さない。
- I3：閉じたときに待っていた差し込みは、差し込まずに `false` で終わる。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 画像 1 枚、差し込めない | 通知 1 回、`<参照>` は 1 つ、トースト 0 回 | I1 |
| 画像 2 枚、差し込めない | 通知 1 回、`<参照>` は 2 つを `、` でつないだもの | I1 |
| 画像 1 枚、差し込めた | 通知 0 回、トースト 1 回 | I2 |
| 待っているあいだに閉じ、その後に変換の終わりが来る | 差し込みは 0 回、`false` で終わる | I3 |

## 受けいれ条件

なし。
差し込めなかったときに至る経路 (変換の終わりの直後に別の変換が始まる、画像を書く数ミリ秒のあいだに閉じる) は、手で狙って起こせない。
振る舞いは、不変条件のテストで確かめる。

## テスト設計

- I1 と I2 は、`pasteImage` の結果を扱う部分を、画像を書く処理と通知とトーストを差し替えた関数に分け、node のテストで確かめる。
- I3 は、`paste-image.ts` に分けた待つ差し込みの列を、node のテストで確かめる。
- テストの名前は `ADR 0233 I<番号>: ` で始める。
- 仕様書の一覧に文を足したことは、今ある `app/error-messages-check.ts` の検査で確かめる。

## トレードオフ

- 差し込めなかったときに画像を消さないので、書き手が参照を書かずに貼り直すと、同じ画像のファイルが二つできる。
  通知の文で、参照を書くように促す。
- 通常のエディタの差し込みは失敗しないので、この通知は、いまは Canvas エディタでだけ出る。

## 参考文献

- [ADR 0031: クリップボードの画像を貼り付けて添付する](0031-paste-images.md)
- [ADR 0189: エラーと警告の文に、何が起きたかと、次に何をすればよいかを書く](0189-say-what-to-do-next-in-error-messages.md)
- [ADR 0232: Canvas エディタで画像を貼り付ける](0232-paste-images-in-the-canvas-editor.md)
