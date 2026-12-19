# ADR 0311: アシスタントのコネクタに Grok を追加する

Status: accepted-pending

## 文脈

Aleph のアシスタントは、ローカル LLM、Claude Code、Codex の三つのコネクタを実装しており（[ADR 0081](0081-assistant-with-local-llm-and-connectors.md)）、Gemini の API および CLI を追加する [ADR 0310](0310-add-gemini-connector.md) が `accepted-pending` として採択待ちの実装前段階にある。
しかし、xAI の Grok を利用する手段はまだ無く、xAI の API キーを持つ書き手はアシスタントから Grok を選べない。

一方、xAI のエコシステムは、法人および開発者向けの API と消費者向けの Grok サービスでデータ利用と保持の条件が異なる。
消費者向けの Grok（Web やモバイルアプリ、X 上の Grok）は既定で対話データが学習に利用される場合があるのに対し、xAI の API は既定で入力と出力をモデル学習に利用しない。
また、非公開の消費者向け Cookie 収集や OAuth トークンの抽出は認証境界と利用規約の観点から避けるべきである。

そのため、本 ADR は `Connector::Grok`（ID: `grok`、表示名: `Grok`）を、書き手が用意する `XAI_API_KEY` で公式の `https://api.x.ai/v1` を呼び出す API 専用モードとして追加することを提案する。
通信経路、秘匿、承認、取り消し、中止フラグ、およびローカルへのフォールバックは、既存の [ADR 0081](0081-assistant-with-local-llm-and-connectors.md) と [ADR 0089](0089-revoke-connector-approval.md)、ならびに先行する [ADR 0310](0310-add-gemini-connector.md) の API モードと共通の設計に揃える。

## 調査した事項

