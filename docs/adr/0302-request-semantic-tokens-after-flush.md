# ADR 0302: flush と flushLatest による変更送信後にも semanticTokens を再取得する

Status: accepted-pending

## 文脈

シートを編集したあと、デバウンス待ちの間に補完・ホバー・保存・整形などを行うと、編集した箇所（数値や識別子など）のシンタックスハイライトが更新されず黒いまま残り、シートを読み込み直すまで直らない。

## 調査した事項

- [mount.ts](../../app/lsp/mount.ts) L313-321 の `sync` 内の通常デバウンスタイマーは、`textDocument/didChange` 送信後に `if (lspDoc(d)) void requestTokens(c, path)` と `requestProjectInlays` の両方を呼んでいる。
- 一方、[mount.ts](../../app/lsp/mount.ts) L250-259 の `flush`（保存時などに呼ばれる）および L262-276 の `flushLatest`（ホバー・補完・定義ジャンプ・整形時などに呼ばれる）は、保留中の `s.timer` をキャンセルして `textDocument/didChange` を即時送信したあと `requestProjectInlays` だけを呼んでおり、`requestTokens(c, path)` を呼んでいない。
- このため、編集直後に `flush` または `flushLatest` が走ると `requestTokens` が一切呼ばれず、[host.ts](../../app/editor/canvas-trial/host.ts) L629 の `carryRanges` で維持された古いトークン状態のまま新しい文字が塗られずに残る。

## 実装すること

1. [mount.ts](../../app/lsp/mount.ts) の `flush` および `flushLatest` で `textDocument/didChange` を送信したあと、`LSP_KINDS` に一致するパスに対して `void requestTokens(c, path)` を呼ぶようにする。
2. 実装と同時に [仕様書](../specifications.md) を更新する（[ADR 0272](0272-keep-the-specification-out-of-the-readme.md) に従い README は変更しない）。

## 実装しないこと

- セマンティックトークンの差分更新プロトコル（`textDocument/semanticTokens/full/delta`）の導入。

## 不変条件

- I1: `flush` により保留中の変更を `textDocument/didChange` で送信したとき、対象の LSP シートに対して `textDocument/semanticTokens/full` を再要求する。
- I2: `flushLatest` により未同期の変更を `textDocument/didChange` で送信したとき、対象の LSP シートに対して `textDocument/semanticTokens/full` を再要求する。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 編集直後のデバウンス中に保存して `flush` が走る | `didChange` の後に `textDocument/semanticTokens/full` が送られる | I1 |
| 編集直後にホバーまたは補完で `flushLatest` が走る | `didChange` の後に `textDocument/semanticTokens/full` が送られる | I2 |

## 受けいれ条件

- A1: `.gm` シートで数値や項目を編集した直後に保存・ホバー・補完を行っても、新しく入力したトークンにシンタックスハイライトが反映されること。

## テスト設計

- I1 と I2 は [app/lsp/](../../app/lsp/) のテストで、編集直後に保存（`flush`）またはホバー（`flushLatest`）を呼び出したときに `textDocument/semanticTokens/full` が送信され、返却されたトークンで表示が更新されることを検証する。
- A1 はビルド後の macOS Tauri 版で `.gm` シートを編集して確かめる。

## トレードオフ

`flush` / `flushLatest` のたびに `semanticTokens/full` 要求が発生するが、すでにデバウンス経路と同等の頻度であり、`requestTokens` 内のバージョン一致検査により古い応答は破棄されるため安全である。

## 参考文献

- [ADR 0183](0183-steady-canvas-editor-display.md)
