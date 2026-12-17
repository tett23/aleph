# [ADR 0281](../adr/0281-draw-the-tree-before-the-reload-hooks.md) の受けいれ条件の確かめ

macOS で、`impl/adr-0282-hover-syntax-highlight`（`main` の `93758c1` を含む開発版）をビルドし、バックグラウンドで 4 並列の CPU 負荷プロセスを走らせた状態で、自動操作（`CGEvent` によるマウスクリックとスクリーンショットの目視確認）で確かめた。
[ADR 0281](../adr/0281-draw-the-tree-before-the-reload-hooks.md) の A1 を満たしたため、同 ADR のステータスを `accepted` にする。

## 環境

- アプリ識別子を一時識別子（`dev.tett23.aleph.accept`）に分け、普段の設定やワークスペースと隔離したデバッグ版で起動した。
- 外部ツールは各リポジトリのローカル HEAD からビルドしたバイナリを設定と `PATH` に指定した（`golem` `38116c49a`、`shem` `9eb06bc`、`panini-lint` `f31bdad`、`emet` `b9615fc`、`ktav` `bb199f3`）。
- ワークスペースには `ws-0277`（`book-filters` コピー）と `ws-0275`（フォント確認用プロジェクト）の二つを登録した。

## 結果

| 条件 | 操作 | 結果 |
| --- | --- | --- |
| A1 | 4 並列の Python CPU 負荷ループを走らせた状態で、左上のワークスペース切り替えメニューから `ws-0277` と `ws-0275` を交互に 10 回切り替えた | 10 回目の切り替え後に `ws-0275` のファイルツリーが正しく表示された |