本節には、Aleph のリポジトリ（コミット [279fc8a](https://github.com/tett23/aleph/tree/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f)）、手元の実行環境、および Web 検索で参照した資料で確かめた事実だけを書く。
一次資料の全文を取得できていない事項や実キーおよび実バイナリで確かめていない事項は「未確認」と明記する。

### 既存のコネクタ実装と [ADR 0310](0310-add-gemini-connector.md) の状況

HEAD コミット `279fc8a` の `src-tauri/src/connectors.rs` は、`Connector::{Local, Claude, Codex}` を定義する（[connectors.rs:24-58](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/connectors.rs#L24-L58)）。
`id()` は `local`、`claude`、`codex` を返し、`program()` は `None`、`Some("claude")`、`Some("codex")` を返し、`name()` は `ローカル`、`Claude Code`、`Codex` を返す。
タイムアウト定数は `TIMEOUT` が 120 秒、`SHELL_TIMEOUT` が 10 秒であり、探索順 `ORDER` は `[Place::LocalBin, Place::Homebrew]` である（[connectors.rs:15-21](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/connectors.rs#L15-L21)）。

回答検証とフォールバックは、`parse_answer_for` と `ask_with_material` が担う（[connectors.rs:162-166](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/connectors.rs#L162-L166)、[connectors.rs:515-593](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/connectors.rs#L515-L593)）。
`checked` は `#[serde(deny_unknown_fields)]` 付きの `Answer` と `Edit` に照らし、`manuscript` フラグと `edit.file` の有無が一致しない案を弾く（[connectors.rs:127-154](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/connectors.rs#L127-L154)）。
`ask_with_material` は `llama::external_messages` で資料を UTF-8 の 65,536 バイト以内に収め（[llama.rs:49-60](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/llama.rs#L49-L60)）、失敗種別は `FailKind::{Start, Exit, Schema, Timeout}` の四つである（[connectors.rs:231-236](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/connectors.rs#L231-L236)）。
`manuscript` が真かつコンテキスト上限超過で失敗した場合は資料無しで一度だけ再試行し、それでも超過した場合はローカルへ頼み直さずにエラーを返す。
それ以外の失敗では、ローカルコネクタへ一度だけ頼み直す。

一時フォルダとプロセス制御は、`scratch` と `run_timed` が担う（[connectors.rs:273-338](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/connectors.rs#L273-L338)、[connectors.rs:355-369](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/connectors.rs#L355-L369)）。
`scratch` は一時ディレクトリ配下に権限 `0o700` のフォルダと空の `work/` を作り、`run_for` が終了時にフォルダごと削除する（[connectors.rs:451-463](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/connectors.rs#L451-L463)）。
`run_timed` は子プロセスを独立したプロセスグループで起動し、時間切れ時にプロセスグループ全体へ `SIGKILL` を送るが、実行中の頼みを外部の中止フラグで止める引数は未実装である。

承認と設定の保護は、`src-tauri/src/guard.rs` と `src-tauri/src/lib.rs` が担う。
承認状態は `config.json` の `assistantApproved` に保存され、`merge` は画面からの保存による上書きを拒否する（[guard.rs:629-647](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/guard.rs#L629-L647)、[guard.rs:684-718](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/guard.rs#L684-L718)）。
`revoked` は現時点で `"claude" | "codex"` だけを受け入れる（[guard.rs:663-670](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/guard.rs#L663-L670)）。
`lib.rs` の `connector_approved` はネイティブダイアログ（`confirm`）で承認を取り、`assistant_connectors` は `[Local, Claude, Codex]` を返し、`assistant_ask` は通常 120 秒、原稿全体 600 秒のタイムアウトを使う（[lib.rs:2786-2831](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/lib.rs#L2786-L2831)、[lib.rs:2873-2900](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/lib.rs#L2873-L2900)）。
`allows_assistant_project_reference` は `Connector::Local` かつ `model_id` が `"qwen"` で始まる場合にだけ真を返す（[lib.rs:3000-3002](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/lib.rs#L3000-L3002)）。

画面側と通信境界の制約も既存のまま引き継ぐ。
`src-tauri/tauri.conf.json` の CSP（`csp`）の `connect-src` は `'self' ipc: http://ipc.localhost` だけであり（`devCsp` は `ws://localhost:1420` を加える）、WebView から外部 HTTPS へ直接通信できない（[tauri.conf.json:17-18](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/tauri.conf.json#L17-L18)、[ADR 0042](0042-ipc-trust-boundary.md)）。
`src-tauri/Cargo.toml` には HTTP クライアントクレートが無く（[Cargo.toml:18-32](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/Cargo.toml#L18-L32)）、モデルダウンロードは Rust から `/usr/bin/curl` を `AtomicBool` の中止フラグ付きで呼び出している（[models.rs:263-315](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/models.rs#L263-L315)）。
手元の macOS の `/usr/bin/curl` は `8.7.1` である。
TypeScript 側では `app/api.ts` の `ConnectorId` が `"local" | "claude" | "codex"` であり（[api.ts:108](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/app/api.ts#L108)）、`app/assistant/mount.ts` の `connectorName` と `projectReference` が表示名フォールバックと参照制限を担い（[mount.ts:67](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/app/assistant/mount.ts#L67)、[mount.ts:140-144](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/app/assistant/mount.ts#L140-L144)）、`app/assistant/tab.ts` の `connectorChoices` が `local` と `found` が真のコネクタを列挙する（[tab.ts:100-103](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/app/assistant/tab.ts#L100-L103)）。
`app/assistant/models.ts` の `connectorRow`、`connectorRowHtml`、`modelsHtml` は `local` 以外のコネクタ行と「承認を取り消す」ボタンを描画する（[models.ts:67-77](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/app/assistant/models.ts#L67-L77)、[models.ts:114-117](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/app/assistant/models.ts#L114-L117)）。
[ADR 0081](0081-assistant-with-local-llm-and-connectors.md) の「実装しないこと」は「API キーで Anthropic や OpenAI の API を直接呼ぶこと」を挙げており、xAI の Grok API は禁じていない。

なお、Aleph が JSON 出力を検証するためのスキーマ `app/assistant/answer.schema.json` は、ルートと `edits.items` の両方に `"additionalProperties": false` を含み、すべてのプロパティを `required` に列挙している（[answer.schema.json:1-17](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/app/assistant/answer.schema.json#L1-L17)）。
`llama::answer_schema(manuscript)` は `manuscript` が真のときに `file` プロパティを追加し、`required` を `["file", "find", "replace"]` に更新して返す（[llama.rs:129-137](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/llama.rs#L129-L137)）。

### xAI Grok API の仕様と認証

Web 検索で取得した xAI および Grok の文書要約（`docs.x.ai` および `docs.grok.com` 由来の検索結果）によれば、API のベース URL は `https://api.x.ai/v1` であり、認証は環境変数 `XAI_API_KEY` に設定した API キーを `Authorization: Bearer <key>` ヘッダーで渡す。
提供されるエンドポイントのうち、主力で推奨されているのは `POST /v1/responses`（Responses API）であり、OpenAI 互換の `POST /v1/chat/completions`（Chat Completions API）はレガシーとして扱われている。

| 項目 | 検索結果で得た情報（実キー検証前は未確認） |
| --- | --- |
| ベース URL | `https://api.x.ai/v1` |
| 認証ヘッダー | `Authorization: Bearer <XAI_API_KEY>` |
| 主力エンドポイント | `POST /v1/responses`（`instructions`、`input`、`text.format`、`store: false`） |
| 応答形式（Responses） | `output` 配列内のメッセージ項目の `content` 配列で `type: "output_text"` の `text` を返す |
| レガシーエンドポイント | `POST /v1/chat/completions`（`messages`、`response_format`） |
| 構造化出力 | `json_schema` 形式（Draft 2020-12 および Draft-07 の実用的サブセット）。厳密モードは `additionalProperties: false` と全プロパティの `required` 指定を要する |
| モデル ID の例 | `grok-4.7`、`grok-4.6`、`grok-4.5`、`grok-4.3`、`grok-build-0.1` など（提供中の一覧と単価は未確認） |

ただし、`POST /v1/responses` の `text.format` に `"strict": true` を付与する正確なフィールド位置、および `llama::answer_schema(manuscript)` をそのまま渡したときの API の受容可否は、一次 REST リファレンス本文の直接取得と実キーでの疎通を行っていないため未確認である。
`POST /v1/responses` と `POST /v1/chat/completions` の応答差分やエラー JSON の構造（コンテキスト長超過時のメッセージ文字列を含む）も、実キーでの検証前のため未確認である。

### xAI のデータ利用規約とプライバシー条項

Web 検索で得た二次資料および規約要約によれば、xAI の商用および開発者向け API は既定で入力と出力をモデル学習に利用せず、明示的な許可が無い限り学習対象に含めない。
また、標準の API リクエストと応答は不正利用や安全性の監査目的で暗号化されたうえで最大 30 日間保持される場合があり、対象プランでは Zero Data Retention（ZDR）が提供される。
一方、消費者向けの Grok（Web やモバイルアプリ、X 上の Grok）は消費者向け規約とプライバシーポリシーの適用を受け、DPA（データ処理契約）が無く、設定でオプトアウトしない限り対話データがモデル学習に利用される場合がある。

ただし、xAI 公式サイトの現行の法的文書（法人規約、開発者 API 規約、プライバシーポリシー）の原文および発効日、ならびに書き手が自身の API キーを入力する BYOK（Bring Your Own Key）型デスクトップアプリにどの条項が適用されるかは、一次資料の全文を取得していないため未確認である。

### 公式 Grok コーディング CLI の有無

Web 検索の結果、xAI のオープンソースのターミナル向けコーディングエージェント「Grok Build」（リポジトリ `xai-org/grok-build`、Apache-2.0、コマンド `grok`）が存在し、`-p` によるヘッドレス実行、`--output-format json`、`--sandbox read-only` などの機能を持つとする文書が複数確認された。
しかし、手元の環境には `grok` がインストールされておらず（`command -v grok` が空）、一次ドキュメントの検証も行えていない。
検索結果の記述には、既定で `~/.claude/` や `~/.cursor/` の設定を読み込む互換層がある点、初回認証がブラウザ認証または API キーである点が含まれる。
したがって、実バイナリでツール遮断、互換層の無効化、セッション履歴の非保存、および認証ストアの隔離を確認できるまでは、本 ADR では CLI モードを扱わず API 専用モードに限定する。

## 実装すること

### API 専用コネクタの追加

`Connector::Grok`（ID: `grok`、表示名: `Grok`、`program()` は `None`）を追加し、API 専用モードで実装する。
[ADR 0062](0062-run-programs-off-the-main-thread.md) に従い、メインスレッドの外で実行する。

- **通信経路**: 追加の Rust HTTP クライアントクレートを入れず、[ADR 0310](0310-add-gemini-connector.md) の API モードと同じく `/usr/bin/curl` を `curl -sS -K -` で呼び出す。`-L` は付けず、リダイレクト追跡を無効化する。
- **エンドポイント**: 既定の URL は `https://api.x.ai/v1/responses` とする。将来的な互換や設定変更のために `grokEndpoint` を許可する場合も、ホストが `api.x.ai` のみであり、スキームが `https` であり、パスが `/v1/responses` または `/v1/chat/completions` の完全一致であり、クエリ文字列、フラグメント、ユーザー情報を含まない URL だけに制限する。
- **モデル ID**: `grokModel` から取得し、`^[a-zA-Z0-9._-]+$` のみに制限して不正な値を拒否する。既定値は実装前に現行モデル一覧とコストを確認して決める（候補例は `grok-4.7` など）。
- **認証と秘匿**: API キーはプロセス環境変数 `XAI_API_KEY` から Rust 側で読み取る。WebView、`config.json`、Git 管理下ファイルには保持しない。引用符、バックスラッシュ、改行、および制御文字が無いこと、かつ非空であることを検証したうえで、コマンドライン引数ではなく `curl -sS -K -` の標準入力へ `header = "Authorization: Bearer <key>"` として渡す。
- **リクエスト本文と一時ファイル**: リクエスト本文は権限 `0o700` の一時フォルダ内の権限 `0o600` のファイルに書き、`--data-binary @<file>` で渡して終了後にフォルダごと削除する。`POST /v1/responses` を呼ぶときは `store: false` を明示し、xAI 側での会話状態保存を無効にする。
- **構造化出力と応答検証**: `llama::answer_schema(manuscript)` を `json_schema` モードで渡す（Responses API では `text.format` に `type: "json_schema"`、`name: "aleph_answer"`、`schema`、および実機確認で受容される場合の `strict: true` を設定する。Chat Completions API を使う場合は `response_format` に同じ定義を渡す）。HTTP ステータスコードを取得して 4xx と 5xx を判別し、2xx 応答からテキストを抽出して `parse_answer_for(text, manuscript)` で検証する。Markdown のコードフェンスなどで包まれた非準拠出力は `FailKind::Schema` として弾く。

`POST /v1/responses` の `messages` 変換では、`Role::System` の内容を連結して `instructions` に入れ、`Role::User` と `Role::Assistant` の各メッセージを順序どおり `input` 配列の `{ "role": ..., "content": ... }` として送る。
2xx 応答からのテキスト抽出は、`error` フィールドが非 null であれば `FailKind::Exit` とし、`output` 配列内の `type: "message"` かつ `role: "assistant"` の項目の `content` から `type: "output_text"` の `text` を取り出す（複数個ある場合は連結する）。
一方、`POST /v1/chat/completions` を使う場合は、`messages` をそのまま送り、2xx 応答の `error` フィールドが非 null であれば `FailKind::Exit` とし、`choices[0].message.content` の文字列を取り出す。
いずれのエンドポイントでも、対象テキストが無い場合は `FailKind::Schema` とする。

### 承認、同意文言、取り消し、プロジェクト参照の境界

既存の [ADR 0081](0081-assistant-with-local-llm-and-connectors.md) および [ADR 0089](0089-revoke-connector-approval.md) の承認、同意、取り消しの規約を `Connector::Grok` にそのまま適用する。

- 承認は `config.json` の `assistantApproved` に `"grok"` として保存し、Rust 側のネイティブダイアログ（`confirm`）だけで追加する。画面からの `merge` は変更できない。
- `guard::revoked` が `"grok"` を受け入れるようにし、設定の「アシスタント」の節に Grok の行と「承認を取り消す」ボタンを表示する。
- `notice(Connector::Grok)` には `// ADR 0189: not an error text` を付け、xAI へ送る内容（頼み、対象テキスト、資料）、API キー経由で送ること、xAI の API は既定で入力と出力を学習に使わない一方、監査目的の一時保持（最大 30 日程度）があり得ること、消費者向け Grok（Web や X）の規約とは区別されることを明記する。最新の保持日数や ZDR 条件は、実装前の法務または一次規約確認の結果を反映する。
- `allows_assistant_project_reference`（[lib.rs:3000-3002](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/lib.rs#L3000-L3002)）と `projectReference`（[mount.ts:140-144](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/app/assistant/mount.ts#L140-L144)）は `Connector::Grok` を対象外とする。

### タイムアウト、中止、秘匿、フォールバック

既存の `run_timed` および `curl` 実行に `AtomicBool` の中止フラグを渡せる形へ拡張し（[ADR 0310](0310-add-gemini-connector.md) が先に実装されていればそれを共用する）、タイムアウト（通常 120 秒、原稿全体 600 秒）と明示的な中止の両方で子プロセスグループを終了して一時フォルダを削除する。

- 失敗種別は既存の `FailKind::{Start, Exit, Schema, Timeout}` を再利用する（HTTP 4xx/5xx や応答の `error` は `Exit`、JSON 形式不正やスキーマ不一致や本文テキスト欠落は `Schema`、時間切れは `Timeout`、許可外 URL や不正な `grokModel` や `curl` 起動失敗は `Start`）。
- `XAI_API_KEY` の欠落または形式不正は、既存の `bin.is_none()`（[lib.rs:2890-2892](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/lib.rs#L2890-L2892)、[connectors.rs:557](https://github.com/tett23/aleph/blob/279fc8ac022b4c052e0acb8bdbcf2a7399de1a4f/src-tauri/src/connectors.rs#L557)）と同様に、`curl` を起動せずローカルへ頼み直さないエラーとして返す。
- 書き手が中止したときは、ローカルコネクタへ頼み直さずに中止として終了する。
- `manuscript` が真かつコンテキスト上限超過で失敗した場合は、既存どおり資料無しで一度だけ再試行し、それでも超過すればローカルへ頼み直さずエラーを返す。
- 上記以外の失敗では、既存どおりローカルコネクタへ一度だけ頼み直し、`fallback_reason.from` に `Connector::Grok` を設定する。
- `XAI_API_KEY` の文字列は、IPC の応答、`config.json`、標準出力と標準エラーのログ、`Failure::message`、`Fallback::message` のいずれにも記録しない。応答本文や stderr にキー文字列が含まれていた場合は、メッセージ構築前にマスクする。

### 画面、設定、文書

`app/api.ts` の `ConnectorId` に `"grok"` を足し、`app/assistant/mount.ts` の `connectorName` のフォールバック分岐に `"Grok"` を足す。
`assistant_connectors` における `found` は、API 専用コネクタであるためバイナリ探索を行わず、非空かつ形式妥当な `XAI_API_KEY` が環境変数に存在するかどうかで判定する。
`assistant_ask` も `Connector::Grok` に対しては `connector_path` を呼ばず、API キー検証と承認確認を経て実行する。
実装時は [ADR 0272](0272-keep-the-specification-out-of-the-readme.md) と [ADR 0082](0082-ui-names-and-glossary.md) に従い、`docs/specifications.md` と `docs/glossary.md` を更新し、README は変えない。

## 実装しないこと

- Grok の CLI モード（`xai-org/grok-build` の `grok` バイナリ呼び出し）。実バイナリでの隔離と互換層の検証を終えるまで別 ADR で検討する。
- 消費者向け Grok（Web、モバイルアプリ、X）の Cookie 収集、スクレイピング、非公開エンドポイントへの接続。
- OAuth トークンの抽出や流用、ブラウザ認証ストアの読み取り。
- `config.json`、Git 管理下ファイル、WebView（`localStorage` など）への平文 API キーの保存、および macOS キーチェーン登録画面。
- Grok の Web 検索、X 検索、コード実行などのネイティブツール有効化（アシスタントは編集案と説明の JSON 出力だけを返す）。
- 画像入力、複数ファイル直接編集、および [ADR 0122](0122-confine-assistant-file-references-to-the-project.md) のローカル Qwen 用プロジェクト自動参照。
- 実行中リクエストの中止ボタン自体の新規 UI 設計（Rust 側の中止フラグ境界を定義し、ボタン配置は別 ADR で扱う）。
- Anthropic API および OpenAI API の直接呼び出し（[ADR 0081](0081-assistant-with-local-llm-and-connectors.md) のまま対象外）。

## 型とデータ構造

追加および変更する主な定義を次に示す。
なお、[ADR 0310](0310-add-gemini-connector.md)（`Connector::Gemini`）との実装順によって列挙子の並びや `guard::revoked` の許可リストは両方を含む形に合流させる。

```rust
// src-tauri/src/connectors.rs
#[derive(serde::Deserialize, serde::Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Connector {
    Local,
    Claude,
    Codex,
    // ADR 0310 が先に入っていれば Gemini も並ぶ
    Grok,
}

#[derive(serde::Deserialize, serde::Serialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum GrokEndpoint {
    #[default]
    Responses,       // https://api.x.ai/v1/responses
    ChatCompletions, // https://api.x.ai/v1/chat/completions
}

pub struct GrokConfig {
    pub model: String,        // 既定モデル ID。^[a-zA-Z0-9._-]+$ を満たす
    pub endpoint: GrokEndpoint, // config.json の grokEndpoint（省略時は Responses）から検証して変換
}
```

```rust
// src-tauri/src/guard.rs（追加分）
// grokPath は作らない（CLI モードを持たないため）
// revoked(current, id) は "claude" | "codex" | "grok"（ADR 0310 後は "gemini" も含む）を許可
```

```ts
// app/api.ts
export type ConnectorId = "local" | "claude" | "codex" | "grok"; // ADR 0310 後は "gemini" も含む
```

`config.json` に置く Grok 関連キーは `grokModel` と `grokEndpoint` とし、API キーを保存する鍵および CLI バイナリパスの鍵（`grokPath`）は作らない。
`assistantApproved` は既存の文字列配列のまま `"grok"` を格納する。

## 不変条件

- I1: 書き手が承認していない `Connector::Grok` は、外部通信および `curl` プロセスの起動を行わない。
- I2: `Connector::Grok` の `XAI_API_KEY` は、コマンドライン引数、`config.json`、IPC の応答、`Failure::message`、`Fallback::message`、およびログ出力に現れない。
- I3: `XAI_API_KEY` が空、または引用符、バックスラッシュ、改行、制御文字を含む場合、`found` は偽となり、`curl` を起動しない。
- I4: `Connector::Grok` が接続を許可する URL は、クエリ文字列、フラグメント、ユーザー情報を含まない `https://api.x.ai/v1/responses` または `https://api.x.ai/v1/chat/completions` だけであり、`model` は `^[a-zA-Z0-9._-]+$` を満たす。
- I5: `curl` の呼び出しには `-L` を含めず、リクエスト本文は権限 `0o700` の一時フォルダ内の権限 `0o600` のファイルに書き、終了後に一時フォルダを削除する。また、Responses API のリクエスト本文は `store: false` を含む。
- I6: `Connector::Grok` の応答が `answer_schema(manuscript)`（`#[serde(deny_unknown_fields)]` および `manuscript` と `edit.file` の整合）に合わない場合、または本文テキスト（Responses API の `output_text`、もしくは Chat Completions API の `choices[0].message.content`）が欠落する場合は、`FailKind::Schema` として扱う。
- I7: `Connector::Grok` が、`manuscript` が真のときのコンテキスト上限超過以外の `FailKind::{Start, Exit, Schema, Timeout}` で失敗したときは、ローカルコネクタへ一度だけ頼み直し、`fallback_reason.from` に `Connector::Grok` を設定する。
- I8: `Connector::Grok` の実行中に中止フラグが立った場合は、子プロセスグループを終了して一時フォルダを削除し、ローカルコネクタへ頼み直さない。
- I9: `guard::revoked(current, "grok")` は `assistantApproved` から `"grok"` をすべて除いて他の鍵を変えず、`merge` は取り消し後の状態を上書きしない。
- I10: `allows_assistant_project_reference(Connector::Grok, _)` は常に偽を返す。
- I11: `notice(Connector::Grok)` は、送信先（xAI）、送信対象（頼み、対象、資料）、API キー経由で送ること、API データは既定で学習に使われないこと、一時保持の注意、および消費者向け Grok 規約との区別を含む。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 未承認の Grok で送る | `curl` を起動せずエラーを返す | I1 |
| `XAI_API_KEY` に値があり、stderr と argv を記録する偽 `curl` が失敗する | argv にキーが無く、エラー文と `Fallback::message` 内のキー文字列が伏せられる | I2, I7 |
| `XAI_API_KEY` が空、または引用符、バックスラッシュ、改行、制御文字を含む | `found` が偽になり、`curl` を起動せずエラーを返す | I2, I3 |
| `grokEndpoint` が `http://api.x.ai/v1/responses`、`https://evil.example/v1/responses`、`https://api.x.ai/v1/models`、クエリ付き、またはユーザー情報付き URL | 通信せず拒否する | I4 |
| `grokModel` が空、または `/`、`..`、空白を含む | 通信せず拒否する | I4 |
| `grokEndpoint` が省略され、`grokModel` が有効な ID | `https://api.x.ai/v1/responses` を選び、本文に `store: false` を含め、`-L` 無しで `curl -sS -K -` を呼び、終了後に一時フォルダが消える | I4, I5 |
| HTTP 200 応答の `output_text` が不正 JSON、余計なフィールド付き、コードフェンス囲み、または `manuscript` と `file` の不整合 | `FailKind::Schema` となりローカルへ一度だけ頼み直す | I6, I7 |
| HTTP 200 応答に本文テキスト（`output_text` または `choices[0].message.content`）が無い | `FailKind::Schema` となりローカルへ一度だけ頼み直す | I6, I7 |
| Grok が HTTP 401、HTTP 429、HTTP 500、応答の `error`、または時間切れになる | ローカルへ一度だけ頼み直し、`fallback_reason.from` が `Grok` になる | I7 |
| `manuscript` が真でコンテキスト超過が資料有りでも無しでも続く | ローカルへ頼み直さずコンテキスト超過エラーを返す | I7 |
| 実行中に中止フラグが立つ | プロセスグループが終了し、一時フォルダが消え、ローカル呼び出し回数が 0 になる | I8 |
| `assistantApproved` が `["claude", "grok", "grok"]` で `"grok"` を取り消す | `["claude"]` になり、画面からの `merge` でも `"grok"` が復活しない | I9 |
| `allows_assistant_project_reference(Connector::Grok, "qwen3.5-4b")` | 偽を返す | I10 |
| `notice(Connector::Grok)` を読む | xAI、送信対象、API キー経由、既定で非学習、一時保持、消費者向け規約との区別を含む | I11 |

## 受けいれ条件

- A1: 自動テストで `I1` から `I11` の境界表の項目がすべて通る。
- A2: 承認していない状態で Grok を選んで送ると、ネイティブの承認ダイアログに xAI への送信とデータ扱いに関する注意が出て、拒否すると通信が行われない。
- A3: 有効な `XAI_API_KEY` を持つ環境で、Grok に `style.toml` の書き換えを頼むと差分と説明が返り、「適用」と ⌘Z で往復できる。
- A4: 無効な API キーまたはオフライン状態で Grok へ頼むと、キーを含まない失敗理由を伴ってローカルコネクタへ一度だけ頼み直される。
- A5: 設定の「アシスタント」の節で Grok の「承認を取り消す」を押すと状態が更新され、次の送信で再び承認ダイアログが出る。

## テスト設計

- Rust の `src-tauri/src/connectors.rs`、`src-tauri/src/guard.rs`、および `src-tauri/src/lib.rs` に、`adr0311_i1_...` から `adr0311_i11_...` の単体テストを置く。
- API 呼び出しのテストでは `/usr/bin/curl` を偽スクリプトに差し替え、`-K -` の標準入力、`-L` が無いこと、argv にキーが出ないこと、一時フォルダ権限 `0o700` と本文ファイル権限 `0o600`、終了後の削除、Responses API 本文の `store: false`、Chat Completions API の `choices[0].message.content` 抽出、stderr および応答本文内のキー文字列のマスク、HTTP 4xx/5xx と不正 JSON と本文テキスト欠落の `FailKind`、中止フラグによる停止を検査する（実ネットワークへは接続しない）。
- `guard.rs` のテストでは、`revoked` が `"grok"` を取り消し、`merge` で復活しないことを検査する。
- TypeScript 側では `app/assistant/tab.test.ts` と `app/assistant/models.test.ts` にテストを足し、Grok の選択肢表示、コネクタの行、および取り消し後の状態（[ADR 0089](0089-revoke-connector-approval.md) I5 と本 ADR の `A5` に対応）を確かめる。
- `A2` から `A5` はデバッグ版でメンテナーが手で確かめ、結果を PR または `docs/audits/` に記録する。

## トレードオフ

API 専用モードにすると、xAI のサブスクリプションだけを契約し API キーを持たない書き手は Grok を利用できない。
しかし、消費者向け Cookie 収集や OAuth トークン抽出のリスクを完全に排し、互換層（`~/.claude/` 等の読み込み）やツール権限の未検証な `grok` CLI に依存せずに安全な境界を保てる。

`/usr/bin/curl` を再利用すると、Rust の HTTP クライアントクレート追加やバイナリ肥大を避けられ、[ADR 0310](0310-add-gemini-connector.md) の API モードと実装基盤を共有できる。
一方で、`-K -` の設定ファイル書式検証、stderr の秘匿マスク、リダイレクト抑止、および Responses API の JSON 組み立てと解析を自前で厳密にテストする必要がある。

プロセス環境変数 `XAI_API_KEY` だけを読む設計では、macOS の GUI アプリを Finder から起動したときにログインシェルの環境変数を受け取れない場合がある。
ただし、`config.json` に平文のキーを保存するリスクやログインシェル出力から秘匿値を読み取るリスクを避けられる。
Finder 起動時の利便性（macOS キーチェーン連携など）は、[ADR 0310](0310-add-gemini-connector.md) と同じく運用経験を踏まえて別 ADR で判断する。

### 未決事項（実装前に確認する点）

- 既定の `grokModel` ID（`grok-4.7`、`grok-4.6`、`grok-4.5`、`grok-4.3` などのうち、コストと JSON スキーマ追従性でどれを選ぶか、実アカウントの `/v1/models` と価格表で確認する）。
- `POST /v1/responses` を主経路とするか、OpenAI 互換の `POST /v1/chat/completions` を主経路とするか、および `text.format` における `"strict": true` の受容可否と `llama::answer_schema(manuscript)` の互換性の実キー確認。
- コンテキスト上限超過時に xAI API が返すエラー JSON の文面が、既存の `ask_with_material` の `overflows` 判定パターンに一致するかの実キー確認（不一致ならパターンを追加する）。
- xAI 公式の現行法人規約、開発者 API 規約、プライバシーポリシーの原文と発効日、保持日数、ZDR 条件、および BYOK 型デスクトップアプリでの利用制限の確認（`notice(Connector::Grok)` の文言を確定させるため）。
- `xai-org/grok-build` の実バイナリを調査し、将来的に別 ADR で CLI モードを追加するかどうかの判断。
- macOS の GUI 起動時に書き手が API キーを渡す方法（[ADR 0310](0310-add-gemini-connector.md) と共通でキーチェーン対応の要否を判断する）。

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
- xAI API 仕様（Responses API、Chat Completions API、Structured Outputs）: Web 検索要約（`docs.x.ai` および `docs.grok.com` 由来。一次文書本文の直接取得は未実施）。
- xAI データ利用およびプライバシー条件（法人向け API と消費者向け Grok の区別、保持期間、ZDR）: Web 検索要約（`x.ai/legal` 等の一次文書本文の直接取得は未実施）。
- Grok Build (`xai-org/grok-build`): Web 検索要約（ローカル環境未導入、一次文書および実バイナリの検証は未実施）。
