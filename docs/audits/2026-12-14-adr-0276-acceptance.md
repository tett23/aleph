# [ADR 0276](../adr/0276-read-the-moved-diff-in-the-main-window.md) と [ADR 0175](../adr/0175-open-any-tab-in-a-separate-window.md) の受けいれ条件の手による確かめ

macOS 27.0 の dione4 で、2 つのデバッグ版を使って確かめた。
[ADR 0276](../adr/0276-read-the-moved-diff-in-the-main-window.md) の A1 は、[PR 409](https://github.com/tett23/aleph/pull/409) のコミット b9cee49 から作った版で確かめ、満たした。
[ADR 0175](../adr/0175-open-any-tab-in-a-separate-window.md) の A1 は、[PR 403](https://github.com/tett23/aleph/pull/403) のコミット 0e8f9a9 から作った版と b9cee49 から作った版で、タブの種類の一部を確かめた。
[ADR 0276](../adr/0276-read-the-moved-diff-in-the-main-window.md) のステータスは accepted にする。
[ADR 0175](../adr/0175-open-any-tab-in-a-separate-window.md) のステータスは、確かめていない条件が残るので変えない。

## 環境

環境は [2026-12-14 の ADR 0115 の記録](2026-12-14-adr-0115-acceptance-partial.md) と同じである。
HOME を一時フォルダに替えて起動し、ワークスペースには、プロジェクト `book` と `notes.md` を置いた Git のリポジトリを使った。
タブを移す「別ウィンドウで開く」はタブの右クリックのメニューにしかないので、Claude の画面全体の操作で行った。

## 結果

| 条件 | 版 | 操作 | 結果 |
| --- | --- | --- | --- |
| 0276 A1 | b9cee49 | `notes.md` に変更のあるワークスペースの差分のタブを、右クリックの「移動と表示」から「別ウィンドウで開く」で移した | 「差分 — ws」のウィンドウが開き、`notes.md` の差分がメインウィンドウのタブと同じ形で出た。Git の権限の失敗は出なかった |
| 0276 A1 | b9cee49 | ディスクで `book/chapters/one.gm` に行を足し、移したウィンドウの「再読み込み」を押した | 差分が 2 ファイルになり、足した行が出た |
| 0276 A1 | b9cee49 | 移したウィンドウで差分のファイル名 `book/chapters/one.gm` を押した | メインウィンドウで `book/chapters/one.gm` が開いた |
| 0276 A1 | b9cee49 | 移したウィンドウの「タブに戻す」を押した | ウィンドウが閉じ、差分のタブが元のペインの元の位置に戻り、2 ファイルの差分を出した |
| 0175 A1 | 0e8f9a9 | プレビュー、原稿 (`notes.md`)、フォント見本 (「book の全フォント」) のタブを、それぞれ別ウィンドウに移して戻した | どれも別ウィンドウに出て、元の位置に戻った |
| 0175 A1 | 0e8f9a9 | 差分のタブを別ウィンドウに移した | 差分の代わりに `git_operation not allowed on window "tab-…"` の失敗が出た。これを受けて [ADR 0276](../adr/0276-read-the-moved-diff-in-the-main-window.md) を決めた |
| 0175 A1 | b9cee49 | 差分のタブを別ウィンドウに移した | 上の 0276 A1 の行のとおり、差分が出た |

## 確かめていないこと

- [ADR 0175](../adr/0175-open-any-tab-in-a-separate-window.md) A1 のプロットのタブ: 試したワークスペースに `plot.csv` が無かった。
- [ADR 0175](../adr/0175-open-any-tab-in-a-separate-window.md) A2: 移した原稿のウィンドウで書いた文は、戻した後も残った。ただし、自動保存が移す前に書くので、未保存の変更を保ったまま戻したことは区別できなかった。
