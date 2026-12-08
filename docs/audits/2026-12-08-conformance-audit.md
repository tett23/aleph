# ADR 違反と予算違反の監査 (2026-12-08)

- 日付: 2026-12-08
- 読んだコミット: `9cd547b8ac7861ebb93b325cc0b2e1341831be50`
- 範囲: リポジトリ全体。ADR 違反は、機械的に確かめられる部分 (テストの名前の有無と形) を全 ADR で行い、実装と仕様書の照合は番号の大きい ADR から優先するよう頼んだ。時間の予算は、このマシンでは計測が当てにならないので、ローカルで計測しないよう頼んだ。
- 使ったモデル: Claude Code の `auditor` (Fable)
- 指定した推論の強さ: 指定なし
- `auditor` が報告した推論の強さ: 低 (low)
- 監査の前後で、作業ツリーは変わらなかった (監査に使った worktree で、`git status`、`HEAD`、`git stash list`、`git diff HEAD` の shasum、追跡していないファイルの shasum を比べた。無視されるビルド成果物は比べていない)。

以下は `auditor` が返した指摘を、変えずに貼ったものである。ADR の番号へのリンクだけを `adr-guard links --fix` で足した。

---


- 推論の強さ: low (指示者からの指定なし。auditor はこの設定で動いた)
- 読んだコミット: `git rev-parse HEAD` = `9cd547b8ac7861ebb93b325cc0b2e1341831be50` (detached worktree `/private/tmp/claude-501/s/020389780792/scratchpad/audit-1208`。以下のパスはこのルートからの相対パス)
- 範囲: リポジトリ全体。ADR 195 件 (`adr-guard list --status`: accepted 116、superseded 53、accepted-pending 21、superseded-pending 5)
- 動かしたコマンド: Bash 約 55 回。おもな結果は次のとおり。
  - `node --test $(find app scripts bench -name '*.test.ts' | sort)`: 1549 件中 1528 通過、21 失敗。失敗はすべて `scripts/bundle-tools.test.ts` で、`mktemp: mkdtemp failed on /var/folders/...: Operation not permitted` (sandbox)。
    worktree に `node_modules` が無いので、worktree の親ディレクトリに、メインの checkout の `node_modules` への symlink を一時的に置いて動かした (監査の後に消した。メインの checkout は同じ HEAD で、`package-lock.json` に差分なし)。
  - `cargo test --locked` (src-tauri、`CARGO_INCREMENTAL=0`、メインの `target` を APFS クローン): 411 通過、5 失敗、7 ignored。失敗 5 件は sandbox による (FSEvents を始められない 2 件、`NSPasteboard pasteboardWithUniqueName` が NULL、UNIX ソケットの `Operation not permitted`、スペルチェッカが空を返す)。
  - `RUSTUP_TOOLCHAIN=stable cargo test --manifest-path canvas-engine/Cargo.toml --locked`: 23 通過。`--features prototype prototype`: 13 通過。既定の toolchain (nightly 1.97) では `rust-version = "1.99"` で止まるので stable (1.100.1) で動かした。
  - `sh scripts/test-docs-only.sh`: `21 cases, 0 failures`。`sh scripts/test-check-translations.sh`: `all 17 cases passed`。
  - `adr-guard check-numbers`、`adr-guard links`: どちらも出力なし、終了コード 0。
  - `gh run list/view/download` (sandbox の TLS エラーのため sandbox の外で、読み取りだけ): 毎晩の計測 47720869133 の `budget-results` を読んだ。
  - 監査の後の `git status --porcelain=v1 --untracked-files=all` は 0 行、HEAD は同じ。`src-tauri/target` と `canvas-engine/target` (無視されるビルド成果物) だけが増えた。
- 機械的な確かめの母数: pending でない ADR の不変条件 425 件、受けいれ条件 211 件。不変条件のうち、決まりの形の名前のテストがあり、動かして通ったものは 370 件。

## 指摘

### 高

なし。失敗したテストはすべて sandbox によるもので、予算は直近の計測で三つとも満たしている。

### 中

**1. ADR 違反: 状態が accepted / superseded なのに、手の受けいれ条件が確かめ残しになっている**
- 根拠: `docs/roadmap.md:49` ([ADR 0081](../adr/0081-assistant-with-local-llm-and-connectors.md) A2、A4、A5)、`:50` ([ADR 0089](../adr/0089-revoke-connector-approval.md) A1)、`:62` ([ADR 0109](../adr/0109-cut-and-paste-in-the-tree.md) A1〜A7)、`:65` ([ADR 0173](../adr/0173-trash-shared-assets-from-the-library.md) A1、A2)。`docs/roadmap.md:5` は、この節を「ADR が求める手の確かめが残っている項目」と定める。
- 問題: 同じ節のほかの 13 項目の ADR は `accepted-pending` / `superseded-pending` のままである。この 4 つの ADR だけ、受けいれ条件を確かめ終えていないのに実装済みの状態になっている。

