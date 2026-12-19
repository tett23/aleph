# ADR 0309: ファイルツリーでプロジェクトの平滑化表示を切り替える

Status: accepted-pending

## 文脈

Aleph のファイルツリーは、ワークスペースのディレクトリ階層をそのまま表示する（[ADR 0004](0004-workspaces-and-projects.md)）。
一方、Golem リポジトリの `samples/` のように、一つのワークスペースの中で `manifest.toml` を持つディレクトリ（Aleph の用語では **プロジェクト**）が、ルートの直下と中間のフォルダの配下に混在する場合がある。
指示者が「ディレクトリ内に Workspace がある」と呼んでいる対象は、このプロジェクトのディレクトリである。
そのようなワークスペースを通常表示で開くと、中間のフォルダを一つずつ展開するまで配下のプロジェクト一覧が見渡せない。

そこで、ファイルツリーのツールバーとコマンドパレットのトグルで、**通常表示**（階層ツリー表示）と **平滑化表示**（プロジェクトだけを深さ 0 に並べる表示）を切り替えられるようにする。
ディスク上のファイル配置は変えず、ワークスペースごとの表示状態として切り替える。

なお、以下では Aleph の既存用語（[ADR 0004](0004-workspaces-and-projects.md)、`docs/specifications.md`）に従い、設定に登録したディレクトリを **ワークスペース**、`manifest.toml` を持つディレクトリを **プロジェクト** と呼ぶ。
また、ワークスペースのルートを起点とした `/` 区切りのパス（`app/path.ts` の `rel(root, path)`）を **相対パス**、プロジェクトの親ディレクトリがルート以外のときの親の相対パスを **親の相対パス** と呼ぶ。

## 調査した事項

まず、Aleph の現行のプロジェクト判定とツリー構築の仕組み（コミット `44b8c72d349ee6ba2bd1fde35491d586c4420e5c`）を確かめた。

- Rust 側の `tree_at`（`src-tauri/src/fsops.rs:78-81`）は、親にプロジェクトがないディレクトリで通常のファイル `manifest.toml`（シンボリックリンクを除く）があればそのディレクトリをプロジェクトと判定し、`within.project` を立てて子へ再帰する。子ディレクトリの `manifest.toml` 自体は `Entry.children` に残るが、`build/` の表示例外（`src-tauri/src/fsops.rs:107`）は外側のプロジェクト直下だけに適用される。
- Rust 側の並び順（`src-tauri/src/fsops.rs:147`）はディレクトリを先、ファイルを後にし、同じ種類の中では `name` の辞書順とする。
- フロントエンド側の `isProject` と `collectProjects` と `projectsIn`（`app/workspace.ts:23-33`）は、ルート自身が `manifest.toml` を持つなら `[root]` だけを、持たないなら `collectProjects` で深さ優先に走査してプロジェクトを返す。`collectProjects` はプロジェクトを見つけるとその中へ再帰しないため、プロジェクトの内側の `manifest.toml` は無視される。
- ツリーの表示行は `rowsNow`（`app/ui/tree.ts:186-192`）が一元的に `workspaceRows`（`app/workspace.ts:139-144`）で組み立てる。`rowsNow` は描画（`rowsWithFocus`、`app/ui/tree.ts:258-262`）、外部受け渡し（`handedOverFrom`、`app/ui/tree.ts:195`）、キーボード操作（`navRows`、`app/ui/tree.ts:222-231`）、`Shift` や `Cmd` クリックの範囲選択（`app/ui/tree.ts:554-559`）、キーボード経由のメニュー操作（`treeOp`、`app/ui/tree.ts:567-572`）、選択した原稿の書き出し（`app/ui/tree.ts:760-764`）のすべてから参照される。
- 一方、検索（`app/searchpanel.ts:1-2`）は Rust 側でファイルを走査し、クイックオープン（`app/quickopenmount.ts:15-22`）、ゴミ箱（`app/trashpanel.ts:17,27,77`）、ドラッグ移動の衝突判定（`app/dragout.ts:54`）、ウィキリンク索引（`app/wikilinkmount.ts:14,58`）、LSP（`app/lsp/mount.ts:18,191-192,739-740`）は `treeEntries()`（表示設定前の `baseEntries`）または `visibleTreeEntries()`（表示設定後の `entries`）を参照する。そのため、これらは `rowsNow` の並べ方から独立している。
- ドラッグ移動（`app/dragout.ts:47-56`）は当たった行の `data-dir` または `data-file`（空白はワークスペースのルート）を移動先にして `treeDrop`（`app/tree-move.ts:11-21`）を呼ぶ。同一ワークスペース内、保護ファイル、自身と子孫、プロジェクト入れ子の各制約はすべて絶対パスと `ctx.projects` で判定する。
- ツリーの上の操作欄 `.acts`（`app/ui/tree.ts:266-273`）には `new-file`、`new-folder`、`new-project`、`refresh`、`collapse` の各 `data-act` ボタンがある。`app/style.css:112-131` には押下状態のスタイル `.iconbtn.on` が既に定義されている。アイコン `app/icons/list.svg` も既にある。
- 行の描画（`app/ui/tree.ts:162-184`）では、プロジェクト行に `.r.proj` を付けて 34 ピクセルの高さと太字、区切り線を適用し（[ADR 0020](0020-project-rows-in-the-tree.md)、`app/style.css:332-337`）、右端に `.project-git` ボタンを `margin-left: auto` で配置している（`app/style.css:1305`）。ファイル行では補足ラベルに `.fn` を使っている（`app/ui/tree.ts:183`、`app/style.css:339`）。
- ワークスペースごとのツリー表示設定 `projectOrder`（[ADR 0074](0074-reorder-workspace-projects.md)）と表示設定 `showHiddenFiles`、`showGitignoredFiles`（[ADR 0067](0067-tree-visibility-and-directories.md)）は `app/config.ts:17,38-39` のトップレベル項目として `config.json` に保存されている。`src-tauri/src/guard.rs:684-718` の `merge` はこれらのキーをそのまま通す。ワークスペース固有の設定をワークスペースディレクトリ内に置かない方針（[ADR 0004](0004-workspaces-and-projects.md)）と整合する。
- ツリーのプロジェクト並び替え（`folder:up` と `folder:down`、`app/ui/tree.ts:721-732`）は `projectOrder` を使い、同じ親ディレクトリ内の兄弟プロジェクトだけを入れ替える。

