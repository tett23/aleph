# ADR 0276: 別ウィンドウに移した差分は、メインウィンドウが Git から読む

Status: accepted-pending

## 文脈

[ADR 0196](0196-move-sheet-tabs-to-a-separate-window.md) の「差分とフォント見本のタブ」は、ワークスペースの差分のタブを移したとき、別ウィンドウが差分を読んで描くと決めた。
一方、[ADR 0214](0214-share-app-commands-between-sheet-and-tab-windows.md) I2 は、`tab-*` のウィンドウが許すアプリのコマンドを十と共通の四つに限り、`allow-git-operation` を足すとテストが落ちると定めた。
[ADR 0175](0175-open-any-tab-in-a-separate-window.md) I5 も、切り離しで IPC の権限を足さないと定める。
差分を読むには Git の操作が要るので、二つの決定は同時には成り立たない。

## 調査した事項

2026-12-14 に、main の 163a0e1 から作ったデバッグ版で、変更のあるリポジトリのワークスペースの差分のタブを「別ウィンドウで開く」で移した。
移したウィンドウは、差分の代わりに次の失敗を出した。

```
git_operation not allowed on window "tab-…", webview "tab-…", URL: local allowed on: [windows: "main", URL: local] referenced by: capability: main, permission: allow-git-operation
```

「タブに戻す」で戻したタブは、メインウィンドウで差分を正しく描いた。
同じ版で、プレビュー、原稿、フォント見本のタブは移して戻せた。

