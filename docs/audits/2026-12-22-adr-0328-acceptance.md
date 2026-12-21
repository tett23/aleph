# [ADR 0328](../adr/0328-choose-automatic-commits-per-workspace.md) の受けいれ確認

[ADR 0328](../adr/0328-choose-automatic-commits-per-workspace.md) の受けいれ条件 A1〜A3 を macOS の画面で確かめ、すべて満たした。

## 環境

- macOS arm64。`14c7666` と文書のほかは同じ内容のコミット（この後の rebase で番号が変わった）から `npx tauri build --debug --bundles app` で作ったデバッグ版。普段の Aleph の設定に触れないよう、識別子を `dev.tett23.aleph.adr0328` に替えた。
- 使い捨てのリポジトリを二つ作った。`novel` はルートを、`project` は途中のフォルダ `project/samples` をワークスペースとして登録した。`config.json` には `workspaces` だけを書き、`workspaceAutoCommit` は置かなかった。

## 結果

| 条件 | 操作 | 結果 | 判定 |
| --- | --- | --- | --- |
| A1 | 設定の「ワークスペース」を開いた | `novel` と `samples` のスイッチがどちらもオンで、文は「まだ自動でコミットしていません」だった | 満たす |
| A2 | `samples` のスイッチを切り、`novel/README.md`、`project/samples/a.md`、`project/README.md` を変えて起動し直した | `novel` だけに `Autosave 2026-12-22` ができた。`project` のコミットは増えず、変更は二つとも未コミットのまま残った | 満たす |
| A3 | `samples` のスイッチを入れて起動し直した | `project` に `Autosave 2026-12-22` ができ、含むファイルは `samples/a.md` だけだった。ワークスペースの外の `project/README.md` は未コミットのまま残った | 満たす |

A2 の後の設定の画面では、`samples` の文は「自動コミットを切っています」、`novel` の文は「最後の自動コミット：2026-12-22」だった。