**2. ADR 違反: accepted の ADR の不変条件に、番号を名前に持つテストが無い (テスト設計は自動のテストで確かめると書く)**
- [ADR 0137](../adr/0137-detach-the-library-window.md) I3 (`docs/adr/0137-*.md:44`、テスト設計 `:62`「IPC のテストで…（I3）」): `ADR 0137` を名前に持つテストは `app/library-window-state.test.ts:7,21,46,58` の I1、I2、I4 だけである。
- [ADR 0148](../adr/0148-lighten-editor-code-blocks.md) I1、I2、I3 (`docs/adr/0148-*.md:30-32`、テスト設計 `:46-48`): `0148` を含むテストの名前は、`app`、`src-tauri/src`、`canvas-engine/src`、`scripts` に一つも無い。
- [ADR 0161](../adr/0161-refine-shared-library-layout.md) I2、I3 (`docs/adr/0161-*.md:18-19`): テストなし。テスト設計 (`:32`) は「WebKit で…確かめる」とだけ書き、番号を添えていない。
- [ADR 0131](../adr/0131-use-group-ruby-for-multi-character-selection.md) I1、I2 (`docs/adr/0131-*.md:49-50`): テスト設計 (`:64`) が指すテストは `app/context-menu.test.ts` と `app/format.test.ts` (`ADR 0191 I1`) で、どちらの名前にも [ADR 0131](../adr/0131-use-group-ruby-for-multi-character-selection.md) の番号が無い。
- 確かめ: 実際に動いたテストの名前と、ソースのテストの名前を、ADR と番号で引いた。名前に番号の無いテストが同じ性質を確かめているかは未確認。

**3. ADR 違反: superseded の ADR で、replace を受けていない不変条件に、番号を名前に持つテストが無い**
- [ADR 0169](../adr/0169-organize-the-font-specimen-and-expose-type-controls.md) I1、I2、I4 (`docs/adr/0169-*.md:64,65,67`)。`docs/adr/0198-*.md:23` が「I1 から I4 は、そのまま残る」と書く。I3 は確かめのページ `app/fixtures/catalog-specimen.ts:325` だけにある。
- [ADR 0096](../adr/0096-word-diff-display.md) I2、I3 (`docs/adr/0096-*.md:61-62`)。replace を受けたのは「CLI による取得方法と I1 の比較元」だけである。`ADR 0096` のテストは `app/diff-tab.test.ts:343,351` の I4 だけ。
- [ADR 0136](../adr/0136-manage-resources-across-workspaces.md) I2、I5、I7 (`docs/adr/0136-*.md:88,91,93`)。[ADR 0138](../adr/0138-add-golem-wasm-from-the-library.md) の変更は supplement である。
- [ADR 0121](../adr/0121-preload-golem-manual-for-local-assistant.md) I4 (`docs/adr/0121-*.md:81`)、[ADR 0126](../adr/0126-canvas-editor-dev-trial.md) I1〜I3 (`docs/adr/0126-*.md:29-31`)。どちらもテスト設計に番号の言及も無い。
- [ADR 0125](../adr/0125-preview-project-fonts.md) I2〜I4 (`:68-70`)、[ADR 0133](../adr/0133-switch-editor-renderers-in-development-settings.md) I2 (`:26`)。この二つは、replace を受けた部分 (0127、0139) に不変条件が含まれるかを読み切っていない (未確認)。

**4. ADR 違反: 不変条件と自動の受けいれ条件を確かめるテストが、CI でも `cargo test` でも動かない**
- `#[ignore]` のテスト: [ADR 0105](../adr/0105-use-libgit2-without-git-executable.md) I6、I7、A3 の `src-tauri/src/git/remote/transport_tests.rs:107,182` と `adr0105_i6_https_untrusted_certificate`。[ADR 0101](../adr/0101-initialize-workspace-root-as-golem-project.md) I1、I3 の `project_init::tests::adr0101_i1_bundled_golem_…`、`adr0101_i3_malformed_generated_manifest_…`。
  出力: `... ignored, requires the loopback HTTPS fixture with a trusted certificate`、`... ignored, ALEPH_TEST_GOLEM must name the bundled Golem executable`。
  `.github/workflows/*.yml` に `--ignored`、`ALEPH_TEST_GOLEM`、`git-transport-fixtures` は無い (grep で 0 件)。[ADR 0105](../adr/0105-use-libgit2-without-git-executable.md) A3 を名前に持つテストは、この ignored の 2 件だけである。
