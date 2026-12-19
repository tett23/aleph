# ADR 0313: Claude Code と Codex のコネクタを API モード既定に変更し、CLI モードを明示選択制にする

Status: accepted-pending

## 文脈

Aleph のアシスタントは、ローカル LLM、Claude Code、Codex、および Gemini の四つのコネクタを持つ（[ADR 0081](0081-assistant-with-local-llm-and-connectors.md)、[ADR 0310](0310-add-gemini-connector.md)）。
このうち [ADR 0310](0310-add-gemini-connector.md) で追加した `Connector::Gemini` は、書き手の API キーを使う API モードを既定とし、公式 CLI を使う CLI モードを副経路として分離している。
しかし、`Connector::Claude` と `Connector::Codex` は依然としてローカルの CLI 起動だけを実装しており、API モードを持たない（[ADR 0081](0081-assistant-with-local-llm-and-connectors.md) が Anthropic と OpenAI の API 直接呼び出しを対象外としていたためである）。

一方、両プロバイダーの利用規約と認証境界には重要な差異と制約がある。
Anthropic の消費者向け利用規約および公式の法務文書は、Claude の Free、Pro、Max プランの OAuth ログインをサードパーティ製アプリや外部ハーネスへ通す行為を禁止しており、外部アプリでの利用には API キー（従量課金）または商用契約を求める。
OpenAI はローカルかつオープンソースのアプリ向けに Sign in with ChatGPT（SIWC）を提供しているものの、API モードの方が商用条件が明確で構造化出力のスキーマ契約も安定しており、Codex CLI の読み取り専用サンドボックスが防げないファイルシステム読み取り面を完全に無くせる。

そのため、本 ADR は `Connector::Claude`（ID: `claude`）と `Connector::Codex`（ID: `codex`）を [ADR 0310](0310-add-gemini-connector.md) と同じ構成へ揃えることを提案する。
既定の実行経路は、`ANTHROPIC_API_KEY` および `OPENAI_API_KEY` を用いて公式の HTTPS エンドポイントを `/usr/bin/curl` で直接呼び出す API モードとする。
既存の無改変 CLI を起動する CLI モードは新規設定では既定で無効とし、書き手が明示的に選択し同意文言へ再同意した場合にだけ実行する。
本 ADR が採択された場合、[ADR 0081](0081-assistant-with-local-llm-and-connectors.md) の「実装しないこと」に含まれる「API キーで Anthropic や OpenAI の API を直接呼ぶこと」の項を置き換える。

## 調査した事項

