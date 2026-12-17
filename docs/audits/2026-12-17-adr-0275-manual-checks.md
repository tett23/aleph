# [ADR 0275](../adr/0275-accept-fonts-without-a-source-as-output-candidates.md) の受けいれ条件の確かめ

macOS で、`impl/adr-0282-hover-syntax-highlight`（`main` の `93758c1` を含む開発版）を作り、自動操作（`CGEvent` によるマウスクリックとスクリーンショットの目視確認）で A2 を確かめた。
[ADR 0275](../adr/0275-accept-fonts-without-a-source-as-output-candidates.md) の A1（自動テスト）と A2 の双方を満たしたため、同 ADR のステータスを `accepted` にする。

## 環境

- アプリ識別子を一時識別子（`dev.tett23.aleph.accept`）に分け、普段の設定やワークスペースと隔離したデバッグ版で起動した。
- 外部ツールは各リポジトリのローカル HEAD からビルドしたバイナリを設定と `PATH` に指定した（`golem` `38116c49a`、`shem` `9eb06bc`、`panini-lint` `f31bdad`、`emet` `b9615fc`、`ktav` `bb199f3`）。
- 一時ディレクトリに `LiberationSans-Regular.ttf` を置いて `ktav local register` でローカル索引に登録し、同じフォントを `ws-0275/fonts/LiberationSans-Regular.ttf` に配置した Golem プロジェクトを作成した。

## 結果

| 条件 | 操作 | 結果 |
| --- | --- | --- |
| A2 | ビルド設定の「出力フォントを確認…」を開き、表示された「出力フォントの版を確定」ダイアログで「確定」を押した | `fonts/LiberationSans-Regular.ttf（フェイス 0）` に `Liberation Sans・Regular・Version 2.1.5・配布元: 記録なし` と表示され、エラーなく確定できた |
