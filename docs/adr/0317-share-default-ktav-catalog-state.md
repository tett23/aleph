# ADR 0317: ktav のカタログ参照先に OS 既定または明示設定を使い --catalog-dir で共有ライブラリから分離する

Status: accepted-pending

## 文脈

現在の Aleph は、`ktav` を呼び出すときに常に共有ライブラリ内の `.ktav/` を `--state-dir` として渡している（[ADR 0154](0154-manage-shared-fonts-with-ktav.md) I1）。
そのため、利用者が `ktav` CLI で OS 既定の管理先に取得済みの大規模カタログを持っていても、Aleph のライブラリ画面からは見えない。

実際、本機の環境では `ktav` CLI の OS 既定先にあるカタログ `current.zip` が 31,598,141,741 バイト（約 29 GiB）である一方、共有ライブラリ内の `.ktav/catalog/current.zip` は 593,193 バイト（約 579 KiB）にとどまっている。
約 29 GiB のカタログを共有ライブラリごとに複製するとディスク容量を大きく消費し、`ktav` CLI 側でカタログを更新した際の内容とも乖離する。

一方で、`--state-dir` 自体を共有ライブラリから切り離すと、`<shared>/.ktav/local/fonts/` に取り込んだフォントや `<shared>/.ktav/cache/fonts/` まで共有ライブラリから外れる。
この問題を避けるため、`tett23/ktav ADR 0082` はカタログ本体と検索索引だけを別ディレクトリに置く `--catalog-dir <DIR>` オプションを提案している。

本 ADR は、[ADR 0154](0154-manage-shared-fonts-with-ktav.md) I1 の管理方針を改め、`--state-dir` は `<shared>/.ktav/` に残したまま、`--catalog-dir` で OS 既定または明示設定のカタログ先を直接参照できるようにする（案 B）。
あわせて、[ADR 0042](0042-ipc-trust-boundary.md) と [ADR 0050](0050-paths-the-writer-chooses.md) の信頼境界、`output_font_ktav` の解決経路の統一、既存の `<shared>/.ktav/local/fonts/import-*` の維持、および古い `ktav` バイナリに対する失敗時挙動を定める。

## 調査した事項

コードの根拠は Aleph のコミット `eda3dafedfe263caab68904eec79c4620c9eaf76` と `ktav` のコミット `acc785ad1e1f3a63cd5b5ff0267e148c4dd04c5b`（`ktav-fonts` `1.0.0-rc9`）で確かめた。
`--catalog-dir` の仕様は、`ktav` の提案用 worktree にある `tett23/ktav ADR 0082`（`docs/adr/0082-separate-catalog-dir-from-state-dir.md`、`Status: proposed`）で確かめた。

### ktav の現行実装と --catalog-dir の契約

現在の `ktav`（`acc785a`）の CLI が受け取るグローバルオプションは `--state-dir <DIR>` と `--json` のみである（`ktav` の `src/bin/ktav.rs:27-38`）。
ディレクトリ指定用の環境変数（`KTAV_STATE_DIR` や `KTAV_CATALOG_DIR`）は存在しない（`ktav` の `src/platform/dirs.rs:29-31`、`63-65`、`src/system.rs:994-995`、`src/catalog/sync.rs:146`）。

`--state-dir` を省略すると、`ktav` は `default_state_dir()` を使う（`ktav` の `src/bin/ktav.rs:651-657`、`913-922`、`src/library.rs:24-28`）。
OS 別の既定値は `src/platform/dirs.rs:26-58` で定義されており、macOS は `$HOME/Library/Application Support/ktav`、Linux は絶対パスなら `$XDG_DATA_HOME/ktav` で未設定なら `$HOME/.local/share/ktav`、Windows は `%LOCALAPPDATA%\ktav` となる。
上記以外の OS や必須環境変数が欠けた環境では `state_dir_unavailable` エラーを返す。

`tett23/ktav ADR 0082` が追加する `--catalog-dir <DIR>` の契約は、次のとおりである。

