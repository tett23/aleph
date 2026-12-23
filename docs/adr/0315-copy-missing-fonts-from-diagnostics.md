# ADR 0315: 不足フォントの診断行と通知から共有ライブラリを操作できるようにする

Status: superseded-pending [{"part":"コピーの後に preflight を走らせる条件","by":["docs/adr/0350-run-preflight-only-when-asked.md"]}]

## 文脈

Golem はフォントファイルが見つからないときに `G08002`（エラー）と `G03010`（警告）を診断として出力する。
一方 Aleph には、`style.toml` が参照する不足フォントを共有ライブラリから非上書きでコピーする処理（`copyFonts` と `fontsFor`）と、`library.copyFonts` コマンドがすでにある。

しかし、現在の下部パネル「問題」タブには `G07139` 用の操作ボタンしかなく、不足フォントの診断行から既存のコピー処理を実行できない。
また、`fontsFor` が出す不足通知にもライブラリを開くボタンがなく、右サイドバーの「このプロジェクトの共有ライブラリ」にも不足フォントをまとめてコピーするボタンがない。

本 ADR は、[ADR 0239](0239-open-editor-locations-from-problem-rows.md) が定めたフェイスやハッシュに基づく `ktav` 取得（「フォントを探す」）を先取りせず、Aleph がすでに行っている共有ライブラリからの非上書きコピーとライブラリ画面への導線を、診断行と通知と右サイドバーから直接使えるようにする。

## 調査した事項

コードの根拠はコミット `b42e4b981c49d996413121949ff9120856f721b7` で確かめた。

### 診断の表現と既存の操作ボタン

