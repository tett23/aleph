# ADR 0306: ライブラリのフォント検索結果からシステム・ローカルフォントも共有アセットへ追加できるようにする

Status: accepted-pending

## 文脈

ライブラリの「フォント」→「検索」ではカタログ・手元のフォント（ローカル）・システムフォントを検索できるが、詳細画面に「共有アセットに追加」ボタンが表示されるのはカタログ（`origin === "catalog"`）のフォントに限られている。
検索して見つけたシステムフォントや手元のフォントを、そのまま共有アセットへ追加できる経路がない。

## 調査した事項

- [library-ktav.ts](../../app/library-ktav.ts) L550-556 と L743 は `font.origin === "catalog"` のときにだけ「共有アセットに追加」（`data-ktav-add`）ボタンを表示・実行し、`system` や `local` には出していない。
- [ktav_library.rs](../../src-tauri/src/ktav_library.rs) L552 の `copy` は `catalog:` 形式の ID のみを受け付ける一方、L1094 の `import` はローカルファイルパスから共有アセットへ取り込める。
- [lib.rs](../../src-tauri/src/lib.rs) L704 の `library_ktav_import` は WebView から任意のパスを受け付けないよう `approved_font_drop` に制限されている（[ADR 0042](0042-ipc-trust-boundary.md)）。

## 実装すること

1. [ktav_library.rs](../../src-tauri/src/ktav_library.rs) に、検索結果のフォント ID（`system:...` または `local-...`）を受け取って `ktav show` で実際のフォントファイルパスを検証・取得し、`ktav import` で共有アセットへ取り込む関数（または `copy` の分岐）を追加する。WebView からはフォント ID のみを渡し、Rust 側で `ktav show` の結果からローカルファイルパスを解決することで [ADR 0042](0042-ipc-trust-boundary.md) の信頼境界を保つ。
2. [library-ktav.ts](../../app/library-ktav.ts) の詳細表示（`detailMarkup`）とクリック処理（`data-ktav-add`）で、`font.available !== false` かつ `origin` が `"catalog"`・`"system"`・`"local"` のフォントに対して「共有アセットに追加」ボタンを表示し、共有アセットへ追加した後は一覧・取得済み状態（`added`）を更新する。
3. すでに共有アセットにある（`origin === "import"` または `acquired` に `"added"` を含む）場合は重複追加を避けて案内を出す。
4. 実装と同時に [仕様書](../specifications.md) を更新する（[ADR 0272](0272-keep-the-specification-out-of-the-readme.md) に従い README は変更しない）。

## 実装しないこと

- リモートカタログ以外の未知の URL からのフォント取得。

## 不変条件

- I1: ライブラリの「検索」で `origin` が `"catalog"`・`"system"`・`"local"` の利用可能なフォントを選んだとき、「共有アセットに追加」ボタンが表示され、押すと共有アセットに追加される。
- I2: システム・ローカルフォントの追加時に WebView からファイルパスを直接指定させず、Rust 側が `ktav show <id>` の結果からローカルパスを解決して `ktav import` を呼ぶ（[ADR 0042](0042-ipc-trust-boundary.md)）。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 検索結果で `origin === "system"` の利用可能なフォントを選ぶ | 「共有アセットに追加」ボタンが表示され、押すと `ktav show` 経由で取り込まれる | I1, I2 |
| `available === false` または `origin === "import"` を選ぶ | 「共有アセットに追加」ボタンを表示しない | I1 |

## 受けいれ条件

- A1: macOS Tauri 版の「ライブラリ」→「フォント」→「検索」でシステムフォントを検索して選択し、「共有アセットに追加」を押すと共有アセット一覧に追加されること。

## テスト設計

- I1・I2 は `src-tauri/src/ktav_library.rs` の単体テストで `system:` / `local-` ID に対する `ktav show` + `ktav import` の呼び出しとエラー処理を検証し、[app/library-ktav.test.ts](../../app/library-ktav.test.ts) で `system` / `local` フォントへのボタン表示と追加後の状態更新を検証する。
- A1 はビルド後の macOS Tauri 版で手動確認する。

## トレードオフ

システムフォントは OS 標準のフォルダにあるため複製して共有アセットへ入れることで容量が増えるが、プロジェクトのビルド再現性とライセンス管理の対象に組み込めることを優先する。

## 参考文献

- [ADR 0154](0154-manage-shared-library-ktav-fonts.md)
- [ADR 0042](0042-ipc-trust-boundary.md)