次に、Golem リポジトリ（コミット `d35893e2ff520c782f04480745024a5acfca679`）の `samples/` の構成を `find` と走査スクリプトで確かめた。

- `samples/manifest.toml` は存在しないため、`samples/` 自体はプロジェクトではない。
- `find .../golem/samples -name 'manifest.toml'` の結果は 36 件であり、全 36 件の間でベースネームの重複はない。
- 36 件の内訳は、直下のプロジェクトが 8 件（`emet-book`、`emet-generative-art`、`golem-suite-slides`、`kanikosen`、`monet-catalog`、`regex-engine`、`resumes`、`tempest`）、非プロジェクトのディレクトリ配下のプロジェクトが 14 件（`math/` 配下の 7 件、`papers/` 配下の 4 件、`vertical/` 配下の 3 件）、別プロジェクトの内側に入れ子になった `manifest.toml` が 14 件（`emet-book/` 配下の 12 件、`monet-catalog/` 配下の 2 件）である。
- 入れ子になった 14 件の相対パスは、`emet-book/` 配下が `cover/case`、`cover/jacket`、`examples/ch13/answers/rate`、`examples/ch13/answers/twice`、`examples/ch13/door`、`examples/ch13/filter`、`examples/ch13/lambda`、`examples/ch13/noimport`、`examples/ch13/norequire`、`examples/ch13/shop`、`examples/ch14/book`、`examples/ch14/empty` であり、`monet-catalog/` 配下が `binding-examples/hand-mini`、`binding-examples/unbound` である。
- 現行の Aleph の規則（`projectsIn` と `collectProjects`、および `fsops.rs:78-81`）で `golem/samples` を開いたときに検出されるプロジェクトは、直下の 8 件と非プロジェクト配下の 14 件を合わせた 22 件である。
- 隠しファイル、`build/`、`node_modules/`、`target/`、`dist/`、シンボリックリンクを除いたとき、上記 22 プロジェクトの外側には非プロジェクトのディレクトリが 9 件（`math`、`math/fonts`、`papers`、`surface-study`、`surface-study/body-rip`、`surface-study/cover`、`surface-study/cover-rip`、`surface-study/verification`、`vertical`）と、非プロジェクトのファイルが 37 件（`README.md`、`books.tsv`、`math/README.md`、`surface-study/` 配下の PDF と JSON など）存在する。