- `--catalog-dir <DIR>` は、末尾に `/catalog` を補わず、`current.zip`、`search-index.v2`、`verified-index.v2` の 3 ファイルを直接収めるディレクトリを指す。
- `--catalog-dir` を省略した場合、`catalog_dir` は `<state_dir>/catalog` になる。
- `local/references.json`、`local/fonts/`、`cache/fonts/`、`cache/fonts.lock`、および `cache/catalog-index/` は引き続き `--state-dir` 配下に留まる。
- `ktav cache clear`（`src/library.rs:429-436`）は `<state_dir>/cache/fonts/`、`<state_dir>/cache/catalog-index/`、および OS キャッシュの `system-fonts.json`（macOS では `$HOME/Library/Caches/ktav/system-fonts.json`、`src/platform/dirs.rs:60-92`）だけを削除し、`--catalog-dir` 配下のファイルには触れない。
- 環境変数 `KTAV_CATALOG_DIR` は設けない。
- `--catalog-dir ""` や存在する非ディレクトリ（通常ファイルやリンク切れシンボリックリンク）は `invalid_catalog` エラーで失敗し、存在しない `<DIR>` への `search` や `show` はディレクトリを作らず空のカタログとして扱う。

なお、`ktav` 側の `proposal-adrs` worktree には別件の `0082-cli-help-human-and-ai-json.md` が存在するため、同じ番号 `0082` が衝突している。
`tett23/ktav ADR 0082` は番号整理のうえ採択および実装され、Aleph の `tools.versions` を更新してから本 ADR を実装する必要がある。

### Aleph の現行実装と .ktav の依存箇所

Aleph の `src-tauri/src/ktav_library.rs` は、`run`（98 行から 100 行）と `run_state`（102 行から 112 行）で必ず `state_root(shared)`（65 行から 85 行）を呼び、`--state-dir <shared>/.ktav --json` を `ktav` に渡している。
`state_root` は `<shared>/.ktav` を作成して配下を再帰走査し、通常ファイルとディレクトリ以外があれば拒む。
一方、`run_project`（114 行から 118 行）は `--state-dir` を渡さず、`--json` だけを先頭に付けて `ktav` を呼ぶ。

`run_value`（`ktav_library.rs:158-182`）は、`ktav` が非ゼロで終了すると `Failure::Refused` を作り、標準エラー出力の JSON から `message` と `path` を取り出すか、JSON でなければ生の文字列を `message` に詰めて [ADR 0189](0189-say-what-to-do-next-in-error-messages.md) I2 の形式へ整形する。
また、`ktav_compose.rs:555-563` の `unsupported_ktav_error` は、`ktav` のエラー文字列に含まれる未対応フラグ名を判定して、設定の「Golem・shem・ktav・Sofel」で新しい版を選ぶよう案内する先例を持つ。

`<shared>/.ktav` を直接参照している箇所は `catalog/` 以外にもある。

| 箇所 | パス | 性質 |
| --- | --- | --- |
| `ktav_library.rs:217-218` | `<shared>/.ktav/catalog/current.zip` | `catalog_available` の有無判定 |
| `ktav_library.rs:311`、`634`、`984`、`1074`、`1087` | `<shared>/.ktav/specimens/<digest>/` | Aleph 独自の見本キャッシュ（[ADR 0171](0171-manage-the-font-specimen-cache.md)） |
| `ktav_library.rs:1055` | `<shared>/.ktav/cache/fonts/` | 展開キャッシュの容量計算（[ADR 0171](0171-manage-the-font-specimen-cache.md)） |
| `ktav_library.rs:662` | `<shared>/.ktav/local/fonts/<pkg>/font/<file>` | 取り込み済み見本の検証先（[ADR 0180](0180-preview-imported-fonts.md)） |
| `ktav_compose.rs:379-398` | `<shared>/.ktav/.aleph-compose-*` | 合成処理の一時レシピと作業ディレクトリ |
| `font_output.rs:18` | `<shared>/.ktav/font-permissions.json` | 出力用途の権限記録（[ADR 0179](0179-confirm-output-permission-for-one-font-edition.md)） |
| `resource_library.rs:252`、`401-408` | `<shared>/.ktav` | 共有アセット一覧とコピー元からの除外（[ADR 0154](0154-manage-shared-fonts-with-ktav.md) I4） |

