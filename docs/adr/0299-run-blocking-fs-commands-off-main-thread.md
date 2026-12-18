# ADR 0299: ディレクトリ一覧コマンド `list_dir` をメインスレッドの外で実行する

Status: accepted-pending

## 文脈

`Aleph.app` の起動時に `~/Documents/AlephShare/Library` などを対象としたディレクトリ一覧の取得が走り、UI イベントループ全体が固まる事象が発生している。
macOS の `sample` でスレッドの状態を採取したところ、同期 Tauri コマンドとして実装されている `list_dir`（内部の `std::fs::read_dir`）がメインスレッド上で `open$NOCANCEL` にブロックしていることを確認した。

Tauri 2 では、`async` の付かないコマンドはメインスレッド上で実行される（参考文献の「Calling Rust from the Frontend」）。
メインスレッドはウィンドウとウェブビューのイベントループを受け持つため、OS のディレクトリ読み込みや macOS TCC（Transparency, Consent, and Control）の確認待ちがそのままアプリ全体の操作不能につながる。
一方、同じディレクトリ走査でも `list_tree` は [ADR 0062](0062-run-programs-off-the-main-thread.md) によってすでに `async fn` と `blocking` ヘルパーへ移行されているが、`list_dir` は同期コマンドのまま残っていた。

この ADR は、`list_dir` をメインスレッドの外のワーカースレッドプールへ移し、起動時を含むディレクトリ読み込み待ちで UI が固まらないようにする変更を定める。

## 調査した事項

現在のコード（コミット `308b347`）から、以下の事実を確認した。