## 実装すること

まず、プロジェクトの検出は既存の規則（`projectsIn`、`collectProjects`、`ctx.projects`、`src-tauri/src/fsops.rs:78-81`）をそのまま再利用する。
ワークスペース内のファイル配置や `manifest.toml` は変更せず、平滑化表示は `rowsNow` の出力形を切り替える表示モードとして実装する。

平滑化表示の行一覧は、`app/workspace.ts` に追加する純粋関数 `flatProjectRows` で組み立てる。
ルート自身がプロジェクトのときは、`workspaceRows` と同じくルートプロジェクトの 1 行を展開済みで深さ 0 に置く。
ルート自身がプロジェクトでないときは、可視ツリー（`entries`、すなわち `showHiddenFiles` と `showGitignoredFiles` を反映済みの木）からプロジェクトの `Entry` を集める。
集めたプロジェクトを相対パスの昇順（ロケール非依存の UTF-16 コード単位順）に並べ、各プロジェクトを深さ 0 の `.r.proj` 行として出す。
非プロジェクトのディレクトリと、プロジェクト外のファイルは平滑化表示では出さない。

ラベルの識別性を保つため、平滑化表示で親の相対パスが空でないプロジェクト行では、プロジェクト名の `<span class="ttl">` の直後に `<span class="fn">` で親の相対パスを添える。
たとえば `math/category` は主ラベルが `category`、補足ラベルが `math` になる。
直下のプロジェクト（例: `emet-book`）には補足ラベルを付けない。
同名のプロジェクトが異なる親に存在する場合（例: `a/book` と `b/book`、または `book` と `a/book`）も、この規則で表示ラベルが一意に区別される。
各行の `data-dir` と `data-file` は従来どおり絶対パスを保つ。

各プロジェクト行を展開すると、既存の `treeRows` をそのまま使ってプロジェクト内部のフォルダとファイルを深さ 1 以降に表示する。
そのため、ファイルを開く、プロジェクトを展開または折り畳む、章の並び順、`plot.csv` 表示、見出しの二段目読み込み（[ADR 0186](0186-open-large-workspaces-without-waiting.md)）、右クリックメニュー（`Finder で表示`、切り取り、コピー、貼り付け、`zip で書き出す…`、名前変更、新規作成、旧記法移行、章登録、書き出し、ゴミ箱）、キーボード操作（[ADR 0184](0184-keyboard-and-fonts-in-the-file-tree.md)）、およびドラッグ移動の境界検査（[ADR 0100](0100-move-tree-files-and-folders.md)）は変更せずに動作する。
ただし、平滑化表示ではプロジェクトの並び順が相対パス順で固定されるため、右クリックメニューの「一つ上へ」「一つ下へ」（[ADR 0074](0074-reorder-workspace-projects.md)）は出さない。
通常表示に戻すと、保存済みの `projectOrder` と「一つ上へ」「一つ下へ」がそのまま戻る。

また、検索（[ADR 0015](0015-diagnostics-and-search.md)）、クイックオープン（[ADR 0022](0022-quick-open.md)）、ゴミ箱（[ADR 0033](0033-trash.md)）、ウィキリンク索引（[ADR 0027](0027-wikilinks-in-markdown.md)）は `rowsNow` に依存しないため、平滑化表示中も従来どおりワークスペース全体を対象に動作する。

表示モードの切り替え導線は、ファイルツリーの操作欄 `.acts` の右端（`collapse` の隣）に置く `<button type="button">` と、コマンドパレットに登録するコマンド `tree.toggleFlatProjects`（「ファイルツリー：プロジェクトの平滑化表示を切り替え」）の二つとする。
ボタンの `data-act` は `toggle-flat-projects`、アイコンは既存の `app/icons/list.svg`（`icon("list")`）を使い、`aria-pressed` と `.iconbtn.on` で平滑化表示のオンとオフを示す。
`title` と `aria-label` は、通常表示中は「プロジェクトを平滑化して表示」、平滑化表示中は「階層ツリーに戻す」とする。
`tree.toggleFlatProjects` は `s.workspace` があるときだけ有効とする。

