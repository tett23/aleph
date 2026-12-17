# ADR 0293: golem migrate の .emet 移行と emet/E0xxxx 診断に対応する

Status: accepted-pending

## 文脈

`tett23/golem` は `46013030b`（PR #1692）において、`golem migrate` を `.gm` だけでなく `.emet` ファイルの移行にも対応させる計画（[tett23/golem ADR 0731](https://github.com/tett23/golem/blob/46013030b/docs/adr/0731-migrate-emet-files-and-deprecate-legacy-diagnostics.md)）、および通常組版、LSP、REPL、および Lint を `tett23/emet` へ切り替えて `emet/E0xxxx` 形式の診断コードを出力する計画（[tett23/golem ADR 0732](https://github.com/tett23/golem/blob/46013030b/docs/adr/0732-switch-normal-typesetting-to-tett23-emet.md)、[ADR 0733](https://github.com/tett23/golem/blob/46013030b/docs/adr/0733-switch-lsp-repl-and-lint-to-tett23-emet.md)）を `accepted-pending` として採択した。

Aleph には [ADR 0289](0289-migrate-legacy-manuscripts-with-golem-migrate.md) で定めた `golem migrate` 連携と、[ADR 0190](0190-explain-golem-diagnostics-inline.md) 以降の診断および `golem explain` 連携がある。
しかし現在の実装は、スラッシュを含む `emet/E0xxxx` 形式の診断コードをパースやコマンドガードで受け付けられないため、移行失敗時や通常診断時にコードの表示と説明取得が欠落する。
本 ADR では、`.emet` ファイルの移行フローと `emet/E0xxxx` 診断コードへの追従を定める。

## 調査した事項

Aleph の [app/migrate.ts](../../app/migrate.ts)、[app/migratemount.ts](../../app/migratemount.ts)、[app/diag/parse.ts](../../app/diag/parse.ts)、[app/problem-explain.ts](../../app/problem-explain.ts)、および [src-tauri/src/guard.rs](../../src-tauri/src/guard.rs) を確認し、次の一次事実を得た。