また、`output_font_ktav`（`src-tauri/src/lib.rs:3647-3656`）は、`guard::shared_library(&config)` が設定されていれば `ktav_library::run` を、未設定なら `ktav_library::run_project` を呼ぶ。
`tools.versions`（12 行）は現在 `ktav v1.0.0-rc7` を固定している。
`src-tauri/src/guard.rs:643-653` の `PATHS` と `app/config.ts:213` の `OWNED` は Rust 管理の設定キーを列挙しており、`guard::merge`（`guard.rs:747-781`）は `config_save` において `PATHS` の既存値維持または空文字への消去だけを許す。

フロントエンドの `app/library-ktav.ts`（36 行、681 行、710 行）は、`catalog_available` が `false` かつ `source === "catalog"` のときに「カタログを取得するとフォントを検索できます。」を表示する。
設定画面の共有ライブラリ節は `app/libpanel.ts:334-366`（`id: "library"`）にある。

### 本機で確かめたデータ

本機の `~/Documents/AlephShare/Library/.ktav/` と `~/Library/Application Support/ktav/` の状態を次に示す。

| 管理先 | `catalog/current.zip` | `local/fonts/` |
| --- | --- | --- |
| `~/Documents/AlephShare/Library/.ktav/` | 593,193 バイト | `.lock` と `import-773c990fad10710fe96f25b5ad5b8bab9a6b2b0d98c8eefa7c2a2f1b71d22d67`（1 件） |
| `~/Library/Application Support/ktav/` | 31,598,141,741 バイト | 確認対象外（未走査） |

31,598,141,741 バイトの zip ファイルについてハッシュ計算は行っていない。

## 実装すること

### カタログ配置先の解決方式（案 B の採用）

本 ADR は、共有ライブラリの `--state-dir` を `<shared>/.ktav` に保ったまま、カタログ配置先だけを `tett23/ktav ADR 0082` の `--catalog-dir <DIR>` で分離する案 B を採用する。
`--catalog-dir` を省略すると `ktav` は `<state_dir>/catalog`（つまり `<shared>/.ktav/catalog`）を読んでしまうため、Aleph は `ktav` の起動時に常に解決済みのカタログ先を `--catalog-dir` で明示する。

有効なカタログ先（`KtavCatalog`）は、Rust 側で次の順に解決する。

1. `config.json` に Rust 管理の `ktavCatalogDir` が非空文字列で設定されている場合は、そのパスを検証して `--catalog-dir <ktavCatalogDir>` に渡す。
2. `ktavCatalogDir` が未設定または空文字の場合は、`ktav` の OS 既定ディレクトリの下にある `catalog` サブディレクトリ（macOS は `$HOME/Library/Application Support/ktav/catalog`、Linux は `$XDG_DATA_HOME` が絶対パスなら `$XDG_DATA_HOME/ktav/catalog`、未設定なら `$HOME/.local/share/ktav/catalog`、Windows は `%LOCALAPPDATA%\ktav\catalog`）を解決して `--catalog-dir` に渡す。
3. OS 既定カタログ先を解決できない環境（必要な環境変数が未設定、または対象外の OS）では、設定画面でカタログフォルダを選ぶよう案内するエラーを返す。

`tett23/ktav ADR 0082` の契約どおり、`--catalog-dir <DIR>` には `current.zip`、`search-index.v2`、`verified-index.v2` を直接収めるディレクトリのパスを渡し、末尾に `/catalog` を足さない。
一方、共有ライブラリを使う全 `ktav` 呼び出し（検索、カタログ更新、コピー、`copy_searched`、見本取得、`import`、`inspect`、`font batch inspect`、`font batch apply`、`compose`、`emoji_search`、`emoji_render`、`cache clear`）は、引き続き `--state-dir <shared>/.ktav` を渡す。