平滑化表示がオンなのに表示できるプロジェクトが 0 件の場合、`.file-tree` には `entries.length > 0` なら「表示できるプロジェクト（manifest.toml）がありません。ツールバーのボタンで階層ツリーに戻れます。」を、`entries.length === 0` なら既存の「空のワークスペースです。」を出す。
この場合でも操作欄のトグルボタンは有効なままとし、利用者がいつでも通常表示へ戻れるようにする。

表示状態は、ワークスペースをまたがずに独立して保持するため、`config.json` のトップレベル項目 `flatProjects`（`Record<string, boolean>`、既定値 `{}`）にワークスペースのパスをキーとして保存する。
通常表示へ戻したときは対象ワークスペースのキーを `flatProjects` から取り除き、不要な `false` エントリを残さない。
読み込み時は `flatProjectsOf` で真偽値以外の値や不正な型のルートを落とし、キーが欠けているワークスペースは通常表示（`false`）として扱う。

切り替え時はツリーの再走査（`reloadTree`）を行わず、即座に表示を更新して状態を保つ。
`ctx.refresh(["sidebar"])` で再描画し、`projectOrderSave`（`app/ui/tree.ts:614,729`）と同じ直列化の仕組みで `ctx.saveConfig()` を呼ぶ。
保存に失敗したときはエラーを通知し、画面の表示状態は切り替えたまま保つ。
トグルの前後で `state.expanded` と `state.selected` は消去しない。
通常表示から平滑化表示へ切り替えて焦点のある行が消えたときは、既存の `rovingFocus`（`app/ui/tree.ts:260`、`app/tree-keys.ts:11-12`）が先頭行（0 行なら `null`）に焦点を移す。

ドラッグ移動の境界は、既存の `treeDrop`（`app/tree-move.ts:11-21`）をそのまま維持する。
プロジェクト行どうしを重ねて落とす操作は「プロジェクトの中にプロジェクトは置けないため、移せません。」として拒まれる。
平滑化表示でプロジェクトをツリーの空白へ落としたときは、既存の規則（`app/dragout.ts:52`）どおりワークスペースのルート直下へ移動する（既に直下なら無操作）。
移動後の再読み込みで、新しい相対パスの位置に深さ 0 の行として現れる。

## 実装しないこと

- ワークスペースのディレクトリ内に表示設定ファイルを置くこと（[ADR 0004](0004-workspaces-and-projects.md) の方針を維持する）。
- プロジェクトの内側にある `manifest.toml` ディレクトリを別プロジェクトとして抽出して並べること（現行の `src-tauri/src/fsops.rs:78-81`、`app/workspace.ts:25-27`、`app/tree-move.ts:18-19` および [ADR 0004](0004-workspaces-and-projects.md) の単一所属の前提をこの ADR では変えない）。
- 平滑化表示中にプロジェクト外のファイルやフォルダを別セクションに並べること。
- 平滑化表示中に「一つ上へ」「一つ下へ」でプロジェクトの並び順を編集すること（並び順の編集は通常表示で [ADR 0074](0074-reorder-workspace-projects.md) を使う）。
- 平滑化表示のオンとオフを切り替えるためにディスクを再走査すること。
- 検索結果、クイックオープン、ゴミ箱、設定の「ファイルツリー」節の UI を変更すること。
- 平滑化表示中にドラッグの自動展開やドロップ先の特別な読み替えを足すこと。

## 未決事項

Golem の `samples/` には、現行の Aleph の規則で検出される 22 プロジェクトのほかに、`emet-book/` 配下の 12 件と `monet-catalog/` 配下の 2 件（計 14 件）の入れ子 `manifest.toml` が存在する。
この ADR は既存の単一所属の規則（[ADR 0004](0004-workspaces-and-projects.md)）と重複行の禁止を保つため、これら 14 件を平滑化表示に含めない案としている。
採択前のレビューで、メンテナーがこれら 14 件も平滑化表示で直接開けるようにしたいかを確認する必要がある。
含める場合は、入れ子の `manifest.toml` を別プロジェクトとして扱う際の所有権（`projectOf`、`fsops.rs` の `within.project`、移動禁止規則、同一パス行の重複防止）を扱う後続 ADR を別途起案する。