- [`src-tauri/src/lib.rs`](../../src-tauri/src/lib.rs#L264-L268) の `blocking` ヘルパーは、`tauri::async_runtime::spawn_blocking(f).await.map_err(messages::stopped)?` を用いて、待機を伴う処理を Tokio のブロッキングスレッドプール上で実行している。
- [`src-tauri/src/lib.rs`](../../src-tauri/src/lib.rs#L270-L300) の `list_tree` は `async fn` として定義され、`blocking` ヘルパーの中で `tree_now` を呼び、`may(app, root, RD)` による権限検査の後に `fsops::tree` または `fsops::tree_with_visibility` を実行し、失敗時は空配列を返している。
- [`src-tauri/src/lib.rs`](../../src-tauri/src/lib.rs#L1600-L1606) の `list_dir` は `fn list_dir(app: AppHandle, path: String) -> Vec<String>` という同期コマンドであり、`may(&app, &path, RD)` による権限検査の後に [`src-tauri/src/fsops.rs`](../../src-tauri/src/fsops.rs#L520-L531) の `fsops::list_dir` を実行し、権限エラー時は空の `Vec<String>` を返している。
- [`src-tauri/src/fsops.rs`](../../src-tauri/src/fsops.rs#L520-L531) の `fsops::list_dir` は、`std::fs::read_dir(path)` でディレクトリを読み込み、シンボリックリンクを除外してパス文字列を昇順に並べ替え、読み込みに失敗した場合は空の `Vec<String>` を返している。
- [`app/api.ts`](../../app/api.ts#L189) の `api.listDir` は `invoke<string[]>("list_dir", { path })` としてすでに `Promise<string[]>` を返し、[`app/library.ts`](../../app/library.ts#L31) や [`app/plugins/mount.ts`](../../app/plugins/mount.ts#L105) などの呼び出し元はすべて `await` で受け取っている。

## 実装すること

[`src-tauri/src/lib.rs`](../../src-tauri/src/lib.rs#L1600-L1606) の `list_dir` を `async fn list_dir(app: AppHandle, path: String) -> Vec<String>` に変更し、`list_tree` と同じく `blocking` ヘルパーを用いてワーカースレッドプール上で実行する。
これにより、OS のディレクトリ読み込みや macOS TCC の確認待ちが発生しても UI メインスレッドをブロックしない。

権限検査と返却値の契約は現状のまま維持する。
`blocking` に渡す処理の中で `may(&app, &path, RD)` による読み取り権限検査を行い、許可された場合は `fsops::list_dir(Path::new(&path))` の結果を返し、権限エラーや `blocking` タスクの失敗時は空の `Vec<String>` を返す。
コマンド名、引数、戻り値型 `Vec<String>`、およびフロントエンドの `api.listDir` は変更しない。

仕様書（[`docs/specifications.md`](../specifications.md)）には、`list_dir` も `list_tree` と同様にメインスレッドの外で実行する旨を追記する。
`README.md` と `README.ja.md` は [ADR 0272](0272-keep-the-specification-out-of-the-readme.md) に従い変更しない。

## 実装しないこと

- `fsops::list_dir` の走査仕様（シンボリックリンク除外、昇順ソート、エラー時の空配列返却）の変更。
- 単一ファイルの読み書きなど、ほかの軽量な同期コマンド（`read_text`、`write_text` 等）の非同期化。
- `list_dir` に対するタイムアウトやキャンセル機構の追加。

## 不変条件

- I1: `list_dir` は権限検査（`may(&app, &path, RD)`）を通過したディレクトリに対してのみ `fsops::list_dir` の結果（シンボリックリンクを除いた昇順のパス一覧）を返し、許可されないパスおよび存在しないパスに対しては空の `Vec<String>` を返す。
- I2: `list_dir` の権限検査とディレクトリ走査は呼び出し元のスレッド（UI メインスレッド）ではなく `tauri::async_runtime::spawn_blocking` のワーカースレッド上で実行され、走査が待機している間も呼び出し元スレッドをブロックしない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 許可された空のディレクトリ | 空の `Vec<String>` を返す | I1 |
| 許可された複数ファイルとシンボリックリンクを含むディレクトリ | シンボリックリンクを除いたパス一覧を昇順で返す | I1 |
| 許可された範囲にないパス（`may` が `Err` を返す） | 空の `Vec<String>` を返す | I1 |
| 存在しないディレクトリ（許可された範囲内） | 空の `Vec<String>` を返す | I1 |
| ディレクトリ走査がブロックする状況で `list_dir` を呼ぶ | ワーカースレッド上で実行され、呼び出し元スレッドをブロックしない | I2 |

## 受けいれ条件

- A1: `Aleph.app` の起動時に `~/Documents/AlephShare/Library` 等を対象とした `list_dir` が `open$NOCANCEL` 等で待機しても UI イベントループが固まらず、ウィンドウ操作と描画が継続する。

## テスト設計

テスト名は [ADR 0209](0209-name-invariants-and-tests-by-the-shared-rule.md) の規則に従う。

- **Rust 単体テスト (`src-tauri/src/lib.rs`)**:
  - `adr0299_i1_list_dir_now_respects_permission_and_returns_empty_on_error`: 権限検査に失敗するパスと存在しないパスでは空の `Vec<String>` を返し、許可されたディレクトリではシンボリックリンクを除いた昇順のパス一覧を返すことを検証する。
  - `adr0299_i2_list_dir_runs_off_calling_thread`: `blocking` を通じた `list_dir` の実行が呼び出し元スレッドとは異なるワーカースレッド上で動き、実行中に呼び出し元スレッドがブロックされないことを検証する。
- **手動受けいれ確認 (`A1`)**:
  - macOS の開発版 `Aleph.app` で起動時に `~/Documents/AlephShare/Library` 等を読み込む際、メインスレッドが `open$NOCANCEL` で停止せず UI 操作と描画が継続することを `sample` 採取または実機操作で確認する。

## トレードオフ

`list_dir` を `blocking` へ移すことで、呼び出しごとに Tokio のブロッキングスレッドプールを 1 スレッド使用し、わずかなタスク起動のオーバーヘッドが加わる。
それでも、ディレクトリ読み込みや macOS TCC の確認待ちはメインスレッドを数十ミリ秒から数秒単位で止め得るため、UI イベントループの応答性を守る利点の方が大きい。

## 参考文献

- [ADR 0062: 外部のプログラムをメインスレッドの外で走らせる](0062-run-programs-off-the-main-thread.md)
- [ADR 0209: 不変条件とテストに同じ番号と名前の決まりを当てる](0209-name-invariants-and-tests-by-the-shared-rule.md)
- [ADR 0272: README に仕様書の内容を書かない](0272-keep-the-specification-out-of-the-readme.md)
- [Tauri 2: Calling Rust from the Frontend](https://v2.tauri.app/develop/calling-rust/)
- [tauri::async_runtime::spawn_blocking](https://docs.rs/tauri/latest/tauri/async_runtime/fn.spawn_blocking.html)