| 項目 | 配置先 | 性質と理由 |
| --- | --- | --- |
| カタログと索引（`current.zip`、`search-index.v2`、`verified-index.v2`） | 解決済み `catalog_dir` | 端末ローカルの大容量データを共有ライブラリから分離し、`ktav` CLI と共有する |
| 取り込み済みと手元索引（`local/fonts/`、`local/references.json`） | `<shared>/.ktav/local/` | 共有ライブラリに属するフォント資産としてそのまま保持する |
| 展開キャッシュ（`cache/fonts/`、`cache/fonts.lock`、`cache/catalog-index/`） | `<shared>/.ktav/cache/` | 共有ライブラリ単位で展開と削除を完結させる（`tett23/ktav ADR 0082`） |
| Aleph 見本キャッシュと権限記録と合成作業領域 | `<shared>/.ktav/` | [ADR 0171](0171-manage-the-font-specimen-cache.md)、[ADR 0179](0179-confirm-output-permission-for-one-font-edition.md)、原子的なリネームをそのまま保つ |
| フォントメモ（`ktav/font-memos.json`）と共有アセット（`fonts/`） | `<shared>/` | [ADR 0305](0305-add-memo-field-to-library-font-info.md) と [ADR 0154](0154-manage-shared-fonts-with-ktav.md) の配置をそのまま保つ |

### output_font_ktav の解決経路の統一

`output_font_ktav`（`src-tauri/src/lib.rs:3647-3656`）は、ライブラリのフォント画面と同じ `KtavCatalog` の解決結果を使うよう統一する。
`guard::shared_library(&config)` が設定されているときは `ktav_library::run` を通じて `--state-dir <shared>/.ktav --catalog-dir <解決済みカタログ先>` を渡す。
`libraryDir` が未設定のときは `ktav_library::run_project` を通じて `--state-dir` を省略し、`--catalog-dir <解決済みカタログ先>` だけを渡す。

この統一により、`libraryDir` の有無にかかわらず、`ktavCatalogDir` または OS 既定カタログ先を使った出力時のフォント確認が同じカタログを参照する。
同時に、未対応の古い `ktav` が使われた場合も `run` と `run_project` の双方が同じ経路で失敗し、片方だけが旧動作へ戻ることを防ぐ。

### 信頼境界と検証規則

`config.json` に `ktavCatalogDir` を追加し、`src-tauri/src/guard.rs:643-653` の `PATHS` と `app/config.ts:213` の `OWNED` に登録する。
これにより、WebView は `config_save` で `ktavCatalogDir` を追加または変更できず、既存値の維持または空文字への消去（OS 既定への復帰）だけを行える（[ADR 0042](0042-ipc-trust-boundary.md)、[ADR 0050](0050-paths-the-writer-chooses.md)）。

`ktavCatalogDir` の選択は、引数を取らない Rust コマンド `choose_ktav_catalog_dir` でネイティブのフォルダ選択ダイアログ（`blocking_pick_folder`）を開いて行う。
`ktavCatalogDir` は `guard::Reach` の WebView 読み書き許可ルートに追加しない。
WebView の `read_text` や `write_text` などの汎用ファイルコマンドが OS 既定カタログ先や利用者指定フォルダへ届く経路を作らないためである。

カタログ先の検証では、29 GiB の ZIP や大量のファイルを含むディレクトリを再帰走査しない。
代わりに、Rust 側で次を検証する。

- `ktavCatalogDir` が指定されているときは、そのパスが絶対パスかつ UTF-8 文字列であり、既存の非シンボリックリンクのディレクトリであることを `symlink_metadata` で確かめる。
- OS 既定カタログ先がまだ存在しないときは、未作成をエラーにせず、`catalog_available = false` として扱う（`catalog_update` を実行したときに `ktav` が作成する）。
- OS 既定カタログ先が既に存在するときは、`symlink_metadata` で非シンボリックリンクのディレクトリであることを確かめる。
- `catalog_available` の判定は `<解決済みカタログ先>/current.zip` に対し `symlink_metadata().is_ok_and(|m| m.is_file())` で行い、シンボリックリンクを辿らない。
- `imported_specimen`（[ADR 0180](0180-preview-imported-fonts.md)）の検証先は、従来どおり `<shared>/.ktav/local/fonts/<package>/font/<file>` に留める。

### キャッシュ管理と版差と fail-closed の失敗処理

`specimen_cache_size` と `clear_specimen_cache`（[ADR 0171](0171-manage-the-font-specimen-cache.md)）は、従来どおり `<shared>/.ktav/specimens/` と `<shared>/.ktav/cache/fonts/` だけを計算し削除する。
`clear_specimen_cache` が `ktav --state-dir <shared>/.ktav --catalog-dir <解決済みカタログ先> --json cache clear` を実行しても、`tett23/ktav ADR 0082` の契約により `ktav` は `<shared>/.ktav/cache/` と `system-fonts.json` だけを消し、共有先の `catalog_dir` や `ktav` CLI 側の OS 既定 `cache/` には一切触れない。
そのため、利用者が恐れるような共有カタログや展開済みキャッシュの意図しない削除は起きない。