## 型とデータ構造

`app/config.ts` に追加する型と正規化関数は次のとおりとする。

```ts
/** ワークスペースのパスをキーとし、平滑化表示が有効なワークスペースで true を保持する。 */
export type FlatProjects = Record<string, boolean>;

// Config に追加するフィールド
// flatProjects: FlatProjects;  // 既定値 {}

export const flatProjectsOf = (raw: unknown): FlatProjects => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean" && entry[1] === true),
  );
};

export const isFlatProjects = (config: { flatProjects: FlatProjects }, workspace: string | null): boolean =>
  workspace !== null && Object.hasOwn(config.flatProjects, workspace) && config.flatProjects[workspace] === true;

export const setFlatProjects = (flatProjects: FlatProjects, workspace: string, on: boolean): FlatProjects => {
  if (on) return { ...flatProjects, [workspace]: true };
  if (!Object.hasOwn(flatProjects, workspace)) return flatProjects;
  const next = { ...flatProjects };
  delete next[workspace];
  return next;
};
```

`defaults()` では `flatProjects: {}` とし、`normalize` では `flatProjects: flatProjectsOf(r.flatProjects)` を呼ぶ。

`app/workspace.ts` の `Row` 型には、省略可能な `parentRel?: string` を追加する。

```ts
export type Row =
  | { t: "dir"; entry: Entry; depth: number; project: boolean; parentRel?: string }
  | { t: "file"; entry: Entry; depth: number; project: string | null; plot: boolean };
```

`app/workspace.ts` に追加する関数のシグネチャは次のとおりとする。

```ts
export const flatProjectRows = (
  root: string,
  entries: Entry[],
  expanded: Set<string>,
  chaptersOf: (project: string) => string[],
  knownProjects?: ReadonlySet<string>,
): Row[];
```

## アルゴリズム

`flatProjectRows(root, entries, expanded, chaptersOf, knownProjects)` は次の手順で `Row[]` を返す。

1. `rootEntry(root, entries)` に対し、`knownProjects ? knownProjects.has(root) : isProject(top)` が真なら、`treeRows([top], new Set([...expanded, root]), chaptersOf, 0, null, knownProjects)` を返す。この場合、`parentRel` は付けない。
2. 偽なら、`entries` を再帰的に走査し、ディレクトリ `e` が `knownProjects ? knownProjects.has(e.path) : isProject(e)` を満たせば `e` を結果配列に追加して子へ再帰しない。満たさなければ `e.children` へ再帰する。
3. 集めたプロジェクトの `Entry` を、`rel(root, a.path) < rel(root, b.path) ? -1 : rel(root, a.path) > rel(root, b.path) ? 1 : 0`（ロケール非依存の UTF-16 コード単位順）で昇順に並べる。
4. 並べた各プロジェクト `e` に対し、`treeRows([e], expanded, chaptersOf, 0, null, knownProjects)` を呼ぶ。先頭行（`rows[0]`）は、`dirname(e.path) !== root` のときだけ `parentRel: rel(root, dirname(e.path))` を添える。
5. 各プロジェクトから得られた `Row[]` を順に連結して返す。

`app/ui/tree.ts` の `rowsNow(ctx)` は、`ws && isFlatProjects(ctx.config, ws)` が真なら `flatProjectRows(ws, entries, expanded, of, known)` を、偽なら既存の `workspaceRows(ws, orderProjectEntries(ws, entries, known, ctx.config.projectOrder), expanded, of, known)` を返す。

`app/ui/tree.ts` の `row(r, ctx)` は、`r.t === "dir"` かつ `r.parentRel` があるとき、`<span class="ttl">${esc(r.entry.name)}</span>` の直後に `<span class="fn">${esc(r.parentRel)}</span>` を出す。
`.project-git` の `aria-label` は、`r.parentRel` があれば `${r.parentRel}/${r.entry.name}の Git 設定を開く`、なければ `${r.entry.name}の Git 設定を開く` とする。

## 不変条件

