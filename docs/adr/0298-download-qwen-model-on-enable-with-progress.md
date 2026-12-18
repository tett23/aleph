# ADR 0298: Qwen モデルを同梱せず、アシスタント有効化時に進捗表示付きでダウンロードする

Status: accepted-pending

## 文脈

現在、Aleph はアシスタントの仮の既定モデルである `Qwen3.5-4B-Q4_K_M.gguf`（約 2.74 GB）をアプリバンドルに同梱している。
そのため、アシスタントを利用しない利用者に対しても約 2.74 GB のダウンロードとディスク消費を強いている。
この容量負担を取り除くには、モデルファイルをアプリに同梱せず、利用者がアシスタントを有効にしたときはじめてダウンロードする方式へ切り替える必要がある。

オンデマンドダウンロードへ移行すると、初回有効化時に約 2.74 GB の通信と待機時間が発生する。
待機中に状態が分からなければ、利用者は処理が止まったと誤認し、操作をやり直したりアプリを終了したりする恐れがある。
したがって、ダウンロードの進捗をバイト数と割合でリアルタイムに通知し、画面上にプログレスバーとキャンセル操作を表示し、失敗時には次の一手を示す設計が不可欠である。

この ADR は、`Qwen3.5-4B-Q4_K_M.gguf` の同梱廃止、アシスタント有効化を契機としたオンデマンドダウンロードの制御、進捗イベントとプログレスバーの UI 仕様、ならびに既存の [ADR 0081](0081-assistant-with-local-llm-and-connectors.md) および [ADR 0086](0086-qwen3-5-4b-as-provisional-default-model.md) との整合を定める。

## 調査した事項

この節には、現在のコードと設定ファイル（コミット `fd1f334`）から確認した事実だけを書く。

### モデルの同梱とピン留め設定