- ブラウザの確かめのページだけにある番号: [ADR 0164](../adr/0164-refine-the-catalog-font-specimen-panel.md) I1、I2 と [ADR 0180](../adr/0180-preview-imported-fonts.md) I1 と [ADR 0181](../adr/0181-select-font-search-sources.md) I2 (`app/fixtures/catalog-specimen.ts:78,97,157,239` など)、[ADR 0183](../adr/0183-steady-canvas-editor-display.md) I1〜I4 (`app/fixtures/canvas-steady.ts:55,61,117,119`)、[ADR 0188](../adr/0188-keep-the-toolbar-clear-of-window-buttons.md) I1 (`app/fixtures/window-buttons.ts:24,29`)。
  `.github/workflows/ci.yml` に `fixtures` や `check-*-webkit` は無い (grep で 0 件)。
- 問題: 番号を持つテストはあるが、通るかを機械で確かめる場が無い。この監査でも動かせていない (未確認)。

**5. ADR 違反: 手の受けいれ条件に、番号の付いた確かめの手順が無い**
- [ADR 0154](../adr/0154-manage-shared-fonts-with-ktav.md) A2 (`docs/adr/0154-*.md:40`)、[ADR 0155](../adr/0155-compose-fonts-from-the-library.md) A1、A2 (`:35-36`)、[ADR 0161](../adr/0161-refine-shared-library-layout.md) A1、A2 (`:29-30`)、[ADR 0162](../adr/0162-preview-fonts-from-the-catalog.md) A1 (`:25`)、[ADR 0172](../adr/0172-report-library-import-failures-in-a-toast.md) A1 (`:37`)。
- どれもテスト設計は一、二文で、A の番号を添えていない (例: 0155 のテスト設計「一時領域と rc1 で生成し、フォント、出典情報、ライセンス文書を照合する。」)。`docs/audits/` に、これらの ADR の手の確かめの記録は無い。

### 低

**6. ADR 違反: 不変条件を手の確かめに回していて、自動のテストが無い (ADR のテスト設計のとおり)**
- [ADR 0080](../adr/0080-skip-app-checks-for-docs-only-changes.md) I3、I4 (`:100-101`、テスト設計 `:131`「自動のテストにできないので、A1 から A3 で手で確かめる」)、[ADR 0135](../adr/0135-reload-the-main-window.md) I4 (`:68`、テスト設計 `:93`)、[ADR 0139](../adr/0139-offer-canvas-editor-in-production.md) I1 (`:36`、`:54`)、[ADR 0141](../adr/0141-size-settings-selects.md) I1、I2 (`:24-25`、`:38`)、[ADR 0142](../adr/0142-align-horizontal-canvas-editor.md) I3 (`:25`、`:43`)。
- 問題: 決まりは、不変条件ごとに番号を名前に持つテストを求める。

**7. ADR 違反: [ADR 0065](../adr/0065-tree-create-and-convert.md)〜0075 の不変条件の番号が `I1` の形でなく、テストの名前も決まりの形でない**
- `docs/adr/0065-*.md:26`、`0066:34`、`0067:30`、`0069:26`、`0070:34`、`0072:41`、`0073:84`、`0074:33`、`0075:28` は、不変条件を `1.`、`2.` で番号付けしている (accepted は 0066、0069、0074、0075)。
- テストの名前は `ADR 0073 invariant 2: …` の形が 49 件 (0065: 3、0066: 7、0067: 6、0069: 3、0070: 6、0073: 20、0074: 4。例 `app/keymap.test.ts:210`、`app/ui/tree.test.ts:7`)。
- [ADR 0072](../adr/0072-refresh-pages-on-explicit-save.md) は `0072 conditions 1, 3, 4 and 5: …` の形 (`app/preview/page-saves.test.ts:10,20,37`)。[ADR 0075](../adr/0075-file-character-count.md) は、テストだけが `ADR 0075 I1` を使う (`app/count.test.ts:72`)。
- 決まりの「今ある ADR とテストの書き換え」が、この範囲で済んでいない。

