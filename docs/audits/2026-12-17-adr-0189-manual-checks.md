# [ADR 0189](../adr/0189-say-what-to-do-next-in-error-messages.md) の受けいれ条件の確かめ

macOS で隔離デバッグ版（`dev.tett23.aleph.accept`）による実機確認と、`main`（コミット `af946da`）での仕様書および自動テストの確認を行った。
[ADR 0189](../adr/0189-say-what-to-do-next-in-error-messages.md) の受けいれ条件 A1 と A2 をすべて満たしたため、同 ADR のステータスを `accepted` にする。

## 環境

- アプリ識別子を一時識別子（`dev.tett23.aleph.accept`）に分け、普段の設定やワークスペースと隔離したデバッグ版で起動した。
- 自動テストは `main`（`af946da`）で実行した（`node --test app/error-messages.test.ts` 47件合格、`cargo test --manifest-path src-tauri/Cargo.toml adr0189` 67件合格）。

## 結果

| 条件 | 確認対象 | 結果 |
| --- | --- | --- |
| A1 | 出力フォント未登録時の通知 | 「`fonts/NotoSerifJP-Regular.otf`（フェイス 0）に一致する版がありません。使う版を共有ライブラリに登録してください」が通知に出た |
| A1 | プレビュー更新失敗時の通知 | 「プレビューを更新できませんでした。シートの問題を直して保存すると、組みなおします（...）」が通知に出た |
| A2 | `docs/specifications.md`「エラーと警告の文」（1758行目以降） | 見直した全18種類（ファイル、Git、Golem と LSP、道具の実行ファイル、範囲の制限、アシスタント、ライブラリ、プラグイン、フォント、書き出し、PDF と EPUB の表示、合成フォントと見本、辞書、Markdown から gm への変換、見た目の回帰、ウィンドウ、設定、Aleph の不具合）の文がそろっており、画面に届く文のうち未見直しのものが無いこと、および `node --test app/error-messages.test.ts`（47件合格）で一覧とコードの一致を確認した |