`tools.versions` が固定している `ktav`（現在は `v1.0.0-rc7`）または利用者が設定した `ktavPath` が `--catalog-dir` に未対応の古い版である場合、Aleph は `--catalog-dir` を外したフォールバックを行わない。
フォールバックを許すと、利用者が気づかないまま `<shared>/.ktav/catalog/current.zip` を読み書きするサイレントな退行が起きるためである。
`ktav` が `--catalog-dir` に関する引数エラー（たとえば clap の `unexpected argument '--catalog-dir'`）で非ゼロ終了したときは、`ktav_compose.rs:555-563` と同様に判定する。
その場合は [ADR 0189](0189-say-what-to-do-next-in-error-messages.md) に従い、設定した `ktav` が `--catalog-dir` に対応していない旨と、設定の「Golem・shem・ktav・Sofel」で新しい版の `ktav` を選ぶよう案内する文（原因を括弧で付記）を返す。

### 設定画面と既存の import-* の扱い

設定画面の「共有ライブラリ」節（`app/libpanel.ts:334-366`）に、「ktav のカタログフォルダ」の行を追加する。
この行には、解決済みのパス（OS 既定か明示設定かの区別付き）、`current.zip` の有無とバイト数、および「選ぶ」「デフォルトに戻す」ボタンを表示する。

本機に存在する `<shared>/.ktav/local/fonts/import-773c990...`（1 件）は、`--state-dir` が `<shared>/.ktav` のまま変わらないため、移行、複製、削除を行わずにそのまま見え続ける。
もし将来の ADR で `--state-dir` 自体を切り替える `ktavStateDir` のような設定や `<shared>/.ktav/local/fonts/` の移動が必要になった場合は、起動時の自動移行や確認ダイアログではなく、設定画面の明示的なボタン操作として実装する方針を採る。
また、旧 `<shared>/.ktav/catalog/current.zip`（593,193 バイト）は自動で消さず、必要であれば利用者が「選ぶ」から `<shared>/.ktav/catalog` を明示指定して参照できる。

### 既存 ADR との関係

本 ADR が採択された際、[ADR 0154](0154-manage-shared-fonts-with-ktav.md) I1 を「`--state-dir` は共有ライブラリの `.ktav/` とし、カタログ配置先は OS 既定の `ktav` カタログディレクトリまたは `ktavCatalogDir` として `--catalog-dir` で渡す」へ更新する。
一方、[ADR 0171](0171-manage-the-font-specimen-cache.md) I2 の展開キャッシュ先（`<shared>/.ktav/cache/fonts/`）、[ADR 0180](0180-preview-imported-fonts.md) I2 の取り込み領域（`<shared>/.ktav/local/fonts/`）、および [ADR 0154](0154-manage-shared-fonts-with-ktav.md) I4（`<shared>/.ktav` を共有アセット一覧から除く）は変更せずに維持する。

## 実装しないこと

- 共有ライブラリの `<shared>/.ktav/catalog/current.zip` と OS 既定の約 29 GiB カタログの自動コピーや自動マージ。
- `--state-dir` を `<shared>/.ktav/` の外へ移す変更、および `ktavStateDir` 設定の追加。
- `<shared>/.ktav/local/fonts/import-*` の自動移行、起動時移行ダイアログ、または削除。
- WebView から任意のカタログ先パスを受け取る IPC コマンド、および `ktavCatalogDir` の `guard::Reach` への追加。
- 古い `ktav` バイナリに対する `--catalog-dir` なしへのフォールバック実行。
- 環境変数 `KTAV_CATALOG_DIR` の参照または設定。

## 型とデータ構造

Rust 側で解決済みの `ktav` カタログ配置先を表す型を `src-tauri/src/ktav_library.rs` に追加する。