別ウィンドウは、ワークスペースの差分を `drawWorkspaceDiff` で描く ([app/tab-window-views.ts:36-40](https://github.com/tett23/aleph/blob/163a0e1a93f9d70120f9a4cab150667381792664/app/tab-window-views.ts#L36-L40))。
`drawWorkspaceDiff` は、リポジトリ、状態、ファイルごとの差分を、`git_operation` で呼んで読む ([app/difftab/mount.ts:115-136](https://github.com/tett23/aleph/blob/163a0e1a93f9d70120f9a4cab150667381792664/app/difftab/mount.ts#L115-L136))。
スナップショットの差分は、元の文と現在の文をメインウィンドウに求める (`source`) ので、別ウィンドウに Git の権限は要らない ([app/tab-window-state.ts:19-36](https://github.com/tett23/aleph/blob/163a0e1a93f9d70120f9a4cab150667381792664/app/tab-window-state.ts#L19-L36))。
`tab-*` と `sheet-*` の組 `window-tab` は、`allow-git-operation` を持たない ([src-tauri/permissions/windows.toml](https://github.com/tett23/aleph/blob/163a0e1a93f9d70120f9a4cab150667381792664/src-tauri/permissions/windows.toml))。

## 実装すること

### メインウィンドウが差分を読む

ワークスペースの差分のタブを移したとき、差分はメインウィンドウが Git から読み、結果を別ウィンドウに送る。
別ウィンドウは、`TabToMain` に `diff` (ワークスペースの差分を求める) を足し、メインウィンドウはその答えとして `TabToWindow` の `diff` を送る。
答えは、リポジトリでないこと、Git の失敗の文、または、状態の一覧とファイルごとの差分のいずれかである。
メインウィンドウは、移したタブの状態にあるワークスペースだけを読み、別ウィンドウが名乗るパスは使わない。
別ウィンドウは、答えをメインウィンドウのタブと同じ HTML で、[ADR 0115](0115-isolate-tabs-and-authorize-ipc.md) の隔離した枠に描く。
「再読み込み」は、メインウィンドウに読み直しを求める。

読む処理と描く処理を分け、メインウィンドウのタブと別ウィンドウで同じ読む処理を使う。
メインウィンドウのタブの差分の読み方と描き方は変えない。

### 権限

権限は、[ADR 0214](0214-share-app-commands-between-sheet-and-tab-windows.md) I2 と [ADR 0175](0175-open-any-tab-in-a-separate-window.md) I5 の決定のまま変えない。
この ADR は、それらの決定を変えずに差分を移せるようにするものである。

### [ADR 0196](0196-move-sheet-tabs-to-a-separate-window.md) の扱い

この ADR は、[ADR 0196](0196-move-sheet-tabs-to-a-separate-window.md) の「差分とフォント見本のタブ」のうち、ワークスペースの差分を別ウィンドウが読むという一文だけを補う。
タブを移す手順、ファイルのリンク、スナップショットの差分、フォント見本は、[ADR 0196](0196-move-sheet-tabs-to-a-separate-window.md) の決定のままとする。
採択するとき、[ADR 0196](0196-move-sheet-tabs-to-a-separate-window.md) のステータスを次にする。

```
superseded [{"part":"差分とフォント見本のタブ","by":["docs/adr/0276-read-the-moved-diff-in-the-main-window.md"],"kind":"supplement"}]
```

## 実装しないこと

- `tab-*` や `sheet-*` のウィンドウに Git の操作を許すこと。
- 差分の中身や表示を変えること。
- メインウィンドウが閉じた後に、別ウィンドウで差分を読み直すこと。

## 不変条件

- I1: 別ウィンドウに移したワークスペースの差分は、`git_operation` を呼ばずに描かれる。
- I2: メインウィンドウは、移したタブの状態にあるワークスペースだけを読み、別ウィンドウの求めにあるパスや値で読む先を変えない。
- I3: 同じワークスペースの同じ変更について、別ウィンドウに描く差分は、メインウィンドウのタブに描く差分と同じ HTML である。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 変更のあるリポジトリの差分のタブを移す | 別ウィンドウに差分が出る。Git の操作は別ウィンドウから呼ばれない | I1, I3 |
| 変更の無いリポジトリの差分のタブを移す | 「HEAD との差分はありません」と出る | I1, I3 |
| リポジトリでないワークスペースの差分のタブを移す | リポジトリでないと出る | I1, I3 |
| 別ウィンドウが `diff` の求めに別のパスを含める | 移したタブのワークスペースを読む | I2 |
| 別ウィンドウで「再読み込み」を押す | メインウィンドウが読み直し、新しい差分が出る | I1, I3 |

## 受けいれ条件

- A1: macOS のデバッグ版で、変更のあるリポジトリの差分のタブを右クリックから別ウィンドウに移すと、差分が出て、ファイル名からファイルを開ける。「タブに戻す」で元の位置に戻る。

## テスト設計

I1 と I2 は、`createTabHost` と `createTabGuest` の組に、読む処理の偽物を渡すテストにする。別ウィンドウ側のモジュールが `git-ipc.ts` を取り込まないことも確かめる。
I3 は、同じ状態の一覧と差分から、メインウィンドウの経路と別ウィンドウの経路で作る HTML が等しいことを確かめる。
A1 は、受けいれ条件の手順で確かめ、結果を `docs/audits/` に記録する。
テスト名には `ADR 0276 I1: ` のように番号を付ける。

## トレードオフ

メインウィンドウが閉じていると、移した差分は読み直せない。
その代わりに、`tab-*` のウィンドウに Git の操作を許さずに済み、[ADR 0214](0214-share-app-commands-between-sheet-and-tab-windows.md) と [ADR 0175](0175-open-any-tab-in-a-separate-window.md) I5 の権限の決定を保てる。
別ウィンドウに `allow-git-operation` を許す案は、実装は小さいが、シートのウィンドウにも同じ権限が付く ([ADR 0214](0214-share-app-commands-between-sheet-and-tab-windows.md) I1)。

## 参考文献

- [ADR 0115](0115-isolate-tabs-and-authorize-ipc.md)
- [ADR 0175](0175-open-any-tab-in-a-separate-window.md)
- [ADR 0196](0196-move-sheet-tabs-to-a-separate-window.md)
- [ADR 0205](0205-limit-app-commands-per-window.md)
- [ADR 0214](0214-share-app-commands-between-sheet-and-tab-windows.md)
