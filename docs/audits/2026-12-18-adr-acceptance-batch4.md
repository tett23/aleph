# ADR 受け入れ監査記録（バッチ 4）

macOS で隔離識別子 `dev.tett23.aleph.accept` の実機および各自動テスト・CLI 実機を用いて、3 件の ADR の受けいれ条件を確認した。
いずれも条件を満たしているため、対象 ADR のステータスを `accepted-pending` から `accepted` に更新する。

## 環境

- macOS、隔離識別子 `dev.tett23.aleph.accept` の実機環境で確認した。

## 対象 ADR と確認結果

| ADR | 自動テスト / CLI | 実機確認（`dev.tett23.aleph.accept`） | 判定 |
| --- | --- | --- | --- |
| [ADR 0286](../adr/0286-preview-cover-finishing.md) | `app/preview/finishing.test.ts` と `src-tauri` `guard::tests` 通過、`shem cover-preview` CLI 実機での PNG 生成確認 | `cover-test/cover.pdf` + `finishing.json` を開き、「仕上がり」「塗り足し」「断裁・折り線」「PP 加工」操作群と状態欄（`ブックカバー・背幅 12.5 mm（自動）...`、`設計用テンプレート`）およびカバー描画を確認 | `accepted` |
| [ADR 0290](../adr/0290-highlight-new-emet-keywords.md) | `app/ed/lang.test.ts`（[ADR 0290](../adr/0290-highlight-new-emet-keywords.md) I1, I2 を含む全テスト）通過 | `sample-book/test-keywords.emet` を開き、14 個の新規キーワード（`newtype`、`deriving`、`via`、`with`、`forall`、`class`、`instance`、`default`、`effect`、`perform`、`handle`、`resume`、`assume`、`lazy`）がキーワード色（`--cmd`）で描画されることを確認 | `accepted` |
| [ADR 0292](../adr/0292-sync-emet-highlighting-with-upstream.md) | `app/ed/lang.test.ts`（[ADR 0292](../adr/0292-sync-emet-highlighting-with-upstream.md) I1–I4、上流 `tett23/emet` `0f7a8ae` スナップショット `app/ed/emet-highlight.json` との突合）通過 | `test-keywords.emet` の `for`/`while`（`--cmd`）、`:ok`/`'x'`/`()`/`1.5e-3`（`--expr`）、`**`（`--cmd`）の描画を確認 | `accepted` |

## 同日時点での `accepted-pending` 維持 ADR

- [ADR 0280](../adr/0280-run-plot-data-rules-in-the-webview-rust-core.md): `canvas-engine` 34/34、JS 30/30 通過、`plot.csv` 表示確認済みだが、`./bench/plot/run` の時間指標 3 件が予算超過のため `accepted-pending` を維持する。
- [ADR 0287](../adr/0287-support-named-pdf-outputs.md)・[ADR 0288](../adr/0288-generate-covers-with-golem-cover.md)・[ADR 0289](../adr/0289-migrate-legacy-manuscripts-with-golem-migrate.md)・[ADR 0291](../adr/0291-style-all-ui-controls-and-enforce-minimum-target-size.md)・[ADR 0293](../adr/0293-follow-golem-migrate-emet-and-emet-diagnostics.md): 自動テスト・CLI 実機確認済みだが、残りの実機 GUI 条件のため `accepted-pending` を維持する。