- **未保存チェックと再読み込みの現状**: [app/migrate.ts](../../app/migrate.ts#L101-L113) の `unsavedProjectDocs` は `d.project === project && dirty(d)` でプロジェクト内の開いている全シートを検査し、[L154-L162](../../app/migrate.ts#L154-L162) の `applyMigration` は `golem migrate` が標準出力へ返した変更パスと一致する開いているシートを再読み込みする。拡張子で絞り込んでいないため、`.emet` ファイルが開かれていれば機構上すでに未保存チェックと再読み込みの対象になるが、確認ダイアログ文言（[app/migratemount.ts](../../app/migratemount.ts#L40)）は「原稿」に限定した表現になっている。
- **`golem migrate` 診断パーサーの制限**: [app/migrate.ts](../../app/migrate.ts#L31-L32) の `LOCATED_DIAG` と `UNLOCATED_DIAG` は診断コードを `([A-Za-z0-9]+)` で切り出しているため、`emet/E03009` のような `/` を含むコードに一致せず、問題パネルへコードを反映できない。
- **`golem check`/`lint` の JSON 診断パーサー**: [app/diag/parse.ts](../../app/diag/parse.ts#L61) の `diagnosticOf` は `code` を文字列のまま保持するため、`emet/E0xxxx` 自体をパースできる。ただし、`app/diag/parse.test.ts` と `app/problem-explain.test.ts` に `emet/E0xxxx` のテストケースが無い。
- **`guard.rs` の `golem explain` 引数検査**: [src-tauri/src/guard.rs](../../src-tauri/src/guard.rs#L228-L246) の `explain_args` は `golem_code(code) || plugin_code(code)` を要求する。`plugin_code` は `/` の前後を `plugin_word`（先頭文字が英小文字または数字）で検査するため、`emet/E01001` のように `/` の後に大文字 `E` が来るコードは拒否される。
- **Golem 側の現状**: `tett23/golem` `46013030b` の [modules/golem-cli/app/Main.hs](https://github.com/tett23/golem/blob/46013030b/modules/golem-cli/app/Main.hs#L249-L259) では、`pluginCode` が依然として `/` の後に英小文字始まりを要求しているため、`golem explain emet/E0xxxx` の実際の応答は `golem` 側での実装完了待ちである。

## 実装すること

### 1. `app/migrate.ts` と `app/migratemount.ts` の `.emet` と `emet/E0xxxx` 対応

[app/migrate.ts](../../app/migrate.ts) の `LOCATED_DIAG` と `UNLOCATED_DIAG` の診断コード部分を `([A-Za-z0-9]+(?:\/[A-Za-z0-9_.-]+)?)` に広げ、`G03333` に加えて `emet/E01001` のような接頭辞付き診断コードを抽出できるようにする。
`.emet` ファイルが開かれている場合の未保存チェック、`golem migrate --check` での対象一覧表示、移行成功時のエディタ再読み込み、および自動変換不能エラー時の問題パネル遷移を保証する。
確認ダイアログ（[app/migratemount.ts](../../app/migratemount.ts#L40)）の文言を「ディスク上のファイルを書き換える前に、開いているファイルの変更を保存してください。」のように `.gm` と `.emet` の両方に自然な表現へ改める。

### 2. `src-tauri/src/guard.rs` での `emet/E0xxxx` 許可

[src-tauri/src/guard.rs](../../src-tauri/src/guard.rs) に `emet_code` 判定（`^emet/E[0-9]{5}$`、すなわち `"emet/E"` で始まり残りが ASCII 数字 5 桁）を追加し、`explain_args` が `golem_code(code) || plugin_code(code) || emet_code(code)` を許可するようにする。
既存の `plugin_code` が一般のプラグイン名および診断コードで大文字始まりを拒否する規則（`Myplug/foo` の拒否など）は維持する。

### 3. 問題パネルと `app/diag/` の `emet/E0xxxx` 対応

`emet/E0xxxx` を持つ診断が `app/diag/parse.ts` 経由または `app/migrate.ts` 経由で問題パネルへ渡されたとき、コードが表示され、`golem explain emet/E0xxxx` 用の開閉トグルが有効になることを保証する。
`golem` 側が `golem explain emet/E0xxxx` に未対応で非ゼロ終了を返す場合も、既存の失敗ハンドリング（`stderr` または終了コード表示）で表示が壊れないことを確かめ、`golem` 側の実装完了後はそのまま説明が展開されるようにする。

## 実装しないこと

- Aleph 側での `.emet` 旧構文の独自パースや自動書き換え（移行規則の適用と検証は `golem migrate` に委ねる）。
- `guard.rs` への `emet explain` サブコマンドの新規追加や、診断コードごとに呼び出しバイナリを切り替える実装。
- 旧 `Golem.Emet` 診断コード（`E01105` 等）の Aleph 側での別名読み替え。

## 不変条件

- I1: `parseMigrateDiagnostics` は位置付きおよび位置なしの `emet/E0xxxx` 診断行から `code` として `"emet/E0xxxx"` を抽出する。
- I2: 未保存の変更がある `.emet` ファイルがプロジェクト内に開かれているとき、`applyMigration` は `golem migrate` を実行せず保存を促す。
- I3: `golem migrate` が変更した `.emet` ファイルが開かれているとき、`applyMigration` はディスクから最新内容を読み込んでエディタを更新する。
- I4: `src-tauri/src/guard.rs` の `explain_args` は `^emet/E[0-9]{5}$` に一致するコードを許可し、それ以外の `/` 後に大文字を含むコード（`Myplug/foo`、`emet/E0100`、`emet/E010011`、`emet/G01001` 等）は拒否する。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `src/main.emet:3:1: error[emet/E01001]: 自動移行できません` | `code: "emet/E01001"`、`span.file: "src/main.emet"` として抽出 | I1 |
| 未保存の `lib/helper.emet` を開いた状態で移行実行 | 保存確認を通さない限り `golem migrate` を実行しない | I2 |
| `golem migrate` が `lib/helper.emet` を変更して成功 | 開いている `lib/helper.emet` が再読み込みされる | I3 |
| `golem explain emet/E01001` | `guard.rs` が許可する | I4 |
| `golem explain emet/E0100` / `Myplug/foo` | `guard.rs` が拒否する | I4 |

## 受けいれ条件

- A1: `.emet` ファイルを含むプロジェクトで「旧記法を移行…」を実行し、`--check` 確認後に `.emet` ファイルの書き換えと再読み込みが行われること、および移行不能な `.emet` 構文で `emet/E0xxxx` 診断が問題パネルへ表示されることを確認できる。
- A2: `golem check` や `golem lint`、`golem migrate` が出力した `emet/E0xxxx` 診断に対して `golem explain emet/E0xxxx` が `guard.rs` を通過し、問題パネルで展開操作ができる。

## テスト設計

- `src-tauri/src/guard.rs` に単体テスト `adr0293_i4_golem_explain_allows_emet_codes_and_refuses_invalid_forms` を追加し、`emet/E01001` や `emet/E09999` の許可と境界外の拒否を検証する。
- [app/migrate.test.ts](../../app/migrate.test.ts) に `.emet` ファイルの未保存ガード（I2）、再読み込み（I3）、および `emet/E0xxxx` 診断パース（I1）の単体テストを追加する。
- [app/diag/parse.test.ts](../../app/diag/parse.test.ts) と [app/problem-explain.test.ts](../../app/problem-explain.test.ts) に `emet/E0xxxx` コードを含む JSON 診断のパースと `explainer` 呼び出し（`golem explain emet/E0xxxx`）の単体テストを追加する。

## トレードオフ

`guard.rs` で一般の `plugin_code` を緩めて大文字全般を許可すると、`adr0190` が定めたプラグイン診断コード規約の検証が弱まる。
そのため、`emet/E[0-9]{5}` だけを対象とする専用の `emet_code` 判定を追加し、既存のプラグインコード規約を保ったまま `emet/E0xxxx` に対応する方式を採る。

## 参考文献

- [tett23/golem ADR 0731: golem migrate への .emet 移行規則追加と旧 Golem.Emet diagnostic コードの対応と廃止計画](https://github.com/tett23/golem/blob/46013030b/docs/adr/0731-migrate-emet-files-and-deprecate-legacy-diagnostics.md)
- [tett23/golem ADR 0732: 通常組版の Emet 評価経路を tett23/emet へ切り替える](https://github.com/tett23/golem/blob/46013030b/docs/adr/0732-switch-normal-typesetting-to-tett23-emet.md)
- [tett23/golem ADR 0733: golem-lsp、REPL、および Lint を tett23/emet の API へ切り替える](https://github.com/tett23/golem/blob/46013030b/docs/adr/0733-switch-lsp-repl-and-lint-to-tett23-emet.md)
- [tett23/emet ADR 0093: explain 診断コードの先頭 2 桁カテゴリ割当を確定する](https://github.com/tett23/emet/blob/0f7a8ae/docs/adr/0093-diagnostic-code-prefix-allocation.md)
- [ADR 0190: 問題パネルで Golem の診断コードの説明をインライン展開する](0190-explain-golem-diagnostics-inline.md)
- [ADR 0289: golem migrate で旧記法の原稿を移行する](0289-migrate-legacy-manuscripts-with-golem-migrate.md)