- I1: 非ルートプロジェクトのワークスペースで平滑化表示がオンのとき、`flatProjectRows` の `depth === 0` の行は、可視ツリー（`entries`）内で祖先がプロジェクトでなく `knownProjects ? knownProjects.has(e.path) : isProject(e)` を満たすディレクトリ集合と過不足なく一致し、プロジェクトの内側の `manifest.toml` ディレクトリおよび非プロジェクトのファイルとフォルダを含まない。
- I2: 平滑化表示の `depth === 0` の行は、ワークスペースからの相対パス（`rel(root, path)`）の UTF-16 コード単位順で狭義単調増加に並ぶ。
- I3: 平滑化表示の各 `depth === 0` 行は、同じワークスペース内のどの異なる二つのプロジェクトに対しても `(entry.name, parentRel)` の組が異なり、直下プロジェクトでは `parentRel` が `undefined`、非直下プロジェクトでは `parentRel` が `rel(root, dirname(entry.path))` となる。
- I4: 平滑化表示においてプロジェクトを展開したとき、その配下の行は同じプロジェクトに対して `treeRows([project], expanded, chaptersOf, 0, null, knownProjects)` が返す行の深さ 1 以降と完全に一致する。
- I5: ワークスペースのルート自身がプロジェクトのとき、`flatProjectRows` の戻り値は `workspaceRows` の戻り値と完全に一致する。
- I6: `flatProjects` の保存と復元（`flatProjectsOf` と `setFlatProjects`）はワークスペースごとに独立し、欠損キーや `true` 以外の不正な値はすべて `false`（通常表示）として正規化され、オフに設定したワークスペースのキーは保存オブジェクトに残らない。
- I7: 通常表示と平滑化表示を切り替えても、`baseEntries`、`ctx.projects`、`config.projectOrder`、`state.expanded`、`state.selected` の各値は変化せず、平滑化表示中のプロジェクト行メニューには `folder:up` と `folder:down` が含まれない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 空のワークスペース（`entries = []`）、平滑化表示オン | `flatProjectRows` は空配列を返し、UI は「空のワークスペースです。」を表示する | I1 |
| 非プロジェクトのファイルだけ 1 件、平滑化表示オン | `flatProjectRows` は空配列を返し、UI は「表示できるプロジェクト（manifest.toml）がありません。ツールバーのボタンで階層ツリーに戻れます。」を表示する | I1 |
| プロジェクト 1 件（ルート直下 `a`）、展開ありと展開なし | 深さ 0 に `a`（`parentRel` なし）が 1 行出て、展開時のみ深さ 1 以降に `treeRows` と同じ子行が出る | I1, I3, I4 |
| ルート自身がプロジェクト（`manifest.toml` が直下）、平滑化表示オン | `workspaceRows` と同じ結果になり、ルート行が展開済みで深さ 0 に 1 行出る | I5 |
| 同名プロジェクトが `book`、`a/book`、`b/book` にある | 順に `a/book`（`name: "book", parentRel: "a"`）、`b/book`（`name: "book", parentRel: "b"`）、`book`（`name: "book", parentRel: undefined`）に並び、すべて区別できる | I1, I2, I3 |
| プロジェクト `p` の内側に `p/sub/manifest.toml` がある | `p` だけが深さ 0 に出て、`p/sub` は深さ 0 に出ない | I1 |
| `showGitignoredFiles = false` でプロジェクト `ignored` が `entries` から除外されている | `flatProjectRows` は `ignored` を含めず、残るプロジェクトだけを出す | I1 |
| `config.flatProjects` が `null`、`[]`、`{}`、`{ "/w": "yes", "/x": false }` の各値、または `{ "/w": "yes", "/x": false, "/y": true }` | 前者は `{}`、後者は `{ "/y": true }` に正規化され、未登録キー、`/w`、`/x` は通常表示になる | I6 |
| ワークスペース `/a` だけをオンにして `/b` へ切り替え、再起動後に `/a` へ戻す | `/b` は通常表示、`/a` は平滑化表示のまま復元される | I6 |
| 平滑化表示中に `folder:up` / `folder:down` のメニューを生成する | どちらの項目も含まれない | I7 |
| 通常表示から平滑化表示へ切り替え、さらに通常表示へ戻す | `state.expanded`、`state.selected`、`config.projectOrder` が元のまま保たれ、焦点が消えたときだけ先頭行へ移る | I7 |
| 平滑化表示中に `a/p1` を `b/p2` へドロップする | プロジェクト入れ子禁止で拒まれる | I1, I7 |
| 平滑化表示中に `a/p1` をツリーの空白へドロップする | ワークスペースのルート直下 `p1` への移動になる | I1, I7 |