**8. ADR 違反: テストの名前に、モノレポでないのに `Aleph ADR` の修飾子がある (28 件)**
- 例: `app/library-view-model.test.ts:10,18,25,34,46,56,63,74`、`app/library-trash.test.ts:19-59`、`app/dropin.test.ts:6,22,26`、`app/editor/sizing.test.ts:9,18`、`app/ui/tree-library-copy.test.ts:5,15,31`、`app/tools.test.ts:59`、`scripts/bundle-tools.test.ts:116`。
- この形の名前でしか確かめていない番号: [ADR 0149](../adr/0149-manage-image-assets-in-the-library.md) I3、0160 I1、0161 I1、0165 I1、I3、0172 I1、I2、0163 A1、0168 A1。

**9. ADR 違反: 番号の区切りや位置が決まりの形でないテストの名前**
- `app/proofread.test.ts:30` `ADR 0123 I1/ADR 0123 I2: …` (同じ ADR は `I1, I2`)。
- `app/tools.test.ts:12` `ADR 0153 A1, I1; Aleph ADR 0160 I2: …` (区切りは `, `)。[ADR 0153](../adr/0153-add-ktav-to-tool-settings.md) A1、I1 はこの名前でしか確かめていない。
- `scripts/bundle-tools.test.ts:111` `ADR 0157 I1, Aleph ADR 0160 I1: …`。
- `app/fixtures/canvas-gutter.ts:59,65,83,91,99,106` `ADR 0195 I1 (${name}): …` (番号と `: ` のあいだに語がある)。[ADR 0195](../adr/0195-draw-the-canvas-gutter-in-the-canvas.md) A1、A2 はこの形だけ。
- `bench/assistant/lib/judge.test.ts:8-62`、`summary.test.ts:30-84` `ADR 0081 judging: …`、`ADR 0081 regressions: …` (18 件。`judge.test.ts:24` は番号が末尾の `(I1)`)。
- `app/ui/tree.test.ts:153` は [ADR 0163](../adr/0163-copy-tree-assets-to-the-shared-library.md) A1 をアサーションの文にだけ書く。

**10. ADR 違反: 置き換えられた不変条件のテストの名前を、変えた側の ADR の番号に付け直していない**
- `app/library-ktav.test.ts:108` `ADR 0169 I5: Bold and Italic come only from real faces of the same family and edition`、`app/fixtures/catalog-specimen.ts:331` `ADR 0169 I5: a style without a real face cannot be chosen`。
- [ADR 0169](../adr/0169-organize-the-font-specimen-and-expose-type-controls.md) I5 は [ADR 0198](../adr/0198-list-font-features-and-axes-with-ktav-inspect.md) が置き換えた (`docs/adr/0198-*.md:20`)。[ADR 0198](../adr/0198-list-font-features-and-axes-with-ktav-inspect.md) I5 (`:228`) は、実際のフェイスが無いスタイルを軸で選べるとする。
- 確かめのページの検査の文は、[ADR 0198](../adr/0198-list-font-features-and-axes-with-ktav-inspect.md) I5 と逆の性質を言っている。ページは動かしていないので、検査の中身が今の実装で通るかは未確認。

**11. ADR 違反: ADR を名前に持つが、番号を持たないテストが 111 件ある**
- 文字列の名前 `ADR NNNN: …` が 74 件 (0081: 36、0182: 4、0184: 4、0191: 4、0197: 4、0199: 3 など。例 `app/editor/canvas-trial/editing-keys.test.ts:29,40,55`)。
- 識別子の名前 `adrNNNN_…` が 37 件 (0081: 13、0070: 6、0182: 4、0185: 3、0192: 3 など。例 `canvas-engine/src/tests.rs:352-375`、`src-tauri/src/assistant.rs:84`)。
- どの番号を確かめるテストかが名前から決まらない。不変条件でない性質のテストなら違反ではないが、個々には読んでいない (未確認)。

**12. ADR 違反: ADR の節の形**
- [ADR 0161](../adr/0161-refine-shared-library-layout.md)、[0162](../adr/0162-preview-fonts-from-the-catalog.md)、[0163](../adr/0163-copy-tree-assets-to-the-shared-library.md)、[0168](../adr/0168-import-font-batches-and-zip.md) は、「受けいれ条件」と「テスト設計」を一つの節「受けいれ条件とテスト設計」にしている (`docs/adr/0161-*.md:27` など)。
- [ADR 0125](../adr/0125-preview-project-fonts.md) の不変条件の節 (`:65-70`) に、境界の入力の表が無い。0077 以降でこの表を欠くのは、この 1 件だけだった。