```rust
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum KtavCatalog {
    /// ktavCatalogDir が未設定のため、ktav の OS 既定カタログ先を使う。
    Default { resolved: PathBuf },
    /// 利用者がネイティブ選択ダイアログで選んだカタログ先を使う。
    Custom { path: PathBuf },
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct KtavCatalogStatus {
    pub(crate) path: String,
    pub(crate) is_default: bool,
    pub(crate) catalog_available: bool,
    pub(crate) catalog_bytes: Option<u64>,
}
```

`config.json` と TypeScript の `Config`（`app/config.ts`）に追加するキーは次のとおりである。

```json
{
  "ktavCatalogDir": ""
}
```

`ktavCatalogDir` が省略または空文字のときは `KtavCatalog::Default` とし、非空文字列のときは `KtavCatalog::Custom` として検証する。

## CLI の呼び出しとヘルプ

Aleph のユーザー向け CLI は変更しない。
Aleph が外部コマンド `ktav`（`tett23/ktav ADR 0082` 対応版）を呼び出す際の引数構成を次に示す。

```sh
# 共有ライブラリあり（OS 既定カタログ先を使用）
$ ktav --state-dir /path/to/shared/.ktav --catalog-dir "$HOME/Library/Application Support/ktav/catalog" --json search --source catalog -- Andika

# 共有ライブラリあり（ktavCatalogDir を明示設定）
$ ktav --state-dir /path/to/shared/.ktav --catalog-dir /Volumes/Fonts/ktav-catalog --json search --source all

# 共有ライブラリなし（output_font_ktav が呼ぶ run_project）
$ ktav --catalog-dir "$HOME/Library/Application Support/ktav/catalog" --json font inspect -- /path/to/font.ttf
```

## 不変条件

- I1: `ktavCatalogDir` が未設定または空文字のとき、Aleph の全 `ktav` 呼び出し（`libraryDir` 未設定時の `output_font_ktav` を含む）は OS 既定のカタログ先（`<default_state_dir>/catalog`）を解決して `--catalog-dir` に渡し、`catalog_available` の判定も `<解決済みカタログ先>/current.zip` を参照する。
- I2: `ktavCatalogDir` が非空文字列で設定されているとき、Aleph の全 `ktav` 呼び出し（`output_font_ktav` を含む）は検証済みの `ktavCatalogDir` を末尾に `/catalog` を足さずに `--catalog-dir` へ渡し、`catalog_available` も `<ktavCatalogDir>/current.zip` を参照する。
- I3: `libraryDir` が設定されているとき、共有ライブラリを使う全 `ktav` 呼び出しの `--state-dir` は `<shared>/.ktav` のまま維持し、既存の `<shared>/.ktav/local/fonts/import-*`、`<shared>/.ktav/specimens/`、`<shared>/.ktav/font-permissions.json`、`<shared>/ktav/font-memos.json`、および `<shared>/fonts/` は `<shared>` に留まる。
- I4: `clear_specimen_cache` が実行する `ktav cache clear` は `<shared>/.ktav/specimens/` と `<shared>/.ktav/cache/fonts/` だけを対象とし、解決済み `catalog_dir` 配下の `current.zip`、`search-index.v2`、`verified-index.v2`、および `ktav` CLI 側の `cache/` を削除しない。
- I5: WebView の `config_save` は `ktavCatalogDir` について既存値の維持または空文字への消去だけを許し、`ktavCatalogDir` は `guard::Reach` の WebView 読み書き許可ルートに含まれない。
- I6: `ktavCatalogDir` と OS 既定カタログ先の検証、`catalog_available` の判定、および `imported_specimen` の検証はシンボリックリンクを辿らない。
- I7: `--catalog-dir` に未対応の古い `ktav` が拒否したとき、および解決不能な OS 既定先や不正な `ktavCatalogDir` を渡されたとき、Aleph は `--catalog-dir` なしへフォールバックせず、[ADR 0189](0189-say-what-to-do-next-in-error-messages.md) に従う次の一手付きのエラーを返す。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `ktavCatalogDir` 未設定で OS 既定に `current.zip` がある | `--state-dir <shared>/.ktav` と `--catalog-dir <OS既定>` を渡し、`catalog_available: true` を返す | I1, I3 |
| `ktavCatalogDir` 未設定で OS 既定のカタログ先がまだ無い | `catalog_available: false` を返し、取得案内を表示する | I1, I7 |
| `ktavCatalogDir` に明示した既存ディレクトリを設定 | 全 `ktav` 操作に `--catalog-dir <ktavCatalogDir>` を渡し、その `current.zip` を判定する | I2 |
| `ktavCatalogDir` を「デフォルトに戻す」（空文字）にする | `KtavCatalog::Default` に戻る | I1, I5 |
| `libraryDir` 未設定で `output_font_ktav` を呼ぶ | `--state-dir` を付けず `--catalog-dir <解決済みカタログ先>` を渡す | I1, I2 |
| `<shared>/.ktav/local/fonts/import-*` が 1 件ある状態で OS 既定カタログを使う | 移行や削除を行わず、`import-*` がそのまま検索と表示に現れる | I3 |
| `clear_specimen_cache` を実行する | `<shared>/.ktav/specimens/` と `<shared>/.ktav/cache/fonts/` だけを消し、`catalog_dir` の 3 ファイルを残す | I4 |
| WebView が `config_save` で `ktavCatalogDir` を別パスへ書き換える | 変更を拒否して既存値を維持する | I5 |
| WebView が `read_text` で `ktavCatalogDir` 配下のパスを読む | `guard::Reach` が拒否する | I5 |
| `ktavCatalogDir` や `current.zip` がシンボリックリンク | 検証で拒否するか `catalog_available: false` とする | I6 |
| 古い `ktav` が `--catalog-dir` を拒否する | フォールバックせず、`ktav` 更新を案内するエラーを返す | I7 |
| OS 既定先の解決に必要な環境変数が無い | 設定画面でのカタログフォルダ選択を案内するエラーを返す | I7 |