## 受けいれ条件

- A1: ファイルツリーのツールバーのボタン（`data-act="toggle-flat-projects"`）およびコマンドパレットの `tree.toggleFlatProjects` で、通常表示と平滑化表示をディスクの再走査なしに切り替えられる（自動テスト）。
- A2: 平滑化表示をオンにしたワークスペースはアプリ再起動後も平滑化表示で開き、別のワークスペースの表示モードには影響しない（自動テスト）。
- A3: 平滑化表示中にプロジェクトを展開し、ファイルを開く、右クリックメニューを使う、`Shift` または `Cmd` で範囲選択する、ドラッグ移動の禁止境界を判定する、矢印キーなどのキーボード操作で移動する操作が動作する（自動テスト）。
- A4: `golem/samples` をワークスペースとして開き、平滑化表示へ切り替えると 22 個のプロジェクトが相対パス順に深さ 0 に並び、`math/category` に `math`、`papers/honorifics` に `papers`、`vertical/play` に `vertical` など非直下のプロジェクトへ親の相対パスが添えられ、各プロジェクトを展開して原稿を開け、通常表示へ戻すと `math/`、`papers/`、`vertical/`、`surface-study/`、`README.md` などが再び階層どおりに表示される（手動確認）。

## テスト設計

自動テストは `CONTRIBUTING.md` の規約に従い、テスト名の先頭に `ADR 0309 I<番号>: ` または `ADR 0309 A<番号>: ` を付ける。

- `app/workspace.test.ts`:
  - `ADR 0309 I1, I2, I3: flatProjectRows lists visible non-nested projects in relative-path order with parentRel`（空、非プロジェクトのみ、直下 1 件、入れ子 `manifest.toml`、同名 `book` / `a/book` / `b/book`、`.gitignore` 除外後、`showHiddenFiles` 反映後の各ケースを検証する）
  - `ADR 0309 I4: flatProjectRows expands a project identically to treeRows`（`chapters` 順、`plot.csv`、サブフォルダ展開、`build/` 表示の維持を検証する）
  - `ADR 0309 I5: flatProjectRows matches workspaceRows for a root project`
- `app/config.test.ts`:
  - `ADR 0309 I6: normalize validates flatProjects and setFlatProjects drops false keys`（`null`、配列、非真偽値、`false`、`true`、未登録キーの往復を検証する）
- `app/ui/tree.test.ts`:
  - `ADR 0309 I7, A1, A2: toggle-flat-projects switches views per workspace without reloading or clearing state`（ボタンの `aria-pressed` と `.on` クラス、`reloadTree` 未呼び出し、`state.expanded` と `state.selected` と `config.projectOrder` の維持、ワークスペース切り替え時の独立性、`folder:up` / `folder:down` の非表示、0 プロジェクト時の空状態メッセージ、焦点の `rovingFocus` 移動、`tree.toggleFlatProjects` コマンド登録を検証する）
  - `ADR 0309 A3: flattened rows keep absolute data paths, keyboard navigation, and drag boundary checks`（`data-dir`、`data-file`、`aria-label`、`navRows` + `navigate`、`Shift`/`Cmd` 選択、`treeDrop` によるプロジェクト入れ子拒否と空白ドロップのルート行き先を検証する）
- 手動確認（`A4`）:
  - 実装後に Aleph で `golem/samples` をワークスペースとして開く。
  - ツールバーの平滑化表示ボタンを押し、直下 8 件と `math/` 7 件、`papers/` 4 件、`vertical/` 3 件の計 22 プロジェクトが相対パス順に深さ 0 に並ぶこと、`emet-book/` 配下 12 件と `monet-catalog/` 配下 2 件は独立行にならないこと、`math/category` 等に `math` の補足ラベルが付くこと、各行の Git 設定ボタンが右端に収まることを確かめる。
  - `math/category` を展開してファイルを開き、右クリックメニューに「一つ上へ」「一つ下へ」が無いこと、`ArrowUp`、`ArrowDown`、`ArrowLeft`、`ArrowRight` で移動できること、ドラッグで他プロジェクトへ重ねると不可の印が出ることを確かめる。
  - Aleph を終了して再起動し、`golem/samples` が平滑化表示のまま開くこと、別のワークスペースは通常表示のままであること、もう一度ボタンを押すと通常表示に戻り `surface-study/` や `README.md` と保存済みの `projectOrder` が戻ることを確かめる。
  - 確認結果の記録まで完了した時点でステータスを `accepted` に移す（[ADR 0212](0212-complete-manual-acceptance-procedures-and-section-shapes.md)）。