**13. ADR 違反 (文書): ロードマップに、採択して実装した項目が残っている**
- `docs/roadmap.md:21-33` 「⌘R とメニューからの画面の再読み込み」は、「決めること」を並べたままである。
- [ADR 0135](../adr/0135-reload-the-main-window.md) は accepted で、`docs/specifications.md:211` に今の振る舞いとして書かれ、`src-tauri/src/reload_menu.rs` に実装がある。`docs/roadmap.md:4` は「採択したらここから消して」と定める。

**14. ADR 違反 (文書): 仕様書に [ADR 0131](../adr/0131-use-group-ruby-for-multi-character-selection.md) (accepted) へのリンクが無い**
- `docs/specifications.md` の `adr/NNNN-` のリンクを全 ADR と突き合わせた。リンクが無いのは 0131 と、pending の 0124、0170、0193 だけである。
- [ADR 0131](../adr/0131-use-group-ruby-for-multi-character-selection.md) は振る舞いを変えず、不変条件だけを決めるので、仕様の中身の食い違いは無い。

**15. 予算違反 (一覧の形): 予算の一覧の「ADR」の列に、番号の無い ADR がある**
- `docs/budgets.md` の 3 行は `[ADR 0081](…) A7、[ADR 0086](…)` で、[ADR 0086](../adr/0086-qwen3-5-4b-as-provisional-default-model.md) に番号が無い。決まりの形は `ADR NNNN A1` である。
- 値を決めているのは `docs/adr/0086-*.md:115-117` の表で、不変条件 I5 (`:147`) がその表と一覧の一致を定める。

## 問題が見つからなかった項目

- 予算の値: `docs/budgets.md` の 320000、200000、5300 は `docs/adr/0086-*.md:115-117` と一致。`bench/assistant/sources.json` の `budget` は `qwen3.5-4b`、4096 で I5 と一致。`ADR 0086 I5` のテスト (`bench/assistant/lib/set.test.ts:152`) は通過。
- 予算の計測: 毎晩の計測 47720869133 (2026-12-07、コミット `c06717e`) の `budget-results` は、起動からの答え 218684 ms (<= 320000)、答え 137125 ms (<= 200000)、メモリ 4270 MB (<= 5300)。三つとも満たす。
- [ADR 0202](../adr/0202-pick-a-toolbar-candidate-on-mousedown.md): `pickOf` (`app/toolbar-menus.ts:41-44`)、`mousedown` の処理 (`app/toolbar-settings.ts:175-180`)、`click` の分岐が残ること (`:109-115`)、候補の行に `tabindex` が無いこと (`:46`)、境界の表の 8 行のテスト (`app/toolbar-menus.test.ts:246-276`、通過)、仕様書 `docs/specifications.md:602`、A1 と A2 の手順と記録 `docs/audits/2026-12-08-adr-0202-manual-checks.md` を確かめた。
- [ADR 0201](../adr/0201-bookmark-the-caret-line-in-the-canvas-editor.md): `caretLine`、`canBookmarkLine` (`app/bookmarks.ts:63-72`)、`bookmark.toggle` の `when` と `run` (`app/bookmarkpanel.ts:142,146`)、境界の表のテスト (`app/bookmarks.test.ts:52-79`、通過)、仕様書 `:408`、手の確かめの記録を確かめた。
- [ADR 0200](../adr/0200-count-the-toolbar-title-toward-the-item-limit.md): 仕様書 `:617` が手順 5 と一致。`ADR 0200 I1, I2`、`I1, I3` のテスト (`app/toolbar-menus.test.ts:48,57`) は通過。
- [ADR 0199](../adr/0199-customize-the-toolbar-and-context-menus.md) (抜き取り): 組み込みの ID 七つ、`LIMIT = 20` (`app/toolbar-menus.ts:9-20`)、タイトルの `min-width: 120px` (`app/style.css:166`)、⌥↑↓ (`app/toolbar-settings.ts:166`)、README の記述 (`README.md:180`、`README.ja.md:194`) を確かめた。A2 の確かめは、記録 `2026-12-08-adr-0198-0201-manual-checks.md` と `-0198-0199-manual-checks-2.md` で通っている。
- [ADR 0198](../adr/0198-list-font-features-and-axes-with-ktav-inspect.md) (抜き取り): 「機能や可変軸の指定を保存しない」に反する保存の処理は `app/library-ktav-type-controls.ts` に無い。
- 0077 以降の ADR は、不変条件と受けいれ条件の番号がすべて `I`、`A` の連番で、ほかの文字の番号は無い。
- [ADR 0109](../adr/0109-cut-and-paste-in-the-tree.md) I3、I4、I7 は、動いたテストの名前 (`ADR 0109 I3, I4: pasting with …`) で確かめられている。
- ADR の番号の重複とリンク: `adr-guard check-numbers`、`adr-guard links` とも問題なし。
- 仕様書の ADR の表記: リンクの無い `ADR NNNN` は `docs/specifications.md:1359,1689` の 2 件で、どちらもコードの印 `// ADR 0189: not an error text` の引用である。

