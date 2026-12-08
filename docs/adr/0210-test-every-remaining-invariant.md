# ADR 0210: テストの無い不変条件にテストを足す

Status: accepted-pending

## 文脈

Aleph の ADR は、不変条件ごとに、その番号を名前に持つテストを置く決まりである ([ADR 0209](0209-name-invariants-and-tests-by-the-shared-rule.md))。
効力のある不変条件は、`accepted` の ADR の不変条件と、`superseded` の ADR のうち `replace` の変更を受けていない不変条件である。

2026-12-08 の ADR 違反の監査 ([docs/audits/2026-12-08-conformance-audit.md](../audits/2026-12-08-conformance-audit.md)) は、効力のある不変条件のうち、番号を名前に持つテストが無いものを挙げた (指摘 2、3、6)。
その中には、同じ性質を別の ADR の番号の名前で確かめているものと、どのテストも確かめていないものが混ざる。
手の確かめに回した不変条件 (指摘 6) も、ADR のテスト設計がそう書いたものだが、決まりはテストを求める。

この ADR は、不変条件ごとに、既にあるテストに番号を足すか、新しいテストを書くかを決める。

## 調査した事項

確かめたのは、コミット [626bca1](https://github.com/tett23/aleph/tree/626bca1) である。
各行の「今あるもの」は、サブエージェント (Sonnet) が `file:line` を添えて返したものから、この ADR の判断に使う行を `sed -n` で読み直して確かめた。
読み直したのは、[app/font-specimen-canvas.test.ts:64-69](https://github.com/tett23/aleph/blob/626bca1/app/font-specimen-canvas.test.ts#L64-L69)、[src-tauri/src/lib.rs:2765-2771](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/lib.rs#L2765-L2771)、[app/editor/canvas-trial/view.ts:104-112](https://github.com/tett23/aleph/blob/626bca1/app/editor/canvas-trial/view.ts#L104-L112) である。
そのほかの行の「今あるもの」は、読み直していない (未確認)。

| 不変条件 | 中身 | 今あるもの |
| --- | --- | --- |
| [ADR 0137](0137-detach-the-library-window.md) I3 | 独立ウィンドウからのコピーは、タブと同じ対象、確認、権限の条件で判定される | `library_window` ([src-tauri/src/lib.rs:296-301](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/lib.rs#L296-L301)) が `main` と `library` を同じに通す。判定は `WebviewWindow` を取るので、今は cargo test で呼べない |
| [ADR 0148](0148-lighten-editor-code-blocks.md) I1、I2 | コードブロックの中身だけをコードブロック用のフォントで描く | [app/ed/lang.test.ts:20](https://github.com/tett23/aleph/blob/626bca1/app/ed/lang.test.ts#L20)、`:34` が `t-code-block` と `t-meta`、`t-code` を区別する。Emet に `t-code-block` が付かないことのテストは無い |
| [ADR 0148](0148-lighten-editor-code-blocks.md) I3 | Canvas の初回の描画はフォントを待たず、読み込んだ後に描き直す | [app/editor/canvas-trial/text-runs.test.ts:5](https://github.com/tett23/aleph/blob/626bca1/app/editor/canvas-trial/text-runs.test.ts#L5) が字幅のキャッシュの破棄を確かめる |
| [ADR 0161](0161-refine-shared-library-layout.md) I2、I3 | スクロールしてもヘッダーからフォルダを選べる。同じまとまりのセレクトと単行入力の高さがそろう | テストも確かめのページも無い |
| [ADR 0131](0131-use-group-ruby-for-multi-character-selection.md) I1 | 右クリックのルビは、選択の始まりと終わりを一つの `range` で LSP に渡す | [app/context-menu.test.ts:65](https://github.com/tett23/aleph/blob/626bca1/app/context-menu.test.ts#L65) が `contextActionParams` の選択の全体を確かめる。Emet の例で、ルビでも二字以上でもない |
| [ADR 0131](0131-use-group-ruby-for-multi-character-selection.md) I2 | ツールバーのルビは、選んだ文字の全体を一つの親文字にする | [app/format.test.ts:22](https://github.com/tett23/aleph/blob/626bca1/app/format.test.ts#L22) (`ADR 0191 I1`) が `五月雨` を一つの `[ruby さみだれ: 五月雨]` にする |
| [ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md) I1、I2、I4 | 機能と軸の欄、描画の要求、軸の値の範囲 | [app/library-ktav-type-controls.test.ts:27](https://github.com/tett23/aleph/blob/626bca1/app/library-ktav-type-controls.test.ts#L27)、`:64`、`:71`、`:92` が `ADR 0198 I1`、`I2`、`I3` の名前で確かめる |
| [ADR 0096](0096-word-diff-display.md) I2 | 原稿の文字列は HTML の要素にも差分の制御の記号にもならない | [app/difftab/word-diff.test.ts:38](https://github.com/tett23/aleph/blob/626bca1/app/difftab/word-diff.test.ts#L38) (`ADR 0105 I5`) が markup の escape を確かめる |
| [ADR 0096](0096-word-diff-display.md) I3 | 追加と削除の行の数は、通常の行の差分の数に等しい | [app/diff-tab.test.ts:231](https://github.com/tett23/aleph/blob/626bca1/app/diff-tab.test.ts#L231)、`:294`、`:301` と [src-tauri/src/git/tests.rs:59](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/git/tests.rs#L59) (`ADR 0105 I5`) |
| [ADR 0136](0136-manage-resources-across-workspaces.md) I2、I5、I7 | 範囲の切り替えで編集中のものは変わらない。遅れた結果は混ざらない。見本文は同じ範囲だけに反映する | `createLibraryView` (`app/library-view.ts`) の中の閉包にあり、テストは無い |
| [ADR 0121](0121-preload-golem-manual-for-local-assistant.md) I4 | 外部のコネクタで完了する頼みのために、ローカルの先読みを始めない | [src-tauri/src/connectors.rs:691](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/connectors.rs#L691) (`ADR 0176 I1`) が、外部のコネクタの頼みでローカルのモデルを起動しないことを確かめる |
| [ADR 0126](0126-canvas-editor-dev-trial.md) I1 | Canvas エディタから保存した本文は、開いた試験原稿に反映する | [app/editor/canvas-trial/host.ts:553-559](https://github.com/tett23/aleph/blob/626bca1/app/editor/canvas-trial/host.ts#L553-L559) の `onChange` と `onSave`。テストは無い |
| [ADR 0126](0126-canvas-editor-dev-trial.md) I2 | 開発版の設定とキャッシュは、試験用のプロファイルの中に書く | [scripts/dev-canvas.sh:35-52](https://github.com/tett23/aleph/blob/626bca1/scripts/dev-canvas.sh#L35-L52) が `$ALEPH_CANVAS_PROFILE` の下を指定する。テストは無い |
| [ADR 0126](0126-canvas-editor-dev-trial.md) I3 | 折り返した行の行番号と装飾は、元の行の先頭に一度だけ出す | [app/fixtures/canvas-gutter.ts:59-65](https://github.com/tett23/aleph/blob/626bca1/app/fixtures/canvas-gutter.ts#L59-L65) (`ADR 0195 I1`) と [app/editor/canvas-trial/gutter-marks.test.ts:46](https://github.com/tett23/aleph/blob/626bca1/app/editor/canvas-trial/gutter-marks.test.ts#L46) |
| [ADR 0125](0125-preview-project-fonts.md) I3 | 読み込みエラーの行では、代わりのフォントの描画を見本として出さない | [app/font-specimen-canvas.test.ts:64](https://github.com/tett23/aleph/blob/626bca1/app/font-specimen-canvas.test.ts#L64) (`ADR 0159 I2`) が、失敗のときに `failed` の枠だけを出すことを確かめる |
| [ADR 0133](0133-switch-editor-renderers-in-development-settings.md) I2 | エディタを切り替えても、同じファイルの編集中の本文を引き継ぐ | [app/editor/panes.ts:442-455](https://github.com/tett23/aleph/blob/626bca1/app/editor/panes.ts#L442-L455) の `updateEditorRenderer`。テストは無い |
| [ADR 0080](0080-skip-app-checks-for-docs-only-changes.md) I3 | `adr` と `translations` は、変えたファイルによらず走る | `.github/workflows/ci.yml` の二つのジョブに `needs` と `if` が無い。テストは無い |
| [ADR 0080](0080-skip-app-checks-for-docs-only-changes.md) I4 | 変えたファイルの一覧を作れないとき、`changes` は「文書だけ」と出さない | `ci.yml` の `changes` の `run` の中の分岐。テストは無い |
| [ADR 0135](0135-reload-the-main-window.md) I4 | 再読み込みは、メインのほかのウィンドウを読み直さない | [src-tauri/src/lib.rs:2769](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/lib.rs#L2769) が `emit_to("main", …)` で宛先を `main` に限る。テストは無い |
| [ADR 0139](0139-offer-canvas-editor-in-production.md) I1 | 本番版のビルドに、Canvas の Wasm とエディタの切り替えが入る | CI の `npm run build` は Wasm を作るが、成果物に入ったかを確かめない |
| [ADR 0141](0141-size-settings-selects.md) I1、I2 | 設定のセレクトと数値入力の外側の高さは 24 CSS px、セレクトの幅は 120 CSS px 以上 | [app/style.css:387-399](https://github.com/tett23/aleph/blob/626bca1/app/style.css#L387-L399)。テストは無い |
| [ADR 0142](0142-align-horizontal-canvas-editor.md) I3 | 横書きの折り返しの幅は、左の余白を引いた表示の幅と設定の行長に収まる | [app/editor/sizing.ts:8-9](https://github.com/tett23/aleph/blob/626bca1/app/editor/sizing.ts#L8-L9) の `inlineLimit` と、`view.ts:104-112` の `size - 88 - inset`。`sizing.ts` だけ [app/editor/sizing.test.ts:18](https://github.com/tett23/aleph/blob/626bca1/app/editor/sizing.test.ts#L18) がある |

[ADR 0125](0125-preview-project-fonts.md) I2 と I4 は、監査が挙げたが、この表に入れない。
[ADR 0125](0125-preview-project-fonts.md) のステータスは、「見本文の反映先とプロジェクト切り替え時の初期化」と「フォント見本の描画先と読み込み時期」の二つの部分を [ADR 0127](0127-font-specimen-editor-tabs.md) で置き換えたと記録している。
I2 (表示中の行は同じ見本文を使う) と I4 (閉じ直しと切り替えをまたいで前の結果が混ざらない) は、この二つの部分の性質なので、効力のある不変条件に数えない。
同じ性質は [ADR 0127](0127-font-specimen-editor-tabs.md) I2、I3 のテストが確かめている ([app/font-tabs.test.ts:19](https://github.com/tett23/aleph/blob/626bca1/app/font-tabs.test.ts#L19)、[:35](https://github.com/tett23/aleph/blob/626bca1/app/font-tabs.test.ts#L35))。
表の不変条件の番号は、全部で 29 である。

## 実装すること

### 既にあるテストに番号を足す

同じ性質を別の番号の名前で確かめているテストは、名前に番号を足す。
名前の形は `ADR 0198 I1, ADR 0169 I1: …` のように二つの ADR をつなぐ ([ADR 0209](0209-name-invariants-and-tests-by-the-shared-rule.md) の決まり)。
足すのは次の不変条件である。

- [ADR 0148](0148-lighten-editor-code-blocks.md) I3 を、[app/editor/canvas-trial/text-runs.test.ts:5](https://github.com/tett23/aleph/blob/626bca1/app/editor/canvas-trial/text-runs.test.ts#L5) に。
- [ADR 0131](0131-use-group-ruby-for-multi-character-selection.md) I2 を、[app/format.test.ts:22](https://github.com/tett23/aleph/blob/626bca1/app/format.test.ts#L22) に。
- [ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md) I1、I2、I4 を、`app/library-ktav-type-controls.test.ts` の同じ性質のテストに。
- [ADR 0096](0096-word-diff-display.md) I2 を [app/difftab/word-diff.test.ts:38](https://github.com/tett23/aleph/blob/626bca1/app/difftab/word-diff.test.ts#L38) に、[ADR 0096](0096-word-diff-display.md) I3 を [app/diff-tab.test.ts:231](https://github.com/tett23/aleph/blob/626bca1/app/diff-tab.test.ts#L231)、`:294`、`:301` に。
- [ADR 0125](0125-preview-project-fonts.md) I3 を [app/font-specimen-canvas.test.ts:64](https://github.com/tett23/aleph/blob/626bca1/app/font-specimen-canvas.test.ts#L64) に。

番号を足す前に、テストの中身が不変条件の全体を確かめているかを読む。
一部しか確かめていないときは、番号を足さずに、下の新しいテストを書く。

### 新しいテストを書く

次の不変条件には、新しいテストを書く。
テストを書くために、判定を純関数に切り出す。

- [ADR 0137](0137-detach-the-library-window.md) I3: `library_window` の判定を、ウィンドウの名前の文字列を取る関数に切り出す。`library` と `main` の名前で、コピーの許否、コピーの対象の範囲の検査、上書きの確認の条件が同じになることを Rust のテストで確かめる。
- [ADR 0148](0148-lighten-editor-code-blocks.md) I1、I2: Emet、行内のコード、フェンスの記号、本文に `t-code-block` が付かず、コードブロックの中身にだけ付くことを `app/ed/lang.test.ts` で確かめる。
I1 は、`t-code-block` に当てるフォントが IBM Plex Mono Regular とフォールバックで、文字サイズが本文と同じであることも、Canvas の描画のフォントの指定を読む node のテストで確かめる。
- [ADR 0161](0161-refine-shared-library-layout.md) I2、I3: ライブラリの画面を載せる確かめのページ `app/fixtures/library-layout.ts` を作る。一覧をスクロールしてもヘッダーのフォルダの選択が画面の中にあること、同じまとまりのセレクトと単行入力の外側の高さが等しいことを、WebKit で確かめる。
- [ADR 0131](0131-use-group-ruby-for-multi-character-selection.md) I1: `.gm` の三字の選択で、`contextActionParams` の `range` が選択の始まりと終わりの一つであることを確かめる。
- [ADR 0136](0136-manage-resources-across-workspaces.md) I2、I5、I7: `createLibraryView` の中の範囲の状態、読み込みの世代、見本文の表を、純関数に切り出し、node のテストで確かめる。
- [ADR 0121](0121-preload-golem-manual-for-local-assistant.md) I4: 外部のコネクタの頼みで、先読みを始める関数が呼ばれないことを、呼ばれると失敗する関数を渡す Rust のテストで確かめる。
- [ADR 0126](0126-canvas-editor-dev-trial.md) I1: `onChange` と `onSave` が開いた試験原稿の本文を保存に渡すことを、`ctx.save` を差し替える node のテストで確かめる。
- [ADR 0126](0126-canvas-editor-dev-trial.md) I2: `scripts/dev-canvas.sh` に、起動せずに `appDirectoriesOverride` の設定を出す `--print-config` を足す。出した設定のどのパスも `$ALEPH_CANVAS_PROFILE` の下にあることを、sh のテストで確かめる。
- [ADR 0126](0126-canvas-editor-dev-trial.md) I3: 折り返した行を持つ原稿で、行番号と装飾が元の行の先頭の視覚の行に一度だけ出ることを、`app/editor/canvas-trial/gutter-marks.ts` の純関数の node のテストで確かめる。
  [app/editor/canvas-trial/gutter-marks.test.ts:46](https://github.com/tett23/aleph/blob/626bca1/app/editor/canvas-trial/gutter-marks.test.ts#L46) と `app/fixtures/canvas-gutter.ts` の検査は、折り返しの一度だけの表示を確かめていないので、番号を足さない。
- [ADR 0133](0133-switch-editor-renderers-in-development-settings.md) I2: エディタを作り直す関数に、作る関数を引数で渡せるようにし、作り直した後のエディタに同じ本文が渡ることを node のテストで確かめる。
- [ADR 0080](0080-skip-app-checks-for-docs-only-changes.md) I3: `.github/workflows/ci.yml` を読み、`adr` と `translations` のジョブが `needs` と `if` を持たないことを node のテストで確かめる。
- [ADR 0080](0080-skip-app-checks-for-docs-only-changes.md) I4: `changes` のジョブの `run` を `scripts/ci-changes.sh` に移し、`git diff` が失敗するときに `docs-only=false` を出すことを sh のテストで確かめる。[ADR 0207](0207-pin-ci-actions-toolchain-and-check-scripts.md) がこのジョブの道具をベースのコミットから読むと決めるので、`scripts/ci-changes.sh` もベースのコミットから読む。
- [ADR 0135](0135-reload-the-main-window.md) I4: 再読み込みの宛先を返す関数を `reload_menu.rs` に切り出し、宛先が `main` だけであることを Rust のテストで確かめる。
- [ADR 0139](0139-offer-canvas-editor-in-production.md) I1: `scripts/check-production-build.sh` を足し、`npm run build` の後の `dist/` に `.wasm` があり、設定の画面のエディタの切り替えの項目が入っていることを確かめる。CI の `app` ジョブで `npm run build` の後に動かす。
- [ADR 0141](0141-size-settings-selects.md) I1、I2: 設定の項目を載せる確かめのページ `app/fixtures/settings-fields.ts` を作り、セレクトと数値入力の外側の高さが 24 CSS px、セレクトの幅が 120 CSS px 以上であることを WebKit で確かめる。
- [ADR 0142](0142-align-horizontal-canvas-editor.md) I3: `view.ts` の `size - 88 - inset` の計算を `app/editor/sizing.ts` の純関数に移し、境界の幅で結果が表示の幅と設定の行長を超えないことを node のテストで確かめる。

確かめのページは、[ADR 0211](0211-run-every-numbered-check-in-ci.md) が CI で動かす。
sh のテスト ([ADR 0126](0126-canvas-editor-dev-trial.md) I2 と [ADR 0080](0080-skip-app-checks-for-docs-only-changes.md) I4) は、CI の `app` ジョブで動かす。

[ADR 0080](0080-skip-app-checks-for-docs-only-changes.md) I4 のテストは、[ADR 0207](0207-pin-ci-actions-toolchain-and-check-scripts.md) のベースのコミットから読む仕組みに、I3 のテストは [ADR 0211](0211-run-every-numbered-check-in-ci.md) の CI のジョブに頼る。
そのため、この ADR は [ADR 0207](0207-pin-ci-actions-toolchain-and-check-scripts.md) と [ADR 0211](0211-run-every-numbered-check-in-ci.md) の後に実装する。

## 実装しないこと

- 不変条件の中身を変えること。
  中身が今の実装と合わないと分かったときは、新しい ADR を作る。
- `replace` の変更を受けた部分の不変条件にテストを足すこと。
- 監査が挙げていない不変条件のテストを洗い直すこと。

## 不変条件

- I1: 「調査した事項」の表の 29 の不変条件のどれにも、その番号を名前に持ち、CI で動くテストか確かめのページの検査が一つ以上ある。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 表の 29 の番号のそれぞれ | テストの名前か確かめのページの検査の名前に一つ以上見つかる | I1 |
| 表に無い [ADR 0125](0125-preview-project-fonts.md) I2 | 求めない | I1 |

## 受けいれ条件

- A1: 番号を足したテストは、名前の文字列のほかが、足す前と変わらない。

## テスト設計

I1 は、表の番号の一覧を持つ node のテストで、`app`、`src-tauri/src`、`canvas-engine/src`、`scripts` の中にその番号を名前に持つテストか `check(` があることを確かめる (`ADR 0210 I1: …`)。
A1 は手で確かめる。
差分の形を機械で確かめる手段は作らない。

1. 番号を足すプルリクエストで、`git diff --word-diff <ベース>...<ヘッド> -- <番号を足したテストのファイル>` を動かす (A1)。
2. 変わった語が、テストの名前の文字列の中だけにあることを確かめる (A1)。

## トレードオフ

- 判定を純関数に切り出すので、`library-view.ts`、`view.ts`、`panes.ts`、`ci.yml` の形が変わる。
  切り出す範囲は、テストが要る判定だけに限る。
- 確かめのページを二つ足すので、WebKit の確かめの時間が延びる。

## 参考文献

- [docs/audits/2026-12-08-conformance-audit.md](../audits/2026-12-08-conformance-audit.md)
- [ADR 0209: 不変条件の番号とテストの名前を共通の決まりの形にそろえる](0209-name-invariants-and-tests-by-the-shared-rule.md)
- [ADR 0211: 番号の付いた確かめをすべて CI で動かす](0211-run-every-numbered-check-in-ci.md)
- [ADR 0207: CI の adr-guard と Rust を固定し、判定のスクリプトをベースの側から読む](0207-pin-ci-actions-toolchain-and-check-scripts.md)