本節には、Aleph のリポジトリ（コミット [100ce71](https://github.com/tett23/aleph/tree/100ce7127949cf7a05c8b66cad556d3ce50c3587)）および Web 検索で参照した資料で確かめた事実だけを書く。
一次資料の全文を取得していない事項や実キーで疎通していない事項は「未確認」と明記する。

### 既存のコネクタ実装と [ADR 0310](0310-add-gemini-connector.md) の基盤

`src-tauri/src/connectors.rs` には、すでに [ADR 0310](0310-add-gemini-connector.md) の API モードおよび中止フラグ基盤が実装されている。
`Connector` 列挙型は `Local`、`Claude`、`Codex`、`Gemini` の四つであり、`CURL_PATH` は `"/usr/bin/curl"` である（[connectors.rs:21-39](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/connectors.rs#L21-L39)）。
`valid_gemini_api_key` は空文字や空白のみの値、制御文字（`0x20` 未満）、`DEL`（`0x7f`）、引用符（`0x22`、`0x27`）、バックスラッシュ（`0x5c`）を拒否する（[connectors.rs:142-148](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/connectors.rs#L142-L148)）。
`redact` と `redact_failure` はエラー文字列や標準出力と標準エラーから API キーを `[REDACTED]` へ伏せ、`write_private_file` は権限 `0o600` のファイルを `create_new(true)` で作成する（[connectors.rs:238-248](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/connectors.rs#L238-L248)、[connectors.rs:769-777](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/connectors.rs#L769-L777)）。
`scratch` は権限 `0o700` の一時フォルダと空の `work/` を作り、`run_for_with` が終了時にフォルダごと削除する（[connectors.rs:738-752](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/connectors.rs#L738-L752)、[connectors.rs:948-961](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/connectors.rs#L948-L961)）。
`run_timed_with` は独立したプロセスグループで子プロセスを起動し、`timeout` と `cancel: Option<&AtomicBool>` のどちらでも `kill_group` で `SIGKILL` を送る（[connectors.rs:649-721](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/connectors.rs#L649-L721)）。

一方、`Connector::Claude` と `Connector::Codex` の実行分岐はまだ CLI 専用であり、中止フラグと秘匿処理も通っていない。
`claude_args` は `-p --output-format json --json-schema <schema> --tools "" --no-session-persistence` を組み立て、`codex_args` は `exec --sandbox read-only --ephemeral --skip-git-repo-check --output-schema <file> -o <file> -C <work>` を組み立てる（[connectors.rs:267-298](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/connectors.rs#L267-L298)）。
`run_in_with` の `Claude` と `Codex` の分岐は `run_timed`（`cancel: None`）を呼び出しており（[connectors.rs:848-887](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/connectors.rs#L848-L887)）、`ask_with_options` の `needs_bin` は `GeminiMode::Api` だけをバイナリ不要と判定している（[connectors.rs:1092-1098](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/connectors.rs#L1092-L1098)）。
また、`ask_with_options` は `manuscript` が真かつコンテキスト上限超過で失敗した場合に資料無しで一度だけ再試行し、それでも超過すればローカルコネクタへ頼み直さずにエラーを返す（[connectors.rs:1102-1140](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/connectors.rs#L1102-L1140)）。
`notice` は現在の `Claude` と `Codex` を CLI モード前提の文面だけで返している（[connectors.rs:1151-1162](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/connectors.rs#L1151-L1162)）。

承認、取り消し、およびプロジェクト参照の境界は `src-tauri/src/guard.rs` と `src-tauri/src/lib.rs` に実装されている。
`guard.rs` は `PATHS` に `claudePath`、`codexPath`、`geminiPath` を持ち、`binary_key` が各 CLI 名から対応する鍵を返す（[guard.rs:612-622](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/guard.rs#L612-L622)、[guard.rs:737-749](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/guard.rs#L737-L749)）。
`ASSISTANT_APPROVED`（`"assistantApproved"`）は単一の文字列配列として `"claude"`、`"codex"`、`"gemini"` を保持し、API モードと CLI モードを区別していない（[guard.rs:630-671](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/guard.rs#L630-L671)）。
`guard::merge` は WebView からの保存による `assistantModel` と `assistantApproved` の上書きを拒否し、`guard::revoked` は `"claude" | "codex" | "gemini"` を受け入れる（[guard.rs:664-671](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/guard.rs#L664-L671)、[guard.rs:685-695](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/guard.rs#L685-L695)）。
`lib.rs` の `connector_approved` はネイティブダイアログ（`confirm`）で承認を取り（[lib.rs:2786-2800](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/lib.rs#L2786-L2800)）、`assistant_connectors` は `Gemini` だけ `mode` に応じて `GEMINI_API_KEY` またはバイナリ探索で `found` を判定している（[lib.rs:2816-2842](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/lib.rs#L2816-L2842)）。
`allows_assistant_project_reference` は `Connector::Local` かつ `model_id` が `"qwen"` で始まる場合だけ真を返し、`Claude` と `Codex` では常に偽である（[lib.rs:3051-3053](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/lib.rs#L3051-L3053)）。
画面側の `app/assistant/mount.ts` の `projectReference` も `connector === "local"` のときだけ参照情報を組み立てる（[mount.ts:142-146](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/app/assistant/mount.ts#L142-L146)）。

なお、既存の回答検証スキーマ `app/assistant/answer.schema.json` は、ルートと `edits.items` の両方に `"additionalProperties": false` を含み、すべてのプロパティを `required` に列挙している（[answer.schema.json:1-17](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/app/assistant/answer.schema.json#L1-L17)）。
`llama::answer_schema(manuscript)` は `manuscript` が真のときに `file` プロパティを追加し、`required` を `["file", "find", "replace"]` に更新して返す（[llama.rs:129-137](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/llama.rs#L129-L137)）。
[ADR 0081](0081-assistant-with-local-llm-and-connectors.md) の 294 行目は「API キーで Anthropic や OpenAI の API を直接呼ぶこと」を「実装しないこと」に挙げている。

### Anthropic Messages API と利用規約

Web 検索で得た Anthropic 公式文書由来の情報によれば、Messages API の仕様と利用規約の要点は次のとおりである。

| 項目 | 検索結果で得た情報（実キー検証前および原文未取得の点は未確認） |
| --- | --- |
| エンドポイント | `POST https://api.anthropic.com/v1/messages` |
| 必須ヘッダー | `x-api-key: <ANTHROPIC_API_KEY>`、`anthropic-version: 2023-06-01`、`content-type: application/json` |
| 構造化出力 | `output_config: { "format": { "type": "json_schema", "schema": <JSON Schema> } }`（旧 `output_format` とベータヘッダーは不要） |
| 出力上限指定 | `max_tokens` は必須パラメータ |
| 応答構造 | HTTP 200 で `content` 配列（`type: "text"` の `text`）と `stop_reason`（`"end_turn"`、`"max_tokens"`、`"refusal"` など）を返す |
| `refusal` 応答 | HTTP 200 のまま `stop_reason: "refusal"` となり、`content` が空配列になり得る |
| 利用規約 | Free、Pro、Max の OAuth トークンは公式の Claude.ai および Claude Code 専用であり、サードパーティ製アプリや外部ハーネスでの利用は規約違反 |

ただし、最新の推奨 Claude モデル ID、適切な既定の `max_tokens` 値、`llama::answer_schema(manuscript)` を `output_config.format.schema` へ渡した際の受容可否、およびコンテキスト上限超過時の正確なエラーメッセージ文字列は、実キーでの疎通前のため未確認である。
また、BYOK（Bring Your Own Key）型デスクトップアプリから公式 `claude` CLI を子プロセスとして起動するケースが消費者向け規約にどう抵触し得るかについて、一次規約原文の法務確認は未実施である。

### OpenAI Responses API と Sign in with ChatGPT

Web 検索で得た OpenAI 公式文書由来の情報によれば、Responses API の仕様と認証方針の要点は次のとおりである。

| 項目 | 検索結果で得た情報（実キー検証前および原文未取得の点は未確認） |
| --- | --- |
| エンドポイント | `POST https://api.openai.com/v1/responses` |
| 必須ヘッダー | `Authorization: Bearer <OPENAI_API_KEY>`、`Content-Type: application/json` |
| リクエスト構造 | `model`、`instructions`（システム指示）、`input`（配列または文字列）、`store: false`（保存抑止） |
| 構造化出力 | `text: { "format": { "type": "json_schema", "name": "...", "strict": true, "schema": <JSON Schema> } }`（`additionalProperties: false` と全プロパティの `required` 指定が必要） |
| 応答構造 | `output` 配列内にメッセージ項目やツール項目などが並び、`type: "message"` 内の `content` 配列にある `type: "output_text"` の `text` を取り出す |
| SIWC の方針 | ローカルかつオープンソースのアプリ向けに Sign in with ChatGPT（OAuth）でのプラン枠利用を認めている（トークンのローカル保持、パスワードや Cookie 収集の禁止などが条件） |

ただし、最新の推奨 OpenAI モデル ID、`llama::answer_schema(manuscript)` に `strict: true` を付けたときの実キーでの受容可否、およびコンテキスト上限超過時の正確なエラー JSON 構造は、実キーでの疎通前のため未確認である。

## 実装すること

### 二つの実行モードと API モード（既定）

`Connector::Claude` と `Connector::Codex` のそれぞれに、API モード（既定）と CLI モード（明示選択）を導入する。
どちらのモードも [ADR 0062](0062-run-programs-off-the-main-thread.md) に従い、メインスレッドの外で実行する。
また、既存の `valid_gemini_api_key` を汎用的な API キー検証関数（たとえば `valid_api_key`）へ共通化し、Gemini、Claude、Codex のすべてで再利用する。

- **共通の通信と隔離**: 追加の Rust HTTP クライアントクレートを入れず、`/usr/bin/curl` を `curl -sS -K -` で呼び出す。`-L` は付けず、リダイレクト追跡を無効化する。API キーはコマンドライン引数に載せず、非空かつ制御文字、`DEL`、引用符、バックスラッシュを含まないことを検証したうえで、標準入力経由で `curl` へ渡す。リクエスト本文は権限 `0o700` の一時フォルダ内の権限 `0o600` のファイル（`write_private_file`）に書き、`--data-binary @<file>` で渡して終了時および中止時にフォルダごと削除する。
- **Claude API モード（既定）**: 環境変数 `ANTHROPIC_API_KEY` を Rust 側で読み取り、`POST https://api.anthropic.com/v1/messages` へ送る。`curl -K -` の標準入力へ `header = "x-api-key: <key>"` を渡し、引数で `anthropic-version: 2023-06-01` と `content-type: application/json` を付ける。リクエスト本文は `model`、`max_tokens`、`system`（`Role::System` を連結、空なら省略）、`messages`（`Role::User` と `Role::Assistant` の配列）、および `output_config.format`（`type: "json_schema"`、`schema: llama::answer_schema(manuscript)`）を含める。HTTP 2xx 応答では `error` が非 null、または `stop_reason` が `"refusal"` もしくは `"max_tokens"` であれば `FailKind::Exit` とする。正常終了時は `content` 配列内の `type: "text"` の `text` を連結し、空であれば `FailKind::Schema` とし、それ以外は `parse_answer_for(&text, manuscript)` で検証する。
- **Codex API モード（既定）**: 環境変数 `OPENAI_API_KEY` を Rust 側で読み取り、`POST https://api.openai.com/v1/responses` へ送る。`curl -K -` の標準入力へ `header = "Authorization: Bearer <key>"` を渡し、引数で `Content-Type: application/json` を付ける。リクエスト本文は `model`、`instructions`（`Role::System` を連結、空なら省略）、`input`（`Role::User` と `Role::Assistant` の `{ role, content }` 配列）、`store: false`、および `text.format`（`type: "json_schema"`、`name: "aleph_answer"`、`strict: true`、`schema: llama::answer_schema(manuscript)`）を含める。HTTP 2xx 応答では `error` が非 null であれば `FailKind::Exit` とし、`output` 配列内の `type: "message"` かつ `role: "assistant"` の項目の `content` から `type: "output_text"` の `text` を連結し、`parse_answer_for(&text, manuscript)` で検証する。

エンドポイントとモデル ID の検証は厳密な許可リストで行う。
`claudeModel` と `codexModel` は `^[a-zA-Z0-9._-]+$` のみを許可し、空または不正な文字を含む場合は通信せず `FailKind::Start` とする。
`claudeEndpoint` を指定できる場合も、スキームが `https`、ホストが `api.anthropic.com`、パスが `/v1/messages` の完全一致であり、ポート番号、ユーザー情報、クエリ文字列、フラグメント、制御文字、空白を含まない URL だけに制限する。
`codexEndpoint` を指定できる場合も、スキームが `https`、ホストが `api.openai.com`、パスが `/v1/responses` の完全一致であり、同じ禁止文字と成分の制約を満たす URL だけに制限する。

### CLI モード（明示選択）

新規設定では `claudeMode` と `codexMode` の既定値をどちらも `"api"` とし、CLI モードは既定で無効にする。
書き手が明示的に `"cli"` を選び、かつ後述する CLI モード用の同意ダイアログで再同意した場合に限り、既存の無改変 CLI 引数のまま起動する。

- **Claude CLI モード**: 既存の `claude_args`（`-p --output-format json --json-schema <schema> --tools "" --no-session-persistence`）を変更せず、空の一時フォルダ（`work/`）を作業フォルダにして起動し、結果を `claude_answer_for` で検証する。
- **Codex CLI モード**: 既存の `codex_args`（`exec --sandbox read-only --ephemeral --skip-git-repo-check --output-schema <file> -o <file> -C <work>`）を変更せず、空の一時フォルダ（`work/`）を作業フォルダにして起動し、`answer.json` を `parse_answer_for` で検証する。
- **認証ストアの非接触**: `~/.claude/`、`~/.codex/`、OS キーチェーン、その他の OAuth 認証ストアを読み取り、抽出、コピー、またはプロキシしない。
- **中止フラグの適用**: `Claude` と `Codex` の CLI モードも `run_timed_with` に `cancel: Option<&AtomicBool>` を渡し、中止時にプロセスグループを終了して一時フォルダを削除する。

### 承認、同意文言、取り消し、既存利用者の移行

API モードと CLI モードで適用される規約およびリスクが異なるため、CLI モードの同意状態を Rust 専用の保護鍵で分離する。

- **承認状態の保存と保護**: 既存の `assistantApproved` に加え、Rust 専用鍵 `assistantCliApproved`（`"assistantCliApproved"`）を `src-tauri/src/guard.rs` に追加する。`guard::merge` は WebView からの `assistantCliApproved` の上書きを拒否する。これにより、画面側から `claudeMode` や `codexMode` を `"cli"` に変えても、ネイティブダイアログによる CLI 同意が無ければ CLI は起動しない。`connector_approved` はモードを受け取って `notice_for(c, mode)` を表示し、承認時に `Api` なら `assistantApproved`、`Cli` なら `assistantCliApproved` へ書き込む。拒否時は `curl` も CLI も起動せず未承認エラーを返す。
- **承認の取り消し**: `guard::revoked(current, id)` は `"claude"`、`"codex"`、`"gemini"` を受け入れ、指定された `id` を `assistantApproved` と `assistantCliApproved` の両方からすべて除く。
- **既存利用者の移行**: 既存の `config.json` に `claudeMode` または `codexMode` が無い場合、既定値の `"api"` として扱う。また、既存の `assistantApproved` に `"claude"` や `"codex"` が含まれていても、`assistantCliApproved` には自動で引き継がない。既存利用者が CLI モードを使う場合は、明示的にモードを `"cli"` へ切り替え、新しい CLI 同意ダイアログで再同意する必要がある。
- **一覧と実行時の判定**: `assistant_connectors` の `ConnectorInfo` では、Claude と Codex の `found` は `Api` モード時に形式妥当な `ANTHROPIC_API_KEY` または `OPENAI_API_KEY` の有無で、`Cli` モード時に無改変バイナリの有無で判定する。同じ `approved` は `Api` モード時に `assistantApproved`、`Cli` モード時に `assistantCliApproved` で判定する。
- **プロジェクト参照の境界**: `allows_assistant_project_reference`（[lib.rs:3051-3053](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/lib.rs#L3051-L3053)）と `projectReference`（[mount.ts:142-146](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/app/assistant/mount.ts#L142-L146)）は、API モードと CLI モードのいずれでも `Connector::Claude` と `Connector::Codex` では常に偽および `undefined` を返す。

同意ダイアログの文言を返す `notice` は、モードごとに分けた関数（または `notice_for(c, mode)` と互換用の `notice(c)`）を用意し、すべてに `// ADR 0189: not an error text` を付ける。
各文言に必ず含める要点は次のとおりである。

- **Claude API モード**: 頼み、対象テキスト、資料を `ANTHROPIC_API_KEY` で Anthropic へ送ること、およびローカルのファイル読み書きやコマンド実行を行わないこと。
- **Claude CLI モード**: 頼み、対象テキスト、資料を書き手のアカウントで Anthropic へ送ること、`--tools ""` によりファイル読み書きとコマンド実行をしないこと、および Anthropic の消費者向け利用規約が個人向け Free、Pro、Max の OAuth ログインをサードパーティ製アプリや外部ハーネス経由で使う行為を禁止しているため、商用契約、API キー認証、または Enterprise 資格情報での利用を推奨し、それ以外は書き手の責任となること。
- **Codex API モード**: 頼み、対象テキスト、資料を `OPENAI_API_KEY` で OpenAI へ送ること、および `store: false` を指定しローカルのファイル読み書きやコマンド実行を行わないこと。
- **Codex CLI モード**: 頼み、対象テキスト、資料と Codex が読んだファイルを書き手のアカウントで OpenAI へ送ること、読み取り専用サンドボックスは書き込みを止めるがコマンド実行とディスク読み取りを完全には止めないこと、および OpenAI はローカルかつオープンソースのアプリ向けに Sign in with ChatGPT（SIWC）を認めているものの、API モードの方が商用条件が明確で構造化出力のスキーマ契約も安定しておりファイルシステム読み取り面が無いこと。

### タイムアウト、中止、秘匿、フォールバック、画面

失敗種別、再試行、フォールバック、および秘匿ルールは [ADR 0310](0310-add-gemini-connector.md) と統一する。

- **失敗種別**: 許可外 URL、不正モデル ID、一時ファイル作成失敗、`curl` や CLI の起動失敗は `FailKind::Start` とする。HTTP 4xx/5xx、応答の `error` フィールド、`stop_reason` の `"refusal"` や `"max_tokens"`、非ゼロ終了コードは `FailKind::Exit` とする。JSON 形式不正、スキーマ不一致、本文テキスト欠落は `FailKind::Schema` とする。時間切れは `FailKind::Timeout` とする。
- **API キー欠落または形式不正**: API モードで `ANTHROPIC_API_KEY` または `OPENAI_API_KEY` が未設定または形式不正の場合、`assistant_connectors` は `found` を偽とし、`assistant_ask` は `curl` を起動せずローカルへ頼み直さないエラー（`not_found`）を返す。
- **中止**: 実行中に中止フラグが立った場合、子プロセスグループを終了して一時フォルダを削除し、ローカルコネクタへ頼み直さずに中止として返す。
- **コンテキスト上限超過**: `manuscript` が真かつコンテキスト上限超過で失敗した場合は、資料無しで一度だけ再試行し、それでも超過した場合はローカルコネクタへ頼み直さずにエラーを返す。
- **ローカルへのフォールバック**: 上記以外の失敗では、ローカルコネクタへ一度だけ頼み直し、`fallback_reason.from` に元のコネクタ（`Claude` または `Codex`）を設定する。
- **秘匿**: `ANTHROPIC_API_KEY` と `OPENAI_API_KEY` の文字列は、`config.json`、WebView、Git 管理下ファイル、コマンドライン引数、IPC 応答、標準出力と標準エラーのログ、`Failure::message`、`Fallback::message` のいずれにも残さない。応答本文や stderr にキー本文が含まれていた場合は、メッセージ構築前に `[REDACTED]` へ置換する。

実装時は [ADR 0272](0272-keep-the-specification-out-of-the-readme.md) と [ADR 0082](0082-ui-names-and-glossary.md) に従い、`docs/specifications.md` と `docs/glossary.md` を更新し、README は変更しない。

## 実装しないこと

- OAuth トークン、OS キーチェーン項目、`~/.claude/`、`~/.codex/` の認証情報の読み取り、抽出、コピー、再利用、またはプロキシ。
- `config.json`、Git 管理下ファイル、WebView（`localStorage` など）への `ANTHROPIC_API_KEY` または `OPENAI_API_KEY` の保存。
- macOS キーチェーンへの API キー登録画面と保存処理（GUI 起動時の入力体験改善は [ADR 0310](0310-add-gemini-connector.md) と同じく別 ADR で検討する）。
- OpenAI Chat Completions API（`/v1/chat/completions`）の同時サポート（まずは `/v1/responses` のみに絞り、必要性が出た場合に別 ADR で検討する）。
- Anthropic または OpenAI のネイティブツール（Web 検索、コード実行、ファイル操作など）の有効化。
- [ADR 0122](0122-confine-assistant-file-references-to-the-project.md) のローカル Qwen 用プロジェクト自動参照の `Claude` および `Codex` への開放。
- 実行中リクエストの中止ボタン自体の新規 UI 設計（Rust 側の中止フラグ境界を定義し、ボタン配置は別 ADR で扱う）。

## 型とデータ構造

追加および変更する主な定義を次に示す。

```rust
// src-tauri/src/connectors.rs
#[derive(serde::Deserialize, serde::Serialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum ConnectorMode {
    #[default]
    Api,
    Cli,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ApiConnectorConfig {
    pub mode: ConnectorMode,
    pub model: String,            // ^[a-zA-Z0-9._-]+$ を満たす
    pub endpoint: Option<String>, // 省略時は公式エンドポイント。指定時は許可済み完全一致 HTTPS URL のみ
}

pub struct ApiConnectorOptions<'a> {
    pub config: &'a ApiConnectorConfig,
    pub api_key: Option<&'a str>,
    pub curl: &'a Path,
    pub cancel: Option<&'a AtomicBool>,
}
```

```rust
// src-tauri/src/guard.rs（追加分）
pub const ASSISTANT_CLI_APPROVED: &str = "assistantCliApproved";

// approved_cli(current, id) -> bool
// approve_cli(current, id) -> Value
// revoked(current, id) -> Result<Value, String>
//   "claude" | "codex" | "gemini" を受け入れ、
//   ASSISTANT_APPROVED と ASSISTANT_CLI_APPROVED の両方から id を除く。
// merge(current, incoming) -> Value
//   ASSISTANT_MODEL, ASSISTANT_APPROVED, ASSISTANT_CLI_APPROVED の上書きを拒否する。
```

`config.json` に置く関連キーは `claudeMode`、`claudeModel`、`claudeEndpoint`、`claudePath`、`codexMode`、`codexModel`、`codexEndpoint`、`codexPath`、`assistantApproved`、および `assistantCliApproved` である。
API キーを保存する鍵は作らない。
既存の `GeminiMode` はそのまま維持するか、互換を保ちつつ `ConnectorMode` と共通化する（実装時の差分を小さく保つ方を選んでよい）。

## 不変条件

- I1: API モードで `assistantApproved` に無い `Connector::Claude` または `Connector::Codex` は、外部通信および `curl` の起動を行わない。
- I2: CLI モードで `assistantCliApproved` に無い `Connector::Claude` または `Connector::Codex` は、`assistantApproved` の有無にかかわらず `claude` および `codex` プロセスを起動しない。
- I3: `ANTHROPIC_API_KEY` および `OPENAI_API_KEY` は、コマンドライン引数、`config.json`、WebView 応答、IPC 応答、`Failure::message`、`Fallback::message`、およびログ出力に現れない。
- I4: `ANTHROPIC_API_KEY` または `OPENAI_API_KEY` が空、空白のみ、または制御文字、`DEL`、引用符、バックスラッシュを含む場合、対応する API モードの `found` は偽となり、`curl` を起動しない。
- I5: Claude API モードが許可する URL はポート番号、ユーザー情報、クエリ文字列、フラグメントを含まない `https://api.anthropic.com/v1/messages` だけであり、Codex API モードが許可する URL は同じ制約を満たす `https://api.openai.com/v1/responses` だけであり、どちらも `model` は `^[a-zA-Z0-9._-]+$` を満たす。
- I6: API モードの `curl` 呼び出しには `-L` を含めず、リクエスト本文は権限 `0o700` の一時フォルダ内の権限 `0o600` のファイルに書き、終了時および中止時に一時フォルダを削除し、Codex API モードの本文は `store: false` を含む。
- I7: `claudeMode` と `codexMode` が未設定または不正値のときはどちらも `ConnectorMode::Api` となり、既存の `assistantApproved` から `assistantCliApproved` へ自動移行しない。
- I8: API モードまたは CLI モードの応答が `answer_schema(manuscript)`（`#[serde(deny_unknown_fields)]` および `manuscript` と `edit.file` の整合）に合わない場合、または本文テキストが欠落する場合は、`FailKind::Schema` として扱う。
- I9: `Connector::Claude` と `Connector::Codex` が、`manuscript` が真のときのコンテキスト上限超過以外の `FailKind::{Start, Exit, Schema, Timeout}` で失敗したときは、ローカルコネクタへ一度だけ頼み直し、`fallback_reason.from` に元のコネクタを設定する。
- I10: 実行中に中止フラグが立った場合は、API モードと CLI モードのいずれでも子プロセスグループを終了して一時フォルダを削除し、ローカルコネクタへ頼み直さない。
- I11: `guard::revoked(current, id)`（`id` が `"claude"` または `"codex"`）は `assistantApproved` と `assistantCliApproved` の両方から `id` をすべて除いて他の鍵を変えず、`guard::merge` は取り消し後の両鍵を上書きしない。
- I12: `allows_assistant_project_reference` は、`Connector::Claude` と `Connector::Codex` のどちらでも常に偽を返す。
- I13: CLI モードの同意文言は、Claude では消費者向け OAuth の第三者ハーネス利用禁止と商用資格情報または自己責任の案内を含み、Codex では SIWC の許容範囲、API モードの優位点、および読み取り専用サンドボックスの隔離限界を含む。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| API モードで未承認の Claude または Codex へ送る | `curl` を起動せずエラーを返す | I1 |
| `assistantApproved` に `"claude"` のみあり、`assistantCliApproved` は空で CLI モードへ送る | `claude` を起動せず、CLI 同意を要するエラーを返す | I2, I7 |
| `assistantApproved` に `"codex"` のみあり、`assistantCliApproved` は空で CLI モードへ送る | `codex` を起動せず、CLI 同意を要するエラーを返す | I2, I7 |
| キーに値があり、stderr と argv を記録する偽 `curl` が失敗する | argv にキーが無く、エラー文と `Fallback::message` 内のキー文字列が `[REDACTED]` に伏せられる | I3, I9 |
| `ANTHROPIC_API_KEY` または `OPENAI_API_KEY` が空、空白のみ、引用符、バックスラッシュ、改行、または `DEL` を含む | `found` が偽になり、`curl` を起動せずエラーを返す | I3, I4 |
| `claudeEndpoint` が `http://...`、`https://evil.example/v1/messages`、`https://api.anthropic.com/v1/other`、クエリ付き、またはポート付き | 通信せず `FailKind::Start` で拒否する | I5 |
| `codexEndpoint` が `https://api.openai.com/v1/chat/completions`、`https://evil.example/v1/responses`、ユーザー情報付き、または `model` に `/` や `..` を含む | 通信せず `FailKind::Start` で拒否する | I5 |
| 有効な設定とキーで Claude API モードおよび Codex API モードを実行する | `-L` 無しの `curl -sS -K -` が呼ばれ、本文ファイル権限が `0o600`、親フォルダが `0o700`、Codex 本文に `store: false` があり、終了後にフォルダが消える | I5, I6 |
| `config.json` に `claudeMode` と `codexMode` が無い、または `"unknown"` である | 両方とも `ConnectorMode::Api` と解釈され、`assistantCliApproved` は空のまま維持される | I7 |
| Claude API の HTTP 200 応答が `stop_reason: "refusal"` または `"max_tokens"` | `FailKind::Exit` となりローカルへ一度だけ頼み直す | I9 |
| HTTP 200 応答の本文が不正 JSON、余計なフィールド付き、コードフェンス囲み、`manuscript` と `file` の不整合、または本文テキスト欠落 | `FailKind::Schema` となりローカルへ一度だけ頼み直す | I8, I9 |
| `manuscript` が真でコンテキスト上限超過が資料有りでも無しでも続く | ローカルへ頼み直さずコンテキスト上限超過エラーを返す | I9 |
| 実行中（API または CLI）に中止フラグが立つ | プロセスグループが終了し、一時フォルダが消え、ローカル呼び出し回数が 0 になる | I10 |
| `assistantApproved: ["claude", "codex"]` と `assistantCliApproved: ["claude", "claude", "codex"]` で `"claude"` を取り消す | 両方から `"claude"` だけが消え、画面からの `merge` でも `"claude"` が復活しない | I11 |
| `allows_assistant_project_reference(Claude, "qwen3.5-4b")` および `allows_assistant_project_reference(Codex, "qwen3.5-4b")` | どちらも偽を返す | I12 |
| `notice_for(Claude, Cli)` と `notice_for(Codex, Cli)` を読む | 規約制約、SIWC と API 優位点、および Codex の読み取り隔離限界をそれぞれ含む | I13 |

## 受けいれ条件

- A1: 自動テストで `I1` から `I13` の境界表の項目がすべて通る。
- A2: 新規設定で Claude または Codex を選ぶと API モードが既定になり、対応する環境変数 API キーが無い場合は `found` が偽になって CLI は自動起動しない。
- A3: 有効な `ANTHROPIC_API_KEY` と `OPENAI_API_KEY` を持つ環境で、それぞれ `style.toml` の書き換えを頼むと差分と説明が返り、「適用」と ⌘Z で往復できる。
- A4: 過去に CLI モードを承認済みの設定から更新した後、モードを `"cli"` へ切り替えて送ると新しい CLI 同意ダイアログが表示され、拒否すると CLI は起動しない。
- A5: 設定の「アシスタント」の節で Claude または Codex の「承認を取り消す」を押すと `assistantApproved` と `assistantCliApproved` の両方が消え、次の送信で再び承認ダイアログが出る。

## テスト設計

- Rust の `src-tauri/src/connectors.rs`、`src-tauri/src/guard.rs`、および `src-tauri/src/lib.rs` に、`adr0313_i1_...` から `adr0313_i13_...` の単体テストを置く。
- API モードのテストでは `/usr/bin/curl` を偽スクリプトに差し替え、`-K -` の標準入力、`-L` が無いこと、argv にキーが出ないこと、一時フォルダ権限 `0o700` と本文ファイル権限 `0o600`、終了後の削除、Anthropic の `x-api-key` と `anthropic-version` と `output_config.format` と `stop_reason` 判定、OpenAI の `Authorization: Bearer` と `store: false` と `text.format` と `output_text` 抽出、stderr および応答本文内のキー文字列のマスク、HTTP エラーと不正 JSON の `FailKind`、中止フラグによる停止を検査する（実ネットワークへは接続しない）。
- CLI モードのテストでは偽の `claude` と `codex` スクリプトを用い、`assistantCliApproved` 欠如時の拒否、既存の `claude_args` と `codex_args` の維持、中止フラグによるプロセスグループ停止と一時フォルダ削除を検査する。
- `guard.rs` のテストでは、`revoked` が `assistantApproved` と `assistantCliApproved` の両方から対象を除き、`merge` が両鍵の上書きを拒否することを検査する。
- 既存の `adr0081` および `adr0089` のうち、デフォルトモード変更や同意文言更新で前提が変わるテストは、本 ADR の規約に合わせて見直すか、該当テスト名を本 ADR 番号へ付け直す。
- `A2` から `A5` はデバッグ版でメンテナーが手で確かめ、結果を PR または `docs/audits/` に記録する。

## トレードオフ

API モードを既定にすると、サブスクリプションだけを契約していて API キーを持たない書き手は、初回設定で環境変数を設定するか CLI モードを明示的に有効化して再同意する手間が増える。
しかし、Anthropic の消費者向け OAuth 規約違反のリスクを避け、両プロバイダーとも構造化出力のスキーマ契約とファイルシステム非接触の安全な境界を既定にできる。

既存の `assistantApproved` から `assistantCliApproved` へ自動移行しない設計にすると、過去の CLI 利用者にも一度だけ再同意ダイアログが表示される。
一方で、規約変更と新しい同意文言を読まないまま CLI 起動が継続する状態を防げる。

`/usr/bin/curl` を再利用し、既存の [ADR 0310](0310-add-gemini-connector.md) の通信基盤を共通化すると、Rust の HTTP クライアント依存を追加せずに実装量を抑えられる。
ただし、macOS の GUI アプリを Finder から起動したときにログインシェルの環境変数を受け取れない制約は残るため、キーチェーン連携などの利便性改善は [ADR 0310](0310-add-gemini-connector.md) と共通の別 ADR で検討する。

### 未決事項（実装前に確認する点）

- 既定の `claudeModel` ID および `codexModel` ID（現行の提供一覧、コスト、および構造化出力の精度を確認して決定する）。
- Claude Messages API に送る既定の `max_tokens` 値（通常時と `manuscript` が真のときで分けるか、単一の値にするか）。
- `llama::answer_schema(manuscript)` が Anthropic の `output_config.format` および OpenAI の `text.format`（`strict: true`）でエラー無く受容されるかの実キー確認。
- コンテキスト上限超過時に Anthropic API と OpenAI API が返すエラー JSON の文面が、既存の `overflows` 判定パターンに一致するかの実キー確認。
- 既存の `assistantApproved` に `"claude"` または `"codex"` を持つ利用者について、API モードの初回実行では既存承認を引き継ぐか、認証方式がアカウントから API キーへ変わることを踏まえて API モードでも再同意を求めるか。
- 既存の CLI 利用者向けに、CLI モードを無条件で `"api"` 既定へ戻す本案を採るか、明示設定を保てる移行フラグを用意するか。
- Anthropic と OpenAI の現行利用規約原文および発効日の確認と、`notice_for` の文面の最終確定。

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
- [ADR 0310](0310-add-gemini-connector.md)
- [ADR 0311](0311-add-grok-connector.md)
- Anthropic Messages API 仕様（`output_config.format`、`anthropic-version`、`max_tokens`、`stop_reason`、`refusal`）: Web 検索要約（一次リファレンス全文の直接取得は未実施）。
- Anthropic 消費者向け利用規約と Claude Code OAuth 利用制限: Web 検索要約（一次規約原文の直接取得は未実施）。
- OpenAI Responses API 仕様（`/v1/responses`、`instructions`、`input`、`store: false`、`text.format`、`output_text`）: Web 検索要約（一次リファレンス全文の直接取得は未実施）。
- OpenAI Sign in with ChatGPT（SIWC）とローカルおよびオープンソースアプリ向け条件: Web 検索要約（一次規約原文の直接取得は未実施）。