## 未実装 (違反に数えない)

accepted-pending 21 件: 0092、0093、0095、0098、0100、0102、0103、0104、0110、0111、0114、0115、0116、0117、0119、0124、0170、0189、0192、0193、0194。
superseded-pending 5 件: 0091、0097、0112、0129、0175。

- `docs/roadmap.md:51-64` に手の確かめの残りとして載っているもの: 0091、0092、0093、0095、0097、0098、0100、0102、0103、0104、0110、0111、0112。どれも、不変条件の番号を名前に持つテストがすべてある。
- ロードマップに載っていないもの: 0114、0115、0116、0117、0119、0124、0129、0170、0175、0189、0192、0193、0194。
- 番号を名前に持つテストが一つも無いもの: 0124 (I 2 件)、0170 (I 5 件)、0193 (I 4 件)。仕様書へのリンクも無い。
- 不変条件の一部にだけテストがあるもの: 0114 (4/5)、0115 (6/7)、0116 (3/4)、0117 (3/5)、0119 (4/5)、0175 (4/5)。

## 未確認

- `scripts/bundle-tools.test.ts` の 21 件 ([ADR 0121](../adr/0121-preload-golem-manual-for-local-assistant.md) I6、0157 I1、I2、0160 I1、0154、0081 の同梱のテストを含む)。sandbox で `mktemp` が `/var/folders` に書けず失敗した。
- Rust の 5 件: `fsevents::tests::adr0108_i1_…` と FSEvents のもう 1 件、`handout::mac::adr0114_i5_…`、`llama::tests::a_call_over_the_unix_socket_…`、`spell::tests::misspelled_words_…`。sandbox による失敗で、通るかは確かめていない。
- `#[ignore]` の 7 件 (指摘 4 の 5 件と、`assistant_trial::measure_local_assistant_trial`、`llama::smoke::…`)。
- ブラウザの確かめのページ `app/fixtures/*.ts`、`app/ed/fixtures/selection-decoration.ts` の検査 (名前に ADR を持つものが約 140 件)。WebKit が要るので動かしていない。
- HEAD での予算の値。直近の計測はコミット `c06717e` のもので、そこから HEAD までに `src-tauri` と `tools.versions` を含む 40 ファイルが変わっている (`git diff --stat c06717e HEAD -- bench src-tauri tools.versions docs/budgets.md`)。時間の予算はローカルで計測していない。`docs/benchmarks/` に、ランナーで測った三つの予算の値の記録は無い。
- 予算違反の issue #131、#132 は OPEN のまま。#131 の最後のコメントは「満たしました (<= 320000)」。#132 の今の状態は読んでいない。
- 実装と仕様書の照合の範囲。深く読んだのは [ADR 0200](../adr/0200-count-the-toolbar-title-toward-the-item-limit.md)、[0201](../adr/0201-bookmark-the-caret-line-in-the-canvas-editor.md)、[0202](../adr/0202-pick-a-toolbar-candidate-on-mousedown.md)、抜き取りは 0198、0199。[ADR 0002](../adr/0002-purpose-scope-and-name.md)〜0197 の「実装すること」「実装しないこと」と、実装、仕様書、README の照合は読み残した。0180〜0198 の「実装すること」に README を直す指示が無いことだけ確かめた。
- 手の受けいれ条件の手順の有無は、テスト設計に番号 (範囲の書き方 `A1〜A3` を含む) が現れるかで機械的に見た。手順の中身が受けいれ条件を確かめるのに足りるかは読んでいない。
- 指摘 2、3 で、番号の無いテストが同じ性質を確かめているか。
- `npx tsc --noEmit`、`cargo clippy`、`cargo fmt --check`、`npm run build` は動かしていない (`npm run build` は既定の toolchain が nightly 1.97 のため `scripts/build-canvas.sh` で止まった。`dist/` 無しでも src-tauri の `cargo test` はビルドできた)。