- [`tools.versions`](../../tools.versions#L19-L22) の L22 は `model Qwen3.5-4B-Q4_K_M.gguf unsloth/Qwen3.5-4B-GGUF e87f176479d0855a907a41277aca2f8ee7a09523 00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4` を定義し、リポジトリ、40 桁 16 進リビジョン、SHA-256 を固定している。
- [`scripts/bundle-tools.sh`](../../scripts/bundle-tools.sh#L264-L284) は `model` 行を読み、Hugging Face（`ALEPH_HF_URL`、既定は `https://huggingface.co`）から取得して `src-tauri/resources/models/` へ配置する（`ALEPH_SKIP_MODELS` が空でない場合のみスキップする）。
- [`src-tauri/tauri.conf.json`](../../src-tauri/tauri.conf.json#L24) は `"resources": ["resources/**/*"]` を指定しており、`src-tauri/resources/` 配下のすべてのファイルをアプリバンドルへ同梱する。
- [`bench/assistant/models.json`](../../bench/assistant/models.json#L37-L46) は `qwen3.5-4b` の `size` を `2740937888` バイト（約 2.74 GB）、`default` を `true` として定義している。
- [`tools.versions`](../../tools.versions#L17) の `llama.cpp` 行（`b12466`）は `llama-server` と 10 個の動的ライブラリおよび `LICENSE` を `src-tauri/resources/llama.cpp/` に同梱しており、[ADR 0081](0081-assistant-with-local-llm-and-connectors.md) によればアーカイブ `llama-b12466-bin-macos-arm64.tar.gz` の大きさは約 17 MB である。

### Rust 側のモデル管理とダウンロード処理

- [`src-tauri/src/lib.rs`](../../src-tauri/src/lib.rs#L2158-L2166) の `model_path` は、`m.default` が真のときアプリリソースの `resources/models/<file>` を返し、偽のとき `app_data_dir/models/<file>`（`models_dir`）を返す。
- [`src-tauri/src/lib.rs`](../../src-tauri/src/lib.rs#L2230-L2258) の `assistant_download_model` は `models::deletable(&list, &id)` で既定モデルを弾くため、現在 `qwen3.5-4b` をダウンロードできない。
- [`src-tauri/src/models.rs`](../../src-tauri/src/models.rs#L124-L148) の `download` は `/usr/bin/curl -fsSL --retry 3 -o <part> <url>` を `Command::output()` で同期実行しており、進捗通知もキャンセルも備えていない。一方、一時ファイル（`<file>.part`）への書き込み、[`verify`](../../src-tauri/src/models.rs#L98-L113) による SHA-256 照合、不一致時の `.part` 削除、一致後の `std::fs::rename` によるアトミック配置は実装済みである。
- [`src-tauri/src/lib.rs`](../../src-tauri/src/lib.rs#L2181) の `Downloading(std::sync::Mutex<Option<String>>)` は、同時に一つのモデルだけをダウンロードするよう排他制御している。
- [`src-tauri/src/models.rs`](../../src-tauri/src/models.rs#L207-L222) の単体テスト `the_bundled_default_is_the_model_row_of_tools_versions` は、`tools.versions` の `model` 行が `models::list()` の既定モデルと一致することを検査している。

### フロントエンドと UI 規約

- [`app/config.ts`](../../app/config.ts#L47-L102) には `assistantContextLimit` と `experimentalPanini` があるが、アシスタント全体の有効と無効を切り替える設定項目は存在しない。
- [`app/assistant/models.ts`](../../app/assistant/models.ts#L33-L45) は `m.default` を「既定のモデル。同梱」または「既定のモデル。同梱されていない」と固定表示し、ダウンロードボタンも削除ボタンも出さない。
- [`app/assistant/mount.ts`](../../app/assistant/mount.ts#L289-L351) には、モデル未配置時にダウンロードを促したり進捗バーを描画したりする UI が存在しない。
- 進捗イベントとプログレスバーの既存パターンとして、`aleph:copy-progress` イベント（[`src-tauri/src/dropcopy.rs`](../../src-tauri/src/dropcopy.rs#L593-L668) で単調性と 100ms ごとの間引きを検証）および [`app/notice-html.ts`](../../app/notice-html.ts#L13-L14) の `<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="..."><i style="width:...%"></i></div>` がある。
- [ADR 0189](0189-say-what-to-do-next-in-error-messages.md) はエラー文に何が起きたかと次の一手を書くことを定め、[ADR 0291](0291-style-all-ui-controls-and-enforce-minimum-target-size.md) は本番 UI での無加工 HTML コントロールの禁止と対話要素 24×24 CSS px 以上のターゲットサイズ、テキスト 11 CSS px 以上を定めている。

## 実装すること

### モデル同梱の廃止と `llama-server` の同梱維持

`Qwen3.5-4B-Q4_K_M.gguf` はアプリバンドル（`src-tauri/resources/models/`）に同梱しない。
[`scripts/bundle-tools.sh`](../../scripts/bundle-tools.sh) による `src-tauri/resources/models/` へのモデル配置を停止し、リリースビルドのバンドルからモデルファイルを除外する。
[`tools.versions`](../../tools.versions) の `model` 行は、ダウンロード元 URL、リビジョン、SHA-256 を検証するためのピン留め台帳およびベンチマーク参照用として維持し、[`bench/assistant/models.json`](../../bench/assistant/models.json) と同一の値に保つ。

一方、`llama-server` とその動的ライブラリ（`src-tauri/resources/llama.cpp/`、約 17 MB）は引き続きアプリに同梱する。
`llama-server` はモデルに比べて容量が小さく、実行ファイルの署名境界と動的ライブラリの解決をアプリバンドル内で完結させるために同梱を維持する方が安全であるためである。

すべてのローカルモデル（既定の `qwen3.5-4b` を含む）の配置先は `app_data_dir/models/<file>`（`models_dir`）に統一する。
`model_path` から `resources/models/` への分岐（`bundled_models`）を取り除き、既定モデルも他モデルと同じく `models_dir` から読み込む。
また、既定モデル `qwen3.5-4b` もダウンロードおよび削除の対象とする（ただし、現在ローカル推論で使用中のモデルを削除するときは `llama-server` を停止してから削除する）。

### アシスタント有効化設定とダウンロード開始条件

設定（`config.json` および [`app/config.ts`](../../app/config.ts)）に `assistantEnabled: boolean` を追加し、既定値を `false` とする。
型不正や欠損時は [ADR 0223](0223-proofread-with-panini-as-an-experiment.md) の `experimentalPanini` と同様に `false` に正規化する。

設定画面の「アシスタント」節の先頭に「アシスタントを有効にする」トグルを配置し、下部パネルの「アシスタント」タブでも無効状態では案内と「アシスタントを有効にする」ボタンを表示する。
利用者がアシスタントを無効から有効に切り替えたとき、またはアプリ起動後もしくはタブ表示時に `assistantEnabled` が `true` でありかつ使用対象モデル（`model_in_use`、通常は `qwen3.5-4b`）のファイルが `models_dir` に存在しないときは、自動的にモデルのダウンロードを開始する。
すでに `models_dir` に該当モデルのファイルが存在する場合はダウンロードを開始しない。
`assistantEnabled` が `false` の間は、モデルのダウンロードを自動開始せず、`llama-server` も起動しない。

設定画面の「アシスタント」節にある各モデルの「ダウンロード」ボタンによる手動ダウンロードも引き続き利用でき、既定モデルが未配置のときは既定モデルの行にも「ダウンロード」ボタンを出す。

### ダウンロード制御と整合性およびセキュリティ

モデルのダウンロードは以下の条件で Rust 側が実行する。

- **取得元と URL の固定**: ダウンロード対象は `models::list()` に登録されたモデル ID に限定し、URL は `https://huggingface.co/<repo>/resolve/<revision>/<file>` の形式（HTTPS 固定、40 桁 16 進リビジョン固定）のみを組み立てる。フロントエンドから任意の URL や保存先パスを受け取らない。
- **パストラバーサル防止**: 保存先ファイル名 `m.file` は単一の通常ファイル名であることを検証し（`/`、`\`、`..`、空文字列を拒否）、保存先が必ず `models_dir` 直下になることを保証する。
- **重複起動防止（単一フライト）**: `Downloading` 状態で進行中のモデル ID とキャンセルフラグ（`Arc<AtomicBool>`）を保持する。同一モデルのダウンロードが進行中に再度開始コマンドが呼ばれた場合は、新しいプロセスを起動せず現在の進行中状態を維持して成功（または進行中）として扱う。別モデルのダウンロードが進行中に呼ばれた場合は `models::busy` で拒否する。
- **一時ファイルとアトミック配置**: ダウンロードは `/usr/bin/curl -fsSL --retry 3 -o <part> <url>` を子プロセスとして起動し、一時ファイル `<file>.part` に書き込む。完了後に `sha256::file_hex` で期待ハッシュと照合し、一致した場合のみ `std::fs::rename(&part, &dest)` でアトミックに配置する。
- **部分ファイルの確実な削除**: `curl` の失敗、SHA-256 不一致、およびユーザーによるキャンセル時は、子プロセスがまだ動いていれば終了させたうえで `<file>.part` を必ず削除する。既存の配置済みモデルには触れない。
- **キャンセルコマンド**: 新規 Tauri コマンド `assistant_cancel_model_download` を追加し、キャンセルフラグを立てて進行中のダウンロードを中断できるようにする。

### 進捗イベントとプログレスバー UI

Rust 側はダウンロードの進捗を Tauri イベント `aleph:model-download-progress` でフロントエンドへ通知する。
ペイロードはダウンロード対象モデル ID、状態（`downloading`、`verifying`、`completed`、`cancelled`、`failed`）、受信バイト数 `receivedBytes`、総バイト数 `totalBytes`（`m.size`）、進捗率 `percent`（`0` から `100`）、失敗時のエラー文を持つ。
進捗の計測は、ダウンロード中の `.part` ファイルのバイト数をバックグラウンドで定期的に参照して行い、通知は 100ms 間隔に間引く（`verifying`、`completed`、`cancelled`、`failed` の状態遷移時は間引きを待たず即時に送る）。
`receivedBytes` は `totalBytes` を超えないようにクランプし、`downloading` 中の `percent` は単調非減少とする。

フロントエンドでは、設定画面の「アシスタント」節（該当モデルの行およびダウンロード領域）と下部パネルの「アシスタント」タブの双方に、スタイル済みのプログレスバーと数値表示を出す。
プログレスバーは [ADR 0291](0291-style-all-ui-controls-and-enforce-minimum-target-size.md) と [`app/notice-html.ts`](../../app/notice-html.ts#L14) の既存パターンに従い、`role="progressbar"`、`aria-valuemin="0"`、`aria-valuemax="100"`、`aria-valuenow` を備えたスタイル済み要素（`.bar > i`）を用い、無加工の標準 HTML コントロールは使わない。
プログレスバーの横に受信サイズと総サイズおよび割合（例：`1.2 GB / 2.7 GB (44%)`、検証中は「検証中…」）を 11 CSS px 以上の文字サイズで表示し、最小サイズ 24×24 CSS px 以上の「キャンセル」ボタン（`.btn`）を並べる。

ダウンロードが失敗した場合は、[ADR 0189](0189-say-what-to-do-next-in-error-messages.md) に従い「何が起きたか」と「次の一手（例：ネットワークとディスクの空き容量を確かめてから、もう一度「再試行」を押してください）」を表示し、「再試行」ボタン（`.btn`）を提供する。

### 既存 ADR との関係と文書の更新

この ADR を採択した後、以下の既存 ADR のステータス行に補足と置き換えを記録する。

- [ADR 0081](0081-assistant-with-local-llm-and-connectors.md): 「モデルの管理」の既定モデル同梱および削除不可の記述、「ローカルのモデルは、いつも一つ以上入っているようにする」、ならびに受けいれ条件 A2（ネットワークを切ったままダウンロードなしで答えが返る）をこの ADR で置き換える。
- [ADR 0086](0086-qwen3-5-4b-as-provisional-default-model.md): 「仮の既定のモデル」における同梱および削除不可の記述をこの ADR で置き換える。

仕様書（`docs/specifications.md`）には、アシスタントの有効化トグル、モデルのオンデマンドダウンロード、プログレスバーとキャンセルおよびエラー表示の仕様を追記する。
`README.md` と `README.ja.md` には、アシスタントを有効にしたときにモデルをダウンロードする旨のみを簡潔に記し、詳細な UI 仕様は仕様書へ委ねる（[ADR 0272](0272-keep-the-specification-out-of-the-readme.md)）。

## 実装しないこと

- `llama-server` バイナリおよび動的ライブラリのオンデマンドダウンロード（引き続きアプリに同梱する）。
- HTTP Range リクエストを用いた中断箇所からのレジュームダウンロード（再試行時は最初から取り直す）。
- 複数モデルの並列ダウンロード（単一フライトのみ）。
- macOS 以外の OS 対応。

## 型とデータ構造

Rust 側および TypeScript 側で扱う進捗イベントと状態遷移の型を次のように定める。

```rust
#[derive(serde::Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum DownloadState {
    Downloading,
    Verifying,
    Completed,
    Cancelled,
    Failed,
}

#[derive(serde::Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelDownloadProgress {
    pub id: String,
    pub state: DownloadState,
    pub received_bytes: u64,
    pub total_bytes: u64,
    pub percent: f64,
    pub error: Option<String>,
}
```

```typescript
export type ModelDownloadState = "downloading" | "verifying" | "completed" | "cancelled" | "failed";

export type ModelDownloadProgress = {
  id: string;
  state: ModelDownloadState;
  receivedBytes: number;
  totalBytes: number;
  percent: number;
  error?: string | null;
};
```

## 不変条件

- I1: アプリバンドルのリソース（`src-tauri/resources/`）は `models/` 配下の GGUF ファイルを含まず、`llama.cpp/` のバイナリと動的ライブラリを含む。
- I2: `assistantEnabled` が `false` のとき、モデルのダウンロードは自動開始されず、`llama-server` も起動されない。
- I3: ダウンロード元 URL は `models::list()` の登録モデルから組み立てた `https://` の固定リビジョン URL に限られ、保存先パスは `models_dir` 直下の単一ファイル名に限られる。
- I4: ダウンロード失敗、SHA-256 不一致、およびキャンセルの終了後に `models_dir` へ `.part` ファイルが残らず、既存の配置済みモデルファイルは損なわれない。
- I5: 同一モデルのダウンロードが進行中に再度開始が要求されたとき二重起動せず、別モデルのダウンロードが進行中のときは開始を拒否する。
- I6: 進捗イベントの `receivedBytes` は `0 <= receivedBytes <= totalBytes` を満たし、`downloading` 状態の `percent` は単調非減少で、`0.0 <= percent <= 100.0` に収まる。
- I7: プログレスバーの UI は `role="progressbar"` と `aria-valuemin="0"`、`aria-valuemax="100"`、`aria-valuenow` を持ち、操作ボタンは最小ターゲットサイズ 24×24 CSS px 以上かつラベル文字サイズ 11 CSS px 以上を満たす。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `scripts/bundle-tools.sh` 実行後の `src-tauri/resources/` | `models/*.gguf` が存在せず、`llama.cpp/llama-server` が存在する | I1 |
| `assistantEnabled: false` の状態で起動し、アシスタントタブを表示する | ダウンロードが開始されず、`llama-server` も起動しない | I2 |
| `assistantEnabled: true` で `models_dir` に既定モデルが無い | 既定モデル `qwen3.5-4b` のダウンロードを 1 回開始する | I2, I5 |
| `assistantEnabled: true` で `models_dir` に既定モデルが既に存在する | ダウンロードを開始せず完了状態として扱う | I2 |
| 不正な ID や `../evil.gguf` を含むモデル定義でパスと URL を組み立てる | 拒否され、`models_dir` 外への書き込みを起こさない | I3 |
| ダウンロード中のサイズ 0 バイト | `receivedBytes: 0`、`percent: 0` | I6 |
| ダウンロード中のサイズが `totalBytes` と等しい | `receivedBytes == totalBytes`、`percent: 100` | I6 |
| ダウンロード中のファイルサイズが `totalBytes` を 1 バイト超える | `receivedBytes == totalBytes`、`percent: 100` にクランプされる | I6 |
| SHA-256 が一致しないファイルが取得された | `.part` が削除され、配置先ファイルは作られず、`failed` と次の一手を示す | I4 |
| ダウンロード途中でキャンセルが実行される | 子プロセスが停止し、`.part` が削除され、`cancelled` が通知される | I4 |
| 進行中のモデルに対して重複してダウンロードを要求する | 2 つ目のプロセスを起動しない | I5 |
| 別モデルダウンロード中に別のモデルを要求する | 競合エラーで拒否される | I5 |
| プログレスバー DOM を描画し、ライトとダークの両テーマで計測する | `role="progressbar"` と `aria-valuenow` を持ち、キャンセルボタンが 24×24 CSS px 以上である | I7 |

## 受けいれ条件

- A1: リリースビルドまたは `scripts/bundle-tools.sh` の成果物に `Qwen3.5-4B-Q4_K_M.gguf` が含まれず、`llama-server` が含まれている。
- A2: モデル未配置の環境で Aleph を起動した直後はダウンロードが走らず、設定画面またはアシスタントタブから「アシスタントを有効にする」を実行したときに初めて `Qwen3.5-4B-Q4_K_M.gguf` のダウンロードが始まり、プログレスバーとサイズおよび割合が更新される。
- A3: ダウンロード中に「キャンセル」を押すと即座に中断されて `.part` ファイルが消え、オフライン環境でダウンロードを実行すると [ADR 0189](0189-say-what-to-do-next-in-error-messages.md) に沿ったエラー文と「再試行」ボタンが表示される。
- A4: ダウンロード完了後に SHA-256 検証が通り、ローカルコネクタでアシスタントの推論が成功する。

## テスト設計

テスト名は [ADR 0209](0209-name-invariants-and-tests-by-the-shared-rule.md) の規則に従う。

- **Rust 単体テスト (`src-tauri/src/models.rs`)**:
  - `adr0298_i3_download_url_and_filename_reject_traversal`: `../` やスラッシュを含むファイル名および非 HTTPS URL を拒否することを検証する。
  - `adr0298_i4_cancel_and_hash_mismatch_remove_part_file_and_keep_existing`: 偽 `curl`（遅延終了または不良バイナリ生成）を用い、キャンセル、失敗、および SHA-256 不一致時に `.part` が残らず既存モデルが保たれることを検証する。
  - `adr0298_i5_single_flight_rejects_concurrent_other_model_and_deduplicates_same`: `Downloading` 状態の排他制御と同一モデルの重複抑止を検証する。
  - `adr0298_i6_progress_clamps_bytes_and_is_monotonic`: 0 バイト、ちょうど `totalBytes`、超過時のクランプと単調非減少性を検証する。
- **シェルスクリプトテスト**:
  - `ADR 0298 I1`: `scripts/bundle-tools.sh` のモックテストで `resources/models/` にモデルが配置されず、`resources/llama.cpp/` が配置されることを検証する。
- **フロントエンド単体テスト (`app/assistant/models.test.ts` 等)**:
  - `ADR 0298 I2: assistantEnabled が false のときダウンロードを開始しない`
  - `ADR 0298 I6: 進捗イベントを受けてプログレスバーの割合とテキストを更新する`
  - `ADR 0298 I7: プログレスバーの ARIA 属性とキャンセルボタンおよびエラー時の再試行ボタンを描画する`
  - エラー時に [ADR 0189](0189-say-what-to-do-next-in-error-messages.md) 形式の次の一手が含まれることもあわせて確認する。
- **手動受けいれ確認 (`A1`〜`A4`)**:
  - macOS の開発版 Aleph で `app_data_dir/models/` を空にした状態から起動し、有効化トリガー、プログレスバー更新、キャンセル、オフラインエラー表示、完了後の推論実行を順に確認する。

## トレードオフ

モデルをオンデマンドダウンロードにすると、初回有効化時に約 2.74 GB のネットワーク帯域と待機時間が必要になり、完全にオフラインの環境では初回セットアップができなくなる。
しかし、アシスタントを使わない大多数の利用者に毎回約 2.74 GB のアプリ配布サイズを課す負担と、CI および配布インフラの負荷を解消できる利点の方が大きい。

`llama-server`（約 17 MB）をアプリバンドルに同梱し続けることで、バンドルサイズは十数 MB 増える。
それでも、実行バイナリと複数の動的ライブラリをオンデマンド取得して macOS のコード署名と検疫属性（Quarantine）を回避する複雑さに比べ、同梱維持の方が遥かに単純で信頼性が高い。

進捗の計測は HTTP Range によるレジュームではなく単一ダウンロードの `.part` ファイルサイズ監視とし、失敗時は最初からやり直す方式を採る。
`curl` の出力フォーマット解析に依存しないため実装が単純で壊れにくく、失敗時も SHA-256 検証前に不完全な断片を残さない安全性を保てる。

## 参考文献

- [ADR 0081: 下部パネルに、ローカル LLM で動くアシスタントを置く](0081-assistant-with-local-llm-and-connectors.md)
- [ADR 0086: Qwen3.5-4B を、アシスタントの仮の既定のモデルにする](0086-qwen3-5-4b-as-provisional-default-model.md)
- [ADR 0189: エラーと警告の文に、何が起きたかと、次に何をすればよいかを書く](0189-say-what-to-do-next-in-error-messages.md)
- [ADR 0209: 不変条件とテストに同じ番号と名前の決まりを当てる](0209-name-invariants-and-tests-by-the-shared-rule.md)
- [ADR 0223: panini による文章の検査を実験的な機能として足す](0223-proofread-with-panini-as-an-experiment.md)
- [ADR 0272: README に仕様書の内容を書かない](0272-keep-the-specification-out-of-the-readme.md)
- [ADR 0291: すべての UI パーツをスタイルし WCAG 2.2 SC 2.5.8 以上のサイズを保つ](0291-style-all-ui-controls-and-enforce-minimum-target-size.md)