## 受けいれ条件

- A1: macOS で `ktavCatalogDir` を未設定にしたまま Aleph を開き、ライブラリの「フォント」から `~/Library/Application Support/ktav/catalog/current.zip` を検索し、`<shared>/.ktav/` に複製せずに見本表示と共有アセット追加ができる。
- A2: 既存の `<shared>/.ktav/local/fonts/import-773c990...` を含む取り込み済みフォントが、移行や削除なしで「取り込み」画面に表示され見本を描画できる。
- A3: 「キャッシュを削除」を実行しても、`~/Library/Application Support/ktav/catalog/` の `current.zip`、検索索引、検証済み索引、および `ktav` CLI の `cache/` が保持される。
- A4: `output_font_ktav` が `libraryDir` の有無にかかわらず解決済み `catalog_dir` を参照する。
- A5: 設定画面の「共有ライブラリ」節で解決済みカタログ先と `current.zip` の有無と容量を確認でき、「選ぶ」「デフォルトに戻す」で切り替えられる。

## テスト設計

- Rust 単体テスト（`src-tauri/src/ktav_library.rs`）で、環境変数モックによる OS 既定カタログ先解決、`KtavCatalog::Default` と `KtavCatalog::Custom` での `--state-dir` と `--catalog-dir` の組み立て、`run_project` での `--catalog-dir` 付与、`catalog_available` の判定とシンボリックリンク拒否、`<shared>/.ktav/local/fonts/import-*` の維持、`clear_specimen_cache` が `catalog_dir` を残すこと、および古い `ktav` による `--catalog-dir` 拒否時の fail-closed エラーを検証する（I1, I2, I3, I4, I6, I7）。
- Rust 単体テスト（`src-tauri/src/guard.rs`）で、`ktavCatalogDir` が `PATHS` に含まれて WebView から書き換えられないこと、空文字へ消去できること、および `Reach` に含まれないことを検証する（I5）。
- Rust テスト（`src-tauri/src/lib.rs` または `src-tauri/src/ktav_library.rs`）で、`output_font_ktav` が `libraryDir` 設定時と未設定時の双方で同じ `KtavCatalog` を解決して渡すことを検証する（I1, I2）。
- TypeScript テスト（`app/config.test.ts`、`app/library-ktav.test.ts`）で、`ktavCatalogDir` の正規化と `OWNED` 保護、カタログ先の状態表示、および `catalog_available: false` の案内を検証する（I5, I7, A5）。
- 手動確認（macOS 実機）で、`~/Library/Application Support/ktav/catalog/current.zip` を複製せずに検索、見本表示、共有アセット追加、キャッシュ削除、既存の `import-773c990...` 表示、および `output_font_ktav` を伴うビルドが通ることを確かめる（A1, A2, A3, A4, A5）。

