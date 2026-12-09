# ADR 0222: 権限の判定をプラグインの承認に寄せ、タブの仲介を消す

Status: accepted-pending

## 文脈

[ADR 0115](0115-isolate-tabs-and-authorize-ipc.md) は、タブと拡張が Rust のコマンドを使うときに、権限 ID ごとに Rust が許可を出す仕組みを決めた。
その仕組みとして、Rust にタブの仲介 (`tab_ipc_*` のコマンド) がある。
一方、プラグインは、[ADR 0119](0119-declarative-extension-points.md) と [ADR 0120](0120-confirm-plugin-permissions.md) が決めたプラグインの承認 (`plugin_*` のコマンド) で、シートを読む許可を受けている。
権限 ID を宣言して使うのはプラグインだけであり、タブの仲介を呼ぶ画面は無い。

権限の判定が二つの仕組みに分かれていると、同じ権限 ID の判定を二か所で保つことになる。
そこで、この ADR は、権限の判定をプラグインの承認に寄せ、使われていないタブの仲介を消すことを決める。
残りの権限 ID の判定は、その権限を要るプラグインの操作を足すときに決める。

## 調査した事項

この節には、コードを読んで確かめたことだけを書く。
ソースは main のコミット `94b7d3d` で読んだ。
タブの仲介に権限を足す PR [tett23/aleph#331](https://github.com/tett23/aleph/pull/331) は、ブランチのコミット `f612e48` で読んだ。

### タブの仲介

- `git grep -n tab_ipc 94b7d3d -- app` は 0 件である。
  画面のどこからも、タブの仲介のコマンドを呼ばない。
- タブの仲介のコマンドは四つで、`invoke_handler` に登録し ([src-tauri/src/lib.rs:3008-3011](https://github.com/tett23/aleph/blob/94b7d3d/src-tauri/src/lib.rs#L3008-L3011))、`COMMANDS` に並べる ([src-tauri/build.rs:26-29](https://github.com/tett23/aleph/blob/94b7d3d/src-tauri/build.rs#L26-L29))。
- [ADR 0205](0205-limit-app-commands-per-window.md) I3 により、四つはどのウィンドウの組にも入っていない ([src-tauri/permissions/windows.toml:6-8](https://github.com/tett23/aleph/blob/94b7d3d/src-tauri/permissions/windows.toml#L6-L8))。
- タブの仲介のモジュールは、ほかのモジュールが使う三つのものを持つ。
  - `host`: 呼び出し元がメインのウィンドウかを確かめる ([src-tauri/src/tab_ipc.rs:206-207](https://github.com/tett23/aleph/blob/94b7d3d/src-tauri/src/tab_ipc.rs#L206-L207))。
    プラグインの承認の各コマンドと、`assistant_project_source` と `assistant_ask` が使う ([src-tauri/src/lib.rs:1977](https://github.com/tett23/aleph/blob/94b7d3d/src-tauri/src/lib.rs#L1977)、[2142](https://github.com/tett23/aleph/blob/94b7d3d/src-tauri/src/lib.rs#L2142))。
  - `id`: 通信路の ID を作る。プラグインの承認が使う ([src-tauri/src/plugin_approval.rs:85](https://github.com/tett23/aleph/blob/94b7d3d/src-tauri/src/plugin_approval.rs#L85))。
  - `PERMISSIONS` と `RETIRED`: 権限 ID の一覧と、廃止した ID の一覧である ([src-tauri/src/tab_ipc.rs:30-44](https://github.com/tett23/aleph/blob/94b7d3d/src-tauri/src/tab_ipc.rs#L30-L44))。
    テスト `adr0118_a1_the_specification_table_lists_the_ids_rust_accepts` が、仕様書の二つの表と照らす ([src-tauri/src/tab_ipc/tests.rs:253-262](https://github.com/tett23/aleph/blob/94b7d3d/src-tauri/src/tab_ipc/tests.rs#L253-L262))。
- PR [tett23/aleph#331](https://github.com/tett23/aleph/pull/331) は、`sheet.write`、`plot.read`、`plot.write`、`git.read` の判定と、それを使う四つのコマンドをタブの仲介に足す。
  `document.process`、`lsp.use`、`preview.render`、`clipboard.write-text` は、許す対象を Rust がどう確かめるかが決まっていないため、許可を出さないままにした。

### プラグインの承認

- プラグインの承認のコマンドは、`plugin_session_open`、`plugin_session_close`、`plugin_sheet_access`、`plugin_sheet_use`、`plugin_approval_prompt`、`plugin_approval_reply`、`plugin_approval_list`、`plugin_approval_forget` である ([src-tauri/src/plugin_approval.rs:233-371](https://github.com/tett23/aleph/blob/94b7d3d/src-tauri/src/plugin_approval.rs#L233-L371))。
- 判定する権限は `sheet.read` だけである。
  承認の鍵は、プラグイン (名前とソースの SHA-256) と正規化したパスの組で、権限 ID を含まない ([src-tauri/src/plugin_approval.rs:20-26](https://github.com/tett23/aleph/blob/94b7d3d/src-tauri/src/plugin_approval.rs#L20-L26))。
  コードの注記は、この鍵を `sheet.read` に限ったものとし、ほかの権限に使ってはならないとしている。
- [ADR 0120](0120-confirm-plugin-permissions.md) の「承認の保持と取消」は、承認をプラグインの ID、ソースの SHA-256、権限 ID、正規化した対象の範囲の組に結びつけると定める。
  今の鍵は、この組のうち権限 ID を欠く。
  仕様書の「権限の承認」の段落も、判断を権限を含む組に結びつけると書いており ([docs/specifications.md:1387](https://github.com/tett23/aleph/blob/94b7d3d/docs/specifications.md#L1387))、コードと合わない。
- アクセスの要求は、権限 ID を引数に取らない。
  `plugin_sheet_access` の引数は通信路とパスだけで ([src-tauri/src/plugin_approval.rs:261-266](https://github.com/tett23/aleph/blob/94b7d3d/src-tauri/src/plugin_approval.rs#L261-L266))、画面も通信路とパスだけを渡す ([app/api.ts:109-110](https://github.com/tett23/aleph/blob/94b7d3d/app/api.ts#L109-L110))。
- 承認の一覧と取消 (`plugin_approval_list` と `plugin_approval_forget`) は、メインのウィンドウとライブラリのウィンドウから受け付け、ほかの承認のコマンドはメインのウィンドウからだけ受け付ける ([src-tauri/src/plugin_approval.rs:348-354](https://github.com/tett23/aleph/blob/94b7d3d/src-tauri/src/plugin_approval.rs#L348-L354))。
  ライブラリのウィンドウの組が許すのも、この二つである ([ADR 0205](0205-limit-app-commands-per-window.md))。
- `assistant_ask` は、参照 (`reference`) を持つときだけウィンドウを確かめる ([src-tauri/src/lib.rs:2141-2143](https://github.com/tett23/aleph/blob/94b7d3d/src-tauri/src/lib.rs#L2141-L2143))。
- 権限 ID の形の検査 (`well_formed`)、知らない ID を拒む `requested`、権限が足りない誤りの文を作る `denied` も、タブの仲介のモジュールにある ([src-tauri/src/tab_ipc.rs:64-90](https://github.com/tett23/aleph/blob/94b7d3d/src-tauri/src/tab_ipc.rs#L64-L90))。
  [ADR 0118](0118-name-runtime-permissions.md) の I1 から I3 と A2 のテストも、同じモジュールのテストにある。

### プラグインの操作と権限 ID

- プラグインに渡す API は、`registerContribution`、`registerCommand`、`registerStatus`、`onSave`、`toast` の五つである ([app/plugins/frame.js:26-56](https://github.com/tett23/aleph/blob/94b7d3d/app/plugins/frame.js#L26-L56))。
- プラグインからメイン画面へ送れるメッセージは七つで、どれも権限を確かめない ([app/plugins/host.ts:112-136](https://github.com/tett23/aleph/blob/94b7d3d/app/plugins/host.ts#L112-L136))。
  シートの書き込み、組版、LSP、Git の読み取り、プロットの読み書き、ペーストボードへの書き込みに当たるメッセージは無い。
- メイン画面がプラグインへシートのパスや本文を渡すのは、API 1 のコマンド、状態、保存の通知と、`sheet.read` を宣言した項目だけで、どれも渡す前にプラグインの承認で許可を得る ([app/plugins/host.ts:64-80](https://github.com/tett23/aleph/blob/94b7d3d/app/plugins/host.ts#L64-L80)、[217-249](https://github.com/tett23/aleph/blob/94b7d3d/app/plugins/host.ts#L217-L249))。
- 権限 ID は、項目ごとに `registerContribution` の `permissions` で宣言し、九つの ID の表 `PERMISSION_IDS` と照らす ([app/plugins/contributions.ts:5-8](https://github.com/tett23/aleph/blob/94b7d3d/app/plugins/contributions.ts#L5-L8)、[34-37](https://github.com/tett23/aleph/blob/94b7d3d/app/plugins/contributions.ts#L34-L37))。
- 以上から、今のプラグインの操作で要る権限は `sheet.read` だけであり、ほかの八つの ID は宣言できるが、使う操作が無い。

## 実装すること

### タブの仲介を消す

- `tab_ipc_open`、`tab_ipc_grant`、`tab_ipc_read_text`、`tab_ipc_close` を、`mod tab_ipc`、`.manage(tab_ipc::Registry::default())`、`invoke_handler`、`COMMANDS`、`src-tauri/permissions/windows.toml` の注記、[ADR 0205](0205-limit-app-commands-per-window.md) のテストの一覧から消す。
- 通信路と許可を持つ `Registry` と、その判定のコードを消す。
- `host` と `id` は、プラグインの承認とアシスタントが使い続けるので、残す。
  置き場所は、新しいモジュール `src-tauri/src/window_guard.rs` とし、`tab_ipc.rs` は消す。
  ウィンドウの判定は、WebView のラベルとウィンドウのラベルを受け取る純粋な関数として切り出す。
- `PERMISSIONS`、`RETIRED`、権限 ID の型、`well_formed`、`requested`、`denied` は、プラグインの承認のモジュールに移す。
  [ADR 0118](0118-name-runtime-permissions.md) のテスト (`adr0118_a1_…` と補助の `table_ids` を含む) も、名前を変えずに移す。
- どのウィンドウにも許さないコマンドを七つとしている所 (`windows.toml` の `window-main` の description と、[ADR 0205](0205-limit-app-commands-per-window.md) のテストの `NEVER`) を、残る三つに直す。
- PR [tett23/aleph#331](https://github.com/tett23/aleph/pull/331) は、マージせずに閉じる。

### 権限の判定をプラグインの承認に寄せる

- 権限 ID の判定は、プラグインの承認だけが行う。
- `sheet.read` の判定は、今のまま変えない。
- ほかの八つの ID は、今と同じく項目の宣言として受け付けるが、プラグインの承認はそれらの許可を出さない。
  その ID を要るプラグインの操作を足す ADR が、許す対象と、Rust がそれを確かめる方法を同時に決める。
- `plugin_sheet_access` と `plugin_sheet_use` に権限 ID の引数を足し、`requested` で一覧と照らす。
  画面 (`app/api.ts` と `app/plugins/host.ts`) は、API 1 のコマンド、状態、保存の通知と、`sheet.read` を宣言した項目のどれでも `"sheet.read"` を渡す。
- 承認と許可の鍵に権限 ID を足し、[ADR 0120](0120-confirm-plugin-permissions.md) の組 (プラグインの ID、ソースの SHA-256、権限 ID、正規化した対象) に合わせる。
  ある権限 ID の承認は、別の権限 ID の要求に使わない。

### 仕様書

- 仕様書の、アプリのコマンドとウィンドウの段落から、`tab_ipc_*` の四つとタブの仲介の名前の確かめの記述を消す。
  同じ段落の、どのウィンドウにも許さないコマンドの数を三つに直す。
- タブの仲介のコマンドを説明する二つの段落を消す。
- 権限 ID の表の前の段落で、一覧の出どころを、プラグインの承認のモジュールの `PERMISSIONS` に直し、「生きている通信路」をプラグインの通信路と書く。
- 権限 ID の表の「許可を失う条件」の列の `sheet.read` を、プラグインの通信路を閉じるか、承認を取り消すことに直す。
- 権限 ID の表の「コマンドと引数」の列を、`sheet.read` はプラグインの承認のコマンド (`plugin_sheet_access` と `plugin_sheet_use`) に、ほかの八つは「使う操作なし」に直す。
- 表の後の段落を、「使う操作なし」の権限は宣言として受け付けるが許可を出さず、操作を足す ADR が判定を決める、という文に直す。

### ほかの ADR の変更

採択するときは、次の三つの ADR のステータスに、この ADR による変更を記録する。

- [ADR 0115](0115-isolate-tabs-and-authorize-ipc.md): `kind` は `replace`、`part` は「Rust のコマンドと権限」、「不変条件 I6」、「不変条件 I7」、「受けいれ条件 A5」の四つとする。
  I6、I7、A5 は、タブの通信路が Rust に許可を求めることを前提にしているためである。
  置き換える先は、この ADR の I2 と I3 である。
  今ある [ADR 0205](0205-limit-app-commands-per-window.md) の補足の記録に足す。
- [ADR 0205](0205-limit-app-commands-per-window.md): `kind` は `replace`、`part` は「実装すること の `tab_ipc_*` の扱い」とする。
  四つのコマンドが無くなるためである。
  不変条件の節は [ADR 0214](0214-share-app-commands-between-sheet-and-tab-windows.md) がすでに置き換えているので、記録しない。
- [ADR 0118](0118-name-runtime-permissions.md): `kind` は `supplement`、`part` は「ID と許可の関係」とする。
  その節の通信路は、この ADR からはプラグインの通信路を指すためである。

## 実装しないこと

- `sheet.read` のほかの権限 ID の判定と、それを使うプラグインの操作。
- タブの iframe から Rust のコマンドを呼ぶ道。
  差分のタブ、プレビューの誤りの枠、プラグインの枠は、今と同じくメイン画面とのメッセージだけを使う。
- 承認の記録をディスクに残すこと ([ADR 0120](0120-confirm-plugin-permissions.md) のとおり、プロセスのメモリにだけ持つ)。
- 権限 ID の追加、削除、廃止。

## 不変条件

- I1: Tauri に登録したコマンドと `COMMANDS` に、`tab_ipc_` で始まる名前のコマンドが無い。
- I2: プラグインの承認が許可を出す権限 ID は `sheet.read` だけであり、ほかの権限 ID の要求には、承認を問わずに許可を出さない。
- I3: ある権限 ID と対象で記録した承認と拒否は、同じプラグインとソースでも、別の権限 ID の要求には使わない。
- I4: Rust の権限 ID の一覧、仕様書の権限 ID の表、`PERMISSION_IDS` は、同じ ID の集まりである。
- I5: `plugin_approval_list` と `plugin_approval_forget` はメインとライブラリのウィンドウから受け付け、ほかのプラグインの承認のコマンドと `assistant_project_source` と参照を持つ `assistant_ask` は、メインのウィンドウのほかから呼ぶと何も変えずに拒む。

境界の入力は次のとおりである。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `COMMANDS` を読む | `tab_ipc_` で始まる名前が 0 件 | I1 |
| 承認済みのプラグインが `sheet.read` で同じシートを求める | 許可を出す | I2 |
| 同じプラグインが `sheet.write` で同じシートを求める | 承認を問わず、許可を出さない | I2, I3 |
| `sheet.read` を拒んだ記録があり、同じプラグインが別の権限 ID で同じ対象を求める | その拒否の記録を使わない | I3 |
| 仕様書の表と `PERMISSION_IDS` に九つの ID がある | Rust の一覧と一致する | I4 |
| ライブラリのウィンドウから `plugin_sheet_access` を呼ぶ | 拒み、承認の待ち行列も変えない | I5 |
| ライブラリのウィンドウから `plugin_approval_list` を呼ぶ | 今のとおり許す | I5 |
| ライブラリのウィンドウから `plugin_approval_reply` を呼ぶ | 拒み、承認の記録を変えない | I5 |
| ほかのウィンドウから参照を持たない `assistant_ask` を呼ぶ | 今のとおりウィンドウで拒まない | I5 |

## 受けいれ条件

- A1: ビルドしたアプリで、`sheet.read` を宣言したプラグインを入れて状態の項目を出すと、承認のダイアログが一度だけ出て、許すとその項目に今のシートが渡る。

## テスト設計

- I1 は、Rust のテストで `COMMANDS` と `invoke_handler` に登録した名前を読み、`tab_ipc_` で始まるものが無いことを確かめる。
  [ADR 0205](0205-limit-app-commands-per-window.md) のテスト (`src-tauri/tests/adr0205_window_commands.rs`) の一覧からも四つを除き、そのテストが通ることを確かめる。
- I2 と I3 は、プラグインの承認の Rust の単体テストで確かめる。
  Session の要求の関数に権限 ID を渡し、承認と拒否を記録した後に、権限 ID と対象を変えた要求を出す。
- I4 は、移した `adr0118_a1_…` のテストと、`PERMISSION_IDS` と仕様書の表を照らす今のテストで確かめる。
- I5 は、`window_guard.rs` に切り出した、ラベルを受け取る判定の関数の単体テストで確かめる。
  Tauri の capability がウィンドウの組で先に拒む段は、[ADR 0205](0205-limit-app-commands-per-window.md) のテストが確かめる。
- A1 は、Tauri でビルドしたアプリを使い、手で確かめる。
  - A1-1: `sheet.read` を宣言した状態の項目を持つプラグインを入れ、シートを開く。
  - A1-2: 承認のダイアログで許し、状態の項目に今のシートの値が出ることを見る。
  - A1-3: 別のシートに移ってもダイアログが同じプラグインとシートについて二度出ないことを見る。
- テストの名前には、この ADR と番号を入れる。

## トレードオフ

- PR [tett23/aleph#331](https://github.com/tett23/aleph/pull/331) で書いた四つの権限の判定は使わない。
  判定に要る対象の確かめ (書けるシート、`plot.csv`、選んだワークスペース) は、その権限を使うプラグインの操作を足すときに、プラグインの承認の側で書き直す。
- `sheet.read` のほかの権限 ID は、宣言できても許可が出ない。
  プラグインの作者は、宣言しただけでは何も使えないことを、仕様書の表から読むことになる。
  使う操作の無い権限に判定だけを先に作ると、判定を確かめる操作が無いまま保つことになるので、操作と同時に決めるほうを選んだ。

## 参考文献

なし