[app/problems.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/problems.ts#L8-L40) の `Problem` は `file`、`line`、`col`、`severity`、`message`、`source`、`code`、`overflow` の各フィールドで定義される。
`fromGolem` は Golem 由来診断の `file` を `${project}/${location.file}` に正規化し、位置が無い場合は `null` とする。

[app/problemsmount.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/problemsmount.ts#L60-L64) の `allProblems` は、フォーカス中シートの `project` が存在するときだけ Golem 由来の診断を収集する。
各経路が付与する `source` は、`check`、`lint`、`preflight`（[app/diag/mount.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/diag/mount.ts#L15)）、`build`（[app/projectbuildmount.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/projectbuildmount.ts#L49)）、`migrate`（[app/migratemount.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/migratemount.ts#L28)）、`試し組み`（[app/stylepanel.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/stylepanel.ts#L106)）の 6 種である。
エディタ診断は `code` が空文字であり（[app/problemsmount.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/problemsmount.ts#L55-L56)）、Emet Wasm 診断は `source` が `"emet"` である（[app/emet-wasm.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/emet-wasm.ts#L73) と [156 行](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/emet-wasm.ts#L156)）。

[app/frame-overflow.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/frame-overflow.ts#L59-L62) の `problemActions` は `G07139` 用の `{ frames: boolean; rest: boolean }` だけを返す。
[app/frame-overflow.test.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/frame-overflow.test.ts#L75-L85) は、[ADR 0262](0262-stage-problem-row-navigation-and-tool-diagnostics.md) I2 に基づき、`G08002`（`フォントのファイルがありません: fonts/ja.otf`）と `G03010`（`フォントのファイルがないので、HTML と EPUB に同梱しません: fonts/ja.otf`）で `problemActions` が `{ frames: false, rest: false }` を返すことを検証している。

[app/problemsmount.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/problemsmount.ts#L104-L123) は `G07139` 行にだけ `data-overflow-frames` と `data-overflow-rest` の `<button type="button" class="btn small">` を描画する。
同ファイルの `host.onpointerdown`（[264 行から 270 行](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/problemsmount.ts#L264-L270)）は `button` 上の押下を除外し、`host.onclick`（[327 行から 330 行](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/problemsmount.ts#L327-L330)）は行内ボタンの処理を先に分岐させて行クリックによる移動を呼ばない。

### 既存のフォントコピー経路と信頼境界

[app/library.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/library.ts#L66-L87) の `fontsWanted` は `style.toml` からフォントファイルの相対パスを抽出し、`copyFonts` は `${lib}/fonts` にある同名（`basename` 一致）のファイルと `LICENSE*` をプロジェクトへコピーする。
`copyFonts` は `style.toml` の読み込み失敗を `.catch(() => "")` で握り、既存ファイルは `fs.exists` で飛ばす。

[app/libpanel.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/libpanel.ts#L104-L120) の `fontsFor` は `copyFile` を `api.copyFile(from, to, project)` に差し替えて `copyFonts` を呼ぶ。
Rust 側の [src-tauri/src/lib.rs](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/src-tauri/src/lib.rs#L1717-L1726) の `copy_file` は `from` の読み取り権限と `to` および `new_in`（`project`）の書き込み権限を検証し（[ADR 0042](0042-ipc-trust-boundary.md)）、[src-tauri/src/project_init.rs](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/src-tauri/src/project_init.rs#L452-L487) の `copy_new_file` を通じて `O_WRONLY | O_CREAT | O_EXCL`（[src-tauri/src/project_init/relative.rs](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/src-tauri/src/project_init/relative.rs#L201-L203)）で新規作成する。
そのため既存ファイルと `manifest.toml` は上書きされない。

ただし、`fontsFor` には現在の実装上 3 つの不足がある。
第一に、[app/libpanel.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/libpanel.ts#L113) は `fs.readText(`${project}/style.toml`)` に `.catch(() => "")` を付けておらず、`style.toml` が読めないときに拒否された Promise になる。
第二に、[118 行](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/libpanel.ts#L118) の不足フォント通知には `actions` が付いていない。
第三に、コピー完了後に `reloadTree(ctx)`、`ctx.refresh(["sidebar", "rightSidebar"])`、診断の再検査を呼んでいない。

また、[app/libpanel.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/libpanel.ts#L283-L290) の `library.copyFonts` コマンドは `focused(s)?.project` と `ctx.config.libraryDir` の両方が揃うときだけ有効で、`fontsFor(c, focused(c.store.get())!.project!)` を `quiet = false` かつ `reportMissing = false` で呼ぶ。
同ファイルの `drawProject`（[70 行から 102 行](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/libpanel.ts#L70-L102)）は「ライブラリで開く」ボタンと各ファイルの個別ボタン（`入れる` または `上書きする`）だけを描画し、不足フォントを一括コピーするボタンは持っていない。
設定ダイアログで `libraryDir` を変更した後の [321 行](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/libpanel.ts#L321) は `["sidebar", "rightSidebar"]` だけを更新し、`bottomPanel` を更新しない。

### 再検査と通知とライブラリ画面の仕組み

[app/diag/mount.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/diag/mount.ts#L143) と [174 行から 180 行](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/diag/mount.ts#L174-L180) の `diagHooks.recheck([project])` は、保存後の待ちタイマーを消して `lint` と `preflight` を即座に再実行し、`["status", "sidebar", "bottomPanel"]` を更新する。
一方、`build`、`check`、`migrate`、`試し組み` の各結果は `diagHooks.recheck` では再実行されず、それぞれの実行操作が行われるまで残る。
なお、プロジェクトを最初に開いたときには [app/diag/mount.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/diag/mount.ts#L184-L187) が自動で `lint` と `preflight` を走らせる。

[app/notify.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/notify.ts#L118-L140) と [284 行から 290 行](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/notify.ts#L284-L290) は [ADR 0303](0303-keep-actionable-problem-buttons-in-diagnostics.md) を実装しており、通知に付けた `actions` は自動消去後も下部パネルの通知タブで `<button type="button">` として残り、ユーザーがボタンを押すか明示的に閉じると消去される。

[app/ctx.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/ctx.ts#L51) の `ctx.view.openLibrary` は `(scope?: string, kind?: "emet" | "font" | "plugin") => void` のシグネチャを持ち、[app/library-view.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/library-view.ts#L224) では `kind === "font"` のときに `scope` 欄を隠してフォント一覧を開く。
また、[app/ui/settings.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/ui/settings.ts#L10) の `openSettingsDialog(ctx, "library")` は共有ライブラリ設定セクション（[app/libpanel.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/libpanel.ts#L293) の `id: "library"`）を直接開く。

## 実装すること

### 純粋ヘルパーの追加

[app/problems.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/problems.ts) に、不足フォント診断を判定する純粋関数 `isMissingFontProblem` と定数 `MISSING_FONT_CODES`、`GOLEM_PROBLEM_SOURCES` を追加する。
`G08002` と `G03010` のどちらかの `code` を含み、かつ `source` が Golem 由来の 6 種（`check`、`lint`、`preflight`、`build`、`migrate`、`試し組み`）に含まれるときだけ `true` を返す。
これにより `emet` などの他ソースで偶然同じコードが出ても誤反応しない。

[app/frame-overflow.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/frame-overflow.ts#L59-L62) の `problemActions` は変更しない。
[ADR 0262](0262-stage-problem-row-navigation-and-tool-diagnostics.md) I2 が対象とするのはフェイスや固定版やハッシュを使う「フォントを探す」であり、本 ADR の既存共有ライブラリコピーとは別機能として切り分けるためである。

### 診断行のボタンと操作

[app/problemsmount.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/problemsmount.ts) の `rowHtml` は、`project` が存在し、かつ `isMissingFontProblem(x)` が `true` の行に操作ボタンを描画する。
`problem.file` が `null` であっても、`allProblems` がフォーカス中プロジェクトから集めた診断であればボタンを出す。
行の移動先（`problemLocation(x)`）は変更せず、[ADR 0262](0262-stage-problem-row-navigation-and-tool-diagnostics.md) I1 を維持する。

`ctx.config.libraryDir` が設定済みの場合は、`<button type="button" class="btn small" data-copy-missing-fonts>共有ライブラリからコピー</button>` を描画する。
`ctx.config.libraryDir` が未設定の場合は、同じボタンを無効化（`disabled`）し、`title="設定の「共有ライブラリ」でフォルダを指定してください"` と `aria-label="共有ライブラリからコピー（共有ライブラリ未設定）"` を添えて表示する。
あわせて [app/libpanel.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/libpanel.ts#L321) の設定保存後の更新対象を `["sidebar", "rightSidebar", "bottomPanel"]` に広げ、設定完了直後に診断行のボタンが押せる状態へ切り替わるようにする。

`host.onclick` では、`[data-copy-missing-fonts]` の分岐を既存の `[data-overflow-frames], [data-overflow-rest]` と同じ位置で処理する。
分岐内で `cancelSingleClick?.()` を呼んで即座に return し、通常の行クリックによる位置移動を発火させない。
`disabled` なボタンは押下しても処理を発火させない。
`<button type="button">` を使うことで、マウスクリックだけでなくキーボードの Enter と Space でも `e.button === 0` の `onclick` が走り同じ処理が動く。

### 共有ライブラリコピー処理の拡張

[app/libpanel.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/libpanel.ts#L104-L120) の `fontsFor` を export し、省略可能な第 5 引数 `opts?: FontsForOpts`（`recheck` と `rerunSource`）を受け取れるようにする。
`fontsFor` は従来どおり `api.copyFile(from, to, project)` だけを使ってコピーし、既存ファイルと `manifest.toml` を上書きしない。

`fontsFor` 内では次の 4 点を改善する。

- `fs.readText(`${project}/style.toml`)` に `.catch(() => "")` を付け、`style.toml` が無い場合でも未処理の拒否にならないようにする。
- `copied.length > 0` のときは `await reloadTree(ctx)` と `ctx.refresh(["sidebar", "rightSidebar"])` を呼び、ツリーと右サイドバーに新規ファイルを即時反映する。
- `copied.length > 0` かつ `opts?.recheck` が `true` のときは `await diagHooks.recheck([project])` を呼び、さらに `opts.rerunSource` に対応する自動再実行フック（`missingFontReruns`）が登録されていればそれを呼ぶ。これにより `lint`・`preflight` だけでなく `build`・`check`・`migrate`・`試し組み` 由来の診断も自動で再検査・更新する。
- `reportMissing` が `true` で `missing.length > 0` のとき、`ctx.notify` に `actions: [{ label: "ライブラリで開く", primary: true, run: () => ctx.view.openLibrary?.(undefined, "font") }]` を付け、[ADR 0303](0303-keep-actionable-problem-buttons-in-diagnostics.md) の仕組みでトースト消失後も通知タブからフォント一覧を開けるようにする。

`recheck` の既定値は `false` とする。
シートを開いたときの自動コピーでは [app/diag/mount.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/diag/mount.ts#L184-L187) がすでに初回検査を走らせるため、二重実行を避けるためである。
診断行のボタン、右サイドバーのボタン、`library.copyFonts` コマンドからは `{ recheck: true }`（診断行からは `rerunSource: problem.source` も）と `reportMissing = true` を渡して呼ぶ。

`missingFontReruns` は、`source` ごとの再実行ハンドラを保持する `Map<string, (ctx: Ctx, project: string) => void | Promise<void>>` とする。
`diag/mount.ts`（`check`）、`projectbuildmount.ts`（`build`）、`migratemount.ts`（`migrate`）、`stylepanel.ts`（`試し組み`）がそれぞれ安全な再実行フックを登録する。
もし実行時点で該当プロジェクトの対象コンテキストが失われているなどでフックが登録されていない・実行できない場合は、トーストに再実行が必要である旨（例: `再ビルドまたは再検査すると診断が更新されます`）を添えて利用者に伝える。

### 右サイドバーと仕様書

[app/libpanel.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/libpanel.ts#L95-L102) の `drawProject` では、`ctx.config.libraryDir` が設定済みかつ `project` が存在する場合に `style.toml` が参照する不足フォントがあるかを判定する。
不足が 1 件以上あるときは、`ライブラリで開く` の横に `<button type="button" class="btn" data-copy-missing-fonts>不足フォントをコピー</button>` を表示する。
クリックすると `fontsFor(ctx, project, false, true, { recheck: true })` を実行し、コピーが成功すると `fontsFor` がツリーと右サイドバーを更新する。

実装と同時に [docs/specifications.md](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/docs/specifications.md#L1759-L1760) を更新する。
[ADR 0239](0239-open-editor-locations-from-problem-rows.md) の「フォントを探す」は未提供のまま、`G08002` と `G03010` には既存の共有ライブラリコピーへの導線が付くことを分けて書く。
[ADR 0272](0272-keep-the-specification-out-of-the-readme.md) に従い README は変更しない。

## 実装しないこと

- フェイス、固定版、ハッシュの照合と `ktav` からの自動ダウンロード（[ADR 0239](0239-open-editor-locations-from-problem-rows.md) と [ADR 0262](0262-stage-problem-row-navigation-and-tool-diagnostics.md) で別扱いとする）。
- 既存フォントファイルや `manifest.toml` の上書き。
- 共有ライブラリに同名ファイルが無い場合に別名のフォントや別版で代用する処理。

## 型とデータ構造

[app/problems.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/problems.ts) に追加する定数と純粋関数の型は次のとおりとする。

```ts
export const MISSING_FONT_CODES: ReadonlySet<string> = new Set(["G08002", "G03010"]);
export const GOLEM_PROBLEM_SOURCES: ReadonlySet<string> = new Set([
  "check",
  "lint",
  "preflight",
  "build",
  "migrate",
  "試し組み",
]);

export const isMissingFontProblem = (p: Problem): boolean =>
  MISSING_FONT_CODES.has(p.code) && GOLEM_PROBLEM_SOURCES.has(p.source);
```

[app/libpanel.ts](https://github.com/tett23/aleph/blob/b42e4b981c49d996413121949ff9120856f721b7/app/libpanel.ts) から export する `fontsFor` のシグネチャは次のとおりとする。

```ts
export type FontsForOpts = { recheck?: boolean; rerunSource?: string };

export const missingFontReruns = new Map<
  string,
  (ctx: Ctx, project: string) => void | Promise<void>
>();

export const fontsFor = async (
  ctx: Ctx,
  project: string,
  quiet = false,
  reportMissing = false,
  opts?: FontsForOpts,
): Promise<void> => { ... };
```

`rerunSource` が `build`、`check`、`migrate`、`試し組み` のいずれかであるとき、`missingFontReruns.get(rerunSource)` があれば自動再実行し、無ければトーストに再実行案内の文言を添える。

## 不変条件

- I1: `isMissingFontProblem(p)` は `p.code` が `"G08002"` または `"G03010"` であり、かつ `p.source` が `GOLEM_PROBLEM_SOURCES` に含まれるときだけ `true` を返す。
- I2: 診断行の `共有ライブラリからコピー` ボタンの描画と操作は、`problemActions(p)` の戻り値と `problemLocation(p)` の戻り値を変更しない。
- I3: 診断行の `共有ライブラリからコピー` をクリックしても、同じ行の位置移動ハンドラ（`openProblem`）は呼ばれない。
- I4: `fontsFor` 経由のコピーは常に `api.copyFile(from, to, project)` を通し、既存のプロジェクト内ファイルと `manifest.toml` を上書きしない。
- I5: `reportMissing` が `true` のとき、`style.toml` に記載されていてコピー後もプロジェクトに無いフォントが 1 件以上あれば、通知は `ライブラリで開く` アクションを含み、実行すると `ctx.view.openLibrary?.(undefined, "font")` を呼ぶ。
- I6: `copied.length > 0` のときだけ `reloadTree` とサイドバー更新を実行し、`copied.length > 0` かつ `opts.recheck === true` のときだけ `diagHooks.recheck([project])` および `opts.rerunSource` に対応する `missingFontReruns` ハンドラを実行する（未登録のときだけ再実行案内をトーストに添える）。
- I7: `ctx.config.libraryDir` が空文字のとき、不足フォントの診断行は `data-copy-missing-fonts` ボタンを `disabled` かつ設定案内 `title` 付きで描画し、クリックしても処理や位置移動を実行しない。
- I8: 右サイドバーの `このプロジェクトの共有ライブラリ` は、`libraryDir` 設定済みかつ `style.toml` が参照するフォントがプロジェクトに 1 件以上不足するときだけ `不足フォントをコピー` ボタンを表示する。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `source: "lint"`, `code: "G08002"`（プロジェクトあり、`libraryDir` 設定済み） | 有効な `data-copy-missing-fonts` を表示し、`problemActions` は `{ frames: false, rest: false }` のまま | I1, I2 |
| `source: "build"`, `code: "G03010"`（`file: null`、プロジェクトあり、`libraryDir` 設定済み） | 有効な `data-copy-missing-fonts` を表示し、クリック後に `missingFontReruns.get("build")` を実行（未登録時は再実行案内トースト） | I1, I2, I6 |
| `source: "emet"`, `code: "G08002"` | 不足フォントのボタンを表示しない | I1 |
| `source: "lint"`, `code: "G08002"`（`libraryDir: ""`） | `disabled` の `data-copy-missing-fonts`（設定案内 `title` 付き）を表示し、押しても何もしない | I3, I7 |
| 診断行の `data-copy-missing-fonts` をクリック | `fontsFor` を実行し、`openProblem` を呼ばない | I3 |
| プロジェクトに同名フォントがすでにある | `copyFile` を呼ばず既存ファイルを維持し、`reloadTree` と `recheck` と再実行フックも呼ばない | I4, I6 |
| `style.toml` にあり共有ライブラリにも無いフォントが 1 件 | 警告通知に `ライブラリで開く` ボタンを付け、押下で `openLibrary(undefined, "font")` を呼ぶ | I5 |
| `style.toml` が存在しない状態で `reportMissing: true` | 未処理の拒否を起こさず正常終了し、右サイドバーに `不足フォントをコピー` を出さない | I5, I8 |
| `recheck: false` でコピーが 1 件成功 | `reloadTree` とサイドバー更新を実行し、`diagHooks.recheck` と再実行フックは呼ばない | I6 |
| 右サイドバー表示時に不足フォントが 0 件 | `不足フォントをコピー` ボタンを表示しない | I8 |
| 右サイドバー表示時に不足フォントが 1 件以上（`libraryDir` 設定済み） | `不足フォントをコピー` ボタンを表示し、クリックで一括コピーと更新を行う | I6, I8 |

## 受けいれ条件

- A1: `G08002` または `G03010` が下部パネル「問題」タブに出ている状態で、`libraryDir` 設定済みなら有効な `共有ライブラリからコピー` ボタンが表示され、クリックで共有ライブラリの同名フォントが非上書きコピーされ、行クリック移動は起きず、`lint`・`preflight`・`check`・`build`・`migrate`・`試し組み` の解消した診断が自動で更新される。
- A2: `libraryDir` 未設定の状態で `G08002` または `G03010` の行に `disabled` な `共有ライブラリからコピー` ボタンと設定案内ツールチップが表示され、設定で共有ライブラリフォルダを選択した直後にボタンが有効になる。
- A3: コピー後も共有ライブラリに無いフォントが残るとき、通知に `ライブラリで開く` ボタンが付き、トーストが消えた後も下部パネル「通知」タブからフォント一覧を開ける。
- A4: 右サイドバー「このプロジェクトの共有ライブラリ」に、不足フォントがあるときだけ `不足フォントをコピー` ボタンが出て、1 クリックでコピーと一覧更新ができる。

## テスト設計

単体テスト（自動）では次を検証する。

- `app/problems.test.ts`: `ADR 0315 I1: ...` として `G08002` と `G03010` について `GOLEM_PROBLEM_SOURCES` の 6 種および非 Golem ソース（`"emet"`、`""`）の組み合わせを検証する。
- `app/frame-overflow.test.ts`: 既存の `ADR 0262 I2` テストが変更なしで通ることを確かめ、`I2` を担保する。
- `app/libpanel.test.ts`（または新規の `app/missing-fonts.test.ts`）:
  - `ADR 0315 I4, I5, I6: ...` として `fontsFor` の依存（`api.copyFile`、`reloadTree`、`diagHooks.recheck`、`missingFontReruns`）を差し替えまたはモックして、非上書き呼び出し、`style.toml` 欠如時の安全性、`missing.length > 0` 時の `actions` 付き通知（`openLibrary(undefined, "font")` 呼び出し）、`copied.length === 0` 時に `reloadTree` と `recheck` と再実行フックを呼ばないこと、`recheck: false` 時に `recheck` と再実行フックを呼ばないこと、`rerunSource` 登録時の自動再実行および未登録時のトースト案内を検証する。
  - `ADR 0315 I2, I3, I7: ...` として診断行レンダリングと `onclick` で、`data-copy-missing-fonts` の有効・`disabled` の出し分け、`openProblem` 非発火、キーボード相当イベント（`detail === 0, button === 0`）での動作を検証する。
  - `ADR 0315 I8: ...` として右サイドバーの不足 0 件と 1 件以上の表示差を検証する。

実機での受けいれ確認（手動、macOS の Tauri 版）では次を確かめる。

- A1: `style.toml` が参照するフォントをプロジェクトから一時的に退避し、共有ライブラリに置いた状態で `preflight` の `G08002` を出し、診断行の `共有ライブラリからコピー` をクリックして配置と自動消去と原稿位置非移動を確認する。続けて `build` 由来の `G03010` でも自動再実行で診断が更新されることを確認する。
- A2: 共有ライブラリを「外す」で未設定にして `disabled` なボタンとツールチップが表示され、設定でフォルダを選び直した直後に有効になることを確認する。
- A3: 共有ライブラリにも無いフォント名でコピーを実行し、通知トーストを閉じた後でも「通知」タブの `ライブラリで開く` からフォント一覧が開くことを確認する。
- A4: 右サイドバーの `不足フォントをコピー` が不足時だけ表示され、コピー後に消えることを確認する。

## トレードオフ

共有ライブラリコピーを診断行に出す利点は、すでにローカルの共有ライブラリにあるフォントを 1 クリックで補えることである。
一方で `copyFonts` は `basename` の一致だけで判定するため、同名の別版が共有ライブラリにある場合は [ADR 0239](0239-open-editor-locations-from-problem-rows.md) が本来求める版とハッシュの厳密な照合までは行わない。
ただし、この挙動は Aleph が新規プロジェクト作成時やシート開放時や `library.copyFonts` コマンドですでに実行している処理と同一であり、本 ADR は新しい危険や自動上書きを導入しない。

## 参考文献

- [ADR 0014: 共有ライブラリと画像のアセット](0014-shared-library-and-assets.md)
- [ADR 0042: IPC の信頼の境界と CSP](0042-ipc-trust-boundary.md)
- [ADR 0239: 問題の行をクリックしてエディタの診断位置に移動する](0239-open-editor-locations-from-problem-rows.md)
- [ADR 0262: 問題の行からの移動と診断別の操作を段階に分ける](0262-stage-problem-row-navigation-and-tool-diagnostics.md)
- [ADR 0272: README に仕様書の内容を書かない](0272-keep-the-specification-out-of-the-readme.md)
- [ADR 0303: ボタンで解決できる問題の通知をトースト消失後も診断パネルに残して実行可能にする](0303-keep-actionable-problem-buttons-in-diagnostics.md)