既存の [ADR 0154](0154-manage-shared-fonts-with-ktav.md) I1 を前提とするテスト（`adr0154_i1_i3_paths_are_derived_and_import_requires_an_exact_drop`、`adr0154_i1_i2_management_and_output_do_not_follow_links`）は、実装時に本 ADR の不変条件番号へ付け替える。

## トレードオフ

### 前提依存（ktav の --catalog-dir 提案）

案 B は、先に `tett23/ktav ADR 0082`（`ktav` 側の `0082-cli-help-human-and-ai-json.md` との番号衝突の解消を含む）を採択・実装して新版の `ktav` を配布し、Aleph の `tools.versions` を更新してから実装する必要がある。
しかし、案 A（`--state-dir` ごと OS 既定へ移す方式）と異なり、`--state-dir` が `<shared>/.ktav/` に留まるため、既存の `import-*` の移行や `ktav cache clear` による `ktav` CLI キャッシュ削除の衝突が起きず、変更範囲と運用上の危険が大幅に小さくなる。

### local/fonts/ の共有単位

`--state-dir` を `<shared>/.ktav/` に残すため、共有ライブラリを使う取り込み済みフォント（`local/fonts/`）は共有ライブラリ単位で管理され、`ktav` CLI が OS 既定 `--state-dir` 側へ取り込んだフォントとは自動で混ざらない。
将来、OS 既定の `--state-dir` を参照する設定（`ktavStateDir`）や `<shared>/.ktav/local/fonts/` の移行機能を追加する場合は、利用者が意図せず取り込みや複製を起こさないよう、起動時の確認ダイアログではなく設定画面の明示的なボタンで提供する。

## 参考文献

- `tett23/ktav ADR 0082`（提案中: `ktav/.worktrees/proposal-adr-0082/docs/adr/0082-separate-catalog-dir-from-state-dir.md`）
- [ADR 0042: IPC の信頼の境界と CSP](0042-ipc-trust-boundary.md)
- [ADR 0050: 書き手が選んだパスだけを、範囲と実行ファイルに足す](0050-paths-the-writer-chooses.md)
- [ADR 0153: ktav を外部ツールの設定に加える](0153-add-ktav-to-tool-settings.md)
- [ADR 0154: 共有ライブラリのフォントを ktav で扱う](0154-manage-shared-fonts-with-ktav.md)
- [ADR 0171: カタログのフォント見本を使い回し、キャッシュの容量を出して消せるようにする](0171-manage-the-font-specimen-cache.md)
- [ADR 0179: フォントの版と用途を指定して出力の許可を記録する](0179-confirm-output-permission-for-one-font-edition.md)
- [ADR 0180: フォントの取り込み画面に見本を表示する](0180-preview-imported-fonts.md)
- [ADR 0189: エラーと警告の文に、何が起きたかと、次に何をすればよいかを書く](0189-say-what-to-do-next-in-error-messages.md)
- [ADR 0305: ライブラリのフォント情報の下にフォントごとのメモ欄を設ける](0305-add-memo-field-to-library-font-info.md)
- [ADR 0306: ライブラリのフォント検索結果からシステム・ローカルフォントも共有アセットへ追加できるようにする](0306-add-searched-fonts-to-shared-assets.md)
- `ktav` ソースコード（`acc785ad1e1f3a63cd5b5ff0267e148c4dd04c5b`）: `src/bin/ktav.rs`、`src/library.rs`、`src/platform/dirs.rs`、`src/catalog/sync.rs`、`src/system.rs`
- Aleph ソースコード（`eda3dafedfe263caab68904eec79c4620c9eaf76`）: `src-tauri/src/ktav_library.rs`、`src-tauri/src/ktav_compose.rs`、`src-tauri/src/font_output.rs`、`src-tauri/src/resource_library.rs`、`src-tauri/src/guard.rs`、`src-tauri/src/lib.rs`、`app/config.ts`、`app/libpanel.ts`、`app/library-ktav.ts`、`tools.versions`
