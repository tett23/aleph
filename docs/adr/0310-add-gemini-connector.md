# ADR 0310: アシスタントのコネクタに Gemini を追加する

Status: accepted-pending

## 文脈

Aleph のアシスタントは、ローカル LLM、Claude Code、Codex の三つのコネクタを持つ（[ADR 0081](0081-assistant-with-local-llm-and-connectors.md)）。
しかし、Google の Gemini を利用する手段は無く、Gemini の API キーや公式 CLI を持つ書き手はアシスタントから Gemini を選べない。

一方、Gemini の周辺サービスは認証方式と利用規約の制約が Claude Code や Codex と大きく異なる。
Gemini CLI の利用規約文書は、サードパーティ製ソフトウェアや抽出した OAuth トークンで Gemini Code Assist などのバックエンドへ直接アクセスする行為を規約違反として禁じている。
また、無料枠の API や個人向け利用では、送信したプロンプトや原稿が製品改善と機械学習の学習に利用される場合がある。

そのため、本 ADR は `Connector::Gemini`（ID: `gemini`）を規約準拠の経路だけに限って追加することを提案する。
配布型デスクトップアプリとしての主経路は、書き手が用意する API キーで公式の Gemini Developer API または Vertex AI の HTTPS エンドポイントを呼び出す API モードとする。
副経路として、書き手が明示的に承認し、かつ OAuth 認証情報の保存先に一切触れない場合に限り、無改変の公式 `gemini` CLI をヘッドレスモードで呼ぶ CLI モードの境界を定める。

## 調査した事項

