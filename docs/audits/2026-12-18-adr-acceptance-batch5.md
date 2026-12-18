# ADR 受け入れ監査記録（バッチ 5）

`main`（`813a8b2`）上で自動テスト、ベンチマーク、および既存の監査記録を確認し、手動の macOS GUI 確認を要さず受けいれ条件をすべて満たした 3 件の ADR のステータスを `accepted` に更新する。
未確認の手動 GUI 条件または未対応の同梱バイナリが残る ADR は、`accepted-pending` または `superseded-pending` を維持する。

## 環境

- macOS arm64、リポジトリ `main` (`813a8b2`)

## 受け入れを確定する ADR（`accepted`）

| ADR | 実行したコマンド・根拠 | 結果 | 判定 |
| --- | --- | --- | --- |
| [ADR 0280](../adr/0280-run-plot-data-rules-in-the-webview-rust-core.md) | [バッチ 4 監査](2026-12-18-adr-acceptance-batch4.md)で `plot.csv` 表示確認済み（A1）。[ADR 0294 監査](2026-12-18-adr-0294-acceptance.md)および今回の `./bench/plot/run`（`large` 1000 行: `redrawMsMedian: 1.53 <= 16`、`parseMsMedian: 4.76 <= 50`、`writeMsMedian: 6.451 <= 50`、`ipcCalls: 0 <= 0`）で予算をすべて満たす（A2）。`cargo test --manifest-path canvas-engine/Cargo.toml --locked`、`node --test app/plot/*.test.ts`、`cargo test --manifest-path src-tauri/Cargo.toml --locked --test adr0205_window_commands` を実行。 | `canvas-engine` 38 passed / 0 failed、`app/plot/*.test.ts` 19 passed / 0 failed、`adr0205_window_commands` 10 passed / 0 failed、ベンチマーク 4 指標すべて予算内 | `accepted` |
| [ADR 0295](../adr/0295-follow-ktav-virtual-composite-and-axes.md) | A1・A2 が許容するモック `ktav` による検証を含め、`cargo test --manifest-path src-tauri/Cargo.toml --locked adr0295` および `node --test app/library-ktav-compose.test.ts app/font-glyph-model.test.ts app/library-ktav.test.ts` を実行。 | `src-tauri` `adr0295` 6 passed / 0 failed、JS 31 passed / 0 failed（`ADR 0295 I1`・`I2` 含む） | `accepted` |
| [ADR 0296](../adr/0296-follow-ktav-batch-v2-and-license-kinds.md) | A1 が許容するモック `ktav` による `apply_batch` v2 検証と A2 の拡張 SPDX テストを含め、`cargo test --manifest-path src-tauri/Cargo.toml --locked adr0296` および `node --test app/library-ktav-compose.test.ts app/font-glyph-model.test.ts app/library-ktav.test.ts` を実行。 | `src-tauri` `adr0296` 2 passed / 0 failed、JS 31 passed / 0 failed（`ADR 0296 I3`・`I4` 含む） | `accepted` |

## `accepted-pending` / `superseded-pending` を維持する ADR

- [ADR 0267](../adr/0267-probe-golem-capabilities-for-font-specimens.md)（`accepted-pending`）: `node --test scripts/check-golem-specimen.test.ts` は 3 passed / 0 failed だが、`sh scripts/check-golem-specimen.sh` は同梱版 Golem（`v0.1.0-rc4`）が隔離見本ビルド未対応のため `font-shaping=unverified`、`isolated-rendering=unverified` を出力して終了コード 1 で終了する（A1 未達）。
- [ADR 0287](../adr/0287-support-named-pdf-outputs.md)（`accepted-pending`）: A1 が `[pdf-outputs.bunko]` の生成 PDF を Aleph のページプレビューで表示する GUI 確認を要求している。
- [ADR 0288](../adr/0288-generate-covers-with-golem-cover.md)（`accepted-pending`）: A1 が生成した `cover.pdf`（または `jacket.pdf`）と `finishing.json` を [ADR 0286](../adr/0286-preview-cover-finishing.md) のプレビュー GUI で開く確認を要求している。
- [ADR 0289](../adr/0289-migrate-legacy-manuscripts-with-golem-migrate.md)（`accepted-pending`）: A1 が Aleph GUI 上で「旧記法を移行…」を実行し、開いているシートの更新と診断表示を確かめることを要求している。
- [ADR 0291](../adr/0291-style-all-ui-controls-and-enforce-minimum-target-size.md)（`accepted-pending`）: A2 が macOS の開発版 Aleph でライト・ダークテーマを切り替えて目視で確かめることを要求している。
- [ADR 0293](../adr/0293-follow-golem-migrate-emet-and-emet-diagnostics.md)（`accepted-pending`）: A1・A2 が Aleph GUI 上での `.emet` 移行・再読み込みと問題パネルでの `emet/E0xxxx` 展開操作を要求している。
- [ADR 0203](../adr/0203-check-every-argument-of-golem-and-shem.md)（`accepted-pending`）: A1 が macOS のデバッグ版での各機能の手動確認を要求している。
- [ADR 0204](../adr/0204-keep-git-metadata-and-global-identity-out-of-webview-writes.md)（`accepted-pending`）: A1 が macOS のデバッグ版で設定の「グローバルに保存」ダイアログと `~/.gitconfig` の変化を手動確認することを要求している。
- [ADR 0205](../adr/0205-limit-app-commands-per-window.md)（`superseded-pending`）: A1 が macOS のデバッグ版で各ウィンドウを開いて機能を一通り確かめることを要求している。
- [ADR 0208](../adr/0208-close-html-injection-gaps-from-the-2026-12-07-audit.md)（`accepted-pending`）: A1 が macOS のデバッグ版でプラグイン・エラー表示・差分タブ・Mermaid・画像付き別ウィンドウプレビューの手動確認を要求している。
- [ADR 0212](../adr/0212-complete-manual-acceptance-procedures-and-section-shapes.md)（`accepted-pending`）: A1・A2 が Tauri デバッグ版での手動確認（`docs/roadmap.md` に項目が残存）を要求している。
