# ADR 受け入れ監査記録（バッチ 3）

macOS で隔離識別子 `dev.tett23.aleph.accept` の実機および各自動テストを用いて、6 件の ADR の受けいれ条件を確認した。
いずれも条件を満たしているため、対象 ADR のステータスを `accepted-pending` から `accepted` に更新する。

## 環境

- macOS、隔離識別子 `dev.tett23.aleph.accept` の実機環境で確認した。

## 対象 ADR と確認結果

| ADR | 自動テスト | 実機確認（`dev.tett23.aleph.accept`） | 判定 |
| --- | --- | --- | --- |
| [ADR 0238](../adr/0238-scroll-preview-to-the-selected-source-file.md) | `app/preview/pages.test.ts` / `page-link.test.ts` 通過 | `↗` による別ウィンドウ（`ページ — sample-book`）の章ページ表示・ツールバー連動を確認 | `accepted` |
| [ADR 0241](../adr/0241-use-monospace-for-url-text-in-the-editor.md) | — | `02-url.gm` の縦書き・横書き双方で本文セリフ体・URL 等幅表示、および行跨ぎ選択 + `Cmd+C` の `pbpaste` で改行なし URL コピーを確認 | `accepted` |
| [ADR 0265](../adr/0265-require-a-complete-rename-plan-and-persistent-recovery.md) | `src-tauri` `tree_move::tests`（`adr0265_i2_*`）と `app/ui/tree.test.ts` 通過 | `/private/tmp/accept-ws-rename/rename-book` で `chapters/01.gm` -> `chapters/intro.gm` および `images/pic.png` -> `images/hero.png` 改名時に `notes.md` と `manifest.toml` の自動更新を確認 | `accepted` |
| [ADR 0271](../adr/0271-show-facing-pages-and-gutter-warnings.md) | `app/preview/*.test.ts`（[ADR 0271](../adr/0271-show-facing-pages-and-gutter-warnings.md) I1〜I4）通過 | `見開き`（`右綴じ` での 1 ページ目左・2 ページ目右配置）および `ノドの警告` トグル・`未検査（要素の配置データがありません）` 表示を確認 | `accepted` |
| [ADR 0284](../adr/0284-preview-paper-color-and-thickness.md) | `ALEPH_TEST_SHEM_WASM=.../shem.wasm node --test app/preview/proof/shem.test.ts`（8/8 通過） | `分版` パネルで `紙厚 95 µm`（`解決した紙厚: 95 µm（製品仕様）`）、`紙白の指定: 明示色 CIE XYZ (D50)`、`紙白` チェックによる `紙白：明示色（近似）`・`状態：確定` を確認 | `accepted` |
| [ADR 0285](../adr/0285-3d-book-binding-preview.md) | `app/preview/book3d.test.ts`（[ADR 0285](../adr/0285-3d-book-binding-preview.md) I1〜I4）通過 | `製本 3D` で `閉じた本`（`表1`）・`開いた本`・`背幅 5mm`（0mm バリデーション含む）・`右綴じ`/`左綴じ` のノド反転とステータス表示を確認 | `accepted` |