本節には、Aleph のリポジトリ（コミット [44b8c72](https://github.com/tett23/aleph/tree/44b8c72d349ee6ba2bd1fde35491d586c4420e5c)）、手元の `gemini` CLI、および一次文書で確かめた事実だけを書く。
確かめていない事項は「未確認」と明記する。

### 既存のコネクタ実装

`src-tauri/src/connectors.rs`（[connectors.rs:26-58](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/connectors.rs#L26-L58)）は、`Connector::{Local, Claude, Codex}` を定義する。
`id()` は `local`、`claude`、`codex` を返し、`program()` は `None`、`Some("claude")`、`Some("codex")` を返し、`name()` は `ローカル`、`Claude Code`、`Codex` を返す。
タイムアウト定数は `TIMEOUT` が 120 秒、`SHELL_TIMEOUT` が 10 秒であり、探索順の定数 `ORDER` は `[Place::LocalBin, Place::Homebrew]` である（[connectors.rs:15-21](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/connectors.rs#L15-L21)）。

外部 CLI の起動と隔離は `run_timed` と `run_in` が担う（[connectors.rs:273-338](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/connectors.rs#L273-L338)、[connectors.rs:386-436](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/connectors.rs#L386-L436)）。
`scratch` は一時ディレクトリ配下に権限 `0o700` のフォルダと空の `work/` を作り、`run_for` が終了時に削除する（[connectors.rs:355-369](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/connectors.rs#L355-L369)、[connectors.rs:451-463](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/connectors.rs#L451-L463)）。
`run_timed` は子プロセスを独立プロセスグループで起動し、時間切れ時にプロセスグループ全体へ `SIGKILL` を送るが、実行中の頼みを外部から中止する仕組みは未実装である（[ADR 0089](0089-revoke-connector-approval.md) でも送っている最中の頼みは止めない）。
`claude_args` は `-p --output-format json --json-schema <schema> --tools "" --no-session-persistence` を組み立て、`codex_args` は `exec --sandbox read-only --ephemeral --skip-git-repo-check --output-schema <file> -o <file> -C <work>` を組み立てる（[connectors.rs:77-108](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/connectors.rs#L77-L108)）。

回答検証とフォールバックは `parse_answer_for` と `ask_with_material` が担う（[connectors.rs:144-166](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/connectors.rs#L144-L166)、[connectors.rs:515-593](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/connectors.rs#L515-L593)）。
`checked` は `#[serde(deny_unknown_fields)]` 付きの `Answer` と `Edit` に照らし、`manuscript` フラグと `edit.file` の有無が一致しない案も弾く（[connectors.rs:127-154](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/connectors.rs#L127-L154)）。
`ask_with_material` は `llama::external_messages` で資料を UTF-8 の 65,536 バイト以内に収め（[llama.rs:49-60](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/llama.rs#L49-L60)）、失敗種別は `FailKind::{Start, Exit, Schema, Timeout}` の四つである（[connectors.rs:231-236](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/connectors.rs#L231-L236)）。
`manuscript` が真かつコンテキスト上限超過で失敗した場合は資料無しで一度だけ再試行し、それでも超過した場合はローカルへ頼み直さずにエラーを返す。
それ以外の失敗では、ローカルコネクタへ一度だけ頼み直す。

承認と設定の保護は `src-tauri/src/guard.rs` と `src-tauri/src/lib.rs` が担う。
`guard.rs` の `PATHS` は `claudePath` と `codexPath` を含む 8 件の配列であり、`binary_key` が CLI 名から設定鍵を返す（[guard.rs:612-621](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/guard.rs#L612-L621)、[guard.rs:736-747](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/guard.rs#L736-L747)）。
承認状態は `config.json` の `assistantApproved` に保存され、`merge` は画面からの保存による上書きを拒否する（[guard.rs:629-647](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/guard.rs#L629-L647)、[guard.rs:684-718](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/guard.rs#L684-L718)）。
`revoked` は現時点で `"claude" | "codex"` だけを受け入れる（[guard.rs:663-670](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/guard.rs#L663-L670)）。
`lib.rs` の `connector_approved` はネイティブダイアログ（`confirm`）で承認を取り、`assistant_connectors` は `[Local, Claude, Codex]` を返し、`assistant_ask` は通常 120 秒、原稿全体 600 秒のタイムアウトを使う（[lib.rs:2786-2831](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/lib.rs#L2786-L2831)、[lib.rs:2873-2900](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/lib.rs#L2873-L2900)）。
また `allows_assistant_project_reference` は `Connector::Local` かつ `model_id` が `"qwen"` で始まる場合にだけ真を返す（[lib.rs:3000-3002](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/lib.rs#L3000-L3002)）。

画面側と通信境界も既存の制約を持つ。
`src-tauri/tauri.conf.json` の CSP（`csp`）の `connect-src` は `'self' ipc: http://ipc.localhost` だけであり（`devCsp` はこれに `ws://localhost:1420` を加える）、画面から外部 HTTPS へ直接通信できない（[tauri.conf.json:17-18](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/tauri.conf.json#L17-L18)、[ADR 0042](0042-ipc-trust-boundary.md)）。
`src-tauri/Cargo.toml` には HTTP クライアントクレートが無く、モデルダウンロードは Rust から `/usr/bin/curl` を `AtomicBool` の中止フラグ付きで呼び出している（[Cargo.toml:18-32](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/Cargo.toml#L18-L32)、[lib.rs:2546](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/lib.rs#L2546)、[models.rs:263-310](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/models.rs#L263-L310)）。
手元の macOS の `/usr/bin/curl` は `8.7.1` である。
TypeScript 側は [api.ts:108](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/app/api.ts#L108) の `ConnectorId` が `"local" | "claude" | "codex"` であり、[mount.ts:67](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/app/assistant/mount.ts#L67) の `connectorName`（フォールバック分岐）と [mount.ts:140-144](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/app/assistant/mount.ts#L140-L144) の `projectReference` がコネクタ名と参照制限を扱う。
[tab.ts:100-103](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/app/assistant/tab.ts#L100-L103) の `connectorChoices` は `local` に加えて `found` が真のコネクタを列挙し、[models.ts:67-77](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/app/assistant/models.ts#L67-L77) と [models.ts:114-117](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/app/assistant/models.ts#L114-L117) が設定画面のコネクタの行を描画する。
[ADR 0081](0081-assistant-with-local-llm-and-connectors.md) の「実装しないこと」は「API キーで Anthropic や OpenAI の API を直接呼ぶこと」を挙げており、Gemini API は禁じていない。

### Gemini の利用規約とプライバシー条項

`google-gemini/gemini-cli` の `docs/resources/tos-privacy.md` は、サードパーティ製ソフトウェアやツールで Gemini Code Assist などのバックエンドへ直接アクセスする行為（例として Gemini CLI の OAuth トークンを他ツールで使う行為）を規約違反と明記し、アカウント停止または終了の事由になり得ると警告している。
同文書は、認証方式ごとに適用規約が分かれることを示しており、Gemini Developer API キー（Unpaid / Paid）と Vertex AI GenAI API キーが公式の API 認証経路として位置付けられている。

`https://ai.google.dev/gemini-api/terms`（2026-03-23 発効）の Unpaid Services 条項は、課金を有効にしていない Google AI Studio や Gemini API の無料枠について、送信したプロンプト（システム指示やファイルを含む）と応答を製品改善と機械学習技術に利用し、人間のレビュアーが閲覧する場合があると定める（ただし EEA、スイス、英国では Paid Services のデータ利用条項が適用される）。
同規約の Paid Services 条項は、有効な Cloud Billing アカウントを紐付けた Cloud Project で API を呼ぶ場合（および Google AI Studio での Workspace エンタープライズ契約など）に、プロンプトと応答を製品改善に利用しないと定める。
また、同規約の Use Restrictions には「Google AI Studio と Gemini API は業務用と開発目的であり消費者向けではない」「EEA、スイス、英国のユーザーへ API クライアントを提供する場合は Paid Services のみを使える」との記述がある。
書き手が自身の API キーを入力する BYOK（Bring Your Own Key）型デスクトップアプリにこの条項がどう適用されるかは未確認であり、公開前に法務またはメンテナーの確認を要する。

`https://geminicli.com/` の告知バナーは、無料枠および Google One ユーザー向けの Gemini CLI が 2026 年 6 月 18 日に Antigravity CLI へ置き換えられたこと、および Gemini CLI は Gemini 4 Neon 向けに最適化されていないことを案内している。
この移行状況により、配布アプリが `gemini` CLI の存在だけに依存する設計は持続性が低い。

### Gemini Developer API と手元の `gemini` CLI

Gemini Developer API の REST リファレンス（`https://ai.google.dev/api/generate-content`）では、`POST /v1beta/models/{model}:generateContent` を提供し、`systemInstruction` と `generationConfig.responseMimeType`（`application/json`）および `generationConfig.responseJsonSchema` を受け付ける。
API キー認証は `x-goog-api-key` ヘッダーを用いる。
`https://ai.google.dev/gemini-api/docs/api-key` によれば、2026 年 5 月 28 日以降、Google AI Studio で新規作成されるキーは既定で Authorization キーになり、制限の無い標準キーは拒否される。
また `https://ai.google.dev/gemini-api/docs/models` には `gemini-2.5-flash`、`gemini-3.6-flash`、`gemini-3.8-flash` などのモデル ID が掲載されている。
ただし `app/assistant/answer.schema.json` が使う `"additionalProperties": false` を `generateContent` の `responseJsonSchema` がそのまま受け付けるかは、実キーでの検証前のため未確認である。

手元の `/etc/profiles/per-user/tett23/bin/gemini`（版 `0.47.0`）の `--help` と `google-gemini/gemini-cli` の `docs/cli/headless.md` および `docs/cli/sandbox.md` で確認した仕様は次のとおりである。

| 項目 | 確認した事実 |
| --- | --- |
| ヘッドレス実行 | `-p` / `--prompt` で非対話モードに入り、指定文字列は標準入力に追記される |
| 出力形式 | `-o` / `--output-format json` で `{ response, stats, error? }` の単一 JSON を返す |
| サンドボックスとモード | `-s` / `--sandbox`（macOS では Seatbelt など）、`--approval-mode plan`（読み取り専用モード）がある |
| 終了コード（文書） | `0` 成功、`1` 一般または API エラー、`42` 入力エラー、`53` ターン上限超過 |
| 環境変数 | `NO_COLOR` で色出力を無効化、`GEMINI_API_KEY` で API キーを指定できる |
| Claude Code との差 | `--tools ""`、`--no-session-persistence`、`--json-schema` に当たるオプションは `0.47.0` の `--help` に無い |

空文字の `-p ""` を渡したときに標準入力だけを入力として `gemini 0.47.0` が正常に動作するかは、実アカウント通信を伴うため未確認である。

## 実装すること

### コネクタの追加と二つの実行モード

`Connector::Gemini`（ID: `gemini`、表示名: `Gemini`）を追加し、API モード（既定）と CLI モードの二つを扱う。
どちらのモードも [ADR 0062](0062-run-programs-off-the-main-thread.md) に従い、メインスレッドの外で実行する。

- **API モード（主経路）**: 追加の Rust HTTP クライアント依存を入れず、既存のモデルダウンロードと同じく `/usr/bin/curl` で Gemini Developer API（`POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`）または許可済みの Vertex AI HTTPS エンドポイントを呼び出す。API キーはプロセス環境変数 `GEMINI_API_KEY` から Rust 側で読み取り、WebView や `config.json` や Git には保持しない。API キーはコマンドライン引数に載せず、引用符、バックスラッシュ、改行、および制御文字が無いことを検証したうえで `curl -sS -K -`（`-L` は付けず、リダイレクト追跡を無効化する）の標準入力へ `header = "x-goog-api-key: <key>"` として渡す。HTTP ステータスコードを取得して 4xx/5xx と本文中のコンテキスト上限超過エラーを判別する。リクエスト本文は権限 `0o700` の一時フォルダ内の `0o600` ファイルに書き、`--data-binary @<file>` で渡して終了後にフォルダごと消去する。
- **CLI モード（副経路）**: 書き手が明示的に選択し、承認したときだけ、無改変の公式 `gemini` バイナリを `config.json` の `geminiPath`、`~/.local/bin`、Homebrew、ログインシェルの PATH の順で探す。空の一時フォルダ（`work/`）を作業フォルダにし、環境変数 `NO_COLOR=1` を付けて、`gemini -p <指示> --output-format json --sandbox --approval-mode plan` で起動し、プロンプトを標準入力へ渡す。`~/.gemini/` などの OAuth 認証ストアは読み取りもコピーも再利用もしない。CLI 出力の JSON エンベロープから `error` の有無を検査し、`response` 文字列をそのまま `parse_answer_for` で検証する（Markdown のコードフェンスなどで包まれた非準拠出力は `FailKind::Schema` として弾く）。

API モードの `{model}` は `geminiModel`（既定値は実装時確認のうえ決定、候補例 `gemini-2.5-flash`）から取得し、`[a-zA-Z0-9._-]+` のみに制限して URL パス注入を防ぐ。
`geminiEndpoint` を指定できる場合も、ホストを `generativelanguage.googleapis.com` または Vertex AI の公式 `aiplatform.googleapis.com`（`<region>-aiplatform.googleapis.com` を含む）の HTTPS URL に限定し、クエリ文字列、フラグメント、ユーザー情報を拒否する。

### 承認、同意文言、取り消し、プロジェクト参照の境界

既存の [ADR 0081](0081-assistant-with-local-llm-and-connectors.md) および [ADR 0089](0089-revoke-connector-approval.md) の同意、取り消し、および隔離の規約をそのまま `Connector::Gemini` に適用する。

- 承認は `config.json` の `assistantApproved` に `"gemini"` として保存し、Rust 側のネイティブダイアログ（`confirm`）だけで追加する。画面からの `merge` は変更できない。
- `guard::revoked` が `"gemini"` を受け入れるようにし、設定の「アシスタント」の節に Gemini のコネクタの行と「承認を取り消す」ボタンを表示する。
- `notice(Connector::Gemini)` には `// ADR 0189: not an error text` を付け、Google へ送る内容（頼み、対象テキスト、資料）、API キーまたはアカウントの区別、無料枠の API や CLI ではプロンプトと原稿が製品改善と学習および人手レビューに使われる場合があること、有料 API や Vertex AI や企業向け枠では学習に使われないことを明記する。CLI モードでは、`--sandbox` と `--approval-mode plan` でもコマンド実行やワークスペース外ファイル読み取りを完全には防げないことと、セッション履歴が残る可能性があることも示す。
- `allows_assistant_project_reference`（[lib.rs:3000-3002](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/lib.rs#L3000-L3002)）と `projectReference`（[mount.ts:140-144](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/app/assistant/mount.ts#L140-L144)）は `Connector::Gemini` を対象外とする。

### タイムアウト、中止、秘匿、フォールバック

既存の `run_timed` および `curl` 実行に `AtomicBool` の中止フラグを渡せる形へ拡張し、タイムアウト（通常 120 秒、原稿全体 600 秒）と明示的な中止の両方で子プロセスグループを確実に停止し、一時フォルダを削除する。
失敗時のフォールバックと秘匿ルールを次のとおり定める。

- 失敗種別は既存の `FailKind::{Start, Exit, Schema, Timeout}` を再利用する（HTTP 4xx/5xx や API `error` は `Exit`、JSON 形式不正やスキーマ不一致は `Schema`、時間切れは `Timeout`）。
- 書き手が中止したときは、ローカルへ頼み直さずに中止として終了する。
- `manuscript` が真かつコンテキスト上限超過で失敗した場合は、既存どおり資料無しで一度だけ再試行し、それでも超過すればローカルへ頼み直さずエラーを返す。
- 上記以外の失敗では、既存どおりローカルコネクタへ一度だけ頼み直し、回答に `fallbackReason` を付ける。
- API キーの文字列は、IPC の応答、`config.json`、標準出力と標準エラーのログ、`Failure::message`、`Fallback::message` のいずれにも記録しない。万一 API 応答や stderr に API キー本文が含まれていた場合は、メッセージ構築前にマスクする。

### 画面、設定、文書

`app/api.ts` の `ConnectorId` に `"gemini"` を足し、`app/assistant/mount.ts` のフォールバック表示名に `"Gemini"` を足す。
設定の `assistant_connectors` における `found` は、API モードでは非空で形式妥当な `GEMINI_API_KEY` が利用できるか、CLI モードでは無改変の `gemini` バイナリが見つかるかで判定する。
実装時は [ADR 0272](0272-keep-the-specification-out-of-the-readme.md) と [ADR 0082](0082-ui-names-and-glossary.md) に従い、`docs/specifications.md` と `docs/glossary.md` を更新し、README は変えない。

## 実装しないこと

- OAuth 認証ストア（`~/.gemini/` など）の読み取り、抽出、コピー、再利用、および非公開の Code Assist エンドポイントへの直接接続。
- Vertex AI の標準 IAM / OAuth 2.0 Bearer トークン認証（`gcloud` 連携や ADC の読み込み）。
- `config.json`、Git 管理下ファイル、WebView（`localStorage` など）への平文 API キーの保存。
- macOS キーチェーンへの API キー登録画面と保存処理（GUI 起動時の入力体験改善は別 ADR で検討する）。
- Gemini による画像入力や複数ファイル直接編集、および [ADR 0122](0122-confine-assistant-file-references-to-the-project.md) のローカル Qwen 用プロジェクト自動参照。
- 実行中リクエストの中止ボタン自体の新規 UI 設計（Rust 側の中止フラグ境界を定義し、ボタン配置は別 ADR で扱ってよい）。
- Anthropic API および OpenAI API の直接呼び出し（[ADR 0081](0081-assistant-with-local-llm-and-connectors.md) のまま対象外）。

## 型とデータ構造

追加および変更する主な定義を次に示す。

```rust
// src-tauri/src/connectors.rs
#[derive(serde::Deserialize, serde::Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Connector {
    Local,
    Claude,
    Codex,
    Gemini,
}

#[derive(serde::Deserialize, serde::Serialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum GeminiMode {
    #[default]
    Api,
    Cli,
}

pub struct GeminiConfig {
    pub mode: GeminiMode,
    pub model: String,            // 既定モデル ID。^[a-zA-Z0-9._-]+$ を満たす
    pub endpoint: Option<String>, // 省略時は Gemini Developer API。指定時は公式 HTTPS ホストのみ
}
```

```rust
// src-tauri/src/guard.rs（追加分）
const PATHS: [&str; 9] = [
    "libraryDir", "golemPath", "shemPath", "ktavPath", "sofelPath",
    "claudePath", "codexPath", "paniniPath", "geminiPath",
];
// binary_key("gemini") => Some("geminiPath")
// revoked(current, id) は "claude" | "codex" | "gemini" を許可
```

```ts
// app/api.ts
export type ConnectorId = "local" | "claude" | "codex" | "gemini";
```

`config.json` に置く Gemini 関連キーは `geminiMode`、`geminiModel`、`geminiEndpoint`、`geminiPath` とし、API キーを保存する鍵は作らない。
`assistantApproved` は既存の文字列配列のまま `"gemini"` を格納する。

## 不変条件

- I1: 書き手が承認していない `Connector::Gemini` は、API モードでも CLI モードでも外部通信および `gemini` プロセスの起動を行わない。
- I2: `Connector::Gemini` の API キーは、コマンドライン引数、`config.json`、IPC の応答、`Failure::message`、`Fallback::message`、およびログ出力に現れない。
- I3: API モードが接続を許可する URL は、クエリ文字列、フラグメント、ユーザー情報を含まない `https://generativelanguage.googleapis.com` または公式 `aiplatform.googleapis.com`（`<region>-aiplatform.googleapis.com` を含む）配下だけであり、`model` は `^[a-zA-Z0-9._-]+$` を満たす。
- I4: CLI モードは、`NO_COLOR=1`、`--output-format json`、`--sandbox`、`--approval-mode plan` を付けて空の一時フォルダを作業フォルダにして `gemini` を起動し、OAuth 認証ストアを参照しない。
- I5: `Connector::Gemini` の応答が `answer_schema(manuscript)`（`#[serde(deny_unknown_fields)]` および `manuscript` と `edit.file` の整合）に合わない場合は、`FailKind::Schema` として扱う。
- I6: `Connector::Gemini` が、`manuscript` が真のときのコンテキスト上限超過以外の `FailKind::{Start, Exit, Schema, Timeout}` で失敗したときは、ローカルコネクタへ一度だけ頼み直し、`fallback_reason.from` に `Connector::Gemini` を設定する。
- I7: `Connector::Gemini` の実行中に中止フラグが立った場合は、子プロセスグループを終了して一時フォルダを削除し、ローカルコネクタへ頼み直さない。
- I8: `guard::revoked(current, "gemini")` は `assistantApproved` から `"gemini"` をすべて除いて他の鍵を変えず、`merge` は取り消し後の状態を上書きしない。
- I9: `allows_assistant_project_reference(Connector::Gemini, _)` は常に偽を返す。
- I10: `notice(Connector::Gemini)` は、送信先（Google）、送信対象（頼み、対象、資料）、無料枠で学習と人手レビューに使われる場合があること、有料枠では学習に使われないこと、および CLI モードの隔離限界を含む。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 未承認の Gemini（API / CLI）で送る | `curl` も `gemini` も起動せずエラーを返す | I1 |
| `GEMINI_API_KEY` に値があり、stderr と argv を記録する偽 `curl` が失敗する | argv にキーが無く、エラー文と `Fallback::message` 内のキー文字列が伏せられる | I2, I6 |
| `GEMINI_API_KEY` が空、または引用符、バックスラッシュ、改行、制御文字を含む | `found` は偽または開始エラーとなり、キーを argv や `curl -K -` に渡さず `curl` を起動しない | I2 |
| `geminiEndpoint` が `http://...`、`https://evil.example/...`、クエリ付き URL、または `model` に `/` や `..` を含む | 通信せず拒否する | I3 |
| `geminiEndpoint` が省略され、`model` が `gemini-2.5-flash` | `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent` を選ぶ | I3 |
| 承認済み CLI モードで送る | 作業フォルダが空で、`NO_COLOR=1`、`--output-format json`、`--sandbox`、`--approval-mode plan` が渡り、終了後に一時フォルダが消える | I4 |
| API 応答または CLI の `response` が不正 JSON、余計なフィールド付き、または `manuscript` と `file` の不整合 | `FailKind::Schema` となりローカルへ一度だけ頼み直す | I5, I6 |
| Gemini が非ゼロ終了、HTTP 500、時間切れになる | ローカルへ一度だけ頼み直し、`fallback_reason.from` が `Gemini` になる | I6 |
| `manuscript` が真でコンテキスト超過が資料有りでも無しでも続く | ローカルへ頼み直さずコンテキスト超過エラーを返す | I6 |
| 実行中に中止フラグが立つ | プロセスグループが終了し、一時フォルダが消え、ローカル呼び出し回数が 0 になる | I7 |
| `assistantApproved` が `["claude", "gemini", "gemini"]` で `"gemini"` を取り消す | `["claude"]` になり、画面からの `merge` でも `"gemini"` が復活しない | I8 |
| `allows_assistant_project_reference(Connector::Gemini, "qwen3.5-4b")` | 偽を返す | I9 |
| `notice(Connector::Gemini)` を読む | Google、送信対象、無料枠の学習警告、有料枠の非学習、CLI 隔離限界を含む | I10 |

## 受けいれ条件

- A1: 自動テストで `I1` から `I10` の境界表の項目がすべて通る。
- A2: 承認していない状態で Gemini を選んで送ると、ネイティブの承認ダイアログにデータ学習に関する注意を含めた文言が出て、拒否すると通信も CLI 起動も行われない。
- A3: 有効な `GEMINI_API_KEY` を持つ環境で、API モードの Gemini に `style.toml` の書き換えを頼むと差分と説明が返り、「適用」と ⌘Z で往復できる。
- A4: 無効な API キーまたはオフライン状態で API モードの Gemini へ頼むと、キーを含まない失敗理由を伴ってローカルコネクタへ一度だけ頼み直される。
- A5: 設定の「アシスタント」の節で Gemini の「承認を取り消す」を押すと状態が更新され、次の送信で再び承認ダイアログが出る。

## テスト設計

- Rust の `src-tauri/src/connectors.rs` と `src-tauri/src/guard.rs` および `src-tauri/src/lib.rs` に、`adr0310_i1_...` から `adr0310_i10_...` の単体テストを置く。
- API モードのテストでは `/usr/bin/curl` を偽スクリプトに差し替え、`-K -` の標準入力、argv にキーが出ないこと、stderr 内のキー文字列のマスク、HTTP エラーや不正 JSON の `FailKind`、中止フラグによる停止を検査する（実ネットワークへは接続しない）。
- CLI モードのテストでは `gemini` を偽スクリプトに差し替え、`HOME` を空の一時フォルダへ向けた状態で、空の作業フォルダ、`NO_COLOR=1`、引数（`--output-format json`、`--sandbox`、`--approval-mode plan`）、エンベロープ解析、時間切れ、フォールバック、一時フォルダ削除を検査する。
- TypeScript 側では `app/assistant/tab.test.ts` と `app/assistant/models.test.ts` にテストを足し、Gemini の選択肢表示、コネクタの行、および取り消し後の状態（[ADR 0089](0089-revoke-connector-approval.md) I5 と本 ADR の `A5` に対応）を確かめる。
- `A2` から `A5` はデバッグ版でメンテナーが手で確かめ、結果を PR または `docs/audits/` に記録する。

## トレードオフ

API モードを主経路にすると、書き手が API キーを用意する手間が増える。
しかし、OAuth トークン流用の規約違反を避けられ、無料枠から Antigravity CLI へ移行した Gemini CLI の提供状況にも左右されずに動作する。

`/usr/bin/curl` を再利用すると、Rust の HTTP クライアントクレート追加やバイナリ肥大を避けられる。
一方で、curl 設定ファイルの書式検証や stderr の秘匿マスク、リダイレクト抑止を自前で厳密にテストする必要がある。

プロセス環境変数 `GEMINI_API_KEY` だけを読む設計では、macOS の GUI アプリを Finder から起動したときにログインシェルの環境変数を受け取れない場合がある。
ただし、`config.json` に平文のキーを書くリスクやログインシェル出力から秘匿値を抜き出すリスクを避けられる。
Finder 起動時の利便性（macOS キーチェーン連携など）は、本 ADR の運用経験を踏まえて別 ADR で判断する。

CLI モードでは、`gemini 0.47.0` に `--tools ""` や `--no-session-persistence` が無いため、Claude Code と同等の完全なツール遮断と履歴非保存を保証できない。
そのため、承認ダイアログにこの制約を明記し、API モードを既定とする。

### 未決事項（実装前に確認する点）

- 既定の `geminiModel` ID（`gemini-2.5-flash`、`gemini-3.6-flash`、`gemini-3.8-flash` などのどれを選ぶか、コストと構造化出力の精度で判断する）。
- `app/assistant/answer.schema.json` の `"additionalProperties": false` を `generateContent` の `responseJsonSchema` がそのまま受け付けるかの実機確認。
- `gemini 0.47.0` のヘッドレスモードで `-p ""`（空プロンプト＋標準入力）が通るか、短い固定指示を `-p` に渡す必要があるかの実機確認。
- Gemini API Additional Terms of Service の「業務用と開発目的」「EEA、スイス、英国における Paid Services 必須」条項が、BYOK 型デスクトップアプリの配布形態に与える影響の確認。
- macOS の GUI 起動時に書き手が API キーを渡す方法（将来 ADR でのキーチェーン対応の要否）。
- Vertex AI エンドポイントのパス形式と認証方式（`x-goog-api-key` が使える Express モード等の対象範囲をどこまで含め、IAM / Bearer トークン認証を対象外とするか）。

## 参考文献

- [ADR 0042](0042-ipc-trust-boundary.md)
- [ADR 0062](0062-run-programs-off-the-main-thread.md)
- [ADR 0081](0081-assistant-with-local-llm-and-connectors.md)
- [ADR 0082](0082-ui-names-and-glossary.md)
- [ADR 0089](0089-revoke-connector-approval.md)
- [ADR 0117](0117-expand-assistant-context.md)
- [ADR 0122](0122-confine-assistant-file-references-to-the-project.md)
- [ADR 0189](0189-say-what-to-do-next-in-error-messages.md)
- [ADR 0272](0272-keep-the-specification-out-of-the-readme.md)
- Gemini CLI, Notice on transition to Antigravity. https://geminicli.com/
- google-gemini/gemini-cli, License, Terms of Service, and Privacy Notices. https://github.com/google-gemini/gemini-cli/blob/main/docs/resources/tos-privacy.md
- google-gemini/gemini-cli, Headless mode reference. https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/headless.md
- google-gemini/gemini-cli, Sandboxing in Gemini CLI. https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/sandbox.md
- Google AI for Developers, Gemini API Additional Terms of Service (Effective March 23, 2026). https://ai.google.dev/gemini-api/terms
- Google AI for Developers, Using Gemini API keys. https://ai.google.dev/gemini-api/docs/api-key
- Google AI for Developers, Generating content (`generateContent` REST reference). https://ai.google.dev/api/generate-content
- Google AI for Developers, Gemini models. https://ai.google.dev/gemini-api/docs/models