## トレードオフ

既存の `projectsIn` と `collectProjects` を再利用する設計は、`src-tauri/src/fsops.rs` と `app/tree-move.ts` と `projectOf` の単一所属の前提を壊さずに最小の変更で平滑化表示を実現できる。
その代わり、`golem/samples` の `emet-book/` 配下 12 件や `monet-catalog/` 配下 2 件のようなプロジェクト内の `manifest.toml` は平滑化表示でも独立したプロジェクト行にならない。

平滑化表示で非プロジェクトのファイルとフォルダを隠す設計は、プロジェクト一覧の視認性を高め、疑似セクション行に伴うキーボード操作やドラッグ処理の複雑化を避けられる。
その代わり、`golem/samples/README.md` や `surface-study/` をツリーから開くときは通常表示へ戻す必要がある（クイックオープンと検索は平滑化表示中も使える）。

並び順を相対パスの固定順にして `folder:up` と `folder:down` を隠す設計は、異なる親に属するプロジェクト間での不自然な飛び越しや `projectOrder` の意味の曖昧化を防げる。
その代わり、任意の順で並べ替えたい場合は通常表示に戻って同じ親ごとに並べ替える必要がある。

## 参考文献

- [ADR 0004: ワークスペースとプロジェクト](0004-workspaces-and-projects.md)
- [ADR 0015: 診断と検索](0015-diagnostics-and-search.md)
- [ADR 0020: ツリーのプロジェクトの行を高くして目立たせる](0020-project-rows-in-the-tree.md)
- [ADR 0022: ⌘P でシートを名前から開く](0022-quick-open.md)
- [ADR 0027: Markdown のシートのウィキリンク](0027-wikilinks-in-markdown.md)
- [ADR 0033: シートとフォルダをゴミ箱に移し、戻す](0033-trash.md)
- [ADR 0067: ファイルツリーに実際の階層を表示し、表示対象を設定で選ぶ](0067-tree-visibility-and-directories.md)
- [ADR 0074: ファイルツリーでプロジェクトを並べ替える](0074-reorder-workspace-projects.md)
- [ADR 0100: ツリーのドラッグでシートとフォルダを移動する](0100-move-tree-files-and-folders.md)
- [ADR 0184: ファイルツリーをキーで操作し、フォントのファイルも出す](0184-keyboard-and-fonts-in-the-file-tree.md)
- [ADR 0186: 大きなワークスペースを開くとき、画面を先に描き、読み込みの印を出す](0186-open-large-workspaces-without-waiting.md)
- [ADR 0212: 手の受けいれ条件の手順と ADR の節の形を補い、確かめ残しを終える](0212-complete-manual-acceptance-procedures-and-section-shapes.md)
- [src-tauri/src/fsops.rs（プロジェクト判定と並び順）](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/fsops.rs#L78-L148)
- [src-tauri/src/guard.rs（設定のマージ規則）](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/src-tauri/src/guard.rs#L684-L718)
- [app/workspace.ts（プロジェクト検出と行生成）](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/app/workspace.ts#L23-L144)
- [app/ui/tree.ts（ツリー描画、操作欄、メニュー）](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/app/ui/tree.ts#L162-L283)
- [app/config.ts（設定の型と正規化）](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/app/config.ts#L15-L183)
- [app/dragout.ts（ドラッグ移動の判定）](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/app/dragout.ts#L47-L56)
- [app/tree-move.ts（移動境界の規則）](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/app/tree-move.ts#L11-L21)
- [app/style.css（アイコンボタンとプロジェクト行のスタイル）](https://github.com/tett23/aleph/blob/44b8c72d349ee6ba2bd1fde35491d586c4420e5c/app/style.css#L112-L339)
- [Golem samples（コミット `d35893e2ff520c782f04480745024a5acfca679`）](https://github.com/tett23/golem/tree/d35893e2ff520c782f04480745024a5acfca679/samples)
