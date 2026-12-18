# ADR 0303: ボタンで解決できる問題の通知をトースト消失後も診断パネルに残して実行可能にする

Status: accepted-pending

## 文脈

通知に解決用の操作ボタン（`actions`）を付けた場合、トーストが時間経過や自動消去で画面から消えるとボタンも押せなくなる。
書き手が後から「診断」パネルを開いたときにも、ボタンで解決できる問題はそのまま診断上で操作できるようにしたい。

## 調査した事項

- [notify.ts](../../app/notify.ts) L118-133 の `close` は通知を非表示（`n.live = false`）にするときに `n.actions = []` へ空にしており、L279 の `act` も `n?.live ? n.actions[index] : undefined` として `live` 中しかボタンを実行できない。
- [problemsmount.ts](../../app/problemsmount.ts) L127-130 の `noteRow` は `n.live && n.actions.length` の条件でボタンを描画しているため、トーストが消えた後は診断パネル（「履歴」／診断の通知欄）から解決ボタンが消える。また `<span class="btn">` を使っており、`<button type="button">` になっていない。

## 実装すること

1. [notify.ts](../../app/notify.ts) で、時間経過または非ユーザー操作でトーストを閉じる（`close(id, false)`）ときは `n.actions` を保持し、ユーザー自身が明示的に閉じた（`byUser === true`）とき、またはアクションを実行して解決したときのみ `n.actions` をクリアする。
2. [notify.ts](../../app/notify.ts) の `act(id, index)` は `n.live` に限らず `n?.actions[index]` が存在すれば実行できるようにする。
3. [problemsmount.ts](../../app/problemsmount.ts) の `noteRow` は `n.actions.length > 0` であれば `n.live` でなくてもボタンを表示し、要素を `<button type="button" class="btn...">` としてキーボード・スクリーンリーダーからも操作可能にする。
4. 実装と同時に [仕様書](../specifications.md) を更新する（[ADR 0272](0272-keep-the-specification-out-of-the-readme.md) に従い README は変更しない）。

## 実装しないこと

- `actions` を持たない通常のお知らせトーストへのボタン追加や、アプリ再起動をまたぐアクション関数の永続化。

## 不変条件

- I1: `actions` を持つ通知は、トーストが自動消去されて `live === false` になっても `n.actions` を保持し、診断パネル上でボタンが表示・実行できる。
- I2: ユーザーが通知を明示的に閉じる（`byUser === true`）か解決ボタンを実行すると、ボタンは消去される。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `actions` 付き通知のトーストが時間経過で消える | `n.live === false` でも `n.actions` が残り、診断パネルから実行できる | I1 |
| ユーザーが明示的に閉じるかボタンを押す | `n.actions` が空になりボタンが消える | I2 |

## 受けいれ条件

- A1: ボタン付きの問題通知を出した状態でトーストが消えたあと、診断パネル上に解決ボタンが残り、クリックして問題を解決できること。

## テスト設計

- I1・I2 は [app/notify.test.ts](../../app/notify.test.ts) および [app/problems.test.ts](../../app/problems.test.ts)（または診断マウントテスト）で、自動消去後の `actions` 保持、`act()` 実行、および `noteRow` の `<button>` 描画を検証する。

## トレードオフ

トースト消失後も解決アクションのクロージャをメモリ上に保持するため、大量のボタン付き通知を閉じずに溜め込むと参照が残るが、ユーザーが明示的に閉じるかボタンを押した時点で解放される。

## 参考文献

- なし
