# Aleph 仕様書

Aleph は、Golem（https://github.com/tett23/golem ）の原稿を書き、組まれた姿を確かめ、作品の構成を管理するためのデスクトップアプリである（[ADR 0002](adr/0002-purpose-scope-and-name.md)）。
Tauri 2 で作り、画面を TypeScript、ファイルとプロセスを Rust で扱う（[ADR 0003](adr/0003-application-architecture.md)）。
リポジトリの名前は `aleph` とする。

この文書は、Aleph の今の振る舞いを定める。
設計の決定は `docs/adr/` に連番の ADR として置く。

## 状態

本実装はリポジトリの根（`app/` と `src-tauri/`）にあり、ADR ごとに実装している。
次の ADR は、捨てる前提のプロトタイプ（本実装が追いついたので消した。[ADR 0003](adr/0003-application-architecture.md)）を使ってわかったことをもとに採択した。
実装済みの ADR には、表に「実装済み」と書く。

| ADR | 決めたこと |
|---|---|
| [ADR 0001](adr/0001-update-adr-guard-to-v0.10.0.md) | ADR の検査に使う adr-guard を v0.10.0 に上げる（実装済み） |
| [ADR 0002](adr/0002-purpose-scope-and-name.md) | 目的、範囲、名前、扱う形式（gm、md、txt、emet、toml、csv、tsv、svg、Mermaid、pdf、画像）、シートと章の定義（実装済み） |
| [ADR 0003](adr/0003-application-architecture.md) | Tauri 2、TypeScript と Rust の受け持ち、状態の持ち方、依存の方針、テストと CI（実装済み） |
| [ADR 0004](adr/0004-workspaces-and-projects.md) | ワークスペース（登録したディレクトリ）とプロジェクト（`manifest.toml` のあるディレクトリ）、ツリー、アプリの設定、ウィンドウの位置と大きさの記録（実装済み） |
| [ADR 0005](adr/0005-layout-and-appearance.md) | 画面の構成（リボン、サイドバー、エディタの領域、右サイドバー、ステータスバー）と見た目（実装済み。右の区画の名前は [ADR 0082](adr/0082-ui-names-and-glossary.md) で「右サイドバー」に変えた。プレビューは [ADR 0087](adr/0087-preview-in-a-tab.md) でタブに移した。外観の三択の指定は [ADR 0099](adr/0099-explicit-light-and-dark-appearance.md) で認めた） |
| [ADR 0006](adr/0006-horizontal-editor.md) | 横書きのエディタ：版面の字詰め、変更と診断の印、不可視文字、複数の章（実装済み。CodeMirror で作る部分と、複数の章を横書きとする部分は [ADR 0019](adr/0019-one-editor-for-both-writing-modes.md) で置き換えた） |
| [ADR 0007](adr/0007-vertical-editor.md) | 縦書きのエディタ：テキストエリアと行番号の影の層（[ADR 0019](adr/0019-one-editor-for-both-writing-modes.md) で置き換えた） |
| [ADR 0008](adr/0008-golem-and-shem-binaries.md) | golem と shem を探す順と同梱（実装済み） |
| [ADR 0009](adr/0009-lsp-and-formatting.md) | golem lsp との中継、診断、semantic tokens による色付け、整形と ⌘S（実装済み。縦書きで出さない部分は [ADR 0019](adr/0019-one-editor-for-both-writing-modes.md) で置き換えた） |
| [ADR 0010](adr/0010-previews.md) | 本文のプレビュー（Golem の HTML）、ページのプレビュー（golem と shem、自動の dpi）、ほかの形式、別ウィンドウ（実装済み） |
| [ADR 0011](adr/0011-saving-and-git.md) | 10 秒ごとの保存、変更の印、1 日 1 回の自動コミット、Git のパネル（実装済み。自動コミットの設定での切り替えと、ステージと保存の範囲は [ADR 0328](adr/0328-choose-automatic-commits-per-workspace.md) が置き換えた） |
| [ADR 0012](adr/0012-sheet-goals-and-notes.md) | シートの目標、キーワード、書くこと、ノート、字数と原稿用紙の数え方（実装済み） |
| [ADR 0013](adr/0013-plot-and-gantt-chart.md) | プロットの表（`plot.csv`、任意の列、並べ替え）、暦、ガントチャート（実装済み） |
| [ADR 0014](adr/0014-shared-library-and-assets.md) | 共有ライブラリのフォルダとコピー、画像のアセット（横断の管理は [ADR 0136](adr/0136-manage-resources-across-workspaces.md) に移行） |
| [ADR 0015](adr/0015-diagnostics-and-search.md) | check、lint、preflight の診断、ステータスバーの表示、検索（実装済み） |
| [ADR 0016](adr/0016-markdown-to-gm.md) | md から gm への変換（実装済み） |
| [ADR 0017](adr/0017-aleph-plugins.md) | Aleph のプラグイン（実装済み） |
| [ADR 0018](adr/0018-drag-image-from-tree.md) | ツリーの画像をエディタにドラッグして図版を差し込む（実装済み） |
| [ADR 0019](adr/0019-one-editor-for-both-writing-modes.md) | 縦書きと横書きを一つのエディタで書く（一から作る、仮想化、IME、縦書きでも LSP と整形、複数ファイルでも縦書き）（実装済み。contenteditable のエディタは [ADR 0236](adr/0236-make-the-canvas-editor-the-only-editor.md) で Canvas のエディタに置き換えた） |
| [ADR 0020](adr/0020-project-rows-in-the-tree.md) | ツリーのプロジェクトの行を高くし、太字と区切りの線で目立たせる（実装済み） |
| [ADR 0021](adr/0021-json-files.md) | JSON、JSONC、JSON5、JSON Lines を開き、色付け、文法の検査、整形（⌥⇧F と ⌘S）を行う（実装済み） |
| [ADR 0022](adr/0022-quick-open.md) | ⌘P でシートを名前から開く（実装済み） |
| [ADR 0023](adr/0023-command-palette.md) | コマンドパレットとコマンドの登録（実装済み） |
| [ADR 0024](adr/0024-tabs-and-split.md) | タブと左右の分割（実装済み） |
| [ADR 0025](adr/0025-bookmarks.md) | ブックマーク（実装済み） |
| [ADR 0026](adr/0026-recent-files.md) | 最近開いたシート（実装済み） |
| [ADR 0027](adr/0027-wikilinks-in-markdown.md) | Markdown のシートのウィキリンク（実装済み） |
| [ADR 0028](adr/0028-keywords.md) | シートのキーワード（実装済み） |
| [ADR 0029](adr/0029-embeds.md) | Markdown のプレビューでのシートの埋め込み（実装済み） |
| [ADR 0030](adr/0030-spelling-and-grammar.md) | 表記と綴りの検査（実装済み） |
| [ADR 0031](adr/0031-paste-images.md) | クリップボードの画像を貼り付けて添付する（実装済み） |
| [ADR 0032](adr/0032-replace-across-workspace.md) | ワークスペースをまたいで置換する（実装済み） |
| [ADR 0033](adr/0033-trash.md) | シートとフォルダをゴミ箱に移し、戻す（実装済み） |
| [ADR 0034](adr/0034-key-bindings.md) | キーの割り当てを変える（実装済み） |
| [ADR 0035](adr/0035-markdown-line-breaks-and-gfm.md) | Markdown の改行の扱いと GFM（実装済み） |
| [ADR 0036](adr/0036-cmd-w-closes-a-tab.md) | ⌘W はタブを閉じるキーとし、割り当てられないキーから外す（実装済み） |
| [ADR 0037](adr/0037-split-conditions.md) | 分割を始める条件とやめる条件（実装済み） |
| [ADR 0038](adr/0038-backlinks-by-sheet.md) | リンクのパネルのバックリンクをシートごとにまとめる（実装済み） |
| [ADR 0039](adr/0039-embed-frame-titles.md) | 埋め込みの枠の見出しにシートの名前を出す（実装済み） |
| [ADR 0040](adr/0040-key-overlap-marks.md) | キーの割り当ての一覧で、先頭の重なりを印として示し続ける（実装済み） |
| [ADR 0041](adr/0041-checks-after-replacing.md) | ワークスペース全体の置換のあとに lint と preflight を走らせる（実装済み。preflight を走らせることは [ADR 0350](adr/0350-run-preflight-only-when-asked.md) でやめた） |
| [ADR 0042](adr/0042-ipc-trust-boundary.md) | IPC の信頼の境界、CSP、プラグインの追加と削除（実装済み） |
| [ADR 0043](adr/0043-golem-html-sanitizer.md) | Golem の HTML を許可リストで組み立て直す（実装済み） |
| [ADR 0044](adr/0044-navigation-from-the-preview.md) | プレビューからの移動を止め、外部のリンクはブラウザで開く（実装済み） |
| [ADR 0045](adr/0045-symlinks.md) | シンボリックリンクを辿らず、リンクに書かない（実装済み） |
| [ADR 0046](adr/0046-safe-automatic-git.md) | Aleph の git にリポジトリの fsmonitor と hook を使わせない（実装済み） |
| [ADR 0047](adr/0047-no-remote-images-in-previews.md) | プレビューで外部の画像を読み込まない（実装済み） |
| [ADR 0048](adr/0048-paths-in-arguments-and-data-files.md) | 引数とデータのファイルのパスをワークスペースの中に限る（実装済み） |
| [ADR 0049](adr/0049-dependency-audit-in-ci.md) | CI で依存の既知の脆弱性を検査する（実装済み） |
| [ADR 0050](adr/0050-paths-the-writer-chooses.md) | 書き手が選んだパスだけを、範囲と実行ファイルに足す（実装済み） |
| [ADR 0051](adr/0051-git-init-and-the-pages-window.md) | git の許可に init を足し、ページのウィンドウを権限の対象に書く（実装済み） |
| [ADR 0052](adr/0052-show-the-debug-build.md) | デバッグのビルドであることを画面に出す（実装済み） |
| [ADR 0053](adr/0053-reveal-in-finder.md) | ツリーの行とタブの右クリックから Finder で表示する（実装済み） |
| [ADR 0054](adr/0054-diagnostics-from-the-gutter-mark.md) | ガーターの診断の印から、その行の診断を出す（実装済み） |
| [ADR 0055](adr/0055-problems-panel.md) | 診断を画面の下の区画の「問題」のタブにまとめる（実装済み。区画の名前は [ADR 0082](adr/0082-ui-names-and-glossary.md) で「下部パネル」に、そのコマンドは `view.bottomPanel` に変えた） |
| [ADR 0056](adr/0056-wait-before-building-pages.md) | 入力が 5 秒止まってから、ページを組み直す（実装済み） |
| [ADR 0057](adr/0057-no-fullwidth-check-in-vertical.md) | 縦組みのシートでは、全角の英数字の検査をしない（実装済み） |
| [ADR 0058](adr/0058-build-from-aleph.md) | Aleph からプロジェクトをビルドする（実装済み） |
| [ADR 0059](adr/0059-arrow-keys-in-vertical-writing.md) | 縦書きの矢印キーを、見た目の向きに合わせる（実装済み） |
| [ADR 0060](adr/0060-when-git-is-missing.md) | 外部 Git が見つからない場合の旧仕様（[ADR 0105](adr/0105-use-libgit2-without-git-executable.md) で置換） |
| [ADR 0062](adr/0062-run-programs-off-the-main-thread.md) | 外部のプログラムをメインスレッドの外で走らせる（実装済み） |
| [ADR 0063](adr/0063-watch-files-changed-outside.md) | 外部で変わったファイルに追従する（FSEvents、保存の前の確かめ、三方向のマージ）（実装済み） |
| [ADR 0064](adr/0064-unified-notifications.md) | 通知を一つの仕組みにまとめ、下部パネルに通知の履歴を出す（実装済み） |
| [ADR 0068](adr/0068-emet-repl-panel.md) | 下部パネルの「Emet REPL」タブで Emet の式と定義を試す（実装済み） |
| [ADR 0075](adr/0075-file-character-count.md) | ステータスバーに本文文字数とファイル文字数を並べる（実装済み） |
| [ADR 0076](adr/0076-update-adr-guard-to-v0.13.1.md) | ADR の検査に使う adr-guard を v0.13.1 に上げ、ADR のステータスの行を新形式（`Status:`）に移す（実装済み） |
| [ADR 0077](adr/0077-hand-sidebar-files-outside.md) | サイドバーのファイルをアプリケーションの外に渡す（ビルドの成果物の表示、ドラッグ、コピー、zip）（実装済み） |
| [ADR 0078](adr/0078-accept-drops-on-the-tree.md) | Finder やほかのアプリケーションからツリーに落としたファイルとフォルダを、落とす先のフォルダにコピーし、進み具合と結果を通知で知らせる（実装済み） |
| [ADR 0079](adr/0079-read-titles-again-on-save.md) | 保存したときに、そのシートの見出しを読み直す（実装済み） |
| [ADR 0080](adr/0080-skip-app-checks-for-docs-only-changes.md) | 文書だけの変更では、CI の `app` のジョブ（ビルドとテスト）を省く（実装済み） |
| [ADR 0081](adr/0081-assistant-with-local-llm-and-connectors.md) | 下部パネルのアシスタント（ローカルの llama-server と同梱の既定のモデル、Claude Code と Codex のコネクタ、モデルの管理、マニュアルを資料に渡すこと、計測）（実装済み。一部は [ADR 0085](adr/0085-run-assistant-benchmark-nightly.md)、[ADR 0086](adr/0086-qwen3-5-4b-as-provisional-default-model.md)、[ADR 0088](adr/0088-diff-tab-and-commit-before-applying.md) で変えた） |
| [ADR 0082](adr/0082-ui-names-and-glossary.md) | 画面の要素の正式な名前と英語の名前を決めて [用語集](glossary.md) にまとめ、画面の文言、仕様書、コードの名前を合わせる。古い名前で保存された `config.json` の画面の状態とキーの割り当ては読みかえる（実装済み） |
| [ADR 0083](adr/0083-rename-sidebar-panel-command-ids.md) | サイドバーのパネルを開くコマンドの ID を `view.left.<パネル>` から `view.sidebar.<パネル>` に変え、古い ID を読みかえる（実装済み） |
| [ADR 0084](adr/0084-docs-read-by-tests-are-not-docs-only.md) | テストが読む文書の変更では、CI のビルドとテストを省かない（実装済み） |
| [ADR 0085](adr/0085-run-assistant-benchmark-nightly.md) | アシスタントのローカルのモデルの計測と予算の確かめを、push ごとではなく毎晩一度にし、main が前の計測から変わらない夜は省く（実装済み） |
| [ADR 0086](adr/0086-qwen3-5-4b-as-provisional-default-model.md) | アシスタントの仮の既定のモデルを Qwen3.5-4B に、対象の種類の作業例を渡すプロンプトと、コンテキスト 4,096 で測るベンチマークの予算を決める（実装済み） |
| [ADR 0087](adr/0087-preview-in-a-tab.md) | プレビューを、エディタの右の領域から、映すタブに従うプレビューのタブに移す（実装済み） |
| [ADR 0088](adr/0088-diff-tab-and-commit-before-applying.md) | ワークスペースの HEAD との差分を出す差分のタブと、アシスタントの書き換えを適用する前にコミットを促すモーダルのダイアログ（実装済み） |
| [ADR 0089](adr/0089-revoke-connector-approval.md) | 設定の「アシスタント」の節から、Claude Code と Codex の承認を取り消す（実装済み） |
| [ADR 0090](adr/0090-editor-composition-settings.md) | エディタの折り返しに、Golem が解決した禁則とぶら下げ組を反映する |
| [ADR 0310](adr/0310-add-gemini-connector.md) | アシスタントのコネクタに Gemini（API モード既定・CLI モード副経路）を追加する（実装済み、手動受けいれ条件 A2–A5 待ち） |
| [ADR 0311](adr/0311-add-grok-connector.md) | アシスタントのコネクタに Grok（API 専用モード）を追加する（実装済み、手動受けいれ条件 A2–A5 待ち） |
| [ADR 0312](adr/0312-qwen4-multishard-models-and-llama-b13507.md) | Qwen4 の分割 GGUF モデルに対応し、`llama.cpp` を `b13507` に上げ、環境に応じた 3 段階の推奨モデル選択と表示を導入する（実装済み、手動受けいれ条件 A1–A5 待ち） |
| [ADR 0313](adr/0313-default-claude-and-codex-to-api-mode.md) | Claude Code と Codex のコネクタを API モード既定に変更し、CLI モードを明示選択制にする（実装済み、手動受けいれ条件 A2–A5 および実キー確認待ち） |
| [ADR 0316](adr/0316-add-lsp-and-completion-to-emet-repl.md) | 下部パネルの Emet REPL に専用 `golem lsp` による補完、ホバー、インライン診断受け口、およびキーワードフォールバックを追加する（実装済み、実機確認 A1–A4 待ち） |
| [ADR 0324](adr/0324-list-golem-targets-without-parsing-build-help.md) | 出力形式のプレビューが、golem の対応ターゲットを `golem build --list-targets --format json` の一覧から得る（実装済み） |
| [ADR 0328](adr/0328-choose-automatic-commits-per-workspace.md) | 自動コミットをワークスペースごとに切り替え、ステージと保存をそのワークスペースの中に限る（実装済み） |
| [ADR 0329](adr/0329-build-with-project-fonts-when-the-shared-library-is-missing.md) | 共有ライブラリのフォルダが使えないとき、プロジェクトのフォントだけで組み、承認済みの共有フォントが要る原稿ではフォルダの選びなおしを案内する（実装済み） |
| [ADR 0330](adr/0330-build-output-previews-in-a-folder-rust-chooses.md) | 出力形式のプレビューを、フォントの検査を通して、アプリのキャッシュの中の Rust が決めた置き場に作る（実装済み） |
| [ADR 0331](adr/0331-check-sample-books-with-preflight-keys-golem-accepts.md) | 見本の本の入稿条件を golem が受け付けるキーで書き、行のはみ出しをエラーにして、PDF/X-4 の検査を外す（実装済み） |
| [ADR 0332](adr/0332-publish-named-pdfs-after-their-font-check.md) | 名前付き PDF を、フォントの検査を通してから `build/pdf-outputs/<name>/` だけに置き、ほかの名前の PDF を残す（実装済み。実物の Golem で動かすテスト（A1、A2）は、名前付き PDF を計画に載せる [tett23/golem ADR 0775](https://github.com/tett23/golem/blob/main/docs/adr/0775-list-named-pdfs-in-the-font-plan.md) を含む Golem の v1 を同梱するときに足す） |
| [ADR 0333](adr/0333-run-the-style-panel-trial-without-writing-output.md) | スタイルパネルの試し組みを `--no-output` で走らせ、成果物を書かずに診断だけを受け取る（実装済み。実物の Golem で動かすテスト（I1、I3）は、[tett23/golem ADR 0776](https://github.com/tett23/golem/blob/main/docs/adr/0776-try-a-snapshot-without-writing-output.md) を含む Golem の v1 を同梱するときに足す） |
| [ADR 0334](adr/0334-normalize-windows-paths-for-the-screen.md) | Rust が画面へ渡す Windows のパスを `/` の形にそろえ、画面の側はドライブと共有のルートを扱う（実装済み） |
| [ADR 0335](adr/0335-say-when-a-sample-trial-skips-the-pdf-x-check.md) | 見本の本の試しで、入稿条件が「合格」でも PDF/X-4 を検査していないことを画面に示す（実装済み） |
| [ADR 0336](adr/0336-confine-os-differences-and-refuse-what-windows-cannot-keep.md) | OS の違いを `src-tauri/src/platform/` に閉じ、Windows で保てない機能は誤りの文で拒む（第一段は実装済み。第二段の四つの単位も実装済み。受けいれ条件 A1 は確かめ待ちで、A3 は満たしていない） |
| [ADR 0337](adr/0337-quote-figure-paths-golem-cannot-read-as-words.md) | `@figure` に差し込む画像のパスを、golem の語で書けないときは引用符で囲む（実装済み） |
| [ADR 0338](adr/0338-find-tools-by-their-windows-file-names.md) | Windows では道具を `.exe` の名前で探し、どの OS でも絶対パスの場所だけを探す（実装済み） |
| [ADR 0339](adr/0339-exchange-files-on-windows-by-three-renames.md) | Windows では、二つのファイルの入れ替えを三つの改名で行い、中断した分を戻す。ワークスペースごとのロックで、二つの Aleph が同時に書き換えることを防ぐ（実装済み） |
| [ADR 0340](adr/0340-stop-process-trees-on-windows-with-job-objects.md) | Windows では、時間の上限を付けた道具を Job Object に入れて子孫ごと止め、ログインシェルに道具の場所を尋ねない（実装済み） |
| [ADR 0341](adr/0341-open-links-and-files-through-the-windows-shell-api.md) | Windows では、リンクとファイルをシェルの API で開き、プラグインから別のアプリで開く操作を拒む（実装済み。受けいれ条件 A1 は Windows の CI で、A4 は Windows の画面で確かめる） |
| [ADR 0342](adr/0342-move-a-file-whose-own-references-change.md) | 動かした項目の本文も書き換えた移動や改名を、失敗と中断から元に戻せるようにする（実装済み） |
| [ADR 0343](adr/0343-let-only-the-latest-draw-write-the-preview.md) | プレビューの見出しと本体に書けるのを最後に始めた描画だけにし、別の本や別の表示へ変えた後に前の結果を出さない（実装済み） |
| [ADR 0344](adr/0344-enable-build-commands-for-the-followed-sheet.md) | ビルドの三つのコマンドを使えるかを映すタブのシートで決め、プレビューのタブを選んでいるあいだも使えるようにする（実装済み） |
| [ADR 0345](adr/0345-keep-quoted-values-typed-in-the-style-panel.md) | スタイルパネルの欄に書いた数と TOML の文字列を、引用符で囲みなおさずにそのまま値にする（実装済み） |
| [ADR 0346](adr/0346-say-why-a-style-draft-cannot-be-applied.md) | スタイルパネルで「適用」を押せない理由を、選んでいる対象によらず「適用」の上に出す（実装済み） |
| [ADR 0347](adr/0347-draw-the-markdown-output-instead-of-its-source.md) | 出力形式の Markdown の「表示」に、ルビ、脚注、表、画像を含めて描いた本文を出し、表示の切り替えでビルドを始めない（実装済み） |
| [ADR 0348](adr/0348-show-the-pdf-that-was-just-built.md) | `pdf` か `pdf:<name>` のビルドが成功すると、その PDF をページプレビューに出す（実装済み） |
| [ADR 0349](adr/0349-show-page-images-pixel-for-pixel.md) | ページと PDF の画像を枠に合う dpi で描き、画像の 1 画素を画面の 1 画素に載せる（実装済み、手動受けいれ条件 A3 から A5 待ち） |
| [ADR 0350](adr/0350-run-preflight-only-when-asked.md) | preflight を人が求めたときだけ走らせ、後の変更で古くなった結果をそう示す（実装済み） |
| [ADR 0351](adr/0351-keep-only-nearby-page-frames-in-the-dom.md) | 見えているページの近くだけにページの枠を置き、ほかのページは同じ高さの余白で置き換える（実装済み） |
| [ADR 0352](adr/0352-read-the-layout-map-outside-the-webview.md) | レイアウトの対応表を Rust の側で読んで持ち、画面には小さい表と、要る分の文字の配置だけを渡す（実装済み） |
| [ADR 0353](adr/0353-stop-a-build-that-a-newer-save-replaced.md) | 新しい要求に代わられたページの golem と shem を、途中で子孫ごと止める（実装済み） |
| [ADR 0354](adr/0354-show-waits-longer-than-500-ms.md) | 組版と描画の待ちが 500 ミリ秒を超えたら、回る印、していること、経過の秒を出す（実装済み） |
| [ADR 0355](adr/0355-preview-the-projects-inside-a-book.md) | 本の中に置いたカバーなどのプロジェクトも一つのプロジェクトとし、ページプレビューの「表示するもの」で選んで見る（実装済み） |
| [ADR 0356](adr/0356-show-fold-positions-in-the-page-preview.md) | ページプレビューに、折りと仕上がりの線、面の幅と高さを重ねる（実装済み） |
| [ADR 0361](adr/0361-preview-only-the-open-sheet.md) | ページのプレビューを、本の全体と、開いているシートだけとで切り替える（実装済み。画面での差し替えを含めた速さの確かめが残る） |
| [ADR 0362](adr/0362-show-the-open-sheet-first.md) | ページのプレビューは、初めに開いているシートを出す（実装済み） |
| [ADR 0363](adr/0363-keep-problems-while-the-preview-is-selected.md) | シートを持たないタブを選んでいるあいだも、下部パネルは映すタブのプロジェクトを出す（実装済み） |
| [ADR 0364](adr/0364-show-metric-guides-and-handles-in-the-glyph-view.md) | 字形の画面に基準の線と枠、部品の点とハンドルを描き、可変フォントを軸の値を変えて見る（実装済み） |
| [ADR 0371](adr/0371-keep-the-preview-head-when-only-the-pane-changes.md) | ペインを選んだだけではプレビューを描きなおさず、見出しのボタンを一度で効かせる（実装済み） |
| [ADR 0372](adr/0372-say-when-the-numbers-of-the-open-sheet-are-provisional.md) | 「シート」の章や図などの番号が仮だと紙面の下の帯で示し、番号が決まったら一度だけ組みなおす（実装済み） |
| [ADR 0374](adr/0374-go-on-when-a-latex-import-stops.md) | LaTeX の取り込みが上限で止まったときに続ける道を見せ、変換を待つ間に中止できるようにする（実装済み。手の確かめが残る） |
| [ADR 0377](adr/0377-keep-previews-out-of-the-build-folder.md) | ページと本文のプレビューをアプリのキャッシュに組み、`build/` に書き出した成果物を残す（実装済み。A1 のうち、フォントの一覧が残ることの確かめが残る） |
| [ADR 0378](adr/0378-list-what-changed-since-an-export.md) | 書き出しの後に変わったファイルを、ビルドのポップアップとビルドログに示す（実装済み） |

ADR にする前の、これから検討する機能は [ロードマップ](roadmap.md) に置く。

## アプリの構成

Aleph は Tauri 2 のアプリで、画面を TypeScript（`app/`）、ファイルと外部のプロセスを Rust（`src-tauri/`）で扱う（[ADR 0003](adr/0003-application-architecture.md)）。

- 画面の状態（ワークスペース、開いているシートの並び、選択、パネルの表示）は一つの値で持ち、操作を受けて新しい状態を返す関数（リデューサー）だけで変える。開いているシートは、一つでも配列で持つ。
- Rust の側は、ファイルの読み書き、ディレクトリの一覧、外部のプロセスの実行を受け持つ。外部のプロセスは引数を配列で渡し、シェルを通さない。
- golem と shem の実行、ワークスペースの走査、Git の処理は、メインスレッドの外で動かす（[ADR 0062](adr/0062-run-programs-off-the-main-thread.md)、[ADR 0105](adr/0105-use-libgit2-without-git-executable.md)）。同じプロジェクトの `build/` に書く組版と `golem fmt` は、画面の側で一つずつ走らせる。Git の書き込みは Rust 側で直列化する。
- 画面の側で扱うパス（画面のパス）は、区切りを `/` とし、macOS では OS の文字列のまま、Windows では `C:/a/b` か `//server/share/a` とする（[ADR 0334](adr/0334-normalize-windows-paths-for-the-screen.md)）。
  - Rust は、コマンドの戻り値、イベント、設定で画面へ渡すパスを `src-tauri/src/web_path.rs` で画面のパスにする。Windows では、`\\?\C:\` と `\\?\UNC\server\share` の前置きを外し、`\` を `/` にし、ドライブ文字を大文字にする。プロジェクトの中の相対パスも `\` を `/` にする。エラーの文の中のパスは OS の形のままとする。
  - Windows で、変換すると元のファイルを指さなくなるパス（`\\?\Volume{…}`、`\\.\`、末尾が `.` か空白の名前、`CON` などの予約された名前）は、一覧から除き、一つのパスを返すコマンドは誤りにする。設定のファイルにそのようなパスがあれば、無いものとして読む。
  - Windows のドライブの直下（`C:/`）は、ワークスペースと共有ライブラリに選べない。
  - 画面から受けるパスは、変換せずに使う。画面へのドロップのパスは、Tauri のイベントではなく、Rust が変換して送る `aleph:library-native-drop` から受ける。
  - 画面の側（`app/path.ts`）は `\` を区切りとして扱わない。基準のフォルダが Windows のパスのときだけ、`C:/` と `//server/share/` をルートとし、`..` でその上へ出ず、データのファイルのパスのうち `\` か `:` を含むものも拒む。golem、emet の出力にあるパスは、基準のフォルダが Windows のパスのときだけ `\` を `/` にする。
  - ファイルの URI は、Windows では `file:///C:/a` と `file://server/share/a` とする。サーバーの名前が `localhost` のときは `file:////localhost/share/a` とする。
- アイコンは、使うものだけを `app/icons/` に SVG で置く（lucide、ISC ライセンス）。
- テストは、TypeScript は `node --test`（Node が型を取り除いて実行する）、Rust は `cargo test` で書く。CI の `app` のジョブが macOS で、型検査、`node --test`、Vite のビルド、rustfmt、clippy、`cargo test` を実行する。CI の `app-windows` のジョブが `windows-latest` で、PowerShell から WSL を使わずに型検査、Canvas の Wasm と Vite のビルド、`node --test`、`x86_64-pc-windows-msvc` 向けの `cargo test` と release ビルドを実行し、文書だけの変更では省く（[ADR 0250](adr/0250-native-windows-ci.md)）。
- OS ごとに違うコードは、`src-tauri/src/platform/` に置く（[ADR 0336](adr/0336-confine-os-differences-and-refuse-what-windows-cannot-keep.md)）。
  - `platform` は、unix と Windows で同じ署名の関数を持つ。ディレクトリを基準にしたファイルの操作（`platform::relative`）、ファイルの同一性（開いたファイルのものと、リンクを辿らないパスのもの）と時刻、リンクを辿らずに開く操作、既存の項目を置き換えない改名と二つのファイルの入れ替え、入れ替えが途中で止まったときに元のファイルが残る名前、フォルダの中の名前の同期、作業フォルダが移動を妨げるかの別、フォルダの差し替え、ファイルの変更の見張り（`platform::watch`）、実行できるかの判定、パーミッションのビットの読み取り、所有者だけのファイルとフォルダの作成、フォルダの公開（`0755`）、フォルダへのパーミッションの設定、パスとバイト列の変換、ディレクトリの排他ロック、プロセスグループ、アシスタントが使う UNIX ソケット、ディスクの空きとメモリの容量、プラグインの識別子を作る乱数、既定のアプリで開く操作（`open_item`）とファイルマネージャーで選んで表示する操作（`reveal_item`）である。macOS だけの関数（WebKit のプロセスの確かめと停止）は `platform/macos.rs` に、テストのための偽の道具は `platform/testkit.rs` に置く。
  - Windows の側は、ファイルの変更の見張りを、`ErrorKind::Unsupported` の「Windows の Aleph では、まだ〈機能〉を使えません。macOS の Aleph で行ってください」で拒む。アシスタントも同じ文で拒む。外部のコネクタは、承認を確かめた後、キーと原稿をファイルに書く前に拒み、ローカルのコネクタにも頼み直さない。ローカルの推論とモデルのダウンロードは、フォルダを作る前に拒む。ディスクの空きとメモリの容量は、取得できないものとして扱う。所有者だけのファイルとフォルダは、親の ACL を継いで作り、フォルダの公開とパーミッションの設定は何もしない。実行できるかは、通常のファイルで拡張子が `exe` であることで決める。パーミッションのビットは無いので、いつも `0777` を返す。二つのファイルの入れ替えは三つの改名で行い（手順は[ワークスペースとプロジェクト](#ワークスペースとプロジェクト)の節に書く）、フォルダの中の名前の同期は何もしない（[ADR 0339](adr/0339-exchange-files-on-windows-by-three-renames.md)）。見張りは始めず、`watch_roots` が `false` を返す。
  - 時間の上限を付けて動かす道具は、`platform::spawn_group` で起動し、上限を過ぎると、道具が起こしたプロセスも含めて止める。共有フォントの検索の ktav、panini、ログインシェルへの問い合わせ、アシスタントのコネクタがこれに当たる。ページのプレビューの golem と shem も同じ仕組みで起動し、時間の上限の代わりに、新しい要求が来たときに止める（[ADR 0353](adr/0353-stop-a-build-that-a-newer-save-replaced.md)）。「原稿に変換」の golem も同じ仕組みで起動し、利用者が「中止」を押したときに止める（[ADR 0374](adr/0374-go-on-when-a-latex-import-stops.md)）。どちらも、画面を読みなおすと止まる。Aleph を終えるときは、どちらも止め、終わるのを最長で 1 秒待つ。macOS では、道具を新しいプロセスグループの先頭として起動し、グループに `SIGKILL` を送る。自分でグループを抜けたプロセスは止められない。
  - Windows では、道具を名前の無い Job Object に入れ、`TerminateJobObject` でジョブごと止める（[ADR 0340](adr/0340-stop-process-trees-on-windows-with-job-objects.md)）。道具は、止めたまま起動し、ジョブに入れてから動かすので、道具が起こすプロセスもジョブに入る。ジョブに入れられないときは、道具を動かさずに終わらせ、起動の誤りとする。ジョブは、最後のハンドルを閉じると中のプロセスが終わる設定にする。そのため、道具が上限までに終わった後に残した子は、macOS では動き続け、Windows では Aleph が結果を受け取った後に終わる。Aleph が異常終了したときも、Windows では道具が残らない。WMI で作ったプロセスはジョブに入らないので、止められない。
  - Windows では、ログインシェルに道具の場所を尋ねない（[ADR 0340](adr/0340-stop-process-trees-on-windows-with-job-objects.md)）。Git Bash が環境変数 `SHELL` に置くパスを、Windows が今のドライブのパスとして起動しうるためである。
  - Windows の `platform::relative` は、開いたフォルダのハンドルを基準に、`NtCreateFile` で名前を一つずつ開く。
    - 名前が再解析ポイント（シンボリックリンクとジャンクションを含む）なら、辿らずに誤りにする。種類を調べる操作はリンクと答え、リンクの改名と削除はリンクそのものに行う。
    - フォルダを開いた後にそのパスが別のフォルダを指すようになっても、操作は開いたフォルダの中で起きる。
    - 名前に `\`、`/`、`:`、NUL を含むもの、空の名前、`.` と `..` は拒む。作る名前と改名の先では、`CON` のような予約された名前と、末尾が `.` か空白の名前も拒む。そのような名前の既存の項目は、読むことと消すことができる。
    - ファイルの改名での置き換えと削除は、ほかのプロセスが削除の共有を許して開いているファイルにも行える。読み取り専用のファイルは、消せるが、改名で置き換えられない。
    - ファイルとフォルダは、渡したパーミッションのビットを使わず、親の ACL を継いで作る。
    - 書いたファイルが後で変わったかを比べる時刻は、書いたハンドルを閉じてから読む。Windows は、書いたハンドルを閉じるまで最後に書いた時刻を確定しないためである。
  - フォルダの排他ロックは、`build/` に成果物を置くとき、プレビュー（ページ、本文、出力形式）の結果を置くとき、選んだフォントの版を記録するときに取る。macOS では、フォルダそのものをロックする。Windows では、アプリのキャッシュの `locks/` に、フォルダのボリュームの通し番号とファイルの識別子を名前にしたファイルを置いてロックする。このファイルは、ロックを離しても消さない。
  - `build/` は、macOS では新しいものと一度に入れ替える。Windows では、排他ロックの下で次の順に差し替える。プレビューの置き場も同じである。
    1. 前の `build/` を、同じフォルダの `.aleph-previous-build` に改名する。
    2. 新しいフォルダを `build/` に改名する。失敗したら、前のものを `build/` に戻して誤りにする。
    3. `.aleph-previous-build` を `.aleph-discarded-build` に改名してから消す。消せなくても、差し替えは成功とする。残ったものは、次の差し替えの前に消す。
  - Windows では、1 と 2 の間に、ほかのプログラムから `build/` が見えない瞬間がある。Aleph がそこで異常終了すると、`build/` が無いまま `.aleph-previous-build` が残る。次に排他ロックを取ったときに `build/` が無く `.aleph-previous-build` があれば、`build/` に戻す。`.aleph-discarded-build` は中身が欠けていることがあるので、戻さない。
  - `platform` の外に `std::os::unix`、`std::os::fd`、`std::os::windows`、`libc::`、`windows_sys::`、`extern "C"`、`extern "system"` を書くと、CI の `app` のジョブで `scripts/check-platform-boundary.sh` が失敗する。まだ移していないファイルは `scripts/check-platform-boundary.allow` に挙げる。この一覧に、要らなくなったファイルを残すか、基準のコミットの一覧に無いファイルを足しても、検査は失敗する。
  - `src-tauri/build.rs` は、Windows の MSVC 向けのビルドで、Common Controls 6 を求めるマニフェスト（`src-tauri/windows-manifest.xml`）を、`aleph.exe` とテストの実行ファイルに埋め込む。
  - `scripts/check-windows-platform.sh` は、`platform` だけを Windows 向けに `cargo check` と `cargo clippy` で確かめる。`scripts/count-windows-pending.sh` は、`// windows-pending:` の印を付けたテストと `platform::unsupported(` の呼び出しの数を出す。`platform::testkit` は、偽の道具とシンボリックリンクを作る操作、シンボリックリンクを消す操作、最後に変わった時刻を付ける操作を、unix と Windows のテストに渡す。FIFO を作る操作とパーミッションのビットを付ける操作は、unix で動くテストだけに渡す。
  - `platform::testkit::fake_tool` は、シェルのスクリプトを、テストの間だけ外部の道具の代わりに動くプログラムにする。unix では `#!/bin/sh` のファイルを作る。Windows では、Git for Windows の `sh.exe` にスクリプトを渡す `.cmd` のファイルを作り、`sh.exe` が無ければテストを失敗させる。スクリプトは、引数、標準入力、環境変数を渡されたとおりに受け取り、スクリプトの終了コードが道具の終了コードになる。Windows では、改行を含む引数だけは渡せない。Rust がバッチファイルに渡すことを拒むためである。
  - `platform::testkit::symlink` は、リンクを作れなければテストを失敗させる。Windows でリンクを作るには、開発者モードを有効にするか、管理者の権限で動かす。
- テストの名前は、確かめる ADR の不変条件か受けいれ条件の番号で始める。文字列の名前は `ADR NNNN I1: …`、Rust の `#[test]` の関数の名前は `adrNNNN_i1_…` の形にする。不変条件でも受けいれ条件でもない性質を確かめるテストは、名前に ADR の番号を書かず、テストの直前の注釈に書く。CI の `app` のジョブが `scripts/check-test-names.sh` で名前を確かめ、形に合わない名前のファイルと行を出して失敗する。`Golem ADR NNNN` で始まる名前、番号の位置に `${…}` を置くテンプレート文字列、`scripts/check-test-names.allow` に書いた名前でない文字列は確かめない（[ADR 0209](adr/0209-name-invariants-and-tests-by-the-shared-rule.md)）。
- 手で確かめる受けいれ条件を持つ ADR は、実装を終えても、その確かめの結果をすべてプルリクエストか `docs/audits/` に記録するまで `accepted-pending` のままにし、記録する変更で `accepted` にする。手の確かめの結果は `docs/audits/<日付>-adr-<NNNN>-…-manual-checks.md` に、ADR と番号ごとに書く。テスト設計に番号の付いた手順が無い [ADR 0154](adr/0154-manage-shared-fonts-with-ktav.md)、[0155](adr/0155-compose-fonts-from-the-library.md)、[0161](adr/0161-refine-shared-library-layout.md)、[0162](adr/0162-preview-fonts-from-the-catalog.md)、[0172](adr/0172-report-library-import-failures-in-a-toast.md) の手の確かめの手順と、[ADR 0125](adr/0125-preview-project-fonts.md) の不変条件の境界の表は、[ADR 0212](adr/0212-complete-manual-acceptance-procedures-and-section-shapes.md) が補う（[ADR 0212](adr/0212-complete-manual-acceptance-procedures-and-section-shapes.md)）。
- Rust の版は、リポジトリのルートの `rust-toolchain.toml` が `1.100.1` に固定し、rustfmt、clippy、`wasm32-unknown-unknown` のターゲットとともに入れる。CI の `app` のジョブは、`rustup self update` の後に版を渡さない `rustup toolchain install` でこの版を入れ、手元のビルドも同じ版を使う。CI の action は、adr-guard を含め、どれもコミットの SHA で参照する。adr-guard は v0.14.0 のコミットを参照する（[ADR 0258](adr/0258-update-adr-guard-to-v0.14.0.md)）。Node は最新の LTS のままとする（[ADR 0207](adr/0207-pin-ci-actions-toolchain-and-check-scripts.md)）。
- ADR の番号を持つ確かめは、どれも CI で動く。`node --test` と `cargo test` の外にある確かめは、CI の `checks-macos` のジョブが `app` のジョブと並べて `macos-15` で動かし、文書だけの変更では省く（[ADR 0211](adr/0211-run-every-numbered-check-in-ci.md)）。
  - `scripts/check-fixtures-webkit.sh` は、`app/fixtures/` のページのうち、`.ts` か `.mjs` に `ADR` と四桁の数で始まる文字列のリテラルを持つものを、WKWebView の probe で一つずつ動かす。ページは、probe の `report` のメッセージで結果を渡す。`scripts/check-<名前>-webkit.sh` があるページ（`catalog-specimen`、`diff-hover`、`git-project-settings`、`tree-drag`）はそのスクリプトで、ほかは `scripts/check-diff-hover-webkit.sh` にページを渡して動かす。Canvas のエンジンを読むページの前には、`scripts/build-canvas.sh` を一度だけ動かす。どれかのページが失敗するか、時間切れになるか、`.html` を持たないとき、または対象のページが一つも無いときは、0 でない終了コードで終わる。`catalog-specimen` の Andika と Sofel を使う検査は、引数を渡したときだけ動き、CI では動かない。
  - `scripts/run-ignored-adr-tests.sh` は、Rust のテストの実行ファイルを作り、`scripts/git-transport-fixtures/` の SSH と HTTPS のサーバーで [ADR 0105](adr/0105-use-libgit2-without-git-executable.md) の `#[ignore]` のテストを、`scripts/bundle-tools.sh` で入れた Golem を `ALEPH_TEST_GOLEM` にして [ADR 0101](adr/0101-initialize-workspace-root-as-golem-project.md) の `#[ignore]` のテストを動かす。どの段も、出力の `test result:` の行を読み、行が無いとき、または動いたテストが 0 の行があるときは失敗する。ADR の番号を持たない llama.cpp とモデルの二つの `#[ignore]` のテストは動かさない。
  - `scripts/check-ci-coverage.test.ts` は、ADR の番号の文字列のリテラルを持つ確かめのページがすべて `check-fixtures-webkit.sh` の対象になり、ADR の番号を名前に持つ `#[ignore]` のテストがすべて `run-ignored-adr-tests.sh` で動くことを、`app` のジョブの `node --test` で確かめる。
- 2026-12-08 の ADR 違反の監査がテストの無いものとして挙げた不変条件のうち、[ADR 0210](adr/0210-test-every-remaining-invariant.md) の表の 27 の不変条件は、どれもその番号を名前に持つテストか確かめのページの検査を持つ。`scripts/remaining-invariant-tests.test.ts` が、`app`、`src-tauri/src`、`canvas-engine/src`、`scripts` の中で CI が動かすファイルに、それぞれの番号の名前があることを確かめる。確かめのページ `app/fixtures/library-layout.ts`（[ADR 0161](adr/0161-refine-shared-library-layout.md) I2、I3）と `app/fixtures/settings-fields.ts`（[ADR 0141](adr/0141-size-settings-selects.md) I1、I2）は `checks-macos` のジョブで動く。`app` のジョブは、sh のテスト `scripts/test-ci-changes.sh` を動かし、`npm run build` の後に `scripts/check-production-build.sh` で、`dist/` に Canvas のエンジンの `.wasm` とそれを読むスクリプトがあることを確かめる（[ADR 0139](adr/0139-offer-canvas-editor-in-production.md) I1、[ADR 0210](adr/0210-test-every-remaining-invariant.md)）。表のうち [ADR 0126](adr/0126-canvas-editor-dev-trial.md) I2 と [ADR 0133](adr/0133-switch-editor-renderers-in-development-settings.md) I2 は、消した通常エディタと描画方式の切り替えの不変条件なので、表から外した（[ADR 0236](adr/0236-make-the-canvas-editor-the-only-editor.md)）。
- 変更したファイルがすべて文書（`README.md`、`README.ja.md`、`CONTRIBUTING.md`、`CONTRIBUTING.ja.md`、`docs/adr/`、`docs/specifications.md`、`docs/roadmap.md`、`docs/glossary.md`、`docs/research/`、`docs/audits/`、`docs/audit/`、`docs/benchmarks/`、`docs/benchmark/` の下）のときは、CI の `changes` のジョブが `scripts/docs-only.sh` でそれを見分け、`app` のジョブを省く（[ADR 0080](adr/0080-skip-app-checks-for-docs-only-changes.md)）。`changes` のジョブは、変更したファイルの一覧を作って `scripts/docs-only.sh` に渡す `scripts/ci-changes.sh` と `scripts/docs-only.sh` の両方を、プルリクエストの側でなくベースのコミットから読んで動かし、ベースのコミットにどちらかのファイルが無いとき、または読めないときは docs-only でないとする（[ADR 0210](adr/0210-test-every-remaining-invariant.md)）。`translations` のジョブも、コミットの訳の検査の `scripts/check-translations.sh` をベースのコミットから読み、読めないときはジョブを失敗させる。二つのスクリプト自身のテストは、プルリクエストの側で動かす（[ADR 0207](adr/0207-pin-ci-actions-toolchain-and-check-scripts.md)）。ただし、テストが読む文書（`docs/glossary.md`、`docs/specifications.md`、`docs/adr/0082-ui-names-and-glossary.md`）は文書とみなさず、変えると `app` のジョブを走らせる。テストのファイルが引用符で名指す文書を `scripts/docs-only.sh` が文書とみなすと、テストが落ちる（[ADR 0084](adr/0084-docs-read-by-tests-are-not-docs-only.md)）。変更したファイルの一覧を作れないとき、変更したファイルが無いとき、ほかのファイル（ワークフローを含む）を変えたときは、`app` を走らせる。`adr` と `translations` のジョブと `audit` のワークフローは、どの変更でも走る。
- CI の `audit` のジョブ（`.github/workflows/audit.yml`）が、プルリクエスト、main、週に一度の定期の実行で、`npm audit --omit=dev --audit-level=high` と、版を固定した `cargo audit` を走らせる（[ADR 0049](adr/0049-dependency-audit-in-ci.md)）。既知の脆弱性を一時的に許すときは、advisory の ID、理由、見直す日を書く（cargo は `src-tauri/.cargo/audit.toml`）。理由のない許可は置かない。
- アシスタントのローカルのモデルの計測（`.github/workflows/assistant-bench.yml`、`bench/assistant/run`）は、標準の macOS のランナーで、毎晩一度、日本時間の午前 3 時 17 分（cron は UTC の `17 18 * * *`）と、手で動かしたときに走る（[ADR 0085](adr/0085-run-assistant-benchmark-nightly.md)）。main への push とプルリクエストでは走らず、マージを止めない。毎晩の実行は、main の先頭のコミットが、最も新しい計測を終えた実行のコミットと同じなら、計測と予算の確かめを省く。計測を終えた実行とは、計測のジョブのすべてと、`analyze`、`budget-measure`、`budget-report` が成功した main の実行である。どれかが止まるか失敗した実行は数えないので、次の夜にもう一度計測する。手で動かした実行は、いつも計測する。計測のジョブは、モデルとコンテキストの組ごとに一つで、時間の上限は 360 分である。前の計測との比べ（回帰）は、計測を終えた前の 4 回の実行と比べる。予算（[`docs/budgets.md`](budgets.md)）は、同じ実行の中で、一度の計測の値を三つの指標に使って確かめる。予算を測るのは、アシスタントの仮の既定のモデル Qwen3.5-4B の、コンテキスト 4,096 である（[ADR 0086](adr/0086-qwen3-5-4b-as-provisional-default-model.md)）。Qwen3.5-4B は、[ADR 0081](adr/0081-assistant-with-local-llm-and-connectors.md) の選び方の決まり（欠かせない課題がすべて通る、全体 70% 以上、種類ごとに 50% 以上、決まりの予算 30,000 ms、15,000 ms、2,048 MB）を満たさないまま選んだ仮の既定である。各計測の記録の `selection` は、その組が決まりを満たすかを記録し、満たす組が出たら、既定のモデルを変える ADR を書く。予算の値は、標準のランナーで測った値に 20% を足したもので、書き手の Mac での速さの約束ではなく、ランナーでの回帰を見つけるためのものである。計測の道具の既定の渡し方（`--variant app`）は、アプリのプロンプト（`app/assistant/prompt.ts`）で、指示、対象と同じ種類の作業例とコマンドの作業例の会話、書き手の頼みの順にメッセージを組む。

## 画面と Rust の信頼の境界

Rust の側は、画面（webview）からの呼び出しを信じきらない（[ADR 0042](adr/0042-ipc-trust-boundary.md)、[ADR 0050](adr/0050-paths-the-writer-chooses.md)）。プレビューなどに HTML が一か所注入されても、任意のコマンドの実行や居座りに届かないようにするためである。

- CSP で、読み込めるスクリプトをアプリのもの、プラグインの起動コードのハッシュと blob に限る。メイン画面の接続は、IPC と、「分版」の打ち切りを伝える `proof-stop:`（[ADR 0379](adr/0379-scroll-through-the-separated-pages.md)）に、プラグインの接続は専用のメッセージポートに限る。`object`、`base`、フォームの送り先は使わない。フレームは `srcdoc` で作るものだけを使うので、CSP の `frame-src` は `'none'` とする（[ADR 0208](adr/0208-close-html-injection-gaps-from-the-2026-12-07-audit.md)）。
- 画面からファイルを読み書きできるのは、ワークスペース、共有ライブラリ、アプリの一時のディレクトリの下に限る。アプリの設定のディレクトリ（`config.json`、`plugins/`、`trash/`）は読めるが、書けるのはゴミ箱だけである。パスは `canonicalize` してから確かめるので、`..` やシンボリックリンクで外へ出るものも拒む。範囲の外は誤りを返し、`exists` は偽を、ツリーと一覧は空を返す。
- 範囲の中でも、範囲のルートより下に、大文字と小文字を区別せずに `.git` に等しい成分を持つパスには書けない（[ADR 0204](adr/0204-keep-git-metadata-and-global-identity-out-of-webview-writes.md)）。渡されたパスと、シンボリックリンクを解決したパスの両方を見るので、`.git` を指すリンクの下にも書けない。ゴミ箱の中でも同じである。`.git` の中を読むこと、`.gitignore` や `a.git` のように成分が `.git` に等しくないパスに書くことは変えない。
- Finder から落としたファイルとフォルダは、アプリが動いているあいだだけ、コピーの元として読める。
- golem と shem の実行ファイルは、Rust の側が設定から決める。組み込みの Git は型付きの操作を受け付ける（[ADR 0105](adr/0105-use-libgit2-without-git-executable.md)）。
- 画面から golem と shem を動かす `tool` コマンドは、引数の全体を Rust の側で確かめ、Aleph が渡す形のほかは動かさずに誤りを返す（[ADR 0203](adr/0203-check-every-argument-of-golem-and-shem.md)）。許すサブコマンドと形は次の表のとおりである。オプションは表の語と完全に一致するものだけを、それぞれ高々一度だけ許し、値を取るオプションは次の引数を値とする（`--format=json` の形や `--for` のような略は拒む）。`-` で始まる引数はすべてオプションとして照らすので、`-` で始まる位置引数は拒まれる。`golem lsp`、`golem --version`、`shem --version` は `tool` を通らない経路で動かすので、`tool` では拒む。

  | サブコマンド | オプション | 位置引数 |
  | --- | --- | --- |
  | `golem build` | `--format json`、`--no-notices`、`--profile dev\|prod`、`--target html\|epub\|text\|pdf\|pdf-screen\|pdf:<name>`（[ADR 0287](adr/0287-support-named-pdf-outputs.md)）、`--marks japanese\|western\|none`、`--snapshot-stdin` と `--no-output`（スタイルパネルの試し組みが、標準入力を渡すときに二つを一緒に使う。[ADR 0254](adr/0254-style-panel.md)、[ADR 0333](adr/0333-run-the-style-panel-trial-without-writing-output.md)）、`--galley`、`--show-redlines`、`--galley-redlines <file>`（[ADR 0245](adr/0245-galley-mode.md)） | なし |
  | `golem build`（ターゲットの一覧。[ADR 0324](adr/0324-list-golem-targets-without-parsing-build-help.md)） | `--list-targets --format json`（この順の、この形だけ。ほかのオプションとは組み合わせられない） | なし |
  | `golem check`、`golem lint` | `--format json`、`-v` | なし |
  | `golem preflight` | `--format json`、`--target pdf:<name>`（[ADR 0287](adr/0287-support-named-pdf-outputs.md)） | なし |
  | `golem fmt` | なし | 書けるファイルのパスを一つ |
  | `golem migrate`（[ADR 0289](adr/0289-migrate-legacy-manuscripts-with-golem-migrate.md)） | `--list`（単独のみ）、`--check`、`--rule <規則名>`（複数回指定可） | `--list` 時はなし、それ以外は任意の数のパス（`--check` 時は読めるパス、それ以外は書けるパス） |
  | `golem new` | `--no-fonts` | 作業ディレクトリの直下に作る名前を一つ |
  | `golem kinsoku`（[ADR 0090](adr/0090-editor-composition-settings.md)、[ADR 0254](adr/0254-style-panel.md)） | `--schema 1\|2`、`--snapshot-stdin` | 読めるパスを一つ |
  | `golem explain`（[ADR 0190](adr/0190-fold-problems-to-show-golem-explain.md)、[ADR 0293](adr/0293-follow-golem-migrate-emet-and-emet-diagnostics.md)） | なし | 診断のコードを一つ |
  | `golem cover`（[ADR 0288](adr/0288-generate-covers-with-golem-cover.md)） | `--plan`、`--output <書けるディレクトリのパス>`（どちらか一方のみ必須） | 読める設定ファイルのパスを一つ |
  | `golem aleph regex-matches`（[ADR 0244](adr/0244-regex-style-inspector.md)） | `--snapshot-stdin` | 読めるパスを零個または一つ |
  | `shem render` | `--dpi <36 から 1200 の整数>`、`--box trim`、`--pages 1-<1 から 65535 の整数>`（[ADR 0274](adr/0274-draw-direct-pdfs-first-pages-first-and-read-them-in-view.md)） | 読める PDF のパスと、書けるディレクトリのパスの二つ |
  | `shem cover-preview`（[ADR 0286](adr/0286-preview-cover-finishing.md)） | `--finishing <読めるパス>`、`--box trim\|bleed`、`--dpi <36 から 1200 の整数>`、`--guides`、`--pp` | 読める PDF のパスと、書ける出力 PNG のパスの二つ |

  位置引数のパスは、絶対のパスならそのまま、相対のパスなら作業ディレクトリとつないで解き、画面から読み書きできる範囲（ワークスペース、共有ライブラリ、アプリの一時のディレクトリなど）と照らす。`golem migrate` の `--rule` には英小文字と数字で始まり英小文字、数字、ハイフンのみからなる規則名を複数回指定でき、`--list` は他のオプションや位置引数と併用できない。`golem new` の名前は、`/` を含まず、空でも `.` でも `..` でもない一つの名前に限り、作業ディレクトリとつないだ先に書けることを求める。`golem explain` の診断のコードは、Golem のコード（`^G[0-9]{5}$`）、プラグインのコード（`^[a-z0-9][a-z0-9_-]*/[a-z0-9][a-z0-9_.-]*$`）、または Emet のコード（`^emet/E[0-9]{5}$`）に限る。`pdf:<name>` の `<name>` は、小文字の ASCII 英字で始まり、残りが小文字の ASCII 英字、数字、ハイフンだけから成り、Windows の予約名（`con`、`prn`、`aux`、`nul`、`com1` から `com9`、`lpt1` から `lpt9`）に一致しない名前に限る（[ADR 0287](adr/0287-support-named-pdf-outputs.md)）。画面は、`shem render` に渡す dpi を四捨五入して整数にしてから渡す。
- 画面から渡すパスは、Rust の側で正規化してから、読み取りと書き込みの許可範囲と照らす。
- 設定のうち、`workspaces`、`libraryDir`、`golemPath`、`shemPath`、`ktavPath`、`ktavCatalogDir`（[ADR 0317](adr/0317-share-default-ktav-catalog-state.md)）、`sofelPath`、`paniniPath`（[ADR 0223](adr/0223-proofread-with-panini-as-an-experiment.md)）は Rust の側だけが足し、変える。画面からの保存では、ワークスペースを外すことと、パスを空にすることだけを受け付ける。ワークスペースを足す、共有ライブラリを選ぶか作る、ktav のカタログフォルダを選ぶ、バイナリを選ぶときは、Rust の側がネイティブのダイアログを開く。バイナリのパスを欄に打ったときは、Rust の側がネイティブの確認のダイアログを出し、はいのときだけ使う。`ktavCatalogDir` は、WebView から読み書きできる範囲には含めない（[ADR 0317](adr/0317-share-default-ktav-catalog-state.md)）。
- 権限は、Aleph が開くウィンドウ（`main`、`plain-*`、`pages-*`、`plot-*`、`tab-*`、`sheet-*`、`imelog-*`）に限って与える。`pages-*` は [ADR 0051](adr/0051-git-init-and-the-pages-window.md) で、タブを移した独立ウィンドウの `tab-*` は [ADR 0175](adr/0175-open-any-tab-in-a-separate-window.md) で、シートのタブを移したウィンドウの `sheet-*` は [ADR 0196](adr/0196-move-sheet-tabs-to-a-separate-window.md) で決めた。`sheet-*` と `tab-*` は同じ基本の権限を共有する（[ADR 0214](adr/0214-share-app-commands-between-sheet-and-tab-windows.md)）。
- ファイルツリーの取得（`list_tree`）やディレクトリ一覧の取得（`list_dir`）などのファイルシステム走査コマンドは、macOS TCC 確認待ちや低速なストレージによる UI メインスレッドの停止を防ぐため、Tokio のブロッキングスレッドプール（`blocking`）上で非同期に実行する（[ADR 0299](adr/0299-run-blocking-fs-commands-off-main-thread.md)）。
- アプリのコマンドも Tauri のアクセスの制御を通り、ウィンドウは、その種類に許したコマンドだけを呼べる（[ADR 0205](adr/0205-limit-app-commands-per-window.md)）。許さないコマンドを呼ぶと、Tauri はコマンドを動かさずに誤りを返す。`src-tauri/build.rs` の `COMMANDS` は `invoke_handler` に登録したすべてのコマンドを並べ、`src-tauri/permissions/windows.toml` はウィンドウの種類ごとの組（`window-main`、`window-plot`、`window-preview`、`window-imelog`、`window-tab`、`window-library`）を定める。`sheet-*` と `tab-*` は一つの capability に並べ、組 `window-tab` を共有する。`window-tab` は、シートとタブのウィンドウが使うコマンド（`config_load`、`read_bytes`、`page_preview_dir`、`png_sizes`、`temp_dir`、`tool`、`list_dir`、`open_pdf`、`project_font_specimens`、`render_font_specimen`、`read_text`、`write_text`）を許す（[ADR 0214](adr/0214-share-app-commands-between-sheet-and-tab-windows.md)）。`src-tauri/capabilities/` は、種類ごとの capability に、core の権限とその種類の組を一つ与える。どの組も、どのウィンドウでも呼ぶ `open_url`、`webview_crashed`、`webview_heartbeat`（[ADR 0226](adr/0226-recover-webviews-stuck-on-a-lost-gpu-process.md)）、`paste_text`、`copy_text` を許す。メインのウィンドウは、`assistant_local_ask`、`assistant_local_count`、`assistant_local_template_count` のほかのすべてを呼べる。この三つは登録したまま、どのウィンドウにも許さない（[ADR 0222](adr/0222-judge-plugin-permissions-in-plugin-approval.md)）。ほかの種類のウィンドウが呼べるのは、表示に要るコマンドだけである（たとえばプレビューの別ウィンドウは `config_load` と `read_bytes`）。Rust の側のウィンドウの名前の確かめ（プラグインの承認、ライブラリのウィンドウ）は、二つめの段として残す。
- 暦とガントチャートの計算を行う `plot_timeline` は、メインの `main`、プロット専用の `plot-*`、プロットのタブを移した `tab-plot-*` から呼べる。`tab-plot-*` では共有の `window-tab` に加えて、このコマンドだけを専用の capability で許す。[ADR 0266](adr/0266-limit-plot-timeline-calculations-to-plot-windows.md)
- ウィンドウのナビゲーションをアプリのページ（開発のときは開発のサーバー）に制限する。隔離フレームの `about:srcdoc` も許す（[ADR 0044](adr/0044-navigation-from-the-preview.md)）。`blob:` の URL へは移らない（[ADR 0208](adr/0208-close-html-injection-gaps-from-the-2026-12-07-audit.md)）。プレビューのリンクを押しても、ウィンドウは移らない。SVG の `<a>` が `xlink:href` だけを持つときも、同じリンクとして扱う（[ADR 0208](adr/0208-close-html-injection-gaps-from-the-2026-12-07-audit.md)）。`#…` はプレビューの中のその要素へ送り、`http` と `https` は URL を示して確かめてから既定のブラウザで開く（[ADR 0341](adr/0341-open-links-and-files-through-the-windows-shell-api.md)）。ウィキリンクと埋め込みの見出しは Aleph の中で開き、ほかのリンク（`file:`、相対のパスなど）は何もしない。`target="_blank"` と `window.open` も新しいウィンドウを開かない。

### 権限 ID

権限は、`<対象>.<操作>` の形の権限 ID で呼ぶ（[ADR 0118](adr/0118-name-runtime-permissions.md)）。対象と操作は、どちらも小文字の ASCII 英字で始め、小文字の ASCII 英数字とハイフンだけを使う。設定、エラーの表示、この仕様書は、ID を同じ綴りで書く。利用者に見せる説明の文は翻訳してよいが、ID の綴りは変えない。

権限 ID とその許可の判定の出どころは、プラグインの承認のモジュールにある Rust の権限の一覧（`src-tauri/src/plugin_approval.rs` の `PERMISSIONS`）である（[ADR 0222](adr/0222-judge-plugin-permissions-in-plugin-approval.md)）。ID は名前にすぎず、ID を知っていても許可は得られない。Rust は、要求の ID を一覧と照らし、確かめた対象と、生きているプラグインの通信路に対してだけ許可を出す。読み取りと書き込みは、別の ID として別々に判定する。次の表の ID の集まりは、Rust の一覧と同じであり、テストが照らし合わせる。

| 権限 ID | 許す操作 | 許す対象 | コマンドと引数 | 許可を出す条件 | 許可を失う条件 |
| --- | --- | --- | --- | --- | --- |
| `sheet.read` | シートのテキストを読む | 利用者が開いたか、表示を認めたシート | `plugin_sheet_access(channel, path, "sheet.read")` で許可を得て、`plugin_sheet_use(channel, path, grant, "sheet.read")` で確かめる | 通信路が生きていて、利用者がそのプラグインと対象に `sheet.read` を承認しており、対象が、画面から読める範囲（この節の初めの箇条書き）にあるファイルである | プラグインの通信路を閉じるか、承認を取り消す |
| `sheet.write` | シートのテキストを保存する | 利用者が編集できる状態で開いたシート | 使う操作なし | 許可を発行しない | — |
| `document.process` | 編集と取り消し、Markdown の解析、検査、整形、字数の集計 | 許した文書の内容と版 | 使う操作なし | 許可を発行しない | — |
| `lsp.use` | 文書の同期、診断の受信、補完、ホバー | 許したシートと、それが属するプロジェクトの LSP の接続 | 使う操作なし | 許可を発行しない | — |
| `preview.render` | 組版をし、表示に要る本文と画像を得る | 許したシートかプロジェクトの成果物 | 使う操作なし | 許可を発行しない | — |
| `git.read` | Git の状態と差分を読む | 許したワークスペース | 使う操作なし | 許可を発行しない | — |
| `plot.read` | プロットと予定日のファイルを読む | 許したプロジェクトの `plot.csv` と `plot-calendar.txt` | 使う操作なし | 許可を発行しない | — |
| `plot.write` | プロットと予定日のファイルを保存する | 編集を許したプロジェクトの同じ二つのファイル | 使う操作なし | 許可を発行しない | — |
| `clipboard.write-text` | プレーンテキストをコピーする | 利用者が押したコピーのボタンの対象 | 使う操作なし | 許可を発行しない | — |
| `file.open-external` | ファイルを別のアプリで開く | 利用者が右クリックのメニューで選んだ一つのファイルと、設定でそのプラグインと拡張子に選んだアプリの組 | `plugin_open_target(channel, path)` で参照を得て、`plugin_open_external(channel, reference)` で開く | 通信路が生きていて、参照がその通信路に出したまだ使っていないものであり、ファイルが参照を出したときと同じ（同じパスで、同じデバイスと inode）であり、設定にそのプラグインと拡張子のアプリがある | 参照を一度使うか、プラグインの通信路を閉じるか、ファイルが動くか、名前が変わるか、置き換わる |

表で「使う操作なし」の権限は、プラグインの項目の宣言としては受け付けるが、プラグインの承認は、承認の有無を問わずに許可を出さない。ある権限 ID と対象について記録した承認と拒否は、別の権限 ID の要求には使わない。それぞれの判定は、その権限を使うプラグインの操作を足す ADR が、許す対象と、Rust がそれを確かめる方法とともに決める（[ADR 0222](adr/0222-judge-plugin-permissions-in-plugin-approval.md)）。`file.open-external` は承認のダイアログを出さず、利用者が右クリックのメニューでファイルを選ぶことと、設定でアプリを選ぶことを、その権限を使う許しとする。この判定も、プラグインの承認のモジュールが行う（[ADR 0119](adr/0119-declarative-extension-points.md)）。

一覧に無い ID の要求は、操作をする前に拒む。大文字、空白、ほかの記号を含む ID も、知らない ID として拒む。拒んだときのエラーは、求めた ID をそのまま示す（例：「知らない権限 ID です：「Sheet.read」。プラグインの作者に、仕様書の権限 ID の一覧にある ID を使うよう知らせてください」）。権限が足りずに拒んだときのエラーは、求めた権限の ID と対象のパスを、文の後の括弧に示す（例：「この通信路には操作の許可がありません。拒否した権限は、ライブラリの「Aleph プラグイン」で取り消してから、もう一度操作してください（権限 ID：sheet.write、対象：/workspace/a.gm）」）。文の一覧は「[エラーと警告の文](#エラーと警告の文)」の「プラグイン」にある。

一度使った ID は、別の権限に使い回さない。許す操作や対象を広げるときは、新しい ID を割り当てる。使わなくなった ID は、上の表と Rust の一覧から除き、次の表に移す。廃止した ID は、一覧に無い ID と同じく拒む。

| 廃止した権限 ID | 置き換えた ID |
| --- | --- |
| `readSheetText` | `sheet.read` |
| `writeSheetText` | `sheet.write` |

## 画面の構成

画面は、左から次の順に並ぶ（[ADR 0005](adr/0005-layout-and-appearance.md)）。
画面の要素は、[用語集](glossary.md) の正式な名前で呼ぶ（[ADR 0082](adr/0082-ui-names-and-glossary.md)）。

- **リボン**：サイドバーに出すパネル（ファイル、ブックマーク、キーワード、検索、Git、診断、ゴミ箱）を切り替えるアイコンと、ライブラリを開くアイコン、プロットを開くアイコン、差分のタブを開くアイコン（Git の次）、設定を開くアイコン。同じアイコンをもう一度押すと、サイドバーを畳む。
  リボンのアイコン（以下、項目）は、「使えて未選択」「使えて選択中」「無効」の三つの状態で出す（[ADR 0098](adr/0098-ribbon-enabled-and-selected-states.md)）。使える項目は、選んでいるかによらず通常の文字色 `--text` で描き、選択中の項目だけに無彩色の背景 `--sel` とリボンの左端の線を付ける。無効な項目だけを `--faint` で薄く描き、マウスを乗せても強調しない。無効な項目は、表示中のものでも選択中として出さない。明暗のどちらのテーマでも、同じ変数で三つを区別する。
  項目は項目名をアクセシブルな名前に持つボタンで、選択中は `aria-pressed="true"`、無効なときは `disabled` を付ける。無効な項目は、マウスで押してもキーボードで押してもコマンドを実行しない。プロットと差分の項目は `view.plot` と `view.diff` の、パネルの項目は `view.sidebar.*` のコマンドの可否に従う（今はどのパネルのコマンドも常に使える）。項目は隠さず、プロットが無効ならツールチップに理由を出す。
- **サイドバー**：上の **ワークスペースバー** に、ワークスペースの名前とブランチを出す。名前を押すと、ワークスペースを切り替えるメニューが出る。その下に、リボンで選んだパネルを出す。
- **中央**：上に **ツールバー**、その下に **エディタの領域**、その下に **下部パネル**、いちばん下に **ステータスバー** を置く。エディタの領域には、一つか二つの **ペイン** を並べる。ツールバーは、既定では、エディタに効く「縦」「横」を左に、プレビューのタブを開く「プレビュー」のボタンを右に置き、その右に Golem のプロジェクトのシートならビルドのボタンを置く（[ADR 0058](adr/0058-build-from-aleph.md)、[ADR 0087](adr/0087-preview-in-a-tab.md)）。形式が持たない切り替えは出さない。並びは、設定の[ツールバーとメニュー](#ツールバーとメニューの設定)で変えられる。
  デバッグのビルド（`tauri dev` と `tauri build --debug`）では、ツールバーのタイトルの左に「dev」の印を出し、設定の見出しの版に「(dev)」を添える（[ADR 0052](adr/0052-show-the-debug-build.md)）。判定は Rust の `cfg!(debug_assertions)` による。リリースのビルドでは出さない。
- **右サイドバー**：添付、アウトライン、リンク、そのプロジェクトの共有ライブラリ、スタイル（[ADR 0254](adr/0254-style-panel.md)、「[スタイルパネル](#スタイルパネル)」）、正規表現スタイル（[ADR 0244](adr/0244-regex-style-inspector.md)、「[正規表現スタイル](#正規表現スタイル)」）のパネルを、上のアイコンで切り替える。ツールバーの右端のアイコン（ツールチップは「右サイドバー」）で畳む。

macOS のウインドウの左上にある閉じる、しまう、全画面のボタン（以下、ウインドウのボタン）は、タイトルバーを隠したウインドウの中身に重ねて出る。ツールバーとリボンは、このボタンを避けて置く（[ADR 0188](adr/0188-keep-the-toolbar-clear-of-window-buttons.md)）。
メインのウインドウは、`tauri.conf.json` の `trafficLightPosition` を `{ x: 13, y: 22 }` に固定し、ボタンの縦の中心をツールバーの縦の中心（上端から 20px）にそろえる。
その位置でのボタンの右端と下端は、macOS 27 で測った値を、CSS の変数 `--window-buttons-end`（73px）と `--window-buttons-bottom`（27px）として `style.css` の一か所で持つ。
サイドバーを閉じたとき、ツールバーの左の余白は `--window-buttons-end` に 8px を足し、リボンの幅 45px を引いた値になる。リボンの上の余白は `--window-buttons-bottom` に 8px を足した値である。
ウインドウの上端から `--window-buttons-bottom` に 4px を足した高さまで (以下、ウインドウのボタンの帯) は、リボンの右の境界線を引かず、リボンの背景をその右に来る領域の背景にそろえる（[ADR 0221](adr/0221-keep-the-ribbon-edge-clear-of-window-buttons.md)）。サイドバーを開いていれば `--lib`、閉じていれば `--bg` で、暗い配色でも同じ変数で描く。帯より下のリボンは、背景を `--bg-2` にし、右の境界線を引く。帯はリボンの疑似要素で境界線ごと覆って描くので、押す操作とウインドウを動かす操作はリボンのまま働く。
全画面ではウインドウのボタンが無いので、ツールバーの左の余白とリボンの上の余白を 10px に戻し、ウインドウのボタンの帯を描かない。リボンは上端から `--bg-2` で塗り、右の境界線を上端から引く。全画面かどうかは、ウインドウの大きさが変わるたびに `isFullscreen()` で調べ、根の要素の `fullscreen` の class で示す。

ツールバーの項目は、書き手が足し、外し、並べ替えられる（[ADR 0199](adr/0199-customize-the-toolbar-and-context-menus.md)）。
項目は、組み込みの項目、コマンドの項目、区切りの三種類である。
組み込みの項目は、サイドバー（`toolbar.sidebar`）、縦と横（`toolbar.orientation`）、タイトル（`toolbar.title`）、プレビュー（`toolbar.preview`）、ビルド（`toolbar.build`）、ほかの操作（`toolbar.moreActions`）、右サイドバー（`toolbar.rightSidebar`）の七つで、要素と押したときの振る舞いは変わらない。
サイドバー、タイトル、右サイドバーは、いつも出す。
縦と横は開いているシートがすべて縦に組めるとき、プレビューはプレビューを出せるとき、ビルドはシートがプロジェクトに属するとき、ほかの操作はメニューに出すコマンドのうち使えるものが一つ以上あるときだけ出す。
コマンドの項目は、[コマンド](#コマンドとコマンドパレット)を ID で指し、コマンドのアイコンか、アイコンが無ければ名前を出すボタンである。
ボタンは、コマンドの名前を `aria-label` に、名前と今の割り当ての初めのキーをツールチップに持つ。
コマンドが使えないときは `disabled` を付け、マウスでもキーボードでも実行しない。押すと、コマンドパレットから選んだときと同じ処理で一度だけ実行する。
登録されていないコマンド（止めたプラグインのものなど）の項目は出さず、設定には残す。
区切りは細い縦の線で、先頭、末尾、ほかの区切りの隣になるもの（隣の項目が出ないためにそうなるものを含む）は出さない。

ツールバーの並びは、`config.json` の `toolbar` に項目の ID（区切りは `-`）の配列で置く。
`toolbar` が無いときは、七つの組み込みの項目をこの順に出す。
`toolbar` を持つ書き手には、後の版で足した組み込みの項目は出ず、設定の「追加」から選ぶ。
タイトルは並びにちょうど一つあり、外せない。タイトルは、ほかの項目が使わない幅を占め、120px より狭くならない。それでも収まらない項目は、ツールバーの右端からはみ出して見えなくなる。

ツリーの右クリックなどで出す共通のメニューは、WebView の可視領域に収める（[ADR 0095](adr/0095-keep-context-menus-in-viewport.md)）。配置領域は可視領域の各辺から 4 ピクセル内側とする。幅または高さが 8 ピクセル未満の軸では、その軸の余白を取らない。

メニューの幅と高さを配置領域の寸法以下に制限してから、実際の寸法を測る。メニューを開いた行やボタンをアンカーとする。横はアンカーの左端に合わせ、はみ出すときは配置領域内に移す。縦はアンカーの下から 4 ピクセル空けて置く。下に収まらなければ 4 ピクセル空けて上に置き、どちらにも収まらなければ配置領域内に移す。

長いラベルは折り返す。全項目が見えなければメニュー内をスクロールして選ぶ。可視領域が変わると位置を計算し直し、閉じると監視を解除する。

非モーダルのポップオーバー（ドロップダウンメニュー、コンテキストメニュー、ドリルダウンメニュー、カスタム選択メニュー、コマンドパレット、辞書パネル、Canvas ホバー、ビルド設定ポップアップ、DOM 差分ホバー）は、共通の仕組み（`dismissOnOutside`）で閉じる（[ADR 0314](adr/0314-dismiss-popovers-on-outside-press-and-blur.md)）。外側押下は `document` の捕捉フェーズで主ボタン（`button === 0`）の `pointerdown` と `mouseup` を監視し、既定動作と伝播を止めずに閉じるため、`pointerdown` で互換マウスイベントを抑止する操作面（Canvas エディタ、ガター、フォント一覧のキャンバス）でも即座に閉じ、クリック先の処理がそのまま進む。副ボタン押下（`button !== 0`）、ポップオーバー本体内、およびアンカー内（ドロップダウン、カスタム選択メニュー、ビルド設定ポップアップ）の押下では閉じず、開いたまま同じアンカーを再押下すると開き直さずに閉じる。`window.blur` でも閉じるため、別ウィンドウへの切り替えや `<iframe>` 内へのクリックでも残り続けない。`Escape` は IME 変換中（`isComposing` または `keyCode === 229`）を無視し、モーダルダイアログと共有する LIFO スタックの最上位にある有効な項目だけが処理して既定動作と伝播を止める。ピン止め中の Canvas ホバーは外側押下と `window.blur` では残し、`Escape` で閉じる。コマンドパレットは表示直後 400ms の遅延押下ガードを保ち、その間の押下を無視して入力欄のフォーカスを維持する。ビルド設定ポップアップは負の座標（`clientX < 0 || clientY < 0`）の押下を無視し、閉じた時点で直ちに監視を解除する。

知らせは、一つの **通知** の仕組みで出す（[ADR 0064](adr/0064-unified-notifications.md)）。

- 通知は、ウィンドウの右下、ステータスバーの上に、下から上へ積む。幅は 360 ピクセル（狭いウィンドウではウィンドウの幅から余白を引いた幅）とする。
- 一つの通知は、重大さ（情報、警告、エラー）のアイコン、文（複数行でよく、選んでコピーできる）、0 個から 3 個のボタン、閉じるボタン（×）を持つ。ボタンを押すと、その操作を行い、通知を閉じる（閉じない指定のボタンもある）。
- **時間で消える通知** は 5 秒で消える。ポインタが上にあるあいだは数えるのを止め、離れてから 5 秒を数えなおす。**消えない通知** は、× を押すか、ボタンで閉じるか、「すべて閉じる」を押すか、それを出した機能が閉じるまで残る。失敗の知らせ（Git の add とコミットと pull と push の失敗、ビルドの失敗とエラー、`golem fmt` と `golem new` の失敗、プラグインの誤り、Finder で表示できない、画像を書けない、ウィンドウを開けない、ブックマークの行き先がない、ゴミ箱から戻せない、プロットを開けない、異体字を差し込めない、文字スタイルを足せない）は、エラーの消えない通知とする。頼まれた操作を、ファイルや原稿の今の状態のためにしなかったこと（ゴミ箱に移せない、同じ名前がある、JSON に誤りがあって整形しないなど）は、警告の時間で消える通知とする。入力や選択を促す案内、結果、「無い」という答えは、情報の時間で消える通知とする。
- 同じ鍵の通知を出すと、前のものを置き換える。一度に見せるのは 4 つまでとし、超えたときは古い時間で消える通知から閉じる。消えない通知は閉じず、新しい 4 つを見せ、上に「ほか n 件の通知」を出す。押すと全部を見せる。
- 同じ通知は、一つに **重ねる**（[ADR 0224](adr/0224-dismiss-all-toasts.md)）。鍵とボタンを持たず、進み具合の通知でも画面に出さない通知でもない通知は、重大さ、消えるか、文の組を鍵（`same:` で始まる **重ねる鍵**）として持つ。同じ重ねる鍵の通知が画面にあるときだけ、それを置き換えて回数を一つ増やす。画面に無いとき（閉じたか、時間で消えたとき）は、回数 1 の新しい通知として出し、「通知」のタブにも新しい行を足す。置き換え、時間で消える通知の 5 秒の数えなおし、× で閉じたときの確認済みは、同じ鍵の通知と同じとする。回数が 2 以上の通知は、下に少しずつずらした縁を最大で二枚描き、右上に「n 件」を出す。メインのウィンドウの履歴は、ほかのウィンドウから受けた通知のうち、出どころ（ウィンドウとその読み込み）と重ねる鍵が同じものを一行にまとめ、メインのウィンドウ自身の通知とはまとめない。出した側が与える鍵は、`same:` で始めない。
- 画面にある通知（「ほか n 件の通知」に隠れたものと進み具合の通知を含む）が二つ以上のとき、積み重ねのいちばん上の行に「すべて閉じる」を出す（[ADR 0224](adr/0224-dismiss-all-toasts.md)）。この行は「ほか n 件の通知」を「すべて閉じる」の左に並べ、積み重ねがスクロールしても上の端に残る。押すと、押したウィンドウの画面にある通知を、古いものから順に × と同じ閉じ方で閉じる。通知のボタンの操作は行わず、ほかのウィンドウの通知は閉じない。閉じた後に出た通知は、ふたたび 4 つまでを見せる。
- 文の内容の高さが行の高さ（1.5em）の 6 倍を超える **長い文** は、6 行の高さで折りたたんで出し、文の下に下線付きの「すべて表示」を出す（[ADR 0111](adr/0111-fit-long-notifications-on-screen.md)）。押すと文を展開して「折りたたむ」に変え、もう一度押すと折りたたむ。長い文かは描いた後に文の `scrollHeight` で測る。折りたたみか展開かは通知の鍵ごと（鍵が無ければ id ごと）に持ち、画面にある通知を同じ鍵で置き換えたときと `Handle` の `update` で文を変えたときは引き継ぎ（長い文かは測り直す）、通知が画面から消えると捨てる。
- 通知の積み重ねの見せる範囲の高さは、ウィンドウの高さから 46 ピクセルを引いた高さまでとし、超えるときは積み重ねを縦にスクロールする。スクロールできるあいだは積み重ねの全体がポインタを受け（スクロールできないあいだは子の通知だけが受ける）、新しい通知が出たときとスクロールできるようになったときは、いちばん新しい通知まで下にスクロールする。展開した文は、さらに 96 ピクセルを引いた高さまでとし、超える分は文の中でスクロールする。アイコン、×、進み具合の棒、ボタン、「折りたたむ」は文と一緒にスクロールしないので、通知の上の端を見せれば × を押せる。
- **進み具合の通知** は、文に加えて、進み具合の棒（0 から 1 の値）と件数の文を持つ（[ADR 0078](adr/0078-accept-drops-on-the-tree.md)）。同じ鍵で出しなおすと、トーストを増やさずに、その場で値を変える。閉じた後に値が変わっても、もう一度は出さない。通知のタブの履歴にも、未確認の数にも入れず、置き換えた結果の通知だけを残す。
- **待ちの通知** は、手動のビルド、ゲラ PDF の書き出し、「原稿に変換」の変換が 500 ミリ秒を超えたときに出し、重大さのアイコンの代わりに回る印を、文の後に経過の秒を出す（[ADR 0354](adr/0354-show-waits-longer-than-500-ms.md)）。時間では消えず、履歴にも、未確認の数にも入れない。結果の通知を同じ鍵で出し、印を置き換える。閉じても処理は止めず、待ちの通知はもう一度は出さず、結果の通知は出す。「原稿に変換」の待ちの通知だけは「中止」のボタンを持ち、閉じた後にもう一度「原稿に変換」を選ぶと出しなおす（[ADR 0374](adr/0374-go-on-when-a-latex-import-stops.md)）。秒が変わるときは、秒の文字だけを書き換え、読み上げない。手動のビルドの待ちは、ステータスバーにも回る印と秒で出す（[ビルド](#ビルド) の節）。
- **画面に出さない通知** は、通知の履歴にだけ残し、未確認の数に入れる。トーストは出さない（[ADR 0185](adr/0185-skip-nested-repositories-when-staging.md)）。
- ページのプレビューとプロットの別のウィンドウも、同じ通知を出す。それらの通知は、メインのウィンドウの履歴にも入る。別ウィンドウで利用者が消えない通知を閉じると、メインのウィンドウでも確認済みになる（[ADR 0106](adr/0106-acknowledge-dismissed-sticky-notifications.md)）。メインのウィンドウは、ほかのウィンドウから受けた通知のうち、種類（`level`）が `info`、`warning`、`error` のどれでもないものと、番号（`id`）が 0 以上の整数でないものを捨てる（[ADR 0208](adr/0208-close-html-injection-gaps-from-the-2026-12-07-audit.md)）。
- macOS で、あるウィンドウの WebView のコンテンツのプロセスが落ちると、Rust の側は、そのウィンドウの名前と時刻（UNIX 時刻の秒）を標準エラー出力のログに書き、落ちたことを覚えてから、その WebView を読み直す（[ADR 0187](adr/0187-light-page-previews-and-recover-from-webview-crashes.md)）。メイン、本文とページのプレビュー、プロットのどのウィンドウも同じ扱いとする。読み直したページは、起動の処理の中で Rust に直前に落ちたかを尋ね、落ちていれば、そのウィンドウだけにエラーの消えない通知を一つ出す。文は「画面の処理が止まったので、読み込みなおしました。ページの多いプレビューを開いていた場合は、プレビューを閉じてから開きなおしてください。保存していない変更は、自動保存の時点まで戻っている可能性があります。」とする。尋ねた後、Rust の側は落ちたことを忘れるので、通知は一度だけ出る。落ちる前の編集の途中の状態は戻さない。Linux と Windows では、この扱いをしない。
- macOS で、WebView が GPU のプロセスを失って止まり、コンテンツのプロセスは生きたまま画面が白くなったときも、Rust の側が見つけて戻す（[ADR 0226](adr/0226-recover-webviews-stuck-on-a-lost-gpu-process.md)）。見つけるのはページの心拍が途切れたことによるので、止まった原因は区別せず、負荷でページが 30 秒以上動かないだけでも、下の処置をする。
  - どのウィンドウのページも、起動の処理の中ですぐに一つ、その後は 5 秒ごとに、Tauri のコマンド `webview_heartbeat` で心拍を送る。`document.visibilityState` が `visible` になったときにも、すぐに一つ送る。Rust の側は、送ってきた WebView の名前（ウィンドウの名前と同じ）と、受けた時刻を覚える。
  - Rust の側は見張りのスレッドを一つ持ち、1 秒ごとに、開いているすべての WebView を調べる。閉じた WebView の記録は、そのときに消す。ウィンドウが見えているか（`NSWindow` の `occlusionState` に `NSWindowOcclusionStateVisible` が含まれ、最小化されていない）と、GPU とコンテンツのプロセスの PID（private のメソッド `_gpuProcessIdentifier` と `_webProcessIdentifier`。`respondsToSelector:` で確かめ、無いときと 0 のときは PID が無いものとする。GPU の PID は 0 のとき前の値を保つ）は、main thread で読んで記録に置き、見張りのスレッドは main thread を待たない。時刻は `std::time::Instant` で測る。
  - **見え続けた時間**（見えるようになってからの時間）と、**黙った時間**（最後の心拍、最後の処置、見張りがその WebView を初めて見つけた時刻のうち、いちばん遅いものからの時間）が、どちらも 30 秒以上になった WebView を、止まったとする。前の見張りから 5 秒より長くあいたときと、main thread で読んだ記録が 5 秒より古いときは、止まったとせず、見え続けた時間を 0 から数え直す。見えなくなったときも 0 から数え直す。
  - 止まった WebView には、WebView ごとの段に従って処置をする。段 0 では、処置に使える GPU の PID があれば `gpu`（GPU のプロセスに `SIGKILL` を送る。段 1 へ）、無ければ `webcontent`（その WebView のコンテンツのプロセスに `SIGKILL` を送る。段 2 へ）とする。段 1 では `webcontent`（段 2 へ）、段 2 でも `webcontent`（段 3 へ）とする。段 3 では何も終わらせずに `give up` としてログに書き（段 4 へ）、段 4 では何もしない。コンテンツのプロセスが終わると、上の [ADR 0187](adr/0187-light-page-previews-and-recover-from-webview-crashes.md) の読み直しと通知が働く。`gpu` だけで戻ったときは、通知を出さない。
  - `SIGKILL` は、`proc_pidpath` で得た実行ファイルのパスが、`gpu` では `com.apple.WebKit.GPU.xpc/Contents/MacOS/com.apple.WebKit.GPU` で、`webcontent` では `com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent` で終わるプロセスにだけ送る。パスが得られないプロセスと、PID が無いときは送らない。処置に使える GPU の PID は、このパスに合い、まだ処置で終わらせていないものとし、同じ PID には一度しか送らない。送れなかったときも、送らなかったときも、段は進める。
  - 段は、見えなくなっても、数え直しても保つ。最後の処置から 10 分のあいだ処置をしなかったときに、段 0 に戻す。
  - 処置をするたびに、標準エラー出力のログに一行を書く。行は WebView の名前、時刻（UNIX 時刻の秒）、処置の名前を含み、`gpu` と `webcontent` では、終わらせようとした PID と、送れたか（送れなかったときは誤りの番号）も含む。Linux と Windows では、この扱いをしない。
- WebKit の GPU のプロセスが終わると、ページを読み直さなくても、そのプロセスが持っていた Canvas の絵は透明になり、ページには知らせが来ない。エディタは、本文の字を描いた画面外の Canvas を使い回すので、描くたびに絵が残っているかを確かめ、失われていれば本文の字を描き直す。
- 「ウインドウ」のメニューの「画面を再読み込み」で、アプリを終えずにメインウィンドウの WebView だけを読み直す（[ADR 0135](adr/0135-reload-the-main-window.md)）。項目は開発版と製品版の両方にあり、⌘R は開発版にだけ割り当てる。メインウィンドウが無いあいだは、項目を選べない。どのウィンドウが前にあっても、読み直すのはメインウィンドウだけで、ライブラリと別のウィンドウは読み直さない。
  - 保存していない編集があれば、「保存して再読み込み」と「キャンセル」を尋ねる。保存はふつうの保存の処理で行い、整形と Git のコミットはしない。保存の後、タブと選んでいるペインを含む `ui` を、待たずに `config.json` に書く。
  - 保存とその書き込みがすべて成功したときだけ、メインウィンドウを一度読み直す。キャンセルしたとき、保存できなかった編集が残ったとき、書き込みに失敗したときは、読み直さず、画面と編集をそのまま残す。尋ねているあいだ、保存しているあいだ、読み直しを始めた後に再び選んでも、尋ねる画面も読み直しも重ねない。
  - 読み直した後は、起動したときと同じ処理で、ワークスペース、タブ、選んでいたペインを戻す。取り消しの履歴は残らない。

外観は、設定の「一般」の「外観」で「OS に合わせる」「ライト」「ダーク」のどれかを選ぶ（[ADR 0099](adr/0099-explicit-light-and-dark-appearance.md)）。

- `config.json` の `theme` に `auto`、`light`、`dark` のどれかを保存する。既定は `auto` とし、欠けた値と不明な値は `auto` として読む。設定の画面は、保存してある値の選択肢を、選ばれた状態で出す。
- `light` と `dark` は、OS の外観が変わっても保つ。`auto` のときだけ、OS の外観の変更を開いている全ウィンドウに反映する。
- 選んだ値の保存に成功したら、メイン、本文のプレビュー、ページのプレビュー、プロットの各ウィンドウに知らせ、すべてを同じ外観にする。新しく開くウィンドウと再起動の後も、保存した値を使う。
- 保存に失敗したら、エラーの通知を出し、全ウィンドウと設定の値を直前の保存値に保つ。
- 外観の色を使う図（Mermaid の図）は、外観が変わると描き直す。プレビューのスクロールの位置は保つ。
- 外観を変えても、変わるのはアプリの色だけで、原稿の文字列、組版の色の指定、PDF などの書き出しの色は変えない。ウィンドウごとの外観、カスタムのテーマ、時刻による切り替えは持たない。

アクセントの色は彩度を落とした黄土色とし、選択の背景は無彩色とする。
サイドバーと右サイドバーの表示の状態（どのパネルか、畳んだか）、縦と横、プレビュー、開いたフォルダ、ワークスペースと、ページとガントの拡大率は、アプリの設定の `config.json` の `ui` に置き、次に起動したときに戻す（[ADR 0004](adr/0004-workspaces-and-projects.md)）。画面の状態の鍵は、`sidebarPanel`、`showSidebar`、`rightSidebarPanel`、`showRightSidebar`、`vertical`、`previewMode`、`pageScopes`、`expanded`、`workspace` である。書くのはメインのウィンドウで、変わってから 0.5 秒後に、変わったときだけ書く。プレビューとプロットのウィンドウは、自分の拡大率の変更をメインのウィンドウに送る。

[ADR 0082](adr/0082-ui-names-and-glossary.md) より前の版が書いた `config.json` は、読むときに古い名前を新しい名前に読みかえる。`ui` の鍵 `left`、`showLeft`、`right`、`showRight`、`side`、`showProblems`、`problemsHeight`、`problemsTab` は、順に `sidebarPanel`、`showSidebar`、`rightSidebarPanel`、`showRightSidebar`、`previewMode`、`showBottomPanel`、`bottomPanelHeight`、`bottomPanelTab` として読む。`bottomPanelTab` の値 `notes` と `build` は、`notifications` と `build-log` として読む。`keyBindings` と `ui` の `recentCommands` のコマンドの ID `view.toggleLeft`、`view.toggleRight`、`view.left.<パネル>`、`view.right.<パネル>`、`view.problems` は、順に `view.toggleSidebar`、`view.toggleRightSidebar`、`view.sidebar.<パネル>`、`view.rightSidebar.<パネル>`、`view.bottomPanel` として読む（`view.left.<パネル>` は [ADR 0083](adr/0083-rename-sidebar-panel-command-ids.md)）。読みかえて同じ ID が二つになる最近使ったコマンドは、最初の一つだけを残す。古い名前と新しい名前の両方があるときは、新しい名前の値を使う。書くときは新しい名前だけを書くので、古い名前は次に書くときに消える。読みかえの表は `app/legacy-names.ts` だけに置く。

エディタは Canvas のエディタだけである（[ADR 0236](adr/0236-make-the-canvas-editor-the-only-editor.md)）。
テキストとして開く形式（`TEXT_KINDS`。gm、md、txt、tex、emet、toml、csv、tsv、svg、mmd、json、jsonc、json5、jsonl）のうち、csv と tsv は表で開き、ほかは Canvas のエディタで開く。一つのシートのタブでも、複数のシートを連ねたタブでも、別ウィンドウのシートでも同じである。
表は、一行目を含む本文のすべての行を表の行として出し、セルの数が足りない行は空のセルで埋めて出す。セルを書き換えると、表の行とセルを `writeDelimited` で書いた本文にする。「行を足す」は末尾に空の行を足す。行と列を消す、途中に足す、動かす操作は無い。

通常の CSV・TSV の表とプロットは、WebView 内で動く同じ Rust の WebAssembly 実装で行とセルを読み書きする。プロットの固定の列のキーの並び、CSV からプロットへの解釈、プロットから CSV への書き出し、セルの分割も、同じ WebAssembly 実装で同期的に行う（[ADR 0280](adr/0280-run-plot-data-rules-in-the-webview-rust-core.md)）。ウィンドウは表を開く前に変換処理を読み込む。通常の表のセル編集、貼り付け、行の挿入は、同じイベント内で変換したテキストを既存の変更通知に渡す。変換にネイティブ IPC は使わない。[ADR 0264](adr/0264-share-the-rust-delimited-text-codec-in-the-webview.md)

設定に描画方式の項目は無い。`config.json` の `editorRenderer` は、どの値でも読むときに捨て、書くときには書かない。
本番版も開発版も Canvas のエンジンの Wasm を同梱し、`npm run dev` と `npm run build` は先に `scripts/build-canvas.sh` で Wasm を作る（[ADR 0139](adr/0139-offer-canvas-editor-in-production.md)、[ADR 0236](adr/0236-make-the-canvas-editor-the-only-editor.md)）。
エンジンがビルドに入っていないときは、エディタの場所に「Canvas エディタのエンジンがビルドに入っていません」で始まる、Aleph の不具合の文を出す。

設定のセレクトと数値入力は、枠の高さを 24 CSS px にそろえる。
セレクトの最小幅は 120 CSS px とする（[ADR 0141](adr/0141-size-settings-selects.md)）。

すべての画面の操作部品（`<button>`、`<input>`、`<textarea>`、`.btn`、`.iconbtn`、`.toggle`、`.seg span`、カスタム選択メニュー）は、OS や WebView の既定外観のままにせず、共通のスタイル（`appearance: none`、テーマ変数による前景色と背景色と境界線色、`:focus-visible` のフォーカス表示）を持つ（[ADR 0291](adr/0291-style-all-ui-controls-and-enforce-minimum-target-size.md)）。
選択肢を開く UI にはネイティブの `<select>` を使わず、トリガーボタン（`type="button"`、`aria-haspopup="listbox"`、`aria-expanded`）と `role="listbox"` および `role="option"` のポップアップメニューからなるカスタム選択メニューを使う。
カスタム選択メニューのポップアップは、上下矢印キー、Home、End、Enter、Space、Escape、および画面端での位置補正に対応する。
すべての有効な対話的 UI 要素（文章中のインラインリンクを除く）は、要素自身または結び付いた `<label>` のヒット領域を幅 24 CSS px 以上かつ高さ 24 CSS px 以上とし、操作ラベルと補助テキストの文字サイズは 11 CSS px 以上とする。

## コンテキストメニュー

Aleph のウィンドウで右クリックか Control＋クリックをすると、操作対象に応じたメニューを表示する。
項目のない場所ではメニューを出さない。
メニューの外を主ボタンで押すとメニューが閉じ、押した場所の処理が続く。
Canvas の本文を押した場合はキャレットがその位置へ移る（[ADR 0143](adr/0143-dismiss-context-menus-on-outside-press.md)、[ADR 0314](adr/0314-dismiss-popovers-on-outside-press-and-blur.md)）。
本文では、選択内の右クリックで選択を保ち、切り取り、コピー、貼り付けなどを実行できる。
Golem の原稿（`.gm`）と Emet（`.emet`）では、Golem LSP がその位置に返した編集を「コードアクション」に加える。
選択内で開くと、選択範囲全体を LSP に渡す。
ルビのコードアクションも、二字以上の選択の全体を一つの `range` で頼む（[ADR 0131](adr/0131-use-group-ruby-for-multi-character-selection.md)）。
エディタにフォーカスがあるときは、Shift＋F10 またはコンテキストメニューキーでカーソル位置のメニューを開く。
原稿と Emet のシンボルのメニューから、LSP が返した定義や参照を開き、名前の変更を依頼できる。ポインターを重ねた位置に型情報があれば、ホバーに表示する（[ADR 0132](adr/0132-expose-lsp-symbol-operations-in-context-menus.md)）。ホバーには定義の欄も出し、⌘-クリックとコマンド「定義へ移動」でも定義へ移れる。詳しくは「エディタ」の「定義の欄と定義への移動」に書く（[ADR 0277](adr/0277-show-definitions-in-symbol-hovers-and-emet-inlay-hints.md)）。
プロジェクト直下の `style.toml` と `manifest.toml` でも、Golem が対応する名前の定義や参照を開き、名前の変更を依頼できる。ポインターを重ねると、Golem が返した型や種類が出る。

Golem が改名の事前確認に対応している場合は、Golem が改名できると返した位置だけに「名前の変更」を出し、入力欄に現在の名前を入れる。型の定義の問い合わせに有効なプロジェクト内の位置が返った場合は「型の定義へ移動」を出す。候補が複数あれば一覧から選ぶ。問い合わせの前に未保存の変更を送り、応答までに文書や対象の位置が変わったときは応答を使わない（[ADR 0134](adr/0134-use-project-names-and-type-navigation.md)）。

ファイルツリーの本文シートは、メニューから別ペインに開ける。
shem で描けない PDF は、既定の PDF アプリで開ける。 [ADR 0129](adr/0129-app-context-menus.md)

`.emet` ファイルの行、タブ、およびエディタの右クリックメニューには「Wasm に変換」を置く（[ADR 0252](adr/0252-build-emet-wasm.md)）。
メニューを開いた時点の単一の `.emet` ファイルを対象とし、未保存の変更は保存して実行するか中止するかを確認する。
同梱した `emet` を `suite.lock.toml` の SHA-256 で検証した上でシェルを介さず環境変数を引き継がずに実行し、欠落やハッシュ不一致のときは `PATH` 上の別版を使わずに理由を示して無効にする。
出力先はプロジェクト内の `build/wasm/` に元の相対階層を保って末尾を `.wasm` に替えたパスとし、プロジェクト外では保存先ダイアログで選ぶ。
同名の既存ファイルがあるときは確認してから一時ファイルを検証して原子的に配置し、同じ出力先への二重実行を防ぐ。
成功時は出力先と SHA-256 を通知し、失敗・取消・実行前の変更検出時は既存の出力を保って、失敗時の診断と原稿位置を下部パネルの「問題」タブに示す。

メインウィンドウのコンテキストメニューは、用途ごとのグループを親項目の横に独立したサブメニューパネルとして開く。
右向きの矢印がある行へポインターを重ねて短い遅延（150ms）が過ぎるか、クリック、フォーカス上の Enter、空白キー、または右矢印を押すと、そのグループの内容を別パネルで開く。
別の兄弟項目へポインターを移すと開いていたサブメニューとその子孫は閉じ、左矢印で現在のサブメニューを閉じて親パネルの対応するグループ行へフォーカスを戻す。
上下矢印は区切りと無効な項目を飛ばし、Escape とメニュー外での主ボタン押下は開いているすべてのパネルを閉じて、Escape ではメニューを開く前の要素にフォーカスを戻す（[ADR 0257](adr/0257-drill-down-context-menus.md)、[ADR 0300](adr/0300-cascade-context-submenus-on-hover.md)）。

| 対象 | 最初の一覧 | グループ |
| --- | --- | --- |
| 本文とコード | 切り取り、コピー、貼り付け、すべて選択のうち使えるもの | 辞書を引く、文字と組版、校正、シンボル、コードアクション |
| ファイル | 開く、別ペインで開く、名前を変えるのうち使えるもの | ファイル操作、章、書き出し |
| フォルダとプロジェクト | 名前を変える | 新規作成、ファイル操作、並べ替え、書き出し |
| タブ | タブを閉じる | 移動と表示 |
| 診断の印 | 診断の詳細を表示 | 修正候補 |

組み込みの操作の後に、利用できるプラグインの項目を「プラグイン」にまとめる。
本文のシンボルとコードアクションは、それぞれの結果が届いたら対応するグループを更新する。
結果が届く順序に関わらず、グループは表の順に並ぶ。
別の対象に切り替えた場合や、メニューを閉じた後に届いた結果は表示しない。

本文、ファイルツリー、タブのメニューの末尾には、書き手が選んだコマンドとグループの並び（以下、利用者の節）を置く（[ADR 0199](adr/0199-customize-the-toolbar-and-context-menus.md)、[ADR 0257](adr/0257-drill-down-context-menus.md)）。
利用者の節は、`config.json` の `contextMenus` に、場所（`editor`、`tree`、`tabs`）ごとのコマンド ID、区切り（`-`）、グループの配列として保存する。
実行できるコマンドを設定の順に、名前と割り当ての初めのキーで表示する。
子のないグループは消し、先頭、末尾、連続した区切りは整理する。
利用者の節に表示できる項目が無いときは、その節と直前の区切りを表示しない。
選ぶと、コマンドパレットから選んだときと同じ処理で実行する。
コマンドは、右クリックした後の状態に対して動き、右クリックした行、タブ、位置を受け取らない。
ファイルツリーでは右クリックでシートの行が選択に入るので、選択に対して動くコマンドはその行に対して動く。

組み込みとプラグインの項目は、設定の見本に表示する。
別ウィンドウでは、それぞれのウィンドウに定めた操作を表示する。

## 選択のダイアログ

「シートの形式」「シートの種類」「ショートカットの有効範囲」のように、並べた選択肢から一つを選ばせるダイアログは、選択肢の段と「やめる」の段を分ける（[ADR 0278](adr/0278-separate-choices-from-cancel.md)）。
選択肢は上の段に左から並べ、入りきらなければ折り返す。選択肢が二つ以上のときは、どれも主のボタンとして塗らず、同じ見た目で並べる。「足す」「確定」のように選択肢が一つの確認では、その一つを主のボタンにする。
「やめる」は、区切りの線の下の段に一つだけ置く。取消はこの「やめる」かダイアログの外を押して行い、選択肢に取消の文言を入れない。
Esc で閉じられるのは、シートとフォルダを作るときのダイアログ（「シートの形式」「シートの種類」）だけである。Esc は「やめる」と同じに働き、その打鍵はキーの割り当てに渡らない。変換中の Esc では閉じない。ほかの選択のダイアログは Esc で閉じない。

## ワークスペースとプロジェクト

**ワークスペース** は、設定で登録したディレクトリである（[ADR 0004](adr/0004-workspaces-and-projects.md)）。
複数を登録でき、ワークスペースバーの名前から切り替える。
ワークスペースの中で `manifest.toml` を持つディレクトリを、深さによらず **プロジェクト** とする。ワークスペースのルートが `manifest.toml` を持つときは、ルートそのものがプロジェクトで、ツリーの先頭にその行を開いたまま出す。
ほかのプロジェクトの中にあっても、一つのプロジェクトとする（[ADR 0355](adr/0355-preview-the-projects-inside-a-book.md)）。
ただし、プロジェクトの直下の `build/` の中の `manifest.toml` は、組んだ結果の写しなので数えない。
シートは、それを含む一番内側のプロジェクトに属する。
原稿への変換、アシスタント、ライブラリからの写し、移動の前の調べも、同じ決まりでプロジェクトを決める。
`manifest.toml` は Rust が読み、画面はその結果を使う。Rust が読むのは、`chapters` が決める章の並びと章ごとの `paragraph-separator`、`[source]` の `paragraph-separator` である。ゴミ箱に移すときに `chapters` から章の項目を外す処理と、戻すときに入れ直す処理も Rust が行う。
ファイル自身の `@manifest` に書いた `paragraph-separator` だけは、入力のたびに字数を数え直すので、画面の側で読む（[ADR 0116](adr/0116-own-domain-logic-in-rust.md)）。

現在のワークスペースの名前を押して操作メニューを開くか、コマンドパレットで「Golem プロジェクトに初期化」を選ぶと、ルート自体をプロジェクトにできる。
ルートまたはその配下に既存のプロジェクトがある場合、走査できない箇所がある場合、生成先に衝突がある場合は、対象のパスと理由を出して中止する。

初期化では、Golem がルート外で生成したファイルを `golem lint` で検証してから、既存の項目を上書きしないよう配置する。
既存の通常フォルダは配置先として使い、生成した `manifest.toml` は最後に公開する。
配置が失敗した場合は、この操作で作成した項目のうち変更されていないファイルと空のフォルダを取り除き、戻せない項目を理由とともに通知する。

初期化後はルートをツリーでプロジェクトとして表示する。
開いていたシートは同じタブと本文を保ち、プロジェクトの所属と組版設定、LSP、プレビューを更新する。
新しいプロジェクトの章は生成された `manifest.toml` に従う。
共有ライブラリから不足するフォントを既存ファイルを保って補い、用意できなかったフォントは初期化結果と別に知らせる（[ADR 0101](adr/0101-initialize-workspace-root-as-golem-project.md)）。

サイドバーのファイルのパネル（リボンの「ファイル」）には、ワークスペースの **ファイルツリー** を出す。

- `.` で始まるファイルとフォルダは既定では表示しない。「隠しファイルを表示」をオンにすると表示する。`.gitignore` の対象ファイルは既定では表示し、設定の「.gitignore 対象のファイルを表示」をオフにすると配下の規則、ディレクトリ指定、否定パターンに従って隠す。両方に該当する項目は両方の表示設定がオンのときだけ表示する。設定が欠けているか真偽値以外なら既定値を使い、変更は直ちに反映する（[ADR 0067](adr/0067-tree-visibility-and-directories.md)）。
- `build/`、`node_modules/`、`target/`、`dist/` は表示しない。表示するファイルは、Aleph が開ける形式のファイルと、フォントのファイル（`.otf`、`.ttf`、`.ttc`、`.otc`、`.woff`、`.woff2`）である。ほかの形式のファイルは表示しない（[ADR 0184](adr/0184-keyboard-and-fonts-in-the-file-tree.md)）。
- `.tex` の通常ファイルと `plugins.lock`、`suite.lock.toml` は実際の親フォルダの下にファイル名で一行ずつ表示する。`.tex` は拡張子の ASCII の大文字と小文字を区別せず、プレーンテキストとして開く。二つのロックファイルは TOML として開く。クリックか Enter で開き、UTF-8 として読めないときは理由を表示する。クイックオープンでも、これらのファイルはツリーの表示設定に従う。閲覧ではファイルの内容や章順を変えない（[ADR 0255](adr/0255-show-tex-in-file-tree.md)）。
- プロジェクトの中のフォントの行を押すと、そのプロジェクトと、プロジェクトからの相対パスで決まるフォントの見本のタブを開く（[ADR 0127](adr/0127-font-specimen-editor-tabs.md)）。エディタのタブでは開かない。プロジェクトの外のフォントの行は、押しても選ぶだけにする。フォントのファイルは、⌘P のシートの候補には出さない（[ADR 0184](adr/0184-keyboard-and-fonts-in-the-file-tree.md)）。
- ただし、プロジェクトの直下の `build/` は表示し、その中ではすべての形式のファイルを行にする。隠しファイルとシンボリックリンクの扱いはほかのフォルダと同じで、「.gitignore 対象のファイルを表示」の設定はこの `build/` とその中には当てはめない。Aleph が開けない形式の行は、クリックしても開かず、選ぶだけにする。プロジェクトの中のプロジェクトでも、直下の `build/` は同じように表示する（[ADR 0355](adr/0355-preview-the-projects-inside-a-book.md)）。プロジェクトの直下でない `build/` は表示しない。ツールバーのビルド（⇧⌘B）が終わると、ツリーを読み直す（[ADR 0077](adr/0077-hand-sidebar-files-outside.md)）。
- シンボリックリンクは、ファイルもフォルダも出さず、辿らない。ツリーは 64 段までとする。書き先がシンボリックリンクなら、保存、コピー、移動を拒む（[ADR 0045](adr/0045-symlinks.md)）。
- プロジェクト行を右クリックすると、同じ親の中で移動できる方向だけ「一つ上へ」「一つ下へ」が現れる。選んだ方向の隣のプロジェクトと表示位置を入れ替え、展開状態と選択を保つ。表示順はワークスペースごとに保存し、新しく見つかったプロジェクトは同じ親のプロジェクトの末尾に加える（[ADR 0074](adr/0074-reorder-workspace-projects.md)）。
- 操作欄の右端のボタン（`data-act="toggle-flat-projects"`）とコマンド `tree.toggleFlatProjects`（「ファイルツリー：プロジェクトの平滑化表示を切り替え」）で、通常表示（階層ツリー）と平滑化表示（プロジェクトだけを深さ 0 に並べる表示）をディスクの再走査なしに切り替えられる（[ADR 0309](adr/0309-toggle-flat-workspace-tree-view.md)）。平滑化表示では、ルート自身がプロジェクトのときは通常表示と同じくルート行を展開済みで深さ 0 に置き、そうでないときは表示設定を反映した可視ツリー内の、ほかのプロジェクトの中に無いプロジェクトだけを、ワークスペースからの相対パスの UTF-16 コード単位順で深さ 0 に並べる。非直下のプロジェクト行には名前の直後に親の相対パスを添え、右端の Git 設定ボタンの `aria-label` にも親の相対パスを含める。プロジェクトの中のプロジェクトは、最上位には出さず、外側のプロジェクトを開いた中の今の場所に出す（[ADR 0355](adr/0355-preview-the-projects-inside-a-book.md)）。非プロジェクトのファイルとフォルダは出さず、右クリックメニューの「一つ上へ」「一つ下へ」も出さない。表示できるプロジェクトが 0 件のときは、ツリーに項目があれば「表示できるプロジェクト（manifest.toml）がありません。ツールバーのボタンで階層ツリーに戻れます。」を、無ければ「空のワークスペースです。」を出し、ボタンは有効なまま保つ。表示状態は `config.json` の `flatProjects` にワークスペースごとに保存し、通常表示へ戻したときは対象キーを取り除く。読み込み時は `true` 以外の値や不正な型を無視し、キーが無いワークスペースは通常表示とする。切り替えの前後で展開状態、選択、保存済みの `projectOrder` を保ち、焦点のある行が消えたときは先頭行へ移す。検索、クイックオープン、ゴミ箱、ウィキリンク索引は平滑化表示中もワークスペース全体を対象に動作する。
- プロジェクトの中は、登録した章を実際の親フォルダの下に一度だけ表示する。同じ親の章は `manifest.toml` の `chapters` の順に先に出し、プロジェクト直下ではその次に `plot.csv` を「プロット」として、そのあとにほかのファイルとディレクトリを出す。`chapters` フォルダは空でも表示し、展開と折り畳みができる。`chapters` の項目は、文字列、`file` を持つ表、入れ子の配列のどれでもよく、`[[chapters]]` の表の並びで書いてもよい（[ADR 0067](adr/0067-tree-visibility-and-directories.md)）。プロジェクトの中のプロジェクトも、今の場所にプロジェクトの行で出し、その中の章は、そのプロジェクトの `manifest.toml` の順に並べる（[ADR 0355](adr/0355-preview-the-projects-inside-a-book.md)）。
- `.gm` と `.md` は最初の見出しを名前として出し、ファイル名を小さく添える。名前は、ディスクにある中身の見出しとし、保存していない書き換えでは変えない。開いているシートを保存すると、保存した中身からそのシートの名前を読み直し、見出しが無ければファイル名に戻す（[ADR 0079](adr/0079-read-titles-again-on-save.md)）。名前が変わったときだけ、ツリーとツールバーを描き直し、ウィキリンクの索引と LSP に渡すシートの一覧を新しい名前で作り直す。
- ツリーは二段に分けて読む（[ADR 0186](adr/0186-open-large-workspaces-without-waiting.md)）。
  一段めでは、今のワークスペースと、ほかの登録したワークスペースのファイルの一覧を同時に読み、プロジェクトの `manifest.toml` を読んでツリーを描く。見出しの分からない行はファイル名で出す。一段めが終わると、すぐにツリーを描き、その後で読み込みの後の処理（ウィキリンクの索引など）を一回だけ動かす。後の処理が終わったらもう一度描く。後の処理が失敗しても読み込みは続け、エラーを通知する（[ADR 0281](adr/0281-draw-the-tree-before-the-reload-hooks.md)）。
  二段めでは、`.gm` と `.md` の見出しを、開いているフォルダの中のファイルから先に、同時に 8 個まで読み、分かったものから行の名前を見出しに替える。二段めでは読み込みの後の処理を動かさない。
  見出しは Rust の側で、ファイルの先頭の 4096 バイトだけから取り出す。ファイルがそれより長いときは、読んだバイト列を最後の完全な UTF-8 の字までで切り、さらに最後の改行までで切る。そのため、見出しの行が 4096 バイトより後にあるか、4096 バイトをまたぐファイルは、ファイル名で出る。
- 起動のときは、画面の骨組みをツリーの読み込みを待たずに描く。起動とワークスペースの切り替えでは、前のワークスペースのツリーを消し、一段めに 500 ミリ秒より長くかかると、ツリーの場所に回る印と「読み込んでいます…」を出す。一段めが終わると印を消す。二段めの間は印を出さない。読み込みには世代の番号を付け、新しい読み込みを始めたら、古い読み込みの結果は一段めでも二段めでも捨てる（[ADR 0186](adr/0186-open-large-workspaces-without-waiting.md)）。
- プロジェクトの行は、ほかの行（27 ピクセル）より高い 34 ピクセルにし、名前を太字の 13.5 ピクセルで出す（[ADR 0020](adr/0020-project-rows-in-the-tree.md)）。最初の行でないプロジェクトの行は、上に 6 ピクセルの間と区切りの線を置く。
- 「新しいシート」は、プロジェクト内では `chapters/NN.gm` を初期値に、プロジェクトのルートからのパスを尋ねる。
  プロジェクトの外では、開いているシートと同じディレクトリか、シートが開いていなければワークスペースのルートを作成先にする。
  最後のファイル名に拡張子がない場合は「シートの形式」で Markdown (.md) と Golem (.gm) のどちらにするかを尋ねる。取消は[選択のダイアログ](#選択のダイアログ)の「やめる」で行う。
  先頭にだけドットのある名前も対象とし、末尾のドットは除いてから選んだ拡張子を付ける。
  拡張子付きの名前はそのまま使う。
  空の名前や `.`、`..`、確定した名前がすでにある場合、または操作を取り消した場合は、ファイルも `manifest.toml` も変更しない。
  プロジェクト内でこの操作から作った gm は `manifest.toml` の `chapters` の末尾に足す。足すときは配列の書き方（一行か、一行に一項目か）を保ち、`[[chapters]]` の並びには同じ形の表を最後の章の後に足す（[ADR 0093](adr/0093-ask-sheet-extension.md)）。
- プロジェクトまたはフォルダの行の右クリックから、指定した場所にフォルダか空のシートを一つ作る。シートの種類は gm、md、emet、txt、toml、csv、tsv、svg、mmd、json、jsonc、json5、jsonl から選び、拡張子は一度だけ付ける。右クリックで作った gm は章に登録しない。空の名前、パス区切りを含む名前、同名の項目、取消では作らない（[ADR 0065](adr/0065-tree-create-and-convert.md)）。
- プロジェクト内の gm は右クリックで `chapters` に追加または削除する。削除すると同じ参照を入れ子も含めてすべて外し、残る章の順序と書式を保つ。ツリーで選んだ gm は、表示順に本文を結合して一つの gm に書き出す。開いている章は編集中の本文を用い、章の間には LF を二つ入れる。保存先はネイティブのダイアログで選び、元の章への上書きは拒む（[ADR 0066](adr/0066-chapter-membership-and-export.md)）。
- ツリーからシート、ファイル、フォルダ、プロジェクトを一つずつドラッグして移動する。フォルダの行はそのフォルダ、ファイルの行はその親、ツリーの空白は今のワークスペースのルートを行き先にする。ドラッグ中は行き先を強調し、移せない行き先を区別する。同じ親、Esc、ツリー以外へのドロップでは移さない。名前とフォルダ内部の階層を保つ（[ADR 0100](adr/0100-move-tree-files-and-folders.md)）。
- 押下位置から 4 CSS px 以上動くと、元の行の種類アイコン、表示名、併記しているファイル名を、ポインターに追従するドラッグ表示として一つ出す。不透明度は 0.65、幅は 240 CSS px 以下とし、長い名前は一行で省略する。名前は HTML として解釈しない。背景と枠は明暗のテーマに従う（[ADR 0103](adr/0103-show-tree-drag-preview.md)）。
- ドラッグ表示はポインターの右下から各 12 CSS px 離す。収まらない軸では反対側へ置き、それでも収まらないときは表示の寸法と位置を補正する。表示領域の端から 4 CSS px の余白を取り、領域が小さければ余白を縮める。リサイズと倍率変更でも表示領域内に収める。
- ドラッグ表示はポインターイベントを受け取らず、背後の行から行き先を判定する。元の行の位置と寸法、ツリーのスクロール位置を表示のために変えない。ツリーがスクロールしたら、最後のポインター位置で行き先の印を更新する。有効な行き先の行を強調し、空白ならツリー全体を強調する。移動元や行き先が禁止されていれば不可の印を出す。保護規則に反しない同じ親へのドロップは不可としない。
- ツリーの画像も共通のドラッグ表示を使う。有効な画像挿入先では挿入位置の印を出し、不可の印は出さない。ほかのツリー外の場所は不可とする。ツリーでは内部移動、エディタでは画像挿入を判定し、一度のドロップで両方を実行しない。
- ボタン解放、Esc、ポインターの取消、フォーカス喪失、ワークスペース切り替えでドラッグ表示と内部の操作状態を片付ける。確認やファイル処理の完了を待たずに表示を消す。ウィンドウ外へ渡す前にも表示を消し、その後の表示は OS に任せる。外部ドラッグ開始の失敗や再入場でも古い内部操作を再開しない。自動展開や自動スクロールは追加しない。
- 移動は同じ登録済みワークスペース内に限る。登録済みワークスペースとその祖先、項目自身とその子孫、シンボリックリンク経由、同名衝突、プロジェクトを含む項目のプロジェクトの中への移動、プロジェクト直下の `manifest.toml`、`style.toml`、`plot.csv` の単独移動は拒む。異なるファイルシステムへは移動しない。Rust 側でも検査し、配置時は既存項目を置き換えない。プロジェクトの中にプロジェクトのある本では、中のファイルの移動と改名を golem の LSP が断るので、Aleph からは移動も改名もできない（[ADR 0355](adr/0355-preview-the-projects-inside-a-book.md)）。
- プロジェクト境界を越える場合は、移動元と移動先の所属、章登録の変更、移動先のスタイルが適用されることを表示して確認する。登録済みの移動対象だけを、元の順、入れ子、表の属性を保って移動先の章一覧の末尾に加える。移動元から元の登録と空になった章グループを除く。プロジェクト外へ移す章は元の登録を外し、未登録のシートは移動先でも未登録のままとする。
- 移動対象と子孫の未保存編集は事前に保存する。同梱の Golem 0.1.0-rc4 は移動計画に未対応なので、設定で対応する実行ファイルを選ぶ。Golem LSP の `golem/planFileMove` 契約版 1 で章、原稿と Wiki リンクの編集を一度に取得し、本文、版、探索範囲を適用前に照合する。計画を用意できないときは移動しない。移動先に同じ対象のメタデータがあれば、上書きせず中止する。参照、ノート、目標の移管と物理的な移動を一つの計画として扱う。適用に失敗したら、事前保存を除いて変更を逆順に戻す。外から変更された内容は上書きせず、戻せなかったパスと理由を知らせる（[Golem root ADR 0399](https://github.com/tett23/golem/blob/223abdc5a494413ff9d3f58d86bd0ad99d9db686/docs/adr/0399-plan-moves-across-project-boundaries.md)）。
- 移動後は開いているタブと保存先、組版設定、プレビュー、Golem LSP とプロットを新しい所属とパスに対応させる。プロジェクトを丸ごと移した場合は内部の所属を保つ。ウィンドウ外への受け渡し、Finder からのコピー、画像の挿入は、内部移動とは別の処理として扱う。
- ツリーの右クリックのメニューの「切り取り」と「貼り付け」でも項目を移す。切り取りが無いときの「貼り付け」では、ペーストボードのファイルをコピーする（[ADR 0109](adr/0109-cut-and-paste-in-the-tree.md)）。
  - 「切り取り」は、「名前を変える」が出る行（移せる項目の行）に出し、押した行の一つの項目だけを切り取る。切り取ってもディスクのファイルとタブは変えず、貼り付けるまで元の場所に残す。切り取った行は薄く描き、その行のメニューには代わりに「切り取りをやめる」を出す。
  - 切り取りはアプリケーションのメモリにだけ、一度に一つだけ持つ。別の項目の切り取り、「切り取りをやめる」、ツリーの「コピー」、ワークスペースの切り替えで消え、Aleph を終えると消える。切り取ったときの一般のペーストボードの `changeCount` を一緒に控える。
  - 「貼り付け」は、フォルダとプロジェクトの行に出し、その行のフォルダに貼り付ける。ファイルの行と、ワークスペースの直下には出さない。
  - 切り取りがあり、`changeCount` が切り取ったときと同じなら、切り取った項目をドラッグと同じ処理で移す。移し終えたら切り取りを消し、移せなかったとき（同じ親、確認の取り消し、移せない行き先、別の移動の実行中、事前の保存の失敗、移動の失敗）は残す。切り取った項目がディスクに無ければ「<パス> が見つかりません」と通知し、切り取りを消す。
  - 切り取りが無いか、`changeCount` が変わっていれば（このとき切り取りを消す）、ペーストボードのファイルの URL（`public.file-url`）のファイルを、Finder からのドロップと同じ決まり（[ADR 0078](adr/0078-accept-drops-on-the-tree.md)）でコピーする。パスは Rust の側がペーストボードから読み、アプリケーションが動いているあいだだけ読める範囲に足す。ファイルの URL が無ければ「貼り付けるものがありません」と通知する。貼り付けの後はツリーを読み直し、貼り付け先のフォルダを開く。
- シート、フォルダ、プロジェクトの行には「名前を変える」がある。シートではダブルクリックでも同じ操作を呼び出す。登録済みワークスペースと、プロジェクト直下の `plot.csv`、`manifest.toml`、`style.toml` は対象から外す（[ADR 0070](adr/0070-rename-sheets-and-folders-from-tree.md)）。
- 「名前を変える」は新しい名前を尋ね、同じフォルダの中で一件だけ改名する。空の名前、パス区切りを含む名前、`.`、`..`、元と同じ名前では何もしない。同じフォルダに同じ名前の項目があるとき、プロジェクト直下で `plot.csv`、`manifest.toml`、`style.toml` の名前に変えるときは改名しない。
- 改名は、ワークスペース内の参照の更新と一組で行う（[ADR 0071](adr/0071-update-path-references-on-rename.md)）。参照の行き先の算出は Golem LSP の `golem/planFileMove` の契約版 2 に任せる（[Golem root ADR 0687](https://github.com/tett23/golem/blob/babdec90bef8f040618f507d61eb26a15f103a90/docs/adr/0687-version-complete-workspace-rename-plans.md)）。この契約版は、ワークスペースの他のプロジェクトも含め、通常の Markdown リンクと画像、Wiki リンクと埋め込み、gm がファイルとして読む引数、manifest.toml の章のパス、plot.csv の `file` の列を調べ、生成物とシンボリックリンクを除いた計画を返す。Golem が返さない参照を Aleph が推測で書き換えることはない。
- Aleph は、移動計画用に起動する Golem LSP の初期化で契約版 2 を求め、サーバーが契約版 2 を通知したときだけ改名を始める。計画の応答も契約版 2 のものでなければ適用しない。通知が無ければ、開いている原稿の保存、参照の書き換え、パスの変更をいずれも始めず、不足する対応を知らせる（[ADR 0265](adr/0265-require-a-complete-rename-plan-and-persistent-recovery.md)）。
- 契約版 2 を持つ Golem は、まだ公開されていない。契約版 2 は Golem の main の `babdec90b` 以降にだけある。同梱の Golem 0.1.0-rc4 は契約版 2 も移動計画も通知しないので、同梱の Golem では改名できない。改名するには、Golem の main からビルドした実行ファイルを設定の Golem の実行ファイル（`golemPath`）で選ぶ。
- 改名の手順は、ツリーの移動と同じである。改名する項目と子孫の未保存の編集を保存し、開いているシートの現在の本文を計画に渡す。計画の本文、版、探索範囲を照合してから、開いている参照元はエディターで、閉じた参照元はファイルで書き換え、パスの変更と一組で適用する。ノートと目標のキーも新しいパスへ移し、開いているタブを新しいパスへ付け替える。[ADR 0027](adr/0027-wikilinks-in-markdown.md) の、Wiki リンクを書き換えるかの問い合わせは出さない。
- 適用の前に、Rust は、元のパスと新しいパス、移す項目の inode、各ファイルの書き込み前と書き込み後の内容を、ワークスペースごとの復旧の記録としてアプリケーションの設定のフォルダの `rename-recovery/` に保存する。すべての書き込みとパスの変更を確かめた後に、記録を消す。適用の途中で失敗したときは、書き込みを逆順に戻してからパスを戻し、すべて戻せたときだけ記録を消す。ツリーの移動、ほかのアプリでの移動の後の参照の更新、gm への変換と章の登録も、同じ記録を使う（[ADR 0265](adr/0265-require-a-complete-rename-plan-and-persistent-recovery.md)）。
- Aleph が適用の途中で終わったときは、次の移動か改名を計画する前と、Rust が次の適用を始める前に、残った記録を確かめる。各ファイルが記録の書き込み前か書き込み後の内容と一致し、移した項目が元のパスか新しいパスの一方にあるときは、書き込みを逆順に戻し、パスを戻し、記録を消して知らせる。記録と違う内容のファイルがあるときは何も変えず、そのパスと記録のパスを知らせ、移動と改名を始めない。競合を解いて、各ファイルを記録の書き込み前か書き込み後の内容にすると、次の操作で復旧する（[ADR 0265](adr/0265-require-a-complete-rename-plan-and-persistent-recovery.md)）。
- 移すファイル自身の本文も書き換えるときは、inode だけでは移した項目を見分けられない。書き換えは新しい本文のファイルとの入れ替えで行うので、移動先のファイルの inode が記録と変わるためである。適用と巻き戻しでは、入れ替えたファイルの inode を、移した項目の新しい inode として扱う。残った記録からの復旧では、記録の inode を持つファイルが元のパスにも新しいパスにも無いときに、本文で見分ける。一方のパスのファイルの本文が記録の書き込み前か書き込み後の内容と一致し、もう一方のパスに何も無ければ、そのファイルを移した項目とみなして元に戻す。両方のパスにファイルがあるときと、本文がどちらの内容とも違うときは、何も変えず、そのパスと記録のパスを知らせる（[ADR 0342](adr/0342-move-a-file-whose-own-references-change.md)）。
- 本文を書き換えるときは、新しい本文を同じフォルダの一時ファイルに書き、元のファイルと入れ替える。macOS では一度に入れ替える。Windows にはその API が無いので、三つの改名で入れ替える。どの改名も、すでにある項目を置き換えない（[ADR 0339](adr/0339-exchange-files-on-windows-by-three-renames.md)）。
  1. 元のファイルを、同じフォルダの控え `.aleph-previous-〈元の名前〉` に改名する。
  2. 一時ファイルを元の名前に改名する。
  3. 控えを一時ファイルの名前に改名する。
- 三つの改名の 2 か 3 が失敗すると、済んだ改名を逆の順に戻して誤りにする。控えと同じ名前の項目がすでにあれば、何も変えずに誤りにする。控えが残るときは、誤りの文に控えのパスを入れる。戻す改名も失敗して元の本文が元の名前に無いときは、そのファイルを書き換えたものとして扱い、巻き戻しの対象にする。巻き戻せなければ、パスを知らせて記録を残す（[ADR 0339](adr/0339-exchange-files-on-windows-by-three-renames.md)）。
- Windows では、残った記録からの復旧は、内容を比べる前に、記録にある各ファイルの控えを、元のパスと新しいパスの両方で調べる。ファイルが無く控えがあれば、控えを元の名前に戻す。ファイルも控えもあれば、控えの本文が記録の書き込み前か書き込み後の内容と同じときに限り、ほかに競合が無いと分かった後で控えを消す。どちらの内容とも違う控えは競合とし、何も消さずに控えのパスを知らせる（[ADR 0339](adr/0339-exchange-files-on-windows-by-three-renames.md)）。
- Aleph の起動時には、登録したワークスペースの記録を読み、控えだけがあるファイルを元の名前に戻す。次の移動まで待つと、その間、原稿や `manifest.toml` が無いように見えるからである。残りの復旧は、次の移動か改名の前に行う（[ADR 0339](adr/0339-exchange-files-on-windows-by-three-renames.md)）。
- 移動、改名、参照の更新、gm への変換、復旧は、`rename-recovery/` に置くワークスペースごとのロックのファイル（`.lock`）を取ってから行う。取れなければ「ワークスペースで移動を実行中です」で断り、何も変えない。別に起動した Aleph が、実行中の記録を中断したものと取り違えて戻すことを防ぐためで、macOS でも取る。ロックのファイルは、離した後も消さない。記録とロックのファイルの名前は、ワークスペースのパスを正規化してから決める（[ADR 0339](adr/0339-exchange-files-on-windows-by-three-renames.md)）。
- Windows では、動いているプロセスの作業フォルダと、それを含むフォルダを移せない。そのため、移す項目かその下を作業フォルダとする Golem LSP を、移動の前に止める。移動の後は、開いている原稿からつなぎ直す。移動に失敗したときは、つなぎ直すまで最長 60 秒かかる（[ADR 0339](adr/0339-exchange-files-on-windows-by-three-renames.md)）。
- Windows では、三つの改名の 1 と 2 の間に、ほかのアプリからファイルが見えない瞬間がある。ほかのアプリが削除の共有を許さずに開いているファイルと、それを含むフォルダは移せず、誤りになる。控えの名前は元の名前より 16 文字長いので、上限に近い長さの名前のファイルは書き換えられず、誤りになる（[ADR 0339](adr/0339-exchange-files-on-windows-by-three-renames.md)）。
- ファイルを消すときはゴミ箱に移す（[ゴミ箱](#ゴミ箱)）。
- ツリーの行は、キーで操作できる（[ADR 0184](adr/0184-keyboard-and-fonts-in-the-file-tree.md)）。
  - ツリーで焦点を持てる行は、行があればちょうど一つである。行を押すとその行に焦点が移り、焦点のある行は、選んだ行の背景とは別の輪郭で示す。焦点のある行が表示から消えたら、最初の行に焦点を移す。ツリーを描き直しても、焦点のあった行は焦点を保つ。
  - ↑ と ↓ は、前の行と次の行へ焦点を移す。→ は、閉じたフォルダを開き、開いたフォルダでは最初の子へ焦点を移す。← は、開いたフォルダを閉じ、閉じたフォルダとファイルでは親の行へ焦点を移す。Space は、フォルダを開き、ファイルの行は押したときと同じに開く。
  - ⌘C、⌘X、⌘⌫ は、焦点のある行の右クリックのメニューの「コピー」、「切り取り」、「ゴミ箱に移す」と同じ操作をする。Enter は通常「名前を変える」を実行し、`.tex`、`plugins.lock`、`suite.lock.toml` の行ではシートを開く（[ADR 0255](adr/0255-show-tex-in-file-tree.md)）。⌘V は、焦点のある行がフォルダかプロジェクトならその行の「貼り付け」と、ファイルならその親のフォルダの行の「貼り付け」と同じ操作をする。親がワークスペースの直下のときは何もしない。メニューにその項目が無い行（プロットの行など）では、何もしない。
  - ⌘A は、表示している行をすべて選ぶ。⌘C は、焦点のある行が選んだ行に含まれていれば選んだ行のすべてを、含まれていなければ焦点のある行だけを写す。⌘X は、焦点のある行の一つだけを切り取る。
  - ⌘C、⌘X、⌘V は、`keydown` と、アプリのメニューからの `copy`、`cut`、`paste` の事象の両方で受け、一回の打鍵で両方が届いても、操作は一回だけ行う。
  - これらのキーは、ツリーの行に焦点があるときだけ働く。コマンドの ID は `tree.copy`、`tree.cut`、`tree.paste`、`tree.selectAll`、`tree.rename`、`tree.trash` である。⌘C、⌘X、⌘V はアプリのメニューのキーなので、キーの割り当てでは変えられない。⌘A、Enter、⌘⌫ は変えられる。
- ファイル、フォルダ、プロジェクトの行の右クリックのメニューの「ファイル操作」にある「Finder で表示」で、その行を Finder で選んだ状態で表示する（[ADR 0053](adr/0053-reveal-in-finder.md)）。パスは Rust の側で範囲を確かめてから、OS に渡す。渡しかたは「[リンクとファイルを OS に開かせる](#リンクとファイルを-os-に開かせる)」に書く（[ADR 0341](adr/0341-open-links-and-files-through-the-windows-shell-api.md)）。
- ファイルとフォルダの行は、アプリケーションの外に渡せる（[ADR 0077](adr/0077-hand-sidebar-files-outside.md)）。渡すファイルは、押した行が選ばれていれば選ばれた行のすべてをツリーの順に並べたもの、選ばれていなければ押した行だけとする。
  - 行を押したままポインタをウィンドウの外に出すと、macOS のドラッグ（`NSDraggingSession`）を始め、ファイルの URL を渡す。許す操作はコピーだけで、ほかのアプリケーションはファイルを移動しない。ウィンドウの中での画像の差し込み（[ADR 0018](adr/0018-drag-image-from-tree.md)）は、ポインタがウィンドウの外に出た時点で終わる。
  - 右クリックのメニューの「コピー」は、ファイルの URL を macOS の一般のペーストボードに書く。Finder でペーストすると、ファイルがコピーされる。
  - フォルダとプロジェクトの行の右クリックのメニューの「書き出し」にある「zip で書き出す…」は、保存のダイアログ（既定の名前は `<フォルダの名前>.zip`、既定の場所はフォルダの親）で選んだ場所に zip を書く。エントリーは、フォルダの名前を頭に付けた `/` 区切りの名前で、フォルダごとに `/` で終わるエントリーを持つ。名前は画面の側で NFC に正規化した UTF-8 で書き、すべてのエントリーで汎用フラグのビット 11 を立て、拡張フィールドは書かない。圧縮はせず格納（方式 0）で書く。名前が `.DS_Store` のファイルと、名前が `.git` のフォルダ（中身ごと）と、シンボリックリンクは入れない。
  - zip は Rust の側で、メインスレッドの外で書く。保存先と同じフォルダの一時ファイルに書いてから名前を変える。エントリーが 65535 を超える、ファイルの大きさか中央ディレクトリの位置が 0xFFFFFFFF バイトを超える、NFC にすると二つの名前が同じになる、ファイルを読めない、のどれかのときは書き出しを止め、一時ファイルを消し、理由を通知する。保存先に前からあったファイルは変わらない。
- 新しいプロジェクトは `golem new --no-fonts` で作り、フォントは共有ライブラリからコピーする（[ADR 0014](adr/0014-shared-library-and-assets.md)）。共有ライブラリを設定していなければフォントは入らないので、そのことを知らせる。
  - ツリーの上のボタン「新しいプロジェクト（golem new）」と同じ動作のコマンドは、いつもワークスペースのルートの直下に作る。
  - フォルダの行の右クリックの「このフォルダに新しいプロジェクト（golem new）…」は、そのフォルダを作業ディレクトリにして `golem new` を動かし、フォルダの下に作る（[ADR 0217](adr/0217-create-a-project-in-a-folder-from-the-tree-menu.md)）。項目は「シートを追加」の直後にあり、出すのは、フォルダが開いているワークスペースのルートの厳密に下にあり、そのワークスペースがテンプレートワークスペースでなく、フォルダがプロジェクトでもプロジェクトの中でもないときに限る。作った後は、フォントを用意し、ツリーを読みなおし、そのフォルダと新しいプロジェクトを展開して、`chapters/01.gm` を開く。
  - どちらも、名前を尋ねているあいだにワークスペースが変わったら何もせず、`-` で始まる名前は `golem` に渡さずに知らせる。`golem` が 0 でない終了コードで終わったときと、Rust が名前を拒んで呼び出しが失敗したとき（`/` を含む名前、`..` など）は、エラーの消えない通知を出す。拒んだときは、Rust の誤りの文を下層の文として添える。
- プロジェクトの旧記法は、コマンドパレットとプロジェクトフォルダの右クリックメニューの「旧記法を移行…」から `golem migrate` で移行する（[ADR 0289](adr/0289-migrate-legacy-manuscripts-with-golem-migrate.md)、[ADR 0293](adr/0293-follow-golem-migrate-emet-and-emet-diagnostics.md)）。
  - 実行前に対象プロジェクトの開いているシート（`.gm` や `.emet` を含む）に未保存の変更があるときは、保存を促し、保存が完了しない限りディスク上の書き換えを行わない。
  - `golem migrate --list` で取得した規則を提示し、`golem migrate --check` で書き換え対象と診断を確認したうえで、利用者の承認を得てから `golem migrate` を実行する。
  - 書き換えが成功したら、開いているシートの内容をディスクから読み直し、`golem fmt` による整形案内を通知する。
  - `golem migrate --check` または `golem migrate` が移行不能の診断（`G03333`、`G03336`、`G03337`、`emet/E0xxxx` など）や構文の誤りで非ゼロ終了したときは、ファイルを変更せず、診断を下部パネルの「問題」タブへ表示する。

アプリの設定は、アプリの設定のディレクトリ（macOS では `~/Library/Application Support/dev.tett23.aleph/`）の `config.json` に置く。
読み込むとき、形の違う値は既定に戻し、範囲のある値（文字サイズ、行間、自動保存の間隔など）は上限と下限に丸める。

設定の画面の左の並びは、群の見出しと、その下の節の名前からなる（[ADR 0225](adr/0225-add-an-experimental-group-to-settings.md)）。
群は、上から「オプション」、「Golem」、「実験的な機能」の順に並び、この順は節を登録した順によらない。
三つのほかの群の節があれば、その群は三つの後に、初めて現れた順に並ぶ。
「実験的な機能」の群には、将来のリリースで変えるか廃止する場合がある機能の節を、上から「panini」、「アシスタント」、「Aleph プラグイン」の順に置く。
この群の中の順も登録した順によらず、三つのほかの節があれば、三つの後に登録した順に並ぶ。
ほかの群の中の節は、登録した順に並ぶ。

「実験的な機能」の群の「panini」の節（`id` は `experimental`）は、panini による検査を入れ切りする（[ADR 0223](adr/0223-proofread-with-panini-as-an-experiment.md)、[ADR 0225](adr/0225-add-an-experimental-group-to-settings.md)）。
節には、トグル「panini で文章を検査する」、panini の実行ファイルのパスの行、注記「実験的な機能で、将来のリリースで変えるか廃止する場合があります。」を置く。
トグルの値は `config.json` の `experimentalPanini`（真偽値、既定は偽）に置き、欠けた値と真偽値でない値は偽として読む。
パスの行は、ほかの外部のツールと同じく、欄への手入力（Rust の側がネイティブの確認のダイアログを出す）、「選択」（Rust の側がネイティブのダイアログを開く）、「再読み込み」、「デフォルトに戻す」をこの順に持ち、値は Rust の側だけが変える `paniniPath` に置く（[ADR 0227](adr/0227-run-panini-in-the-canvas-editor-and-reload-it.md)）。
「再読み込み」を押すと、panini の再読み込みを行う。
「選択」、欄への入力、「デフォルトに戻す」で Rust の側が `paniniPath` を書いたときは、前と同じパスでも、保存の後に panini の再読み込みを一度行う。
確認のダイアログで断られるなどして Rust の側が書かなかったときは、行わない。
panini の再読み込みと、検査の振る舞いは「文章の検査」の「panini による検査（実験的な機能）」に書いた。

メインのウィンドウの位置と大きさは、動かしたとき、大きさを変えたとき、閉じるとき、アプリを終えるときに `window.json` に記録する。
起動したとき、記録した矩形がどれかのディスプレイに収まり、幅 400、高さ 300 の画素より大きければ戻し、そうでなければ既定の大きさで中央に置く。

## Golem と shem

Aleph は、組版、診断、整形、LSP を golem に、PDF のラスタライズを shem に任せる（[ADR 0008](adr/0008-golem-and-shem-binaries.md)）。共有ライブラリのフォント管理には ktav を使う（[ADR 0153](adr/0153-add-ktav-to-tool-settings.md)）。
それぞれ、次の順に探して最初に見つかったものを使う。

1. 設定の値（絶対パス）。設定した場所になければ、ほかの場所は探さない。
2. アプリに同梱したもの（アプリのリソースの `resources/golem`、`resources/shem`、`resources/ktav`、`resources/sofel`）
3. `~/.local/bin`
4. Homebrew（`/opt/homebrew/bin`）
5. PATH

探すファイルの名前は OS で変わる。macOS では `golem` のような道具の名前そのまま、Windows では `.exe` を付けた `golem.exe` を探し、同梱したものも `resources/golem.exe` の名前で探す（[ADR 0338](adr/0338-find-tools-by-their-windows-file-names.md)）。Windows で道具と認めるのは拡張子が `exe` の通常のファイルだけで、`.cmd`、`.bat`、拡張子の無いファイルは飛ばして次の場所を探す。設定の値には `.exe` を補わない。

どの OS でも、絶対パスの場所だけを探す。PATH の空の項目、`.`、相対パスの項目は飛ばし、設定の値が相対パスなら見つからないものとして扱う。作業フォルダに置かれた同じ名前のファイルを動かさないためである。Windows では `/opt/homebrew` が絶対パスにならないので、Homebrew は探さない。飛ばした場所は、見つからないときに出す「探した場所」にも含めない。

`~` は OS が決めるホームで、macOS では環境変数 `HOME`、Windows では `USERPROFILE` の値である。どちらも、無いか空なら OS に尋ねる。Windows では `HOME` を読まない。

名前、絶対パス、ホームの決まりは、panini と、Claude Code などのコネクタの CLI を `~/.local/bin` と Homebrew から探すときにも当てはまる。

設定の「Golem・shem・ktav・Sofel」に、使っているバイナリのパスを出す。Golem、shem、ktav では `--version` の出力を出し、同梱の版と違えば同梱の版も出す。Sofel は `help render` で利用可否を確認し、同梱版のリリースタグを表示する（[ADR 0160](adr/0160-manage-and-bundle-sofel.md)）。
golem と shem に渡す相対のパスには `./` を付け、オプションとして読まれないようにする。`-` で始まる名前のプロジェクトは作らない（[ADR 0048](adr/0048-paths-in-arguments-and-data-files.md)）。
見つからないときは、探した場所を出す。

設定の「Golem・shem・ktav・Sofel」の各行には、「選択」「再読み込み」「デフォルトに戻す」のボタンを並べる（[ADR 0112](adr/0112-reload-golem-and-shem-binaries.md)）。どれもアプリケーションを起動しなおさない。

- 「選択」は、ネイティブのダイアログでバイナリを選ばせ、Rust の側が設定に書く。
- 「デフォルトに戻す」は、欄の文字を消したときと同じく、Rust の側の `set_binary` に空のパスを渡し、設定のパスを空にする。設定に保存したパスが空のときは押せない。
- Golem の行の「再読み込み」（**Golem の再読み込み**）は、プロジェクトごとの `golem lsp` の接続をすべて止め、外での移動の「Golem LSP が移動後の参照の更新に対応していません」を出した記録を捨て、そのとき見つかるバイナリを調べる。見つかれば、開いている LSP の対象の文書（プロジェクトの `.gm`、`.emet`、`.toml`、`.md`、`.csv`）を、ストアの変化を待たずに同期しなおして新しい接続で開く。`.gm` のシートを開いているプロジェクトの禁則とぶら下げを、エディタの種類（通常か Canvas か）によらず `golem kinsoku` で読みなおし、ほかのプロジェクトの残した値は捨てる（[ADR 0229](adr/0229-apply-composition-settings-in-the-canvas-editor.md)）。終わると「Golem を読み込みなおしました：<版>」と知らせる。見つからなければ、接続は止めたままにし、「golem が見つかりません」で始まり、設定のパスか探した場所を添えたエラーを知らせる。
- shem の行の「再読み込み」は、行の版とパスを描きなおし、「shem を読み込みなおしました：<版>」と知らせる。shem は呼ぶたびに探すので、ほかに行うことは無い。
- ktav の行の「再読み込み」は、行の版とパスを描きなおす（[ADR 0153](adr/0153-add-ktav-to-tool-settings.md)）。
- 「選択」、欄への入力、欄を空にすること、「デフォルトに戻す」で設定のパスが変わると、その行の再読み込みを一度行う。確かめで断られて設定が変わらないときは、再読み込みしない。
- ツリーでの移動か、外での移動の参照の更新を行っているあいだは、Golem の再読み込みと Golem のパスの変更をせず、「移動が終わってから読み込みなおしてください」と知らせ、欄を設定の値に戻す。
- プレビューと `check`、`lint`、`preflight` の結果は読みなおさない。次のビルドと検査で新しいバイナリの結果に替わる。

同梱する版は、リポジトリの根の `tools.versions` に書く。
golem、shem、ktav、Sofel の行は、名前、タグ、配布物の名前、配布物の SHA-256 の四つの欄を持つ。
`scripts/bundle-tools.sh` は、まずこの四つの道具の行をすべて検査し、SHA-256 の欄が無いか、64 桁の小文字の 16 進数でない行があれば、配布物を一つも取らずに終了コード 64 で止まる。
次に、GitHub Releases から配布物と照合のファイル（ktav では `<archive>.sha256`、そのほかでは `SHA256SUMS`）を取る。
配布物の SHA-256 を、`tools.versions` の値と、照合のファイルの値の両方と照らし、どちらかと一致しなければ何も入れずに止まる。
両方と一致した行は `checked <名前> <タグ> against tools.versions` を出し、バイナリとライセンスを `src-tauri/resources/` に入れる（[ADR 0206](adr/0206-pin-bundled-tools-by-sha256.md)）。
ライセンスは、配布物の一番上にある名前が `LICENSE`、`NOTICE`、`THIRD_PARTY_` で始まるファイルとフォルダーを、`src-tauri/resources/licenses/<名前>/` に写す。
どの道具でも `LICENSE` が、shem では Adobe の文書（`LICENSE-Adobe-AGL.md` と `LICENSE-Adobe-CMaps.md`）も、Sofel では `THIRD_PARTY_NOTICES.md` も要り、配布物に無いか空なら、何も入れずに止まる。
道具の版を上げるときは、タグと SHA-256 を同じ変更で書き換え、SHA-256 は取った配布物から計算した値を書く。

Apple Silicon 向け macOS のパッケージを作る前に、Tauri が `scripts/bundle-tools.sh --macos` を実行する。スクリプトは `tools.versions` に固定した ktav と Sofel のアーカイブを取得し、`tools.versions` の SHA-256 と配布元のチェックサムの両方と照合する。取得と照合に成功すると、実行ファイルとライセンス文書を同梱する。どちらかが失敗すると、パッケージの作成を止める（[ADR 0157](adr/0157-bundle-ktav-for-macos.md)、[ADR 0160](adr/0160-manage-and-bundle-sofel.md)、[ADR 0206](adr/0206-pin-bundled-tools-by-sha256.md)）。

アシスタントの `llama-server` も同梱する（[ADR 0081](adr/0081-assistant-with-local-llm-and-connectors.md)）。`tools.versions` の llama.cpp の行は、配布元のリポジトリ（`ggml-org/llama.cpp`）、ビルド番号のタグ、アーカイブの名前、アーカイブの SHA-256、写すファイルを持ち、`bundle-tools.sh` はアーカイブをその SHA-256 で照らす。`llama-server` と、それが読む動的ライブラリは `src-tauri/resources/llama.cpp/` に、`LICENSE` は `src-tauri/resources/licenses/llama.cpp/` に入れる。
アシスタントに渡す Golem マニュアルも同梱する。同梱の golem と同じタグから、マニュアルのマニフェストと、`tools.versions` に指定した見出しラベルの `.gm` 原本を取る。SHA-256 を照合し、`src-tauri/resources/manual/` に入れる。外部コネクタ用の既存のファイル名も用意する。 [ADR 0121](adr/0121-preload-golem-manual-for-local-assistant.md)
アシスタントの既定のモデル（Qwen3.5-4B の Q4_K_M、[ADR 0086](adr/0086-qwen3-5-4b-as-provisional-default-model.md)）と推奨モデル（Qwen4-35B-A3B の Q4_K_M と Q2_K、[ADR 0312](adr/0312-qwen4-multishard-models-and-llama-b13507.md)）はアプリバンドルに同梱せず、利用者がアシスタントを有効にしたときにオンデマンドでダウンロードする（[ADR 0298](adr/0298-download-qwen-model-on-enable-with-progress.md)）。`tools.versions` の `model` の 7 行（`qwen3.5-4b` の 1 行、`qwen4-35b-a3b-q4_k_m` の 3 シャード、`qwen4-35b-a3b-q2_k` の 3 シャード）は、ファイル、Hugging Face のリポジトリ、リビジョン、SHA-256 のピン留め台帳として維持し、`bench/assistant/models.json` と同じ値に保つ。`bundle-tools.sh` は `model` 行をスキップして `src-tauri/resources/models/` へ配置しない。同梱およびベンチマーク用の `llama.cpp` は `b13507` を使う（[ADR 0312](adr/0312-qwen4-multishard-models-and-llama-b13507.md)）。

## リンクとファイルを OS に開かせる

プレビューのリンク、PDF、プラグインのフォルダは OS が決めたアプリで開き、「Finder で表示」は項目を選んだ状態でファイルマネージャーに表示する（[ADR 0341](adr/0341-open-links-and-files-through-the-windows-shell-api.md)）。渡す手段は OS で変わる。どの OS でも、URL とパスをシェルのコマンドラインに入れない。

| 操作 | macOS | Windows |
| --- | --- | --- |
| リンクを既定のブラウザで開く | `/usr/bin/open` | `ShellExecuteExW` |
| 「既定の PDF アプリで開く」 | `/usr/bin/open` | `ShellExecuteExW` |
| プラグインの「フォルダを開く」 | `/usr/bin/open` | `ShellExecuteExW` |
| 「Finder で表示」 | `/usr/bin/open -R` | `SHOpenFolderAndSelectItems` |
| プラグインから、設定したアプリで開く | `/usr/bin/open -a` | 拒む |

既定のアプリで開くのは、次の三つだけである。Windows の `ShellExecuteExW` は、実行ファイルを渡すとそれを起動するので、ほかのファイルは渡さない。

- `http` か `https` の URL。空白、`"`、制御文字は符号化してから渡す。
- 拡張子が `pdf` の通常のファイル。
- Rust の側が決めたプラグインのフォルダ。

Windows では、動詞を `open` に固定し、引数と環境変数の展開を使わない。パスは、`\\?\` の前置きを外し、`/` を `\` にしてから渡す。シェルの API は、呼ぶたびに作る短いスレッドで COM を初期化してから呼ぶ。

リンク、PDF、プラグインのフォルダを開けなかったときと、項目を表示できなかったときは、どの OS でも、操作ごとの誤りの文に OS の理由を添えて通知する。`/usr/bin/open` が起動した後に失敗を返したときも同じである。

Windows では、プラグインから別のアプリで開く操作と、そのアプリを選ぶ操作を、まだ使えない機能として拒む。Windows には `.app` に当たるものが無く、任意の `.exe` の起動を許すかを決めていないためである。

## アシスタントのローカルの推論とモデル

アシスタントは、書き手の頼みと対象のテキストを受け、書き換えの案と短い説明を返す（[ADR 0081](adr/0081-assistant-with-local-llm-and-connectors.md)）。アシスタントは、ファイルを直接書き換えない。アシスタントは実験的な機能で、将来のリリースで変えるか廃止する場合がある。設定の「実験的な機能」の群の「アシスタント」の節は、先頭に注記「実験的な機能で、将来のリリースで変えるか廃止する場合があります。」を出す。モデルの一覧を読めずに誤りの文を出すときも、注記を先頭に出す（[ADR 0225](adr/0225-add-an-experimental-group-to-settings.md)）。

- **アシスタントのタブ**：下部パネルの「アシスタント」のタブに、バナー領域、頼みを書く欄（⌘↩ で送る）、対象（選んでいるタブの焦点のあるシートの、選択した範囲、なければシートの全体）、コネクタを選ぶ欄（ローカルと、見つかった Claude Code、Codex、Gemini、Grok。承認の前のものには「初めて使うときに承認を求めます」と添える）、送るボタンを置く。設定の `assistantEnabled` が `false`（既定値）のときはバナーに「アシスタントを有効にする」ボタンと「設定を開く」ボタンを出し、モデルのダウンロードも `llama-server` の起動も行わない。ダウンロード中や検証中は頼みを書く欄の上にプログレスバー（`role="progressbar"`、受信サイズと総サイズと割合または「検証中…」）、「設定を開く」ボタン、「中止」ボタンを出し、失敗時は理由と次の一手および「再試行」ボタンを出す。プレビューのタブか差分のタブを選んでいるときは、対象が無いことを示す。コマンド「アシスタントを開く」（`assistant.open`）と「選択した範囲で頼む」（`assistant.askSelection`、選択があるときだけ）で開く。頼みと答えの履歴は、Aleph を閉じるまでタブの中に残し、ファイルには書かない。
- **答え**：説明、頼み直したときはその理由、当てられないときはその理由、`golem check` の結果、変わる行の差分（前後の一行を添える）、「適用」と「捨てる」、答えたコネクタとモデルの名前とかかった秒数を出す。
- **案の形**：`{explanation, edits:[{find, replace}]}` で受ける。「原稿全体」の編集案は章の相対パスを `file` に持つ。各 `find` は適用のときの対象の範囲にちょうど一度だけ現れ、二つの `find` の範囲は重ならない。位置は適用の前のテキストで決める。頼んだ後に書き手が対象を変えていても、適用のときの今のテキストで数えなおす。対象が選択の範囲のときは、頼んだときの範囲のテキストが今のシートにちょうど一度だけ現れることを求める。条件に合わない案は適用せず、理由を示す。
- **資料**：指示、対象の形式に合う作業例、コマンドの作業例、利用者の頼みと対象本文を送る。Aleph のコマンド一覧と同梱の Golem のマニュアルも、上限に収まる節を優先順に添える。ローカルでは、選んだコンテキスト長から回答枠を引いて資料の上限を決める。Claude Code、Codex、Gemini、Grok では資料を UTF-8 で 64 KiB までにし、資料の選択にはローカルモデルを起動しない。失敗してローカルに頼み直す場合は、元の頼みと本文から資料を選び直す。 [ADR 0086](adr/0086-qwen3-5-4b-as-provisional-default-model.md)、[ADR 0117](adr/0117-expand-assistant-context.md)
- **原稿全体**：プロジェクトではマニフェストの順に章を読み、開いているシートは頼みを送った時点の未保存本文を使う。プロジェクト外では開いているシートを対象にする。一度に収まらないときは章や段落で分け、処理できた範囲、未処理の範囲、照合できた結果を示す。章ごとの編集案は、元の本文が保たれているシートに適用できる。対象に「選択中のシート」を選んだときも、資料を外して一度に収まらない対象は段落を境に分け（段落だけで収まらなければ文字を壊さない位置で切る）、順に処理し、分けた理由、処理できた範囲と未処理の範囲を示す。 [ADR 0117](adr/0117-expand-assistant-context.md)
- **ローカルの資料の準備**。Golem のファイルについてローカルに頼むと、頼みの準備として、マークアップ、マニフェスト、スタイル、Emet の原本と診断コードの索引を読み込む。頼む前に資料を読み込む操作は置かない。読み込み中はパネルに進行状態を出し、受け付けた頼みは準備のあとに処理する。固定資料の全文を先読みできないときは理由を示し、モデルが使える場合は頼みと本文を保って収まる節を選ぶ。 [ADR 0121](adr/0121-preload-golem-manual-for-local-assistant.md)、[ADR 0176](adr/0176-start-local-llm-on-demand-and-stop-when-idle.md)
- **ローカル Qwen のファイル参照**。Rust が頼みを受けた時点で、対象シートの Golem プロジェクトを確定する。閉じているテキストファイルを含め、そのプロジェクト内で追加の資料を探せる。開いているシートは頼みを送った時点の本文を使う。選んだファイルが UTF-8 で 8 KiB 以下で、コンテキストに収まるときは全文を渡す。回答に参照したファイルの相対パスと行範囲を出し、読み取れなかったファイルと理由も示す。ローカル Qwen に渡す追加資料は確定済みのプロジェクトに限定する。 [ADR 0122](adr/0122-confine-assistant-file-references-to-the-project.md)
- **golem check**：対象が Golem のプロジェクトの `.gm`、`style.toml`、`manifest.toml` のときは、プロジェクトをキャッシュの一時のフォルダに写し（`.git` とシンボリックリンクは写さない）、案を当てる前と後のテキストで `golem check --format json` を走らせ、対象のファイルのエラーを比べる。増えたときは、増えた診断を付けて一度だけ頼み直し、それでも増えるときは診断と一緒に案を示す。この結果は、問題のタブにも診断のパネルにも出さない。プロジェクトの外のシートと `.md` は確かめない。
- **応答のコピー**。応答の文字は選択して ⌘C でコピーできる。「応答をコピー」はその応答の説明、注意、検査結果、表示中の差分をプレーンテキストにする。失敗時は理由をコピーできる。コピーの成功と失敗は通知で知らせる。 [ADR 0114](adr/0114-copy-problems-previews-and-assistant-responses.md)
- **応答欄の文字の選択**。応答欄に出す文字は、すべてドラッグで選び、⌘C でプレーンテキストとしてコピーできる。説明、差分、注意、エラー、検査の結果、参照先、進み具合、適用の結果、コネクタ名、モデル名、時間、操作のボタン（「適用」「捨てる」「応答をコピー」）の文字が対象で、複数の表示をまたいで選べる。ボタンの文字を選ぶドラッグはボタンを押したことにならず、ボタンはクリックと、焦点を当てて Return か Space で押せる。「応答をコピー」がコピーする範囲は上の「応答のコピー」のとおりである。 [ADR 0124](adr/0124-select-all-text-in-assistant-responses.md)

## Emet REPL のタブ

下部パネルの「Emet REPL」タブでは、Ruby の IRB と同様にプロンプト（`emet>`）で Emet の式や定義を入力し、Enter で評価して結果を `=>` に続けて表示する（[ADR 0068](adr/0068-emet-repl-panel.md)）。

- **シンタックスハイライト**：履歴の入力、`=>` に続く評価結果の値、および入力中のコードは Emet のレキシカルハイライトで色付けして描画する（HTML エスケープを保ち、エラー診断行と版の表示は従来のままとする）。入力欄では背面に同じ等幅フォントと行高を共有するハイライト層を重ねて内容とスクロール位置を同期し、IME 変換、履歴呼び戻し、`Ctrl+C` 取り消し、選択表示を妨げない（[ADR 0307](adr/0307-syntax-highlight-emet-repl.md)）。

- **継続入力と複数行編集**：入力が未完のときは継続プロンプト（`....>`）を出し、前の行も編集できる状態で次の行を受け付ける。日本語の変換候補を確定する Enter では評価や継続判定を行わない。入力中の `Ctrl+C` で入力全体を取り消し、確定済みの履歴と定義を保ったまま新しいプロンプトに戻る。
- **履歴とセッション**：上下キーは複数行入力内のカーソル移動を優先し、先頭行で上・末尾行で下を押すと入力履歴をたどり、複数行の履歴も改行を保ったまま呼び戻す。確定した空でない入力（値評価および診断エラーになった入力を含む）はアプリデータディレクトリの `emet-repl-history.jsonl` に最大 20,000 件まで永続保存し、上限を超えると古いものから破棄してアプリ再起動後も引き継ぐ（[ADR 0308](adr/0308-persist-emet-repl-history.md)）。空白だけの入力と `Ctrl+C` 取り消しは履歴や評価状態を変えず、「リセット」では今回の実行ログと評価状態だけを初期化して永続化した入力履歴は保つ。同じウィンドウで確定した定義はエラーの後も、またタブの切り替えや下部パネルの開閉後も保持し、ウィンドウを閉じると終了する。
- **評価器と版の表示**：Rust 側で `golem repl emet` をシェルを介さず呼び出して順に処理し（作業フォルダは、どの OS でも OS の一時フォルダとする。[ADR 0341](adr/0341-open-links-and-files-through-the-windows-shell-api.md)）、開始時と「リセット」時に Golem と GolemPrelude の版を表示する。評価器を起動できないときや読み込みに失敗したときは、原因と「再試行」ボタンを示して入力を止める。
- **LSP 連携と補完**：プロジェクト用 `golem lsp` とは分離し、アプリキャッシュ配下の `emet-repl-lsp/` をルートとして `emet_repl_lsp_start` から `temporary = true` の専用 `golem lsp` を起動する（[ADR 0316](adr/0316-add-lsp-and-completion-to-emet-repl.md)）。`.emet` や `manifest.toml` をディスクに書き出さず、`file://<repl_dir>/session-<id>.emet` の VFS 上で受け入れ済み宣言（Rust 側 `EvalOutcome.declarations` が正本）と現在の入力を同期する。裸の式は先頭行を `__aleph_repl_input__ = ` で包んで UTF-16 位置を双方向に変換し、補完候補から `__aleph_repl_input__` を除外する。`didChange` と自動補完（識別子文字、`.`、`::` の 2 文字目の `:`）は 120 ms でデバウンスし、`Ctrl+Space` は即座に発火する。古い応答（`sessionEpoch`、`revision`、`selectionSeq`、`requestSeq` の不一致、または IME 変換中）は破棄する。補完ポップアップは `role="listbox"` / `role="option"`（`min-height: 24px`）で描画し、`dismissOnOutside`（[ADR 0314](adr/0314-dismiss-popovers-on-outside-press-and-blur.md)）で閉じる。表示中は `ArrowUp` / `ArrowDown` / `Enter` / `Tab` をポップアップ操作に割り当てて履歴移動や送信を抑止し、`Shift+Enter` で閉じて改行する。ホバー（ポインタ停止または `Alt+H`）は [ADR 0301](adr/0301-scroll-and-wrap-editor-hover-content.md) の折り返し・スクロールで表示し、本文を HTML エスケープして描画する。`publishDiagnostics` はセッション URI と完全一致する通知だけを受け入れて範囲を逆変換・HTML エスケープし、`manifest.toml` などの診断を無視する。`golem lsp` が未導入・起動失敗・タイムアウト時は、入力・評価・履歴を止めずに `EMET_KEYWORDS` と受け入れ済み宣言の識別子による前方一致フォールバック補完へ切り替える。リセット時および終了時は `didClose` を送ってから専用サーバーを停止する。
- **適用**：「適用」を押すと、今のテキストで案を確かめなおし、当てられれば、下の「アシスタントの書き換えを適用する前のコミット」のとおりに尋ねてから、エディタの一つの変更として当てる（⌘Z で一度に戻る）。当てた後にシートを保存し、ワークスペースが Git リポジトリなら、差分のタブを出す。「適用」を押すまで、ファイルもエディタも変えない。


- **入れられるモデル**：Qwen3-0.6B、Qwen3.5-0.8B、Qwen3.5-2B、Qwen3.5-4B の単一ファイル Q4_K_M と、Qwen4-35B-A3B の 3 分割 GGUF（`Q4_K_M`、`Q2_K`、`ggml-org/Qwen4-35B-A3B-GGUF`、Apache-2.0）の六つで、名前、配布元のリポジトリ、リビジョン、ファイル名、大きさ、SHA-256、ライセンス、シャード一覧（`files`）、推奨対象フラグ（`recommended`）、推奨しきい値（`minRamBytes`、`minFreeDiskBytes`）は `bench/assistant/models.json` に置く（[ADR 0312](adr/0312-qwen4-multishard-models-and-llama-b13507.md)）。フォールバックの既定のモデルは Qwen3.5-4B で、同梱しない（[ADR 0298](adr/0298-download-qwen-model-on-enable-with-progress.md)）。設定の「実験的な機能」の群の「アシスタント」の節の先頭に「アシスタントを有効にする」トグル（`config.json` の `assistantEnabled`、既定は `false`）と検出したメモリおよび空き容量の概要行（取得できない項目は「取得できませんでした」）を置き、無効から有効に切り替えたとき、または有効状態で使用対象モデルが未配置のときに自動でダウンロードを始める。モデル一覧では検出環境に合うちょうど一つのモデルに「推奨」バッジを、要件を超えるモデルに「要件超過」バッジと理由を表示する。すべてのモデルは設定の「アシスタント」の節からダウンロードおよび削除できる（複数シャードは全シャードが揃ったときだけ導入済みとみなし、削除時は存在する全シャードを消し、使用中のモデルを消すときは先頭シャードのパスで `llama-server` を止めてから消す）。ダウンロード前に保存先の空き容量とモデル合計サイズを照合し、空き容量が合計サイズを下回る場合は開始せず理由と次の一手を示す。推奨しきい値を満たさない環境で推奨対象の Qwen4 モデルを手動でダウンロードしようとした場合は、Rust 側のネイティブ確認ダイアログで続行を確かめる。ダウンロードは Rust の側で `/usr/bin/curl` を使い、HTTPS のリビジョンを固定した URL から、アプリのデータのディレクトリの `models/` に先頭シャードから順に一時ファイル `<file>.part` として取る。ダウンロード中は約 100ms ごとに `aleph:model-download-progress` イベントを送り、完了済みシャードと現在取得中の `.part` を合算し単調非減少でクランプした進捗とシャード番号（`shardIndex` / `shardCount`）をプログレスバーに表示する。各シャードは SHA-256 検証後に `<file>.staged` へ移し、全シャード検証後に最終シャードから逆順で配置して先頭シャードを最後に置く。失敗、SHA-256 不一致、または `assistant_cancel_model_download` による中止が起きたときは実行中の `curl` を止めて該当モデルの `.part` と `.staged` をすべて消し、配置済みの完全なモデルには触れない。ダウンロードは一つずつ行う（同一モデルの重複要求は抑止し、別モデルの進行中は拒否する）。
- **使うモデル**：設定の「使うモデル」で、入っているモデルから選ぶ。選んだモデルは `config.json` の `assistantModel` に置き、Rust の側だけが変える。明示選択が導入済みならそれを使い、なければ導入済みの推奨対象モデルのうち `minRamBytes` が最大のものを、それもなければ検出した環境（macOS の `sysctlbyname` と `statvfs`）に応じた 3 段階の推奨モデル（64 GiB RAM 以上かつ空き 40 GB 以上で `qwen4-35b-a3b-q4_k_m`、それ以外で 48 GiB RAM 以上かつ空き 35 GB 以上で `qwen4-35b-a3b-q2_k`、それ未満または取得不能で `qwen3.5-4b`）を使う。`llama-server --model` には常に先頭シャードのパスを渡す（[ADR 0312](adr/0312-qwen4-multishard-models-and-llama-b13507.md)）。
- **`llama-server`**：同梱のものだけを使う。ローカルのコネクタに空白でない頼みを送ったときにだけ、一時のフォルダのアクセス権 0700 のフォルダの UNIX ソケット（`--host <path>.sock`）で待ち受けさせ、TCP のポートは開かない。コンテキストは自動で選ぶ。設定の「ローカルのコンテキスト長の上限」では、自動か 8,192、16,384、32,768、65,536、131,072、262,144 トークンを選べる。モデルが扱える長さが設定の上限より短いときは、その長さを上限にする。設定には起動中のサーバーの長さを示し、上限が設定より短いときはその上限と理由も示す。必要な長さが変わるときは、処理中の頼みが終わってからサーバーを起動しなおす（[ADR 0117](adr/0117-expand-assistant-context.md)）。考える過程は出さない。パネルを開く、コネクタやモデルを選ぶ、頼みを書くだけでは起動しない。起動中のサーバーがあれば使い回す。最後のローカルの頼みが終わるか失敗してから 60 秒たち、処理中の頼みも順番を待つ頼みもないとき、10 秒ごとの確認のうち 60 秒を過ぎた最初の確認で止める。頼みは、届いてから終わるまで、モデルの起動、固定資料の読み込み、推論をひとつの使用期間として扱い、そのあいだは止めない。止めるときは Aleph が起動した子プロセスの終了を待ってソケットのフォルダを消し、止めているサーバーに頼みを渡さない。止めた後も履歴はパネルに残り、次に頼むとモデルを起動しなおす。Aleph を閉じるときも止める（[ADR 0176](adr/0176-start-local-llm-on-demand-and-stop-when-idle.md)）。頼みは、Rust の側の自前の HTTP/1.1 の口で送り、答えの形の JSON Schema、温度 0、シード値 0 で頼む。答えの上限は 4,096 トークンと選んだコンテキスト長の 4 分の 1 のうち小さい方とする。上限で切れた答えはそのまま使わない。プログラム、パス、引数は Rust が決める。
- **Claude Code と Codex のコネクタ**：`Connector::Claude`（ID: `claude`）と `Connector::Codex`（ID: `codex`）は、既定で API モード（`config.json` の `claudeMode` / `codexMode` が未設定または `"cli"` 以外のとき）で動き、明示的に `"cli"` を選んだときだけ CLI モードで動く（[ADR 0313](adr/0313-default-claude-and-codex-to-api-mode.md)）。API モードでは、プロセス環境変数 `ANTHROPIC_API_KEY` または `OPENAI_API_KEY` を Rust 側で読み（`config.json`、WebView、Git、コマンドライン引数、ログ、エラー文には残さない）、非空かつ引用符・バックスラッシュ・改行・制御文字を含まない場合だけ `found` を真とする。未設定または形式不正のときは `curl` を起動せず、ローカルへ頼み直さずに `not_found` を返す。接続先は Claude では `https://api.anthropic.com/v1/messages`（`claudeEndpoint` で指定する場合も完全一致のみ）、Codex では `https://api.openai.com/v1/responses`（`codexEndpoint` で指定する場合も完全一致のみ）だけに限り、ポート番号・ユーザー情報・クエリ文字列・フラグメント・ほかのパスを拒否する。モデル ID は `claudeModel`（省略時は `claude-sonnet-4-6`、実アカウントでの確認待ち）と `codexModel`（省略時は `gpt-5`、実アカウントでの確認待ち）を `^[a-zA-Z0-9._-]+$` で検証する。`/usr/bin/curl -sS -K -`（`-L` 無し）の標準入力へ、Claude は `header = "x-api-key: <key>"`（引数に `anthropic-version: 2023-06-01`）、Codex は `header = "Authorization: Bearer <key>"` を渡し、リクエスト本文（Claude は `output_config.format`、Codex は `store: false` と `text.format`）は `0o700` の一時フォルダ内の `0o600` ファイルに書いて `--data-binary @<file>` で渡し、終了時と中止時にフォルダごと消す。Claude の HTTP 2xx 応答で `stop_reason` が `"refusal"` または `"max_tokens"` の場合は `FailKind::Exit` とする。CLI モードでは、`claude` と `codex` を設定の値（`config.json` の `claudePath` と `codexPath`。Rust の側だけが読み、画面からは空にすることしかできない）、`~/.local/bin`、Homebrew、ログインシェルの PATH（`$SHELL -l -c 'command -v <名前>'`、10 秒で打ち切る）の順に探し、見つかったときだけ選べる。どちらも、空の一時フォルダを作業のフォルダにして、頼みを標準入力で渡し、メインスレッドの外で走らせる。`claude` は `claude -p --output-format json --json-schema <答えの形> --tools "" --no-session-persistence`、`codex` は `codex exec --sandbox read-only --ephemeral --skip-git-repo-check --output-schema <ファイル> -o <ファイル> -C <空のフォルダ>` で起こす。承認は、API モードを `assistantApproved`、CLI モードを別の Rust 専用鍵 `assistantCliApproved` に分け、既存の `assistantApproved` から `assistantCliApproved` へは自動移行しない。初めて使うときは、モードごとに何をどの会社に送るかと利用規約や隔離限界を Rust の側のネイティブのダイアログで示し、認めたときだけ使う。承認の無いコネクタは起こさない。設定の「アシスタント」の節の、モデルの行の後に、Claude Code、Codex、Gemini、Grok の **コネクタの行** を置き、見つかったか（`found`）と承認したか（`approved`）で、状態（「承認しています」「承認していません」「見つかりません (承認しています)」「見つかりません」）を出す。承認しているコネクタの行（見つからなくても）には「**承認を取り消す**」のボタンを置き、押すと確かめずに取り消して、その行とアシスタントのタブのコネクタの一覧を描きなおす。取り消しは Rust の側のコマンド `assistant_revoke` だけが行い、`assistantApproved` と（存在する場合は）`assistantCliApproved` の両方からその ID をすべて除く。`allows_assistant_project_reference` は API モードと CLI モードのいずれでも常に偽を返す。取り消したコネクタで次に頼むと、承認のダイアログがもう一度出る。送っている最中の頼みは止めない（[ADR 0089](adr/0089-revoke-connector-approval.md)、[ADR 0310](adr/0310-add-gemini-connector.md)、[ADR 0311](adr/0311-add-grok-connector.md)、[ADR 0313](adr/0313-default-claude-and-codex-to-api-mode.md)）。
- **Gemini のコネクタ**：`Connector::Gemini`（ID: `gemini`、表示名: `Gemini`）は API モード（既定）と CLI モード（`config.json` の `geminiMode` が `"cli"` のとき）を持つ（[ADR 0310](adr/0310-add-gemini-connector.md)）。API モードではプロセス環境変数 `GEMINI_API_KEY` を Rust 側で読み（`config.json`、WebView、Git、コマンドライン引数、ログ、エラー文には残さない）、`/usr/bin/curl -sS -K -`（`-L` を付けずリダイレクトを辿らない）の標準入力へ `header = "x-goog-api-key: <key>"` を渡して、公式の Gemini Developer API（既定は `gemini-2.5-flash`、`geminiModel` で変更可）または許可済みの Vertex AI HTTPS エンドポイント（`geminiEndpoint`、クエリ文字列・フラグメント・ユーザー情報・ポート番号を拒否）を呼び出す。リクエスト本文は `0o700` の一時フォルダ内の `0o600` ファイルに書き、`--data-binary @<file>` で渡して終了後にフォルダごと消す。CLI モードでは `geminiPath`（Rust の側だけが変えられる）、`~/.local/bin`、Homebrew、ログインシェルの PATH の順で `gemini` を探し、空の一時フォルダを作業フォルダにして `NO_COLOR=1` と `-p <指示> --output-format json --sandbox --approval-mode plan` で起動し、`~/.gemini/` などの OAuth 認証ストアは参照しない。応答の検証、承認（`assistantApproved` に `"gemini"`）、取り消し（`assistant_revoke`）、同意ダイアログの文言（Google への送信内容、無料枠の学習・人手レビュー警告、有料枠の非学習、CLI モードの隔離限界）は既存規約に従い、`allows_assistant_project_reference` は常に偽を返す。
- **Grok のコネクタ**：`Connector::Grok`（ID: `grok`、表示名: `Grok`、`program()` は `None`）は API 専用モードで動く（[ADR 0311](adr/0311-add-grok-connector.md)）。プロセス環境変数 `XAI_API_KEY` を Rust 側で読み（`config.json`、WebView、Git、コマンドライン引数、ログ、エラー文には残さない）、非空かつ引用符・バックスラッシュ・改行・制御文字を含まない場合だけ `found` を真とする。未設定または形式不正のときは `curl` を起動せず、ローカルへ頼み直さずにエラーを返す。接続先は既定の `https://api.x.ai/v1/responses`（`store: false` を明示）か、`config.json` の `grokEndpoint` で完全一致指定した `https://api.x.ai/v1/chat/completions` だけに限り、クエリ文字列・フラグメント・ユーザー情報・ポート番号やほかのパスを拒否する。モデル ID は `grokModel`（省略時は `grok-4.7`、実アカウントでの確認待ち）を `^[a-zA-Z0-9._-]+$` で検証する。`/usr/bin/curl -sS -K -`（`-L` 無し）の標準入力へ `header = "Authorization: Bearer <key>"` を渡し、リクエスト本文は `0o700` の一時フォルダ内の `0o600` ファイルに書いて `--data-binary @<file>` で渡し、終了後にフォルダごと消す。`json_schema` の構造化出力（`aleph_answer`）を要求し、2xx 応答の本文テキスト（Responses API の `output_text`、Chat Completions API の `choices[0].message.content`）を `parse_answer_for` で検証し、応答本文や stderr に含まれるキー文字列は伏せてから返す。承認（`assistantApproved` に `"grok"`）、取り消し（`assistant_revoke`、`grokPath` は持たない）、同意ダイアログの文言（xAI への送信内容、API キー経由、既定での非学習、最大 30 日程度の一時保持、消費者向け Grok 規約との区別）は既存規約に従い、`allows_assistant_project_reference` は常に偽を返す。
- **頼み直し**：Claude Code、Codex、Gemini、または Grok が、起こせない、0 でない状態で終わる、答えが答えの形に合わない、時間切れ（通常は 120 秒、原稿全体は 10 分）のときは、同じ頼みをローカルで一度だけ頼み直し、答えにどのコネクタで答えたかと頼み直した理由を付ける（ただし API モードでのキー未設定・形式不正、および `manuscript` が真のときのコンテキスト上限超過では頼み直さない）。ローカルも失敗したら、両方の理由を示す。中止フラグが立ったときは子プロセスグループを終了して一時フォルダを削除し、ローカルへ頼み直さない。
すべてのアーカイブと章を取ってきて照合してから、まとめて入れる。どれかの照合に失敗すれば止まり、何も入れない。入れるときは、前に入れた llama.cpp とマニュアルを消してから写す。

## ブックマーク

シートと、シートの中の一行をブックマークできる（[ADR 0025](adr/0025-bookmarks.md)）。

- ⌘D（`bookmark.toggle`）でエディタのカーソルの行を、ツリーの行の右クリックのメニューと `bookmark.toggleSheet` でシートをブックマークする。すでにあれば外す。
- カーソルの行は、テキストエディタと Canvas エディタのどちらでもブックマークできる。`bookmark.toggle` は、カーソルの位置を返すエディタで使え、PDF、画像、プロットのビューでは使えない（[ADR 0201](adr/0201-bookmark-the-caret-line-in-the-canvas-editor.md)）。
- ブックマークは、ワークスペースのルートの `.aleph/bookmarks.json` に、ルートからの相対パスで置く（行のブックマークは行の番号とその行の文字も持つ）。Git で同期すれば、ほかの機械でも同じになる。
- サイドバーの「ブックマーク」（リボンのピンのアイコン）に並べる。各行にシートの名前と、行のブックマークなら行の番号と文字の初めの 40 字を出す。押すと開き、つまみのドラッグで並べ替え、× で外す。見つからないファイルと、パスがワークスペースの外を指すもの（`..` で外へ出る、絶対パス、`~` で始まる、[ADR 0048](adr/0048-paths-in-arguments-and-data-files.md)）は薄く出し、押すと知らせる。
- 行のブックマークで移るときは、残した番号の行の文字が残した文字と同じならその行に、違えば近い順に同じ文字の行（前後で同じ距離なら前）に、見つからなければ残した番号の行に移り、番号を残し直す。
- Aleph でファイルやフォルダの名前を変えると、その上とその下のブックマークのパスも変わる。

## 最近開いたシート

開いたシートを、ワークスペースごとに新しい順に覚える（[ADR 0026](adr/0026-recent-files.md)）。

- シートを開くと（どこから開いても）、そのパスを並びの先頭に置き、すでにあれば先頭へ移す。まとめて開いた章は、右サイドバーが従う章を先頭に、すべて置く。並びはワークスペースごとに 50 件までで、機械ごとの履歴として `config.json` の `ui` の `recent` に置く。
- サイドバーの「ブックマーク」のパネルの下に「最近開いたシート」として出し、押すと開く。見つからないシートは出さず、次に並びを書き直すときに並びから落とす。「消去」で今のワークスペースの並びを空にする。
- Aleph でファイルやフォルダの名前を変えると、並びのパスも変わる。
- 起動したときは、残したタブを開き直す（[タブと分割](#タブと分割)）。開き直すタブがなければ、並びの先頭の、まだあるシートを開く。

## シートを名前で開く

⌘P（コマンド `file.quickOpen`）で、パレットと同じ入力欄を出し、今のワークスペースのシートを名前で探して開く（[ADR 0022](adr/0022-quick-open.md)）。

- 候補は、ツリーに出すファイルのうちシートとして開けるもので、畳んだフォルダの中のものも含む。同名のファイルはワークスペースからの相対パスで区別する。
- 入力が空のときは、最近開いたシート（[ADR 0026](adr/0026-recent-files.md)）を新しい順に出す。
- 入力があるときは、見出しから取った名前と、ワークスペースのルートからのパスの両方と照らし、高いほうの点数を取る。照らし方はコマンドの一覧と同じで、最近開いたシートには新しいものほど大きく加点する。上位 50 件を出し、一致した文字を太字にする。
- 各行に、名前（見出しがなければファイル名）と、薄くパスを出す。↑↓ で選び、↩ で選んでいるタブの中身と入れ替えて開き、⌘↩ で新しいタブに開く（[タブと分割](#タブと分割)）。Esc か一覧の外を押すと閉じる。
- 入力欄の先頭に `>` を打つと、コマンドの一覧に変わる。

## タブと分割

エディタの枠は、一つか、左右に並べた二つの **ペイン** に分かれる（[ADR 0024](adr/0024-tabs-and-split.md)）。
ペインは **タブ** の並びを持つ。タブは、一つのシート、まとめて開いた複数の章、プロジェクトのプロット、プレビュー、差分のどれかを持つ。
右サイドバー、ステータスバー、ツールバーは、選んでいるペインの選んでいるタブに従う。ただし、プレビューのタブかプロットのタブを選んでいるあいだは、映すタブ（下の「プレビュー」）に従う（[ADR 0087](adr/0087-preview-in-a-tab.md)）。

- 同じシートは、すべてのペインとタブを通して一度だけ開く。開いているシートを開こうとすると、そのタブとペインを選び、まとめて開いた章の一つならその章に移る。
- ツリー、検索、診断、⌘P の ↩ は、選んでいるタブの中身を入れ替える。⌥ を押しながらツリーの行を押したとき、⌘P で ⌘↩ を押したとき、タブの並びの「＋」（⌘P を出す）から選んだときは、新しいタブとして開く。
- ⌘W（`file.closeTab`）とタブの × で、変更のあるシートを保存してからタブを閉じる。閉じたあとは右隣、なければ左隣のタブを選ぶ。最後のタブを閉じると空のペインになる。ウインドウを閉じるキーは ⇧⌘W とする。
- タブは縮めず、名前の幅（220px まで）を保つ。タブがペインの幅を越えると、タブの並びを横にスクロールして見る（[ADR 0107](adr/0107-scroll-overflowing-tab-bar.md)）。「＋」は並びの外の右端に置き、いつも見える。スクロールバーは出さず、隠れたタブがある側の端に薄い影を出す。
  - 選んでいるタブは、並びを描き直したときと並びの幅が変わったときに、全体が見えるまで最小の量だけスクロールして見せる。見える幅より広いタブは、先頭をそろえる。
  - 並びの上の縦のホイールは、並びがあふれているときだけ並びを横に動かす。横の量のほうが大きいホイール（トラックパッドの横のスワイプ、⇧ を押したホイール）は、そのまま横に動かす。
  - タブをドラッグしているあいだ、ポインターが並びの左右の端から 24px の内側にあると、その向きに画面を描くたびに 8px ずつスクロールする。「＋」の上に置くと、並びの末尾に入る。
- ⌃Tab と ⌃⇧Tab（`view.nextTab`、`view.prevTab`）で選んでいるペインのタブを巡り、⌘1 から ⌘9（`view.tab1` から `view.tab9`）でその番号のタブを選ぶ。タブはドラッグで並べ替え、ほかのペインへ移せる。
- `view.split`（「右に分ける」）で、選んでいるタブを右のペインに移す（[ADR 0037](adr/0037-split-conditions.md)）。タブが一つのペインは分けず、コマンドの一覧にも出さない。分けたあとは、選んでいるタブをもう一方のペインの末尾に移し、そのペインを選ぶ。左右のどちらのペインでも、タブを閉じるか移すかしてタブがなくなると、分割をやめ、残ったペインを選ぶ。ペインを押すとそのペインを選び、選んでいるペインのタブに印を付ける。ペインの幅はあいだの境目のドラッグで変え、`ui` の `splitRatio` に残す。
- 縦と横は画面全体で一つとし、各タブの本文がすべて縦書きにできる形式のときだけ縦にする。
- タブの右クリックのメニューの「移動と表示」にある「Finder で表示」で、そのタブの焦点のあるシートを、プロットのタブではプロジェクトの `plot.csv` を Finder で表示する（[ADR 0053](adr/0053-reveal-in-finder.md)）。対象のシートやプロットのないタブでは、「Finder で表示」は出ない。
- ライブラリ、プレビュー、プロット、差分、フォント見本のタブの右クリックのメニューの「移動と表示」にある「別ウィンドウで開く」で、右クリックしたタブを、その時点のタブ ID で選んで独立ウィンドウに移す（[ADR 0175](adr/0175-open-any-tab-in-a-separate-window.md)）。メニューを開いた後にタブが閉じられていれば、何もしない。ライブラリは [ADR 0137](adr/0137-detach-the-library-window.md) の切り離しを使う。プレビューは表示モード（本文かページ。プロジェクトに属さないシートでは本文）を、プロットはプロジェクトを引き継ぐ。独立ウィンドウが準備できたと知らせるまで元のタブを外さず、同じタブの移動は一件ずつ受け付ける。6 秒以内に準備できないか、開けなかったときは、元のタブを残して理由を通知する。独立ウィンドウの「タブに戻す」を押すか、ウィンドウを閉じると、プロットは編集を書き込んでから、タブを元のペインの元の位置に戻す。元のペインがなくなっていれば、選んでいるペインの末尾に戻す。同じプレビューか同じプロジェクトのプロットのタブを開き直していたときは、増やさずにそのタブを選ぶ。独立ウィンドウには、既存のプレビューとプロットのウィンドウと同じ権限だけを与える。
- 差分とフォント見本のタブは、プレビューと同じ手順で独立ウィンドウに移す（[ADR 0196](adr/0196-move-sheet-tabs-to-a-separate-window.md)）。独立ウィンドウは、移したときの状態をメインウィンドウに求めて描いてから、準備できたと知らせる。
  - 差分のタブは、ワークスペースのパス（スナップショットの差分ではスナップショット）を受け取り、独立ウィンドウで差分を描く。独立ウィンドウには Git の操作を許さないので、ワークスペースの差分は、独立ウィンドウの求めに応じてメインウィンドウが Git から読んで送る。メインウィンドウが読むのは移したタブのワークスペースだけで、求めの中のパスは使わない。描く HTML はメインウィンドウのタブと同じで、「再読み込み」もメインウィンドウに読み直しを求める（[ADR 0276](adr/0276-read-the-moved-diff-in-the-main-window.md)）。差分の中のファイルのリンクは、メインウィンドウにファイルを開くことを求める。スナップショットの「再読み込み」は、メインウィンドウのストアにあるシートの内容と比較元を受け取り、独立ウィンドウの中でスナップショットを差し替える。「ワークスペース全体の差分」は、独立ウィンドウの中でワークスペースの差分に切り替える。戻すときは、差し替えた後のスナップショット（またはワークスペースの差分）をタブに戻す。差分のタブが開き直されていれば、増やさずにそのタブに入れる。
  - フォント見本のタブは、プロジェクトとフォントのパスを受け取り、独立ウィンドウで見本を描く。見本文と言語はメインウィンドウのフォントのパネルにあるので、メインウィンドウは、そのプロジェクトの見本文が変わるたびに、新しい見本文と言語を独立ウィンドウに送る。戻すときは、同じプロジェクトとフォントの見本をタブに戻す。同じ見本のタブが開き直されていれば、増やさずにそのタブを選ぶ。
- テキストのシート（原稿、Markdown、Emet などエディタで開くものと、表で開く CSV と TSV）、PDF、画像のタブも、「別ウィンドウで開く」でシートのウィンドウに移せる（[ADR 0196](adr/0196-move-sheet-tabs-to-a-separate-window.md)）。一つのタブに複数のシートがあれば、その並びと前に出ているシートごと移す。
  - 移したタブはメインウィンドウのストアに残り、シートのウィンドウが準備できたと知らせた後は、ウィンドウの印を付けてタブの列とエディタ領域に出さない。そのシートは、ほかのタブのシートと同じく、編集、保存、自動保存、名前の変更、外での変更の検知、LSP の同期の対象になる。シートのウィンドウは、ストアと LSP を持たず、ファイルに直接書き込まない。
  - 同じシートは、すべてのウィンドウを通して一度だけ開く。移したシートを開こうとしたとき（まとめて開いた章の一つ、差分のリンクを含む）は、そのシートのウィンドウを前に出し、そのシートを前に出す。
  - 二つのウィンドウで同時に変わった内容は、位置をずらして合わせ、入力を捨てない。メインウィンドウがシートの内容の正で、変更を受け付けた順に当て、一つ当てるたびにそのシートの版を一つ増やす。シートのウィンドウは入力をすぐに手元に当て、確かめた版を添えて送る。版が古ければメインウィンドウは断り、シートのウィンドウは先に受け付けられた変更に合わせて自分の変更の位置をずらしてから送り直す。同じ位置に入れた文字は先に受け付けたものを前に置き、消す範囲の中に相手が入れた文字は残す。外での変更の食い違いの画面のように、内容を読んでから答えを待つ処理は、待つあいだに受け付けた変更に合わせて答えをずらしてから当てる。
  - シートのウィンドウの ⌘S は、送った変更がすべて受け付けられてから、メインウィンドウに保存を求める。「タブに戻す」とウィンドウを閉じるボタンも、変更がすべて受け付けられてからタブを戻す。戻したタブはキャレットの位置を引き継ぎ、取り消しの履歴とスクロールの位置は引き継がない。移すことと戻すことだけでは、ファイルに書き込まない。
  - シートのウィンドウでは、文字の入力、取り消しとやり直し、保存、縦書きと横書きの切り替え、診断の表示、補完、ホバーを使える。縦書きと横書きは、移したときのメインウィンドウの値で始め、切り替えてもメインウィンドウには伝えない。
  - シートのウィンドウは LSP を起動しない。補完とホバーは、シートのウィンドウの変更がすべて受け付けられてから、メインウィンドウに求める。メインウィンドウは、同じプロジェクトの一つの接続で、メインウィンドウにある内容について求め、応答を返す。答えが届く前にシートのウィンドウの内容が変わっていれば、その答えは使わない。メインウィンドウは、移したシートの診断を受けるたびに、その診断と、診断が指す内容の版をシートのウィンドウに送る。シートのウィンドウは、その版の診断を、まだ受け付けられていない入力に合わせてずらしてから出す。
  - PDF は、メインウィンドウが送るシートのプロジェクトのフォルダ（無ければファイルのフォルダ）で、シートのウィンドウが shem で描く。解像度は、設定が空なら、メインウィンドウの PDF のタブと同じく、中身の幅に合わせて決め、幅が変わると描き直す（[ADR 0349](adr/0349-show-page-images-pixel-for-pixel.md)）。PDF と画像のファイルが変わると、メインウィンドウの合図でシートのウィンドウが描き直す。
  - 画面の状態には、移したタブをウィンドウの印を付けたまま書く。メインウィンドウを再読み込みしたときと、落ちて読み直されたときは、シートのウィンドウを開いたままにする。読み直したメインウィンドウは `aleph:main-started` を送り、シートのウィンドウは手元の内容を送って登録し直す。メインウィンドウは、その内容を同じシートのタブ（無ければ新しいタブ）に未保存の内容として入れる。1 秒たっても登録し直しが無い印の付いたタブは、印を外して出す。
  - メインウィンドウを閉じる前と Aleph を終える前は、シートのウィンドウの手元の内容をストアに入れてから保存し、シートのウィンドウを閉じる。1 秒たっても答えないウィンドウは、ストアの内容のまま保存する。次に起動したときは、移したタブはメインウィンドウのタブとして戻る。
- タブを切り替えても、エディタは捨てずに隠しておくので、カーソル、スクロールの位置、取り消しの履歴は保たれる。タブは id を持ち、シートの名前を変えても同じエディタを使う。
- ワークスペースごとのタブの並び、選んでいるタブ、分割を `ui` の `tabs` に残し、起動したときに開き直す。プレビューのタブも `{ "preview": true }` として並びに残し、二つ以上あれば最初のものだけを戻す。映すタブは残さず、戻した後に決め直す。開けないシートは飛ばし、残せるタブがなければ最近開いたシートの先頭を開く（[ADR 0026](adr/0026-recent-files.md)）。ワークスペースを切り替えると、タブは空になる。

差分の本文は sandboxed iframe に置く。ファイルを開く要求は専用のメッセージポートを通り、表示したファイル、送り元と宛先を照合する。プレビューが初回に失敗したときのエラー文も、独立した文書の中で選択できる。 [ADR 0115](adr/0115-isolate-tabs-and-authorize-ipc.md)

マウスを離して働く操作は、同じ部品の上で押した操作の解放だけで働く（[ADR 0115](adr/0115-isolate-tabs-and-authorize-ipc.md) I2）。
対象は、タブ列のタブを閉じるボタンと「＋」、プレビューの埋め込みの見出しとウィキリンク、差分のファイル名である。
別の場所や別のタブの枠の中で押してから、これらの上で離しても何もしない。
押した後で、そのタブが隠れるか、ウィンドウから焦点が外れると、押した操作は終わり、後の解放では何もしない。
タブのドラッグも、ウィンドウから焦点が外れると移さずに終わり、押したタブがその場所に無くなっていれば何もしない。
キーボードで押したリンクやボタンは、押下が無くても働く。

## ウィキリンク

`.md` のシートの中で、`[[行き先]]`、`[[行き先|表示する文字]]`、`[[行き先#見出し]]`、`[[#見出し]]` をウィキリンクとする（[ADR 0027](adr/0027-wikilinks-in-markdown.md)）。
コードのスパンとコードブロックの中と、`\[[` は読まない。`.gm` の中には入れないが、`.gm` は行き先になれる。

- 行き先は、ワークスペースのテキストの形式のファイルから、パス（`/` か拡張子を含むとき。書いたシートのディレクトリから、次にワークスペースのルートから。拡張子がなければ `.md`）、拡張子を除いたファイル名（`.md`、`.gm`、ほかの順）、シートの名前（最初の見出し）の順に探す。NFC にそろえ、大文字と小文字は区別する。候補が複数あれば、同じディレクトリ、次にパスの近いもの、それでも決まらなければパスの順の最初を選び、情報の診断を出す。
- `#見出し` は、行き先の見出しの行を上から探す。見つからなければ先頭を開き、警告の診断を出す。見つからない行き先は、点線の下線を引き、警告の診断を出す。プレビューでは、見つからない行き先へのリンクを薄い色で出す。
- エディタでは、`[[`、`]]`、`#`、`|` を記号の色、行き先を別の色にする。⌘ を押しながらリンクを押すと行き先を開き、見つからない行き先では、書いたシートと同じディレクトリに `# 行き先` だけのシートを作るかを確かめる。押した位置がリンクの両端の上でも、そのリンクとして扱う。`[[` の後ではシートのファイル名と名前を、`#` の後では行き先の見出しを補完する。
- 診断（出どころ `wikilink`）は、シートの検査（`.md` のシートにだけ検査を返す）として、Canvas のエディタで出す（[ADR 0231](adr/0231-check-and-follow-wiki-links-in-the-canvas-editor.md)）。検査は、シートを開いたときと、入力が 500 ミリ秒止まって索引を作り直したときに、検査の口の `path()` が返す今のパスで行き先を引く。行き先の無いリンクの点線の下線は、`.md` のシートに付くエディタの拡張（`ctx.editorPlugins`）が引き、診断と同じリンクの解析を使う（[ADR 0236](adr/0236-make-the-canvas-editor-the-only-editor.md)）。
- Canvas のエディタでは、リンクの字に色を付け、行き先の無いリンクは、点線の下線に加えて、行のガーターの印とそのホバーで知らせる。⌘ を押しながらリンクを左のボタンで押すと、行き先を開くか、作るかを確かめる。このとき、選択は始めず、続く `click`（ダブルクリックを含む）でも選択を変えない。リンクの外を押したときは、今のとおり選択を始める。リンクの補完は、`.md` のシートに付くエディタの拡張の補完として動く（[ADR 0236](adr/0236-make-the-canvas-editor-the-only-editor.md)、[ADR 0197](adr/0197-canvas-editor-accessibility.md)、[ADR 0231](adr/0231-check-and-follow-wiki-links-in-the-canvas-editor.md)）。
- 右サイドバーの「リンク」に、開いているシートを指すリンクを、リンクを持つシートごとの見出し（名前とリンクの数、押すとそのシートを開く）の下に、行の番号と行の文字でまとめて出し（一つの行は一度だけ。シートはパスの順、行は番号の順。節の見出しにシートの数とリンクの数を出す、[ADR 0038](adr/0038-backlinks-by-sheet.md)）、`.md` ではそのシートから出るリンクも出す。押すとその行か行き先を開く。リンクの索引は、ツリーを読み直すときに作り、編集が 500 ミリ秒止まったときと保存したときに直す。
- プレビューでは、表示する文字（なければ行き先、見出しがあれば `行き先 > 見出し`）のリンクとして出し、押すと行き先を開く。gm への変換と字数では、表示する文字だけを残す。
- ファイルツリーで改名すると、Wiki リンクと埋め込みの行き先も、改名前と同じファイルを指すように書き換える。改名には Golem LSP の契約版 2 が要る（[ADR 0071](adr/0071-update-path-references-on-rename.md)、[ADR 0265](adr/0265-require-a-complete-rename-plan-and-persistent-recovery.md)）。

## キーワード

シートに、書き手がキーワードを付けられる（[ADR 0028](adr/0028-keywords.md)）。
キーワードは、シートのメタデータ（`.aleph/notes.json`、[ADR 0012](adr/0012-sheet-goals-and-notes.md)）の `keywords` に、付けた順に置く。前後の空白を除き、NFC にそろえて比べ、同じものは一つにする。空の並びは書き出さない。プロジェクトの中のプロジェクトのシートでは、[ノートと同じ決まり](#シートの目標とノート)で見つけた記録を一度だけ数える。外側の記録のうち、シートがツリーに無いものは数えない（[ADR 0355](adr/0355-preview-the-projects-inside-a-book.md)）。

- 右サイドバーの「添付」の「キーワード」に、このシートのキーワードを × つきで並べ、末尾の欄で ↩ を押すと足す。欄の候補は、同じルートのシートに付いているキーワードを、使われている数の多い順に出す。その下の「プロットから」に、プロットの行の視点人物、登場人物、場所、サブプロットを今までどおり出す（書き換えられない）。
- サイドバーの「キーワード」のパネルに、今のワークスペースのすべてのルートのキーワードを、件数とともに名前の順に出す。プロットから読んだ名前も、列ごとの見出しの下に出す。押すと、そのキーワードを持つシート（プロットの名前なら、その名前を持つ行のシート）を出し、押すと開く。⌘ を押しながら押すと、選んだキーワードをすべて持つシートに絞る。
- キーワードの行の右クリックのメニューから、名前を変える（同じ名前があれば一つにまとめるかを確かめる）、すべてのシートから外す、ができる。
- ファイルの名前を変えると、メタデータのキーと一緒にキーワードも移る。

## 埋め込み

`.md` のシートで、行の全体が `![[行き先]]`、`![[行き先#見出し]]`、`![[画像のパス]]` のものを埋め込みとする（[ADR 0029](adr/0029-embeds.md)）。行き先の決め方はウィキリンクと同じで、行の途中の `![[…]]` はウィキリンクとして扱う。

- プレビューでは、埋め込みの行き先を先に読み（開いているシートはエディタの今の文字）、枠で囲んだ中身に置き換えて描く。枠の見出しに行き先のシートの名前（最初の見出し、なければファイル名。見出しがあれば `名前 > 見出し`）を出し、書いた行き先が名前と違うときは薄く添える（[ADR 0039](adr/0039-embed-frame-titles.md)）。見つからない行き先は書いた行き先を、画像はファイル名を出す。見出しを押すと行き先（見出しの行）を開く。
- 中身は、`.md` なら Markdown として描き、その中の埋め込みも置き換える。`.gm` は記号を取り除いた本文、そのほかのテキストは `<pre>`、PNG、JPEG、GIF、WebP、SVG は画像として出す。`#見出し` は、その見出しの行から、同じかより上の階層の次の見出しの前までとする。
- 入れ子は 3 段まで。それより深いものと、自分や祖先を埋め込むものは、「（入れ子が深すぎるため埋め込みません）」「（循環のため埋め込みません）」とだけ出す。一つのプレビューで埋め込む中身は合計 20 万字までとし、超えた分は「（長すぎるため省きました）」と出す。見つからない行き先と見出しは、その旨を枠の中に出す。
- 埋め込んだシートを保存すると、開いている Markdown のプレビューを描き直す。
- エディタでは、埋め込みの `!` も記号の色にし、行き先はウィキリンクと同じに出す。⌘ を押しながらの押下で行き先を開く。
- gm への変換では、画像の埋め込みを `@figure` に、シートの埋め込みを行き先の名前だけの段落にする。字数には埋め込みの中身を数えない。

## 文章の検査

`.gm`、`.md`、`.txt` の本文を、形態素の解析なしに判断できる規則で検査し、診断として出す（[ADR 0030](adr/0030-spelling-and-grammar.md)）。

- 検査する範囲は形式ごとに異なる。`.gm` は、命令の頭と引数、式、コメント、エスケープ、コードブロックを除いた文字（散文スロット、地の文、見出し）を検査する。`.md` は、コード、リンクと画像のリンク先、ウィキリンクの行き先を除いた文字を検査する。
- 三つの形式で、本文中の絶対 URL を検査から除く。大小文字を問わず `http://` または `https://` で始まり、URL として解析できてホストを持つ文字列が対象である。裸の URL と山括弧で囲んだ URL を扱う。空白、制御文字、山括弧、引用符、日本語の括弧、`。`、`、` で候補を区切り、候補末尾の `.`、`,`、`!`、`?`、`;`、`:` は本文に残す。丸括弧と角括弧は対応していれば URL に含め、対応する開き括弧のない閉じ括弧の手前で区切る。日本語のパスも URL に含める（[ADR 0094](adr/0094-exclude-urls-from-proofreading.md)）。
- `.gm` では、`##1##`、`##3:tcy##`、`##0.1##` のような数の糖衣構文を両端の `##` ごと検査から除く。Rust が範囲を求め、ほかの規則と英語の綴り検査に同じ本文範囲を使う。散文スロットを含め、前後の本文を元の位置で検査する。 [ADR 0123](adr/0123-exclude-golem-number-shorthand-from-proofreading.md)、[ADR 0140](adr/0140-exclude-styled-number-shorthand-from-proofreading.md)
- 除外した範囲をまたいで規則を当てず、英語の綴り検査にも渡さない。診断位置には、元の文書の UTF-16 コード単位を使う。
- 規則と重さ：ら抜き言葉（決まった一覧の動詞、情報）、表記ゆれ（「出来る」と「できる」などの組と、片仮名の末尾の長音の有無。少ないほうの書き方に、多いほうの数を添える。情報）、句読点の連続（警告）、全角の英数字（情報。縦組みのシート、つまりプロジェクトの `style.toml` が `writing-mode = "vertical"` のシートでは検査しない。`style.toml` を保存したら、そのプロジェクトの開いているシートを検査し直す。[ADR 0057](adr/0057-no-fullwidth-check-in-vertical.md)）、半角の片仮名（警告）、英語の綴り（macOS の `NSSpellChecker` に語の一覧を渡し、誤った語を返す。語ごとに覚える。情報）。
- 診断は出どころを分けて重ねる（`setDiagnostics(一覧, 出どころ)`）。LSP、ウィキリンク、検査の診断は互いに置き換えない。どれもステータスバーの「エラー n　警告 m」に数え、下部パネルに出す（[ADR 0055](adr/0055-problems-panel.md)）。
- 文章の検査は、シートの検査（`ctx.sheetChecks`、下の「panini による検査」を参照）として、Canvas のエディタで動く（[ADR 0228](adr/0228-proofread-in-the-canvas-editor.md)）。登録は、`.gm`、`.md`、`.txt` のシートにだけ検査を返し、ほかの種類のシートには `null` を返す。Canvas のエディタでは、診断を範囲の下線ではなく行の印として、余白の印、印に重ねたときの吹き出し、キーボードのホバー、読み上げ、下部パネルの「問題」に出し、本文を変えると検査が動くまで消える。
- エディタを作った直後に一度と、本文が最後に変わってから 700 ミリ秒の後に一度、文書の全体を検査する。30 万字を超えるシートは検査しない。
- ステータスバーは、表示しているシートの今の本文が 30 万字を超え、設定の文章の検査が入っているときだけ、「長いため文章の検査をしていません」と出す。エディタの種類によらず同じ判定で、検査の結果は記録しない（[ADR 0228](adr/0228-proofread-in-the-canvas-editor.md)）。
- 設定の「文章の検査」で、全体と規則ごとのオンとオフ（既定はすべてオン）、英語の綴りで無視する語（1 行に 1 語、大文字と小文字は区別しない）を変える。値は `config.json` の `proofread` に置き、変えたら開いているエディタの検査をやり直す。形態素の解析が要る検査は [ロードマップ](roadmap.md) に載せた。

### panini による検査（実験的な機能）

設定の「実験的な機能」の群の「panini」の節のトグル「panini で文章を検査する」を入れたときだけ、外部のツール panini（https://github.com/tett23/panini-lint ）で `.gm`、`.md`、`.txt` の本文を検査し、出どころ `panini` の診断として出す（[ADR 0223](adr/0223-proofread-with-panini-as-an-experiment.md)、[ADR 0225](adr/0225-add-an-experimental-group-to-settings.md)）。
上の文章の検査を置き換えるものではなく、その入り切りとは別に動く。
panini はまだ PoC の段階にあり、出力の形が変わると失敗を出すので、既定では切ってある。

- panini の検査は、シートの検査として、Canvas のエディタで動く（[ADR 0227](adr/0227-run-panini-in-the-canvas-editor-and-reload-it.md)）。
  シートの検査は、`ctx.sheetChecks` に登録する。登録は、シートを受けて、そのシートで動かす検査か、動かさないときは `null` を返す。panini の登録は、`.gm`、`.md`、`.txt` のシートにだけ検査を返す。
  検査は、検査の口（シートの今のパスを返す `path()`（名前を変えた後は新しいパス、[ADR 0231](adr/0231-check-and-follow-wiki-links-in-the-canvas-editor.md)）、今の本文を返す `text()`、本文が変わるたびに呼ぶ関数を足して止める関数を返す `listen(f)`、出どころごとに診断を置き換える `setDiagnostics(一覧, 出どころ)`）を受けて、後始末の関数を返す。
  エディタは、作ったときにそれぞれの検査を一度だけ動かし、閉じたとき（`destroy()`）に後始末を一度だけ呼ぶ。
  エディタの拡張（`ctx.editorPlugins`）は Canvas のエディタで動く。LSP、JSON の検査と整形、Wiki リンクの点線と補完が拡張である（[ADR 0236](adr/0236-make-the-canvas-editor-the-only-editor.md)）。画像の貼り付けは、下の「画像の貼り付け」の節のとおりに動く。Wiki リンクの診断はシートの検査として動く（[ADR 0231](adr/0231-check-and-follow-wiki-links-in-the-canvas-editor.md)）。
  Canvas のエディタは、⌘ を押した左のボタンの `pointerdown` を、選択より先に `ctx.canvasMetaPointer` の登録に順に渡す。登録は、シートのパス、種類、本文と、座標から引いた本文の位置を受け、処理したかを返す。処理した登録があれば、それより後の登録には渡さず、選択を始めず、続く `click` でも選択を変えない（[ADR 0231](adr/0231-check-and-follow-wiki-links-in-the-canvas-editor.md)）。
- 検査の時機は上の文章の検査と同じで、シートを開いたときと、入力が 700 ミリ秒止まったときである。30 万字を超えるシートでは検査せず、`panini` の診断を消す。
- 一つのシートで同時に動かす panini は一つまでとする。動いている間に次の時機が来たら、返った後に一度だけ検査し直す。下の `panini_deps` は、この数に数えない。ホバーから一度だけ動き、検査の時機を遅らせないためである（[ADR 0235](adr/0235-show-the-dependency-structure-of-panini-p02005-in-the-hover.md)）。
- 返った時点でトグルが切れているか、本文が検査した時点と違うときは、結果を描かない。
- 検査の時機に失敗したときは、そのシートの `panini` の診断を消し、誤りの文を設定の「実験的な機能」の群の「panini」の節に出す。通知は出さない。通知を出すのは、下の panini の再読み込みのときに限る。
- トグルを切ると、開いているすべてのシートの `panini` の診断を消し、ほかの出どころの診断は残す。入れると、開いているシートをすぐ検査する。
- 画面は Rust の `panini_lint(text, kind)` を呼ぶ。`kind` は `gm`、`md`、`txt` のどれかに限り、ほかはプロセスを起こさずに拒む。コマンドはメインのウィンドウの組だけに許す。
- `panini_lint` は、アプリのキャッシュのディレクトリの下に呼び出しごとの新しいディレクトリを作り、本文を `sheet.<kind>` に書き、そのディレクトリを作業ディレクトリにして `panini lint <そのファイル> --lang ja --json` を動かす。引数はこの五つに決まっていて、画面からは変えられない。作業ディレクトリを空にするのは、作業ディレクトリの `.panini/cache` で結果が変わらないようにするためである。終わったら、成否によらずそのディレクトリを消す。
- 10 秒で終わらなければ、プロセスを止めて失敗とする。終了コードが 0 か 1 で、標準出力の空でないどの行も panini の診断の JSON（`path`、`line`、`col`、`range`、`severity`、`code`、`message`）に読めれば成功とする。それ以外は失敗とし、標準エラー出力の空でない初めの一行を誤りの文に添える。
- 各行の `range`（本文の UTF-8 のバイトの位置）を、本文の UTF-16 の位置に変える。範囲が本文の外にあるか、文字の境目に無い行は捨てる。`severity` は `error` と `warning` をそのまま使い、`notice`、`info` とほかの値は `info` とする。文は `<message> (<code>)` とする。下部パネルの「問題」の行の `code` の欄は空のままで、コードは文の末尾に出る。診断は、`code` を `rule` の欄としても持つ（[ADR 0235](adr/0235-show-the-dependency-structure-of-panini-p02005-in-the-hover.md)）。`rule` は、ホバーに「係り受け」の欄を足すかを決めるためだけに使い、Canvas のエディタの吹き出しで文の前に付けるコードと、「問題」の `code` の欄は空のままにする。
- panini の実行ファイルは、設定の `paniniPath` があればそれだけを使い、無ければ Claude Code と Codex のコネクタと同じく、`~/.local/bin`、Homebrew、ログインシェルの PATH の順に `panini` を探す。Windows では、ログインシェルに尋ねない（[ADR 0340](adr/0340-stop-process-trees-on-windows-with-job-objects.md)）。同梱はしない。見つからないときは、プロセスを起こさずに「panini が見つかりません。パスを選んでください。」を返し、画面はこれを「panini で検査できませんでした。…」の括弧に入れて設定の節に出す。再読み込みのときは、加えて「panini を読み込みなおせませんでした。…」の通知を出す（[ADR 0189](adr/0189-say-what-to-do-next-in-error-messages.md)）。
- **panini の再読み込み** は、設定の「panini」の節の「再読み込み」を押したときと、パスを変えたときに行う（[ADR 0227](adr/0227-run-panini-in-the-canvas-editor-and-reload-it.md)）。
  まず Rust の `panini_find` で、そのときの設定と上の探す順で panini の実行ファイルを探す。`panini_find` は見つけたパスを返し、見つからないときは `panini_lint` と同じ「panini が見つかりません。パスを選んでください。」を返す。コマンドはメインのウィンドウの組だけに許す。
  見つかれば、節の誤りの文を消し、トグルが入っていれば、開いている `.gm`、`.md`、`.txt` のシートごとに検査を一度求める（動いている検査があれば、返った後に一度だけ動かす）。そして「panini を読み込みなおしました：<パス>」を情報の通知で出す。
  見つからなければ、シートの検査は求めない。トグルが入っていれば節に誤りの文を出し、トグルによらず「panini を読み込みなおせませんでした。設定の「実験的な機能」の「panini」で、panini の場所を確かめてください（<誤りの文>）」をエラーの通知で出す。
  panini は版を出すオプションを持たないので、版は出さない。
- Canvas のエディタは、検査の口で受けた診断を出どころごとに覚え、Golem の lint の結果と同じく、行ごとのガーターの印、印に重ねたときのホバー、キーボードのホバー、読み上げの行の説明に出す（[ADR 0227](adr/0227-run-panini-in-the-canvas-editor-and-reload-it.md)、[ADR 0197](adr/0197-canvas-editor-accessibility.md)）。
  一つの行に lint の結果と検査の診断の両方があるときは、印を一つにまとめる。
  ホバーでは、重さを `error`、`warning`、`notice`、`info`、`hint` の順に並べ、同じ重さでは lint の結果を先に、検査の診断をその後に、それぞれ受けた順に並べる。
  本文が変わったら、検査の口で受けた診断を、すべての出どころについて捨てる。panini は本文が変わると検査し直すので、古い位置の診断を出し続けないためである。panini の結果が届くまで、Canvas のエディタでは panini の診断が消える。
- エディタの `diagnostics()` は、すべての出どころの診断を、1 から数える行と列と出どころを付けて返す。Canvas のエディタは、検査の口で受けた診断を返す。下部パネルの「問題」とステータスバーの「エラー n　警告 m」は、これを読む。Canvas のエディタは、検査の口の診断が変わったとき（受けたときと、本文が変わって捨てたとき）に、下部パネルとステータスバーを描きなおす。
- **係り受けの欄**：ホバーに出す panini の診断の `rule` が `P02005`（修飾する語と係る語のあいだが長い）のとき、その診断の行の下に「係り受け」の欄を足す（[ADR 0235](adr/0235-show-the-dependency-structure-of-panini-p02005-in-the-hover.md)）。Canvas のエディタの余白の印の吹き出しと、キーボードのホバーの二つで、同じ欄を出す。同じホバーに P02005 の診断が二つ以上あれば、診断ごとに欄を出す。ほかの規則の診断と、ほかの出どころの診断には欄を出さない。
  欄には、要約の一行、その文の本文、その文の係り受けの木を、この順に置く。要約は「「私」が 15 トークン先の「読む」に係っています (主語、上限 12 トークン)」の形で、係る語、距離、係られる語、関係、上限を書く。距離は木の係る節の `distance` を使い、上限は文の「上限 N」から読み、読めないときは書かない。関係は、`nsubj` を「主語」、`obj` を「目的語」、`amod` を「修飾」と書き、ほかはタグをそのまま書く。本文では、係る語と係られる語に印を付け、そのあいだに薄い地の色を付ける。印は、語の範囲の頭の空白と改行を含まない。木は、根ごとに子を字下げして並べ、節ごとに表層の形、品詞の大分類、関係、距離を書き、係る節とその親を結ぶ辺だけを強調する。
  欄は、ホバーを開いたときに Rust の `panini_deps(text, kind, from, to)` を呼んで埋める。`text` はそのときの本文、`from` と `to` は診断の UTF-16 の位置である。返るまでは「係り受けを読んでいます…」を出し、失敗したときと見つからないときは理由を一行で出す。ほかの診断の行はそのまま出す。ホバーを閉じた後、別のホバーを開いた後、または呼んだ時点から本文が変わった後に返った結果は捨てる。欄を埋めた後は、ホバーを置き直し、画面からはみ出さないようにする。欄はホバーの幅で折り返し、欄そのものに高さの上限は無く、長いときはホバーの内容の欄をスクロールして読む。
  `panini_deps` は、`panini_lint` と同じく、`kind` が `gm`、`md`、`txt` のほかのときはプロセスを起こさずに拒み、呼び出しごとの新しいディレクトリに本文を `sheet.<kind>` として書き、そこを作業ディレクトリにして動かし、成否によらずそのディレクトリを消す。引数は `deps <そのファイル> --lang ja --format json --line <最初>-<最後>` の八つに決まっている。行の範囲は、`from` の行から `to` の行まで（1 から数える）である。panini の範囲は直前の改行を含みうるので、範囲の頭の行は語の前の行になることがある。時間の上限と panini の探し方は `panini_lint` と同じで、終了コードが 0 でないとき、時間切れのとき、JSON を読めないときは失敗とする。出力の木から、`range` を UTF-16 に変えた値が `from` と `to` に等しい節を探し、見つかれば、その節を含む文の本文と範囲、その文のすべての根からの木（JSON の順）、その節、その親を、本文の UTF-16 の位置で返す。見つからなければ `null` を返す。コマンドは `panini_lint` と同じく、メインのウィンドウの組だけに許す。
- 直しの候補（`suggestion`）の適用、panini の LSP のサーバー、日本語のほかの言語は扱わない。

panini の検査を有効にしたシートでは、Canvas の行番号をクリックすると「係り受け」のホバーを開く。「カーソルの行の係り受けを表示」コマンド（macOS では ⇧⌘U）でも開ける。行番号と変更か診断の印の押下領域が重なる位置では、印を優先する（[ADR 0240](adr/0240-show-panini-dependencies-from-line-numbers.md)）。

原稿の行が画面内で折り返していても、押した時点の未保存の本文から、改行を除く原稿の行に重なる文を一回の `panini deps` で調べる。行の問い合わせには専用の `panini_deps_line(text, kind, line)` を使い、`line` は 1 から数える。診断の問い合わせと実行・JSON の読み取りを共用する。ホバーには該当する文の全文と係り受けの木を原稿順で出す。処理中、該当文が無いとき、失敗したときは、それぞれの状態をホバーに出す。同じシートで実行中に別の行を選ぶと、最新の要求だけを次に処理する。ホバーを閉じたとき、別の表示に移ったとき、本文を編集したときは、その応答を捨てる。

## 画像の貼り付け

クリップボードの画像を、エディタに ⌘V で貼り付けると、ファイルに書いてその参照を差し込む（[ADR 0031](adr/0031-paste-images.md)）。

- クリップボードに文字があれば、今までどおり文字だけを貼り付ける。文字がなく画像があるときだけ、画像として扱う。
- PNG と JPEG はそのまま、ほかの形式は PNG に直して、`pasted-YYYYMMDD-HHMMSS.png`（JPEG は `.jpg`）の名前で書く。同じ名前があれば `-2`、`-3` を付ける。
- `.gm` は、プロジェクトの章なら、プロジェクトの `images/` に書き、カーソルの行の後に `@figure` とキャプションの行を差し込む。プロジェクトの外の `.gm` には差し込まず、そのことを知らせる。`.md` は、シートのディレクトリの `images/` に書き、カーソルの行の後に `![名前](images/名前)` を、前後を空行で区切って差し込む。ほかの形式では何もせず、知らせる。
- 差し込みは一回の変更として当て、⌘Z で一度に戻せる。書いた画像は消さない。書いたあとはツリーを読み直す。
- 画像のバイト列は、生の本文として Rust に送って書く（JSON にしない）。
- Canvas のエディタで貼り付けられる（[ADR 0232](adr/0232-paste-images-in-the-canvas-editor.md)）。
  入力を受ける `textarea` の `paste` を捕捉の段で受け、クリップボードに文字が無く画像があるときだけ、シートの種類によらず既定の貼り付けを止める。貼り付けられないシートでは、上のトーストで知らせる。それ以外は既定の貼り付けに任せる。
  貼り付けを始めたときのキャレットの行の番号を覚え、画像を書いた後、その時点の本文で差し込む位置を求め、その時点の版で一つの編集として差し込む。差し込む前後で本文の版が変わらなければ、差し込めなかったとみなす。変換の途中で差し込めなかったときは、変換が終わったときに、同じ手順で一度だけ差し込み直す。差し込めたときだけ、上のトーストを出す。差し込めなかったときは、トーストを出さず、画像は保存したが参照を差し込めなかったことと、差し込むはずだった参照（`.md` はシートのフォルダから、`.gm` はプロジェクトからのパス）を、消えないエラーの通知で知らせる（[ADR 0233](adr/0233-tell-when-a-pasted-image-cannot-be-inserted.md)）。変換の終わりを待っているあいだにエディタを閉じたときは、差し込まず、差し込めなかったとみなす。
  画像を書くあいだに覚えた行より前が変わると、利用者の思った行とずれることがある。

## ワークスペース全体の置換

サイドバーの「検索」に、置換の欄と「選んだものを置換」「すべて置換」を置く（[ADR 0032](adr/0032-replace-across-workspace.md)）。

- 置換の欄が空でないあいだは、各一致の行に、一致した文字を取り消し線で、置換の後の文字を強調で並べる。一致ごととファイルごとに、置換するかを選ぶ印を付ける（初めはすべて選ぶ）。
- 置換は検索と同じ Rust の `regex` で行う。正規表現では `$1`、`${1}`、`$name`、`${name}` を捕獲した文字に、`$$` を `$` にし、正規表現でない検索では置換の欄を文字のまま使う。開いているシートもディスクの上のファイルも、同じ処理で置換の後の文字を作る。
- 置換を始める前に、範囲の中の開いているシートを保存し、検索をし直す。選んだ一致は、ファイル、行、列、一致した文字で指し、位置の文字が変わっていれば飛ばして数える。「すべて置換」は、検索の 2000 件の打ち切りによらず、すべての一致を置換する。
- 置換の前に、ファイルと一致の数を示して確かめる。ワークスペースが Git のリポジトリなら「Git の変更から戻せます」、そうでなければ「ディスクの上のファイルの置換は元に戻せません」と添える。
- 開いているシートはエディタの一回の変更として当て（⌘Z で一度に戻せる）、保存する。開いていないファイルは Rust の側で置換して書き戻す。終わったら、置換したファイルと一致と飛ばした数を知らせ、ツリーと検索の結果を読み直し、置換した `.gm`、`.emet`、`.toml`、`.json` を含むプロジェクトごとに lint を一度走らせる（保存のあとの待ちは取り消す、[ADR 0041](adr/0041-checks-after-replacing.md)）。preflight は走らせず、その結果を[古いもの](#診断と検索)とする（[ADR 0350](adr/0350-run-preflight-only-when-asked.md)）。

## ゴミ箱

ツリーのシートとフォルダを、Aleph のゴミ箱に移し、あとから戻せる（[ADR 0033](adr/0033-trash.md)）。

- ゴミ箱はアプリの設定のディレクトリの `trash/` に置き、ワークスペースの中には置かない。移すたびに `trash/<日時と連番>/` を作り、消したものと `entry.json`（元のパス、日時、ワークスペース、種類、`manifest.toml` から外した章の項目と位置、`notes.json` から外したキーと値）を置く。
- ツリーの行の右クリックの「ゴミ箱に移す」か、ツリーで選んだシートで、ほかの操作（ツールバーの「…」）の「ゴミ箱に移す」または ⌘⌫（`file.trash`、エディタや入力欄に焦点があるときは引かない）で移す。ワークスペースそのものとプロットは移さない。フォルダは中のファイルの数を、プロジェクトはプロジェクトであることを示して確かめる。開いているシートは保存してからタブを閉じる。
- 章を移すときは、そのプロジェクトの `chapters` から項目を外し（入れ子の配列の中のものも。空になった入れ子は丸ごと）、書き方を保つ。シートのノートのキーも外す。移したあとは、ツリーを読み直し、通知の「戻す」でそのまま戻せる。
- サイドバーの「ゴミ箱」に、新しい順に元の場所、種類、日時を出し、項目ごとに「戻す」と「完全に消す」、全体に「空にする」を置く。完全に消すときは、元に戻せないことを示して確かめる。
- 戻すときは元の場所に移し戻し、同じ名前があれば `-2` を付けて戻す。元の場所が登録したワークスペースの外なら戻さない（[ADR 0048](adr/0048-paths-in-arguments-and-data-files.md)）。章は記録した位置（並びが短くなっていれば末尾）に、名前を変えたときは新しいパスで戻す。ノートは、同じキーがなければ戻す。
- プロジェクトの中のプロジェクトのシートでは、外側のプロジェクトの `notes.json` にある記録を、消しも移しもしない（[ADR 0355](adr/0355-preview-the-projects-inside-a-book.md)）。シートに出ていた記録が外側のものなら、その写しを `entry.json` に置き、戻すときにシートのプロジェクトの `notes.json` に書く。中のプロジェクトか、それを含むフォルダを移すときは、`entry.json` ではなく、中のプロジェクトの `notes.json` に写しを書いてから、フォルダごと移す。このため、別の名前で戻しても、出ていた記録が付いてくる。
- 起動のときに、消してから 30 日を過ぎた項目を消す。ボリュームをまたぐ移動は、複製してから元を消す。

### 共有アセットのゴミ箱

ライブラリの共有アセットも、右クリックから Aleph のゴミ箱に移し、元の場所に戻せる（[ADR 0173](adr/0173-trash-shared-assets-from-the-library.md)）。

- タブのライブラリと独立ウィンドウのライブラリで、共有ライブラリに登録した Emet、Golem 用 Wasm プラグイン、画像、フォント、プロジェクトテンプレートの行を右クリックすると、「ゴミ箱に移す」を出す。対象は右クリックした行の一件だけで、選んでいた別の行は含めない。ワークスペースやプロジェクトの中のファイル、Aleph プラグイン、マニフェストの宣言の行には、この項目を出さない。
- 確認では、対象の名前と、共有ライブラリから外れ、参照するプロジェクトで使えなくなることがあることを示す。取り消すと何も移さない。
- Rust は、今の共有ライブラリの一覧から対象を解決し直す。メニューを開いたときの共有ライブラリと今のものが違うとき、対象が一覧に無いとき、確認の後に中身が変わったとき、共有ライブラリから対象までのパスか対象のフォルダの中にシンボリックリンクがあるときは、移さない。
- 単独のファイルはそのファイルを移す。カタログから追加したフォント（`fonts/ktav-<ダイジェスト>/`）と合成フォント（`fonts/composites/<名前>/`）はフォルダごと、ライセンス文書やレシピと一緒に移す。プロジェクトテンプレートはフォルダごと移す。同じ親の別のアセットは動かさない。
- メインウィンドウのタブでテンプレートの中のシートを開いているときは、そのタブを閉じるよう知らせ、移さない。
- ゴミ箱の項目の `entry.json` には、種類を `asset` とし、共有ライブラリのルートと元の相対パスと名前を記録する。サイドバーの「ゴミ箱」では、種類を「共有アセット」、元の場所を `共有ライブラリ/<相対パス>` と出す。保存期間と「完全に消す」は、ほかの項目と同じである。
- 移した後は、開いているライブラリの一覧を読み直し、「ゴミ箱に移しました」と「戻す」の通知を出す。通知の「戻す」とサイドバーの「戻す」は、同じ Rust の復元の処理を使う。
- 戻すときは、記録した共有ライブラリが今の共有ライブラリと同じで、元の場所が空いていることを Rust が確かめる。違うとき、または元の場所に同じ名前の項目があるときは、上書きせず、理由をエラーの通知で知らせ、項目をゴミ箱に残す。
- ボリュームをまたぐ移動では、ファイル一式と `entry.json` をゴミ箱に書き終えてから、元を消す。記録や書き込みに失敗したときは、アセットを元の場所に残し、理由をエラーの通知で知らせる。

## Markdown の改行と GFM

Markdown のプレビューの改行の扱いを設定で選び、GFM の拡張を読む（[ADR 0035](adr/0035-markdown-line-breaks-and-gfm.md)）。

- 設定の「エディタ」の「Markdown の改行」で、「改行をそのまま改行」（`config.json` の `markdownBreaks` が `"newline"`、既定）か「空行で改行」（`"blank-line"`、CommonMark。行末の空白 2 つか `\` だけが強制改行）を選ぶ。プレビュー（埋め込みの中身を含む）にだけ効き、どちらでも空行は段落を区切る。空行で改行するとき、前後のどちらかが日本語の文字の柔らかい改行は、空白を挟まずにつなぐ。gm への変換と字数は、この設定を見ない。
- GFM の取り消し線（`~~文~~`、`~` 1 つは文字のまま）、タスクリスト（項目の先頭の `[ ]`、`[x]`、`[X]` の後に空白。押せないチェックボックスで出す）、自動リンク（`<https://…>`、`<mailto:…>` と、文の中の `https://`、`http://`、`www.` で始まる URL。末尾の句読点と対のない閉じ括弧は含めない）、表の列の揃え（`:--`、`:-:`、`--:`）を読む。脚注と HTML のタグは読まず、文字のまま出す。この二つを読むのは、[出力形式のプレビュー](#出力形式のプレビュー)の Markdown の「表示」だけである（[ADR 0347](adr/0347-draw-the-markdown-output-instead-of-its-source.md)）。
- エディタでは、取り消し線を `t-del`、タスクリストの印をリストの印と同じ色、自動リンクをリンクの色にする。
- gm への変換では、取り消し線は中身の文字だけを、タスクリストの印は `☐` と `☑` を項目の先頭に、自動リンクは URL の文字を残す。字数では、取り消し線の中身を数え、タスクリストの印は数えない。

## コマンドとコマンドパレット

操作はコマンドとして一か所に登録する（[ADR 0023](adr/0023-command-palette.md)）。
コマンドは、`<領域>.<操作>` の形の ID（`file.save`、`view.sidebar.search`、`editor.format` など）、名前、使えるかどうかの判定、実行の処理、既定のキー、ほかの操作に出すかどうかを持つ。
ほかの操作（「…」）は、メニューに出すコマンドのうち使えるものを、名前と今の割り当ての初めのキー（⌃⌥⇧⌘ の順の記号、[キーの割り当て](#キーの割り当て)）で並べる。
設定の画面の各節も `settings.<節の ID>` のコマンドとして登録し、Aleph のプラグインのコマンドは `plugin.<名前>.<連番>` の ID で登録する。

- ⇧⌘P で、画面の上の中央に入力欄を出し、先頭に `>` を入れてコマンドを一覧にする。入力欄の先頭が `>` のあいだはコマンドを、そうでないときはシートを絞り込む（シートは [ADR 0022](adr/0022-quick-open.md)）。`>` の後の空白は読み飛ばす。
- コマンドの一覧には、今使えるものだけを出す。各行に、名前、ID、今の割り当ての初めのキーを出す。名前と ID のどちらとも、文字が同じ順に現れるかで照らし（大文字と小文字は区別しない）、続けて一致した文字、単語の先頭、ファイル名の部分での一致を高く数える。入力が空のときは、最近実行したもの（20 件まで、設定の `ui` に残す）を先に、残りを名前の順に出す。
- ↑↓ で選び、↩ で実行し、Esc か一覧の外を押すと閉じる。
- キーを押したときは、エディタの補完の一覧が開いていればそれが先に引き、残りを今の割り当て（[キーの割り当て](#キーの割り当て)）から引く。エディタのコマンド（`editor.*`）は、エディタに焦点があるときだけ引く。日本語の入力の変換中は引かない。
- エディタのコマンド（`editor.*`）は、パレットやメニューから実行すると、開いているシートのエディタにフォーカスを戻してから実行する。

## キーの割り当て

キーの割り当ては、コマンドの ID に結びつき、設定の「キーの割り当て」で変えられる（[ADR 0034](adr/0034-key-bindings.md)）。

- 割り当ては、一つ以上の打鍵の並びとする。打鍵は修飾キーとキーの組で、`Mod-Shift-k` のように Mod、Ctrl、Shift、Alt の順に書き、並びは空白で区切る（`Leader g c`）。文字のキーは、キーの位置（`KeyboardEvent.code`）から読むので、⌥ で文字が変わっても同じ打鍵になる。
- 並びの 1 打目は、⌘、⌃、⌥ のどれかを含む打鍵か、ファンクションキーでなくてはならない。「サジェストを閉じる」には単独の Esc も使える。2 打目からは、修飾キーのない文字のキーも使える。アプリのメニューのキー（⌘Q、⇧⌘W、⌘C、⌘V、⌘X、⌘M、⌘H、⌥⌘H、⌃⌘F）は割り当てられない。⌘W はタブを閉じるコマンド（`file.closeTab`）の既定のキーで、ほかの既定のキーと同じく変えられる（[ADR 0036](adr/0036-cmd-w-closes-a-tab.md)）。
- 割り当ての中の `Leader` は、設定のリーダーキー（既定は ⌘;）に読み替える。リーダーキーを変えると、`Leader` を含む割り当てはすべて新しいキーで呼ばれる。
- 押した並びがある割り当ての途中にあるあいだは、押したキーをエディタに渡さず、ステータスバーに押した並びを出して次の打鍵を待つ。待つ時間は設定の「続けて押すキーを待つ時間」（既定 1000 ミリ秒、200 から 5000）とする。時間が過ぎたら、そこまでの並びにちょうど当たる割り当てを実行し、当たらなければ何もしない。続きのどれにも当たらない打鍵を押したら、並びを捨て、その打鍵を改めて引く（文字のキーなら入力になる）。Esc は待つのをやめるだけである。短い割り当てが長い割り当ての先頭でもあるときは、時間が過ぎるまで実行しない。変換中は並びを始めず、待つあいだに変換が始まったら待つのをやめる。
- 設定の節では、コマンドの名前、ID、今の割り当てを一覧にし、名前で絞り込める。＋で続けて押した打鍵を記録し（待つ時間が過ぎるか ↩ で終わり、Esc でやめる）、× で外す。ほかのコマンドの割り当てとキーも有効範囲も重なるときは、置き換えるかを尋ねる。有効範囲と先頭が重なるときは、その旨を知らせ、一覧でもほかの割り当ての先頭と重なる割り当てに印（説明に相手の操作の名前）を出し、一覧の上に重なりの数を出す（[ADR 0040](adr/0040-key-overlap-marks.md)）。コマンドごとの「既定に戻す」と、全体の「すべて既定に戻す」（リーダーキーも戻す）を持つ。
- 利用者の割り当ては、`config.json` の `keyBindings` に、既定と違うコマンドだけを置く。リーダーキーは `leaderKey`、待つ時間は `keySequenceTimeout` に置く。読み込むとき、知らない ID と使えない割り当ては捨て、使えないリーダーキーは既定に戻す。
- 各割り当てに、操作の有効範囲全体、エディタ、サジェスト表示中、サジェスト非表示、ファイルツリー（ツリーの行に焦点があるとき、[ADR 0184](adr/0184-keyboard-and-fonts-in-the-file-tree.md)）のいずれかを指定する。追加時に選び、追加後も一覧で変更できる。選べるのは操作の実行条件と重なる範囲だけである。古い設定の文字列は有効範囲全体として読み、範囲を指定した割り当ては `{"key":"Ctrl-e","context":"completionHidden"}` の形で保存する。既定のキーと利用者の割り当てが重なる範囲では利用者の設定を優先する（[ADR 0073](adr/0073-contextual-editor-shortcuts.md)）。ほかに同じキーの割り当てが一つの状態で重なるときは、有効範囲の狭い割り当てを優先する。たとえば、ツリーの行に焦点があるときの ⌘⌫ は、`file.trash` ではなく `tree.trash` を実行する（[ADR 0184](adr/0184-keyboard-and-fonts-in-the-file-tree.md)）。
- 既定では、本文エディタのサジェストを Esc または Ctrl+E で閉じる。候補を採用せず、本文と選択を保つ。サジェストが閉じているときの Ctrl+E は、選択の移動端がある論理行の末尾に移る。縦書きでも折り返しがあっても同じとする。Esc はホバーや検索を閉じる既存の操作に渡す。Esc を割り当て直すには「サジェストを閉じる」の設定行で「Esc を追加」を選ぶ。
- ほかの操作とパレットに出すキーは、今の割り当てから作る。

## ツールバーとメニューの設定

[ツールバー](#画面の構成)の並びと[コンテキストメニュー](#コンテキストメニュー)の利用者の節は、設定の「ツールバーとメニュー」で変える（[ADR 0199](adr/0199-customize-the-toolbar-and-context-menus.md)）。この節は `settings.toolbarAndMenus` のコマンドでも開く。
節には「ツールバー」「本文のメニュー」「ファイルツリーのメニュー」「タブのメニュー」の四つの一覧があり、各一覧で次の操作ができる。

- 「追加」で、登録されたすべてのコマンド（今使えないものも含む）を、コマンドパレットと同じあいまい検索で絞り込む一覧から選び、末尾に足す。ツールバーの一覧では、外した組み込みの項目も選べる。すでに並びにある項目は出さない。区切りを除いて 20 個に達した一覧では「追加」を無効にする。利用者のメニューの上限は、グループを含む全階層のコマンドに適用する。
  候補は、行を押し下げたとき（`mousedown`）にも足す（[ADR 0202](adr/0202-pick-a-toolbar-candidate-on-mousedown.md)）。
- 「区切りを追加」で、フォーカスのある項目の後に、無ければ末尾に区切りを足す。
- 項目をドラッグするか、項目にフォーカスを置いて ⌥↑ と ⌥↓ を押して並べ替える。どちらも同じ並べ替えの処理を使う。
- 項目の「外す」で並びから除く。ツールバーのタイトルには「外す」が無い。
- 「既定に戻す」で、その一覧の設定（`toolbar`、または `contextMenus` のその場所）を消す。

利用者のメニューでは「グループを追加」で表示名を付け、行の名前を選んでその中の一覧を開く。
項目をグループの行の中央へドラッグするか、隣のグループの行がある項目で ⌥→ を押すと、項目がグループへ入る。
「親へ戻る」へドラッグするか、項目で ⌥← を押すと、その項目が親へ移る。
「グループを解除」で、子をグループがあった位置へ順に戻す。[ADR 0257](adr/0257-drill-down-context-menus.md)

一覧は区切りの置き方を制限せず、区切りの決まりはツールバーとメニューに出すときにだけ当てる。
変えた並びは変えたときに保存し、ツールバーと次に開くメニューに映す。

`config.json` の `toolbar` と `contextMenus` の各並びは、次の順に読む。

1. コマンド ID と `-` を読む。`contextMenus` では、空白を除いた名前 `label` と子の配列 `items` を持つグループも読む。残りの要素と不正な子は捨てる。
2. `contextMenus` の並びでは `toolbar.` で始まる ID を、`toolbar` の並びでは `toolbar.` で始まり組み込みの項目に無い ID を捨てる。
3. 同じ ID が二度あれば、初めの一つを残す。`contextMenus` の各場所は、グループの子を先にたどる深さ優先順で数える。区切りは何度あってもよい。
4. `toolbar` にタイトルが無ければ、末尾に足す。
5. `toolbar` の並びが区切りを除いて 20 個を超えたら、タイトルと、タイトルを除いた初めの 19 個の項目を残し、ほかの項目を捨てる（[ADR 0200](adr/0200-count-the-toolbar-title-toward-the-item-limit.md)）。
   区切りは捨てず、残した項目との順も変えない。
   `contextMenus` は、すべての階層を合わせて初めの 20 個のコマンドを残す。グループと区切りは数に入れない。

`toolbar` が配列でないとき、`contextMenus` がオブジェクトでないとき、場所の値が配列でないときは、その値を無いものとして読む。知らない場所は捨てる。登録されていないコマンドの ID は、読み込みでも保存でも捨てない。

## フォント見本

リボンの「フォント見本」で、対象プロジェクトのフォントファイルを相対パスとともに一覧に出す。
フォントを選ぶとエディタ領域のタブに見本が開き、同じフォントをもう一度選ぶとそのタブに戻る。

見本文の初期値はプロジェクトの言語に対応する。
左のパネルでは言語を選び、任意の複数行の文字列を入力できる。
「既定に戻す」は選択中の言語の見本を復元する。
入力は同じプロジェクトで開いているすべての見本タブに反映する。
パネルを閉じても、開いた見本タブは表示できる。 [ADR 0125](adr/0125-preview-project-fonts.md)、[ADR 0127](adr/0127-font-specimen-editor-tabs.md)

パネルの「全フォントを並べる」は、そのプロジェクトの全フォントの見本タブを開く。
このタブはプロジェクトごとに高々一つで、すでに開いていればそれに切り替える。
タブの題は「<プロジェクト名> の全フォント」とし、フォントを一つ選んで開く見本タブとは別に開く。
タブは、まずパネルの一覧と同じ順に相対パスを並べ、フォントごとの見本を描けたものから出す。
読み込めないフォントは、その行にだけ理由を出す。
対象のフォントが無いときは、そのことをタブに出す。
見本文は個別の見本タブと共有し、パネルで別のプロジェクトを選んでも、開いているタブはそれぞれのプロジェクトのフォントを出し続ける。
閉じたタブの描画の結果は捨て、再起動の後には戻さない。 [ADR 0130](adr/0130-preview-all-project-fonts-in-one-tab.md)

見本タブ、ライブラリの詳細と拡大表示で同じ Sofel の描画処理を使う。見本文字列は改行ごとに描画し、長い行は横スクロールで読める。[ADR 0159](adr/0159-render-font-specimens-with-sofel.md)

## 異体字

エディタで一字を選び、右クリックのメニューの「異体字を探す」かコマンド `edit.findVariants` を呼ぶと、その字の異体字のパネルを開く（[ADR 0192](adr/0192-find-variant-characters.md)）。
一字は、基底の字と、その直後に続く 0 個か 1 個の異体字セレクタ（`U+FE00`–`U+FE0F`、`U+E0100`–`U+E01EF`）の組である。
二字以上や空を選んでいるときは、パネルを開かず、「一字を選んでください」と知らせる。

パネルは、基底の字の候補を、まず IVD に登録された異体字セレクタの組の順に、次に Unihan の異体の関係にある別の字の順に、すべて並べる。
候補が一つも無いときは、「この字の異体字は見つかりませんでした」と出す。
候補を押すと、選んだ一字だけを一つの取り消しで置き換える。
IVD の候補は基底の字の直後にセレクタを直接書き、`[ivs …]` の記法は使わない。
Unihan の候補は別の符号位置の字に置き換え、セレクタを付けない。
選択か本文がパネルを開いた後に変わっていたときは、置き換えずに知らせる。

候補の見本は、シートのプロジェクトの `style.toml` の `[fonts.body]` の `ja` のフォント（見本の書体）で Sofel が描く。
見本の書体で組めない候補は薄くし、「この書体では組めません」と添えるが、押せば差し込める。
組めないとは、IVD の候補では書体の `cmap` の format 14 にその組が無いこと、Unihan の候補では format 12 か format 4 にその字が無いことである。
`cmap` は Rust の側で format 4、12、14 だけを読み、コレクション（`.ttc`）では最初のフォントを読む。
プロジェクトの外のシートと、`ja` のフォントが無いときは、画面のフォントで候補の字を示し、どの候補も薄くしない。

候補の表は、IVD の `IVD_Sequences.txt`（2026-08-03）と Unihan の `Unihan_Variants.txt`（Unicode 18.0.0）から `scripts/variant-table.sh` で作り、`src-tauri/data/variants.tsv` としてアプリに組み込む。
Unihan の欄は、字形が似ているだけの `kSpoofingVariant` を除いたすべてを使う。
取得元、版、Unicode License v3 の文書は、`src-tauri/resources/licenses/unicode-ivd/` と `src-tauri/resources/licenses/unihan/` に置く。

## 選択した語の辞書

メインウィンドウの本文で語を選び、右クリックかキーボードで開いたメニューの「辞書を引く」から、「同梱辞書」「辞書 by 物書堂」「OS の辞書」のどれかで引ける（[ADR 0256](adr/0256-selection-dictionary.md)）。
入力欄と複数行の入力欄（通常のテキスト編集）では、同じ三つを「辞書を引く: 同梱辞書」のようにメニューの末尾に並べる。
引く語は、一続きの選択から前後の空白を除いた文字列である。
選択が空、空白だけ、改行を含む、または複数の範囲のときは、三つとも無効にして理由を添える。
引いても、本文、選択、取り消しの履歴は変えない。
メニューを開いた後にシート、版、選択が変わっていたら、引かずに知らせる。

同梱辞書は、通信せずに見出しの完全一致で引き、選択位置の近くのパネルに、語義ごとに見出し、品詞、語義、類語を索引の順にすべて並べ、出典を添える。
該当が無いときは「（言語）の同梱辞書に「語」はありません」と出し、辞書を読み込めないときはその理由を出して、二つを区別する。
パネルを閉じると、選択のある編集の場所へフォーカスを戻す。
辞書の言語は、手で選んだ言語、選択範囲の言語、文書の言語の順に、最初に指定のあるものを使い、その言語タグと同じ辞書、次に主言語が同じ辞書を探す。
いまの Aleph は選択範囲と文書の言語を渡さないので、パネルで言語を選ぶ。
その言語の辞書が無いときは、その言語を示して選び直させる。
概念 ID は、同じ辞書の同じ版の中でだけ比べる。

同梱辞書は、日本語 WordNet 1.1（`ja`）と Princeton WordNet 3.0（`en`）の二つを登録する。
日本語は `wnjpn-ok.tab` の日本語の見出しと `wnjpn-def.tab` の日本語の定義だけを使い、英語のデータは使わない。
英語は `data.noun`、`data.verb`、`data.adj`、`data.adv` の見出し、品詞、語義、同義語を使い、ASCII の大文字と小文字を区別せずに引く。
索引は `scripts/dictionary-index.sh` で作る。
`fetch` が取得元から取得して SHA-256 を照らし、`install` が `src-tauri/resources/dictionaries/<辞書 ID>/` に索引（`index.tsv`）、登録（`dictionary.toml`）、ライセンスの全文（`LICENSE`）を置く。
索引の一行は、見出し、品詞、概念 ID、語義、類語のタブ区切りで、見出しの UTF-8 のバイト順、品詞、概念 ID の順に並べ、同じ組を一度だけ収める。
入力の行の順が違っても、同じ入力からは同じバイト列の索引ができる。
`dictionary.toml` は、辞書 ID、版、BCP 47 の言語タグ、索引の SHA-256、照合規則、ライセンスのファイル、取得元、入力の SHA-256、利用表示を持つ。
Aleph は、ライセンスの全文が無い辞書と、索引の SHA-256 が登録と違う辞書を使わない。
索引は大きいので Git には入れず、`bundle-tools.sh` と同じく配布物を作る前に置く。
取得元、版、SHA-256、利用条件は、`src-tauri/resources/licenses/wordnet-ja/` と `src-tauri/resources/licenses/wordnet-en/` に置く。

「辞書 by 物書堂」は macOS でだけ使える。
Rust の側がバンドル ID `jp.monokakido.Dictionaries` でインストール先を探し、そのアプリを指定して `mkdictionaries:///?text=` に語を付けた URL を開く。
語は UTF-8 のバイト列のうち RFC 3986 の非予約文字（英数字と `-._~`）以外を一度だけパーセントエンコードし、ほかの検索パラメーターは付けない。
画面からは語だけを受け取り、URL は受け取らない。
見つからないときは項目を無効にして理由を出し、別のアプリには渡さない。
「OS の辞書」は、macOS では語だけの `NSAttributedString` とその UTF-16 の全範囲をウィンドウの `NSView` の `showDefinition` に渡し、選択の始まりの位置に出す。
ほかの OS では無効にし、理由を出す。
外部の辞書に渡す前に、語がそのアプリか OS に渡り、その後の履歴や通信を Aleph が制御できないことを示して確かめる。
一度「渡す」で承諾した外部辞書では、次回以降の確認を省略する。
渡した後は、起動したことだけを知らせ、検索の結果は外部の辞書で確かめるよう伝える。
検索に失敗しても、別の辞書や Web 検索には切り替えない。

## エディタ

シートは、縦書きと横書きの両方を書ける一つのエディタで書く（[ADR 0019](adr/0019-one-editor-for-both-writing-modes.md)）。
エディタは CodeMirror などの部品を使わずに作り、`@codemirror/*` と `@lezer/*` には依存しない。

- 編集する部分は Canvas に描き、入力は見えない `textarea` で受ける（[ADR 0236](adr/0236-make-the-canvas-editor-the-only-editor.md)）。ツールバーの「縦」「横」で、本文（`.gm`、`.md`、`.txt`）の `writing-mode` を `vertical-rl` と `horizontal-tb` で切り替える。切り替えてもエディタは作り直さず、内容、カーソル、取り消しの履歴を保つ。
- 表示は、Wasm のエンジンが表示範囲とその前後だけを組んで描く。縦書きではスクロールが横の向きになり、開いたときは冒頭（右端）を出す。
- 本文（`.gm`、`.md`、`.txt`）の字詰めには、Aleph の「1 行の字数」、`style.toml` の `[page.grid].characters`、40 字の順に、指定のある最初の値を使う。横書きでは幅、縦書きでは列の高さの上限とする。Emet は等幅フォントの半角 100 字分を上限にし、狭いタブでは表示幅で折り返す。ほかのコード形式は 110 字まで広げる。[ADR 0165](adr/0165-size-the-editor-by-document-kind.md)
- 本文（`.gm`、`.md`、`.txt`）の折り返しは、禁則とぶら下げ組の設定に従う（[ADR 0090](adr/0090-editor-composition-settings.md)）。プロジェクトの `.gm` は、`golem kinsoku` がプロジェクトの `style.toml` から解決した値を使い、`style.toml` を保存すると読み直して、開いているそのプロジェクトのシートに当てる。プロジェクトの外の `.gm` と、`.md`、`.txt` は Golem の既定値（`strict`、ぶら下げない）を使う。コードと設定のファイルには当てない。
  - エディタは、この値で折り返す（[ADR 0229](adr/0229-apply-composition-settings-in-the-canvas-editor.md)）。値はシートごとに決め、値の無い種類（`.emet` など）は既定値で組む。エンジンの組みの設定では、`kinsoku = "strict"` を `strict: true` で、`hanging-punctuation = true` を `hanging: true` で表す。作ったときは覚えている値か既定値で組み、`golem kinsoku` が答えたとき、`style.toml` を保存したとき、Golem を読み込みなおしたときに、受けた値で組み直す。エンジンができる前に受けた値は、エンジンを作るときに使う。組み直してもスクロールの位置は変えず、値が変わらなければ組み直さない。変換の途中に受けた値は、変換が終わってから当てる。エンジンの禁則の字の表は WebKit の `line-break` と揃えていない。
  - `golem kinsoku` が値を返さないときは、最後に読めた値を保ち、読めた値が無ければ既定値を使う。
  - `golem kinsoku` が終了コード 1 で終わったとき（`style.toml` の誤り）は、標準エラー出力を通知に出す。ほかの失敗（`kinsoku` を持たない Golem の終了コード 2、出力を読めない、起動できない）では、通知を出さない。同梱の Golem 0.1.0-rc4 は `kinsoku` を持たないので、設定で `kinsoku` を持つ Golem を選ぶまで既定値を使う。
- 本文は明朝、それ以外（`.emet`、`.toml` など）は等幅で書く。`.gm` の中の命令の頭と引数、式は等幅にし、散文スロットには本文のフォント規則を使う。文字サイズは本文とコードで別に、行間は本文に設定する。コード表示などの等幅フォントには同梱の IBM Plex Mono Regular（`"Aleph IBM Plex Mono"`）を既定とし、和文などは `"SF Mono"`、Menlo、ヒラギノ角ゴシック（`"Hiragino Sans"`）等にフォールバックする（[ADR 0304](adr/0304-default-monospace-to-embedded-ibm-plex-mono.md)）。
- 本文では、裸の `http://`、`https://`、`www.` から始まる URL を、本文と同じ文字サイズの等幅フォントで描く。Markdown の自動リンク、リンク、画像と、Golem の `[style url: URL]`、`[link "URL": 表示名]` はリンク先の値にこのフォントを使う。Markdown と Golem の記法でリンク先に相対パスを書いた場合も等幅で描く。リンクのラベルや区切りの句読点には周りの本文や構文のフォント規則を使う。折り返しとキャレットの位置は、描画するフォントの字幅で決まる。[ADR 0241](adr/0241-use-monospace-for-url-text-in-the-editor.md)
- ガーターには、HEAD からの変更の印（追加、変更、削除）、行番号、診断の印を並べる。横書きでは行の左に、縦書きでは行の上に出す。折り返した行では、最初の折り返しにそろえる。HEAD にないファイルでは、空でない本文の各行を追加とする。
- 設定で、半角スペース（·）、全角スペース（□）、タブ（→）、改行（↵）を出せる。ゼロ幅の文字と制御文字は、設定によらず出す。
- `.gm`、`.emet`、`.md`、`.toml`、`.svg`、Mermaid に色付けを持つ。字句の読み方は形式ごとに行の状態を引き継ぎ、変わった行から状態が元と同じになる行まで読み直す。サーバー（[ADR 0009](adr/0009-lsp-and-formatting.md)）が応えるまでのあいだの `.gm` の色付けは、角括弧の入れ子を追う簡単な字句の読み方で行う。
  `.emet` の字句の読み方は、`tett23/emet` のハイライト定義（`pub`、`data`、`newtype`、`type`、`import`、`where`、`case`、`of`、`otherwise`、`class`、`instance`、`deriving`、`via`、`default`、`effect`、`perform`、`handle`、`with`、`resume`、`assume`、`in`、`lazy`、`forall`、`as`、`if`、`then`、`else`、`for`、`while`、`let`）と既存の拡張キーワード（`inline`、`block`、`filter`、`fn`）をキーワードとして色付けし、`'` や英数字が直後に続く識別子（`type'`、`via'` など）は変数として扱う（[ADR 0290](adr/0290-highlight-new-emet-keywords.md)、[ADR 0292](adr/0292-sync-emet-highlighting-with-upstream.md)）。
  あわせて、`.emet` では文字リテラル（`'a'`）と引用符付きシンボルリテラル（`:"..."`）を文字列として色付けし、識別子形式のシンボル（`:foo`）とユニット（`()`）を定数（式と同じ色グループ）として、指数表記を含む数値を数値として、`:=`、`**`、`++`、`%`、`@`、`?` を含む演算子を演算子として、`::`、`:`、`(`、`)`、`[`、`]`、`{`、`}`、`,`、`;` を区切り記号として色付けする（[ADR 0292](adr/0292-sync-emet-highlighting-with-upstream.md)）。
  `.toml` の字句の読み方は、閉じていない配列とインラインの表の並びを行をまたいで引き継ぐ。配列の中の文字列、数、真偽値は、何番目でも、入れ子の配列の中でも、複数行に書いた配列の字下げした行でも、値の色で塗る。インラインの表の `,` の後はキーとして読む。字下げの無い行で表の見出しの形に合う行は、閉じていない括弧があっても表の見出しとして読み、次の行はキーから読む（[ADR 0219](adr/0219-color-toml-array-values-as-values.md)）。
- 文字の入力、削除、改行、貼り付けは、エンジンが一つの編集として文書へ当て、編集ごとに一つの取り消しとする。整形、置換、`@figure` の差し込みも、それぞれ一つの取り消しとする。⌘Z と ⇧⌘Z は、コマンドの「取り消す」と「やり直す」として動く（[ADR 0236](adr/0236-make-the-canvas-editor-the-only-editor.md)）。
- 縦書きの矢印キーは、エディタが受け持ち、見た目の向きに合わせる（[ADR 0059](adr/0059-arrow-keys-in-vertical-writing.md)）。↓↑ で行の中を次の字と前の字へ、←→ で次の行と前の行へ動く。⌥ を足すと ↓↑ は語、←→ は段落の端へ、⌘ を足すと ↓↑ は行の端、← は文書の末尾、→ は文書の頭へ動く。⇧ を足すと選択を伸ばす。変換中のキーと、補完のウィンドウが開いているあいだの ↑↓、⌃ を含むキーは、これまでどおりに扱う。
- 日本語の入力（IME）は、下の「Canvas エディタ」の節のとおり、ネイティブの入力欄で変換する。
- メインウィンドウでは、IME が変換の取り消しに使う Esc を、ダイアログやサジェストを閉じる操作、背面のショートカットに渡さない。
  シート名のダイアログ、検索欄、アシスタント入力、縦書きと横書きのエディタで同じように扱う。
  キーの `isComposing`、互換用の `keyCode === 229`、または入力先の `compositionstart` から `compositionend` までの状態で判定し、ブラウザの既定動作は許す。
  変換状態は入力先ごとに持ち、フォーカスを失ったときと取り直したときに消す。
  変換終了後に改めて押した Esc は通常の操作に渡す（[ADR 0092](adr/0092-ime-escape-isolation.md)）。
- 空でない選択と完全に一致する箇所を、同じシート内でハイライトする。大小文字を区別し、語の途中も一致の対象にする。選択の長さに制限はなく、空白だけの選択や改行を含む選択でも一致を探す。シートの先頭から重ならない一致を求め、選択範囲そのものを除いて最大 10,000 件を表示する。選択、本文、文書が変われば、現在の範囲と本文で更新する。スクロールで画面に入った行にも一致を表示する。検索や選択の背景、校正の波線とは別に一致を枠で示し、IME の変換中は描き直しを待つ（[ADR 0091](adr/0091-selection-occurrence-highlights.md)）。
- キーの割り当て（⌘S、⌥⇧F、⌘Z、⇧⌘Z、⌘A、⌘F、Tab、⇧Tab）は、文字に加えてキーの位置（`KeyboardEvent.code`）でも引く。Tab と ⇧Tab は、選択した行を 2 字の空白で字下げし、また戻す。
- ⌘F で検索と置換のパネルを出す。大文字と小文字の区別と正規表現を選べ、一致に印を付け、Enter で次へ、⇧Enter で前へ移る。「置換」は今の一致を、「すべて置換」はすべての一致を一回の変更で置き換える。
- ツリーで `.gm` を選び、shift を押して別の `.gm` を押すとその間の章を、⌘ を押して押すと 1 章ずつ足し引きして、まとめて開く。横書きでは章を上から下へ並べ、見出しを上に貼り付ける。縦書きでは縦書きのまま、章を右から左へ並べ、見出しを各章の右端に貼り付ける。「縦」「横」は、開いているシートがすべて本文のときに出す。
- 選択の背景と、入力欄、表のセル、検索の一致などの印は無彩色にし、アクセントの色は目標の円とオンのトグルにだけ使い（ADR の認める選択の文字には今は使っていない）、命令の色とも分ける（[ADR 0005](adr/0005-layout-and-appearance.md)）。
- ステータスバーに、字詰め（「38 字 × 16 行」）とカーソルの位置を出す。

改ページの位置はページプレビューで確認する。エディタでは、`@page-break` と `@column-break` を原稿の文字列として表示する。[ADR 0165](adr/0165-size-the-editor-by-document-kind.md)

### 書式のツールバー

Golem のシート (`.gm`) を映すペインには、タブの並びとエディタのあいだに、書式のツールバーを一列置く（[ADR 0191](adr/0191-editor-formatting-toolbar.md)）。
ペインが二つあれば、それぞれに置く。Markdown など、ほかの形式のシートのペインには置かない。
設定の「エディタ」の「書式のツールバー」で、出すか出さないかを選べ、既定は出す。
Canvas のエディタは、縦書きでも横書きでも、同じ項目を同じ順に出す。

項目は、ルビ、圏点、強調、太字、縦中横、揃え、文字スタイルの順に並ぶ。
ボタンを押してもエディタのフォーカスと選択は動かず、押したペインの、フォーカスのあるシートに記法を差し込む。

- 圏点、強調、太字、縦中横は、選んだ語を `[kenten: 語]`、`[strong: 語]`、`[bold: 語]`、`[tcy: 語]` で包む。包む語の中の `[`、`]`、`|`、`\` は `\` を前に置いて書きなおす。語を選んでいなければ `[kenten: ]` のような枠だけを差し込み、カーソルを `: ` の後に置く。
- ルビは、選んだ語を `[ruby 読み: 語]` で包んで「読み」を選び、読みを尋ねる欄を出す。読みを確定すると、読みの部分を置き換える。取りやめると、「読み」を選んだままにする。
  二字以上を選んだときも、選んだ全体を一つの親文字にする（[ADR 0131](adr/0131-use-group-ruby-for-multi-character-selection.md)）。
- 揃えは、「左揃え」「中央揃え」「右揃え」（縦書きでは「天付き」「中央」「地付き」）と「揃えを外す」の一覧を出す。左、中央、右は、選んだ段落（選んでいなければカーソルのある段落）を、`:::` で囲んだ本体の `@style <段落スタイル> align="left|center|right"` で包み、段落の中の文字は変えない。段落スタイルは、段落が今属する `@style` の本体（直後の一つのブロック、字下げした本体、`:::` の囲み）のスタイルで、無ければ `body` とする。字下げした本体の段落は、その字下げのまま包む。すでにこの形（`align` だけを持つ `@style` と `:::` の囲み）の中にある段落を揃えなおすと、囲みを重ねずに `align` の値を書きかえる。
- 「揃えを外す」は、カーソルのある段落を囲む、この形の囲みを外す。書き手が書いたほかの形の `@style`（`indent` などを持つもの）は外さない。
- 文字スタイルは、プロジェクトの `style.toml` の `[character-styles.名前]` の一覧を出し、選んだ文字スタイルを `[style 名前: 語]` で当てる。`underline` か `strikethrough` を持つ文字スタイルには、一覧に「下線」「打ち消し線」と添える。
- 打ち消し線と下線は、文字スタイルの一覧から選ぶ。`strikethrough` を持つ文字スタイルが無ければ「打ち消し線のスタイルを作る」を、`underline` を持つものが無ければ「下線のスタイルを作る」を一覧に出す。選ぶと `style.toml` に足す定義（`[character-styles.strikethrough]` と `strikethrough = true` など。名前が使われていれば `-2` などを付ける）を見せ、「足す」を押したときだけ定義を足してから、選んだ語に当てる。`style.toml` がタブで開いていれば、そのエディタに足して保存する。

本文への差し込みは、どの項目でも一回の取り消しの単位とし、⌘Z の一回で押す前の本文と選択に戻る。
ルビでは、読みを確定したときに「読み」の差し込みを取り消してから読みを入れた形を差し込み、全体を一回の単位にする。
`style.toml` に足した定義は、シートの ⌘Z では取り消さない。

項目にはコマンドの id（`format.ruby`、`format.kenten`、`format.strong`、`format.bold`、`format.tcy`、`format.alignLeft`、`format.alignCenter`、`format.alignRight`、`format.alignRemove`、`format.characterStyle`）があり、コマンドのパレットから呼べ、キーの割り当ての設定でキーを割り当てられる（[ADR 0034](adr/0034-key-bindings.md)）。
コマンドは、フォーカスのあるシートが `.gm` のときに使える。既定のキーは無い。

Canvas のエディタでは、`.gm` のコードブロックの中身に、本文と同じ文字サイズで同梱の IBM Plex Mono Regular を使う。
収録されていない日本語の字はヒラギノ角ゴシックなどにフォールバックする。
Canvas はフォントの読み込み後に字幅を測り直し、表示を更新する（[ADR 0148](adr/0148-lighten-editor-code-blocks.md)）。

### Canvas エディタ

大型の原稿では、WebView 上の Wasm エンジンが表示範囲とその前後を組む。
複数のシートを連ねたタブでは、シートごとに Canvas のエディタを置き、タブのスクロールのうちそのシートに重なる範囲を組む（[ADR 0236](adr/0236-make-the-canvas-editor-the-only-editor.md)）。
別ウィンドウのシートの Canvas のエディタは、メインのウィンドウのキーの割り当てを読まず、編集のコマンドの既定のキーと ⌘S を使う。メニューは文字の操作だけを出す（[ADR 0236](adr/0236-make-the-canvas-editor-the-only-editor.md)）。

横書きの Canvas の行頭は、タブの表示幅が 760 CSS px を超える分の半分に、ガターの 64 CSS px を足した位置に置く。
折り返し幅は左余白と右端のパディングを引いて求める。
本文、キャレット、選択、クリック位置は同じ行頭を使う（[ADR 0142](adr/0142-align-horizontal-canvas-editor.md)）。

Canvas のガーター（変更の印、行番号、診断の印）は、DOM の要素を重ねずに、本文と同じ Canvas に描く。
大きさと位置は、横書きでは行の左に幅 64 CSS px、縦書きでは行の上に高さ 64 CSS px を取り、折り返した行では最初の表示行にだけ描く。
印の色は描くたびにテーマの CSS 変数から読み、テーマを替えると描き直す。
ガーターを描いて判定する部分は、Git、Golem、LSP を知らない部品で、Aleph はその部品に行ごとの印（列、形、色、キー）を渡し、印へのポインターの出入り、押下、右クリックの通知を受けて、変更のホバーと診断のホバーを開く。
印の判定の領域は、見た目の矩形を行の向きの両側に 6 CSS px ずつ広げ、送りの向きには印を描いた表示行の送りの全体とした矩形である。診断の印の判定はガーターの本文の側の端で止める。
変更の印の上ではマウスのカーソルを `pointer` にする。
印は `<button>` ではないので、キーボードでは選べない（[ADR 0195](adr/0195-draw-the-canvas-gutter-in-the-canvas.md)）。
印の操作は、キーボードでは[読み上げとキーボード](#読み上げとキーボード)のコマンドで、読み上げでは行の印の説明で代える（[ADR 0197](adr/0197-canvas-editor-accessibility.md)）。

Canvas の選択文字列と完全に一致するほかの範囲は、文書内の先頭から最大 10,000 件まで枠で示す。
縦書きと横書きのどちらでも、表示範囲に入った一致に枠を描く（[ADR 0144](adr/0144-show-selection-matches-in-canvas.md)）。

IME の変換中は、変換位置の近くの表示行を、本文と同じ文字サイズ、行送り、組方向のネイティブ入力欄に表示する。
確定すると一回の編集を履歴に加え、取り消したときは本文を保つ。
縦書きのとき、設定の「読み上げに合わせる」をオンにしたとき、選択を置き換えて変換を始めたときの、いずれかに当たるときは、入力欄が本文のフォントと色で表示行の字を描き、Canvas はその表示行を背景の色で塗る。
縦書きの長い未確定文字列は、入力欄の中でスクロールすることがある（[ADR 0146](adr/0146-show-native-inline-composition-in-canvas.md)）。

`.gm` の Canvas のエディタでは、コマンド「区切りを表示」で、改ページと改段の印を本文に重ねる（既定はオフで、「区切りを隠す」で消す）。
二ページ目以降の最初の本文文字の直前に「改ページ」、同じページの二段目以降の最初の本文文字の直前に「改段」の印を描き、同じ位置では改ページだけを描く。
最初のページと、各ページの最初の段の開始には印を付けない。
印は、ページのプレビューの最後の組版の `layout-map.json`（[Golem root ADR 0663](https://github.com/tett23/golem/blob/1bb7a04519f4524a16e114efef664ec8fca34b9b/docs/adr/0663-layout-source-map.md)）の各ページの `starts` から求める。
表は Rust の側で読んで持ち、印は、組版のときに画面が受け取った、文字の配置（run）を除いた小さい表から求める（[ADR 0352](adr/0352-read-the-layout-map-outside-the-webview.md)）。
表の `manuscript:` の SHA-256 が編集中の本文と一致し、位置のバイト、行、UTF-16 の列がそろって本文の書記素クラスタの境界を指し、その段の最初の run が同じファイルのものであるときだけ描く。
表がなく `pages.json` だけがあるときは、編集中の本文が保存した内容と同じあいだだけ、改ページの印を描く。
印は表示だけで、本文、折り返し、選択、キャレット、コピーの内容を変えない。
本文を編集すると、次に組むまで印を消す（[ADR 0242](adr/0242-mark-page-and-column-breaks-at-source-boundaries.md)）。
コマンド「ページ・段組で編集」で、対応表からファイルの各ページと段の範囲を分け、ページ番号と段の位置を本文の外に示して編集できる（「通常表示に戻す」で戻る）。
段ごとの、ファイルの最初の本文の位置と別ファイルの名前は、Rust に問い合わせる。
答えを待つあいだに本文か表が変わったら、その答えを使わない（[ADR 0352](adr/0352-read-the-layout-map-outside-the-webview.md)）。
空きページや空き段には入力先を置かず、別ファイルの本文がある段はファイル名を選んで開ける。
全領域が一つの原稿バッファ、選択範囲、取り消し履歴を共有し、編集中は「再組版待ち」を示して仮の範囲を保ち、次の組版結果で差し替える（IME 変換中は確定まで差し替えを保留する）。
`pages.json` だけがあるときは段数を断定できないため通常表示のまま理由を示し、この機能にも [Golem root ADR 0663](https://github.com/tett23/golem/blob/1bb7a04519f4524a16e114efef664ec8fca34b9b/docs/adr/0663-layout-source-map.md) を持つ Golem が要る。

横書きで、設定の「読み上げに合わせる」がオフで、選択の無いキャレットから変換を始めたときは、変換中も Canvas が表示行の字を字ごとのフォントと色で描き、入力欄は未確定文字列だけを見せる。
入力欄のフォントと色（変換の見た目）は、変換を始めたときに一度だけ決める。
キャレットの直前と直後の字が同じ表示行にあって、フォントと色が同じなら、その字のフォントと色にし、そうでなければエディタの既定のフォントと本文の色にする。
入力欄は、中の未確定文字列の始まりが Canvas のキャレットの位置に来るように置く。
見える部分は、キャレットの位置から、未確定文字列の幅に 2 CSS px を足した幅と編集の領域の端までの短いほうの四角に切り抜く。
Canvas は、キャレットより前の字を元の位置に描き、後ろの字を未確定文字列の幅だけ行に沿ってずらして描く。
その行のキャレットより後ろの検索の印、選択と同じ文字列の枠、校正の波線は、変換中は描かない。
未確定文字列の幅は変換の見た目のフォントで測り、入力欄の値が変わるたびに測り直す。
確定や取り消しで変換が終わると、行を Canvas の描画に戻す（[ADR 0218](adr/0218-keep-glyph-styles-while-composing-and-editing-tokens.md)）。

横書きの未確定文字列は折り返さず、入力欄の中でもスクロールさせない。入力欄を行の向きに伸ばし、編集の領域の端を超えた部分は見せないので、変換中の行は上下に動かない（[ADR 0183](adr/0183-steady-canvas-editor-display.md)）。
横書きでは、入力欄を、その中の文字のアルファベットのベースラインが Canvas の行のベースラインと重なる高さに置く。
ずらす量は、入力欄のフォントの縦の寸法と行送りから求め、フォント、文字サイズ、行送りが変わると求めなおす。
設定の「読み上げに合わせる」をオンにしたときの入力欄も、同じだけずらす。
そのため、変換を始める前、変換中、確定した後で、行の文字の縦の位置は変わらない（[ADR 0216](adr/0216-align-the-composition-row-with-the-canvas-baseline.md)）。

Canvas のエディタで、文字の入力、改行、消す、貼り付け、取り消し、やり直しで本文を変えた後は、キャレットを見える範囲に入れる。
ディスクから読み直した変更の後は、スクロールの位置を変えない。
入力を受ける textarea はスクロールする要素の中に置き、WebKit がキャレットのためにエディタの外の要素をスクロールしないようにする。
スクロールする要素は `scrollbar-gutter: stable` を持ち、一行の幅はスクロールバーの有無で変わらない（[ADR 0183](adr/0183-steady-canvas-editor-display.md)）。

Canvas のエディタは、macOS の標準の編集キーを自分で受け、本文の選択とカーソルを動かす（[ADR 0182](adr/0182-macos-text-editing-keys-in-the-canvas-editor.md)）。
ここでの行は改行から改行までの本文であり、表示行は折り返した後の一行である。
⌘A（`editor.selectAll`）は本文のすべてを選び、⌘F（`editor.find`）は検索と置換のパネルを出す。
⌃A（`editor.moveToLineStart`）は行頭へ、⌃E（`editor.moveToLineEnd`）は改行の手前へ移す。補完を出しているあいだの ⌃E は、行末へ移さずに補完を閉じる（[ADR 0073](adr/0073-contextual-editor-shortcuts.md)、[ADR 0236](adr/0236-make-the-canvas-editor-the-only-editor.md)）。
⌃F と ⌃B（`editor.moveForward`、`editor.moveBackward`）は次と前の文字へ、⌃N と ⌃P（`editor.moveDown`、`editor.moveUp`）は表示行の中の位置をできるだけ保って次と前の表示行へ移す。縦書きでも向きは本文の順とし、画面の向きに回さない。
移動のキーに ⇧ を加えると、選択の起点を保って選択を伸ばす。⇧ の組は、割り当てのキーに ⇧ を足したものとする。
⌃D（`editor.deleteForward`）と ⌃H（`editor.deleteBackward`）はカーソルの後と前の一文字を、⌃K（`editor.deleteToLineEnd`）はカーソルから行末までを消す。行末での ⌃K は改行を一つ消し、本文の末尾では何もしない。
⌥⌫（`editor.deleteWordBackward`）は ⌥← と同じ区切りで前の一語を、⌘⌫（`editor.deleteToDisplayLineStart`）はカーソルから表示行の先頭までを消す。
消すキーは、選択があるときは選択だけを消す。
本文を変えたキーの一回は取り消しの履歴の一回になり、⌘Z で変える前の本文と選択に戻る。
日本語の変換中は、これらのキーを Canvas で受けず、入力の方式に渡す。
これらのコマンドはキーの割り当ての設定に出て、書き手が変えられる。
エディタは、編集のコマンドを id で呼ぶ窓口（`commands`）を持つ。コマンドパレットとキーの割り当ては、この窓口でコマンドが動くかを決めて呼ぶ。

Canvas の検索と置換のパネルは、振る舞い（大文字と小文字の区別、正規表現、Enter と ⇧Enter、置換とすべて置換）を持つ。
一致は `findAll` で求め、Canvas に塗りで描き、今の一致を濃く塗る。
一致へ移ると、その一致を見える範囲に入れる。「置換」と「すべて置換」は、それぞれ一回の変更として取り消しの履歴に積む。
⌘C と ⌘X は、入力欄に写した一行ではなく、Canvas の選択の全体をクリップボードに書く。⌘X は選択を消し、取り消しの履歴に積む。

### 読み上げとキーボード

Canvas のエディタは、ガーターの印とホバーを、ポインターを使わずにキーボードと読み上げ（macOS の VoiceOver など）でも使えるようにする（[ADR 0197](adr/0197-canvas-editor-accessibility.md)）。
この節の論理行は改行から改行までの本文であり、表示行は折り返した後の一行である。
**行の印**は、ガーターに描く変更の印と診断の印である。
**入力欄**は、Canvas のエディタが読み上げのために本文の一部を写す、画面に見えない textarea であり、**写す範囲**は入力欄に写す本文の範囲である。
**問題**は、この節の後で定める、行の印に出す診断である。

設定の「エディタ」の「読み上げに合わせる」（`config.json` の `screenReader`）は、既定でオフである。
WebView からは読み上げが動いているかを知る方法が無いので、自動では切り替えない。
オンにした状態を**読み上げの形**と呼ぶ。
読み上げの形で変わるのは、Canvas のエディタの入力欄に写す範囲、変換中の入力欄の置き方、行の印の説明だけである。
コマンドとホバーの振る舞いは、設定によらず同じである。

読み上げの形でないときは、写す範囲はキャレットのある表示行だけである。
読み上げの形では、写す範囲をキャレットのある論理行と、その前後のそれぞれ 10 論理行までに広げる。
範囲の長さは、範囲の中の論理行とそのあいだの改行を合わせた UTF-16 の単位の数で、4,000 単位を超えないように、キャレットから遠い論理行から外す。
前と後ろで遠さが同じときは、後ろの論理行を先に外す。
キャレットのある論理行だけで 4,000 単位を超えるときは、その論理行の、キャレットを中心にした 4,000 単位を写す。論理行の端を越える分は反対側に寄せ、サロゲートペアの途中では切らない。
選択は写す範囲に切り詰めて入力欄に入れる。

読み上げの形では、本文が変わったとき、キャレットが写す範囲の外に出たとき、キャレットが範囲の端から 2 論理行以内に来たときに、写す範囲を作り直す。
文書の先頭か末尾と重なる端は、2 論理行の判定に使わない。
本文が変わらず、キャレットが範囲の内側で動いただけのときは、入力欄の値を変えず、選択だけを変える。値を変えると、読み上げの読む位置が先頭に戻るためである。
変換しているあいだは、入力欄の値も選択も書き換えない。
読み上げの操作などで入力欄の選択がエディタの操作によらずに変わったときは、その選択を写す範囲の始まりの位置だけずらして、エディタの選択にする。
文字の入力は、この選択の位置に入る。

読み上げの形の入力欄は、論理行を折り返さない。
変換しているあいだは、入力欄の中のキャレットの論理行がキャレットの表示行に重なるように入力欄をずらして置き、キャレットの表示行の外にはみ出した部分を切り抜いて見せない。
横書きでは、キャレットの論理行より前の論理行の数だけ一行の送りを上に、論理行の始まりから表示行の始まりまでの文字の幅だけ左にずらす。縦書きでは縦と横を入れ替える。
表示行の外とは、送りの向きでは表示行の前と後ろ、行の向きでは表示行の始まりより前と、表示行の始まりから「1 行の字数」の幅（編集の領域の端がそれより手前なら、その端）より後ろである。
入力欄の中はスクロールさせず、横書きの `scrollTop` は 0 のままにする。

読み上げの形では、入力欄に、見えない説明の要素を `aria-describedby` で結ぶ。
説明には、キャレットのある論理行の印を、変更の種類、問題の件数、最も重い問題の順に「。」で区切って入れる（「変更した行。問題 2 件。エラー、<問題の文>」など）。
変更の種類は、追加（`add`）を「追加した行」、変更（`mod`）を「変更した行」、削除（`del`）を「この前で削除」とし、文書の末尾を消したときの削除だけを「この後ろで削除」とする。
説明は、キャレットが別の論理行に移ったときと、その論理行の印が変わったときだけ書き換え、印の無い行では空にする。

**問題**は、エディタが行の印に出す診断である。
Canvas のエディタでは Golem の lint の結果と、シートの検査（panini、文章の検査、Wiki リンク）の診断と、LSP の診断である（[ADR 0227](adr/0227-run-panini-in-the-canvas-editor-and-reload-it.md)、[ADR 0228](adr/0228-proofread-in-the-canvas-editor.md)、[ADR 0230](adr/0230-show-lsp-diagnostics-and-format-on-save-in-the-canvas-editor.md)、[ADR 0231](adr/0231-check-and-follow-wiki-links-in-the-canvas-editor.md)）。lint の結果は、保存した内容と本文が等しく、診断を出しているときだけある。
問題の重さの順は、`error`、`warning`、`notice`、`info`、`hint` の順に従い、同じ重さなら始まりの位置が前の問題を重いとみる。
ただし、Canvas のエディタのキーボードのホバーでは、同じ重さなら lint の結果を先に、検査の診断をその後に並べる。
重さは「エラー」「警告」「注意」「情報」「ヒント」と読む。

Canvas のエディタは、次のコマンドを持つ。
どれもキャレットのある位置か行を対象にし、キーの割り当ての設定で変えられる。

| コマンド | 既定のキー | 働き |
| --- | --- | --- |
| 次の問題（`editor.nextProblem`） | ⌥⌘. | キャレットより後ろの、最も近い問題の始まりにキャレットを移し、その問題を知らせる |
| 前の問題（`editor.previousProblem`） | ⌥⌘, | キャレットより前の、最も近い問題の始まりにキャレットを移し、その問題を知らせる |
| 次の変更（`editor.nextChange`） | ⌥⌘] | キャレットのある行より後ろの、最も近い変更の印の行の先頭にキャレットを移し、変更の種類を知らせる |
| 前の変更（`editor.previousChange`） | ⌥⌘[ | キャレットのある行より前の、最も近い変更の印の行の先頭にキャレットを移し、変更の種類を知らせる |
| ホバーを表示（`editor.showHover`） | ⇧⌘I | キャレットの位置の LSP のホバーと、キャレットの行の問題を、一つのホバーに出す。LSP のホバーには定義の欄も出す（[ADR 0277](adr/0277-show-definitions-in-symbol-hovers-and-emet-inlay-hints.md)） |
| 定義へ移動（`editor.gotoDefinition`） | ⌥⌘D | キャレットの位置の名前の定義を開く。定義が複数あれば一覧から選ぶ（[ADR 0277](adr/0277-show-definitions-in-symbol-hovers-and-emet-inlay-hints.md)） |
| 変更内容を表示（`editor.showChange`） | なし | キャレットの行の変更のホバーを出す。変更の印の右クリックの「変更内容を表示」と同じ |
| 差分タブで開く（`editor.openChangeInDiffTab`） | なし | キャレットの行の変更を差分タブで開く。変更の印の右クリックの「差分タブで開く」と同じ |

既定のキーには、ファンクションキーと、⌃⌥ を含む組を使わない。Mac のキーボードは既定でファンクションキーをメディアの操作に使い、VoiceOver は ⌃⌥ を自分の操作に使うためである。
次の問題、前の問題、次の変更、前の変更は、文書の端から反対の端に戻らない。キャレットがすでに問題の始まりにあるときは、その問題を除いて探す。一つの位置に問題が重なるときは、最も重い問題を知らせる。
移る先が無いときは、キャレットを動かさず「次の問題はありません」「前の変更はありません」のように知らせる。
キャレットの行に変更の印が無いときの「変更内容を表示」と「差分タブで開く」は何も開かず「この行に変更はありません」と、LSP のホバーも問題も無いときの「ホバーを表示」は何も開かず「この位置に説明はありません」と知らせる。

コマンドの結果は、エディタの領域に一つ置いた、見えない `role="status"` と `aria-live="polite"` の要素で知らせる。
問題は「2 行 5 列、エラー、<問題の文>」、変更は「12 行、変更した行」の形である。
文を入れるときは、要素の中身を一度空にし、次のアニメーションフレームで文を入れるので、同じ文を続けて知らせても読み上げに届く。

Canvas のエディタの LSP のホバー、診断のホバー、変更のホバー、「ホバーを表示」のホバーは、`role="dialog"` と、内容を表す `aria-label` を持つ。
`aria-label` は、変更のホバーでは「変更内容」、診断のホバーでは「問題」、LSP のホバーでは「説明」、「ホバーを表示」のホバーでは問題があれば「問題と説明」、無ければ「説明」である。
キーボードのコマンドで開いたホバーには焦点が移り、Tab で中のボタン（変更のホバーの「詳細」など）とスクロールする欄に移れる。
キーボードで開いたホバーは、ピン止めや移動の後でも、Esc で閉じると焦点がエディタに戻り、キャレットと選択はホバーを開く前のままである。
キーボードで開いたホバーは、ポインターを動かしても閉じない。
ポインターで開いたホバーは、開くときに焦点を移さず、印からホバーへ移動するあいだも表示を保つ。

ホバーの見出しには「ピン止め」と「閉じる」がある（[ADR 0237](adr/0237-pin-move-and-scroll-editor-hovers.md)）。
ピン止めしたホバーはエディタごとに一つで、エディタのスクロール、ホバーの外のクリック、ポインターを別の場所に重ねる操作では閉じない。
別のホバーをクリックやコマンドから明示的に開くと、前のホバーが閉じる。
「ピン止めを外す」で元の位置に戻し、元の位置が画面外なら閉じる。

ピン止めしたホバーは、見出しをドラッグするか、見出しに焦点を当てて矢印キーを押すと動く。
ウィンドウを縮めたり内容が増えたりしたときは、動かした位置を基準に、見出しとボタンが画面内に収まるように置く。
長い内容は見出しとボタンを残して内容の欄をスクロールし、内容領域の高さ上限と長い行（型シグネチャと定義の抜き書きを含む）の折り返しによりホバー内で縦に読める（[ADR 0301](adr/0301-scroll-and-wrap-editor-hover-content.md)）。
欄には Tab で焦点を移せ、欄の端でのホイールやトラックパッドのスクロールはエディタに伝わらない。

ホバーは「閉じる」か Esc で閉じる。
本文を編集したとき、シートを切り替えたとき、ウィンドウを閉じたときも閉じる。
閉じた後に届く解析の応答で、ホバーは開き直さない。

### 定義の欄と定義への移動

ポインターを重ねた名前とキーボードで開くホバー（「ホバーを表示」）には、LSP の文言の下に、名前の定義の欄を出す（[ADR 0277](adr/0277-show-definitions-in-symbol-hovers-and-emet-inlay-hints.md)）。
対象は、`.gm`、`.emet` と、プロジェクト直下の `style.toml` と `manifest.toml` である。
LSP の拡張は、`textDocument/hover` と、サーバーが定義に対応していれば `textDocument/definition` を同時に送る。
ホバーは、文言と定義の欄のどちらか片方だけでも出す。

- 欄には、定義ごとに、プロジェクトからの相対パスと 1 から数えた行の番号（`fn/lib.emet:18`）を並べる。並べるのは、右クリックのメニューと同じく、プロジェクトの中のテキストの位置だけである。そのうえで、ポインターの位置を名前の範囲（両端を含む）に含む同じファイルの定義を除く。残りが無ければ欄を出さない。
- 欄の行を押すと、その位置を開く。ホバーを求めたときから本文が変わっていれば、開かない。
- 欄の最初の定義には、抜き書きを添える。抜き書きは、定義の行から次の空の行の前の行まで（空の行が無ければファイルの終わりまで）とし、8 行を超えるときは初めの 8 行だけを出して、末尾に `…` の一行を足す。テキストは、開いているエディタの内容、無ければディスクの内容から取り、どちらも読めなければ抜き書きを出さない。定義先ファイルの言語種別が既知のときは、レキシカルハイライト（`createHighlighter(languageOf(kind))`）で 1 行目から状態を進めて色付けする。末尾の `…` には色クラスを付けない（[ADR 0282](adr/0282-syntax-highlight-hover-excerpts.md)）。
- `.emet` ファイルのホバーでは、LSP が返した説明文の先頭行（型シグネチャ行）も Emet のレキシカルハイライトで色付けする（[ADR 0282](adr/0282-syntax-highlight-hover-excerpts.md)）。
- エディタの拡張の `hover` は、文字列のほかに、文言と定義の欄と抜き書きを持つ値を返せる。ほかの拡張の文字列のホバーは、文言として並べる。シートのウィンドウのホバーは、ほかのファイルを開かないので、文言だけを出す。

`.gm`、`.emet` と、プロジェクト直下の `style.toml` と `manifest.toml` では、⌘ を押しながら名前を左のボタンで押すと、その名前の定義へ移る。
この口は、Wiki リンクの口（`md` の文書だけを受ける）の後に並ぶ。

- 口は、押した位置が名前の字の並び（右クリックのメニューと同じ `[\p{L}_][\p{L}\p{M}\p{N}_-]*`）の中か両端にあるときだけ押下を受ける。受けた押下と、続く `click` では選択を変えない。並びの外では受けず、今のとおり選択を始める。
- 受けた後に `textDocument/definition` を送り、プロジェクトの中のテキストの位置に絞る。残りが一つならそこを開き、二つ以上なら右クリックのメニューと同じ一覧から選ばせ、無ければ何もしない。要求の後に本文が変わったときは何も開かない。
- コマンド「定義へ移動」（`editor.gotoDefinition`、既定のキーは ⌥⌘D）は、キャレットの位置の名前で同じことをする。コマンドパレットに載り、キーは設定の「キーの割り当て」で替えられる。既定のキーにファンクションキー（VS Code の F12）は使わない。

### Emet の型のインレイヒント

開いている `.emet` の文書では、サーバーが推論した型を、コードの字の間に、地の文より小さく薄い字で描く（[ADR 0277](adr/0277-show-definitions-in-symbol-hovers-and-emet-inlay-hints.md)）。
ヒントは文書のテキストではなく、エディタのテキスト、コピーする文字列、検索の結果、取り消しの履歴を変えない。
`.gm` と設定のファイルにはヒントを出さない。

- LSP のクライアントは、`initialize` で `textDocument.inlayHint` と `workspace.inlayHint.refreshSupport` を申し出る。サーバーが `inlayHintProvider` を持つときだけ、文書の全体を範囲として `textDocument/inlayHint` を送る。
- 送るのは、文書を開いたとき、同じプロジェクトのどれかの文書の `didChange` か `didSave` を送った後、サーバーから `workspace/inlayHint/refresh` を受けたときである。ほかのファイルの型を変えると、この文書のヒントも変わるためである。
- ヒントは、その位置の字の前に描く。`paddingLeft` と `paddingRight` があれば、その側に半角の空きを足す。ラベルが部品の配列のときは、部品の文字列をつないで描く。部品の位置への移動、ヒントのホバー、`textEdits` の挿入、`inlayHint/resolve` は扱わない。
- Canvas のエディタの Wasm のエンジンは、TypeScript の側から受けた「空き」（位置と幅）を、その位置の字の前に置く。空きは配置の送りと折り返しに入るが、文字列にも、キャレットの止まる位置の一覧にも入らない。クリックの位置が空きの上なら、その位置（空きの前と後はどちらもその位置である）に寄せ、キャレットは空きの中に止まらない。エンジンは、編集と取り消しのたびに空きを消し、TypeScript の側が、そのとき描くヒントから空きを作って渡し直す。
- 編集の後は、応答が来るまで、編集した範囲に掛かるヒント（消した字の位置にあるものと、挿入の位置にあるもの）を消し、ほかのヒントの位置を編集に合わせてずらす。応答が来たら、その応答が今のテキストの版に対するものであれば、全体を置き換える。古い版への応答は捨てる。
- 設定の「エディタ」の「Emet の型のヒントを表示」（`config.json` の `emetInlayHints`）は、既定でオンである。切ると、要求を送らず、描いているヒントを消す。入れると、開いている文書のヒントを求め直す。

### 試作のエディタのエンジン

Rust と Wasm のエディタのエンジンを、当時の二つのエディタ（通常のエディタと Canvas のエディタ）と比べるために試作した（[ADR 0194](adr/0194-evaluate-a-rust-wasm-editor-engine.md)）。
試作は本番版のアプリにも開発版のアプリにも入っておらず、見本のページと計測のページで動く。
エンジンは `canvas-engine` の cargo の feature `prototype` にあり、`scripts/build-canvas-prototype.sh` が `app/editor/prototype-engine/engine-prototype.wasm` としてビルドする。
feature を有効にしない `engine.wasm` は、試作の前と変わらない。

エンジンと、それを包む `app/editor/prototype-engine/` のモジュールは、Aleph のほかのモジュール、`@tauri-apps`、`src-tauri` の crate を読み込まない。
LSP の診断、セマンティックトークン、補完と、ガーターの印は、包みの口から渡す。
見本のページ (`app/editor/prototype-engine/demo.html`) は、ふつうのブラウザで、Markdown と Golem の原稿を横書きと縦書きで開き、編集できる。

置き換えの判断に使う比較では、本番の Canvas エディタと試作のエディタを同じコミット、フォント、ウィンドウサイズで測る（[ADR 0260](adr/0260-compare-prototype-against-the-production-canvas.md)）。
macOS CI で `scripts/bench-editor-webkit.sh` を動かし、WKWebView での原稿の読み込み、入力とページ送りの後の描画、Wasm の線形メモリを報告する。
必要な値が無い組や計測条件が異なる組は、理由を示して未判定とする。

エンジンは、見える範囲とその前後の一画面分ずつだけを組み、描く。
ほかの行は、測った大きさより小さくならない見積もりの大きさを持つ。
スクロールできる全体の大きさは、本文を変えるか、本文の末尾が描く範囲に入るまで変えない。
見積もりを測った値に置き換えた差は、置き換えた行と見える範囲のあいだの、まだ測っていない行で吸収する。
吸収できないときは、置き換えを書き手の次のスクロールまで待ち、そのときに見える範囲の先頭の行が動かないようにスクロールの位置を直す。
見える範囲より後の行の差は、最後の行の後の余白で吸収する。
本文を変えたときは、カーソルの行が画面の同じ位置に来るようにスクロールの位置を合わせる。

ハイライトは、Markdown と Golem の構文解析を Rust で自作したもので行う。
tree-sitter は、文法を JavaScript からエンジンに渡せなかったので使っていない（[一段めの結果](research/2026-12-07-rust-wasm-editor-engine-stage-one.md)）。
編集のたびに、変わった行から読み直し、行の始まりの状態が編集の前と同じになった行で止める。
ハイライトの区分の名前は、tree-sitter の `highlights.scm` の捕捉の名前に合わせる。

CI の `app` ジョブは、feature `prototype` のテストを動かし、試作のエンジンを Node で測り、結果をジョブの要約に出す。

## JSON の仲間

`.json`、`.jsonc`、`.json5`、`.jsonl` を、テキストとして開く形式として扱う（[ADR 0021](adr/0021-json-files.md)）。
ツリーに出し、エディタで開き、検索の対象にする。
形式は拡張子で決める。
エディタではコードとして等幅で書き、縦書きにはしない。

- **色付け**：キーの文字列、値の文字列、数、`true`・`false`・`null`、記号（`{ } [ ] : ,`）、コメントを分けて色を付ける。JSON5 の引用符のないキーはキーの色にし、`Infinity` と `NaN` は数の色にする。JSONC と JSON5 の行をまたぐ `/* */` のコメントと、JSON5 の `\` で続く文字列は、次の行に引き継ぐ。
- **文法の検査**：形式ごとの自前の読み方で、最初の誤りをエラーの診断として、位置（UTF-16）と理由とともに出す。JSON は RFC 8259、JSON5 は JSON5 1.0.0 に従う。JSONC はコメントを許し、末尾のカンマを警告にする。JSON Lines は行ごとに JSON として読み、行ごとに最初の誤りを出し、途中の空の行を誤りとする（末尾の改行は誤りにしない）。同じオブジェクトの中でキーが重なるときは、二つ目のキーに警告を出す。検査は入力が 300 ミリ秒止まったときに行う。ステータスバーには「エラー n　警告 m」を出し、診断は下部パネルに出す（[ADR 0055](adr/0055-problems-panel.md)）。
- **整形**：字句の並びを読み直し、空白と改行だけを組み直す。数、文字列とその引用符、引用符のないキー、コメント、末尾のカンマは書かれたまま残し、キーの順も変えない。空白 2 つの字下げで、オブジェクトと配列の要素を 1 行に一つ置き、空のものは `{}` と `[]` にする。自分の行のコメントは自分の行に、行末のコメントは行末に残し、要素のあいだの空の行は一つにまとめて残す。JSON Lines は行ごとに、コロンとカンマの後に空白を一つ置いた 1 行の形にする。文書の末尾には改行を一つ置く。
- 整形は、⌥⇧F、ほかの操作（ツールバーの「…」）の「整形（⌥⇧F）」、⌘S（設定の「⌘S で整形する」がオンのとき）で、一回の変更として当てる。誤りがあるときは整形せず「JSON に誤りがあるため整形しません」と知らせ、⌘S では整形せずに保存する。自動保存では整形しない。
- プロジェクトの中の `.json` を保存したときは、`.toml` と同じく、2.5 秒たってから lint を実行し、preflight の結果を[古いもの](#診断と検索)とする（[ADR 0350](adr/0350-run-preflight-only-when-asked.md)）。

## LSP と整形

`.gm` と `.emet` は `golem lsp` とつなぐ（[ADR 0009](adr/0009-lsp-and-formatting.md)）。プロジェクト直下の `style.toml` と `manifest.toml` でも Golem の補完を使う（[ADR 0128](adr/0128-complete-golem-style-settings.md)、[ADR 0134](adr/0134-use-project-names-and-type-navigation.md)）。

- プロジェクトごとに一つ `golem lsp` を起動し、そのプロジェクトのシートを開いたすべてのエディタで共有する。そのプロジェクトのシートをすべて閉じて 10 分たったときと、アプリを終えるときに止める。Golem の再読み込み（[ADR 0112](adr/0112-reload-golem-and-shem-binaries.md)）でも止め、バイナリが見つかれば、開いている LSP の対象の文書の分をすぐにつなぎなおす。起動に失敗するか途中で終わったときは、1 分たってから、次に開くか書いたときに起動し直す。
- Rust は解決済みのプロジェクトルートごとに編集用サーバーを一つまで動かす。入れ替えるときは古い子プロセスの終了を待ってから起動する。過去の起動に対する停止やイベントは、現在のサーバーに適用しない。ファイル移動用の一時サーバーは、処理の成功または失敗時に回収する。[ADR 0177](adr/0177-prevent-duplicate-golem-language-servers.md)
- `initialize` で位置の単位に UTF-16 を申し出る。サーバーからの要求には空の応答を返す。`workspace/inlayHint/refresh` にも空の応答を返し、そのうえで「エディタ」の「Emet の型のインレイヒント」のとおりヒントを求め直す（[ADR 0277](adr/0277-show-definitions-in-symbol-hovers-and-emet-inlay-hints.md)）。文書の URI は、パスの各部分をパーセントエンコードして作る。
- 開く、変える、保存する、閉じるを `didOpen`、`didChange`（入力が止まって 250 ミリ秒後に全文）、`didSave`、`didClose` で伝える。
- 診断は、縦書きでも横書きでも、重大度の色の波線とガーターの印で出す。波線の上にポインタを置くと、その文言を出す。ガーターの診断の印にポインタを置くか印を押すと、範囲の始まりがその行にある診断を、出どころを問わず重大度の順にポップアップに出す（[ADR 0054](adr/0054-diagnostics-from-the-gutter-mark.md)）。範囲が改行だけの診断や幅のない診断も、ここで読める。印を押してもカーソルは動かない。ポップアップは、ポインタが印からもポップアップからも離れたとき、Esc、エディタの変更で閉じ、中の文字は選んでコピーできる。ステータスバーに、サーバーの状態（「● LSP」「LSP 起動中」「LSP 停止」）を出す。その左に、開いているシートの「エラー n　警告 m」を、LSP を持たない形式でも出どころを問わず数えて出す。数を押すと下部パネルを開く（[ADR 0055](adr/0055-problems-panel.md)）。
- 色付けは、サーバーの semantic tokens を使う。型は Golem の `tools/editors/README.md` の表に合わせ、命令の部品（keyword、function、decorator、operator）を命令の色、値（string、number、variable など）を式の色、comment と `.gm` の macro（エスケープ）を薄い色、見出しの `#` を薄い色、見出しの文字（namespace）を太字にする。届くまでのあいだと、サーバーが使えないときは、簡単な字句の読み方の色を使う。編集直後の保存、ホバー、補完、定義への移動、整形で未送信の変更を即時送信したときも、対象シートの semantic tokens を求め直す（[ADR 0302](adr/0302-request-semantic-tokens-after-flush.md)）。
- 命令と式を等幅にする範囲は、semantic tokens の型の付いた部分と、簡単な字句の読み方で命令と式とした部分を合わせたものにする。今の Golem は、命令の角括弧や式の中の `.`、`(`、`)` などに型を付けないため、型だけでは範囲が決まらない。Golem に、これらの記号への型か修飾子を依頼する。
- ホバーはサーバーの文言を出す。定義の欄と、定義への移動は、「エディタ」の「定義の欄と定義への移動」に書く。`.gm` と `.emet` の補完は `[` と空白の後で始め、↑↓で選び、Enter か Tab で入れ、Esc で閉じる。Ctrl-Space で、どこでも始める。ホバーと補完のウィンドウは、縦書きでも横書きで出す。
- `style.toml` と `manifest.toml` の補完は、Ctrl+Space を押すか、カーソルの前にキーや値の一部を入力すると始まる。補完を要求する前に未保存の編集を Golem に送る。候補の確定時は、カーソルまでの入力片を Golem が指定した文字列で置き換える。カーソルが引用符の中にあれば、外側の引用符は残る。合成フォントの表示名を返す Golem では、役割名の横に表示名が出る。候補を選ぶと役割名が入る。Golem が表示名を返さない候補には役割名だけを表示する。
- 整形は、⌥⇧F とほかの操作（ツールバーの「…」）の「整形（⌥⇧F）」で、`textDocument/formatting` の結果を一回の変更として当てる。⌘Z で一度に戻せる。変わったときは「整形しました」、変わらなかったときは「変更はありません」と知らせる。サーバーが応えるのを待つあいだに書き足したときは、当てない。
- エディタの ⌘S は、設定の「⌘S で整形する」（既定はオン）がオンなら、整形してから保存する（JSON の仲間は、JSON の拡張の ⌘S が同じ設定に従って整形する）。⌥⇧F と同じく、変わったときは「整形しました」、変わらなかったときは「変更はありません」と知らせる。自動保存では整形しない。縦書きでも整形する。
- Canvas のエディタも、LSP の診断を、検査の口から置換バケット名 `default` で受ける（[ADR 0230](adr/0230-show-lsp-diagnostics-and-format-on-save-in-the-canvas-editor.md)、[ADR 0319](adr/0319-preserve-lsp-diagnostic-source-and-code.md)）。各診断の `source` は LSP が付けた値のままで、`code` は文字列化した非空の値を保持する。バケット名 `default` は置換単位とガーターの右クリックのコードアクション判定だけに使い、下部パネルの「問題」タブには出さない（`source` が無い診断では `source` を省略する）。
  受けるのは、最後に `didOpen` か `didChange` で送った本文と Canvas のエディタの今の本文が等しく、その送信の後に LSP から届いた診断だけである。
  Canvas のエディタは本文が変わると診断を捨てるので、古い本文の診断を新しい本文の上に出さないためである。本文を変えた後は、変えた本文を送った後に LSP が診断を送るまで、LSP の診断は出ない。
  シートが LSP から離れたとき（閉じたとき、プロジェクトから外れたとき、接続を作りなおすとき）は、LSP の診断を消す。
- Canvas のエディタの ⌘S は、キーの処理がコマンドの「保存」に渡す道でも、Canvas のエディタが自分で受ける道でも、プロジェクト内の `.gm` と `.emet` では上の ⌘S の処理（`formatAndSave`）を通る（[ADR 0230](adr/0230-show-lsp-diagnostics-and-format-on-save-in-the-canvas-editor.md)）。
  整形の有無、整形の失敗、整形の前の保存が書かなかったときの扱いは、上のとおりである。JSON の仲間は上のとおり拡張の ⌘S で整形し、ほかのシートは整形せずに保存する。
- Canvas でも、プロジェクト内の `.gm` と `.emet` をツールバーの「…」、コマンドパレットの「整形」、⌥⇧F で整形する。
  LSP の整形結果は一回の変更として当てる。
  応答を待つ間に本文の版やエディタが変わった場合と、IME 変換中は結果を当てない（[ADR 0145](adr/0145-format-sheets-from-canvas.md)）。
- サーバーが使えないときは、保存したファイルに `golem fmt` を実行し、結果をエディタに読み直す。
- ステータスバーの「LSP 停止」にポインターを置くと、設定の「Golem・shem・ktav・Sofel」にある Golem の「再読み込み」を案内する。
  Golem が見つからないときは、同じ行の「選択」でバイナリを指定する（[ADR 0147](adr/0147-guide-recovery-from-stopped-lsp.md)）。

## プレビュー

### EPUB の確認

ワークスペース内の EPUB 3.3 をツリーから開くか、右クリックで「EPUB を確認」を選ぶと、メインウィンドウの読み取り専用タブに表示する（[ADR 0249](adr/0249-epub-reader-checks.md)）。
Megillah の固定版が EPUB を読み、SHA-256、目次、章の表示と診断を返す。
目次、章の前後移動と章間リンクで移動でき、戻る操作で前の読書位置へ戻る。
文字サイズと縦横の組み方向をタブごとに変更できる。

章はスクリプトを無効にした iframe に表示する。
書籍内のリンクは Megillah で解決し、外部の画像やスタイルを読み込まない。
タブを閉じると読書のセッションを破棄する。

#### 読書環境の検査記録

読書環境の検査には、リポジトリで管理する縦組み文芸、技術書、論文、図録の四冊と、その検査項目を使う。
項目は EPUB の SHA-256、章、アンカーで照合し、期待する結果を試料とともに管理する。
入力を差し替えた場合は新しいハッシュで検査を始め、以前の観測は以前のハッシュに残す。

未検査の環境には理由を記録する。
別の端末や後日追試した場合は、同じ項目にリーダーの版、OS、観測を追記する。
CI は同じ四冊を Aleph が組み込む Megillah で開き、目次、章順、注の参照先を期待と照合する。[ADR 0263](adr/0263-reproducible-epub-reader-checks.md)
検査項目の参照と観測の追記は、[観測記録の手順](epub-reader-checks/README.md)に従う。

### シートのプレビュー

プレビューは、ペインのタブの一つの **プレビューのタブ** に出す（[ADR 0010](adr/0010-previews.md)、[ADR 0087](adr/0087-preview-in-a-tab.md)）。

- **開く**：ツールバーの「プレビュー」のボタンと、コマンド「プレビュー：本文」「プレビュー：ページ」で開く。タブが一つも無いときは使えず、「プレビュー：ページ」は、ツールバーが従うシート（プレビューのタブを選んでいるあいだは映すシート）が `.gm` のときだけ使える。プレビューのタブは、ウィンドウの中で多くとも一つである。すでにあれば、それを持つペインで選ぶ。無ければ、ペインが一つなら右に新しいペインを作って開き、ペインが二つなら選んでいないペインの末尾に開く。どの場合も、選んでいるペインは変えない。閉じ方と、ほかのペインへの移し方は、ほかのタブと同じである。
- **映すタブ**：プレビューのタブは、**映すタブ**（プレビューのタブでもプロットのタブでもない、シートを持つタブのうち、最後に選んだもの）の、焦点のあるシートを映す。映すタブが閉じられるか置き換えられたときは、そのときに選んでいるシートのタブ、同じペインのシートのタブのうち映すタブがあった位置に最も近いもの、もう一方のペインのシートのタブのうちそのペインの選んでいるタブに最も近いものの順に、代わりを選ぶ。同じ距離なら右のものを選ぶ。タブの並びを戻したときは、選んでいるペイン、もう一方のペインの順に、そのペインの選んでいるタブに最も近いシートのタブを映すタブにする。ワークスペースを切り替えると、映すタブは無くなる。
- **プレビューのタブを選んでいるとき**：ツールバー（題、縦と横、ビルド）、右サイドバー、ステータスバー、本文の縦と横、プレビューの中のウィキリンクは、映すタブに従う。エディタのコマンド、保存、ブックマーク、ゴミ箱、gm への変換は使えない。シートかプロットを開くと、映すタブの中身を入れ替える（新しいタブとして開くときは、映すタブの次に開く）。映すタブが無いときは、新しいタブとして開く（ペインが二つならプレビューのタブの無いペインの末尾、一つならプレビューのタブの次）。どの場合も、プレビューのタブは残る。
- **見出し**：`.gm` なら「本文」と「ページ」の切り替えと別のウィンドウのボタンを、ページのモードではさらに組みなおすボタンと拡大率を出す。切り替えの無い形式では、映すシートの名前（章をまとめて開いたタブでは「ほか N 章」を添える）を出す。ページのモードではシート名を出さない。シート名はエディタのタブで分かる。組版と描画の待ちは、本体に重ねた印で知らせる（下の「待ちの印」）。モード（`previewMode`、`"plain"` か `"pages"`、初めは `"plain"`）は覚えて、次に起動したときに戻す。保存したモードが `"none"` などほかの値なら、`"plain"` として読む。
  エディタの右のペインの、ページ、本文、出力形式のプレビューの見出しは 2 段に分ける。1 段目に表示の切り替え、状態文、組みなおしと別ウィンドウのボタンを、2 段目に形式ごとの操作（ページでは表示するもの、単ページ、見開き、製本 3D、ノドの警告、綴じ方向、ノドの幅、拡大率、折りの位置、インキ量、分版かゲラ PDF、出力形式では形式と出力の選択）を置く。本文のプレビューは形式ごとの操作を持たないため、1 段目だけを置く。各段は高さを固定して折り返さず、幅が足りないときは段の中で横にスクロールする。スクロールバーは出さない。そのため、表示を切り替えても段の数と高さは変わらず、ボタンの位置が動かない。[ADR 0321](adr/0321-stack-the-pages-preview-head-in-two-scrolling-rows.md)
  見出しのボタンは、ほかのペインを選んでいるときも、一度押せば効く。選んでいるペインが変わっても、映すタブが同じなら、プレビューを描きなおさない（[ADR 0371](adr/0371-keep-the-preview-head-when-only-the-pane-changes.md)）。
  別ウィンドウの見出しは 1 段のままとし、ペイン幅が狭いときに操作項目を複数行に折り返し、本文領域やほかの項目と重ならないように高さを広げる（[ADR 0283](adr/0283-keep-narrow-pane-controls-readable.md)）。見出しのテキストボタン（「分版」、「本文をコピー」、見開きやノドの警告のボタン）と短いラベル（「本文」「ページ」、状態文）は要素内で折り返さず、シート名は 1 行で末尾を省略する。
- **出すもの**：`.gm` はモードに従って本文かページ、`.md` は本文、`.svg` と Mermaid は図を出す。ほかの形式は「このシートにはプレビューがありません」（モードがページで、「全体」を選んでいないプロジェクトのファイルなら、最後に出したシートのページか、まだ無ければ本の全体のページ）、映すシートが無いときは「シートを選ぶと、ここにプレビューが出ます」と出す。プレビューのタブがそのペインで選ばれていないあいだは描かず、選ばれたときに描き直す。

描く処理は、スクロールする枠を保ち、その中の要素を置き換える。

- **プレビューの置き場**：ページ（ゲラを含む）と本文のプレビューは、Rust のコマンド `build_page_preview` がアプリのキャッシュに組む。プロジェクトの `build/` は、成功、失敗、中止のどれでも変えない。[ADR 0377](adr/0377-keep-previews-out-of-the-build-folder.md)
  - 置き場は `page-preview/<プロジェクトの正規のパスの SHA-256>/<出力>/` で、`<出力>` は `pdf`、`pdf-outputs/<名前>`、`galley`、`html` である。その下の構成は Golem の出力と同じ `build/…` とし、出力ごとに前の結果と入れ替える。失敗したときと止めたときは、前の結果を残す。
  - 画面が渡すのは、プロジェクト、出力の種類（`html`、`galley`、`pdf`、`named-pdf` と名前）、対応表（`--source-map`）を求めるか、止めるための番号だけである。名前は `--target pdf:<名前>` と同じ検査を通す。プロジェクトは、画面から書ける範囲になければならない。このコマンドはメインのウィンドウだけに許す。
  - フォントの検査、公開前の確かめなおし、完了の知らせとファイルの照合、置き換えは、出力形式のプレビューと同じである。
  - `page_preview_dir` は、置き場の出力フォルダのパスだけを返す。まだ組んでいなくても返す。
  - ほかの経路のプレビューが `build/` に書かないように、`tool_stoppable` は `golem build` を拒む。`tool` は、画面の「ビルド」が頼んだ印（引数 `export`）の無い `golem build` を、`--galley`（「ゲラ PDF を書き出す」）と `--list-targets` のほかは拒む。
- **本文**：`.gm` を開いたときと保存したときに `golem build --target html` を、上の「プレビューの置き場」のとおりに実行し、Golem が出力した章の HTML または XHTML の `body` の中身を出す。本文は、Golem が書く要素（見出し、段落、ルビ、強調、リスト、引用、表、図、`details` と `summary` の折りたたみなど）と属性（`class`、`id`、`lang`、`title`、`alt` など）だけで組み立て直し、ほかの要素は中の文字だけを、`script` や `iframe` などは中身ごと捨てる（[ADR 0043](adr/0043-golem-html-sanitizer.md)）。リンクは `#`、相対のパス、`http`、`https` だけを残す。画像は、置き場の `build/html` の下を指すものだけを読み、外を指すものは代替テキストを出す。組んでいるあいだは表示中の内容を保つ。プロジェクトに属さないシートや、章に登録されておらず XHTML が生成されないシートでは、記号を取り除いた本文を出す。縦と横の切り替えに従い、まとめて開いた章は並べて出す。
- **ページ**：`golem build --target pdf --source-map` のあと `shem render --dpi N` で各ページを PNG にする。`--source-map` を「未知のオプション」として拒む Golem には、最初の一度だけ渡して断られたあと、付けずに組む（[ADR 0238](adr/0238-scroll-preview-to-the-selected-source-file.md)）。既定の単ページ表示では縦に並べる。「ページ」を選んでいて組んだ結果がなければ、すぐ組む。`.gm` を保存したあとは、設定の「保存したらページを組みなおす」（既定はオン）がオンで、そのプロジェクトに前のページの結果があるか、プレビューのタブがあってモードがページのときに組み直す。⌘S で保存内容が変わったら、保存時の整形を終えてからすぐにページを組む（[ADR 0072](adr/0072-refresh-pages-on-explicit-save.md)）。保存内容が同じなら、組版も既存の待ち時間の変更もしない。待機満了時や組版完了後に最新の保存内容がすでに表示に反映されていれば、追加の組版と描画を省く。自動保存では、そのプロジェクトのシートの最後の編集から 5 秒たつまで待ち、待っているあいだに編集があれば数え直し、重なった保存は一回の組み直しにまとめる（[ADR 0056](adr/0056-wait-before-building-pages.md)）。待っているあいだは、見出しに「入力が止まったら組みなおします」と出す。見出しのボタンと、組んだ結果がないときの最初の組み立て、解像度の変更による描き直しは待たない。見出しのボタンで組み直せる。
  - 組版か描画の途中に、同じプロジェクトと同じ種類（本組かゲラ）の新しい要求が来ると、走っている golem か shem を、起こしたプロセスも含めて止める（[ADR 0353](adr/0353-stop-a-build-that-a-newer-save-replaced.md)）。新しい要求は、止めたプロセスが終わってから、始まる時点の保存済みの中身で一度だけ組む。
    - 止めた要求は、ページも誤りも通知も出さず、続きの golem と shem も起動しない。前の PDF は `build/` に残る。Aleph が `build/` の入れ替えを始めた後は止めず、入れ替えを終える。
    - 描き直しだけの要求、保存した中身が変わらない要求、組みなおしの要求がすでに待っているときの保存では、止めない。手動のビルド、本文の組版、「出力形式」のプレビュー、別ウィンドウの大きさに合わせた描画も止めない。
    - 許諾を確かめる ktav が動いているときは、golem をすぐに止める。その ktav は終わりまで待ち、次の ktav は起動しない。
    - 画面は、起動の前に `new_stop` で番号をもらい、Golem のビルドは `build_page_preview`、shem は `tool_stoppable` で起動し、`stop_tool` で止める。四つの命令はメインのウィンドウだけに許す。止めた起動は `null` を返す。WebView を読み直した後の最初の `new_stop` は、読み直す前の番号をすべて止める。
    - ページの画像のフォルダは、プロジェクト、本組かゲラか、PDF 出力の組ごとに二つ持ち、交互に描く。そのため、止めた描画は、ほかの種類や PDF 出力のページの画像を消さない。
  - **全体とシート**：見出しの一段目に「全体」と「シート」の二択を置く（[ADR 0361](adr/0361-preview-only-the-open-sheet.md)）。「全体」は、この節のほかの項目のとおり本の全体を組む。「シート」は、開いているシートのページだけを、保存していない文も含めて Golem の言語サーバーに組ませる。
    - 選択は、二択を押したときだけ、プロジェクトごとに `config.json` の `ui`（鍵は `pageScopes`）に記憶する。原稿と `manifest.toml` には書かない。記憶のないプロジェクトは「シート」で始める（[ADR 0362](adr/0362-show-the-open-sheet-first.md)）。
    - 「シート」を組めないあいだは「シート」のボタンを無効にし、理由を title に出して、全体を出す。組めないのは、Golem が `golem/sheetPdf` に対応していないとき、言語サーバーが起動できないか、落ちたままのとき（起動の途中は待つ）、名前付きの PDF 出力を選んでいるとき、「ゲラ」のとき、「表示するもの」で別のプロジェクトを選んでいるとき、`style.toml` のようなシートでないファイルを開いていて、まだ一度もシートを出していないときである。代わりに全体を出しても、選択としては記憶しない。組めるようになったら「シート」に戻る。「シート」から代わりの全体に替わるときは、前の全体の組版の後に保存した変更があれば組みなおす。
    - シートを組んでいる途中に言語サーバーを起動し直したとき（シートの一覧か題が変わったときなど）は、新しい言語サーバーに求めなおす。
    - シートは、原稿か開いている `.emet` の最後の入力から 300 ミリ秒後、`manifest.toml`、`style.toml` などの入力が保存されるか外で変わった 300 ミリ秒後、⌘S のとき、見出しのボタンを押したとき、別のシートに移ったときに求める。中身が前に求めたときと同じなら、⌘S でもシートの行き来でも求めない。「保存したらページを組みなおす」がオフなら、まだページの無いシートを出すとき、見出しのボタンを押したとき、仮だった章や図などの番号が決まったときだけ求める。
    - ディスク上のファイルの変更は、`workspace/didChangeWatchedFiles` で言語サーバーに伝える。`manifest.toml`、`style.toml`、`.emet` は、Aleph で保存したときと、ディスクの監視で中身の変化を見つけたときに伝え、その後にシートを求める。ほかのファイルは、監視が見つけたものを、`build/` の下を除いて伝えるだけで、シートは求めない。
    - 新しい要求を送ると、古い要求を取り消し、その結果を捨てる。応答に時間の上限は置かず、待ちの印を出し続ける。失敗したら、前のページを残してエラーを通知する。
    - シートの PDF とその対応表は、アプリの一時のフォルダに、二つの場所を交互に使って置く。`build/` には書かず、`build/` の順番も待たない。標準の PDF のページのプレビューの置き場に `page-values.json` があれば、ページ番号と始まりの位置のもとになる記録として渡す。書き出しはこの記録を変えない（[ADR 0377](adr/0377-keep-previews-out-of-the-build-folder.md)）。
    - 埋め込むフォントは、[ADR 0178](adr/0178-check-font-licenses-and-digests-before-output.md) の検査を全体の組版と同じに通す。Golem が許可を求めたフォントを Rust の側が確かめ、通ったものの SHA-256 とフェイスの番号を添えて求めなおす。許可はプロジェクトごとにメモリに持ち、版の選択、使用許諾の記録、フォントのファイル、根拠の文書のどれかが変わると捨てる。通らなければ組まずに理由を出す。
    - 出しているページの番号が今のものでなければ、見出しに「ページ番号は前の全体の組版のものです」か「ページ番号はまだ決まっていません」と出す。始まりの位置が仮なら「ページの始まりの位置は仮です」とも出す。
    - Golem は、本の全体の評価が終わる前に、仮の番号でシートを組んで返すことがある（[ADR 0372](adr/0372-say-when-the-numbers-of-the-open-sheet-are-provisional.md)、Golem の [root ADR 0872](https://github.com/tett23/golem/blob/main/docs/adr/0872-set-the-open-sheet-before-the-whole-book-is-evaluated.md)）。Aleph は、仮だと示せることを `initialize` の `capabilities.experimental.golem.provisionalNumbers` で宣言する。応答の `numbers` が `provisional` か `none` の紙面を出しているあいだだけ、紙面の下に帯を出す。帯は紙面に重ねず、狭いペインでは文を折り返す。`numbers` がない応答は `current` とみなす。
      - 帯の一つ目の文は、`provisional` なら「章や図などの番号は仮です。前に組んだときの番号を使い、まだ決まらない番号は「?」にしています。」、`none` なら「章や図などの番号は仮です。まだ決まらない番号は「?」にしています。」とする。続けて「番号が決まると、自動で組みなおします。」と出し、番号が決まった後の組みなおしに失敗したときは「組みなおせなかったので、仮のままです。」に替える。見出しのページ番号の文は、`numbers` によらない。
      - 言語サーバーの通知 `golem/sheetPdfRefresh` を受けたときと、代わりの言語サーバーが使えるようになったときは、出しているか求めている途中のシートの番号が仮なら、一度だけ求めなおす。入力が止まるのを待っているときは、その後の要求に任せる。前の要求は止めず、紙面を出してから求める。シートを出していないときは、次に出すときに求める。「保存したらページを組みなおす」がオフでも求める。失敗しても、同じ通知では繰り返さない。
      - この求めなおしで紙面を差し替えるときは、画面の中央の文を同じ高さに残す。中央に文がないとき、同じ文が見つからないとき、前の紙面を求めた後に本文が変わったときは、ほかの差し替えと同じに、上端のページの位置を保つ。
    - 「シート」のあいだは、保存しても全体を組まない。ページ番号が今のものでなく、章や図などの番号は決まっていて（最後の応答の `numbers` が `current`）、開いているファイルがすべて保存済みで、最後の編集から 60 秒たつと、裏で一度だけ全体を組み、終わったらシートを求めなおす。その途中で編集すると、裏の組版を止める。「保存したらページを組みなおす」がオフなら、裏でも組まない。
    - ページの別ウィンドウは、いつも全体を出す。別ウィンドウを開いているあいだは、「シート」でも、全体を保存のたびにこれまでの決まりで組む。
    - 二択を切り替えても、画面の中央にあった文を、ペインの同じ高さに残す。何度切り替えても紙面はずれない。ゲラと本組の切り替えも同じである。その文が切り替え先に無ければ、シートの始まりを出す。切り替え先に前のページがあれば、それを先に出す。「全体」に戻したとき、前の組版の後に保存した変更があれば組みなおす。
    - シートでないファイルを開いたときは、最後に出したシートのページを残す。`manifest.toml` の並びにない `.gm` は組まず、理由を出す。見開きでは、シートの始まりが偶数ページなら、その側から並べる。
    - 「シート」のあいだは、「製本 3D」、「インキ量」、「分版」、「ゲラ」（エディタのタブ列のものも）を無効にし、title に「「全体」に切り替えると使えます」と出す。「出力形式」、ビルド、入稿の検査は、「シート」のときも本の全体を使う。
  - `manifest.toml` に `[pdf-outputs.<name>]` がある場合、ビルド対象またはプレビューの出力切り替えで `pdf:<name>` を選んだページプレビューは、`golem build --target pdf:<name>` を実行し、その名前の置き場の PDF と `layout-map.json` と `pages.json` を読む（[ADR 0287](adr/0287-support-named-pdf-outputs.md)、[ADR 0377](adr/0377-keep-previews-out-of-the-build-folder.md)）。組んだ後に PDF が無ければ理由を表示し、標準の PDF を表示しない。
  - 出力のフォルダに PDF がいくつもあるときは、Golem が本の隣に書く部品の PDF を除いた、名前の順で最初のものを本の PDF とする。部品の PDF は、`finishing-plates.json` の `plates` の `file`（分けた加工版）と、`production.json` の `die` と `inserts` の `pdf`（型の線と別紙の写し）が名前を挙げるものである。どちらかのファイルが無いか、形が違えば、そのファイルでは除かない。3D 製本プレビューの表紙の候補は、標準の PDF のページのプレビューの置き場から探し、同じように部品の PDF を除く。
  - **表示するもの**：中にプロジェクトのある本では、見出しに「表示するもの」の選択を出す（[ADR 0355](adr/0355-preview-the-projects-inside-a-book.md)）。
    - 選択肢は、一番外側の本（「本」）と、その中のすべてのプロジェクトである。中のプロジェクトは、本からの相対パス（`cover/jacket` など）で、パスの順に並べる。中にプロジェクトの無い本では、選択を出さない。
    - 選ぶと、開いているシートを変えずに、ページだけを切り替える。PDF 出力の選択、インキ量、分版、保存での組みなおしは、表示しているプロジェクトに働く。拡大率はすべてのプロジェクトに共通で、見開きとノドの設定はプロジェクトが替わると初めの値に戻る。⇧⌘B とビルドの設定は、開いているシートのプロジェクトをビルドする。
    - 選択は、プレビューのタブごとにメモリに持ち、次の起動に残さない。別のプロジェクトの `.gm` を開くと捨てて、そのシートのプロジェクトを出す。`style.toml` のように、ページを出せないファイルを開いても変えない。表示しているプロジェクトがツリーから消えると、シートのプロジェクトに戻る。
    - 表示しているプロジェクトがシートのプロジェクトと違うあいだは、原稿の中の移動でページを動かさない。コマンド「ページへ」は、表示をシートのプロジェクトに戻してから移る。ページから原稿へ移る操作はそのまま働き、開いた原稿のプロジェクトを出し続ける。
  - 標準の PDF と名前付き PDF のどちらを出すかは、プレビューの見出しの選択と、ビルドの設定からのビルドのうち、最後に決めたほうに従う（[ADR 0348](adr/0348-show-the-pdf-that-was-just-built.md)）。ビルドの設定は、ターゲットが `pdf` か `pdf:<name>` のビルドが成功したときに、ビルドを始めたときのターゲットで決めたものとする。失敗したビルドと、ほかのターゲットのビルドでは変えない。出す PDF が替わると、プレビューはその PDF を一度組みなおす。見出しで選ばず、`pdf` も `pdf:<name>` もビルドしていないあいだは、残したビルドの設定のターゲットに従う。見出しの選択とビルドで決めたものは、次の起動に残さない。選んでいた名前が `manifest.toml` から消えたときは、残したビルドの設定に戻る。
  - ページのモードの見出しと `.gm` を開いたエディタのタブ列には「ゲラ」と「本組」の二択を置き、初期値を「本組」として双方を同期する（[ADR 0245](adr/0245-galley-mode.md)）。切り替えでは原稿の内容と選択を保ち、モードは原稿に保存しない。ゲラでは `golem build --galley` を実行し、エディタの表示と区切りを `style.toml` の `[galley]` とゲラの対応表に合わせる。分版と本組の出力先の選択は「本組」だけに置き、「ゲラ」では「欄外赤字を含める」を既定でオフにした「ゲラ PDF」の書き出しを置く。切り替え前の画面中央の本文範囲を対応表で求め、切り替え先の対応表で該当範囲、ファイル先頭、文書先頭の順に位置を復元する。どちらの場所のボタンでも同じで、切り替え先のページを組みなおす場合も、残してあるページを出す場合も同じ位置にする。差し替えを待つあいだに利用者がスクロールしたら、差し替える時点の画面中央の本文を使う。差し替えた後のスクロールは上書きしない。待つあいだに別のシートを選んだら、そのシートの始まりを出す。失敗時はエラーと直前のモードへ戻る操作を示す。
  - 校閲と赤字（[ADR 0246](adr/0246-redline-tickets.md)）：確定した `.gm` の変更は Git の差分で追い、赤字チケットは `.golem/redlines/<redline_id>.json`（`rl-` と小文字 UUIDv7）に一件ずつ保存して `.gm` には注釈を埋め込まない。版 1 のイベント列（RFC 8785 正規化 JSON の SHA-256 をイベント ID とする `create`、`revise`、`respond`、`assign`、`apply`、`resolve`、`reject`、`reopen`、`shift`、`confirm`、`merge`）を正本とし、親を先・ID 昇順で再生して外側の欄と照合し、破損・改ざん・循環・親欠落・競合マーカーを含むチケットは隔離する。位置は原稿 SHA-256、UTF-8 バイト範囲、CST 経路、前後各 16 書記素と文脈指紋を三層アンカーで追跡し、重複一致や近似一致は `pending` として確認を待つ。提案の反映は `.golem/redlines/<redline_id>.pending.json` に変更前後を記録して原稿とチケットを原子的に更新し、再読込を確認してから一時ファイルを消す。サイドバー「校閲・赤字」は本全体と現在のファイル、未対応・確認待ち・解決済みの件数（初期表示は未対応と確認待ちの和）、起票者／対応担当者、場所順／人順を切り替え、カードと本文・プレビューを双方向に移動する。履歴欄には Git のブランチ、コミット ID、作者、日時、差分、blame を別欄に表示し、未コミット時は「未コミット」、履歴がない場合は「履歴なし」と示す。
- **待ちの印**：組版と描画の待ちが 500 ミリ秒を超えると、回る印、段の文字、経過の秒（1 秒から、端数は切り捨て）を本体に重ねて出す（[ADR 0354](adr/0354-show-waits-longer-than-500-ms.md)）。500 ミリ秒以内に終われば何も出さない。見出しには待ちを出さない。
  - 段の文字は、`build/` の順番待ちが「ほかの組版が終わるのを待っています…」、golem が「組んでいます…」、shem が「ページを描いています…」、画像の読み込みと製本 3D の用意が「読み込んでいます…」とする。
  - 本体に中身があれば、上端の中央に出す。前の組版の中身なら「前の版です。」、切り替える前の別の対象の中身なら「切り替える前の表示です。」を段の文字の前に付け、これから出すものと同じ組版（拡大縮小などの描きなおし）なら何も付けない。対象は、プロジェクト、章の組、本文かページか出力形式か、本組かゲラか、PDF 出力か出力形式の種類で見分ける。本体に中身が無いか、誤りの文だけなら、中央に出す。
  - 印は、紙面と一緒にスクロールせず、クリックとスクロールを下の紙面に通す。紙面は薄くせず、動かさない。文字は `--text` の色で出し、不透明な背景を付ける。
  - 待ちは、操作か組みなおしの要求から数え、新しい中身が画面に出たときに終わる。失敗、取り消し、何も描かずに終わったとき、対象の切り替え、タブやウィンドウを閉じたときにも終わる。入力が止まるのを待つあいだは数えない。新しい要求が前の要求に代わると、印を残して、秒を新しい要求から数えなおす。組みなおしたページが出る前に始まった描きなおしは、組みなおしの待ちに含め、ページが出ても終わっていなければ、描きなおしの始まりから数える。
  - 本文とページの別ウィンドウと、PDF ファイルのタブにも、同じ決まりで出す。別ウィンドウには、メインのウィンドウが待ちの始まり、段の変化、終わりを、経過のミリ秒とともに事象 `aleph:wait` で送り、途中で開いたウィンドウには今の待ちを送る。ウィンドウの幅に合わせた描きなおしは、そのウィンドウにだけ送る。メインのウィンドウは、読みなおしたときと閉じるときに、送った待ちをすべて終わらせる。
  - 印を置く領域は `role="status"` を持ち、印が無いあいだも残る。読み上げるのは、印が出たときと文字が変わったときだけで、秒は読み上げない。`prefers-reduced-motion: reduce` では印を回さない。
- **見開きとノド**：ページプレビューのタブと別ウィンドウ、および直接開いた PDF のプレビューでは、「単ページ」と「見開き」を切り替えられる。左綴じでは先頭を右に置き、以後は 2 ページ目を左、3 ページ目を右に置く。右綴じでは左右を反転する。最後のページに相方がない場合は、そのページの側だけを使う。ページ番号と移動の順序は PDF の物理ページの順とする。[ADR 0271](adr/0271-show-facing-pages-and-gutter-warnings.md)
  - 綴じ方向は、取得できる場合はプロジェクトの値を初期値にし、プレビュー内でも選べる。見開きとノドの注意帯は、仕上がりの紙面を描く。仕上がり表示を取得できなければ、その旨を示し、単ページの描画を使う。
  - 見開きの二つのページは、4 px をあけてノドの側に寄せる。解像度は、一つのページに使える幅から決める（下の「解像度」）。
  - 「ノドの警告」で、指定した mm 幅の注意帯を紙面の綴じ側に重ねる。要素の配置データがなければ「未検査」と示す。見開きや注意帯の操作は、原稿、プロジェクトの設定と PDF を変更しない。
- **折りの位置**：本組のページプレビューのタブは、`layout-map.json` のページに `folds`（[Golem root ADR 0797](https://github.com/tett23/golem/blob/main/docs/adr/0797-draw-fold-marks-from-panel-widths.md)）の値があれば、折りの線、仕上がりの枠、面の幅と高さを、ページの画像に重ねる（[ADR 0356](adr/0356-show-fold-positions-in-the-page-preview.md)）。
  - 折りの線は、ページの画像の端から端までの破線である。
    `folds.x` の値には縦に、`folds.y` の値には横に引く。
    ページの画像の中にある値だけを引き、仕上がりの外でも塗り足しの中なら引く。
  - 仕上がりの枠は、`trimBox` の四辺の細い実線である。
  - 幅は、`trimBox` の左端、その内側の折り、右端の、隣り合う差である。
    高さも、横の折りから同じように求める。
    縦の折りが無ければ幅を、横の折りが無ければ高さを出さない。
  - 幅と高さはミリメートルで、小数を第 2 位までに丸め、末尾の 0 を書かない。
    幅は各面の中央で枠の天のすぐ内側に、高さは各面の中央で枠の左のすぐ内側に置く。
    数字が面より広ければ、はみ出したまま出す。
  - 隣の数字と重なる数字は、左か上から順に出さない。
    画面での長さが 1 px に満たない面の数字も出さない。
    どちらも、拡大率と枠の幅が変わると決めなおす。
  - 線の位置は、ページの画像に対する割合で決めるので、拡大率によらず、画像の同じ点を指す。
  - 見出しの 2 段目の「インキ量」の左隣に、トグルボタン「折りの位置」を置く。
    表示している PDF に、折りのあるページが一つでもあるときだけ出す。
    初めはオンとし、オンとオフはタブごとにメモリの上で保つ。
    製本 3D、ゲラ、別ウィンドウのページプレビューには、ボタンも線も出さない。
  - 線と数字は画面の上だけのもので、ページの画像、PDF、分版の画像、インキ量の値を変えない。
    ポインタの操作は、下のページに渡す。
- **3D 製本プレビュー**：ページプレビューのタブと別ウィンドウでは、「製本 3D」を選び、閉じた本、開いた本、展開表紙、および平面見開きの四つの視点を切り替えられる。[ADR 0285](adr/0285-3d-book-binding-preview.md)
  - 綴じ方向はプロジェクトの値を初期値としてプレビュー内で切り替えられ、左右の反転に合わせて表1と表4、見開きの左右、およびノド注意帯の縁を反転する。
  - 本文と表紙の用紙設定（紙厚 µm、坪量とかさ、および紙白 CIE XYZ）、明示の背幅（mm）、見開きの開き角（0 度から 180 度）、および左右ノド注意帯の幅（mm）を指定でき、任意の展開表紙 PDF も選択できる。
  - 本文の厚みはページ数から切り上げた葉数と本文 1 枚の厚みの積とし、明示の背幅が未指定の場合は推定背幅として用いる。展開表紙の実寸が期待寸法（`2 × 本文幅 + 背幅`、高さは本文高さ）と異なる場合は倍率 1 を保って中心を揃え、寸法差を mm 単位で示す。本文ページの仕上がり寸法が混在する場合は該当するページ番号を示してエラーとする。
  - `shem.wasm` に `shem_open_book` または `shem_book_page_geometry` などの製本プレビュー用関数がない場合は、`shem ADR 0111` に対応した `shem.wasm` が必要である旨を示す。製本プレビューの操作は、元の本文 PDF、表紙 PDF、およびプロジェクト設定を変更しない。
- **表紙とブックカバーの仕上がり確認**：直接開いた一ページ PDF と同じディレクトリに `finishing.json` がある場合、`shem cover-preview` を用いて加工確認の操作を表示する（[ADR 0286](adr/0286-preview-cover-finishing.md)）。
  - 操作では、表示範囲（`trim` または `bleed`、既定は `trim`）、断裁と折り線ガイド（`--guides`）、および外面 PP 加工の概算表示（`--pp`）を独立して切り替えられる。状態欄には種別（本体表紙またはブックカバー）、背幅と算出モード（明示または自動）、本文と表紙の用紙、および PP 加工種別を表示し、`template` が真のときは設計用テンプレートである旨を案内する。
  - `finishing.json` は version 1 と 2 を読む（[ADR 0367](adr/0367-read-version-2-of-the-finishing-files.md)）。version 2 は、綴じ方向（`binding`）、製本の指示から求めた背幅（`spine.mode` の `production`）、切る形である型（`die`）を持つ。状態欄には、`production` の背幅を「背幅 5.2 mm（束幅 4.9 mm、補正 0.3 mm）」の形で、型を「型：角丸 5 mm（2 か所）、窓 1」の形で出し、輪郭があれば「輪郭あり」を添える。パスの形、角の名前、寸法の範囲は `shem` が調べ、その診断をそのまま出す。`shem cover-preview` に渡す引数は version 1 と同じで、型で抜いた画像を描くかどうかは `shem` に任せる。
  - 開いた PDF のファイル名が `die` の `pdf`（型の線だけの PDF）と等しいときは、加工確認の操作を表示せず、通常の PDF の表示にする。
  - `finishing.json` の検証エラーで `shem cover-preview` が非ゼロ終了したときは、画像を描けなかったことと次にできることの後に、その診断を括弧で添えて表示し、古い画像を誤認させない。使用中の `shem` が `cover-preview` に対応していないときは、`shem ADR 0112` に対応した `shem` が必要である旨を案内し、通常の `shem render` 表示へ切り替えられるようにする。`shem` が version 2 の `finishing.json` に対応していないときも、`shem ADR 0146` に対応した `shem` が必要である旨を同じ場所に案内し、同じく切り替えられるようにする。いずれの切り替えも入力 PDF と `finishing.json` を変更しない。
- **表紙とブックカバーの生成**：表紙設定 JSON ファイルまたはコマンドパレットの「表紙を生成…」から、`golem cover` を実行して本体表紙（`cover.pdf`）またはブックカバー（`jacket.pdf`）と `finishing.json` を生成できる（[ADR 0288](adr/0288-generate-covers-with-golem-cover.md)）。
  - まず `golem cover <config> --plan` を実行して種別、綴じ方向、背幅（明示、自動、または製本の指示）、および出力用紙への収まりを確認する。この段階ではプロジェクト内のどのファイルも作成または変更しない。
  - 続いて出力先ディレクトリを指定して `golem cover <config> --output <dir>` を実行し、成功した場合は生成された PDF を上記の加工確認付きプレビューで開く。非ゼロ終了した場合は Golem のエラー診断をそのまま通知し、既存の成果物を上書きせず、プレビューを開かない。
- **解像度**：設定の「ページの解像度」が空なら自動とし、画像の 1 画素が画面の 1 画素に載る dpi で描く（[ADR 0349](adr/0349-show-page-images-pixel-for-pixel.md)）。
  - 自動の dpi は、`使える幅 ÷ ページの幅（インチ）` を切り捨て、36 から 1200 のあいだに収めた値である。使える幅は、一つのページに使える画面の画素の数で、単ページでは `(中身の幅 − 36) × 拡大率 × 画面の倍率`、見開きでは `((中身の幅 − 36) × 拡大率 − 4) ÷ 2 × 画面の倍率` を切り捨てる。中身の幅が取れないとき（プレビューのタブが無いか隠れているとき）は、500 px として計算する。
  - ページの幅は、`style.toml` の `[page]` の `size`（Golem の判型の名前、`width`、または `panels` の幅の和）に、`bleed` の 2 倍を足したものとする（Golem の PDF のページは塗り足しを含む）。書かれていなければ A5 とする。仕上がりの紙面を出すときは、`bleed` を足さない幅を使い、通常の画像も同じ dpi で描く。
  - 描いた画像のいちばん広いページが、ページの幅から決まる画素の幅と 2 px 以上違えば、画像から求めた幅に置き換える。置き換えは、一つの PDF の、通常の紙面と仕上がりの紙面のそれぞれで一度だけ行う。
  - 自動の dpi が画像の dpi と違えば、小さくなったときも、PDF を組み直さず、shem で描き直す。比べるのは、中身の幅、拡大率、画面の倍率が最後に変わってから 300 ms 後、単ページ、見開き、ノドの警告、製本 3D を切り替えたとき、描き終えたときである。描き直すまでは、今の画像を伸び縮みさせて出す。タブが隠れているときと、製本 3D を出しているあいだは比べない。
  - 分版と製本 3D には、画像の dpi と、単ページで拡大率 1 のときの自動の dpi の、大きいほうを渡す。
  - 設定で dpi を決めると、いつもその dpi で描き、画像を枠の幅に伸び縮みさせる。文字がぼやけることがある。
- **ページの読み込み**：Golem の組版結果のプレビューは、見えているページの近くだけに、ページの枠を置く。枠は、画像を読む前に並べる（[ADR 0187](adr/0187-light-page-previews-and-recover-from-webview-crashes.md)、[ADR 0351](adr/0351-keep-only-nearby-page-frames-in-the-dom.md)）。プレビューの見えている領域に縦の位置で一部でも入っているページを **見える範囲** とし、見える範囲とその前後の 2 ページずつの画像を読む。横にはみ出して見えないページも、見える範囲に入れる。見える範囲からの距離（間にあるページの数）が 10 ページ以上のページは、画像の Blob の URL を手放し、枠も取り除く。見開きでは、同じ行の片方に枠があれば、もう片方の枠も置く。プレビューの高さが 0 のとき（隠れたタブ）は、最後に見えていた範囲を保つ。
  - 枠を取り除いたページの所には、範囲の前と後に一つずつ、同じ高さの空の要素を置く（[ADR 0351](adr/0351-keep-only-nearby-page-frames-in-the-dom.md)）。ページの位置と全体の高さは、すべてのページに枠を置いたときと同じで、枠の出入りでスクロールの位置は動かない。この空の要素は支援技術から隠すので、支援技術から見えるのは枠のあるページだけである。
  - 見える範囲は、スクロールの位置と、計算で求めたページの位置から決める。スクロールしたとき、プレビューの幅か高さが変わったとき、枠の大きさか並べ方が変わったとき、Aleph が位置を動かしたときに、枠と画像をその範囲に合わせる。残るページの枠は作り直さない。後から置いた枠にも、見開きの位置、ノドの帯、あふれの印、「このページを読み込めませんでした」を付ける。
  - 枠の大きさは、画像を読んでも手放しても変えない。画像を読む前に、PNG の先頭から読んだ画素の数で、ページごとに決める（[ADR 0349](adr/0349-show-page-images-pixel-for-pixel.md)）。画像の dpi が自動の dpi に等しく、その値が 36 と 1200 で止められたものでなければ、枠の幅と高さは、画像の画素の数を画面の倍率で割ったものとする。それ以外の自動の画像は、一つのページに使える幅（CSS px）に伸び縮みさせる。このとき、いちばん広いページとの幅の比と、画像の縦横の比を保つ。
  - 設定で dpi を決めたときと、画素の数を読めない画像が一枚でもあるときは、どの枠も、幅を中身の幅に拡大率を掛けたもの、縦横の比をページの幅と高さ（`style.toml` の `[page]` の `size` の名前か `width` と `height` に、`bleed` の 2 倍を足したもの。書かれていなければ A5）の比とする。
  - ページを出す領域には、縦のスクロールバーの場所をいつも取る。描き直しでスクロールバーが出入りし、中身の幅が変わるのを防ぐためである。
  - 新しい版のページは、見える範囲の画像の取得とデコードが揃った時点で差し替え、範囲の外のページは差し替えた後に読む。このときの見える範囲は、前の版の表示で見えていたページとし、前の表示が無いときは、プレビューの大きさと枠の大きさから求めた、先頭に見えるページとする。
  - 差し替えた後に範囲の外のページの画像を読めなかったときは、そのページの枠に「このページを読み込めませんでした」と出し、ほかのページは表示したままにする。このときは更新の失敗を知らせない。見える範囲の画像を読めなかったときは、下の「更新後の位置」のとおり、表示中の内容を置き換えずに失敗を知らせる。
- **Emet、マニフェスト、スタイルの変更**。プロジェクト内の `.emet`（`build/` を除く）と、プロジェクト直下の `manifest.toml`、`style.toml` は、保存した内容が変わるとプレビューを組み直す。ファイルの変更の見張りでも検知し、開いていないファイルや、`.emet` と `style.toml` の追加と削除も対象にする。同じ書き込みに対する通知はまとめる。組み直しは変更があったプロジェクトに限る。プロジェクトの中のプロジェクトの `.emet` は、外側のプロジェクトも読めるので、外側も組み直す（[ADR 0355](adr/0355-preview-the-projects-inside-a-book.md)）。 [ADR 0113](adr/0113-refresh-previews-on-project-input-changes.md)
  - 本文は、対象のプロジェクトに開いている `.gm` があれば組み直す。開いていなければ、次に本文を表示するときに組む。章の登録をマニフェストから外すと、そのシートの本文から記号を取り除いた表示に戻る。
  - ページは、「保存したらページを組みなおす」がオンで、対象プロジェクトに前のページの結果があるか、最初のページの組版中か、`.gm` を開いていて、ページのモードのプレビューのタブがそのプロジェクトのページを表示しているときに組み直す（[ADR 0355](adr/0355-preview-the-projects-inside-a-book.md)）。明示保存では最終保存後すぐに組版を要求する。自動保存と外部変更では、対象プロジェクトで最後に編集してから 5 秒が経過するまで着手を待つ。章の順序、組み方向、自動解像度は、新しい PDF を作ったときの設定から求める。
- **拡大縮小**：見出しのボタン、ピンチ、⌘ を押しながらのスクロールで、30% から 400% まで変える。100% はプレビューのタブの中身の幅とする。拡大率は見る人ごとに覚える。
- **Markdown**：自前の読み方（見出し、段落、強制改行、箇条書きと番号付きリストの入れ子、引用、コードブロック、表、区切り線、強調、斜体、インラインのコード、リンク、画像と、GFM の取り消し線、タスクリスト、自動リンク、表の列の揃え）で HTML にする（[Markdown の改行と GFM](#markdown-の改行と-gfm)）。HTML のタグは文字として出す。リンクは、Golem の HTML の検査と同じ規則で、`#…`、相対のパス、`http`、`https` だけを残し、ほかは `#` にする（[ADR 0208](adr/0208-close-html-injection-gaps-from-the-2026-12-07-audit.md)）。画像は、シートのフォルダからの相対のパスで、ワークスペースの中にあるものだけを読む。`http`、`https` などの外部の画像は読み込まず、代替テキストと URL を文字で出す（[ADR 0047](adr/0047-no-remote-images-in-previews.md)）。
- **SVG** は画像として出し、スクリプトは動かさない。**Mermaid** は Mermaid で描き、描いた図から外部の画像を取り除く。`image` と `img` の `href`、`xlink:href`、`src` をすべて見て、引用符の有無によらず、一つでも外部を指せばその要素を除く（[ADR 0208](adr/0208-close-html-injection-gaps-from-the-2026-12-07-audit.md)）。誤りは文言で出す。
- **本文でのシートへの移動**。本文を初めて表示したとき、映すシートが変わったとき、ページから本文に戻ったときは、そのシートの先頭へ移る。章をまとめて開いたときは、ファイルのパスで区画を照合し、横書きでは区画の上端、縦書きでは右端を表示する。Markdown のように一つのシートを描く場合も先頭へ移る。本文の別ウィンドウも、映すシートに従う。[ADR 0238](adr/0238-scroll-preview-to-the-selected-source-file.md)
  描画を待つ場合は、ファイル、モード、描画世代が一致する最新の移動を一度だけ適用する。待つあいだに利用者がスクロールすると移動を取り消す。同じシートの再描画では、下の「更新後の位置」のとおり読みかけの位置を保つ。
- **ページでのシートへの移動と原稿との往復**。ページのモードでも、初めて表示したとき、映すシートが変わったとき、本文からページに切り替えたときに、そのシートの最初の本文行を見える範囲に入れる。章がページの途中から始まるときも、その行へ移る。位置は、同じ組版で Golem が PDF の隣に書く `layout-map.json`（[Golem root ADR 0663](https://github.com/tett23/golem/blob/1bb7a04519f4524a16e114efef664ec8fca34b9b/docs/adr/0663-layout-source-map.md)）から求め、その表の `pdfSha256` が表示中の PDF の SHA-256 と一致するときだけ使う。表がない、または合わないときは、同じ表示対象なら読みかけの位置を保ち、新しい表示対象なら読み始めを表示する。[ADR 0238](adr/0238-scroll-preview-to-the-selected-source-file.md)
  ページ上の位置と原稿の位置の変換には、[shem ADR 0088](https://github.com/tett23/shem/blob/3581c752d5dbf6338acba02c06ec6a2dcaef482e/docs/adr/0088-page-coordinate-map.md) の初期変換行列を使う。`shem render` はこの行列を出力しないので、Aleph は表のページの MediaBox（仕上がり表示では TrimBox）と描画に使った dpi から、同じ手順で回転 0 度の行列を作る。表の矩形は四隅の各整数を 65536 で割って行列で写し、画像の実寸と表示寸法の比を一度だけ掛ける。逆向きは、クリック位置から画像の表示原点を引き、表示寸法の比と行列を逆にたどった PDF 座標を 65536 倍して、丸めずに表の矩形（左と下を含み、右と上を含まない）と比べる。
  コマンド「ページへ」は、編集中の `.gm` のキャレットを含む文字をページの見える位置に送る。本文、ルビ、再掲の順に、同じ順位なら表示中のページ、次に id の小さいものを選び、ファイルの末尾では直前の文字の終端も使う。ページの上で ⌥ を押しながらクリックするか、ページをクリックしたあとにコマンド「原稿へ」を使うと、その位置の文字の原稿を開いて選ぶ。重なる文字では面積の小さい順、次に id 順で選び、合字では構成する文字の範囲全体を選ぶ。由来が複数あれば候補をメニューで示す。余白、ノンブルなどの生成物、表のないページでは移動しない。表がないか、原稿が組んだときから変わっていれば（表の `manuscript:` の SHA-256 と編集中の本文の SHA-256 が違えば）、理由を知らせて移動しない。
  コマンド「原稿とページを自動で追従」をオンにすると（既定はオフ）、キャレットが動いて 150 ms 止まるたびにページを送り、ページのクリックで原稿へ移る。移動の要求には描画世代と単調に増える通番を付け、最新の通番で表示中の世代のものだけを適用する。一つの移動で起きた反対側の選択やスクロールは送り返さない。
  対応表は、Rust がメインスレッドの外で PDF の隣の `layout-map.json` を読み、検査し、PDF の SHA-256 と照らして、詰めた形で持つ（[ADR 0352](adr/0352-read-the-layout-map-outside-the-webview.md)）。
    - 画面が `layout_map_open` で受け取るのは、表の番号と、文字の配置（run）を除いた小さい表である。小さい表には、段ごとの最初の run の由来のファイル、ファイルごとの最初の本文の run、文書の最初の run も入る。シートの先頭への移動、区切りの印、インキ量の位置、折りの位置は、これだけで求める。
    - ページの `folds` は、整数の配列 `x` と `y` を持つ表のときだけ使う。
      ほかの形なら、`folds` だけを無いものとし、表のほかの部分は使う（[ADR 0356](adr/0356-show-fold-positions-in-the-page-preview.md)）。
    - ほかの run は、番号を付けて問い合わせる。`layout_map_page` は一つのページの run、`layout_map_touching` は原稿のバイトの範囲に重なるか接する run、`layout_map_columns` は段ごとの本文の始まりと別ファイルの名前を返す。
    - 答えが届くまで画面も選択も動かさない。待つあいだに、表示中の版が変わるか、次の移動が始まったら、その答えを捨てる。新しい版の表に替わってからページの画像が差し替わるまでは、クリックと「ページへ」で動かさない。
    - ゲラと本組の切り替えは、答えを待たずに組み始め、新しいページに差し替える前に答えを揃える。
    - 表は、プロジェクトとモード（ゲラか本組）の組ごとに、最後に成功した組版のものを一つだけ持つ。シートを閉じても手放さず、次の組版が成功したら `layout_map_close` で前の表を手放す。使わなかった表はすぐに手放し、メインのウィンドウの画面を読み込むときは、そのウィンドウの表をすべて手放す。
    - 五つの命令はメインのウィンドウだけに許し、番号は、それを開いたウィンドウからだけ受け付ける。表が壊れているとき、32 ビットに収まらない数があるとき、PDF と合わないときは、表がないものとして扱う。
  この機能には、[Golem root ADR 0663](https://github.com/tett23/golem/blob/1bb7a04519f4524a16e114efef664ec8fca34b9b/docs/adr/0663-layout-source-map.md) の `--source-map` を持つ Golem が要る。2026-12-15 の時点で、この ADR を含む Golem のリリースはまだない（最新は v0.1.0-rc4）。shem は描画の行列を出す必要がないので、shem の新しいリリースは要らない。同梱の Golem では表が出ないので、移動しないことと、その理由を知らせることだけが働く。ページの別ウィンドウは、まだ表に従って移動しない。
- **更新後の位置**：プレビューのタブと別ウィンドウの本文およびページでは、同じ対象の更新後に置き換え直前のスクロール位置を復元する。
  対象はワークスペース、プロジェクト、シートの順序付きパス一覧、表示モード、組み方向で照合する。本文は表示するシート、ページはプロジェクトの章を使う。内容の版と拡大率は照合に使わない。
  位置は読み始めからの水平と垂直の距離を CSS px で記録する。縦書きの本文では右端から左への距離を使う。更新で内容が短くなったときは、新しい末端までに制限する。
  ページの枠の大きさが変わるときは、距離の代わりに、いちばん上に見えているページと、その中の位置の割合を保つ（[ADR 0349](adr/0349-show-page-images-pixel-for-pixel.md)）。戻す位置は、枠の無いページにも、計算で求める（[ADR 0351](adr/0351-keep-only-nearby-page-frames-in-the-dom.md)）。
  画像を取得してデコードしてから内容を置き換え、フォントが読み込まれたあとに位置を再確認する。ページでは、上の「ページの読み込み」のとおり、取得とデコードを待つのは見える範囲の画像だけとする（[ADR 0187](adr/0187-light-page-previews-and-recover-from-webview-crashes.md)）。置き換え後に利用者がスクロールした場合は、その位置を使う。
  対象が変わったときは、本文でのシートへの移動があればその位置へ、なければ新しい対象の読み始めへ移る。古い世代の結果は無視し、閉じた表示先は更新しない。
  組版や画像の取得に失敗した場合は、内容と位置を保って失敗を知らせる。まだ表示に成功していない場合はエラーを本文の位置に出す。表示されたエラーの文字はドラッグで選び、⌘C でコピーできる（[ADR 0097](adr/0097-restore-preview-scroll-on-refresh.md)、[ADR 0115](adr/0115-isolate-tabs-and-authorize-ipc.md)）。
- **PDF** と **画像** はエディタの代わりに出す。PDF は shem で描き、描けないときは「既定の PDF アプリで開く」ボタンを出す。解像度と描き直しは、上の「解像度」と同じ決まりで、拡大率は 1 とする。ページの幅は、最初の描画だけ 8.27 インチ（A4）とみなし、違えば画像から求めた幅で描き直す（[ADR 0349](adr/0349-show-page-images-pixel-for-pixel.md)）。PDF のページや画像がタブの高さを超えるときは、タブ内を縦にスクロールして下まで読める。
  直接開いた通常の PDF は、先頭の 4 ページを先に描いて表示し、続けて同じ出力先に全ページを描く。先頭の描画に失敗した場合も全ページの描画に進む。全ページを表示に入れるときは、見えていたページの位置を保つ。
  画面は各 PNG の寸法でページ枠を作り、見えているページとその前後 2 ページの画像を読む。見える範囲から 10 ページ以上離れた画像は手放す。[ADR 0274](adr/0274-draw-direct-pdfs-first-pages-first-and-read-them-in-view.md)
  「本文を読む」は、現在の 1 ページから shem で抽出した本文に切り替える。可視の本文は選択でき、前後のページへ移動できる。画像に戻ると同じページ付近を表示する。抽出したテキストの表示には、読み順と図の説明を保証しないことを示す。本文が空、抽出が失敗、または出力が上限を超えたときは、理由と「既定の PDF アプリで開く」ボタンを出す。
  先頭の 4 ページだけが描けているあいだは、その範囲で本文のページを移動できる。全ページ数が判明したら上限を更新する。本文の要求は 1 ページずつ実行し、前のページの要求を止めてから次を読む。古い要求の結果は捨てる。両テーマのページ番号は背景と 4.5:1 以上のコントラストを保つ。表示操作や画像の差し替えのあとも、操作中のフォーカスは同じ操作に保つ。[ADR 0358](adr/0358-make-direct-pdf-preview-readable-and-keep-focus.md)
- **本文のコピー**。プレビューのタブと別ウィンドウで、本文の文字を範囲選択して ⌘C でコピーできる。見出しの「本文をコピー」は、表示中の章や Markdown の本文を、画面外の段落も含めて順にコピーする。章の間に空行を入れ、閉じた折りたたみは見出しだけを含める。更新中や失敗後に前の本文が残っている場合は、その本文を使う。本文が空ならボタンは無効になる。 [ADR 0114](adr/0114-copy-problems-previews-and-assistant-responses.md)
- **別ウィンドウ**：本文とページの見出しのボタンで、別のウィンドウに出す。ページのウィンドウは、出したときに「表示するもの」で表示していたプロジェクトを出し続ける（[ADR 0355](adr/0355-preview-the-projects-inside-a-book.md)）。メインのウィンドウが組んだ結果をイベントで送る。ページのウィンドウは、自分の幅、拡大率、見開きかどうかに合う dpi が、受けた画像の dpi と違えば、描き直しを頼む。メインのウィンドウは、その画像をウィンドウごとのフォルダに描き、頼んだウィンドウだけに送る。同じ組版のあいだは、タブと別ウィンドウの一方の幅が変わっても、もう一方の画像は替わらない（[ADR 0349](adr/0349-show-page-images-pixel-for-pixel.md)）。本文のウィンドウは、受けた HTML を入れる前に検査し直す（[ADR 0208](adr/0208-close-html-injection-gaps-from-the-2026-12-07-audit.md)）。残すのは、Golem の HTML の検査が残す要素と属性だけである。`src` 属性はどの要素からも除き、画像は、そのウィンドウのワークスペースの下か、本文のプレビューの置き場の下を指す `data-src` だけを読む。置き場は、HTML を送ったウィンドウからではなく、Rust の `page_preview_dir` から受け取る（[ADR 0377](adr/0377-keep-previews-out-of-the-build-folder.md)）。ほかの画像は代替テキストにする。

### 出力形式のプレビュー

プレビューのタブの見出しに「出力形式」を置き、PDF/X-4、PDF/A-2a、PDF/UA-1、PDF 1.7、EPUB 2.0.1、EPUB 3、EPUB 3.3、PPTX、Markdown の九つの形式を切り替えて実際の出力を確認できる（[ADR 0259](adr/0259-publication-output-previews.md)）。

- **形式と対応状況**：生成器または表示部が未対応の形式も一覧に残し、「この Golem では出力できません」と「この Aleph では表示できません」を区別して表示する。未対応のターゲット名を推測して CLI に渡さない。選択だけでマニフェスト、スタイル、配布用の出力設定は変更しない。
- **対応ターゲットの一覧**：生成器が作れる形式は、`golem build --list-targets --format json` の答えで決める（[ADR 0324](adr/0324-list-golem-targets-without-parsing-build-help.md)、[tett23/golem ADR 0774](https://github.com/tett23/golem/blob/main/docs/adr/0774-list-build-targets-as-json.md)）。ヘルプの文は読まない。答えは、終了コードが 0 で、`version` が 1 の JSON のときだけ使い、知らない項目とターゲットの名前は無視する。この呼び出しは出力を作らないので、フォントの検査を通さない。得た一覧は、Golem のバイナリの設定が変わるまで使う。
- **一覧を得られないとき**：どの形式にも「この Golem では出力できません」を出さず、開いた「出力情報」に、Golem の版と、一覧を得られなかった理由と、次にすることを出す（[ADR 0324](adr/0324-list-golem-targets-without-parsing-build-help.md)）。版も得られないときは「版を得られません」と出す。得られなかった結果は残さず、「更新」を押すか形式を選びなおすと、Golem にもう一度尋ねる。
- **置き場とフォントの検査**：出力は、Rust のコマンド `build_output_preview` が作る。画面が渡すのは、プロジェクト、ターゲット（`pdf`、`pdf-screen`、`epub`、`markdown`）、プロファイル（`dev`、`prod`）だけで、置き場は渡さない。ほかの値では Golem を起動しない。プロジェクトは、画面から書ける範囲になければならない。通常のビルドと同じフォントの検査、個別許可の確かめなおし、完了の知らせとファイルの照合を通してから、アプリのキャッシュの `publication-preview/<プロジェクトの正規のパスの SHA-256>/<ターゲット>/` の前の結果と入れ替える。プロジェクトの `build/` は、成功しても失敗しても変えない。同じ `pdf` から作る PDF/X-4、PDF/A-2a、PDF/UA-1 は、置き場も同じである。「出力情報」の「出力先」に置き場を出す。[ADR 0330](adr/0330-build-output-previews-in-a-folder-rust-chooses.md)
- **ビルドの失敗と拒否**：Golem が失敗したときと、フォントの検査などで拒まれたときは、「更新失敗」と理由を出し、置き場の前の結果を残す。フォントの検査による拒否では「出力フォントを確認…」も出す。[ADR 0330](adr/0330-build-output-previews-in-a-folder-rust-chooses.md)
- **取得と更新**：保存済みの入力から出力を作り、選択中の形式、対象ファイル、ビルドのプロファイル、現在位置、更新状態を常に表示する。未保存の変更があるときは「保存前の変更があります」と「保存して更新」を出す。ビルド結果の「プレビューで開く」から開いた出力は再ビルドせずに読み、保存後は「以前の出力」と表示する。更新失敗時は同じ形式の直前の成功結果に限り「更新失敗・以前の出力」として残し、別形式の結果を流用しない。要求の世代、形式、プロジェクト、出力先の識別子が一致する応答だけを表示する。プレビューに描けるのは、最後に始めた描画だけとする。別の本や別の表示へ変えた後は、前の本や前の形式の結果を、後から届いても描かない。始まっていないビルドは始めない。走っているビルドは止めず、その結果は、画面に出さずに本ごとの状態に記録する。別の本に変えると、前の本の中身をすぐに消し、答えが出るまで本体を空にする。同じ本を描きなおすときは、答えが出るまで前の中身を残す。「保存して更新」は、保存が終わった時点の映すタブの本を描く（[ADR 0343](adr/0343-let-only-the-latest-draw-write-the-preview.md)）。出力とその描画を待つあいだは、「シートのプレビュー」の節の待ちの印を本体に出す（[ADR 0354](adr/0354-show-waits-longer-than-500-ms.md)）。
- **PDF の確認と検査**：「出力情報」で Golem の版、出力の SHA-256、規格ごとの宣言（「宣言あり／なし／取得不能」）と検査結果（「未検査／検査通過／不適合／判定不能」）を分けて確認できる。検査通過は同一出力ハッシュ、対象規格、検査条件かつ完全な検査範囲の一致に限り、宣言だけや部分検査では検査通過にしない。PDF/UA-1 では `StructTreeRoot` の構造を読み、取得できない場合は理由を示して画面座標から推定しない。
- **EPUB、PPTX、Markdown**：EPUB 3.0 互換と 3.3 は出力ハッシュに結び付いた生成記録で区別し、記録がない場合は「EPUB 3・詳細版不明」と表示する。PPTX は Rust 側で `ppt/presentation.xml` の定義順にスライドと寸法を読み、Canvas に描く。Markdown は「原文」「表示」「左右に並べる」を切り替える（次の項目）。全形式で外部資源の自動取得や埋め込みコードの実行を行わず、EPUB と PPTX のアーカイブには入力 1 GiB、16,384 項目、一項目 256 MiB、展開合計 2 GiB の上限とパス正規化検査を適用する。
- **Markdown の「表示」**：golem が書いた `.md` を、シートのプレビューと同じ GFM の読み方で描く（[ADR 0347](adr/0347-draw-the-markdown-output-instead-of-its-source.md)）。
  - シートのプレビューが読まないもののうち、次のものも読む：`ruby`、`rt`、`rp`、`span`、`br` のタグ、脚注の参照と定義、文字参照（`&amp;`、`&lt;`、`&gt;`、`&quot;` と、10 進の `&#…;`）、行先の `<…>`、行先と代替テキストの中の `\` のエスケープ。脚注の参照は、同じ「表示」の中の定義へのリンクにし、定義はファイルの中の位置に置く。定義の無い参照は文字で出す。
  - ほかのタグ、エスケープした記号、コードの中のタグ、Wiki リンクとシートの埋め込みの記法、数式は、文字のまま出す。設定の「Markdown の改行」は見ず、行末の `\` か空白 2 つだけを改行にする。
  - できた HTML は、決めた要素と属性だけを残す無害化を通してから画面に入れる。
  - 画像は、出力の全体のフォルダの下にあるものだけを読み、範囲の外と外部の画像は代替テキストを出す。出力の全体のフォルダは、プロジェクトに追従する表示ではビルドの置き場、固定ビルドではパスの中の `build/markdown`（無ければ `.md` のフォルダ）である。画像が一つでも読めないときは、「表示」に理由を出し、「原文」は残す。
  - 「原文」と「表示」は一度に作り、切り替えでは片方を隠すだけにする。切り替えは、ビルドもファイルの読み直しも始めない。

### ページの分版

ページのモードの見出しの「分版」は、組んだ PDF のページを版に分け、版と印刷条件を選んで確かめる画面を、プレビューのタブに重ねて出す（[ADR 0243](adr/0243-soft-proof-controls.md)）。
全ページを縦に一列で並べ、普通のスクロールでめくる（[ADR 0379](adr/0379-scroll-through-the-separated-pages.md)）。
分版と、その合成の確定の画素は、shem の WebAssembly のモジュール `shem.wasm` が作る（[tett23/shem ADR 0086](https://github.com/tett23/shem/blob/main/docs/adr/0086-webgl2-separation-preview-and-soft-proof.md)）。
この機能には、[tett23/shem ADR 0086](https://github.com/tett23/shem/blob/main/docs/adr/0086-webgl2-separation-preview-and-soft-proof.md) の API を持つ shem.wasm が要る。
その API を初めて含む shem のリリースは v0.1.0-rc13 で、そのリリースは shem.wasm を資産に持つ。
Aleph が同梱する shem（`tools.versions`）は v0.1.0-rc15 で、`scripts/bundle-tools.sh` はリリースの shem.wasm を shem のバイナリと同じフォルダーに置く。
そのため、同梱のままで「分版」と、その打ち切りを使える。
使っている shem.wasm にその API が無いときは、「分版」を押すと、何が起きたかと次に何をすればよいかを示す文（[ADR 0189](adr/0189-say-what-to-do-next-in-error-messages.md)）と「通常表示に戻る」だけを出す。

shem.wasm は Rust の側が読む。
環境変数 `ALEPH_SHEM_WASM` が指すファイル、使っている shem のバイナリと同じフォルダーの `shem.wasm` の順に探し、WebAssembly でないものは読まない。
画面は、読んだモジュールに分版の関数（`shem_proof_prepare`、`shem_proof_render`、`shem_proof_plane_ptr` など）がそろっているかを確かめ、足りなければ同じ文に足りない関数の名前を添える。
`shem_proof_has_media_white` と `shem_proof_render_paper_xyz` は任意の拡張関数として検出し、無い古い `shem.wasm` でも分版プレビューは起動できるが、明示の紙白指定を無効化して `shem ADR 0110` に対応した `shem.wasm` が必要である旨を出す（[ADR 0284](adr/0284-preview-paper-color-and-thickness.md)）。

shem.wasm の読み込み、分版、確定の画素の計算は、「分版」の専用の Worker で行い、画面のスレッドを止めない（[ADR 0325](adr/0325-keep-the-webview-alive-when-separating-a-large-pdf.md)）。
そのため、大きな PDF の分版が数分かかっても、WebView の心拍は続き、止まった WebView として読み直されない。
Worker に頼んで答えを待つのは一つまでとし、次に頼むことは、答えが届くたびに、最後にスクロールが止まったときに見えていたページ（以下「見えているページ」）と、そのときの設定から決める。
走っている分版は、使わないと決まったら途中で打ち切り、読み込んだ PDF を残したまま次のページへ移る。

- **ページの大きさ**：ページの幅は、版を出す領域の幅に合わせる。⌘ とホイール、ピンチで 100〜400 % に拡大できる。初めの倍率は、ページのプレビューの倍率を 100 % 以上に切り上げたものとする。画像の 1 画素が画面の 1 画素以上の大きさになる倍率では、補間せずに出す。
- **見ていた場所**：ページのプレビューの中央にあったページの、同じ高さの所から始める。「通常表示に戻る」を押すと、分版の画面で中央にあった所へプレビューを動かす。分版の画面でスクロールしていなければ、動かさない。
- **分版するページ**：スクロールが 150 ms 止まったら、見えているページを、中央に近い順に 1 ページずつ分版して確定する。済んだら、スクロールの向きの次のページ、反対側の隣のページの順に先読みする。結果は、見えているページとその前後の 1 ページずつのものだけを持つ。ページの枠は、見えているページとその前後の 2 ページずつだけを DOM に置く。
- **打ち切り**：走っている計算のページが、見えているページとその隣のどれでもなくなったとき、そのページが見えておらず、見えているページに分版を待つものがあるとき、印刷条件が変わったとき、前に閉じた画面が残した計算を引き継がないときは、計算を打ち切る。まだ送っていない依頼は送らない。PDF を開く処理と PNG にする処理は、終わってから止まる。画面は計算の鍵をコマンド `proof_stop` で渡し、Worker は shem.wasm が `shem.stop`（[tett23/shem ADR 0152](https://github.com/tett23/shem/blob/main/docs/adr/0152-stop-a-running-separation-from-the-host.md)）を呼んだときに `proof-stop:` の URL を同期で読んで、鍵が渡されたかを知る。読む間隔は 100 ms 以上で、読むのにかかった時間の 20 倍以上とする。アプリは鍵を 64 個まで覚える。`shem.stop` を呼ばない shem.wasm では、計算が終わってから結果を捨てる。
- **確定の順**：設定を変えると、持っているページをすべて概算で描き直し、Worker が持つページが見えていればそのページ、次に中央のページを確定する。ほかのページは、中央に来るまで「概算」のままとする。概算を描けない環境では、見えているページをすべて確定する。
- **設定**：版の選択、紙白と用紙色、黒インキ、表示色空間、総インキ量の上限、加工面は、ページをめくっても保つ。版の選択は版の名前のバイト列で覚えるので、単独表示した版が無いページは紙だけになる。
- **左の欄**：版の一覧、状態、PNG の保存、高さの 3D は、中央のページのものとし、「版」の見出しにページ番号を出す。中央のページの分版が済むまでは、その前に出していた版の一覧を残す。「指した画素」には、指したページの版の濃度を出す。

- **待つ間の表示**：shem.wasm と PDF を読む間は「分版を準備しています…」を出す。分版が済んでいないページには、組んだページの画像を薄く出し、待ちが 500 ms を超えたら、その上に、分版しているページでは「分版しています…（12 秒）。大きな PDF では数分かかることがあります」のように頼んでからの秒数を 1 秒ごとに改めて出し、順番を待つページでは「分版を待っています…」を出す。初めてのページの分版が済むまでは、左の欄に待ちの文と「通常表示に戻る」だけを出す。その後は、分版の間も設定を変えられる。保存は、中央のページが確定しているときだけ有効にする。
- **閉じる操作**：「通常表示に戻る」は、分版の途中でもすぐに画面を閉じる。Worker は、計算していなければすぐに終わらせ、計算していれば答えが届いてから終わらせる。「分版」の画面と Worker は、一つのウィンドウで同時に一つまでとする。残っている Worker と PDF と shem.wasm の中身（SHA-256）が同じ「分版」を開くと、その Worker を引き継ぎ、走っている分版が同じページと印刷条件ならその結果と秒数を使う。中身が違うときは、前の計算を打ち切って「前の分版の計算が終わるのを待っています…（12 秒）。終わると、この PDF の分版を始めます」を出し、前の答えが届いてから新しい Worker で始める。
- **止まったとき**：Worker を読み込めないときと、計算が途中で止まったときは、「分版の処理が途中で止まったため、分版を表示できません。「通常表示に戻る」を押してから、もう一度「分版」を押してください（<理由>）」と「通常表示に戻る」を出す。
- **初めの表示**：全版を表示し、表示色空間は sRGB、紙白と黒インキはオフとする。ページは、ページのプレビューと同じ dpi で分版する。
- **印刷条件**：初めは PDF の出力インテントを使う。「印刷条件を選ぶ」で選んだファイルは Rust が読み、CMYK の出力用 ICC プロファイル（見出しの `acsp`、`prtr`、`CMYK` と長さ）であることを確かめてから、PDF とともに shem に渡す。選択元（PDF の出力インテントか選んだファイル）、プロファイルの名前（選んだファイルの `desc` タグの名前。出力インテントのプロファイルの名前は shem から受け取らないので、そのことを出す）、shem が返すプロファイルの SHA-256 を出す。分版できないページには、shem の理由を添えた文を出し、中央のページなら左の欄にも「印刷条件を選ぶ」とともに出す。そのページは、印刷条件を選ぶまで頼み直さない。
- **用紙設定**：用紙名、出力 ICC、紙白の指定方法（出力 ICC の媒体白点 `wtpt`、または CIE XYZ (D50) の明示色）、および紙厚の条件（実測または製品仕様の紙厚 µm、坪量 g/m²、かさ cm³/g、連量 kg と原紙寸法 mm）を入力できる（[ADR 0284](adr/0284-preview-paper-color-and-thickness.md)）。連量と原紙寸法からは `連量 ÷ 原紙1枚の面積` で坪量へ換算する。紙厚は実測値または製品仕様値を優先し、無ければ坪量とかさの積（かさ未指定時は仮のかさ 1.0 cm³/g）で推定し、結果と由来を表示して製本プレビューへ渡せる形にする。非有限値および 0 以下の寸法、坪量、かさ、連量、紙白 XYZ 成分は入力エラーとして拒み、前回の有効値を保つ。
- **版の一覧**：shem が返す順（C、M、Y、K、特色を PDF の名前のバイト順）に一版を一行で並べ、表示の切り替え、「単独」、「全版を表示」を置く。同じ表示色の特色も名前ごとに一行とし、名前の詳細に、空白を `␠` で示した名前とバイト列を出す。DIC と PANTONE で始まる名前には、公式の色票と照合していないことを添える。プロセスの版のほかは、PDF の隣の `plates.json`（Golem の版の定義）から用途を読み、特色と白インクには近似表示であることを、加工版には加工の用途を示す。`plates.json` の `pdfSha256` が PDF と合わなければ用途を読まず、その旨を出す。版を隠しても、ノックアウトで抜いた穴は埋めない（shem が分版の段階で解く）。
  - `plates.json` は version 1 と 2 を読む（[ADR 0367](adr/0367-read-version-2-of-the-finishing-files.md)）。version 2 の用途は、version 1 の 9 種（`spot`、`white`、`varnish`、`op-varnish`、`high-uv`、`emboss`、`pseudo-emboss`、`foil`、`height`）に、`deboss`（デボス）と、刷らない線の `cut`（切る線）、`crease`（折り筋）、`perforate`（ミシン目）を足した 13 種である。
  - version 2 の版の `material` が文字列なら、名前の詳細に「材料：ツヤ消し金 No.8」の形で、解釈せずそのまま出す。
  - その version に無い用途の版は、「用途不明（laser）」の形で元の文字列を示し、Aleph を新しくする案内を出す。ほかの版の用途はそのまま使う。`plates.json` に載っていない版は特色として扱う。
  - `version` が 3 以上の整数なら Aleph を新しくする案内を、ほかの形の違いなら PDF を組みなおす案内を出し、どちらでも用途を読まない。
- **紙白と黒インキ**：紙白をオンにすると黒インキをオンに固定し、紙白をオフにすると、紙白をオンにする前の黒インキの選択に戻す。白インクの版を隠しても、紙白の設定は変えない。画面と PNG 書き出しの状態には、現在の紙白が「出力 ICC 由来」「明示色（近似）」「未指定」「無効」のいずれであるかを示す。出力 ICC が有効であっても `shem_proof_has_media_white` が偽を返し、かつ明示色も指定されていない場合は、紙白なしのモードで描画して「未指定」と表示する。明示色が指定された場合は、`shem_proof_render_paper_xyz` と WebGL2 近似表示に同じ補正を反映する。
- **表示色空間**：sRGB と Display P3 を選べる。画面が P3 の色域を持たないか、描画に P3 を使えないときは、Display P3 を選べなくし、理由を出す。
- **指した画素**：版の上を指すと、C、M、Y、K とその合計の濃度、特色と加工版の濃度を分けて出す。用途を知らない版の濃度は、「用途不明」と版の名前を添えた別の行に出す（[ADR 0367](adr/0367-read-version-2-of-the-finishing-files.md)）。
- **総インキ量**：利用者が 0 から 400 % の上限（小数は四桁まで）を書くと、C、M、Y、K の整数値の和を 100 倍した値が、上限に 65535 を掛けた値を超える画素に赤い斜線を重ねる。上限が無ければ、濃度だけを出す。版の表示の切り替えは、警告に影響しない。shem は印刷条件の上限値を返さないので、上限には利用者の値だけを使う。
- **加工面**：「加工面を表示」をオンにすると、`plates.json` の高さ版を `maxUm` で実寸の高さにし、dpi から求めた画素の間隔で中央差分（端では片側差分、一画素の向きでは 0）を取って、法線 `normalize(−∂h/∂x, −∂h/∂y, 1)` を求める。ニス版（`varnish`、`op-varnish`、`high-uv`）の上では、光源と視線の中間のベクトルと法線との内積の正の部分を 32 乗し、ニスの濃度に比例させて光沢を重ねる。ニスの無い高さ版の斜面には、平らな面と比べた陰影を重ねる。光源の方位と高さは動かせる。加工面は目安の表示であり、保存する PNG、分版、警告には含めない。HeightMap と最大高さ（`maxUm`）があるときは「高さを 3D で見る」を有効にし、WebGL2 で用紙実寸の格子頂点を `maxUm × 濃度 / 65535` µm 持ち上げて選択中の版の合成画像を貼る（[ADR 0259](adr/0259-publication-output-previews.md)）。3D は開いている間だけページの代わりに表示し、版の表示を変えると貼る画像も変わる。印刷条件を変えると閉じる。初期倍率は等倍とし、強調倍率や視点の回転は入稿データ、総インキ量、校正画像に反映しない。
- **概算と確定**：分版は、PDF の SHA-256、ページ、dpi、印刷条件ごとに作る。版の表示、紙白、用紙色、黒インキ、表示色空間を変えると、持っている版から概算を描き直し、表示の世代を進める。Worker が別のページを持っているときは、確定のために中央のページを分版し直す。変えるとすぐ、shem の LUT と版を WebGL2 に渡した概算を描いて「概算」と出し、続いて shem に同じ設定の合成を頼み、その世代の画素を受け取ったら「確定」と出す。古い世代の画素は捨てる。WebGL2 の描画が途切れたら、確定の表示を外して描き直す。WebGL2 を使えないときは概算を描かず、その旨を出して確定を待つ。
- **保存**：「PNG を保存」は、今の世代が確定したときだけ使える。shem がその世代に作った PNG のバイト列を、利用者が選んだ場所に書く。

### ポインタの下のインキ量

本組のページのプレビューは、ページを見たまま、ポインタの下の画素の版ごとのインキ量を浮き札で出せる（[ADR 0323](adr/0323-show-ink-coverage-under-the-pointer-in-the-page-preview.md)）。
K の一版だけで刷られるかは、利用者が浮き札の数値を読んで確かめる。
分版の費用がかかるので、この機能は見出しのボタンを押したときだけ動く。

- **ボタン**：本組のときだけ、見出しの 2 段目の「分版」の左隣にトグルボタン「インキ量」を置く。オンとオフは `aria-pressed` で示し、初めはオフとする。製本 3D のときはボタンを無効にし、title で単ページか見開きへの切り替えを案内する。ゲラ、本文と出力形式のプレビュー、別ウィンドウのページのプレビューにはボタンを置かない。オンとオフはタブごとにメモリの上で保ち、設定には保存しない。アプリを開き直すか、プロジェクトが変わるとオフに戻る。
- **オフのとき**：分版をせず、プレビューにポインタのイベントのリスナーを付けない。オンからオフにすると、リスナーを外し、浮き札を消し、版のキャッシュを捨て、分版の Worker を止める。
- **分版**：オンのとき、ポインタがページの画像に入ると、そのページだけを、「分版」と同じ shem.wasm で、ページのプレビューと同じ PDF と dpi で分ける。印刷条件は選ばず、PDF の出力インテントで分ける。版の用途は、「分版」と同じく PDF の隣の `plates.json` から読む。分版は一つの module の Web Worker で動かし、版の値は複製せずに転送するので、分けているあいだもスクロールやほかの操作は止まらない。分けていないページの上では「分版しています…」を出し、分け終えたら最後のポインタの位置の値を出す。
- **キャッシュ**：分版は、PDF の SHA-256、ページ、dpi ごとに一度だけ作る。置いた版の値は合わせて 128 MiB（134,217,728 byte）までとし、超えるときは、いま指しているページを除き、最も前に使ったページから捨てる。一ページだけで超えるときは、そのページだけを置く。組みなおしで PDF の SHA-256 が変わると、前の PDF のページをすべて捨て、前の PDF の分版の結果が後から返っても捨てる。失敗もキーごとに置き、同じページでは繰り返さない。
- **座標**：ポインタの位置を、ページの画像の矩形と画素の寸法から画像の画素に直す。通常の表示では、画像の画素がそのまま版の画素で、画像と版の画素の数が違えば対応が取れないとする。「仕上がり」の表示では、layout-map のそのページの `mediaBox` に対する `trimBox` の左上の画素を足して版の画素にする。layout-map かそのページが無いとき、または版の外に出るときは対応が取れないとし、通常の表示への切り替えを案内する文を出して数値は出さない。ページの画像でないところ（ページの外、余白、ノドの帯の上）と、「分版」の画面を開いているあいだは浮き札を消す。
- **浮き札**：ポインタの右下に出し、はみ出すときはポインタの左や上に寄せてプレビューのペインの中に収める。浮き札はポインタのイベントを受けない。中身は「分版」の「指した画素」と同じ形で、C、M、Y、K と合計の濃度を一行に、特色と白インクを「特色」と版の名前を添えて、加工版を「加工」と版の名前を添えて、用途を知らない版を「用途不明」と版の名前を添えて、それぞれ別の行に出す。K のみかどうかの判定は出さない。`plates.json` を読めないか別の PDF のものだったときは、5 番目以降の版を特色として扱い、末尾に理由の文を出す。`plates.json` に知らない用途があるときも、末尾に Aleph を新しくする案内を出す（[ADR 0367](adr/0367-read-version-2-of-the-finishing-files.md)）。
- **失敗**：shem.wasm を読めないとき、分版の API が足りないとき、出力インテントで分けられないときは、「分版」と同じ文で何が起きたかと次に何をすればよいかを出す。出力インテントで分けられないときは、「分版」で印刷条件を選んで確かめるよう案内する。失敗してもボタンはオンのままとする。

## 見た目の回帰

メインウィンドウでコマンドパレットの「見た目の回帰」を選ぶと、ローカルの `visual-diff` フォルダを開くか、二つの PDF を選んで比較できる（[ADR 0253](adr/0253-visual-regression-viewer.md)）。どちらも選んだ入力を読み取り、比較結果を閉じると一時画像を取り除く。

`visual-diff` の画像は入力名とページ番号で対応付ける。`summary.md` のページ別の判定は CI の結果として表示する。ページ別の表が省かれた成果物では、CI が報告したページの総数を表示する。画像が片側だけか、対応する画像を一意に特定できなければ、CI の判定に「画像は未比較」を添える。[ADR 0261](adr/0261-distinguish-visual-report-metadata-from-pdf-comparisons.md)

CI レポートの欄には、shem の版、判定と確認用画像の解像度、ページ範囲、色、元の PDF の SHA-256 のうち、成果物に記録された値を表示する。値が無い欄には「記録なし」と出す。`pages/` の SHA-256 は比較先の 72 dpi の PPM の参照ハッシュと表示する。元の PDF や 150 dpi の確認用 PNG のハッシュとは区別する。二つの PDF から比較し直した結果の条件は、元のレポートには補わない。

PDF を選んだときは、Rust が双方を一時領域に写し、同じ shem で MediaBox を使って 150 dpi の RGB 画像を描く。画像を左上でそろえて比較し、寸法の異なる帯も差分に含める。結果に shem の版、比較条件、入力 PDF の SHA-256 を表示する。shem がエラーを返したか差分結果の形式を読めなければ失敗を表示する。

比較画面の左に入力名、ページ番号、判定の件数とサムネイルを出す。右の左右比較、重ね合わせ、差分のみの表示は同じ倍率を使い、元の寸法の比を保つ。左右比較ではスクロール位置も揃える。`[` と `]` は前後の変更、追加、削除へ移り、`G` は変更領域、`S` は左右の入れ替えに使う。表示形式、倍率、絞り込み、差分の強調は比較の判定やハッシュを変えない。

## 差分のタブ

ワークスペースの、最後のコミット（`HEAD`）との差分を、ペインのタブの一つの **差分のタブ** に出す（[ADR 0088](adr/0088-diff-tab-and-commit-before-applying.md)）。差分のタブでは見ることとファイルを開くことだけができ、コミットや元に戻すことは Git のパネルで行う。

- **開く**：リボンの「差分」とコマンド「差分」（`view.diff`）で開く。ワークスペースがあるときに使える。差分のタブは、ウィンドウの中で多くとも一つである。すでにあれば、それを持つペインを選んでそのタブを選ぶ。無ければ、選んでいるペインの選んでいるタブの次に開く。差分のタブを選んでいるあいだ、リボンの「差分」に印を付ける。タブの並びに `{ "diff": true }` として残し、二つ以上あれば最初のものだけを戻す。
- **差分のタブを選んでいるとき**：差分のタブは映すタブにならない。ツールバー、右サイドバー、ステータスバーは、プロットのタブを選んでいるときと同じく、映すタブに従う。シートかプロットを開くと、プレビューのタブを選んでいるときと同じく、映すタブの中身を入れ替え、差分のタブは残る。
- **出すもの**：見出しに、ワークスペースの名前、「HEAD との差分」、変更のあるファイルの数、「再読み込み」のボタンを出す。リポジトリの状態からワークスペースの中の変更を選び、ワークスペースからのパスで並べる。ファイルごとに、変更の種類（競合、追加、削除、名前の変更、変更）、足した行と除いた行の数、差分を出す。追跡しているファイルは HEAD と比べ、改名したファイルは改名前後のパスを使う。パスは文字どおりに比較する。追跡していないファイルは、空の本文への追加として扱う。コミットが一つも無いときは、見出しに「コミットはまだありません」と出し、すべてを足した行として出す。バイナリは「バイナリ」、入れ子のリポジトリは「フォルダ」、差分が空のものは「差分はありません」とだけ出す。一つのファイルで出す行は、ハンク見出しを含めて復元した表示上の行を 2,000 行までとし、並べるファイルは 200 までとする。それぞれの総数から出した数を引いて、省略数を添える。変更が無いときは「HEAD との差分はありません」と出し、リポジトリでない場合はその状態を一行で出す。
- **ファイルを開く**：ファイルの名前を押すと、ツリーで押したときと同じくシートを開く（⌥ を押しながらなら新しいタブ）。削除したファイルと、フォルダとして出したものは押せない。
- **読み直す**：差分のタブがそのペインで選ばれたとき、「再読み込み」を押したとき、選ばれているあいだの保存（0.5 秒後）、コミット、FSEvents による Git の状態の変化で読み直す。ファイルの差分は同時に四つまで読み、前の読み直しの結果は捨てる。

ワークスペース全体の差分と Git のパネルの本文は、共通、削除、追加の各部分を一つの流れに並べる（[ADR 0096](adr/0096-word-diff-display.md)）。削除には取り消し線と背景色、追加には下線と背景色を付ける。原稿にある差分記号や HTML タグは元の文字として出す。Git のパネルでは、選んだファイルと `HEAD` の差分を出す。

libgit2 の行差分と本文から、共通、削除、追加を求める（[ADR 0105](adr/0105-use-libgit2-without-git-executable.md)）。
文字列は Unicode 正規化を行わず、コードポイント列の最長共通部分列を求め、同点では削除を先に選ぶ。
一致する前後を除いた比較領域が 4,000,000 セルを超える場合は、列長に比例するメモリで同じ結果を求める。
追加と削除の行数、および変更前後の末尾改行の有無は、行差分から求める。

### 変更の印から開いたシートの差分

ワークスペースのシートでは、libgit2 で取得した HEAD の本文と未保存の編集も含む現在の本文を比べ、エディタに変更の印を出す（[ADR 0104](adr/0104-preview-gutter-diff-and-open-diff-tab.md)、[ADR 0105](adr/0105-use-libgit2-without-git-executable.md)）。
コミットが無いか HEAD に対象のファイルが無い場合は、空の本文と比べる。
リポジトリ外と比較元を読めない場合は印を出さず、読み取りに失敗したときはその理由を通知する。
削除だけの箇所は直後の行、末尾を削除した場合は最後の行、本文をすべて削除した場合は空の表示行に印を付ける。
一つの行に複数の変更が対応するときは、本文の順に出す。
共通する前後を除いた比較範囲が大きいときは、その範囲を一つの変更として扱い、変更前と変更後の本文を保つ。

本文が変わると、印は 400 ミリ秒後に比べ直す。
比べ直すまでは、前の比較の印を残して描く。
変わる前と後の全文の行を比べ、変わらなかった行の印はその行についてずらし、変わった行と消えた行の印は消す。
Canvas のエディタは、lint の結果も同じく行についてずらし、セマンティックトークンは変わった範囲の前は残し、後ろは長さの差だけずらして、新しい結果ができるまで残す（[ADR 0183](adr/0183-steady-canvas-editor-display.md)）。
変わった範囲を内側に含むトークン（トークンの始まりが変わった範囲の始まりより前にあり、終わりが変わった範囲の始まりより後ろで、かつ終わり以後にあるもの）は、始まりを変えず、終わりを長さの差だけずらして残す。
そのため、命令の中で打った字は、新しい結果が届くまで命令の色で描く。
トークンの始まりにちょうど接する編集では、トークンを後ろの範囲としてずらし、終わりにちょうど接する編集では、前の範囲として残す。
変わった範囲に触れて内側に含まないトークンは捨てる（[ADR 0218](adr/0218-keep-glyph-styles-while-composing-and-editing-tokens.md)）。

印に 300 ミリ秒ポインターを重ねると、変更前と変更後をホバーに出す。
追加だけなら変更前、削除だけなら変更後を「なし」と表示する。
ホバーは最大 560 CSS px 四方で、可視領域の各軸に 8 CSS px とその軸の長さの 4 分の 1 のうち短い方の余白を取る。
長い本文は折り返し、見出しを残して変更前と変更後を別々にスクロールする。
高さが足りないときは、「ピン止め」と「閉じる」を残して変更前後を一つの欄でスクロールする。
比較元が変わるとホバーを閉じる。

変更の印またはホバーの「詳細」を左クリックすると、その時点の比較元と本文を差分のタブに表示する。
該当箇所を含む最大 2,000 表示行を出し、前後の省略行数を添える。
押した操作ではエディタのキャレットや選択範囲を動かさず、保存やコミットもしない。
表示はその後の編集から独立しており、別の印を押すと同じ差分のタブで対象を切り替える。
「再読み込み」は対象のエディタの現在の本文と比較元を取り直す。
対象のエディタが閉じていれば、その理由を表示する。
「ワークスペース全体の差分」は保存済みの変更の一覧に戻る。

### アシスタントの書き換えを適用する前のコミット

アシスタントの「適用」の前に、次の判定とダイアログを使う（[ADR 0088](adr/0088-diff-tab-and-commit-before-applying.md)）。アシスタントのタブの「適用」から使う。

- 案が当てられるかを先に確かめ、当てられるときに、ワークスペースがリポジトリか、対象のシートがワークスペースの中か、コミットしていない変更（そのワークスペースの保存していないシートか、Git の状態に含まれる変更）があるかで決める。すべて満たして変更があればコミットを促すダイアログ、変更が無ければそのまま適用、それ以外は戻せないことを知らせるダイアログを出す。
- コミットを促すダイアログは「やめる」「コミットせずに適用」「コミットして適用」（主）を持つ。「コミットして適用」は、ダイアログを閉じてから、著者情報を確かめる。揃っていればそのワークスペースのシートを保存し、変更をステージして `Before the assistant's edit YYYY-MM-DD HH:MM` でコミットする。案をもう一度確かめてから適用する。戻せないことを知らせるダイアログは「やめる」「適用」（主）を持つ。
- どちらのダイアログもモーダルで、出ているあいだは、キーの割り当てとコマンドパレットを止め、ほかの画面の要素に `inert` を付ける。焦点は主のボタンに置き、Tab はダイアログの中で回り、Esc は「やめる」と同じにし、閉じたら前の焦点に戻す。
- 適用した後は、適用したシートを保存し、差分のタブを、書き換えたシートを隠さない側（選んでいないペイン、無ければ右に新しいペイン）に出す。

## 保存と Git

シートの保存と Git は [ADR 0011](adr/0011-saving-and-git.md) に従う。
自動コミットの切り替えと範囲は [ADR 0328](adr/0328-choose-automatic-commits-per-workspace.md) に従う。

- 変更のあるシートを、設定の「自動保存の間隔」（既定 10 秒）ごとに保存する。⌘S ですぐに保存する（プロジェクト内の `.gm` と `.emet` では、設定に従って整形してから保存する、[ADR 0009](adr/0009-lsp-and-formatting.md)、[ADR 0230](adr/0230-show-lsp-diagnostics-and-format-on-save-in-the-canvas-editor.md)）。
- シートを閉じたときと、ほかのシートを開いて入れ替わったときに、変更があれば保存する。ウィンドウを閉じるときと、メニューの「Aleph を終了」（⌘Q）では、画面の側が保存してから終える。画面の側が 5 秒のうちに応えなければ、そのまま終える。ほかのアプリから終了を求められたとき（Apple イベント）は、保存を待たずに終わる。
- 保存していない変更があるあいだは、ツールバーの題名の横に「●」を出す。
- 外部で変わったファイルに追従する（[ADR 0063](adr/0063-watch-files-changed-outside.md)）。
  - 保存の前に、そのファイルをディスクから読み、最後に読むか書いた中身と比べる。違えば書かず、下の「外部で変わったとき」に回す。ファイルがなければ書かず、「消えた」とする。自動保存、⌘S、整形してからの保存、シートを閉じるときの保存のどれも、この確かめを通す。比べるのは中身である。
  - 登録したワークスペースと共有ライブラリのフォルダを、macOS の FSEvents で見張る（FSEvents の C の API を Rust から直接呼ぶ自前のモジュール。外部のライブラリは使わない）。通知は専用のディスパッチキューで受け、0.2 秒のあいだのパスをまとめて画面に送る。プロジェクトの `build/` の下と `.git/` の下は送らず、`.git/HEAD`、`.git/index`、`.git/refs/` の下が変わったときは「Git の状態が変わった」として送る。見張りを始められなかったときは通知で知らせ、ウィンドウが前面に戻ったときに開いているシートを確かめる。Windows では見張らず、始められなかったときと同じに扱う（[ADR 0336](adr/0336-confine-os-differences-and-refuse-what-windows-cannot-keep.md)）。
  - 外部で変わったとき、Aleph での変更がないシートは、ディスクの中身を一つの編集として読み込み（カーソルは同じ行と列）、「ほかのアプリで変更されたので読み込みなおしました」と通知する。Aleph での変更があるシートは、最後に読むか書いた中身、Aleph での変更、ほかのアプリでの変更の三つから、行を単位に合わせる（diff3）。合わせる処理と、食い違いの箇所ごとの選び方で決まる全文は、Rust が求める。Rust が合わせているあいだにシートの本文か、最後に読むか書いた中身が変わったときは、その結果を使わず、今の本文で合わせ直す（[ADR 0116](adr/0116-own-domain-logic-in-rust.md)）。食い違いがなければ、合わせた内容を入れ、「元に戻す」付きの通知を出す。食い違いがあれば、そのシートの保存を止め、消えない通知に「ほかのアプリの内容にする」「Aleph の内容で上書きする」「食い違いを直す」を置く。保存を止めているあいだの ⌘S は、同じ三つを選ぶダイアログを出す。
  - 「食い違いを直す」は、食い違いの箇所ごとに、前の 2 行と、「ほかのアプリでの変更」（左）と「Aleph での変更」（右）を並べ、元の内容から変わった字に色を付ける。箇所ごとに「左を使う」「右を使う」「両方残す」（Aleph、ほかのアプリの順）を選び（初めは右）、下に決まる全文を出す。「これで決める」で、決めた内容を一つの編集としてエディタに入れる。画面の文言に Git の言葉は使わない。
  - 開いているシートのファイルが消えたときは、エディタを閉じず、保存を止め、消えない通知に「閉じる」と「この内容で作りなおす」を置く。PDF と画像のシートは、ファイルが変わったら描きなおす。
  - 見張りの通知でワークスペースのファイルが変わったときは、0.5 秒のあいだの通知をまとめて、ツリーを読み直す。Git の状態が変わったときは、Git のパネルの状態とブランチ、変更の印を読み直す。
- Aleph が動いているあいだにほかのアプリ（ターミナルの `git mv` や `mv`、Finder など）で移したシートとフォルダに追従する（[ADR 0108](adr/0108-follow-moves-made-outside.md)）。
  - FSEvents の事象は、パスと旗に加えて、ファイルの ID（inode）と事象の ID を持つ。Aleph 自身の書き込みと移動の事象には、自分の事象の印が付く。
  - 0.2 秒のまとまりの中で、同じファイルの ID の改名の事象がちょうど二つあり、どちらも Aleph 自身の事象でないとき、ID の小さいほうを移動元、大きいほうを移動先とする移動とみなす。ただし、移動元の親のフォルダが無いか、その一覧（大文字と小文字を区別する）に移動元の名前が無く、移動先の名前が一覧にあってその inode が同じであり、移動先のパスにほかのファイルの ID の改名の事象が無く、二つが同じ登録済みのワークスペースの中にあり、どちらもプロジェクトの `build/` と `.git/` の下でないときに限る。一時ファイルを本来の名前に変える保存、上書きの移動、入れ替え、二つの事象が別のまとまりに分かれた改名、別のボリュームへの移動（コピーしてから消す移動）は、移動とみなさない。
  - ツリーの移動の最中の項目に当たる移動は捨てる。移動とみなさなかった事象は、上の「外部で変わったとき」と同じに扱う。
  - 移動元（フォルダならその下）で開いているシートは、移動先の中身が最後に読むか書いた中身と同じなら、保存していない変更を保ったまま移動先に付け替え、保存の停止と通知を消す。同じでなければ、タブを元のパスに残し、上の「外部で変わったとき」と同じに扱う。PDF と画像のシートでは、開いたときか最後に描きなおしたときのバイト列の SHA-256 を控え、移動先のファイルのバイト列の SHA-256 と比べる。最近開いたシート、プレビュー、プロットの所属は、ツリーの移動と同じく付け替える。ノートと目標は、ツリーの移動と同じ計画で移し替え、移動先に同じ対象があれば一件も移さずに通知する。Golem LSP のプロジェクトごとの接続には、同じプロジェクトの中の移動を `workspace/didRenameFiles` で一度知らせ、プロジェクトをまたぐ移動とプロジェクトそのものの移動では接続を作り直す。この通知と作り直しは、参照の更新を尋ねる前に済ませる。
  - 参照は、ワークスペースごとに、そのまとまりのすべての移動を一つの `golem/planMovedReferences`（[tett23/golem ADR 0426](https://github.com/tett23/golem/blob/main/docs/adr/0426-plan-reference-edits-after-a-move.md)）で計画する。移動どうしが連鎖か入れ子になっているときは計画せず、「<件数> 件の移動は、参照を更新できない組み合わせです」と通知する。書き換える参照があれば、消えない通知で「<移動元> を <移動先> に移したことを検出しました。<ファイルの数> 件のファイルの参照を新しい場所に更新しますか。」（移動が二つ以上なら「<移動の数> 件の移動を検出しました。…」）と尋ね、「更新する」と「更新しない」を置く。答えを待つ通知が残っているあいだに次のまとまりが来たときは別の通知とし、答えた順に処理する。
  - 「更新する」では、計画の後に本文、版、一覧が変わっていれば計画を取り直し、3 回まで取り直しても合わなければ「参照の更新の対象が変わり続けたため、更新できませんでした」と通知する。開いているシートはエディタに、閉じているシートはディスクに編集を当て、ディスクへの書き込みが途中で失敗したら、書いた編集とエディタの編集を逆順に戻し、戻せなかったファイルを通知する。
  - Golem LSP が `golem/planMovedReferences` の契約の版 1 に応じないときは、「Golem LSP が移動後の参照の更新に対応していません」と、ワークスペースと Golem の実行ファイルの組ごとに、起動しているあいだに一度だけ通知し、参照は変えない。計画がエラーで返ったときは、エラーの URI と理由を通知し、参照は変えない。同梱の Golem 0.1.0-rc4 は応じないので、参照を更新するには、対応する Golem を設定の Golem の実行ファイルで選ぶ。
- 変更の印は、エディタの今の文書と HEAD の版を比べて出す。コミットと pull のあとは、比べる相手を新しい HEAD に取り直す。
- 1 日 1 回の自動コミット：起動時と 1 時間ごとに、登録したワークスペースを順に確かめ、その日にまだ自動でコミットしておらず、ディスク上に未コミットの変更があれば、`Autosave YYYY-MM-DD`（その日の日付）でコミットする。コミットした日は設定に記録する。Git のリポジトリでないワークスペースは飛ばす。切り替えと範囲は「[ワークスペースごとの自動コミット](#ワークスペースごとの自動コミット)」に書く。
- 手動のコミット：サイドバーの Git のパネル、ほかの操作（ツールバーの「…」）の「コミット（⌘⇧K）」、⌘⇧K で、Git のパネルのメッセージ欄に移る。メッセージを書いてコミットのボタンか ⌘↩ を押すと、著者情報を確かめてシートを保存し、変更をステージしてコミットする。
- Git のパネル：現在のワークスペースの、変更のあるファイル、選んだファイルの HEAD との差分、コミットメッセージ、コミット、push、pull、リポジトリ設定、直近 20 件の履歴を出す。履歴が 0 件のときは「コミットはまだありません」と出す（[ADR 0279](adr/0279-show-empty-states-in-history-plot-table-and-search-results.md)）。ファイルを二度押すと開く。Git リポジトリでなければ、初期化ボタンを出す。
- Git のパネルは、競合があるとき、「コミット」のボタンの上に、決まっていないファイルの一覧を出す（[ADR 0366](adr/0366-stop-commits-with-unsettled-git-conflicts.md)）。
  - 跡の残ったファイルは、パスと、跡ごとの行の範囲を出す。
    行の範囲を押すと、そのファイルを開始の行で開く。
  - 跡の無い、選んで決めるファイルは、パスと理由を出す。
    理由は「文字のファイルではないので、合わせられません」「一方で消され、もう一方で直されています」「文として合わせないファイルです」のどれかである。
  - すべて決まっていれば、「競合はすべて直っています。コミットすると、統合が終わります。」と出す。
  - 一覧はディスクの中身から作るので、保存していない直しは含まない。
- ツリーでは、コミットしていない変更のあるファイルに点を出す。ツリーの上のワークスペースの名前の横に、現在のブランチを出す。
- 入れ子のリポジトリ：ワークスペースのリポジトリの中にある、中に `.git` を持つフォルダ（入れ子のリポジトリ）は、ステージせずに飛ばし、ほかの変更のステージとコミットは続ける（[ADR 0185](adr/0185-skip-nested-repositories-when-staging.md)）。飛ばしたほかに変更が無ければ、コミットを作らない。Git のパネルの変更の一覧では、末尾が `/` の行に「別のリポジトリ」と添える。
  - 手動のコミットで飛ばしたときは、コミットの結果の通知とは別に、警告の時間で消える通知を一つ出す。文は「<パス> は中に別の Git のリポジトリがあるので、コミットに含めませんでした。含めるには、そのフォルダの .git を外すか、サブモジュールとして登録してください。」とし、二つ以上なら一つめのパスと件数（「<パス> など <件数> 件のフォルダは…」）を出す。
  - 自動のコミットで飛ばしたときは、同じ文を画面に出さない通知として履歴にだけ残す。この通知はワークスペースごとの鍵を持ち、1 時間ごとの自動のコミットのたびに履歴の行を増やさずに置き換える。
  - 入れ子のリポジトリをサブモジュールとして登録すること、その中の変更をコミットすること、`.gitignore` に足すことはしない。空のフォルダと `.gitignore` で無視したフォルダは、入れ子のリポジトリとして扱わない。

### ワークスペースごとの自動コミット

自動コミットは、全体のスイッチと、ワークスペースごとのスイッチの両方がオンのワークスペースだけで行う（[ADR 0328](adr/0328-choose-automatic-commits-per-workspace.md)）。

- 全体のスイッチは、設定の「保存と Git」の「1 日 1 回自動でコミットする」である。既定はオンで、切るとすべてのワークスペースの自動コミットが止まる。ワークスペースごとの選択は変わらない。
- ワークスペースごとのスイッチは、設定の「ワークスペース」の各行の「自動コミット」である。既定はオンで、リポジトリのルートか途中のフォルダかで変えない。書き手が切り替えた値だけを、ワークスペースのパスをキーとして `config.json` の `workspaceAutoCommit` に書く。ワークスペースを外しても値は残り、同じパスを足し直すと前の選択に戻る。
- 切り替えは次の確かめから効く。進行中の確かめでは、各ワークスペースのリポジトリを読む前、著者情報を確かめる前、コミットの直前に、二つのスイッチと登録したワークスペースの一覧を読み直し、オフになっていればそこで止める。
- オフのワークスペースでは、リポジトリと変更の読み取り、著者情報の確かめ、シートの保存、ステージ、コミットのどれもしない。10 秒ごとの保存と手動のコミットは、スイッチに関わらず動く。

設定の「ワークスペース」の各行は、パスの下に次の表の文を一つ出す。
上の行から順に当てはめ、最初に当てはまったものを使う。

| 状態 | 文 | スイッチ |
| --- | --- | --- |
| リポジトリを読めない | Git の操作の失敗の文（「[Git](#git)」の表） | 出さない |
| Git のリポジトリでない | `Git のリポジトリではないため、自動コミットはしません` | 出さない |
| 全体のスイッチがオフ | `「保存と Git」で自動コミットを切っているため、コミットしません` | 選択を示し、操作できる |
| 書き手がオフにした | `自動コミットを切っています` | オフ |
| オンで、自動でコミットした記録がある | `最後の自動コミット：YYYY-MM-DD` | オン |
| オンで、記録がない | `まだ自動でコミットしていません` | オン |

自動コミットの範囲は、リポジトリのルートに書けるときも、そのワークスペースの中だけである。

- 登録したワークスペースのうち、オフにしたもので、コミットするワークスペースと同じか内側にあるフォルダの中は、範囲から除く。シンボリックリンクで登録したフォルダは、リンクの先で比べる。登録を外したワークスペースの選択は使わない。
- 変更があるかどうかは、除いた後の範囲のディスク上の変更で決め、保存していないシートは数えない。範囲に変更がなければ、著者情報の確かめもシートの保存もしない。
- 範囲に変更があれば、著者情報を確かめ、そのワークスペースのシートだけを保存し、範囲の変更をステージしてコミットする。範囲をまたいで移したファイルは、範囲の中の側の追加か削除だけを入れる。
- 範囲に変更があり、範囲の外の変更がすでにステージにあるときは、コミットせず、索引も書き換えない。除いたフォルダの中の変更も、範囲の外に数える。
- 除くフォルダの場所を確かめられないときは、コミットしない。消えたフォルダは、残っている親のフォルダから場所を求めて除く。消えたシンボリックリンクで登録したフォルダは、場所が分からないので除けない。

範囲の外の変更がステージにあること、除くフォルダを確かめられないこと、リポジトリを読めないことの通知は、起動中にワークスペースごとにそれぞれ一度だけ出す。

### 組み込みの Git

Git の操作は同梱の libgit2 で行う（[ADR 0105](adr/0105-use-libgit2-without-git-executable.md)）。
配布物は Git の実行ファイル、Homebrew、Xcode コマンドラインツールを必要とせず、古い `gitPath` の設定は無視する。
読み取りはインデックスと参照を更新せず、HEAD のないリポジトリ、HEAD にファイルがない場合、リポジトリの外、読み取り失敗を区別する。
リポジトリの下位フォルダや linked worktree でも、対象の作業ツリーをたどる。
外部の認証コマンド、hooks、fsmonitor、diff、フィルターは起動せず、外部フィルターを必要とするファイルのステージとチェックアウトは、対象と理由を表示して止める。

### Git の著者情報

アプリの設定の「Git」は、全リポジトリの既定値となる `user.name` と `user.email` を編集する。
既存のグローバル設定ファイルを使い、なければ `~/.gitconfig` を作る。
フォームに保存先と有効値の取得元を表示し、「グローバルに保存」で書き込む。
書く前に、Rust がネイティブの確認を出す（[ADR 0204](adr/0204-keep-git-metadata-and-global-identity-out-of-webview-writes.md)）。
確認の題は「Git のグローバルの設定を変える」、文は「すべてのリポジトリの既定の名前とメールアドレスを <名前> <<メール>> にしますか。保存先：<パス>」、押すボタンは「保存する」とする。
空の欄は、文の中で「(空)」と書く。
「やめる」を押すと何も書かず、入れた値を欄に残して「保存しませんでした」と出す。
リポジトリの設定の保存には、この確認を出さない。

ファイルツリーのプロジェクト行の歯車は、そのプロジェクトの「プロジェクト設定」の「Git」を開く。
「プロジェクト設定」は、アプリ全体の設定から独立したモーダルである。
Git のパネルからも同じフォームを開ける。
プロジェクトに属さないときのタイトルは「リポジトリ設定」とする。
フォームにはリポジトリの場所、ローカル値、継承値と取得元を出し、リポジトリ単位の変更であることを案内する。
linked worktree では、ローカル設定を同じリポジトリのほかの worktree と共有する。
ローカル値のない欄は空にし、空欄で保存するとそのキーを消して継承する。
「グローバル設定を使う」は両キーを消して継承する。

手動コミットとアシスタントの変更前コミットは、シートの保存とステージの前に著者情報を確かめる。
不足があれば、対象リポジトリと不足項目を通知し、グローバル設定または対象リポジトリの設定へ案内する。
自動コミットも不足があれば止め、起動中に同じリポジトリの同じ不足を一度だけ通知する。
成功日はコミットした場合に記録する。

### Git のリモート操作

push は現在のブランチの設定に従って送信し、強制更新は行わない。
pull は追跡先を取得し、可能なら fast-forward、履歴が分岐していればマージする。
マージコミットに必要な著者情報が不足する場合、作業ツリーを変える前に止める。
未保存のシートやローカルの変更があれば pull を止める。
競合がある場合は、その競合を解消して手動コミットするまで自動コミットを止める。
Rust の側も、索引に競合が一つでもあれば、自動コミットをステージの前に止める（[ADR 0366](adr/0366-stop-commits-with-unsettled-git-conflicts.md)）。

手動コミットは、索引で競合しているファイルに決まっていないものがあれば、ステージの前に止め、HEAD、索引、作業ツリーを変えない（[ADR 0366](adr/0366-stop-commits-with-unsettled-git-conflicts.md)）。
調べるのはコミットの範囲にある競合したファイルだけで、競合していないファイルに印の形の字があっても止めない。
決まっているかどうかは、競合したファイルを次の表の二つに分けて決める。

| 分け方 | 当てはまるファイル | 決まっていないとする条件 |
| --- | --- | --- |
| 選んで決めるファイル | 自分の版と相手の版の一方だけが索引に無い、どれかの版がバイナリか通常でないファイル、属性が `-merge` か `merge=binary` のどれか | 跡が残っているか、書き手がダイアログで確かめていない |
| 文で合わせるファイル | ほかの競合したファイル | 跡が残っている |

- 自分の版も相手の版も索引に無いファイルと、作業ツリーから消した、文で合わせるファイルは、決まったものとする。
- 跡は、行の先頭に `<` が 7 個、`=` が 7 個、`>` が 7 個並ぶ行が、この順にそろった範囲である。
  `<` と `>` の後は行末か空白、`=` の後は行末でなければならない。
  `|` が 7 個の行はあってもなくてもよく、行の終わりは LF でも CRLF でもよい。
  開始の行が続くときは、最後の開始の行から数える。
- 属性 `conflict-marker-size` のあるファイルでは、7 個の形に加えて、その個数の形も調べる。
- 自分の版か相手の版に同じ行の並びで入っている範囲は、跡としない。
  行の終わりの CR は比べない。
  その範囲を囲む跡は見つける。
- 止めたときは、種類 `conflict` のエラーの `unsettled` に、決まっていないファイルをすべて、リポジトリのルートからのパスの順に入れる。
  跡のあるファイルは跡ごとの行の範囲、跡の無いファイルは理由を持つ。

跡が残っていて止めたときは、最初の跡の場所とほかの跡の数を、消えない通知で一つ出す。
通知の「直す場所を開く」は、最初の跡の開始の行を開く。
跡が無く、選んで決めるファイルだけが残っているときは、ファイルと理由を並べたダイアログで、今のファイルのまま決めてよいかを尋ねる。
「今のファイルで決めてコミット」を押すと、並べたファイルを決まったものとして、もう一度コミットする。
この間に別のファイルが決まっていないと分かれば、また止める。
「やめる」と Esc はコミットしない。
アシスタントの書き換えを適用する前のコミットも、手動コミットとして同じ検査を通す。

SSH では SSH エージェントで認証し、接続先の鍵を既知ホストの設定で検証する。
HTTPS では接続先の証明書を検証し、認証が求められたときに、ユーザー名とパスワードまたはトークンを入力する。
認証情報は操作の間だけ保持する。

## プロットとガントチャート

プロットはプロジェクトの `plot.csv` に置き、表とガントチャートで編集する（[ADR 0013](adr/0013-plot-and-gantt-chart.md)）。
リボンの「プロット」と、ツリーの「プロット」の行（`plot.csv`）で、エディタの代わりに開く。

リボンの「プロット」、コマンドパレットとキーの `view.plot` は、同じ判定で使えるかを決める（[ADR 0098](adr/0098-ribbon-enabled-and-selected-states.md)）。
対象のプロジェクトは、焦点のあるシートのプロジェクト、表示中のプロット、映すシートのプロジェクトの順に選ぶ。
対象がない、`plot.csv` が存在しない、存在を確かめている、読み取りに失敗した、のどれかなら無効とする。
見出しだけでデータの行が 0 件の `plot.csv` は、存在するプロットとして有効にする。
プロットは自動では作らないので、プロットを始めるときは、先にプロジェクトの直下に `plot.csv` を作る。
ツールチップと通知は、対象がないとき、確かめているとき、`plot.csv` がないとき、読み取れないときで別の理由を出し、読み取りの失敗を「`plot.csv` がない」とはしない。
対象のプロジェクトが変わったときと、ツリーを読み直したとき（ファイルの作成、削除、改名。Aleph の外での変更も含む）に確かめ直し、後から始めた確認より古い結果や、対象が変わった後に届いた結果は使わない。
実行する直前にも確かめ直し、無効なら開かずに理由を知らせる。

- CSV は RFC 4180 の引用の規則で読み書きする。1 行が 1 シーンで、空の行は読み飛ばす。
- 決まった列は `scene`（シーン）、`file`（ファイル）、`subplots`（サブプロット）、`pov`（視点人物）、`characters`（登場人物）、`place`（場所）、`must`（書かなくてはいけないこと）、`flavor`（フレーバー）、`target`（予定字数）、`memo`（メモ）、`fragments`（本文の断片）、`start`（開始）、`end`（終了）とする。見出しは英語で書き、画面には日本語の名前を出す。そのほかの見出しは足した列として、決まった列の後ろに見出しの順で並べる。書き出すときは、決まった列、足した列の順にする。
- 名前の並びの列（サブプロット、視点人物、登場人物、場所）は `;`、`；`、`、`、`,` と改行で、文の並びの列（書かなくてはいけないこと、フレーバー、本文の断片）は `;`、`；` と改行で区切る。前後の空白は ECMAScript の `String.prototype.trim` と同じ文字を除き、空の要素は捨てる。固定の列のキーの並び、CSV の解釈と書き出し、セルの分割は WebView 内の Rust の WebAssembly 実装で行い、読み込み前に呼ばれたときは「CSV・TSV の変換を読み込めませんでした」で始まる、Aleph の不具合の例外を投げる（[ADR 0280](adr/0280-run-plot-data-rules-in-the-webview-rust-core.md)）。
- 表のセルはその場で書き換え、0.4 秒後に保存する。列の幅は列ごとに決め、書き込む欄はセルいっぱいに広げる。メモと本文の断片の列をいちばん広くし、メモ、本文の断片、書かなくてはいけないこと、フレーバーの欄は、書いているあいだ 9 行ぶんの高さに広げる。「＋列」で列を足し（決まった列の英語と日本語の名前、足した列と重なる名前は使えない）、見出しの × で確かめてから消す。シーンは表の下の「シーンを足す」か、行の境目に近づくと出る「＋」で足し、左端のつまみのドラッグで並べ替える。行の × で確かめてから消す。表に出す行が無いときは、表の下に、シーンが一つも無ければ「シーンはまだありません。下の「シーンを足す」で足します」と、サブプロットで絞り込んで残らなければ「サブプロット「（名前）」のシーンはありません。「すべて」で絞り込みを外します」と出す（[ADR 0279](adr/0279-show-empty-states-in-history-plot-table-and-search-results.md)）。サブプロットで絞り込み、絞り込んだまま足したシーンにはそのサブプロットを入れる。`file` のセルの矢印で開く（プロジェクトの外を指す `file` は開かない、[ADR 0048](adr/0048-paths-in-arguments-and-data-files.md)）。
- **暦**：`start` と `end` は任意の文字列とする。ガントの横軸の並びは `plot-calendar.txt` に早い順に 1 行に 1 つ書き、ガントの「暦」から編集する。暦のファイルがなければ、すべての時が日付（`YYYY`、`YYYY-MM`、`YYYY-MM-DD`）のときは日付の順に、すべてが数のときは値の順に並べる（4 桁の数は年として日付に数える）。それ以外（数と日付が混ざっているときや、どちらでもない文字列があるとき）は、表に出てくる順に並べる。暦のファイルにない時は、末尾に表に出てくる順で足す。
- **ガントチャート**：サブプロットごとの帯に、シーンを `start` から `end`（`end` を含む。なければ `start` の 1 つ分）までの棒で描く。同じ帯で時期の重なる棒は、始まりの早いものから順に、空いている最初の段に置く。収まらない名前は「…」で切り、マウスを乗せると名前と時期を出す。棒を押すとそのシーンのファイルを開く。右上のボタン、ピンチ、⌘ を押しながらのスクロールで、40% から 400% まで拡大縮小する。
- 暦の順序と、表示するシーンの棒の範囲と段は、どのプロットのウィンドウでも Rust の同じコマンドで計算する。コマンドは要求で受け取った値だけを使う。[ADR 0266](adr/0266-limit-plot-timeline-calculations-to-plot-windows.md)
- 表とガントはそれぞれ出し入れでき、少なくとも一方は出す。
- 見出しの矢印で、プロットを別のウィンドウに出す。保存するとイベントで知らせ、ほかのウィンドウのプロットを読み直し、メインのウィンドウの右サイドバーとツリーを描き直す。別のウィンドウでファイルを開くと、メインのウィンドウで開く。

メインウィンドウが `plot.csv` を読み直すとき、Rust はシートごとの予定字数を集計する。ツリーと右サイドバーはその集計結果を使う。[ADR 0116](adr/0116-own-domain-logic-in-rust.md)

## シートの目標とノート

シートごとの目標、ノート、書くことのチェックは [ADR 0012](adr/0012-sheet-goals-and-notes.md) に従う。

- メタデータは、シートのプロジェクトの `.aleph/notes.json` に、プロジェクトの外のシートはワークスペースの `.aleph/notes.json` に、そのルートからのパスをキーとして置く。中身は、目標の字数（`goal`）、ノート（`note`）、チェックした書くこと（`done`）、キーワード（`keywords`、[キーワード](#キーワード)）である。中身のない項目は、外側の記録を隠すもの（次の項目）のほかは書き出さない。プロトタイプの複数のノート（`notes`）は、空行でつないで一つのノートとして読む。Aleph でファイルの名前を変えたら、キーも変える。
- プロジェクトの中のプロジェクトのシートでは、一番内側のプロジェクトの `.aleph/notes.json` に書く（[ADR 0355](adr/0355-preview-the-projects-inside-a-book.md)）。読むときは、そこにシートの記録が無ければ、外側のプロジェクトのファイルを内側から順に探す。メモを読み書きするときは、外側の記録を消しも移しもしない。外側に記録のあるシートで中身をすべて消したときは、中身のない項目を内側に書き出し、外側の記録がまた出ないようにする。ほかのアプリでシートを移したら、移動先が同じ外側のプロジェクトの中なら、外側の記録のキーを変える。移動先がその外なら、外側の記録を残し、シートに出ていた記録の写しを、移動先の一番内側のプロジェクト（プロジェクトの外ならワークスペース）のファイルに書く。移動で変えるファイルは、そのワークスペースの中のものだけで、本とその中のプロジェクトを別々のワークスペースに登録しているときは、もう一方のファイルを読まない。ゴミ箱での扱いは [ゴミ箱](#ゴミ箱) の節に書く。
- 右サイドバーの「添付」に、上から次のものを出す。
  - **目標**（本文のシートだけ）：今の字数と目標の字数を円で示し、残りと原稿用紙の枚数を添える。目標は欄に手で書くか、書かなければプロットのそのシートの行の予定字数の合計を使う。
  - **キーワード**：プロットのそのシートの行の、視点人物、登場人物、場所、サブプロット。
  - **書くこと**：「書かなくてはいけないこと」のチェックの一覧と、フレーバー。チェックの状態はメタデータに残す。
  - **プロットのメモと断片**。
  - **ノート**：一つのテキストエリアで、パネルの残りの高さを使う。
- 右サイドバーの「アウトライン」に、`.gm` と `.md` の見出しを出し、押すとその行に移る。
- **数え方**：字数は、本文（`.gm` は命令、式、コメントを除いたもの、`.md` は記号を除いたもの）の空白を除いた文字の数とする。ワード数は `Intl.Segmenter` の単語とみなすものの数とする。原稿用紙の枚数は、段落ごとに字数を 1 行の字数で割って切り上げた行数を足し、1 枚の行数で割って小数第 1 位に丸める。既定は 20 字 20 行で、設定の「原稿用紙の換算」で変える。`.gm` の段落は、Golem の `paragraph-separator`（ファイルの `@manifest`、`chapters` の項目、`[source]`、既定の `blank-line` の順）に従って区切る。
- ステータスバーに、本文（`.gm`、`.md`、`.txt`）の「本文文字数」と「ファイル文字数」を並べ、その後にワード数と原稿用紙の枚数を出す（[ADR 0075](adr/0075-file-character-count.md)）。本文文字数は上の数え方の字数である。ファイル文字数は、保存前の変更を含む今の編集バッファ全体の Unicode コードポイントの数で、記法、コメント、空白、改行を含み、埋め込みの中身は展開しない。どちらも入力、取り消し、やり直し、シートの切り替えのたびに今のバッファから数え直す。目標の達成度には本文文字数だけを使う。PDF などのバイナリファイルと、本文を持たない形式には、テキストの字数を出さない。
- ツリーの `.gm` に字数を添え、目標のあるシートには進み具合の小さな円を付ける。

## Aleph のライブラリ

リボンまたはアプリメニューの「ライブラリ」から、Aleph 本体のプラグイン、共有ライブラリ、登録済みワークスペースの Emet、プラグイン、フォントを一覧する。[ADR 0136](adr/0136-manage-resources-across-workspaces.md)
初期表示は「Aleph 全体」で、Aleph 共通、個別のワークスペースまたはプロジェクトに絞れる。絞り込みは作業中のワークスペースを切り替えない。
「Aleph 共通」は Aleph 本体と共有ライブラリを表示する。ワークスペースや共有ライブラリが未登録でも画面を開ける。

ライブラリ画面は、幅が 660 px を超えるとき左サイドバー、中央一覧、右詳細の 3 ペイン構成で表示し、各要素を情報優先度階層（T1〜T4）に沿って配置する。[ADR 0318](adr/0318-redesign-library-information-architecture-and-3-pane-layout.md)
左サイドバー（約 190 px）には、「フォント」（「共有アセット」「検索」「取り込み」「合成フォント」を展開）、「Emet」、「プラグイン」、「画像」、「プロジェクトテンプレート」、「見本の本」（[ADR 0322](adr/0322-rename-the-purpose-category-to-sample-books.md)）を並べた統一カテゴリツリーを置き、下端に「管理」ボタンを固定配置する。「合成フォント」では中央と右を統合した単一メインエリアを使う。幅が 660 px 以下のときは、左サイドバーを上部へ畳み、一覧と詳細を上下 2 段に積んでそれぞれ個別にスクロールする。

メインエリア上部の単一ツールバー（約 44 px）は、表示中のカテゴリとフォントモードに応じた検索入力欄、絞り込みセレクト、更新ボタン、および右端の文脈主操作を最大一つだけ同じ高さで並べる。[ADR 0161](adr/0161-refine-shared-library-layout.md)、[ADR 0318](adr/0318-redesign-library-information-architecture-and-3-pane-layout.md)
各コントロールは `min-height: 24px` 以上と `appearance: none` を満たし、`:focus-visible` と矢印キーによるカテゴリ移動に対応する。「プラグイン」では文脈主操作の「プラグインを追加…」メニューから「Aleph プラグインを追加…」と「Golem 用 Wasm を追加…」を選ぶ。「取り込み」では「フォントや ZIP を選ぶ…」を、「検索」では対象が「カタログ」または「すべて」のときに「カタログを取得」を、「プロジェクトテンプレート」では共有ライブラリ設定時に「テンプレートワークスペースを開く」をそれぞれ配置する。

設定と維持の操作は、左サイドバー下端の「管理」ボタンから開く非モーダルの「管理」ポップオーバーに収める。[ADR 0318](adr/0318-redesign-library-information-architecture-and-3-pane-layout.md)
「管理」ポップオーバーには、共有ライブラリのフォルダパス、「フォルダを選ぶ…」「フォルダを作る…」、見本のキャッシュ容量と「キャッシュを削除」（[ADR 0171](adr/0171-manage-the-font-specimen-cache.md)）、および「別ウィンドウで開く」または「タブに戻す」を置く。ポップオーバーは [`dismissOnOutside`](../app/ui/dismiss.ts)（[ADR 0314](adr/0314-dismiss-popovers-on-outside-press-and-blur.md)）で外側押下、`window.blur`、非変換中の `Escape`、およびトリガー再押下によって閉じ、`Escape` 時は「管理」ボタンへフォーカスを戻す。常設フッターのドロップ領域は置かず、受け入れ可能な種別（「Emet」「プラグイン」「フォント」「画像」）の上へファイルをドラッグしているあいだだけ、ライブラリ領域全体を一律に覆うドロップオーバーレイを表示する（Rust の `DragDropEvent::Enter` / `Over` / `Leave` / `Drop` を `aleph:library-native-drag` と `aleph:library-native-drop` で通知）。状態通知欄は空文字のとき非表示かつ高さ 0 とし、エラー発生時は次の一手（[ADR 0189](adr/0189-say-what-to-do-next-in-error-messages.md)）を添えて示す。

起動後に初めてライブラリを開いたとき、共有ライブラリが未設定か、設定先のフォルダが使えなければ、ネイティブのフォルダ選択ダイアログを開く。フォルダを選ぶと共有ライブラリに登録し、一覧を更新する。キャンセルすると設定を保ったままライブラリを表示し、その起動中はダイアログを自動で開き直さない。共有ライブラリが未設定または利用不能なあいだは、共有ライブラリを必要とするビュー（「フォント」「プロジェクトテンプレート」）の中央領域に empty state を表示し、「フォルダを選ぶ…」と「フォルダを作る…」を直接提示するとともに、「管理」ポップオーバーからも設定できる。[ADR 0152](adr/0152-prompt-for-a-missing-shared-library.md)、[ADR 0318](adr/0318-redesign-library-information-architecture-and-3-pane-layout.md)

「Aleph プラグイン」では有効状態と実行中の権限を管理する。Golem 用プラグインでは、プロジェクトのファイル配置とマニフェストの宣言を確認する。
「Golem 用 Wasm を追加…」でローカルの `.wasm` ファイルを選び、共有ライブラリの `plugins/` に追加する。同名のファイルがある場合は、追加するファイルの名前に番号を付ける。[ADR 0138](adr/0138-add-golem-wasm-from-the-library.md)
コピーは選んだ配置先ごとに計画し、適用前に配置先のパス、既存ファイルとの差、マニフェスト変更を表示する。既存ファイルとの比較はバイト列で行う。
適用時はコピー元と配置先を再検証し、異なる既存ファイルの上書きは確認の対象とする。

フォントの詳細欄は、選んだフォントで言語ごとの既定の見本文を表示する。入力した文字列、改行、空欄を表示に反映し、「既定に戻す」で言語の見本文に戻す。
見本文字列は所属する範囲ごとに保持し、同じ範囲の詳細欄とフォント見本で共有する。

ライブラリの見本文は Sofel で描く。同梱する Golem を入れ替えるときは `scripts/check-golem-specimen.sh` で、`tools.versions` が指定する実行ファイルの終了コード、診断、テキスト出力を新しいフォルダに記録する。テキスト出力で確認できるのは固定した入力の構文と評価までとする。原稿モードを追加するには、同じ実行ファイルで書体指定の組版結果を検査し、使い捨てのプロジェクトから外部へ入出力できないことを確かめる。[ADR 0267](adr/0267-probe-golem-capabilities-for-font-specimens.md)

「共有アセット」のフォント一覧は共有ライブラリ内のフォントを出す。[ADR 0161](adr/0161-refine-shared-library-layout.md)
「管理」ポップオーバーには、いまの共有ライブラリの見本のキャッシュの容量と「キャッシュを削除」を出す。見本のキャッシュは、`.ktav/specimens/` の見本のフォントと、`ktav cache clear` が消す展開済みのファイル（`.ktav/cache/fonts/` の `bundle-*` と `.extract-*`）である。容量はそれらのファイルの大きさの合計で、リンクはたどらない。削除はこの二つだけを消し、カタログの索引、共有アセット、取り込んだフォント、システムフォント、合成フォントとそのレシピを残す。削除の後に容量を数え直す。
カタログの見本を開くとき、同じ版のファイルが共有アセットか `.ktav/specimens/` にあり、SHA-256 が ktav の記録と一致すれば、取り出さずにそれを使う。無いか一致しないときは、その版だけを一時フォルダに取り出し、中身を確かめてから見本の保存先に移す。見本の取得は一件ずつ行うので、同じ版を同時に開くと二件めは一件めの取り出しを使う。削除の前に始まった取得は、削除の後に見本を置かず、ktav の展開済みのファイルも消してから、取り直すよう伝える。[ADR 0171](adr/0171-manage-the-font-specimen-cache.md) 一度照合した見本は、アプリを終えるまで共有ライブラリとフォントの ID ごとに覚え、ファイルの大きさと更新時刻が覚えた値と同じで、そのあいだにキャッシュを削除していなければ、`ktav show` と SHA-256 の照合を省いて使い回す。どれかが変わったときは、照合からやり直す。[ADR 0220](adr/0220-cache-library-family-names-and-specimens.md)

「検索」の検索対象は、すべて、カタログ、手元のフォント、取り込み済み、システムフォントから選べる。初期選択はカタログとし、切り替え時は検索語を保って検索し直す。結果には入手元を表示する。カタログ未取得でも「すべて」は一致するほかの入手元を出す。カタログの取得ボタンは検索対象が「カタログ」か「すべて」のときに出す。[ADR 0181](adr/0181-select-font-search-sources.md)

「検索」の待ちには上限があり、値は [予算の一覧](budgets.md)の「フォントの検索の待ち」の 10 秒である（[ADR 0327](adr/0327-never-leave-the-font-search-waiting-without-end.md)）。
検索のあいだは「検索しています…」を出す。ktav を動かすほかの操作が共有ライブラリの状態のロックを持っているときは、代わりに「ほかのフォントの操作が終わるのを待っています…」を出し、ロックを取れたら「検索しています…」に戻す。
上限を過ぎると、「検索が 10 秒で終わりませんでした。「もう一度検索」を押してください」と、「もう一度検索」のボタンを出す。ロックを待っていたときは、一文目の後に「ほかのフォントの操作が終わるのを待っていました。」を添える。検索がエラーで終わったときは、「フォントを検索できませんでした。「もう一度検索」を押してください」と括弧に入れた理由と、同じボタンを出す。
上限の後に届いた答えと、次の検索を始めた後に届いた前の検索の答えは捨てる。
Rust の側も同じ上限を持つ。上限はロックの待ちと ktav の実行を合わせた全体にかかり、過ぎると ktav をその子プロセスごと止めてエラーを返す。「合成フォント」で書体を探すときの ktav の検索にも、同じ上限がかかる。見つかった絵文字の書体を一つずつ検査する ktav の実行には、上限が無い。
検索ごとに番号を付け、始まり、ロックの待ちと取得、ktav の起動と終了、検索の終わりの時刻を、`aleph: font search <番号>: <段階> at <UNIX 時刻> (UNIX time)` の形で標準エラー出力に書く。検索の語は書かない。

検索結果の行のうち、同じ版とフェイスのファイルがこの端末にある行は、そのファイルで Sofel がファミリー名を描く。使うファイルは、共有アセット、`.ktav/specimens/` の見本、取り込み済みのフォント、中身とフェイスが一致するシステムフォントのどれかで、リンクはたどらない。ファイルが無い行と、ファミリー名の字形が欠けている行は、UI のフォントで出す。どちらの場合も、ファミリー名を文字として読み上げに残す。一覧を出すためにフォントを取得しない。描くファイルは検索のときに Aleph の側で決め、画面からはパスを受け取らない。描いた画像と描けなかったことは、アプリを終えるまで、描くファイルのパス、フェイス、ファイルの大きさと更新時刻、ファミリー名、ppem ごとに覚え、同じ組なら Sofel を動かさずに返す。覚える数は 4096 件までとし、超えたら全部を捨てて覚え直す。[ADR 0220](adr/0220-cache-library-family-names-and-specimens.md)
行には、取得の状態を「インストール済み」（同じ中身とフェイスがシステムフォントにある）、「追加済み」（共有アセットにある）、「見本取得済み」（`.ktav/specimens/` にある）のアイコンと読み上げのラベルで出す。状態は検索のたびに保存先と照らして決める。検索対象にシステムフォントを含まないときも、同じ検索語でシステムフォントを ktav に問い合わせて照らす。見本の取得が成功したときは、追加済みでない版の行に「見本取得済み」を、共有アセットへの追加が成功したときはその行に「追加済み」を、検索し直さずに足し、行のアイコンを描き直す。ファミリー名の描き方は次の検索まで変えない。[ADR 0220](adr/0220-cache-library-family-names-and-specimens.md)
ktav が `available` を偽で返した行は灰色にし、「フォントのファイルを読めません」と出して、クリックでもキーボードでも選べなくする。選んでいた行が使えない行に変わったときは詳細欄を閉じる。[ADR 0167](adr/0167-show-local-fonts-in-the-catalog.md)

### 見本の本と出版プロファイル

ライブラリの「見本の本」タブに、「縦組み文芸」「技術書」「新書」「学術書」「論文」「図録」の 6 用途 11 冊の見本を同梱し、通信なしで開ける。[ADR 0247](adr/0247-publication-library.md) 論文には人文系、理工系二段組、学位論文、「学会予稿（2段組）」「人文学・日本史紀要（縦組み）」「英語論文（ACL/IEEE風）」の 6 例を含め、英語論文には公式の投稿テンプレートではない見本であることを明記する。「見本を開く」は新しい作業先に複製し、同梱原本を読み取り専用に保つ。

見本の本の本文は、同梱の Noto Serif JP Regular（SIL Open Font License 1.1）で組む。見本の `style.toml` は `[fonts.body]` の `ja` にこのフォントを書き、複製した作業先の `fonts/` にフォントとライセンスの文を置く（[ADR 0326](adr/0326-give-sample-books-a-body-font-and-show-trial-errors.md)）。同梱のフォントが無いか SHA-256 が合わないときは、作業先に何も書かずにエラーにする。

「組版と panini 校正を試す」は新しい作業先に複製して本組、panini 校正、プリフライトを実行し、実験機能の全体設定や承認状態を変えない。再検査で解消した指摘と入稿条件の判定を分けて示し、未実行・失敗・指摘ゼロを区別する。

試しの組版か panini 校正が失敗したときは、失敗した段の名前、次にすること、道具が出した文を示す（[ADR 0326](adr/0326-give-sample-books-a-body-font-and-show-trial-errors.md)）。両方が失敗したときは、両方を示す。

試しの入稿条件は、見本を組めたときに `golem preflight` を動かし、その終了コードで決める。0 は「合格」、1 は「不合格」とし、「不合格」には golem の文を添える。組めなかったときは `golem preflight` を動かさずに「未実行」とする。`golem preflight` を動かせないか、ほかの終了コードで終わったときも「未実行」とし、その理由を添える。`preflight.toml` が無い見本では、golem が組み込みの `print` の設定で検査する。

「合格」で PDF/X-4 の検査（`pdf-x`）が働いていないときは、「合格（PDF/X-4 は未検査）」と示す（[ADR 0335](adr/0335-say-when-a-sample-trial-skips-the-pdf-x-check.md)）。その下に、PDF/X-4 で入稿する本では `preflight.toml` の先頭の説明に従って設定を直すという案内を、警告にはせずに出す。「不合格」と「未実行」では、どちらも出さない。

`pdf-x` が働くかは、試しと「再検査」のたびに、作業先の `preflight.toml` を読んで次の順で決める。

1. `[pdf-x]` に `severity` があれば、`off` のときは働かず、ほかの値のときは働くとする。
2. `severity` が無ければ、`based-on` が無いか `print` か `basic` のときは働き、ほかの値のときは働かないとする。`preflight.toml` が無いときは働くとする。
3. Aleph が `preflight.toml` を読めなければ、働かないとする。

見本の `preflight.toml` は、用途が「論文」の 6 冊では golem の組み込みの設定 `basic` を、ほかの 5 冊では `print` を基にし、どちらでも行のはみ出し（`overfull-lines`）をエラーにする（[ADR 0331](adr/0331-check-sample-books-with-preflight-keys-golem-accepts.md)）。PDF/X-4 の検査（`pdf-x`）は、どの見本でも `off` にする。見本が印刷所の指定する ICC プロファイルを持たないためである。したがって、見本の「合格」は、PDF/X-4 の要件を満たすことを意味しない。PDF/X-4 で入稿する本で変える箇所は、`preflight.toml` の注釈に書く。すでに複製した作業先の `preflight.toml` は書き換えない。

「CI に書き出す」は公式 Docker イメージの固定コマンドと GitHub Actions の差分を示し、利用者が選んだファイルだけを保存して既存のワークフローを無断で上書きしない。

「出版設定」ではレーベル、シリーズ、書籍、役割、著者の順に解決し、各層で「指定なし」を選べる。役割と著者は独立に選び、兼任時は著者を保って役割だけを切り替えられ、赤字の作成者や Git の作者を書き換えない。「校正」では panini の設定を「継承」「指定」「オフ」から選び、原稿と設定のハッシュが一致する結果だけを示す。資源の適用は SHA-256、配布条件、互換性と権限を Rust で検証してから新しい版へ原子的に切り替え、失敗・取消時は元の参照を保ち、旧版へ戻せる。

「検索」で取り込み済みの行を選ぶと、登録済みのコピーから見本を描画する。手元の登録フォントとシステムフォントでは、詳細欄に版とライセンスの状態を出し、利用可能であれば「共有アセットに追加」から共有アセットへ追加できる。このとき画面からはフォント ID のみを渡し、Rust 側が `ktav show` の結果からローカルファイルパスを検証・取得して `ktav import` で取り込む（[ADR 0306](adr/0306-add-searched-fonts-to-shared-assets.md)）。

「検索」でカタログの行を選ぶと、右側の詳細から見本用にフォントを取得し、Sofel で任意の文字列を描ける。見本用のファイルは `.ktav/` の管理領域に置く。[ADR 0162](adr/0162-preview-fonts-from-the-catalog.md) 「見本取得済み」か「追加済み」の行は、選ぶとボタンを待たずに見本を読み、見本の節に読みこみの状態を出す。「見本をダウンロード」のボタンは、どちらの状態も無い行と、自動で読んだ見本の取得に失敗した行にだけ出す。選んでいる行を共有アセットに追加したときは、見本を出していなければ見本を読む。見本を出している間に「スタイル」でフェイスを替えたときは、取得していない版でも取得する。[ADR 0220](adr/0220-cache-library-family-names-and-specimens.md)
「検索」と「取り込み」の詳細欄は、先頭にファミリー名と取得などの操作を同じ行にまとめ、直下に `--text-2` の 1 行メタデータ（スタイル、版、入手元、ライセンス）を置き、その下の「見本」に見本文字列、スタイル、描画を続けて出す。機能と可変軸の操作は見本の下の折りたたみ「機能と可変軸」に、パスや配置の詳細は折りたたみ「詳細・パス」に収め、出所とライセンスは「フォント情報」に出す。「スタイル」は Regular、Bold、Italic、Bold Italic を選べる。それぞれ、検索結果のうち同じファミリー、入手元、版の実際のフェイスに切り替え、見本文字列を保つ。実際のフェイスが無いスタイルは、下に書く軸で出せるときだけ選べる。選んだフェイスのスタイルが四つのどれでもないときは、その名前を先頭に出す。名前付きインスタンスで出すスタイルは無い。[ADR 0169](adr/0169-organize-the-font-specimen-and-expose-type-controls.md)、[ADR 0318](adr/0318-redesign-library-information-architecture-and-3-pane-layout.md)

「フォント情報」の下にはフォントごとのメモ欄「メモ」を置く。入力したテキストはデバウンス後、フォーカスアウト時、または別のフォントへの切替時に共有ライブラリ配下の `ktav/font-memos.json` へフォント ID 単位で保存し、同じフォントを選び直したときや再起動後に復元する。メモを空にして保存すると該当フォント ID のエントリを削除する。保存できないときは入力中の表示を保ったまま理由を通知する。[ADR 0305](adr/0305-add-memo-field-to-library-font-info.md)

詳細欄の先頭では、ファミリー名を左に、そのフォントで使える操作のボタンを右に、同じ行に並べる。ボタンの右端は先頭の欄の内側の右端にそろえ、フェイスと版の行はその下に出す。ボタンの種類と出す条件は変えない。詳細欄の幅が足りないときは、ボタンをファミリー名の下の行に折り返し、ボタンが一行に入らないときはボタンどうしも折り返す。見本文字列の入力欄の高さは、折り返した後の行の数に合わせ、2 行より低くしない。入力、貼り付け、削除のたびと、入力欄の幅が変わったときに高さを合わせ直す。入力欄にリサイズのハンドルは無く、入力欄が詳細欄より高くなったときは詳細欄をスクロールして読む。[ADR 0234](adr/0234-put-the-font-detail-actions-beside-the-family-name.md)

「検索」と「取り込み」では、上部ツールバーの下で一覧と詳細欄をそれぞれ別にスクロールする。一覧をスクロールしても、詳細欄の見出しは同じ位置に見えている。幅が 660px 以下のときは、ほかの種類の画面と同じく、一覧を上の行に、詳細欄を下の行に分け、それぞれ別にスクロールする。[ADR 0215](adr/0215-scroll-font-results-and-detail-separately.md)、[ADR 0318](adr/0318-redesign-library-information-architecture-and-3-pane-layout.md)

折りたたみ「機能と可変軸」の一覧は、見本のファイルを得たときに、見本の描画と同じファイルとフェイスの番号を `ktav font inspect --file PATH --face N` に渡して読む。取り込み済みのフォントでは見本を読み込んだとき、カタログのフォントでは見本の取得を終えたときである。それまでは「見本を取得すると、機能と可変軸を指定できます」と出す。一覧は保存せず、見本のファイルを得るたびに読み、読んでいる間に別のフェイスを選んだときは前のフェイスの一覧を捨てる。一覧を読む Tauri のコマンド `library_ktav_inspect` は、`library_ktav_specimen` がアプリの起動中に返したパスとフェイスの番号の組で、ファイルがいまもあるときだけ ktav を呼び、それ以外は ktav を呼ばずにエラーを返す。このコマンドはフォントを取得しない。[ADR 0198](adr/0198-list-font-features-and-axes-with-ktav-inspect.md)

機能の一覧は、`gsub` と `gpos` のすべてのスクリプトと言語の必須の機能と機能のタグを、重複を除いてタグの昇順に並べたもので、タグを引けない参照は除く。機能ごとに「既定」「オン」「オフ」を選べ、初めはどれも「既定」である。「既定」の機能は Sofel に渡さず、「オン」は `tag`、「オフ」は `-tag` として一覧の順に `--features` に並べ、「既定」でない機能が無いときは `--features` を渡さない。機能はタグと名前を併せて出す。名前は、`ss01` から `ss20` を「スタイルセット N」、`cv01` から `cv99` を「字形の変種 N」とし、ほかのタグは Aleph が持つ OpenType Layout tag registry の日本語の名前の表で引く。表に無いタグはタグだけを出す。[ADR 0198](adr/0198-list-font-features-and-axes-with-ktav-inspect.md)

可変軸は、軸ごとにタグ、登録された名前（`wght` の「太さ」、`wdth` の「幅」、`ital` の「イタリック」、`slnt` の「傾き」、`opsz` の「光学サイズ」）、いまの値、最小、既定、最大を出し、刻み 1 のスライダーと数の入力で変えられる。初めの値は既定の値である。数の入力は小数第 2 位までに四捨五入し、最小と最大の外の値はその端に丸め、数でない入力と空の入力は前の値に戻す。`--variations` には、値が既定と違う軸だけを `axes` の順に `tag=value` で並べ、値は末尾の 0 と小数点を省いて書く。既定と違う軸が無いときは `--variations` を渡さない。機能の選択か軸の値を変えると、最後の変更から 1,000 ミリ秒たってから見本を描き直す。[ADR 0198](adr/0198-list-font-features-and-axes-with-ktav-inspect.md)

「スタイル」の Regular、Bold、Italic、Bold Italic は、同じファミリー、入手元、版の実際のフェイスがあればそのフェイスで出し、無ければ選んでいるフェイスの軸で出せるかを次の表で決める。どちらでも出せないスタイルと、一覧を読み終える前、一覧を読めなかったとき、スタイルの名前が四つのどれでもないフェイスでは、軸で出すスタイルを選べない。`slnt` の軸では Italic を出さない。[ADR 0198](adr/0198-list-font-features-and-axes-with-ktav-inspect.md)

| スタイル | 選んでいるフェイスの条件 | 軸の値 |
| --- | --- | --- |
| Regular | Italic でなく、`wght` がある | `wght` を既定の値 |
| Bold | Italic でなく、`wght` の範囲が 700 を含む | `wght=700` |
| Italic | Italic であるか、`ital` の範囲が 1 を含む | Italic でなければ `ital=1` |
| Bold Italic | Italic であるか `ital` の範囲が 1 を含み、`wght` の範囲が 700 を含む | `wght=700`、Italic でなければ `ital=1` |

軸で出すスタイルを選ぶと、表の軸の値をスライダーに置き、ほかの軸と機能の指定は変えない。その後に軸を手で動かしても、スタイルの選択は変わらず、描画はいまのスライダーの値から作る。実際のフェイスに替えたときは、機能と軸の指定をすべて外し、新しいフェイスの一覧を読み直す。折りたたみの「機能と可変軸を既定に戻す」は、機能をすべて「既定」に、軸をすべて既定の値に、スタイルの選択を選んでいるフェイスのスタイルに戻し、見本文字列は変えない。[ADR 0198](adr/0198-list-font-features-and-axes-with-ktav-inspect.md)

`ktav font inspect` が失敗したとき（ktav が無い、終了コードが 0 でない、出力を読めない）は、折りたたみに「このフェイスの機能と可変軸を読めませんでした」と ktav のエラーのメッセージを出し、見本文字列、実際のフェイスで出すスタイル、描画はそのまま使える。成功したときは、`gsub` か `gpos` が `null` なら「機能の一覧を読めません」、`status` が `unreadable` なら「GSUB を読めません」か「GPOS を読めません」と出して、そのテーブルの機能を一覧に足さない。`status` が `missing` のテーブルは理由を出さずに足さない。`complete` が偽のときは読めた機能に「機能の一覧は途中までです」を添える。機能も可変軸も無く、読めないテーブルも無いときは「このフェイスには OpenType の機能も可変軸もありません」と出す。[ADR 0198](adr/0198-list-font-features-and-axes-with-ktav-inspect.md)
見本欄では「見本文字列」の複数行入力欄の下に描画結果を表示する。描画欄の幅を超える行は、その欄の中を横にスクロールして読める。[ADR 0164](adr/0164-refine-the-catalog-font-specimen-panel.md)
「検索」の詳細欄の見本は、最後の編集か IME の変換の確定から 1,000 ミリ秒たってから描き直す。編集のたびに待つ時間を数え直す。IME の変換を始めると、待っている描画と届いていない描画の結果を捨て、変換のあいだの文字は描かない。待つあいだと描くあいだは、同じフォントの前の見本を出し続ける。フォントを選んで詳細欄を開いたときの最初の見本と、入力欄を空にしたときの消去は待たない。「取り込み」の詳細、共有アセットの詳細と拡大表示、見本のタブは 120 ミリ秒のまま待つ。[ADR 0166](adr/0166-debounce-catalog-font-specimens.md)

「検索」か「取り込み」の詳細欄の「字形」は、選んだ書体 ID と共有ライブラリの状態ディレクトリを `ktav font batch inspect` に渡す。ktav が失敗したときは診断を表示する。書体を切り替えたりダイアログを閉じたりすると、前の要求の結果は表示しない。閲覧は読み取り専用で、変更列の適用は呼ばない。「字形」の閲覧と別名保存には、`font batch` を持つ ktav（[tett23/ktav ADR 0061: CLI からフォントの閲覧と変更列の適用を行う](https://github.com/tett23/ktav/blob/8f2adf9d80dbbbc6a2061a0ce8fb834e7091a75e/docs/adr/0061-expose-font-batches-to-cli-clients.md)）が要る。ktav の main にはあるが、これを含む ktav のリリースはまだ無い。同梱の ktav 1.0.0-rc7 は `font batch` を持たないので、いまは「字形」を開くと、設定の ktav が font batch を持たないことと、設定の「Golem・shem・ktav・Sofel」で font batch を持つ ktav を選ぶことを示し、括弧の中に ktav の診断の最初の行を添えて、字形を表示しない。[ADR 0269](adr/0269-apply-font-editor-batches-through-ktav.md)

ktav が字形を返すと、ダイアログは一枚の Canvas に、メニュー（「表示」と「選択」）、ツールバー（選択、移動、拡大、縮小、全体）、グリフ一覧、拡大図、プロパティとカーニングのペア、選択枠を描く。グリフ一覧の行はグリフ ID、名前と最初の文字コードを示し、行を選ぶとその字形を拡大図の全体に合わせて表示する。最初は U+0041 の字形を、無ければ一覧の最初の字形を選ぶ。プロパティは文字コード、グリフ ID、名前、UPM、基線（フォント単位の y = 0）、送り幅、左サイドベアリング、右サイドベアリング（送り幅から輪郭の右端を引いた値）と輪郭の形式を示し、縦組みメトリクスがある字形では垂直送りと上側サイドベアリングも示す。右サイドベアリングは整数に、選択点の座標は小数第 2 位までに丸めて出す。輪郭が無い字形では「輪郭なし」、読めない形式の輪郭では「この形式の輪郭を表示できません」と、プロパティに示す。輪郭の右端は制御点の範囲ではなく曲線そのものの範囲で求める。プロパティの欄はホイールでスクロールできる。[ADR 0251](adr/0251-canvas-font-editor.md)、[ADR 0296](adr/0296-follow-ktav-batch-v2-and-license-kinds.md)、[ADR 0364](adr/0364-show-metric-guides-and-handles-in-the-glyph-view.md)

拡大図はフォント単位の y 軸を上向きにして、基線を実線で、原点と送り幅の位置を破線で示す。二次の区間は始点、制御点一つ、終点を、三次の区間は制御点二つを持つ区間として描き、曲線上の点を塗った丸、保存された制御点を中空の四角、TrueType の連続する制御点のあいだの暗黙の中点を中空の丸で示し、制御点へのハンドルを線で結ぶ。ハンドルの線と制御点は専用の色で描き、その色は明暗のどちらのテーマでも、背景と字形の塗りの両方に対してコントラスト比を 3 以上とする。複合字形は、部品を配置した位置に輪郭、点、ハンドルを描く。部品の点も、単純な字形の点と同じく選べる。プロパティには、部品の名前、参照先のグリフ ID、移動量と変換行列を示す。点の番号で位置を合わせる部品と、循環や 32 段を超える参照で配置できない部品は「配置できない部品」に挙げる。[ADR 0251](adr/0251-canvas-font-editor.md)、[ADR 0364](adr/0364-show-metric-guides-and-handles-in-the-glyph-view.md)

拡大図には、次の基準の線と枠も描く。値は、ktav が `metrics` と `vertical_origin` で返すフォントの表の値である（[tett23/ktav ADR 0091](https://github.com/tett23/ktav/blob/main/docs/adr/0091-report-metrics-and-axis-values-in-batch-inspect.md)）。[ADR 0364](adr/0364-show-metric-guides-and-handles-in-the-glyph-view.md)

| 基準 | 値 | フォントに値が無いとき | 初めの表示 |
| --- | --- | --- | --- |
| x ハイト、キャップハイト | OS/2 の値 | x と H の輪郭の上端を推定として描く。その字形か輪郭も無ければ描かない | 欧文でする |
| アセンダー、ディセンダー | OS/2 の `sTypo` の値 | hhea の値を描く | 欧文でする |
| 仮想ボディ | 下端は BASE の `ideo`、上端は `idtp`。`idtp` が無ければ `ideo` に UPM を足した値 | CJK のフォントで `sTypoAscender` と `sTypoDescender` の差が UPM と等しければ、その二つ。ほかは 0.88 em と -0.12 em を推定として描く | する |
| 平均字面 | BASE の `icfb` と `icft`。無い辺は、仮想ボディとの間隔から OpenType の仕様の手順で求める | `icfb` が無いか仮想ボディが推定なら描かない | 漢字と仮名でする |
| 縦組みの送り | 原点の高さは VORG、送りは vmtx の値 | VORG が無ければ、輪郭の上端に上側サイドベアリングを足した高さを原点とする。VORG も輪郭も無い字形と、vmtx が無いフォントでは描かない | しない |

- BASE の値は、軸の向きごとに一つのスクリプトから取る。`ideo` か `icfb` を持つスクリプトを `hani`、`kana`、`DFLT` の順に探し、どれも持たなければ、BASE の並びで最初に持つものを使う。
- 仮想ボディの幅は BASE の縦組みの `idtp`、無ければ UPM とする。描く枠の左右の端は、原点と字形の送り幅とする。平均字面は、送り幅が仮想ボディの幅と等しい字形には枠を、ほかの字形には上下の端の線だけを描く。
- 「漢字と仮名」は、文字コードの Script_Extensions に漢字、ひらがな、カタカナのどれかを含む字形と、CJK のフォントで送り幅が仮想ボディの幅と等しい字形とする。ほかの字形を「欧文」とする。CJK のフォントは、ktav の `cjk` が真のフォントとする。
- 推定した値の線と枠は点線で描き、余白の名前の下に「推定」と、プロパティの値の後に「（推定）」と書く。
- ktav が `metrics` を返さないときは、基線と送り幅だけを描き、プロパティに「この ktav は基準の値を返しません」と示す。

線と枠の名前は、字形を描く領域の外の余白に置く。[ADR 0364](adr/0364-show-metric-guides-and-handles-in-the-glyph-view.md)

- 左の余白には線の名前を、右の余白には枠と縦組みの送りの名前を、下の余白には送り幅の線の名前「送り」を置く。字形を描く領域には文字を描かず、余白には字形と基準の線を描かない。
- 名前は線の高さに置く。重なるときは、線の上下の順のままずらし、線と短い線で結ぶ。余白の高さに収まらないときは、下の名前から省く。
- 見えている範囲の外にある線には名前を出さない。枠と縦組みの送りは、上端が範囲の外なら下端の高さに名前を置き、下端も外なら出さない。
- 名前の色は、背景に対してコントラスト比を 4.5 以上とする。

表示している基準の値は、プロパティの「基準」に示す。「出どころ」を押すと、値を取った表の名前か推定の求め方を値の下に示し、hhea と `usWin` の上下の値が `sTypo` と違えばそれも示す。[ADR 0364](adr/0364-show-metric-guides-and-handles-in-the-glyph-view.md)

「表示」のメニューと画面の外の操作ボタンで、x ハイトとキャップハイト、アセンダーとディセンダー、仮想ボディ、平均字面、縦組みの送り、点、ハンドル、出どころの表示を切り替える。[ADR 0364](adr/0364-show-metric-guides-and-handles-in-the-glyph-view.md)

- メニューでは表示しているものに ✓ を付け、操作ボタンでは `aria-pressed` で状態を示す。
- 切り替えていない種類は、字形ごとに表の「初めの表示」に従う。点とハンドルは初めから表示する。
- 切り替えた種類と出どころの開閉は、字形やフォントを変えても、ライブラリを別ウィンドウに移しても、画面を再読み込みしても、アプリを終えるまで保つ。
- 切り替えても、選んだ字形と点、拡大図の倍率と位置は変えない。「全体」は、表示している基準の線と枠も収まる倍率にする。

拡大、縮小、移動、点の選択は一つの表示行列とその逆行列を使う。拡大と縮小は、点を選んでいればその点を、ホイールではポインターの位置を、それ以外では拡大図の中央を動かさない。倍率を変えても選んだ点のフォント座標は変わらない。拡大図をクリックすると半径 6 px 以内で最も近い点を選び、選んだ点を選択枠で囲み、プロパティに座標と種類を示す。「移動」のツールか中ボタンでドラッグすると表示を動かす。カーニングのペアには選んだ字形を含む個別ペアと調整値を並べ、ペアを選ぶと左の字形の送り幅を調整前と調整後で示す。クラス、文脈、可変軸による条件つきのペアは件数だけを示す。ktav が位置調整を読めなかったときは、その理由を示す。[ADR 0251](adr/0251-canvas-font-editor.md)

入力と読み上げには、Canvas に重ねずに画面の外に置いた入力欄、ライブリージョンと操作のボタンを使う。入力欄はダイアログを開くとフォーカスを受け、IME の確定を含めて入力した最後の文字の字形を選ぶ。対応する字形が無ければ選択を変えず、その文字コードに字形が無いことを読み上げる。上下の矢印で字形を、Page Up と Page Down で一覧の一画面分を、左右の矢印で点を、Alt と上下の矢印でペアを選び、Command（Ctrl）と + か = で拡大、- で縮小、0 で全体を表示する。ライブリージョンは選んだ字形のプロパティ、点、ペアの調整前後を読み上げる。閲覧と取り消しでは編集したフォントを作らない。[ADR 0251](adr/0251-canvas-font-editor.md)

可変フォントでは、Canvas の上に、軸ごとのつまみと数の入力欄、「既定に戻す」のボタンを置く。初めの値は詳細欄の可変軸で選んだ値で、字形の画面で変えた値は詳細欄に写さない。値を変えると、輪郭、点とハンドル、基準、プロパティ、題名が変わり、選んだ字形、倍率と位置、表示の切り替えは変わらない。静的なフォントでは、つまみもボタンも出さない。[ADR 0364](adr/0364-show-metric-guides-and-handles-in-the-glyph-view.md)

フォントの全部の字形は、開くときに既定の軸の値で一度だけ読む。既定以外の値では、表示中の字形とその部品を `library_ktav_batch_glyphs` で読む。[ADR 0364](adr/0364-show-metric-guides-and-handles-in-the-glyph-view.md)

- Rust の側は、グリフ ID が 0 から 65,535 の整数で一つ以上あることと、軸のタグが 4 文字で値が有限の数であることを確かめ、`ktav font batch inspect --glyphs 一覧 --variations 軸の値 -- 書体ID` を呼ぶ。
- x ハイトかキャップハイトの値を持たないフォントでは、推定に使う x か H の字形も一緒に読む。
- 読み取りは一度に一つだけ動かす。その間に変わった途中の値は飛ばし、最後の値と字形を必ず読む。すべての軸が既定値なら読み取らず、初めに読んだものを使う。
- 新しい字形が届くまでは前の絵、題名、プロパティを残す。読み取りが 500 ミリ秒を超えたら、Canvas の下に「字形を読み込んでいます…」と示す。
- 読み取りに失敗したとき、その間につまみか字形の選択が変わっていれば、失敗を捨てて最後の選択を読む。変わっていなければ、つまみと字形の選択を今の絵のものに戻し、読めなかったことと理由を Canvas の下に示す。
- 初めの応答に `axis_values` が無い ktav では、既定の軸の値で表示し、つまみを無効にして「この ktav は軸の値を受けないので、既定の軸の値で表示しています」と示す。

題名は「ファミリー名 スタイル名（太さ 400）の字形」の形とする。括弧には `wght` の値と、既定値でないほかの軸の値を並べ、並べる値が無ければ括弧を省く。どれかの軸が既定値でなければスタイル名を出さず、スタイル名に含まれる「Italic」と「Oblique」だけを残す。[ADR 0364](adr/0364-show-metric-guides-and-handles-in-the-glyph-view.md)

既定以外の軸の値では編集欄を出さず、閲覧だけできることを示す。保存していない変更は、取り消しとやり直しの履歴とともに保ち、その件数と、表示に含めていないことを示す。既定に戻すと、変更を含む絵と編集欄が戻る。カーニングは既定の軸の値のものなので、既定以外ではプロパティにそのことを示す。[ADR 0364](adr/0364-show-metric-guides-and-handles-in-the-glyph-view.md)

ライブラリの「字形」ダイアログでは、送り幅の変更（`setAdvance`）と個別ペアのカーニング調整（`setPair`）を Canvas の下に並んだ編集欄から操作できる。閲覧専用の呼び出し（検証ページなど）には編集欄を出さない。変更列は、閲覧で ktav が返した原本の SHA-256 とフェイス番号に、版 1 または版 2（任意の可変軸指定 `axes`、および縦組み操作 `setVerticalAdvance`・`setVerticalPair` を含む）の操作（`addGlyph`、`replaceOutline`、`setAdvance`、`mapCharacter`、`setName`、`setPair` 等）を並べたものである（版 1 は `axes` を含まない）。編集欄の「送り幅を変更」「ペア調整を追加」「戻す」「やり直す」「試し組み」は元の閲覧データを書き換えずに Canvas の仮表示と試し組み文字列の字形列・各字形の送り・ペア調整量・合計送りを更新し、ktav の適用は呼ばない。手での一つの操作と、Emet が作った操作列の全体を、それぞれ戻すとやり直しの一段として持つ。試し組みは、その時点の変更列を記録する。別名保存は、`library_ktav_batch_apply` を通じて最後に試し組みした変更列を、原本の情報と操作の順を変えずに ktav に渡す。試し組みをしていないか、試し組みのあとに変更列を変えたとき、および保存先が空か相対パスのときは、ktav を呼ばずに保存しなかったことと理由を示す。既存の保存先は ktav 側で拒否し上書きしない。[ADR 0251](adr/0251-canvas-font-editor.md)、[ADR 0269](adr/0269-apply-font-editor-batches-through-ktav.md)、[ADR 0296](adr/0296-follow-ktav-batch-v2-and-license-kinds.md)

保存では、Rust の側が変更列を一時フォルダの JSON ファイルに書き、共有ライブラリの状態ディレクトリと書体 ID で `ktav font batch apply --to 保存先 -- 書体ID ファイル` を呼び、終わるとそのファイルを消す。保存先は絶対パスに限る。ktav がフォントと記録のパスを返すと、その二つを保存の結果として示す。ktav が操作番号つきの診断で変更列を拒むと、その操作番号を挙げて保存しなかったことと、試し組みでその操作を直すことを示し、括弧の中に ktav の診断を添え、保存を終えたとは示さない。ライセンスの事前検査の拒否や既存フォルダの拒否も、ktav の診断を添えて失敗として示す。一時ファイルのパスは示さない。[ADR 0269](adr/0269-apply-font-editor-batches-through-ktav.md)

「検索」でカタログの行を選ぶと、版とライセンスを確かめて公開フォントを追加できる。追加したフォントとライセンス文書は共有ライブラリの `fonts/` に置く。取り込んだコピー（`local/fonts/`）、展開キャッシュ（`cache/fonts/`）、見本キャッシュ（`specimens/`）は共有ライブラリの `.ktav/` に置く（[ADR 0154](adr/0154-manage-shared-fonts-with-ktav.md)）。一方、カタログ本体と検索索引（`current.zip`、`search-index.v2`、`verified-index.v2`）の配置先は、設定の `ktavCatalogDir` が非空文字列ならそのフォルダ、未設定または空文字なら `ktav` の OS 既定ディレクトリの下の `catalog` サブディレクトリ（macOS は `$HOME/Library/Application Support/ktav/catalog`、Linux は絶対パスの `$XDG_DATA_HOME/ktav/catalog` または `$HOME/.local/share/ktav/catalog`、Windows は `%LOCALAPPDATA%\ktav\catalog`）を解決し、共有ライブラリを使う全 `ktav` 呼び出し（`clear_specimen_cache` の `ktav cache clear` を含む）と出力確認（`output_font_ktav`、`libraryDir` 未設定時は `--state-dir` を省いて `--catalog-dir` のみ）へ `--catalog-dir` で直接渡す。[ADR 0317](adr/0317-share-default-ktav-catalog-state.md)
`ktavCatalogDir`、OS 既定カタログ先、`current.zip` による `catalog_available` 判定、および取り込み済みフォント見本はシンボリックリンクを辿らずに検証し、`ktav` が `--catalog-dir` を拒否したときや既定カタログ先を解決できないときはフォールバックせずエラーを返す。[ADR 0317](adr/0317-share-default-ktav-catalog-state.md)

ローカルのフォントは、ファイル選択またはドロップで複数のファイルや ZIP をまとめて取り込める。取り込んだフォントはライセンスの状態とともに「取り込み」に表示する。[ADR 0168](adr/0168-import-font-batches-and-zip.md)
一つの ZIP は最大 2,048 項目まで受け付ける。圧縮前後のバイト数はそれぞれ 512 MiB を上限とする。Adobe の Source Serif 4.005R Desktop ZIP では、152 項目、ZIP のサイズは 17,634,695 バイト、展開後の申告サイズは 34,322,743 バイトだった。
取り込めなかったファイルがあると、操作したウィンドウのトーストに失敗の理由が出る。ファイル名が分かる場合は併記する。[ADR 0172](adr/0172-report-library-import-failures-in-a-toast.md)

「取り込み」で書体を選ぶと、ktav に登録したコピーの該当フェイスで Sofel が見本を描画する。右側の詳細で見本文字列を編集でき、書体を選び直しても入力した文字列を保つ。コピーを読み込めない場合や描画に失敗した場合は、詳細欄に理由を表示する。[ADR 0180](adr/0180-preview-imported-fonts.md)

「合成フォント」では、六つの文字種ごとに元のフォントと調整値、任意の可変フォント軸座標（`wght=600` の形式）を指定できる。特例文字の設定も追加できる。「仮想合成として作成」を選ぶと、検索元に「システムフォント」が加わり、物理フォントファイルを生成しない仮想合成フォント（`virtual-composite.toml`）を作成できる。[ADR 0155](adr/0155-compose-fonts-from-the-library.md)、[ADR 0295](adr/0295-follow-ktav-virtual-composite-and-axes.md)

「絵文字」では、元の六つの文字種に単色の絵文字書体を追加できる。既定は「使わない」である。検索結果のうち絵文字の写像とアウトラインがあり、カラー描画用のテーブルが無く、ktav が合成できると判定した書体を候補にする。絵文字書体を指定すると合成レシピに `emoji` の行を追加し、書き出し前に ktav が合成の事前検査を行う。[ADR 0268](adr/0268-preview-local-emoji-separately-from-composition.md)

macOS の「この Mac でプレビュー」には、設定した ktav が Core Text で描けると判定した Apple Color Emoji のフェイスを出す。書体を選んで見本を描くと、入力した文字列を一続きで描いた PNG を表示する。描画できない場合は ktav の診断を出す。書体や文字列を変えた場合と画面を閉じた場合は古い結果を捨てる。プレビューの PNG は共有ライブラリに保存せず、プレビューを選んでも合成レシピは変わらない。[ADR 0268](adr/0268-preview-local-emoji-separately-from-composition.md)

新しく作る合成フォントは、共有ライブラリの `fonts/composites/<ファミリー名>/` に保存する（実体合成では `font.ttf` または `font.otf`、仮想合成では `virtual-composite.toml`）。共有アセットで合成フォントを選び、「レシピ」を開くと、フォントと同じフォルダにある `composition.json` から、元の書体を指す ID と調整値、可変軸、特例文字を表示する。[ADR 0158](adr/0158-inspect-composite-font-recipes.md)、[ADR 0295](adr/0295-follow-ktav-virtual-composite-and-axes.md)

「別ウィンドウで開く」はライブラリをメインウィンドウのタブから切り離す。「タブに戻す」または別ウィンドウを閉じると、メインウィンドウのタブへ戻る。[ADR 0137](adr/0137-detach-the-library-window.md)
表示先を変えても、検索と絞り込み、選択した項目、見本文、未適用のコピー先選択を保つ。
独立ウィンドウの表示中にライブラリを開くと、既存のウィンドウを前面に出す。独立ウィンドウで選んだ Emet やマニフェストはメインウィンドウで開く。

「画像」では PNG、JPEG、SVG、PDF を所属と相対パスで識別する。詳細欄には PNG、JPEG、SVG の見本を表示し、PDF は Finder で表示できる。共有ライブラリまたはプロジェクトの `images/` に配置する前に既存ファイルとの差を確認する。[ADR 0149](adr/0149-manage-image-assets-in-the-library.md)

「プロジェクトテンプレート」では、登録済みワークスペースの Golem プロジェクトに名前を付け、共有ライブラリの `templates/<名前>/` に保存する。「このテンプレートから作成」で、登録済みワークスペースのルートに新しいプロジェクトを作る。コピーには `.git`、`.aleph`、プロジェクト直下の `build/` を含めない。コピーの対象にシンボリックリンクがある場合や配置先が既に存在する場合は、コピーを中止する。[ADR 0150](adr/0150-manage-project-template-assets.md)

「テンプレートワークスペースを開く」を選ぶと、共有ライブラリの `templates/` をメインウィンドウのワークスペースとして開く。テンプレートの一覧を独立ウィンドウに表示している場合も、編集先はメインウィンドウで開く。このワークスペースはワークスペースの切り替えメニューにも表示する。初めて開くときにフォルダがなければ作成し、既存のシンボリックリンクはたどらない。[ADR 0151](adr/0151-edit-templates-in-a-workspace.md)

ワークスペースバーには「テンプレートワークスペース」と表示する。ファイルツリー、エディタ、プレビュー、ビルドと新規プロジェクトの作成には、既存のワークスペースと同じ操作を使う。直下に作った Golem プロジェクトはライブラリのテンプレート一覧に出る。テンプレートのファイルを保存すると、その後に作るプロジェクトに変更が反映される。登録元と作成済みのプロジェクトには変更が反映されない。

テンプレートワークスペースを開いても、通常のワークスペースの登録や「このテンプレートから作成」の配置先は増えない。共有ライブラリの設定を解除したり切り替えたりすると、以前のテンプレートワークスペースは切り替えメニューの候補から外れる。

### フォントライブラリの受けいれ試験

macOS の開発用ランチャは、メインウィンドウを一つ開き、「フォント検証」タブを表示する。合成と絵文字プレビュー、字形の閲覧には、製品と同じ UI 部品を使う。タブの iframe は不透明オリジンで起動し、親は専用ポートで受け取った書体検索、絵文字候補の検索、絵文字の描画、字形の読み取り、合成の要求を検証して Tauri に渡す。[ADR 0270](adr/0270-isolate-the-font-library-acceptance-fixture.md)

ランチャには検証用ライブラリと ktav の実行ファイルを指定する。指定したライブラリの `.ktav/catalog/current.zip` を新しい一時ライブラリにコピーし、実行ごとに作るプロファイルにそのライブラリと ktav のパスを保存する。合成結果は一時ライブラリに書き出す。通常のアプリのビルドにはこのタブを含めない。[ADR 0270](adr/0270-isolate-the-font-library-acceptance-fixture.md)

## 共有ライブラリとアセット

共有ライブラリに登録したファイルを[アセット](glossary.md#ライブラリの用語)と呼ぶ。フォント、プラグイン、関数の共有は [ADR 0014](adr/0014-shared-library-and-assets.md) に従う。

- **共有ライブラリ** は、設定の「共有ライブラリ」で選ぶ一つのフォルダで、`fonts/`、`plugins/`（`.wasm`）、`functions/`（`.emet`）を置く。設定の「作る」で、選んだ場所に `Aleph Library` と三つのフォルダを作る。設定の「共有ライブラリ」の「ktav のカタログフォルダ」の行には、解決済みのカタログ先（OS 既定か明示設定かの区別付き）と `current.zip` の有無と容量・バイト数を表示し、「選ぶ」（`choose_ktav_catalog_dir`）と「デフォルトに戻す」（空文字へ戻す）で切り替えられる（[ADR 0317](adr/0317-share-default-ktav-catalog-state.md)）。
- プロジェクトにはコピーして入れる。プラグインを入れると、`manifest.toml` に `[plugins.<名前>]` と `path = "plugins/<名前>.wasm"` の宣言がなければ足す。関数の `@import` は書き手が書く。
- **フォント**：プロジェクトのシートを初めて開いたときと、`golem new --no-fonts` で作ったときに、`style.toml` が指すフォントのうちプロジェクトにないものを、共有ライブラリから同じ名前のものを探してコピーする。コピーしたときは、`LICENSE` で始まるファイルも `fonts/` にコピーする。メニューの「共有ライブラリのフォントをコピー」でも行う。右サイドバーの「このプロジェクトの共有ライブラリ」では、共有ライブラリが設定済みで `style.toml` が指すフォントに不足が 1 件以上あるときだけ「不足フォントをコピー」を出し、実行後にツリーとサイドバーと診断を更新する。コピー後も共有ライブラリに無いフォントが残るときの通知には「ライブラリで開く」ボタンを付け、トーストが消えた後も下部パネルの「通知」タブからフォント一覧を開ける（[ADR 0315](adr/0315-copy-missing-fonts-from-diagnostics.md)）。
- 右サイドバーの「共有ライブラリ」には、開いているプロジェクトでの状態だけを出す。
- ファイルツリーでアセットにできるファイルを右クリックし、「書き出し」の「共有ライブラリにコピー」を選ぶと、対応するフォルダへコピーする。内容が異なる同名のアセットがあるときはエラーを示す。[ADR 0163](adr/0163-copy-tree-assets-to-the-shared-library.md)
- ライブラリまたは右サイドバーの共有ライブラリにファイルを落とすと、拡張子で振り分けて共有ライブラリにコピーする（`.wasm` は `plugins/`、`.emet` は `functions/`、`LICENSE` で始まるファイルは `fonts/`、PNG、JPEG、SVG、PDF は `images/`）。フォントは ktav で取り込む（[ADR 0154](adr/0154-manage-shared-fonts-with-ktav.md)）。扱えないファイルは通知で知らせる。
- `.gm` のエディタに画像（PNG、JPEG、SVG、PDF）を落とすと、プロジェクトの `images/` にコピーし、落とした行の後に `@figure images/<名前> alt="<名前>"` と字下げした「キャプション」の行を差し込む。同じ名前があれば、`-2`、`-3` を付けて上書きしない。
  - パスは、golem が一つの語として読めるなら、そのまま書く。半角の空白、タブ、改行、復帰（CR）、`]`、`:`、`|`、`=`、`[`、`"`、`\`、`%` のどれかを含むなら、`@figure "images/図 一.png" alt="図 一"` のように `"` で囲む。`alt` はいつも `"` で囲む。囲んだ中の `"`、`\`、改行の前には `\` を置く（[ADR 0337](adr/0337-quote-figure-paths-golem-cannot-read-as-words.md)）。
  - 復帰（CR）を含む名前と `data:` で始まるパスも、同じ書き方で差し込む。golem が読めないときは、golem の診断が出る。
- Finder やほかのアプリケーションから、ファイルの URL かファイルのパスとして落としたファイルとフォルダを、ツリーで受けいれる（[ADR 0078](adr/0078-accept-drops-on-the-tree.md)）。落とす先は、フォルダかプロジェクトの行ならそのフォルダ、ファイルの行ならそのファイルのフォルダ、行の無い場所なら開いているワークスペースのフォルダである。ツリーの上をドラッグしているあいだは、落とす先のフォルダの行とその中の行の背景の色を変え、行の無い場所の上ではツリー全体の枠の色を変える。
  - 落としたものは、移動せずにコピーする。フォルダは中身ごとコピーする。コピー元の中のシンボリックリンクはたどらず、コピーしない。名前が `.DS_Store` のファイルもコピーしない。
  - 落とす先に同じ名前のものがあれば、落としたものの名前だけに `-2`、`-3` を付ける（ファイルは拡張子の前、フォルダは名前の後ろ）。フォルダの中の名前には付けない。名前が空いているかの確かめと作ることは、Rust の側で一度に行う（ファイルは `create_new`、フォルダは `create_dir`）。そのため、同じ落とす先に二つのコピーが同時に走っても、互いを上書きしない。
  - `.gm` をプロジェクトに落としても、`manifest.toml` の `chapters` には足さない。
  - コピーは Rust の `copy_dropped` が、メインスレッドの外（[ADR 0062](adr/0062-run-programs-off-the-main-thread.md)）で行う。コピー元はすべて一覧してからコピーし、落とす先に書けるかとコピー元を読めるかを、今の範囲の検査で確かめる。コピーのあいだもエディタとツリーを使え、次のドロップは前のコピーを待たずに始まる。
  - フォルダをそのフォルダ自身かその中に落としたとき、コピー元を読めないとき、落とす先に書けないときは、そのものをコピーしない。一つの失敗で、ほかの落としたもののコピーは止めない。途中で失敗したフォルダは、それまでにコピーした中身を残す。
  - コピーを始めてから 500 ms たっても終わらないときは、進み具合の通知を消えない通知で出す。落とす先のフォルダの名前、コピーした件数と全体の件数、進み具合の棒を出す。棒の長さは、コピーしたバイト数を全体のバイト数で割った値で、全体が 0 バイトのときは件数で割った値とする。Rust の側は、進み具合を 0.1 秒に一度を超えない間隔で `aleph:copy-progress` の事象として送る。通知を閉じても、コピーは止まらない。
  - 終わったら、コピーしたものの名前と、失敗したものの名前と理由を一つの通知にまとめ、進み具合の通知と置き換える。失敗が無ければ情報の時間で消える通知、一部が失敗すれば警告の、すべてが失敗すればエラーの消えない通知とする。その後でツリーを読み直し、落とす先のフォルダを開く。
- ツリーの画像（PNG、JPEG、SVG、PDF）の行を押したまま 4 ピクセル以上動かすと、ドラッグになる（[ADR 0018](adr/0018-drag-image-from-tree.md)）。`.gm` のエディタの上では差し込む位置に線（縦書きでは行の左の縦の線）を出し、離すとポインタの下の行の後に `@figure` と字下げしたキャプションの行を一回の変更として差し込む。その章と同じプロジェクトの画像はコピーせずにプロジェクトのルートからのパスを書き、ほかの画像は `images/` に名前の衝突を避けてコピーしてから書く。パスと `alt` は、画像を `.gm` のエディタに落としたときと同じ書き方で書く（[ADR 0337](adr/0337-quote-figure-paths-golem-cannot-read-as-words.md)）。`.gm` でないエディタとプロジェクトの外の `.gm` では差し込まず、理由を知らせる。縦書きのエディタにも差し込める（[ADR 0019](adr/0019-one-editor-for-both-writing-modes.md)）。Esc で取り消す。動かさずに離せば、今までどおり画像を開く。
- `@figure` を差し込むとき、文字のある行の後なら前に空行を置き、続く行が空行でなければ後にも空行を置く。

## ビルド

映すタブのシートの Golem のプロジェクトを、Aleph から `golem build` でビルドする（[ADR 0058](adr/0058-build-from-aleph.md)）。

- ツールバーのビルドのボタン（金槌）か `project.buildOptions`（「ビルドの設定」）で、ポップアップを開く。ターゲット（すべて、pdf、html、epub、text、および `manifest.toml` の `[pdf-outputs.<name>]` が定める `pdf:<name>`、既定はすべて）、プロファイル（dev、prod、既定は dev）、トンボ（なし、日本式、西洋式、既定はなし。ターゲットがすべてか pdf か `pdf:<name>` のときだけ出す）を選び、「ビルド」で走らせる。「build/ を Finder で表示」で出力のフォルダを開く。`build/` が無ければ、「まだ書き出していません。「ビルド」を押してください」と知らせる（[ADR 0377](adr/0377-keep-previews-out-of-the-build-folder.md)）。Esc、フォーカス喪失、ポップアップの外の主ボタン押下、またはビルドのボタンの再押下で閉じ、閉じた時点で直ちに監視を解除する（[ADR 0287](adr/0287-support-named-pdf-outputs.md)、[ADR 0314](adr/0314-dismiss-popovers-on-outside-press-and-blur.md)）。
- 選んだものは `ui` の `buildOptions` に残し、形の違う値と `manifest.toml` から消えた `pdf:<name>` は既定の `all` に戻す。`project.build`（「ビルド」、⇧⌘B）は、ポップアップを開かずに残した選択でビルドする。
- `project.build`、`project.reviewOutputFonts`（「出力フォントを確認…」）、`project.buildOptions` は、映すタブのシートのプロジェクトを対象にする。プレビューのタブやプロットのタブを選んでいるあいだも使え、映すタブのシートがプロジェクトに入っていないときと、映すタブが無いときは使えない（[ADR 0344](adr/0344-enable-build-commands-for-the-followed-sheet.md)）。
- 引数は `golem build --format json --no-notices --profile <p>` に、すべて以外なら `--target <t>`、トンボがなし以外でターゲットがすべてか pdf か `pdf:<name>` なら `--marks <m>` を足す。
- 同じプロジェクトのビルドは一つずつ走らせ、走っているあいだの頼みは、終わったあとの一回にまとめる。`build/` には書かないプレビューの `golem build`（本文とページ）も、同じ順番に入れて一つずつ走らせる。
- PDF、HTML、EPUB のビルドでは、Golem が提示したフォントの実体、フェイス、用途について、Rust が ktav の判定とファイルの SHA-256 を照合する。ビルド設定の「出力フォントを確認…」では、使用する版を確定してプロジェクトに記録する。明示的に確定した版が変わった場合は、再び確定するまで停止する。[ADR 0178](adr/0178-check-font-licenses-and-digests-before-output.md)
- ただし、ktav がプロジェクトのフォントの隣のライセンス文書で使用を認めたフォントは、版を確定しなくても出力に使う。条件は、ktav の判定の `selection_basis` が `project_document`、ID が `project:` で始まり、ktav が確かめたパスが出力に使うフォントのパスと同じで、根拠の文書が一つ以上あり、どれも SHA-256 が空でなくプロジェクトの中の相対パスであることである。この ID は `ktav search` の結果に出ないため、「出力フォントを確認…」の候補には出さない。個別許可のある判定と、`project:` でない ID の判定は、この例外に当たらない。根拠の文書の SHA-256 は、Golem のビルドを認める前と成果物を公開する前に確かめ、違えば「<パス> の SHA-256 が、ktav で確かめたときと違います。元のファイルに戻してから、もう一度ビルドしてください」で止め、以前の成果物を残す。[ADR 0320](adr/0320-accept-fonts-verified-by-project-license-documents.md)
- 出力フォントの照合では、設定した共有ライブラリのフォルダが使えれば、その `.ktav` の状態で ktav を動かす。設定先が存在しないか、フォルダ以外を指すときは、共有ライブラリを未設定のときと同じく、共有ライブラリの状態を渡さずに ktav を動かす。そのため、プロジェクトのフォントだけを使う原稿は、設定先が使えなくても組める。承認済みの版が共有ライブラリのフォント（ID が `import-` か `local-` で始まる）で、ktav がその版を見つけられず、出力も認めないときは、ライブラリの「管理」でフォルダを選びなおすよう求める文で新規出力を止める。ビルドやプレビューの途中では、フォルダ選択ダイアログを開かない。[ADR 0329](adr/0329-build-with-project-fonts-when-the-shared-library-is-missing.md)
- 版の候補には、ktav の `search` が配布元（`source`）を返さないフォント（ローカルの索引のフォントなど）も含める。候補の説明では、配布元の位置に「配布元: 記録なし」と書く（例：「Example · Regular · 配布元: 記録なし」）。配布元が無いことは、候補から外す理由にも出力を止める理由にもならず、出力してよいかは ktav の判定と個別許可の照合で決まる。[ADR 0275](adr/0275-accept-fonts-without-a-source-as-output-candidates.md)
- 選択不可、検査不能、必要なライセンス文書の不一致や欠落、フォントの差し替えがある場合は、以前の成果物を保って新規出力を止める。検査が通ったときは、Golem が作業先に生成した成果物を公開前に再検査する。「すべて」のビルドは一件の拒否で全体を止める。マニフェストに `[targets.markdown]` があるときの Markdown の出力も、同じ手順で `build/markdown/` に置く（[ADR 0330](adr/0330-build-output-previews-in-a-folder-rust-chooses.md)）。出力を生成するプレビューにも同じ検査を適用する。[ADR 0178](adr/0178-check-font-licenses-and-digests-before-output.md)
- 「出力フォントを確認…」は、今回の出力に使うフォントを一覧にする。ファミリー、フォルダ、状態、理由が同じフェイスと用途は一行にまとめ、「規約が変わった」「規約を読む」「使えない」「版が未定」「使える」の順に並べる。「使える」かどうかは、ビルドと同じ検査で決める。ktav は太さの名前を返さないので、フェイスはファイル名の末尾の `-Bold` のような語で示し、無ければファイル名で示す。[ADR 0365](adr/0365-permit-fonts-after-reading-their-terms.md)
  - 許可できないフォントには、許可のボタンを置かず、日本語の理由と次の一手を出す。「詳細」には、パス、フェイス番号、SHA-256、ktav の理由コードと英文を出す。
  - 「版を選ぶ…」は、使用する版を確定する操作を開く。版の候補が一覧に無ければ、ktav で検索してから開く。
- ktav が許可の対象としたフォントでは、「規約を読む…」で規約の全文と許可の入力を一つの画面に出す。規約の欄の文は変えられず、矢印キーと Shift+矢印キーでも選べる。[ADR 0365](adr/0365-permit-fonts-after-reading-their-terms.md)
  - 規約は、フォントと同じフォルダの文書、フォントに書かれた説明、配布元の URL、著作権表示、標準の全文の順に、同じ文を一度だけ並べる。一部のフェイスだけにある文には、当てはまるフェイスを添える。
  - ktav が本文を返さない文書と、ktav が挙げた隣の `.txt` と `.md` の文書は、1 MiB 以下なら Aleph が読む。BOM のある UTF-8 と UTF-16、BOM の無い UTF-8、Shift_JIS の順に試す。読めない文書とほかの形式の文書は、「この画面では表示できません」と「Finder で表示」のボタンを出す。
  - 用途ごとに「許している」「この文だけでは分からない（ほかの方法で確かめた）」「禁じている」から選ぶ。初めはどれも選んでいない。「許している」は規約から選んだ文が一つ以上、「この文だけでは分からない」は補足があるときに保存できる。「禁じている」と答えた用途は保存しない。
  - 根拠には、答え、選んだ文と出所、補足、確かめた日付を書く。選んだ文は一つ 2,000 文字、根拠の全体は 8,000 文字までとする。
  - 一行のフェイスと用途をまとめて保存する。Golem の計画の確認は保存の操作ごとに一回とし、許可はフェイスと用途ごとに分けて ktav に渡す。ktav が途中の一件を断ると、保存できた許可を残して止め、残ったフェイスと用途を一覧に出す。
  - ファイルを差し替えたフォントの許可を保存すると、前のファイルに選んだ版の記録を消す。
- 許可した後に規約が変わると、ビルドを止めて以前の成果物を残す。「規約を読み直す…」は、今の規約と前に保存した根拠を並べ、入力を空にして開く。表示してから保存するまでに規約が変わったときは、保存せずに規約を読み直した画面を出す。[ADR 0365](adr/0365-permit-fonts-after-reading-their-terms.md)
- 「許可の内容…」は、許可したフェイス、用途、根拠、今の規約を見せ、用途ごとに許可を取り消す。フォントのファイルを差し替えたときは、前のファイルへの許可もここで取り消せる。[ADR 0365](adr/0365-permit-fonts-after-reading-their-terms.md)
- 許可と共有用の根拠は、Git で追跡するプロジェクトの `.ktav/font-permissions.json` に保存する。同じフォントと文書があれば、別のチェックアウトでも再登録せずに使える。公開前に、利用した許可が取り消されていないことを再確認する。[ADR 0179](adr/0179-confirm-output-permission-for-one-font-edition.md)
- 規約を読んで許可する操作には、`ktav license permission add` に `--reviewed-terms` のある ktav が要る。規約文を持つフォントを古い ktav が断ったときは、ktav が古いことを一覧に示す。[ADR 0365](adr/0365-permit-fonts-after-reading-their-terms.md)
- 検査を通った成果物は、ビルドしたターゲットの出力フォルダにだけ置く。出力フォルダは、`pdf:<name>` が `build/pdf-outputs/<name>/`、ほかのターゲットが `build/<ターゲット>/`、ゲラのビルドが `build/galley/` である。出力フォルダの中身は新しいものに替え、`build/` のほかのファイルと、`build/pdf-outputs/` のほかの名前のフォルダは残す。Golem が出力フォルダの外にファイルを作ったときと、`build/pdf-outputs` がフォルダでないときは、`build/` を変えずに止める。[ADR 0332](adr/0332-publish-named-pdfs-after-their-font-check.md)
- 名前付き PDF のビルドと「出力フォントを確認…」には、フォントの計画に名前付き PDF を載せる Golem（[tett23/golem ADR 0775](https://github.com/tett23/golem/blob/main/docs/adr/0775-list-named-pdfs-in-the-font-plan.md)）が要る。求めた `pdf:<name>` が計画に無ければ、使用を許可せずに止め、Golem を対応版にするよう求める。[ADR 0332](adr/0332-publish-named-pdfs-after-their-font-check.md)
- **書き出しの後に変わったファイル**：`build/` にある成果物ごとに、書き出した後にプロジェクトのファイルが変わったかを一行で示す（[ADR 0378](adr/0378-list-what-changed-since-an-export.md)）。「ビルド」と「ゲラ PDF を書き出す」で `build/` に置くことを、書き出しと呼ぶ。
  - 行は、ポップアップの「build/ を Finder で表示」の上と、ビルドログの生成ファイルの一覧に出す。ステータスバーには出さない。どの状態でも、書き出しと Finder での表示は止めない。
  - 行には、ターゲット、プロファイル、トンボ（付けたとき）、書き出しを始めた時刻、状態を並べる。今年でない時刻には年を付ける。`build/` にフォルダの無いターゲットは出さない。Golem のターゲットに無いフォルダ（`galley`、`cover` など）は、フォルダの名前で出す。
  - 状態は、次の表の上の行から順に当てはめる。ファイルは、プロジェクトからのパスで五つまで出し、残りは「ほか n 件」とする。

    | 条件 | 文 |
    | --- | --- |
    | 記録が無い、読めない、版が違う | 分かりません（書き出しの記録がありません） |
    | 成果物のファイルの組か SHA-256 が記録と違う | 分かりません（書き出しの後に、成果物が替わっています） |
    | 比べるファイルが変わった、または保存していない編集がある | 書き出しの後に n 件変わりました: 〈ファイル〉 |
    | 書き出しのあいだに変わったファイルがある | 分かりません（書き出しのあいだに変わりました: 〈ファイル〉） |
    | 読めないファイルがある | 分かりません（読めません: 〈ファイル〉） |
    | Golem の実行ファイルの属性が違う | 分かりません（書き出しの後に Golem が替わりました） |
    | どれでもない | 書き出しの後に変わったファイルはありません |

    成果物に読めないファイルがあるときは、二行目の代わりに「読めません」とし、`build/` からのパスを出す。
  - 比べるのは、プロジェクトの全ファイルである。`.gitignore` にはよらない。シンボリックリンクは、書かれたパスを比べ、先をたどらない。次は比べない：ルートの `build/` と `.aleph/`、名前が `.aleph-` で始まるもの、`.git`、`.golem/`（`.golem/redlines/` は比べる）、`.DS_Store`。
  - Rust の側は、書き出しを始める前に全ファイルの属性を読み、成果物を置いた後に、別のスレッドで SHA-256 を計って記録する。書き出しは、記録を待たない。成果物の SHA-256 は、`build/` ではなく作業先から計る。前の記録は、成果物を置いた直後に消す。記録できなくても、書き出しの結果は変えない。`text` だけの書き出しは、Golem が作業先を通さずに書くので、記録しない。
  - 記録は、アプリのキャッシュの `build-records/〈プロジェクトの正規のパスの SHA-256〉/〈ターゲット〉.json` に置く。`pdf:〈名前〉` は `pdf-outputs/〈名前〉.json` とする。版（1）、始めた時刻、プロファイル、トンボ、Golem の属性、入力（ファイルの SHA-256 と属性、リンクに書かれたパス）、成果物の SHA-256、書き出しのあいだに変わったファイルを持つ。
  - 属性は、大きさ、更新時刻、属性の変更時刻（ctime）、ファイルの番号である。プロジェクトが APFS にあれば、属性が同じファイルの中身を計りなおさない。ほかのファイルシステムと Windows では、書き出しを始める前にも SHA-256 を計り、いつも中身を計る。
  - 画面は、記録を書き終えたとき、行を出したとき、行を出したままウィンドウが前に来たときに、コマンド `export_states` で確かめる。行を出しているプロジェクトのファイルの編集、保存、ディスクでの変更を受けると、前の状態をすぐに取り下げて確かめなおす。答えが出るまでは「確かめています」と出す。行は `role="status"` の要素に置く。
- ステータスバーの lint と preflight の右に「● build」を出す。走っているあいだは、500 ミリ秒を超えるまで前の結果のままとし、超えたら回る印と「build　12 秒」のような経過の秒を、薄くせずに出す（[ADR 0354](adr/0354-show-waits-longer-than-500-ms.md)）。終わったらエラーか失敗で赤、警告で黄、それ以外は緑とし、かかった秒数を添える。押すと下部パネルの「ビルドログ」のタブに、そのプロジェクトの最新の手動ビルドのログを開く。実行中は引数と実行中の表示を出し、終了後は終了コード、標準出力、標準エラー出力を分けて表示し、生成した出力ファイルごとに「プレビューで開く」を置く（[ADR 0259](adr/0259-publication-output-previews.md)）。起動に失敗した場合は理由を表示する（[ADR 0069](adr/0069-build-log-and-reveal.md)）。一度もビルドしていなければ出さない。
- 診断は出どころ `build` として下部パネルに出す。標準エラー出力が JSON の配列として読めないときは失敗とし、出力の先頭の 20 行を位置のない診断にする。成功したら「ビルドしました（n 秒）」、エラーがあれば「ビルドでエラーが n 件あります」、失敗したら「ビルドできませんでした」と通知し、エラーか失敗のときは下部パネルを開く。成功通知の「Finder で表示」は、そのビルドの出力先 `build/` を Finder で選択する。

## スタイルパネル

右サイドバーの「スタイル」は、選んでいるシートのプロジェクトの `style.toml` を、保存する前に Golem で試しながら編集するパネルである（[ADR 0254](adr/0254-style-panel.md)）。
このパネルは、[Golem root ADR 0674](https://github.com/tett23/golem/blob/main/docs/adr/0674-frame-overflow-severity.md) の `golem build --snapshot-stdin` と、[Golem root ADR 0675](https://github.com/tett23/golem/blob/main/docs/adr/0675-custom-kinsoku.md) の `golem kinsoku --schema 2 --snapshot-stdin` と、[Golem root ADR 0776](https://github.com/tett23/golem/blob/main/docs/adr/0776-try-a-snapshot-without-writing-output.md) の `golem build --no-output` を持つ Golem が要る。
Golem のリリースされた版（v0.1.0-rc4 まで）は、三つのどれも持たない。
Aleph に同梱する Golem も v0.1.0-rc4 なので、同梱の Golem では、パネルは次に書く理由の文を出し、試し組みと集合の編集をしない。

- **対象**：上の切り替えで、本全体、段落スタイル、文字スタイル、フレームから選ぶ。`.gm` のシートでは、キャレットのある段落の `@style` の段落スタイル、`[style …]` の文字スタイル、`@frame` のフレームに追従する。「固定」を入れると追従しない。「定義に移動」は `style.toml` のその表の見出しの行を開く。キャレットの段落の `@style` の行に名前付き引数（[Golem root ADR 0467](https://github.com/tett23/golem/blob/main/docs/adr/0467-override-paragraph-style-keys-with-style-arguments.md)）があれば、原稿の上書きとしてその行を示し、押すとその行を開く。
- **文字サイズ、行送り、トラッキング**：本全体は `[page.grid]` の `font-size` と `line-pitch` を、段落スタイルは `size`、`line-pitch`、`tracking` を、文字スタイルは `size`、`tracking` を示す。行ごとに、その表に書いた指定値、指定が無いときに値を書いている `based-on` の鎖の最も近いスタイル（継承元）、既定に戻す操作を出す。解決値の欄には、Golem がこれらの値を返さないことを示し、Aleph が推定した値は出さない。指定値の欄は `style.toml` の綴りのまま示し、`"10pt"` と `10pt` のどちらの書き方も受ける。前後の空白を除いた入力が、十進の数か一行の文字列リテラル（`'…'` か、エスケープが `\"`、`\\`、`\b`、`\f`、`\n`、`\r`、`\t` だけの `"…"`）ならそのまま値にし、ほかの入力は文字列の中身とみなして引用符で囲む（[ADR 0345](adr/0345-keep-quoted-values-typed-in-the-style-panel.md)）。空にするとキーを消す。表の列見出しと「既定に戻す」ボタンは折り返さず、290 px の右サイドバーに収まらないときは節を横にスクロールできる（[ADR 0283](adr/0283-keep-narrow-pane-controls-readable.md)）。
- **禁則**：本全体では、`[composition]` の `kinsoku`（strict と loose）、`hanging-punctuation`、`kinsoku-set` を編集する。段落スタイルでは `kinsoku-set` を、本全体に従う（キーを消す）、`none`、名前付きの集合から選ぶ。選ばない段落スタイルには、継承元として本全体の選択を示す。名前付きの集合を選ぶと、`[kinsoku-sets.<名前>]` の行頭と行末の追加と解除を、字と符号位置を並べて示し、字の追加と削除ができる。字は拡張書記素ごとに分けて足す。Golem が解決した追加と解除は、`golem kinsoku --schema 2` の答えのまま示す。同じ側の追加と解除に同じ字を書いたときは、Golem の G03396 を競合として、字、符号位置、行とともに示す。
- **続き**：フレームを選ぶと、`[frame-links]` の `next` をたどった列の全体を、同じページと次のページを区別して順に示す。次の枠は「続きなし」と名前の付いた枠から選び、ページの差（同じページか次のページ）を選ぶ。候補からは、その枠自身、`image` を持つ枠、マスターページの `frames` と `body-frame` に挙げた枠、ほかの枠から流れ込む枠、選ぶと循環する枠を除く。「続きなし」は、その枠の `[frame-links.<名前>]` の表だけを消す。試し組みが返した G03390 から G03394 は、「適用と破棄」に書く理由として「適用」の上に示す。
- **試し組み**：パネルで変えるたびに版（revision）を一つ進め、同じ版と同じファイルの表を、`golem kinsoku --schema 2 --snapshot-stdin <プロジェクト>` と `golem build --target pdf --profile dev --format json --snapshot-stdin --no-output` の標準入力に渡す。表には、パネルの下書きの `style.toml` と、そのプロジェクトの開いているシートのうち保存していないものの全文を、プロジェクトからの相対パスで入れる。両方の答えがその版のものでそろってから表示を変え、ほかの版の答えは捨てる。試し組みは成果物を書かず、プロジェクトの `build/` を変えない。成果物ができないので、出力フォントの検査は通さない。Rust は、標準入力を渡す `golem build` を、`--snapshot-stdin` と `--no-output` の両方があるときだけ通す（[ADR 0333](adr/0333-run-the-style-panel-trial-without-writing-output.md)）。同時に走る組版を増やさないように、試し組みもほかのビルドと一つずつ走らせる。試し組みの G07139 は、出どころ「試し組み」として下部パネルの問題に出し、その行の続きの枠と残りの操作は [ADR 0239](adr/0239-open-editor-locations-from-problem-rows.md) のとおりである。パネルには、選んだ枠を通る G07139 の列と残りの書記素数を出す。
- **適用と破棄**：パネルの変更は下書きであり、「適用」で `style.toml` のエディタに一回の変更として入れる（⌘Z で一度に戻る）。エディタで開いていなければ開いてから入れる。変更する範囲の外は、コメント、Aleph の知らないキー、ほかの表を含めてバイト単位で保つ。値を置き換えるときは値だけを、キーを足すときは表の最後のキーの後に一行を、表が無ければファイルの末尾に表を足す。インラインの表やドットのキーで書いた表と、TOML として読めない `style.toml` は編集せず、変更を適用しない。両方の答えが今の版でそろい、`golem kinsoku` が誤りを返さず、試し組みに `style.toml` のエラーが無いときだけ「適用」を押せる。二つの答えが「適用」を止めるときは、その理由をすべて、どの対象を選んでいても「適用」の上に出す（[ADR 0346](adr/0346-say-why-a-style-draft-cannot-be-applied.md)）。理由は、Golem がオプションに対応しないこと、試し組みの出力を読めないときのその出力、試し組みが返した `style.toml` のエラー、`golem kinsoku` が失敗したときの診断（診断の形でなければその文）である。エラーと診断は「<行> 行：<Golem の文>（<コード>）」の形で書き、同じ文は一度だけ出す。行は、まだ適用していない下書きの行である。試し組みを待つ間は、前の版の理由が残る。「破棄」はパネルの変更を捨て、エディタのバッファには触れない。
- **外部の変更**：パネルを描きなおすときと「適用」を押したときに、エディタのバッファ（開いていなければディスクの `style.toml`）が前に読んだテキストと違えば、パネルの変更を新しいテキストにもう一度当て、版を進めて試し組みしなおす。「適用」は、その試し組みの答えがそろうまで待つ。
- **Golem が対応しないとき**：`golem kinsoku` が `--schema` を知らないとき（終了コード 2 と「未知のオプションです: --schema」）は、`golem kinsoku <プロジェクト>`（schema 1）で強さとぶら下げだけを示し、集合の編集を止めて「この Golem の golem kinsoku は --schema 2 に対応しないので、集合ごとの追加と解除を編集できません。設定の「Golem・shem・ktav・Sofel」で、Golem root ADR 0675 を含む Golem を選んでください」と示す。`golem build` が `--snapshot-stdin` か `--no-output` を知らないときは、「この Golem の golem build は、--snapshot-stdin と --no-output を使う試し組みに対応しないので、保存前の設定で試し組みできません。設定の「Golem・shem・ktav・Sofel」で、Golem root ADR 0674、0675、0776 を含む Golem を選んでください」と示し、「適用」を押せない。引数を減らして走らせなおすことはしない（[ADR 0333](adr/0333-run-the-style-panel-trial-without-writing-output.md)）。

## 正規表現スタイル

右サイドバーの「正規表現スタイル」は、保存前に一括指定の影響と競合先を調べるパネルである（[ADR 0244](adr/0244-regex-style-inspector.md)）。

- **規則の並びと入力欄**：`style.toml` の `regex-styles` と原稿の `@style-def regex` を定義元のファイルと行で区別して並べ、試すパターン（TOML の引用符とエスケープを解いた式）、文字スタイル、箱（なし、`fit`、`tcy`）、`box-width` を入力する。原稿内の定義は試行と定義位置への移動に限り、保存は通常の原稿編集に任せる。
- **式の図**：`golem-regex` の方言に沿って Aleph 内で表示専用の構文木を作り、左の開始点から右の終了点までたどれる鉄道図と読み上げ用の入れ子一覧を描く。入力欄と図は双方向に選択でき、拡大縮小、全体表示、群の折り畳み、キーボードでの親・子・前後移動を持つ。表示用の解析に失敗しても Golem への送信は妨げない。
- **照合と強調**：IME の変換中は送信せず、確定時に未保存の原稿と設定を含むスナップショットを `golem aleph regex-matches --snapshot-stdin` に渡す。同時に一件を評価して待ち行列には最新の一件だけを残し、タブ、入力ハッシュ、要求番号のすべてが一致した結果だけを表示する。候補ごとにファイル、行、前後の文、規則、文字スタイルの適用、箱の採否と理由、解決済みの幅（em）を出し、Canvas 上では箱の採用を実線、除外を点線で強調する。原稿位置がない候補は一覧に残してジャンプを無効にする。
- **適用と破棄**：`style.toml` の規則に限り、「適用」で設定差分と件数を表示してから設定だけを保存する。保存前に外部で変更されていた場合は保存を中断し、新しい差分を再表示して再適用を待つ。「破棄」は試した設定と強調だけを消す。

## 診断と検索

check、lint、preflight の診断と検索は [ADR 0015](adr/0015-diagnostics-and-search.md) に従う。

- サイドバーの「診断」で、プロジェクトを選び、check、lint、preflight のどれかを実行する。`golem <種類> --format json` の JSON を標準エラー出力から読み、check と lint には `-v` を付ける（preflight には付けない）。`manifest.toml` に `[pdf-outputs.<name>]` があるプロジェクトでは、preflight の対象として `pdf:<name>` を選び、`--target pdf:<name>` を渡せる（[ADR 0287](adr/0287-support-named-pdf-outputs.md)）。JSON の配列として読めないときは、出力をそのまま出す。
- 配列の要素は、値を確かめてから使う（[ADR 0208](adr/0208-close-html-injection-gaps-from-the-2026-12-07-audit.md)）。オブジェクトでない要素は除く。重大度が四つの値のどれでもなければ info とみる。コードと文言は文字列にする。位置は、ファイルが文字列で、行と列が 0 以上の整数のときだけ使う。`facts` は値が文字列の項目だけを、関連の情報の文言は文字列のときだけを使う。アシスタントの golem check も、同じく確かめた診断を使う。
- 結果はファイルごとにまとめ、重大度（error、warning、notice、info）、ファイル、行、列の順に並べる。各項目に重大度の印、文言、コード、行と列、`facts`、関連の情報を出し、押すとその位置を開く。
- ステータスバーの LSP の隣に lint と preflight を出す。色は、エラーがあれば赤、警告があれば黄、notice があれば青、それ以外は緑とし、実行できなかったときは赤とする。件数は error、warning、notice の合計で、info は数えない。lint は、実行していないときは色を付けず、実行中は薄くする。押すと、下部パネルを開く（[ADR 0055](adr/0055-problems-panel.md)）。preflight の文字と、押したときに実行する条件は、この後に書く。サイドバーの「診断」は、プロジェクトを選んで実行し、結果を読む場所として残す。
- プロジェクトのシートを初めて開いたときと、開いている `.gm`、`.emet`、`.toml`、`.json` のシートの保存済みの中身が変わって 2.5 秒たったときに、lint を裏で実行する。中身が変わるのは、Aleph で保存したときと、外での変更を取り込んだときである。check はパネルからだけ実行する。
- preflight は、人が求めたときだけ実行する（[ADR 0350](adr/0350-run-preflight-only-when-asked.md)）。本の全体を組むので、保存のたびには走らせない。
  - ステータスバーの「preflight」を押すと、下部パネルを開き、結果が無いとき、古いとき、実行できなかったときは実行する。結果が新しいときと実行中は、開くだけにする。
  - サイドバーの「診断」で preflight を選ぶと、結果が無いときだけ実行する。「もう一度実行する」を押したときと、検査する PDF を選びなおしたときも実行する。
  - 人が不足フォントのコピーを頼み、一つ以上コピーし、preflight の結果に不足フォントの診断（G08002、G03010）があるときは、押した場所によらず、lint の後に一回実行する。コピーしたときに preflight が走っていれば、その結果を待ってから決める。
- preflight の結果は、その検査を始めた後に、同じプロジェクトで次のどれかがあれば **古い** とする（[ADR 0350](adr/0350-run-preflight-only-when-asked.md)）。検査の途中であったときは、結果が出たときから古い。古い結果は消さず、次の結果が出たときに置き換える。
  - 開いている `.gm`、`.emet`、`.toml`、`.json` のシートの、保存済みの中身が変わった。
  - 置換が、これらの拡張子のファイルを書き換えた。
  - 共有ライブラリからフォントを一つ以上コピーした。
- 開いていないファイルが外で変わったことと、画像のようなほかの形式のファイルの変更では、結果を古いとしない。「診断」に出る実行の時刻で見分ける。
- ステータスバーの preflight は、状態を文字でも分ける。

  | 状態 | 文字 | 色 |
  | --- | --- | --- |
  | 実行していない | ○ preflight 未実行 | 付けない |
  | 実行中 | ● preflight… | 薄くする |
  | 新しい結果 | ● preflight（件数があれば添える） | 上の決まりのとおり |
  | 実行できなかった（古いときも） | ● preflight 実行できません | 赤 |
  | 古い結果 | ● preflight（件数があれば添える）（古い） | 付けない |

- 「診断」で古い preflight の結果を出すときは、時刻と件数の後に「この後に保存した変更は検査していません」と添える。
- サイドバーの「検索」（⌘⇧F）で、このプロジェクト、このワークスペース、すべてのワークスペースのどれかを範囲に、正規表現と大文字と小文字の区別を切り替えて検索する。検索は Rust の側で、`.gitignore` に従い、Aleph がテキストとして開く形式のファイルだけを読み、2000 件で打ち切る。結果はファイルごとに、一致した部分の前後 40 字とともに出し、押すとその位置を開く。検索語が空のときは「検索語を入れてください」と、一致が 0 件のときは件数の行に代えて「一致する箇所はありません」と出す（[ADR 0279](adr/0279-show-empty-states-in-history-plot-table-and-search-results.md)）。入力欄は描き直さず、結果だけを描き直す。


### 下部パネル

エディタの領域の下、ステータスバーの上に **下部パネル** を置く（[ADR 0055](adr/0055-problems-panel.md)、名前は [ADR 0082](adr/0082-ui-names-and-glossary.md)）。下部パネルは、見出しに並べた **下部パネルのタブ** で中身を切り替える。タブは「問題」と「通知」と、手動のビルドの後だけ出る「ビルドログ」である。

「問題」のタブには、診断をまとめて出す。

- 開いているすべてのシートのエディタの診断（LSP、ウィキリンク、文章の検査、JSON の検査）と、選んでいるシートのプロジェクトの最後の `check`、`lint`、`preflight` の結果を、ファイルごとにまとめて出す。選んでいるシートのファイルを先に、ほかはワークスペースからの相対パスの順に並べ、位置のない診断は「（位置のない診断）」にまとめる。ファイルの中は行、列の順とし、同じファイルの同じ位置の同じ文言は一つにまとめる。実行できなかった結果は出さない。古い preflight の結果の行は、出どころを「preflight（古い）」とし、「問題をコピー」の文にも同じく書く。同じ位置に同じ文言の新しい診断があるときは、新しいほうを残す（[ADR 0350](adr/0350-run-preflight-only-when-asked.md)）。
- プレビューのタブのようにシートを持たないタブを選んでいるあいだは、映すタブ（上の「プレビュー」）の焦点のあるシートを、選んでいるシートとして扱う。プレビューの中のボタン（「インキ量」「分版」など）を押しても、「問題」の一覧と「ビルドログ」のタブは、そのシートのプロジェクトのままである（[ADR 0363](adr/0363-keep-problems-while-the-preview-is-selected.md)）。
- 各行に、重大度の印、文言、出どころとコード、行と列を出す。文字は範囲選択して ⌘C でコピーできる。見出しの「問題をコピー」は、絞りこんだ診断をファイルごとに、一覧と同じ順でプレーンテキストにする。診断が無ければボタンは無効になる。 [ADR 0114](adr/0114-copy-problems-previews-and-assistant-responses.md)
- ファイルのある診断では、行を一度左クリックするか移動ボタンを押すと、対象のシートへ移る。複数の章を一つのタブで開いている場合は、対象の章が選ばれる。行と列がある診断では、キャレットをその位置に置いて表示範囲に入れる。行だけなら指定した行の先頭に、ファイルだけなら位置を指定せずに開く。[ADR 0239](adr/0239-open-editor-locations-from-problem-rows.md)
- 行の左クリックは、複数クリックを判定してから移動する。文のドラッグ、ダブルクリックやトリプルクリックでの選択、説明の開閉や説明欄の操作では移動しない。移動ボタンには Tab でフォーカスを置けて、Enter ですぐに移動する。
- コードのある行（Golem の `check`、`lint`、`preflight`、`migrate` の診断、および `emet/E0xxxx` やコードを持つ LSP の診断を含む）は、頭に開閉の印（▸ と ▾）を持ち、印を押すと開き、もう一度押すと閉じる（[ADR 0190](adr/0190-fold-problems-to-show-golem-explain.md)、[ADR 0293](adr/0293-follow-golem-migrate-emet-and-emet-diagnostics.md)、[ADR 0319](adr/0319-preserve-lsp-diagnostic-source-and-code.md)）。コードを持たないエディタの診断（panini、文章の検査、ウィキリンク、JSON、コードのない LSP の診断）とビルドの失敗の行はコードを持たないので、印も持たない。行の文や印のほかの場所を押しても開閉しない。
  - 開いた行の下に、`golem explain <コード>` の標準出力を、本文のプレビューと同じ描き方の Markdown で出す。引いているあいだは「説明を読み込んでいます…」を出し、終了コードが 0 でないときは標準エラー出力の文を出す。
  - 説明は、golem の実行ファイルのパスと、設定の画面と同じ方法で得た版の組ごとに、コードをキーにしてメモリに残し、二度目からは golem を呼ばない。終了コードが 0 でない結果は残さない。Golem の再読み込み（[ADR 0112](adr/0112-reload-golem-and-shem-binaries.md)）で、残した説明をすべて捨てる。
  - どの行を開いているかは、ファイル、行、列、出どころ、コードの組でメモリに持つ。原稿を書き直して下部パネルを描きなおしても、組の合う診断が残っていれば開いたままとし、消えたらその状態を捨てる。
- 不足するフォント、フォントの整合性、フレームのあふれは、通常の診断として表示し、ファイルが分かるときは同じ移動操作を提供する。診断別の操作は、操作に要る項目が診断にすべてそろうときだけ出し、一つでも欠けたり食い違ったりすれば出さない。どちらの場合も、行からの移動先は変わらない。[ADR 0262](adr/0262-stage-problem-row-navigation-and-tool-diagnostics.md)
  - 不足するフォント（G03010、G08002）には、[ADR 0239](adr/0239-open-editor-locations-from-problem-rows.md) のフェイスや固定版やハッシュを使う「フォントを探す」はまだ出さない（Golem はリリースされた版でも main でも、これらを診断に入れないため）。一方、Golem 由来の 6 経路（`check`、`lint`、`preflight`、`build`、`migrate`、`試し組み`）でフォーカス中のプロジェクトがある行には、既存の共有ライブラリからの非上書きコピーを呼ぶ「共有ライブラリからコピー」ボタンを付ける（[ADR 0315](adr/0315-copy-missing-fonts-from-diagnostics.md)）。共有ライブラリが未設定のときはボタンを無効にし、設定の「共有ライブラリ」でフォルダを指定する旨のツールチップとアクセシブルなラベルを添え、設定を保存した直後に下部パネルも更新して有効化する。ボタンは行の移動先（`problemLocation`）と `problemActions` を変えず、押しても行の移動は起こさない。コピーが 1 件以上成功したときはツリーとサイドバーを更新し、`lint` の再検査と、呼び出し元の経路に登録された再実行フック（`check`、`build`、`migrate`、`試し組み`。フックが無いときは再実行を促すトーストを添える）を実行する。`preflight` は、結果に不足フォントの診断があるときだけ走らせる（[ADR 0350](adr/0350-run-preflight-only-when-asked.md)）。コピー後も共有ライブラリに無いフォントが残るときの通知には「ライブラリで開く」ボタンを付け、押すとフォント一覧を開く。フォントの整合性（G09112、G09113、G09114、[Golem root ADR 0676](https://github.com/tett23/golem/blob/main/docs/adr/0676-font-integrity-preflight.md)）は、Golem の main に実装がないので、操作を出さない。
  - フレームのあふれ（G07139）は、重大度が警告でもエラーでも、facts に `origin`、`frames`、`pages`、`rects`、`remaining` がそろい、`frames` と `pages` の数が等しく、`rects` の数がその 4 倍のときに、起点から最後の枠までの順、各枠のページ、残りの書記素数を行に出す（[ADR 0239](adr/0239-open-editor-locations-from-problem-rows.md)）。`first` の原稿範囲があれば、ビルドの後に読んだ原稿での最初の未配置の文字の行と字も出す。facts は [Golem root ADR 0674](https://github.com/tett23/golem/blob/main/docs/adr/0674-frame-overflow-severity.md) の形とし、`rects` は枠ごとに仕上がりの紙面の左下からの左、下、右、上を sp で並べ、`first` と `last` は UTF-8 のバイトの範囲とする。この facts は Golem の main にだけあり、Golem のリリースされた版（v0.1.0-rc4 まで）は G07139 に facts を付けないので、行は通常の診断として出る。
  - G07139 の行の「続きの枠を確認」は、その枠の列をページのプレビューに出す。プレビューは、ページの PDF を作る `golem build --target pdf --format json` の診断から、同じファイルと同じ起点の G07139 を探し、各枠の外接矩形に順番と枠の名前を付けて重ね、最後の枠にだけあふれの印を付ける。印は、そのページ画像を作った組版の診断からだけ作るので、古い PDF には重ねない。組みなおした結果にその G07139 が無ければ、印を消す。PDF を作れなかったときは、ページも印も出さず、診断だけが残る。
  - G07139 の行の「残りを開く」は、`first` があるときだけ出す。原稿をディスクから読み、`first` の始まりの書記素一つを選んで表示範囲に入れる。その位置が今の原稿に無いときは、開かずに組みなおしを促す。
  - 行の中のボタンは、行の通常のクリックによる移動を起こさない。
- 「通知」のタブは [ADR 0064](adr/0064-unified-notifications.md) が足した。「問題」のタブの名前の横に、エラー、警告、そのほかの数を出す。右端の × で閉じる。ステータスバーの「エラー n　警告 m」（ツールチップは「下部パネル（⇧⌘M）」）、lint、preflight を押すと開く。このとき絞りこみ（後述）は変えない。`view.bottomPanel`（「下部パネル」、⇧⌘M）で開け閉めする。下部パネルに焦点があるときは Esc で閉じる。最後に選んだ「問題」か「通知」のタブを、`ui` の `bottomPanelTab`（値は `problems` か `notifications`）に残す。
- 「問題」のタブの名前の横の、エラー、警告、そのほかの数を押すと、その重大度の診断だけを一覧に出す（[ADR 0110](adr/0110-filter-problems-by-severity.md)）。そのほかは、Golem の notice と info、エディタのエラーと警告でない診断である。
  - 選べる重大度は一度に一つだけである。押した重大度が今の絞りこみと同じなら絞りこみを外し、違えば押した重大度で絞りこむ。どのタブを見ているときに押しても、「問題」のタブに移る。
  - 絞りこんだ一覧には、その重大度の診断を持つファイルのまとまりだけを、同じ順で出す。まとまりの見出しの数は、出した診断の数とする。出す診断が無いときは「エラーはありません」「警告はありません」「そのほかの問題はありません」のどれかを出す。
  - 三つの数は、絞りこみに関わらず、すべての診断から数える。絞りこんでいる数は、背景をツリーで選んだ行と同じ色にする。数の上では、ポインタを指の形にする。数のツールチップは「エラーだけを出す」「警告だけを出す」「そのほかだけを出す」、絞りこんでいる数では「絞りこみを外す」とする。
  - 絞りこみはメモリにだけ持ち、シートやプロジェクトを替えても残り、Aleph を終えると消える。
- 「通知」のタブは、出した通知の履歴を、消えたものも閉じたものも含めて新しい順に一行ずつ出す。各行は、重大さのアイコン、時刻（時、分、秒）、文（選んでコピーできる）を持つ。操作ボタンを持つ通知は、時間で消えるなど利用者が明示的に閉じずに画面から消えた後もボタンを保ち、「通知」のタブの行にもそのボタン（`<button type="button">`）を出して実行できる（[ADR 0303](adr/0303-keep-actionable-problem-buttons-in-diagnostics.md)）。同じ鍵で置き換えられた通知は一行にまとめ、回数（×2 など）を添える。「履歴を消す」で、画面に出ている通知のほかを消す。履歴は起動のあいだだけ持ち、500 件までとする。`view.notifications`（「通知の履歴を表示」）で、下部パネルを開いて「通知」のタブを選ぶ。
- 「通知」のタブの横には、未確認の通知の数を出す（[ADR 0106](adr/0106-acknowledge-dismissed-sticky-notifications.md)）。100 件以上は「99+」と出し、印の幅を一定以下にする。
  未確認のエラーが残っている間は、数をエラーの色にする。
  タブを表示すると、その時点のすべての通知を確認済みにする。
  消えない通知を ×、閉じる指定の操作ボタン、または「すべて閉じる」（[ADR 0224](adr/0224-dismiss-all-toasts.md)）で閉じると、同じ鍵でその行にまとまった発生分も含めて確認済みにする。
  利用者が通知を明示的に閉じるか、閉じる指定でない操作ボタンを実行したときは、履歴の文、時刻、重大さ、回数を残し、操作ボタンを取り除く。
  時間で消える通知を閉じたり機能が通知を閉じたりしても、未確認の数は変わらない。
  履歴から行を消しても、この数は変わらない。
- 「ビルドログ」のタブは、選んでいるシートのプロジェクトの、最新の手動のビルドのログを出す（[ADR 0069](adr/0069-build-log-and-reveal.md)、中身は [ビルド](#ビルド) の節）。そのプロジェクトで一度もビルドしていなければ、タブを出さない。ステータスバーの「● build」で開く。このタブを選んでも、`bottomPanelTab` には残さない。
- 上の境目のドラッグで高さを変える。高さ（既定 220 ピクセル、80 ピクセルから中央の列の 70% まで）と開いているかを、`ui` の `bottomPanelHeight`、`showBottomPanel` に残す。
- エディタの下に開いていた「エディタの診断の一覧」と、そのコマンド（`editor.diagnostics`）はなくした。

## Markdown から gm への変換

`.md` と `.tex` のシートで、ほかの操作かツリーの右クリックの「原稿に変換」を選ぶと、入力形式を確認してから同じディレクトリに同じ名前の `.gm` へ変換するプレビューを開く（[ADR 0016](adr/0016-markdown-to-gm.md)、[ADR 0061](adr/0061-valid-golem-from-markdown.md)、[ADR 0065](adr/0065-tree-create-and-convert.md)）。右クリックではその行の原稿を使い、開いているなら編集中の本文から変換する。

- 拡張子だけで形式を確定せず、`.md` では GFM（`gfm`）と Zenn Markdown（`zenn`）、`.tex` では LaTeX 本文（`latex`）と単体の TikZ（`tikz`）を利用者が選ぶ。
- Rust がパスと入力形式を検証し、標準入力と標準出力で `golem import` を呼ぶ。LaTeX 本文の呼び方は[定理などの設定](#latex-の定理などの設定)に書く。Aleph の既存の Markdown プレビューや字数の読み方は変えない。対応する Golem がない場合や `golem import` が失敗した場合は、不足する機能と理由を示し、以前の変換器へ黙って切り替えない。
- プレビューは変換前の原文、変換後の `.gm`、および診断を並べて表示する。未対応の命令・環境（`G10100`）とプリアンブル（`G10102`）は変換前後の双方を強調し、プリアンブルには評価せず原文を保持したことを示す。変換だけでは保存、`manifest.toml` への章登録、`golem check`、ビルドを始めない。
- 変換先の `.gm` がある場合は、`.tex` か、記録の無い `.md` のときに上書き差分を示す。記録のある `.md` は[取り込みなおす](#markdown-の取り込みなおし)。保存時には入力本文・変換先・`manifest.toml`・形式・変換結果（LaTeX 本文では、Golem に渡したファイルと足す設定も）から作った版（`revision`）を再検査し、変更や取消があった場合は元の原稿も `.gm` も `manifest.toml` も変更しない。
- 章登録（`manifest.toml` の `chapters` への追記）と `golem check` は、保存の確認画面で利用者が個別に選んだときだけ実行する（既定はどちらもオフ）。元の `.md` と `.tex` は更新しない。

Markdown の本文プレビューには Rust の構文解析を使い続ける。変換先と章登録の書き込みは、確認した版と対象ファイルに変更がないことを Rust で確かめてからまとめて行う（[ADR 0116](adr/0116-own-domain-logic-in-rust.md)）。

### LaTeX の定理などの設定

`\newtheorem` で宣言した環境は、同じ名前の段落スタイルの段落になる。
本の `style.toml` に足りない設定は Golem が作り、Aleph は保存の前に見せて、原稿と一緒に書く（[ADR 0369](adr/0369-add-theorem-styles-when-importing-latex.md)）。
この節の「LaTeX」は、入力形式の LaTeX 本文だけを指し、単体の TikZ を含まない。

LaTeX は、次の形で変換する。

```console
$ golem import latex <原稿の絶対パス> --project <本のフォルダー> --snapshot-stdin --output - --format json
```

- 本のフォルダーは、`manifest.toml` のある最も近いフォルダーである。本の外の原稿では `--project` を省く。
- 標準入力には `{"revision":1,"files":{…}}` を渡す。`files` には、変換する原稿と、あれば `style.toml` の今の中身を入れる。原稿のフォルダーの中の `.tex`、`.cls`、`.sty` は、開いていて保存していない変更があるときだけ入れる。UTF-8 として読めない `style.toml` とリンクの `style.toml` は入れず、Golem の答えに任せる。
- 標準出力の JSON から `.gm` と足す設定を、標準エラーから診断を受け取る。この形を知らない Golem と、`schema` が 1 でない答えでは、更新を求める文を出して止める。前の形で呼びなおさない。
- `\input` で読んだファイルなど、変換する原稿でないファイルの診断には、ファイルの名前を添える。変換前の強調は、変換する原稿の行だけに付ける。

足りない設定があるときだけ、プレビューの診断の下に「定理などの設定」を置く。

- 原稿での名前、本での見え方、番号、スタイルの名前の表と、`style.toml` に足す文字の全体を出す。どれも Golem が返した値である。
- 「保存するときに style.toml に足す」の印は、初めから入っている。外すと「足すまで、この原稿は組めません」と出す。
- `style.toml` に保存していない変更があれば、一緒に保存することを印の上に出す。
- 本の外の原稿や、壊れた `style.toml` のように、Golem が足せないと答えたときは、印の代わりに理由と「足す内容をコピー」のボタンを置く。このときも `.gm` は保存できる。

保存では、`style.toml`、`.gm`、`manifest.toml` の順に、一つの計画として書く。
途中で失敗すれば、書いたファイルを逆の順に書き戻す。

- `style.toml` の新しい中身は、シートの今の中身（開いていなければディスクの中身）の後ろに、足す設定をそのままつないだものである。
- ディスクの `style.toml` がシートの保存済みの中身と違うときと、`style.toml` のシートで日本語を変換しているときは、何も書かずに止める。印を外した保存では、どちらも確かめない。
- 書く間は、`style.toml` の自動保存と、外の変更への追従を止める。書けた後に、足した設定を一つの編集としてシートに入れるので、⌘Z で設定だけを取り消せる。`.gm` と `manifest.toml` は戻らない。
- 書く間にシートで打った続きは、足した設定と合わせて残す。合わせられなければ、ほかのアプリでの変更と食い違うときと同じ通知を出す（[ADR 0063](adr/0063-watch-files-changed-outside.md)）。
- 印を外して保存すると、まだ組めないことを、消すまで残る警告で知らせる。もう一度「原稿に変換」を選べば足せる。

### 変換の待ちと中止

「原稿に変換」が golem を動かすあいだは、500 ミリ秒を超えると、右下に待ちの通知（[画面の構成](#画面の構成)）を「中止」のボタンと一緒に出す（[ADR 0374](adr/0374-go-on-when-a-latex-import-stops.md)）。
対象は、LaTeX、TikZ、記録の無い Markdown の、プレビューのための変換と、保存のための変換である。
取り込みなおしの変換には、待ちの通知も中止もない。

| 変換 | 通知の文 |
| --- | --- |
| プレビューのため | 原稿に変換しています… |
| 上限を外したプレビューのため | 上限を外して変換しています… |
| 保存のため | 保存の前に、もう一度変換して確かめています… |

- 「中止」を押すと、golem を、起こしたプロセスも含めて止める。golem が終わってから、「<原稿> の変換を中止しました。原稿は変えていません。」と知らせる。ディスクのファイルとシートは変えない。上限を外した変換を中止したときは、この通知に「章ごとの分けかたを見る」のボタンを付け、閉じるまで残す。
- 保存で中止できるのは、golem が終わるまでである。ファイルを書き始めた後に中止が届いても、書き終えて「保存しました」と知らせる。どちらの通知を出すかは、Rust の答えで決める。
- 「原稿に変換」は、アプリ全体で一度に一つだけ動かす。終わる前にもう一度選ばれたら、新しい変換を始めずに「ほかの変換が終わっていません。…」と知らせ、閉じられた待ちの通知を、経過の続きから出しなおす。
- 変換を待つあいだも、原稿は書ける。

### LaTeX の変換が止まったとき

golem は、LaTeX の変換に使う計算の量とメモリーに上限を持つ（[ADR 0374](adr/0374-go-on-when-a-latex-import-stops.md)、[golem root ADR 0883](https://github.com/tett23/golem/blob/main/docs/adr/0883-run-latex-import-in-an-unprivileged-wasm.md)）。
Rust は、golem が 0 以外で終わると、標準エラーの `error` の診断からコードを読む。`  | ` で始まる原稿の引用の行は読まない。

| 止まり方 | 画面 |
| --- | --- |
| 上限で止まった（`G10110`） | 「<原稿> の変換を途中で止めました」のダイアログ。「上限を外して続ける」「章ごとの分けかたを見る」「やめる」 |
| 上限を外しても止まった（`G10110` か `G10111`） | 「上限を外しても、<原稿> を変換できませんでした」のダイアログ。文の終わりにコードを付ける。「章ごとの分けかたを見る」「やめる」 |
| 上限を付けた変換が、golem の出力の検査に落ちた（`G10111`） | 閉じるまで残るエラーの通知。「報告のページを開く」「章ごとの分けかたを見る」 |
| ほかの失敗（`G10108` など） | 「原稿に変換できませんでした。…」の通知。golem の文と位置が出る |

- 「上限を外して続ける」を選ぶと、初めに読んだ本文、形式、変換先、保存していないファイルの中身のまま、引数の末尾に `--no-resource-limits` を足して変換しなおす。その保存でも足す。次に「原稿に変換」を選んだときは足さず、設定にも残さない。
- 保存のための変換が `G10110` か `G10111` で止まったら、原稿が変わったときと同じ文を出し、何も書かない。
- 「章ごとの分けかたを見る」を選ぶと、`.tex` を章の数だけ複製して一つずつ取り込む手順を、閉じるまで残る通知に出す。Aleph は複製も分割もしない。
- 画面には、上限で止まったときの golem の文とオプションの名前を出さない。
- 上限の無い golem でも、待ちの通知と中止は同じに働く。

### Markdown の取り込みなおし

Markdown から変換した原稿には、何から変換したかの記録を残し、同じ Markdown をもう一度変換するときは、編集者の直しを残したまま、著者の直しだけを原稿に入れる（[ADR 0368](adr/0368-merge-a-reimported-manuscript.md)）。
`.tex` には記録を残さず、今ある `.gm` には上書きの差分を示す。
記録のある `.gm` を `.tex` の変換で上書きしたら、`manifest.toml` を書いた後に記録を消す。

- 流れは、原稿の未保存の直しを保存し、記録の Markdown と新しい Markdown をどちらも今の Golem で変換し、三つの文を合わせ、合わせられない所を選んでもらい、原稿と記録を一つの計画で書く、の順である。
- 未保存の直しは、整形せずに保存する。保存できなければ、取り込みなおしを始めない。
- 入力形式は、前の取り込みと同じものを初めに出す。
- 著者の直しが無ければ、「前の取り込みから変わった所はありません」と知らせ、何も書かない。
- 保存の直前に、Markdown、原稿、記録、`manifest.toml` のどれかが確かめたときと違えば、何も書かずに止める。
- 合わせる計算は Rust の `src-tauri/src/reimport.rs` に置き、画面は選ぶたびに Rust から結果を受け取る（[ADR 0116](adr/0116-own-domain-logic-in-rust.md)）。

合わせるときは、編集者の足した記法を外し、本文を合わせてから戻す。

- 外す記法は、索引（`[index …]`）、行だけの `@label` と `@caption`、コードブロックの開始の行の `caption="…"` である。前の変換の結果にもある記法と、コードと数式の中の字は外さない。
- 本文は行ごとに合わせる。曲がった引用符とまっすぐな引用符だけの違いは、変わっていないとみなす。コードと数式の中では、引用符の違いも変更として扱う。
- 記法は、付いていた行が残っていれば同じ字の位置に戻す。著者がその行を直したか移したときは、同じ文の行か、似かたが 0.6 以上で二番めと 0.1 以上離れた行に戻す。似かたは、共通する並びの字数の 2 倍を、二つの文の字数の和で割った値である。
- 戻す所の無い記法は、原稿に入れずに一覧に出す。一つの見出し、図、表、コードブロックには、元の一つの付け先からだけラベルとキャプションを戻す。

画面は、選ぶ所を一つずつ見せ、「合わせた文を使う」「著者の直し」「今の原稿」「両方残す」から選んでもらう。

- 初めはどれも選ばれていない。全部を選ぶまで保存できない。
- 「合わせた文を使う」は、字ごとに合わせられた所にだけ出す。
- 選ぶ所のほかに、確かめる所、付け先の無くなった記法、付け先が変わった記法、取り込まなかった引用符の直し、取り込む著者の直し、変換の診断を並べる。
- 確かめる所は、どちらの版よりも多く入った行と、一方が消したのに残った行である。
- 選ぶ所が 30 を超えたら、一つずつ選ぶか、すべてを著者の直しか今の原稿にするかを先に尋ねる。まとめて選んだ後も保存はせず、一つずつ変えられる。
- プロジェクトの中の原稿では、保存した後の `golem check` を初めから選んでおく。`chapters` への登録は初めは選ばない。
- 保存した後の通知は、消すまで残る。確かめる所の行を開くボタン、付け先の無くなった記法を写すボタン、「元に戻す」を置く。「元に戻す」は、原稿と記録を保存の前に戻す。どちらかがその後に変わっていれば、戻さずに理由を示す。

記録は、一番内側のプロジェクトのルートか、プロジェクトの外ならワークスペースのルートの `.aleph/imports/` に、原稿の相対パスに `.json` を足した名前で置く。

```json
{"version":1,"source":"chapters/01.md","dialect":"gfm","markdown":"# 貯める\n\n…","sha256":"…"}
```

- 改行を含まない一行の JSON と、末尾の改行一つで書く。
- `source` は、記録を置いたルートからの Markdown の相対パスで、区切りは `/` とする。ルートの外の Markdown は `..` でたどる。
- `dialect` は `gfm` か `zenn`、`markdown` は変換に渡した文の全体である。
- `sha256` は、`[version, source, dialect, markdown]` を空白なしの JSON で書いた UTF-8 のバイト列から求める。
- Markdown から `.gm` を書くたびに、原稿と同じ計画で書く。`.aleph/imports/.gitattributes` が無ければ、`*.json -merge` の一行で作る。Git も Aleph の pull も、記録の中に競合の印を書かず、自分の版を残す。
- Aleph で原稿、Markdown、フォルダの名前を変えるか移すと、同じ操作の中で記録を移し、`source` を書き換える。

変換先は、その Markdown を `source` に持つ記録の原稿とし、無ければ同じ名前の `.gm` とする。

| 状態 | すること |
| --- | --- |
| `.gm` が無い | 新しく変換し、記録を書く |
| `.gm` はあるが、記録が無いか壊れているか、記録の Markdown を変換できない | 理由を添え、「この Markdown を取り込み済みとして記録する」「上書きする」「やめる」から選んでもらう。記録するときは、原稿を変えない |
| 記録の `version` を知らない | 新しい Aleph で開くよう知らせて止める |
| Markdown か `.gm` に、決まっていない Git の競合がある（[ADR 0366](adr/0366-stop-commits-with-unsettled-git-conflicts.md)） | 先に競合を直すよう知らせて止める |
| 記録の指す原稿が無い | 見つからないことを知らせ、新しく作るか、やめるかを選んでもらう |
| 同じ名前の `.gm` の記録が、別の Markdown を指す | その Markdown の新しい版として使うかを尋ねる |
| `.gm` が無く、同じフォルダに、元の Markdown が消えた原稿がある | その原稿の新しい版として使うか、新しい原稿を作るかを尋ねる |
| 二つ以上の記録が、その Markdown を指す | 原稿を選んでもらう |
| 同じプロジェクトに、元の Markdown が消えた原稿がある | 画面に「元の Markdown が無い原稿」として並べる |

## Aleph のプラグイン

Aleph のプラグインは実験的な機能で、将来のリリースで廃止する場合がある。

Aleph の画面に機能を足すプラグインは [ADR 0017](adr/0017-aleph-plugins.md) に従う（Golem の `.wasm` のプラグインは共有ライブラリで扱う）。各プラグインは親と異なるオリジンの sandboxed iframe で動く。Aleph との登録、操作、保存通知は、フレームごとの `MessageChannel` を通す。 [ADR 0115](adr/0115-isolate-tabs-and-authorize-ipc.md)

- アプリの設定のディレクトリの `plugins/` にある `.js`（ES モジュール）を、起動して画面を描いたあとに名前の順で読み込み、書き出した `activate(aleph)` を呼ぶ。
- `aleph` は、`version`（API の版、今は 2）、`registerCommand(名前, 処理)`（ほかの操作に項目を足す）、`registerStatus(処理)`（ステータスバーに文字を足す）、`onSave(処理)`（保存したあとに呼ぶ）、`toast(文言)` と、版 2 で足した `registerContribution(項目, 処理)` と `openExternal(参照)`（どちらも下の「拡張点」）を持つ。版 2 は版 1 の関数をすべて残す。処理には、開いているシートのパス、形式、本文、プロジェクトを渡す。本文を書き換える API はない。互換を壊す変更をするときは版を上げる。
- 読み込みか `activate` が失敗したプラグイン（例外、`activate` のないモジュール、構文の誤り）は、それが登録したものを外して無効にし、通知と設定の画面に理由を出す。ほかのプラグインは読み続ける。プラグインの処理が例外を投げたときは、通知を出すかその項目を出さずに続ける。
- 「ライブラリ」の 「Aleph プラグイン」に、読み込んだプラグインの一覧と状態を出す。設定の「Aleph プラグイン」からもライブラリを開ける。プラグインごとに有効と無効を切り替えられ（設定の `disabledPlugins` に残す）、「読みなおす」でフォルダを読み直す。
- 「追加…」を押すと、Rust の側がネイティブのダイアログで `.js` を一つ選ばせ、ファイル名と注意を出して確かめてから、プラグインのフォルダに写して読み直す（[ADR 0042](adr/0042-ipc-trust-boundary.md)）。同じ名前があれば、置き換えるかを確かめる。画面からプラグインのフォルダには書けないので、確かめずに入ることはない。
- 各プラグインの「外す」は、Rust の側の確認のあとでフォルダから消す。「フォルダを開く」は、フォルダを Finder で開く。フォルダに直に置いたファイルも、読み直すと読む。Aleph の中でプラグインを編集する機能はない。

### 拡張点

Aleph が管理する画面の一部にプラグインの項目を足す決まりを、拡張点と呼ぶ。プラグインは、API 2 の `registerContribution(項目, 処理)` で、ステータスバー、下部パネル、右クリックのメニュー、ファイルツリーの四つの拡張点に項目を足す。 [ADR 0119](adr/0119-declarative-extension-points.md)

項目は、どの拡張点でも次のものを持つ。項目はプレーンなデータとして Aleph に渡り、処理の関数はプラグインのフレームに残る。

- `kind`：拡張点の種類。`"status"`、`"panel"`、`"context-menu"`、`"file-tree"` のどれか。
- `id`：プラグインの中で一意な項目 ID（空でない文字列）。
- `label`：見出し（空でない文字列）。
- `permissions`：権限 ID の配列（[権限 ID](#権限-id) の表にある ID だけ。権限が要らない項目は空の配列）。

拡張点ごとに足すものと、操作のときに処理に渡すものは次のとおりである。

| 拡張点 | `kind` | 足すもの | 処理に渡すもの |
| --- | --- | --- | --- |
| ステータスバー | `"status"` | `text`（出す文字）と `button`（押せるボタンにするか。既定は偽） | ボタンを押したとき `{ type: "press" }`。`permissions` に `sheet.read` を持つ項目にだけ、表示中のシートが変わったとき、承認の後で `{ type: "current", current }`（`current` はパス、形式、本文、プロジェクト） |
| 下部パネル | `"panel"` | なし（画面はプラグインが描く） | タブを開いたとき `{ type: "open", port }`（`port` は、そのタブのフレームに通じる `MessagePort`）、閉じたとき `{ type: "close" }`。`permissions` に `sheet.read` を持つ項目にだけ、タブを開いたときと、開いているあいだに表示中のシートが変わったとき、承認の後で `{ type: "current", current }` |
| 右クリックのメニュー | `"context-menu"` | `places`（`"tree"`、`"editor"`、`"tabs"` から一つ以上）と `extensions`（対象の拡張子の一覧） | 項目を選んだとき `{ type: "menu", target }`。`target` は、`permissions` に `sheet.read` を持つ項目では承認の後で `path` を、`file.open-external` を持つ項目では `reference`（選んだファイルの参照）を持つオブジェクトで、どちらも持たない項目では `null` |
| ファイルツリー | `"file-tree"` | `extensions`（拡張子の一覧） | なし |

Aleph は、項目 ID とプラグインの名前を組にして項目を区別し、操作は、利用者が選んだ項目を登録したプラグインにだけ渡す。同じ項目 ID を同じ種類でもう一度登録すると、そのプラグインの項目を置き換える。`activate` の後も置き換えられるので、ステータスバーの文字を変えるときは、同じ ID で登録し直す。同じ項目 ID を別の種類で登録すると、誤りとして通知を出し、前の項目を残す。登録が上の形に合わないとき（知らない種類、空の ID か見出し、知らない権限 ID、拡張子の形の誤り）も、誤りとして通知を出し、その項目を足さない。

Aleph は、項目の文字を HTML ではなくテキストとして描く。ステータスバーの項目は、`registerStatus` で足した文字の後に、`text` が空でないものだけを出し、`button` が真のものはボタンにする。右クリックのメニューの項目は、`<見出し>（<プラグインの名前>）` の名前で、`places` の場所で、拡張子が `extensions` に合うシートかファイルに出す。場所は、ファイルツリーのファイルの行、エディタ、タブの列である。下部パネルの項目は、下部パネルの「アシスタント」の後に、`<見出し>（<プラグインの名前>）` のタブとして出す。ファイルツリーの拡張点で登録した拡張子のファイルは、ツリーに表示し、行の右に形式の代わりに見出しを出す。同じ拡張子を二つの項目が登録したときは、後に登録した項目の見出しを出す。このファイルは、Aleph が開ける形式でなければ、押しても開かず、選ぶだけにする。隠しファイル、除外するフォルダ、`.gitignore` の表示の決まりは、そのまま当てはめる。

拡張子は、ピリオドと、それに続く ASCII 英数字、ハイフン、アンダースコアで書く。照合では大文字と小文字を区別せず、Aleph は小文字にして持つ。拡張子を登録しただけでは、ファイルの中身もパスもプラグインに渡さない。

登録は、表示と通知を申し込むだけであり、データを読む許可は与えない。シートのパスや本文は、項目が `sheet.read` を宣言し、下の「権限の承認」で承認を得たときにだけ渡す。右クリックのメニューの項目を選んでから渡すまでのあいだに、対象が閉じられたか、動いたか、名前が変わったとき（ファイルツリーではその行が無くなったとき、タブではそのタブが閉じたか別のファイルを出したとき、エディタではそのエディタが別のシートを出したとき）は、渡さない。プラグインを無効にしたとき、外したとき、読み直したときは、その時点で項目と通信路を捨てる。その後に古い通信路から届いた登録と操作は、何も変えない。

下部パネルの項目だけが、プラグインの描く画面を持つ。下部パネルでその項目のタブを開くと、Aleph は、タブの中に `sandbox="allow-scripts"` だけを付けた、その項目専用の iframe を置く。この iframe は、プラグインのフレームと同じ起動コードと CSP で、プラグインの同じモジュールを読み直し、`activate` ではなく、書き出した `panel({ id, root, port })` を呼ぶ。`id` は項目 ID、`root` はこのフレームの `document.body`、`port` は、開いたときにプラグインのフレームの処理に渡した `port` の相手である。プラグインは、この二つの `port` で、フレームとパネルのあいだのやりとりをする。パネルのフレームは、Aleph の画面、プラグインのフレーム、ほかのフレームの DOM を共有せず、Tauri の IPC にも届かない。Aleph は、ほかの拡張点では項目を自分で描き、プラグインに画面を渡さない。ほかのタブに移ったときと、下部パネルを閉じたときは、そのフレームを捨て、処理に `{ type: "close" }` を渡す。プラグインを無効にしたとき、外したとき、読み直したときは、タブとフレームを捨てる。次に開くと、新しいフレームを置く。モジュールが `panel` を書き出していないときなど、パネルのフレームを起動できないときは、通知を出し、設定のそのプラグインの行に理由を出す。

右クリックのメニューの項目が `file.open-external` を宣言しているときは、選んだファイルを、利用者が設定で選んだアプリで開ける。項目を選ぶと、Aleph は、そのファイルが画面から読める範囲にあるときに限り、Rust にそのファイルの参照を出させ、`target.reference` として処理に渡す。プラグインは、その参照を `aleph.openExternal(参照)` に渡して、開くことを頼む。Rust は、参照がそのプラグインの通信路に出したまだ使っていないものであり、ファイルが参照を出したときと同じパスにある同じファイルであることを確かめる。そのうえで、設定にあるそのプラグインと拡張子のアプリと、そのファイルだけを `/usr/bin/open -a` に渡す。参照は一度だけ使える。ファイルが動いたか、名前が変わったか、別のファイルに置き換わったとき、アプリを選んでいないときは、開かずに理由を通知する。プラグインを無効にした後に古い通信路から届いた頼みは、何もしない。プラグインは、パスも、任意のコマンド、引数、URI も Rust に渡せない。Windows では、参照を使う前に拒む（[ADR 0341](adr/0341-open-links-and-files-through-the-windows-shell-api.md)）。別のアプリで変えたファイルは、外部の変更の検知（[ADR 0063](adr/0063-watch-files-changed-outside.md)）で Aleph に反映する。

設定の「Aleph プラグイン」の、読み込んだプラグインの行に、登録した項目の拡張点、見出し、拡張子、権限 ID を出す。`file.open-external` を宣言した右クリックのメニューの項目があるプラグインの行には、その項目の拡張子ごとに、開くアプリと「アプリを選ぶ…」のボタンを出し、アプリを選んであれば「外す」のボタンも出す。「アプリを選ぶ…」を押すと、Rust の側が macOS のネイティブのダイアログで `.app` を一つ選ばせ、プラグインの名前、拡張子、アプリの組を、アプリの設定のディレクトリの `plugin-apps.json` に保存する。Windows では、ダイアログを出さずに拒む（[ADR 0341](adr/0341-open-links-and-files-through-the-windows-shell-api.md)）。この組は、画面からは書けず、Rust の側だけが書く（[ADR 0042](adr/0042-ipc-trust-boundary.md)）。

### 権限の承認

コマンド、ステータス表示、保存通知、拡張点の項目を通してプラグインにシートの情報を初めて渡す前に、Aleph のメイン画面に承認ダイアログを出す。利用者はプラグイン名、操作、対象のパスを確認し、「許可する」か「許可しない」を選ぶ。承認が得られてから、Rust が発行した許可で対象の情報を渡す。 [ADR 0120](adr/0120-confirm-plugin-permissions.md)

Rust は承認と拒否をプロセスのメモリに保持する。判断は、プラグイン名、読み込んだソースの SHA-256、権限 ID、対象のパスの組に結びつく。画面は、許可の要求と確かめに権限 ID（今は `sheet.read` だけ）を渡し、ある権限 ID の判断は、別の権限 ID の要求に使わない（[ADR 0222](adr/0222-judge-plugin-permissions-in-plugin-approval.md)）。Aleph の終了と起動を挟むと、改めて承認を求める。「ライブラリ」の 「Aleph プラグイン」で、この起動中の承認と拒否を確認し、取り消せる。承認を取り消すと発行済みの許可も失効する。

## エラーと警告の文

エラーと警告の文は、何が起きたかと、書き手が次にできることを、この順に書く（[ADR 0189](adr/0189-say-what-to-do-next-in-error-messages.md)）。
この決まりで見直す文を **画面に届く文** と呼ぶ。
画面に届く文は、画面の側の `notifyError` の文と `level` が `error` か `warning` の通知の文、および Rust の側の `#[tauri::command]` の関数が返すエラーの文（そこから呼ぶ関数の文を含む）である。
確認のダイアログの文は、エラーではないので含めない。

文の形は次のとおりである。

- 前の文で、対象と起きたことを一文で書く。原因が分かるときは「〜のため」と原因を含める。
- 後の文で、書き手が次にできることを一文か二文で書く。操作の名前は、画面に出ている名前（[ADR 0082](adr/0082-ui-names-and-glossary.md)）で書く。
- 書き手にできることが無いもの（Aleph の内部の不整合）は、後の文を「Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。」とする。
- 下層のエラーの文（libgit2、OS、golem の出力）は、後の文の後に全角の括弧で添え、下層の文だけを出さない。Rust の側は `src-tauri/src/messages.rs` の `with_cause` と `internal`、画面の側は `app/messages.ts` の `withCause` と `internalError` で文を作る。
- プレビューに映すものが無いまま失敗したときは、プレビューの中にも、何が起きたかと次にできることを出し、その下に下層の文を出す。下層の文が Golem の診断のときは、場所と `error[<コード>]` を添える。

文には、種類ごとに、検索や報告に使うコードを付ける（[ADR 0376](adr/0376-give-aleph-errors-codes.md)）。
次の一覧のどの種類も、表の前に「コードの種類」の行を持ち、文にコードを持つ。
情報の通知（`level` が `info`）と確認のダイアログには付けない。

- コードの形は、`A`、種類の番号の 2 桁、種類の中の番号の 3 桁とする（`A03017` など）。先頭の字で、Golem の `G` とも Emet の `emet/E` とも見分けられる。
- 種類の番号は、01 ファイル、02 Git、03 Golem と LSP、04 道具の実行ファイル、05 範囲の制限、06 アシスタント、07 ライブラリ、08 プラグイン、09 フォント、10 書き出し、11 PDF と EPUB の表示、12 合成フォントと見本、13 辞書、14 Markdown から gm への変換、15 見た目の回帰、16 ウィンドウ、17 設定、18 Aleph の不具合、19 Emet、20 出力のプレビュー、21 見本の本とする。種類を足すときは 22 から続ける。
- コードの正は次の一覧の「コード」の列とする。どの種類でも、表の前に、種類の番号、次の番号、廃止したコードを書く。初めて付けるときは、表の順に 001 から割り当てる。
- 後から足す文には「次の番号」を使い、表の中の位置は問わない。同じ文が別の種類にもあるときは、種類ごとに別のコードを付ける。
- 出すときの条件が同じなら、文を直してもコードは変えない。条件が別のものになるときは、新しいコードを付ける。
- 文を消すときは、そのコードを「廃止したコード」に移し、使い回さない。
- 通知とプレビューでは、文の頭に、Golem の CLI と同じ形の `error[<コード>]: ` か `warning[<コード>]: ` を付けて出す。`error` と `warning` は通知の `level` に合わせ、括弧の中にだけ出る理由の文は `error` とする。
- 括弧に入る理由もコードを持つときは、外側の文と理由のどちらの頭にもコードを出す。下層の文は、Golem の `error[G02022]: ` などを含めて、受け取ったまま出す。
- 一覧の「コード」の列が `—` の文には、コードを付けない。ほかの文の後に続く部分、対象を示して文の前に付く部分、状態の表示と確認のダイアログに入る注記が、これに当たる。ソースでは、行の末尾か直前の行に `// ADR 0376: no code` の印を付ける。
- コードは、`src-tauri/src` と `app` の文の文字列の先頭に直接書く。一覧の「文」の列と、この仕様書のほかの節で引く文は、この頭を省いて書く。

見直しは、種類ごと（ファイル、Git、Golem と LSP、道具の実行ファイル、範囲の制限、アシスタント）に進める。
今までに見直した種類は、ファイル、Git、Golem と LSP、道具の実行ファイル、範囲の制限、アシスタント、ライブラリ、プラグイン、フォント、書き出し、PDF と EPUB の表示、合成フォントと見本、辞書、Markdown から gm への変換、見た目の回帰、ウィンドウ、設定、Aleph の不具合、Emet、出力のプレビュー、見本の本である。
ライブラリ、プラグイン、フォント、書き出し、PDF と EPUB の表示、合成フォントと見本、辞書、Markdown から gm への変換、見た目の回帰、ウィンドウ、設定、Aleph の不具合、Emet、出力のプレビュー、見本の本は、ADR が挙げた六つの種類のどれの対象のファイルにも含めていなかった文を、種類を足して見直したものである。
`src-tauri/src/lib.rs` の Tauri のコマンドの文は、それぞれの種類の対象のファイルの関数で作り、`lib.rs` に残る文は種類「ウィンドウ」で見直した。
`app/error-messages.test.ts` が `app` と `src-tauri/src` から拾う文の中に、見直していない文は無い。
プラグインの枠の中で動く `app/plugins/frame.js` も、同じく比べる。この枠の文は、プラグインの誤りと同じ道で届くので、コードを持つ文のときだけ、`String` が付ける `Error: ` を落とす。
本文の検査の指摘（行き先の無いリンクなど）、情報の通知（`ctx.toast`。入力や選択を促す案内、結果、「無い」という答え）、空の一覧や使えない操作の説明などの状態の表示は、エラーの文として数えない。
`app/fixtures/` の検証用の画面、`app/plugins/fixtures/` の検証用のプラグイン、テストの中の文は、書き手が使う画面に届かないので、見直す範囲に含めない。
次の一覧は、見直した種類の、画面に届く文である。
実行のときに埋める部分は `<パス>` のように `<名前>` で書く。
`app/error-messages.test.ts` は、各種類の対象のファイルの文と一覧の文を、差し込みを同じ印に置き換えてから比べ、両者が一致することを確かめる。
文とコードの組が一致すること、コードが重ならないこと、番号に抜けが無いこと、頭の `error` と `warning` が通知の `level` と等しいことも確かめる。
比べるコードの文は、Rust の側ではテストの外の日本語の文字列のすべてである。
ただし、行の末尾か直前の行に `// ADR 0189: not an error text` の印を付けた文字列（プロンプト、見出し、答えに添える注記など、エラーとして返さない文）は除く。
関数や定数の直前の行に `// ADR 0189: no error texts of the screen in this item` の印を付けたものは、その中の文字列をすべて除く。エラーの文でない文字列ばかりを持つもの（見本の本の中身など）と、文が画面に届かないもの（画面から呼ばれない処理、ログにだけ出す失敗など）に付ける。
画面の側では、`notifyError` と、`info` を渡さない文の `notify` と、`new Error` に渡す文字列、`withCause` と `internalError` に渡す文字列、移せない理由の `reason:` の文字列、および `level` が `info` でない通知か `kind` を持つエラーのオブジェクトの `message:` の文字列である。
これに加えて、次の所にある文字列のうち、失敗を言う語（「〜ません」「〜でした」「失敗」など）を含むものも比べる：`||` と `??` の後、`error:` と `log:`、`fail`、`failed`、`say`、`show`、`push`、`RangeError` に渡す所、`issue` と `textContent` に入れる所、定数、関数が返す所、これらの値を選ぶ条件の枝。
`error[<コード>]: ` か `warning[<コード>]: ` の頭を持つ文字列は、どこにあっても比べる。`app/preview/proof/messages.ts` は、日本語の文字列のすべてを比べる。
画面の側でも、状態の説明など、エラーとして出さない文字列には同じ印を付けて除く。

### ファイル

対象のファイル：`src-tauri/src/fsops.rs`、`src-tauri/src/dropcopy.rs`、`src-tauri/src/zipout.rs`、`src-tauri/src/handout.rs`、`app/ui/tree.ts`、`app/tree-clip.ts`、`app/tree-paste.ts`、`app/dragout.ts`、`app/dropin.ts`、`app/pasteimage.ts`、`app/pasteimagemount.ts`、`app/trashpanel.ts`、`app/watchmount.ts`、`src-tauri/src/platform/watch/macos.rs`、`app/bookmarkpanel.ts`、`app/ui/copy-displayed-text.ts`、`app/redlinepanel.ts`、`app/searchpanel.ts`、`app/palette.ts`、`app/wikilinkmount.ts`、`app/plot/view.ts`、`app/ed/json.ts`

ファイルを読み書きする Tauri のコマンド（`read_text`、`write_text`、`rename_path`、`move_path`、`copy_file` など）は `src-tauri/src/lib.rs` にあり、文は `src-tauri/src/fsops.rs` の関数で作る。
`fsops.rs` は、Aleph が自分で止めた理由（シンボリックリンク、同じ名前など）の文はそのまま出し、OS のエラーは操作ごとの文の後に括弧で添える。
ツリーの中での移動（`tree_move.rs`、`app/tree-move.ts` など）の文は、参照の書き換えと合わせて、種類「Golem と LSP」で見直した。

コードの種類：01。次の番号：90。廃止したコード：なし

| コード | 文 | 出すとき |
| --- | --- | --- |
| A01001 | `<パス> を読めませんでした。ファイルがあるかと、読む権限があるかを確かめてください（<下層の文>）` | ファイルを読めないとき |
| A01002 | `<ファイル名> を開けませんでした。ファイルの内容と読み取り権限を確かめてください（<下層の文>）` | ファイルツリーまたはクイックオープンからシートを開けないとき |
| A01003 | `<パス> に書けませんでした。書く権限と空き容量を確かめてから、もう一度保存してください（<下層の文>）` | シートや貼り付けた画像を書けないとき |
| A01004 | `<パス> のフォルダを作れませんでした。書く権限と空き容量を確かめてください（<下層の文>）` | ツリーの上のボタンでフォルダを作れないとき |
| A01005 | `<パス> を作れませんでした。同じ名前の項目が無いかと、書く権限を確かめてください（<下層の文>）` | ツリーの「フォルダを追加」「シートを追加」で、項目を作れないとき |
| A01006 | `<移動元> を <移動先> に移せませんでした。書く権限と空き容量を確かめてから、もう一度操作してください（<下層の文>）` | ゴミ箱へ移すときと、ゴミ箱から戻すときに移せないとき |
| A01007 | `<パス> を消せませんでした。書く権限を確かめてから、もう一度操作してください（<下層の文>）` | ゴミ箱の項目を消せないとき |
| A01008 | `<コピー元> を <コピー先> にコピーできませんでした。書く権限と空き容量を確かめてから、もう一度コピーしてください（<下層の文>）` | ファイルを一つコピーできないとき |
| A01009 | `ゴミ箱のフォルダを用意できませんでした。空き容量と、~/Library/Application Support に書けるかを確かめてください（<下層の文>）` | ゴミ箱のフォルダを作れないとき |
| A01010 | `一時のフォルダを作れませんでした。空き容量を確かめてください（<下層の文>）` | 描いたページなどを置く一時のフォルダを作れないとき |
| A01011 | `一時のフォルダの名前として使えない名前です：<名前>。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、一つの名前でない一時のフォルダの名前を渡したとき |
| A01012 | `画像の書き込みの要求に、書く先のパスか中身がありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 貼り付けた画像の書き込みの要求が壊れているとき |
| A01013 | `<パス> はシンボリックリンクのため書きません。リンク先のファイルを開いて編集してください` | シンボリックリンクに書こうとしたとき（[ADR 0045](adr/0045-symlinks.md)） |
| A01014 | `名前が一つの名前ではないため、項目を作れません。ほかの名前を入れてください` | 作る項目の名前が空、`.`、`..` か、区切りを含むとき |
| A01015 | `作る項目に親フォルダがありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 作る項目のパスに親が無いとき |
| A01016 | `項目が <数> 個あり、zip に入れられる 65535 個を超えるため、書き出せません。中のフォルダを分けて書き出してください` | 「zip で書き出す…」で、項目が 65535 を超えるとき（[ADR 0077](adr/0077-hand-sidebar-files-outside.md)） |
| A01017 | `4 GiB を超えるファイルがあるため、zip に書き出せません。そのファイルを外に移してから書き出してください` | 「zip で書き出す…」で、4 GiB を超えるファイルがあるとき |
| A01018 | `合わせて 4 GiB を超えるため、zip に書き出せません。中のフォルダを分けて書き出してください` | 「zip で書き出す…」で、中央ディレクトリの位置か大きさが 4 GiB を超えるとき |
| A01019 | `<パス> を読めないため、zip に書き出せません。読む権限を確かめてください（<下層の文>）` | 「zip で書き出す…」で、中の項目を読めないとき |
| A01020 | `<パス> がフォルダではないため、zip に書き出せません。ツリーの「読みなおす」を押してから、もう一度選んでください` | 「zip で書き出す…」の対象がフォルダでなくなっていたとき |
| A01021 | `名前の無いフォルダを zip に書き出そうとしました：<パス>。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 「zip で書き出す…」の対象のパスに名前が無いとき |
| A01022 | `書き出す間にフォルダの中身が変わったため、書き出せませんでした。もう一度「zip で書き出す…」を選んでください` | 書き出す間に、フォルダの項目が増えたか減ったとき |
| A01023 | `Unicode の正規化 (NFC) をすると同じ名前になる項目があるため、zip に書き出せません。どちらかの名前を変えてください：<名前>` | NFC にすると同じ名前になる項目が二つあるとき |
| A01024 | `名前が長すぎるため、zip に書き出せません。名前を短くしてください：<名前>` | zip に入れる名前が 65535 バイトを超えるとき |
| A01025 | `書き出す間に <パス> が変わったため、書き出せませんでした。もう一度「zip で書き出す…」を選んでください` | 書き出す間に、ファイルの大きさが変わったとき |
| A01026 | `zip の保存先にフォルダがありません：<パス>。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 保存パネルの返したパスに親が無いとき |
| A01027 | `メインスレッドの外からはクリップボードを読めません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | クリップボードを、メインスレッドの外から読もうとしたとき |
| A01028 | `メインスレッドの外からはクリップボードに書けません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | クリップボードに、メインスレッドの外から書こうとしたとき |
| A01029 | `クリップボードに書けませんでした。もう一度コピーしてください` | macOS がクリップボードへの書き込みを拒んだとき |
| A01030 | `メインスレッドの外からはドラッグを始められません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | ほかのアプリへのドラッグを、メインスレッドの外から始めようとしたとき |
| A01031 | `ドラッグを始めるウィンドウがありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | ドラッグを始めるウィンドウが無いとき |
| A01032 | `ドラッグを始めるウィンドウに中身がありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | ドラッグを始めるウィンドウに中身の画面が無いとき |
| A01033 | `ドラッグの操作を作れませんでした。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | macOS がドラッグの操作を作らなかったとき |
| A01034 | `貼り付けは macOS だけで使えます。macOS の Aleph で貼り付けてください` | macOS のほかで、ファイルを貼り付けようとしたとき |
| A01035 | `テキストの貼り付けは macOS だけで使えます。macOS の Aleph で貼り付けてください` | macOS のほかで、テキストを貼り付けようとしたとき |
| A01036 | `テキストのコピーは macOS だけで使えます。macOS の Aleph でコピーしてください` | macOS のほかで、テキストをコピーしようとしたとき |
| A01037 | `ファイルのコピーは macOS だけで使えます。macOS の Aleph でコピーしてください` | macOS のほかで、ファイルをコピーしようとしたとき |
| A01038 | `外へのドラッグは macOS だけで使えます。macOS の Aleph でドラッグしてください` | macOS のほかで、ほかのアプリへドラッグしようとしたとき |
| A01039 | `<パス> を zip に書き出せませんでした。保存先の空き容量と書く権限を確かめてから、もう一度「zip で書き出す…」を選んでください（<下層の文>）` | 「zip で書き出す…」が失敗したとき |
| A01040 | `ファイルをクリップボードにコピーできませんでした。もう一度「コピー」を選んでください（<下層の文>）` | ツリーの「コピー」が失敗したとき |
| A01041 | `<名前> を作れませんでした。理由を確かめてから、もう一度「<操作>」を選んでください（<下層の文>）` | ツリーの「フォルダを追加」か「シートを追加」が失敗したとき |
| A01042 | `ワークスペースを足せませんでした。フォルダを読む権限を確かめてから、もう一度フォルダを選んでください（<下層の文>）` | ワークスペースを足すのが失敗したとき |
| A01043 | `<名前> のフォントを用意できませんでした。「ライブラリ」でフォントがあるかを確かめてください（<下層の文>）` | 新しいプロジェクトのフォントを用意できないとき（警告） |
| A01044 | `<パス> はすでに Golem プロジェクトのため、初期化しません。ツリーでそのまま開いてください` | 初期化済みのワークスペースを初期化しようとしたとき（警告） |
| A01045 | `<パス> を Golem プロジェクトに初期化できませんでした。フォルダの書く権限を確かめてから、もう一度「Golem プロジェクトに初期化」を選んでください（<下層の文>）` | 「Golem プロジェクトに初期化」が失敗したとき |
| A01046 | `初期化したプロジェクトがツリーにありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 初期化の後に読みなおしたツリーに、そのプロジェクトが無いとき（次の文の括弧に入る） |
| A01047 | `<パス> は初期化しましたが、読みなおせませんでした。ツリーの「読みなおす」を押してください（<下層の文>）` | 初期化の後に、ツリーやプロジェクトを読みなおせないとき |
| A01048 | `ツリーの読み込みの後の処理に失敗しました。ツリーの「読みなおす」を選んでください（<下層の文>）` | ツリーの読み込みの後の処理（ウィキリンクの索引など）が失敗したとき |
| A01049 | `golem new でプロジェクト <名前> を作れませんでした。golem の出力を確かめてから、もう一度作ってください（<下層の文>）` | ツリーの新しいプロジェクト（ボタンとフォルダの右クリック）で、`golem new` が失敗したか、Rust が呼び出しを拒んだとき（[ADR 0217](adr/0217-create-a-project-in-a-folder-from-the-tree-menu.md)） |
| A01050 | `manifest.toml の章の一覧を更新できませんでした。manifest.toml を開いて、章の一覧を確かめてください（<下層の文>）` | 章の追加や切り替えで、manifest.toml を更新できないとき |
| A01051 | `選択した原稿を書き出せませんでした。保存先の書く権限と空き容量を確かめてから、もう一度「選択した原稿を書き出す」を選んでください（<下層の文>）` | 「選択した原稿を書き出す」が失敗したとき |
| A01052 | `プロジェクトの並び順を保存できませんでした。もう一度並べ替えてください（<下層の文>）` | 「一つ上へ」「一つ下へ」の後に、設定を保存できないとき |
| A01053 | `ファイルツリーの表示設定を保存できませんでした。もう一度切り替えてください（<下層の文>）` | 平滑化表示の切り替えの後に、設定を保存できないとき（[ADR 0309](adr/0309-toggle-flat-workspace-tree-view.md)） |
| A01054 | `<パス> が見つからないため、貼り付けられません。ほかのアプリで移していないかを確かめて、もう一度「切り取り」を選んでください` | 切り取った項目がディスクに無いとき（警告、[ADR 0109](adr/0109-cut-and-paste-in-the-tree.md)） |
| A01055 | `貼り付けるものがありません。ツリーで「切り取り」か「コピー」を選んでから、貼り付けてください` | 切り取りもクリップボードのファイルも無いとき（警告、[ADR 0109](adr/0109-cut-and-paste-in-the-tree.md)） |
| A01056 | `<名前> を切り取れませんでした。もう一度「切り取り」を選んでください（<下層の文>）` | ツリーの「切り取り」が失敗したとき |
| A01057 | `貼り付けられませんでした。理由を確かめてから、もう一度「貼り付け」を選んでください（<下層の文>）` | ツリーの「貼り付け」が失敗したとき |
| A01058 | `ほかのアプリへのドラッグを始められませんでした。もう一度ドラッグしてください（<下層の文>）` | ツリーからほかのアプリへのドラッグを始められないとき |
| A01059 | `移す先に同じ名前の項目があるため、移せません。どちらかの名前を変えてから移してください` | ツリーの中のドラッグで、移す先に同じ名前の項目があるとき（警告） |
| A01060 | `図版を差し込めませんでした。シートを保存してから、もう一度ドラッグしてください（<下層の文>）` | ツリーの画像をシートへドラッグして、図版を差し込めないとき |
| A01061 | `<コピーした項目の行><コピー先> にコピーできなかったものがあります。理由を確かめてから、もう一度コピーしてください<項目と理由の行>` | ツリーへのドロップと貼り付けで、コピーできなかった項目があるとき（一部ならば警告） |
| A01062 | `<コピー先> にコピーできませんでした。書く権限と空き容量を確かめてから、もう一度コピーしてください（<下層の文>）` | ツリーへのドロップと貼り付けのコピーが、まとめて失敗したとき |
| A01063 | `空いている名前がありません` | 理由の行：同じ名前に番号を付けた名前が、すべて使われていたとき |
| A01064 | `シンボリックリンクはコピーしません` | 理由の行：シンボリックリンクを落としたとき（[ADR 0078](adr/0078-accept-drops-on-the-tree.md)） |
| A01065 | `フォルダを、そのフォルダ自身かその中には落とせません` | 理由の行：フォルダを、そのフォルダ自身かその中に落としたとき |
| A01066 | `.DS_Store はコピーしません` | 理由の行：.DS_Store を落としたとき |
| A01067 | `ファイルでもフォルダでもありません` | 理由の行：ファイルでもフォルダでもないものを落としたとき |
| A01068 | `貼り付けた画像をファイルに書けませんでした。書く権限と空き容量を確かめてから、もう一度貼り付けてください（<下層の文>）` | シートに貼り付けた画像を、ファイルに書けないとき |
| A01069 | `貼り付けた画像を保存しましたが、シートに参照を差し込めませんでした。シートを開き、次の画像への参照を書いてください：<参照>` | 貼り付けた画像をファイルに書けたのに、シートに参照を差し込めないとき（<参照> は差し込むはずだった参照を `、` でつないだもの、[ADR 0233](adr/0233-tell-when-a-pasted-image-cannot-be-inserted.md)） |
| A01070 | `<パス> は元の場所がワークスペースの外のため、戻せません。設定の「ワークスペース」で元の場所を含むフォルダを足してから、戻してください` | ゴミ箱の項目の元の場所が、ワークスペースの外のとき |
| A01071 | `ほかのアプリで消されたか名前を変えられたため、<名前> がディスクにありません。保存は止めています。「閉じる」か「この内容で作りなおす」を選んでください` | 開いているシートのファイルが、ほかのアプリで消えたとき（警告、[ADR 0063](adr/0063-watch-files-changed-outside.md)） |
| A01072 | `<名前> がほかのアプリで変更され、Aleph での変更と <数> か所で食い違っています。保存は止めています。「食い違いを直す」を選ぶか、どちらかの内容にしてください` | ほかのアプリでの変更と Aleph での変更が食い違うとき（警告、[ADR 0063](adr/0063-watch-files-changed-outside.md)） |
| A01073 | `ファイルの変更の見張りを始められませんでした。ほかのアプリでファイルを変えたときは、Aleph のウィンドウに戻ると確かめます` | ファイルの変更の見張りを始められないとき（警告） |
| A01074 | `ほかのアプリでの移動に、開いているシートと参照を合わせられませんでした。移した項目を参照しているシートを開いて、参照を確かめてください（<下層の文>）` | ほかのアプリでの移動に追従できないとき（[ADR 0108](adr/0108-follow-moves-made-outside.md)） |
| A01075 | `<パス> が見つかりません。ファイルを移したか消したときは、そのファイルを開いてブックマークを付けなおしてください` | ブックマークのパネルで選んだブックマークのファイルが無いとき |
| A01076 | `クリップボードにコピーできませんでした。もう一度コピーしてください（<下層の文>）` | 下部パネルの「問題」、アシスタント、プレビューに表示した文を、クリップボードにコピーできないとき |
| A01077 | `見張るフォルダがありません` | 画面には出さない、ファイルの変更の見張りを始められない理由。画面は代わりに「ファイルの変更の見張りを始められませんでした。…」の警告を出す |
| A01078 | `フォルダの名前を読めません` | 画面には出さない、見張るフォルダの名前を FSEvents に渡せない理由 |
| A01079 | `FSEvents の見張りを作れません` | 画面には出さない、FSEvents が見張りを作らなかった理由 |
| A01080 | `FSEvents の見張りを始められません` | 画面には出さない、FSEvents が見張りを始めなかった理由 |
| A01081 | `赤字の案を原稿に反映できませんでした。原稿の今の文と赤字の状態を確かめてから、もう一度「反映」を押してください（<理由>）` | 赤字の案の「反映」を止めたとき。括弧には、`locked`（ほかで反映中）、`not_open`（未対応でない）、`unconfirmed`（位置が定まらない）、`text_mismatch`（原稿の文が案の前の文と違う）のどれかが入る |
| A01082 | `検索できませんでした。正規表現の書き方を確かめてください（<理由>）` | 検索のパネルで、検索する文字を正規表現として読めないとき |
| A01083 | `プロットを開けませんでした。プロジェクトのシートを開き、plot.csv があるかを確かめてから、もう一度「プロット」を選んでください（<理由>）` | 「プロット」を選んだ後に、`plot.csv` が無くなったか読めなくなったとき。括弧には、開けない理由が入る |
| A01084 | `ワークスペースとプロットはゴミ箱に移せません。Finder で移すときは、ツリーの右クリックの「Finder で表示」を選んでください` | ワークスペースのフォルダ、`plot.csv`、ワークスペースの外の項目を、ゴミ箱に移そうとしたとき |
| A01085 | `「-」で始まる名前のプロジェクトは作れません。もう一度「新しいプロジェクト」を選んで、ほかの名前にしてください` | 新しいプロジェクトの名前が `-` で始まるとき（[ADR 0048](adr/0048-paths-in-arguments-and-data-files.md)） |
| A01086 | `<名前> がもうあるため、作りませんでした。もう一度「新しいシート」を選んで、ほかの名前にしてください` | 新しいシートか章の名前が、もうあるファイルと同じとき |
| A01087 | `<ファイル名> がもうあるため、作りませんでした。ツリーでそのファイルを開いてください` | 行き先の無いウィキリンクからシートを作るときに、同じ名前のファイルができていたとき |
| A01088 | `「<名前>」という列がもうあるため、足しませんでした。もう一度「列」を押して、ほかの名前にしてください` | プロットに足す列の名前が、ほかの列と重なるとき |
| A01089 | `JSON に誤りがあるため整形しません。下部パネルの「問題」で誤りを確かめて直してから、もう一度「整形」を選んでください` | JSON のシートの整形か、整形してからの ⌘S で、文法の誤りがあるとき（[ADR 0021](adr/0021-json-files.md)） |

「理由の行」の文は、ドロップと貼り付けの結果の文の中で、項目の名前の後の括弧に入る。

### Git

対象のファイル：`src-tauri/src/git.rs`、`src-tauri/src/git/conflicts.rs`、`src-tauri/src/git/identity.rs`、`src-tauri/src/git/remote.rs`、`app/gitpanel.ts`、`app/auto-commit.ts`、`app/git-workflow.ts`、`app/git-ipc.ts`、`app/git-conflicts.ts`、`app/git.ts`、`app/difftab/frame.ts`、`app/tab-window-state.ts`、`app/difftab/snapshot-view.ts`、`app/difftab/workspace-draw.ts`

コードの種類：02。次の番号：68。廃止したコード：なし

| コード | 文 | 出すとき |
| --- | --- | --- |
| A02001 | `Git の操作に失敗しました。Git のパネルの「読みなおす」を押してから、もう一度操作してください（<下層の文>）` | libgit2 か、画面との受け渡しが失敗したとき |
| A02002 | `Git のファイルを読み書きできませんでした。ファイルの権限と空き容量を確かめてから、もう一度操作してください（<下層の文>）` | Git の操作の中でファイルの読み書きが失敗したとき |
| A02003 | `Git の処理が途中で止まりました。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。（<下層の文>）` | Git の処理が結果を返す前に止まったとき |
| A02004 | `Git の設定をロックできません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | グローバルの Git 設定を保存する前のロックが壊れているとき |
| A02005 | `Git をロックできません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 書き込む Git の操作の前のロックが壊れているとき |
| A02006 | `Git のリポジトリに作業ツリーがありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 見つけたリポジトリに作業ツリーが無いとき |
| A02007 | `Git に渡したファイルのパスが、ワークスペースからの相対パスではありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面から渡したパスが空、絶対パス、`..` や `.git` を含むとき |
| A02008 | `Git に渡したファイルのパスに親のフォルダがありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面から渡したパスの親を求められないとき |
| A02009 | `Git の設定ファイルのパスに NUL が含まれています。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 設定ファイルのパスを libgit2 に渡せないとき |
| A02010 | `ワークスペースがフォルダではないため、Git を使えません。設定の「ワークスペース」で、フォルダをワークスペースとして足してください` | ワークスペースのパスがフォルダでないとき |
| A02011 | `ワークスペースに Git のリポジトリが無いため、操作できません。Git のパネルの「初期化する」でリポジトリを作ってください` | リポジトリの無いワークスペースで、コミット、push、pull などをしたとき |
| A02012 | `ワークスペースが Git の作業ツリーの外にあるため、Git を使えません。設定の「ワークスペース」で、作業ツリーの中のフォルダをワークスペースとして足してください` | ワークスペースが作業ツリーの中に無いとき |
| A02013 | `ファイルが Git の作業ツリーの外にあるため、Git で比べられません。作業ツリーの中のファイルを選んでください` | 差分や最後のコミットの中身を、作業ツリーの外のファイルで求めたとき |
| A02014 | `ファイルがワークスペースの外にあるため、Git で扱えません。ワークスペースの中のファイルを選んでください` | ファイルの親のフォルダがワークスペースの外にあるとき |
| A02015 | `Git の管理ディレクトリ (.git) が作業ツリーと対応していないため、Git を使えません。.git が作業ツリーを正しく指しているか確かめてください` | `.git` の場所が作業ツリーと合わないとき |
| A02016 | `最後のコミットのファイルが UTF-8 のテキストではないため、変更を比べられません。ファイルを UTF-8 で保存してからコミットしてください` | 最後のコミットのファイルを UTF-8 で読めないとき |
| A02017 | `<パス> に Aleph の未対応の属性 <属性> が設定されているため、Git で扱えません。.gitattributes で、このファイルの <属性> を外してください` | 外部のフィルターが要るファイルをステージかチェックアウトするとき |
| A02018 | `ワークスペースの外の変更がステージに含まれているため、このワークスペースだけをコミットできません。設定の「ワークスペース」で、リポジトリのルートのフォルダをワークスペースとして足してください` | ワークスペースだけのコミットで、ステージにほかの変更があるとき |
| A02019 | `ステージするファイル <パス> がワークスペースの外を指しているため、コミットできません。このファイルのシンボリックリンクの先を確かめてください` | ステージするファイルがワークスペースの外を指すとき |
| A02020 | `コミットメッセージが空のため、コミットできません。Git のパネルでコミットメッセージを書いてください` | コミットメッセージが空のとき |
| A02021 | `Git の統合の途中のため、自動ではコミットできません。統合を終えてから、Git のパネルの「コミット」でコミットしてください` | 統合の途中で、自動のコミットをしたとき |
| A02022 | `Git の競合が残っているため、コミットできません。競合を解消してから、Git のパネルの「コミット」でコミットしてください` | ステージに競合が残っているとき |
| A02023 | `Git の競合の跡が残っているため、コミットしませんでした。<パス> の <開始> 行目から <終了> 行目<ほかの跡の数>です。残す文だけにして、<<<<<<< から >>>>>>> までの印の行を消してから、もう一度コミットしてください。` | 手動のコミットで、競合したファイルに跡が残っているとき（[ADR 0366](adr/0366-stop-commits-with-unsettled-git-conflicts.md)）。ほかの跡があれば、その数を「（ほか 2 か所）」の形で入れる |
| A02024 | `Git の競合が残っているため、自動ではコミットしませんでした。競合を解消してから、Git のパネルの「コミット」でコミットしてください` | 競合のあるリポジトリで、自動のコミットをしたとき |
| A02025 | `<ワークスペース名> を自動ではコミットしませんでした。自動コミットの範囲の外の変更（<パス> など）がステージにあります。その変更をコミットするか、ステージから外してください` | 自動のコミットで、範囲の外の変更がステージにあるとき（[ADR 0328](adr/0328-choose-automatic-commits-per-workspace.md)）。パスはリポジトリのルートからの相対パス |
| A02026 | `自動コミットから除くフォルダ <パス> を確かめられないため、自動ではコミットしませんでした。フォルダの権限を確かめてください` | 自動コミットを切ったワークスペースの場所を、権限などのため求められないとき（[ADR 0328](adr/0328-choose-automatic-commits-per-workspace.md)） |
| A02027 | `Git の名前とメールアドレスが無いため、コミットできません。設定の「Git」か、Git のパネルの「Git 設定を開く」で設定してください` | コミットの著者の名前かメールアドレスが無いとき |
| A02028 | `グローバルの Git 設定の場所が分からないため、読み書きできません。環境変数 HOME が絶対パスになっているか確かめてください` | グローバルの Git 設定の場所を求められないとき |
| A02029 | `開いた後に Git 設定の保存先が変わったため、保存できません。Git 設定を開き直してから保存してください` | Git 設定を開いた後に保存先が変わったとき |
| A02030 | `名前かメールアドレスに改行か NUL が含まれているため、保存できません。その文字を消してから保存してください` | Git 設定の入力に改行か NUL があるとき |
| A02031 | `名前かメールアドレスに Git の署名に使えない山かっこが含まれているため、保存できません。その文字を消してから保存してください` | Git 設定の入力を署名に使えないとき |
| A02032 | `<パス> の優先度が高いため、入力した Git 設定が有効になりません。そのファイルの user.name か user.email を直すか、消してください` | 優先度の高いほかの設定ファイルが、入力と違う値を持つとき |
| A02033 | `名前かメールアドレスが空のため、保存できません。両方を入力してから保存してください` | 保存した後に名前かメールアドレスが無くなるとき |
| A02034 | `リポジトリの Git 設定のファイルがシンボリックリンクのため、保存できません。.git/config を通常のファイルに置き換えてから保存してください` | リポジトリの設定ファイルがシンボリックリンクのとき |
| A02035 | `保存した Git 設定が、ほかの設定に上書きされて有効値に反映されません。Git 設定に出る取得元のファイルを直してください` | 保存した値が有効値にならないとき |
| A02036 | `リモートの URL が HTTPS か SSH の URL ではないため、接続できません。リモートの URL を、HTTPS か SSH の URL にしてください` | リモートの URL の形が違うとき |
| A02037 | `リモートの URL を読めないため、接続できません。リモートの URL を確かめてください` | リモートの URL から接続を作れないとき |
| A02038 | `HTTPS の証明書を検証できないため、接続できません。リモートの URL と、接続先の証明書を確かめてください` | HTTPS の証明書を検証できないとき |
| A02039 | `SSH のホスト鍵を検証できないため、接続できません。接続先の鍵を確かめ、既知ホストの設定 (~/.ssh/known_hosts) に登録してください` | SSH のホスト鍵が未知か不一致のとき |
| A02040 | `接続先が HTTPS の認証を求めています。ユーザー名とパスワードまたはトークンを入力してください` | HTTPS の接続先が認証を求めたとき |
| A02041 | `HTTPS の認証に失敗しました。ユーザー名とパスワードまたはトークンを確かめて、もう一度操作してください` | 入力した HTTPS の認証が通らなかったとき |
| A02042 | `SSH エージェントで認証できません。ssh-add で鍵をエージェントに登録し、その鍵がリモートに登録されているか確かめてください` | SSH エージェントの鍵で認証が通らなかったとき |
| A02043 | `Git の認証をキャンセルしたため、操作を止めました。続けるときは、もう一度操作して認証してください` | HTTPS の認証の入力を取り消したとき |
| A02044 | `認証の間に Git の接続先が変わったため、操作を止めました。もう一度操作してください` | 認証を入力する間に接続先が変わったとき |
| A02045 | `Git のリモート操作に失敗しました。ネットワークとリモートの URL を確かめてから、もう一度操作してください（<下層の文>）` | push か pull が、ほかの理由で失敗したとき |
| A02046 | `リモートが push を拒否しました。リモートの側のブランチの保護と、push の権限を確かめてください` | リモートが参照の更新を拒んだとき |
| A02047 | `リモートの履歴が先に進んでいるため push できません。先に pull して取り込んでから push してください` | push が fast-forward にならないとき |
| A02048 | `今の HEAD がブランチを指していないため、push と pull ができません。ブランチに切り替えてから操作してください` | HEAD がブランチを指していないとき |
| A02049 | `今のブランチに追跡先が無いため、push と pull ができません。git branch --set-upstream-to などで、追跡先のリモートとブランチを設定してください` | 今のブランチに追跡先が無いとき |
| A02050 | `今のブランチの push 先が複数あるため、push できません。リモートの push の refspec を一つにしてください` | push の refspec が今のブランチに複数合うとき |
| A02051 | `push 先がブランチではないため、push できません。リモートの push の refspec が refs/heads/ のブランチを指すようにしてください` | push の refspec の先がブランチでないとき |
| A02052 | `今のブランチの追跡先がリモートのブランチではないため、pull できません。追跡先にリモートのブランチを設定してください` | 追跡先がリモート追跡ブランチでないとき |
| A02053 | `操作の間に対象のリポジトリかブランチが変わったため、操作を止めました。もう一度操作してください` | push か pull の前に、リポジトリかブランチが変わったとき |
| A02054 | `操作の間に対象のワークスペースが変わったため、操作を止めました。対象のワークスペースに戻してから、もう一度操作してください` | push か pull の前に、ワークスペースが変わったとき |
| A02055 | `保存していないシートがあるため、pull できません。シートを保存してから pull してください` | pull の前に、保存していないシートがあるとき |
| A02056 | `Git の競合か統合の途中のため、pull できません。競合を解消し、Git のパネルの「コミット」でコミットしてから pull してください` | pull の前に、競合か統合の途中の状態があるとき |
| A02057 | `作業ツリーかステージにローカルの変更があるため、pull できません。変更をコミットしてから pull してください` | pull の前に、コミットしていない変更があるとき |
| A02058 | `取り込みで上書きされるローカルの変更があるため、pull を止めました。変更をコミットしてから pull してください` | 取り込みのチェックアウトがローカルの変更を上書きするとき |
| A02059 | `pull の間に Git のブランチが変わったため、取り込みを止めました。もう一度 pull してください` | 取得の後か取り込みの前に、ブランチが変わったとき |
| A02060 | `今のブランチに追跡先を取り込めない状態のため、pull できません。ターミナルで git status を実行して、リポジトリの状態を確かめてください` | 追跡先を fast-forward でもマージでも取り込めないとき |
| A02061 | `今のブランチにコミットが無いため、追跡先を取り込めません。一度コミットしてから pull してください` | マージする今のブランチにコミットが無いとき |
| A02062 | `pull で Git の競合が起きました。競合を解消してから、Git のパネルの「コミット」でコミットしてください` | pull のマージで競合が起きたとき |
| A02063 | `<パス>は中に別の Git のリポジトリがあるので、コミットに含めませんでした。含めるには、そのフォルダの .git を外すか、サブモジュールとして登録してください。` | コミットするフォルダの中に、別の Git のリポジトリがあるとき（警告） |
| A02064 | `差分のタブを隔離する iframe を作れません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 差分のタブの本文を表示する iframe が sandbox に対応していないとき |
| A02065 | `差分を読み込めませんでした。「再読み込み」を押してください` | 差分のタブで、Git の差分を読めないとき |
| A02066 | `対象のシートが開いていないため、差分を再読み込みできません。シートを開いてから、もう一度「再読み込み」を押してください` | 差分のタブか別ウィンドウの差分で、元のシートを閉じた後に「再読み込み」を押したとき |
| A02067 | `比較元を Git から読めないため、差分を再読み込みできませんでした。もう一度「再読み込み」を押してください` | 差分の「再読み込み」で、コミット済みの文を Git から読めないとき |

### Golem と LSP

対象のファイル：`src-tauri/src/lsp.rs`、`src-tauri/src/tree_move.rs`、`src-tauri/src/project_init.rs`、`src-tauri/src/project_settings.rs`、`src-tauri/src/platform/mod.rs`、`src-tauri/src/platform/windows.rs`、`src-tauri/src/platform/relative/unix.rs`、`src-tauri/src/platform/relative/windows.rs`、`app/lsp/mount.ts`、`app/lsp/file-move.ts`、`app/projectbuildmount.ts`、`app/preview/mount.ts`、`app/preview/sheet-preview.ts`、`app/tree-move.ts`、`app/tree-move-flow.ts`、`src-tauri/src/tree_move/recovery.rs`、`app/move-plan.ts`、`app/outside-move.ts`、`app/notes-move.ts`、`app/attach.ts`、`app/lsp/symbol-menu-model.ts`、`app/preview/error-frame.ts`、`app/compositionmount.ts`、`app/plot/mount.ts`、`app/preview/window.ts`、`app/preview/finishing.ts`、`app/preview/book-pdf.ts`、`app/preview/book3d-host.ts`、`app/preview/publication.ts`、`app/preview/publication-view.ts`、`app/preview/proof/height3d.ts`、`app/preview/proof/proof-worker.ts`、`app/preview/book.ts`、`app/preview/book-view.ts`、`app/preview/render.ts`、`app/preview/frame-marks.ts`、`app/preview/book-layout.ts`、`app/preview/proof/messages.ts`、`app/preview/proof/view.ts`、`app/preview/proof/plates.ts`、`app/preview/proof/readout.ts`、`app/preview/proof/ink.ts`、`app/preview/proof/paper.ts`、`src-tauri/src/platform/renames.rs`、`app/cover.ts`、`app/migratemount.ts`、`app/migrate.ts`、`app/projectbuild.ts`、`app/composition.ts`、`app/regex/inspector-model.ts`、`app/editor/paged-view.ts`、`app/editor/page-breaks.ts`、`app/editor/page-breaks-mount.ts`、`app/style-panel-model.ts`、`app/stylepanel.ts`、`app/problem-explain.ts`、`app/problemsmount.ts`、`app/preview/page-jump-mount.ts`、`app/editor/format-toolbar.ts`

この種類は、Golem LSP の起動と送受信、golem fmt、ビルドとプレビュー（製本 3D、分版、出力形式、表紙とカバーの仕上がりを含む）、ツリーの中での移動とほかのアプリでの移動に合わせた参照の更新、ワークスペースの根の Golem プロジェクトへの初期化を含む。
移動と初期化の途中で止まった理由と、プレビューを組めなかった理由は、次の「理由」の表の文で、画面に届く文の括弧の中に入る。

コードの種類：03。次の番号：255。廃止したコード：A03089、A03090、A03091

| コード | 文 | 出すとき |
| --- | --- | --- |
| A03001 | `Golem LSP の管理の表をロックできません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。（<下層の文>）` | Golem LSP の表のロックが壊れているとき |
| A03002 | `Golem LSP を止められません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。（<下層の文>）` | Golem LSP のプロセスを待てないか止められないとき |
| A03003 | `<フォルダ> を開けないため、Golem LSP を起動できません。プロジェクトのフォルダがあるかを確かめてください（<下層の文>）` | Golem LSP を動かすフォルダが無いとき |
| A03004 | `Golem LSP の起動を、終了の処理中か同じ ID の接続があるため受け付けられません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | Aleph の終了中か、同じ ID の Golem LSP を起動しようとしたとき |
| A03005 | `<プログラム> を Golem LSP として起動できませんでした。設定の「Golem・shem・ktav・Sofel」で、Golem の行の「再読み込み」を押してください（<下層の文>）` | golem のプログラムを起動できないとき |
| A03006 | `Golem LSP の入出力を開けません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 起動した Golem LSP の標準入出力が無いとき |
| A03007 | `Golem LSP の接続がありません：<ID>。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、起動していない Golem LSP に送ろうとしたとき |
| A03008 | `Golem LSP に送れませんでした。設定の「Golem・shem・ktav・Sofel」で、Golem の行の「再読み込み」を押してください（<下層の文>）` | Golem LSP の標準入力に書けないとき |
| A03009 | `<名前> を golem fmt で整形できませんでした。Golem の出力を確かめて直してから、もう一度保存してください（<下層の文>）` | ⌘S の整形で、golem fmt が失敗したとき |
| A03010 | `Golem LSP の定義、参照、名前の変更を終えられませんでした。シートを保存してから、もう一度操作してください（<下層の文>）` | シンボルの定義、参照、名前の変更が失敗したとき |
| A03011 | `移動の後に Golem LSP との接続が切れました。再接続したときに索引を作りなおすので、参照の候補が古いときは少し待ってから操作してください` | 移動を Golem LSP に知らせる前に接続が切れたとき（警告） |
| A03012 | `ビルドできませんでした。「下部パネルを開く」でビルドログを確かめてください` | プロジェクトのビルドが失敗したとき |
| A03013 | `ビルドでエラーが <数> 件あります。「下部パネルを開く」で問題を確かめて直してください` | ビルドは終わったが、エラーの診断があるとき |
| A03014 | `「<パス>」（フェイス <番号>）に一致する版がありません。使う版を共有ライブラリに登録してください` | 出力フォントの確認で、出力に使うフォントに一致する版が ktav に一つも無いとき |
| A03015 | `プレビューを更新できませんでした。シートの問題を直して保存すると、組みなおします（<下層の文>）` | プレビューの組版か描画が失敗したとき |
| A03016 | `シートのページを組めませんでした。シートの問題を直すと、組みなおします（<下層の文>）` | 「シート」のページの組版か描画が失敗したとき |
| A03017 | `この原稿は本の並びにないので、シートを組めません。ツリーでこの原稿を右クリックして「chapters に追加」を選ぶか、プレビューの「全体」に切り替えてください` | 「シート」で開いている `.gm` が `manifest.toml` の並びにないとき |
| A03018 | `manifest.toml を TOML として読めないので、章の並びが分かりません。manifest.toml を開いて直してください` | 「シート」で開いている `.gm` が見つからず、`manifest.toml` が TOML として読めないとき |
| A03019 | `manifest.toml に chapters がないので、章の並びが分かりません。manifest.toml を開いて直してください` | 「シート」を組むときに `manifest.toml` に `chapters` がないとき |
| A03020 | `manifest.toml の chapters が配列でないので、章の並びが分かりません。manifest.toml を開いて直してください` | 「シート」を組むときに `chapters` が配列でも `[[chapters]]` でもないとき |
| A03021 | `manifest.toml の chapters に、読めない項目があります。manifest.toml を開いて直してください` | 「シート」で開いている `.gm` が見つからず、`chapters` にパスも `file` もない項目があるとき |
| A03022 | `この Golem はシートだけの組版に対応していません。設定の「Golem・shem・ktav・Sofel」で、Golem を新しくしてください` | シートを求めた言語サーバーに `golem/sheetPdf` が無いとき |
| A03023 | `許可したフォントの許可を、Golem がくりかえし求めました。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください` | 許可したフォントを添えても、Golem がシートのフォントの許可を三度続けて求めたとき |
| A03024 | `ゲラ PDF を書き出せませんでした。シートの問題を直してから、もう一度書き出してください（<下層の文>）` | ゲラ PDF の書き出しが失敗したとき（[ADR 0245](adr/0245-galley-mode.md)） |
| A03025 | `<名前> のプレビューのウィンドウを開けませんでした。もう一度開いてください（<下層の文>）` | 本文かページのプレビューのウィンドウを開けないとき |
| A03026 | `ほかのワークスペースへは移せません。同じワークスペースの中のフォルダに落としてください` | ツリーの中のドラッグで、ほかのワークスペースに落としたとき（警告、[ADR 0100](adr/0100-move-tree-files-and-folders.md)） |
| A03027 | `ワークスペースそのものと、プロジェクト直下の設定ファイルは移せません。ほかの項目をドラッグしてください` | ワークスペースの根か、プロジェクト直下の設定ファイルをドラッグしたとき（警告） |
| A03028 | `項目を、それ自身かその中へは移せません。ほかのフォルダに落としてください` | フォルダを、それ自身かその中に落としたとき（警告） |
| A03029 | `プロジェクトを含む項目は、ほかのプロジェクトの中へ移せません。プロジェクトの外のフォルダに落としてください` | プロジェクトを含む項目を、プロジェクトの中に落としたとき（警告） |
| A03030 | `<ワークスペース> でほかの移動を実行しているため、移せません。終わってから、もう一度ドラッグしてください` | 移動の途中で、次の移動を始めようとしたとき（警告） |
| A03031 | `移動を完了できませんでした。理由を確かめてから、もう一度ドラッグしてください（<理由>）` | ツリーの中の移動が途中で止まったとき |
| A03032 | `<ワークスペース> でほかの移動か改名を実行しているため、名前を変えられません。終わってから、もう一度「名前を変える」を選んでください` | 移動か改名の途中で、改名を始めようとしたとき（警告、[ADR 0071](adr/0071-update-path-references-on-rename.md)） |
| A03033 | `<名前> の名前を変えられませんでした。理由を確かめてから、もう一度「名前を変える」を選んでください（<理由>）` | ツリーの改名が途中で止まったとき |
| A03034 | `前回中断した移動か改名を、記録から元に戻しました` | 移動か改名の前に、中断した移動か改名を復旧の記録から戻したとき（警告、[ADR 0265](adr/0265-require-a-complete-rename-plan-and-persistent-recovery.md)） |
| A03035 | `移したシートのノートと目標を移せなかったため、一件も移していません。ノートと目標は元の場所に残っているので、シートを元の場所に戻すと使えます（<理由>）` | ほかのアプリでの移動に、ノートと目標を合わせられないとき（警告、[ADR 0108](adr/0108-follow-moves-made-outside.md)） |
| A03036 | `参照の更新の対象が変わり続けたため、更新できませんでした。編集が落ち着いてから、移した項目を参照しているシートを開いて、参照を確かめてください` | ほかのアプリでの移動の後の参照の更新を、三回計画しなおしても適用できないとき（警告） |
| A03037 | `参照を更新できませんでした。移した項目を参照しているシートを開いて、参照を確かめてください（<理由>）` | ほかのアプリでの移動の後の参照の更新が失敗したとき |
| A03038 | `<数> 件の移動は参照を更新できない組み合わせのため、参照を更新しません。移した項目を参照しているシートを開いて、参照を直してください` | ほかのアプリでの移動が、互いに重なる組み合わせのとき（警告） |
| A03039 | `Golem LSP が移動後の参照の更新に対応していないため、参照を更新しません。新しい版の Golem にすると、更新できます` | Golem LSP が移動後の参照の更新に対応していないとき（警告） |
| A03040 | `移動後の参照の更新を計画できませんでした。移した項目を参照しているシートを開いて、参照を確かめてください（<理由>）` | ほかのアプリでの移動の後の参照の更新を計画できないとき |
| A03041 | `禁則とぶら下げの設定を読めませんでした。プロジェクトの style.toml の禁則とぶら下げの設定を確かめてください（<下層の文>）` | `golem kinsoku` が禁則とぶら下げの設定を読めなかったとき |
| A03042 | `プレビューを隔離する iframe を作れません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | プレビューのエラーを表示する iframe が sandbox に対応していないとき |
| A03043 | `ファイルの名前を、参照を更新する計画なしに変えようとしました。改名には、ワークスペース内のすべての参照を更新できる計画が必要です。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 参照を更新する計画を通さずに、名前を変えるコマンドが呼ばれたとき（[ADR 0265](adr/0265-require-a-complete-rename-plan-and-persistent-recovery.md)） |
| A03044 | `表紙とカバーの仕上がりを描けませんでした。PDF と同じフォルダの finishing.json を確かめてから、PDF を開きなおしてください（<下層の文>）` | `shem cover-preview` が表紙かブックカバーの画像を描けなかったとき |
| A03045 | `選んだ表紙 PDF にページがないため、表紙を付けられません。「表紙 PDF を選ぶ…」で、ページのある PDF を選んでください` | 製本 3D で選んだ表紙の PDF に、ページが無いとき |
| A03046 | `製本 3D の PDF をすでに閉じたため、ページを描けません。もう一度「製本 3D」を押してください` | 製本 3D の PDF を閉じた後に、そのページを描こうとしたとき |
| A03047 | `Golem から、出力できる形式の一覧を得られませんでした。<次の一手>（<下層の文>）` | `golem build --list-targets` の答えを得られないか、読めないとき。出力形式の画面の「出力情報」に出す |
| A03048 | `「表示」を描けませんでした。「更新」でもう一度作ってください（<下層の文>）` | 出力形式の画面で、生成した Markdown の「表示」を描けなかったとき |
| A03049 | `finishing.json を読めないため、表紙とカバーの仕上がりを描けません。PDF と同じフォルダの finishing.json を直してから、PDF を開きなおしてください（<理由>）` | PDF と同じフォルダの `finishing.json` を読めないとき |
| A03050 | `この shem は表紙とカバーの仕上がりを描けません。設定の「Golem・shem・ktav・Sofel」で、shem を shem ADR 0112 に対応した版にするか、「通常の表示に切り替え」を押してください` | 使用中の shem に `cover-preview` が無いとき |
| A03051 | `この shem は finishing.json の version 2 に対応していないため、表紙とカバーの仕上がりを描けません。設定の「Golem・shem・ktav・Sofel」で、shem を shem ADR 0146 に対応した版にするか、「通常の表示に切り替え」を押してください` | 使用中の shem が version 2 の `finishing.json` を読めないとき |
| A03052 | `仕上がりの紙面を描けなかったため、見開きとノドの警告を出せません。「単ページ」に切り替えるか、PDF を作りなおしてから、もう一度選んでください` | 見開きか「ノドの警告」で使う、仕上がりの大きさの画像を shem が描けなかったとき。ページの表示の操作の横に出す |
| A03053 | `製本 3D の PDF を読めませんでした。PDF を作りなおしてから、もう一度「製本 3D」を押してください` | 製本 3D で、shem.wasm が理由を出さずに PDF を読めなかったとき |
| A03054 | `このページの画像を読み込めませんでした。シートを保存して組みなおすか、PDF を開きなおしてください` | ページの画像を読み込めなかったとき。そのページの場所に出す |
| A03055 | `出力できる形式が分からないため、表示できません。「出力情報」で理由を確かめてください` | 出力形式の画面で、形式の一覧を得られないとき |
| A03056 | `出力のファイルが見つからないため、表示できません。「更新」でもう一度作ってください` | 出力形式の画面で、`golem build` の後に出力のファイルが無いとき |
| A03057 | `Golem が理由を出さずに終わったため、出力を作れませんでした（終了コード <番号>）。「更新」でもう一度作ってください` | 出力形式の画面の `golem build` が、何も出力せずに失敗したとき |
| A03058 | `分版を表示できません。使っている shem.wasm に分版の API（shem ADR 0086）がありません。shem ADR 0086 を含む shem の shem.wasm を、shem のバイナリと同じフォルダーに置いてから、もう一度「分版」を押してください` | 設定とバイナリの隣の shem.wasm のどちらにも、分版の API が無いとき。足りない関数の名前を後に添える |
| A03059 | `分版を表示できません。shem.wasm を WebAssembly として読めませんでした。shem.wasm を置きなおしてから、もう一度「分版」を押してください` | 「分版」で、shem.wasm を WebAssembly として読めないとき |
| A03060 | `PDF の出力インテントで分版できませんでした（<理由>）。「印刷条件を選ぶ」で ICC プロファイルを選ぶか、「通常表示に戻る」を押してください` | 「分版」で、PDF の出力インテントで分版できないとき |
| A03061 | `PDF の出力インテントで分版できませんでした（<理由>）。「分版」で印刷条件を選んで確かめてください` | インキ量の読み取りで、PDF の出力インテントで分版できないとき |
| A03062 | `インキ量を出せません。分版する PDF を開けませんでした。組みなおしてから、もう一度ページを指してください` | インキ量の読み取りで、分版する PDF を開けないとき |
| A03063 | `分版の処理が途中で止まったため、分版を表示できません。「通常表示に戻る」を押してから、もう一度「分版」を押してください（<理由>）` | 「分版」の処理を行う Worker が、答える前に止まったとき |
| A03064 | `選んだ印刷条件で分版できませんでした（<理由>）。別の CMYK の ICC プロファイルを選ぶか、「通常表示に戻る」を押してください` | 「分版」で、選んだ ICC プロファイルで分版できないとき |
| A03065 | `製本 3D を表示できません。使っている shem.wasm に製本プレビューの API（shem ADR 0111）がありません。shem ADR 0111 に対応した shem.wasm を、shem のバイナリと同じフォルダーに置いてから、もう一度「製本 3D」を押してください` | shem.wasm に製本プレビューの API が無いとき。足りない関数の名前を後に添える |
| A03066 | `製本 3D を表示できません。shem.wasm を WebAssembly として読めませんでした。shem.wasm を置きなおしてから、もう一度「製本 3D」を押してください` | 「製本 3D」で、shem.wasm を WebAssembly として読めないとき |
| A03067 | `明示の紙白指定を使えません。使っている shem.wasm に用紙色拡張がありません。shem ADR 0110 に対応した shem.wasm に置き換えてください` | 「分版」で紙白を明示したが、shem.wasm に用紙色の拡張が無いとき |
| A03068 | `plates.json を読めませんでした。Golem で PDF を組みなおしてください` | `plates.json` を JSON として読めないとき。分版とインキ量の版の名前の下に出す |
| A03069 | `plates.json の形が違います。Golem で PDF を組みなおしてください` | `plates.json` に要る項目が無いか、形が合わないとき |
| A03070 | `plates.json は別の PDF のものです。Golem で PDF を組みなおしてください` | `plates.json` の SHA-256 が PDF と合わないとき |
| A03071 | `plates.json の version <版> を、この Aleph は読めません。Aleph を新しくしてください` | `plates.json` の版が、この Aleph の読める版より新しいとき |
| A03072 | `仕上がり表示の位置を版に合わせられません。通常の表示に切り替えてください` | インキ量の読み取りで、仕上がりの表示の位置を版の画素に対応づけられないとき |
| A03073 | `ページの画像と版の画素の数が合いません。組みなおしてから、もう一度ページを指してください` | インキ量の読み取りで、ページの画像と版の画素の数が合わないとき |
| A03074 | `総インキ量の上限を読めません。0 から 400 までの数で書いてください（例：300、287.5）` | 「分版」の総インキ量の上限が、0 以上の十進の数でないとき |
| A03075 | `総インキ量の上限が 400 % を超えています。400 以下の数を書いてください` | 「分版」の総インキ量の上限が 400 を超えるとき |
| A03076 | `<欄の名前>が正の数ではありません。0 より大きい有限の数を入力してください` | 「分版」か「製本 3D」の用紙の設定で、正の数を書く欄の値が正の数でないとき |
| A03077 | `<欄の名前>が 0 以上の数ではありません。0 以上の有限の数を入力してください` | 「製本 3D」で、0 以上の数を書く欄の値が負か、数でないとき |
| A03078 | `<用紙>の紙白 XYZ に空の欄があります。X、Y、Z をすべて入力してください` | 「製本 3D」の紙白を XYZ で書くときに、空の欄があるとき |
| A03079 | `紙白 XYZ (D50) に、正の数でない値があります。X・Y・Z すべてに 0 より大きい有限の数を入力してください` | 「分版」の紙白 XYZ に、正の数でない値があるとき |
| A03080 | `連量 (kg) が空です。連量 (kg) を入力してください` | 「分版」の用紙の連量の欄のうち、連量 (kg) だけが空のとき |
| A03081 | `原紙幅 (mm) が空です。原紙幅 (mm) を入力してください` | 「分版」の用紙の連量の欄のうち、原紙幅 (mm) だけが空のとき |
| A03082 | `原紙高さ (mm) が空です。原紙高さ (mm) を入力してください` | 「分版」の用紙の連量の欄のうち、原紙高さ (mm) だけが空のとき |
| A03201 | `本文ページ <番号> の仕上がり寸法がほかのページと異なるため、製本 3D で見られません。「単ページ」に切り替えるか、ページの寸法をそろえて PDF を作りなおしてください` | 「製本 3D」で、本文のページの仕上がりの寸法がそろっていないとき |
| A03202 | `分版を描けませんでした。設定を変えるか、「通常表示に戻る」を押してください（<shem の文>）` | 「分版」で、選んだ設定のページを shem が描けないとき。プレビューの「分版」の状態の行に出す |

理由の文は次のとおりである。
Rust の側の理由は、`<パス>: <理由>` の形で、対象のパスの後に付く。

| コード | 理由 | 出すとき |
| --- | --- | --- |
| A03083 | `改名の応答を待つ間にファイルが変わりました: <パス>` | シンボルの名前の変更の応答を待つ間に、対象のファイルが変わったとき |
| A03084 | `開いているファイルを編集できません: <パス>` | シンボルの名前の変更で、開いているファイルを書き換えられないとき |
| A03085 | `ワークスペース外または不正な URI：<URI>` | Golem LSP の移動の計画が、ワークスペースの外を指すとき |
| A03086 | `不正なスナップショット：<パス>` | Golem LSP の移動の計画の検査対象が、送ったものと合わないとき |
| A03087 | `検査外のプロジェクト：<URI>` | Golem LSP の移動の計画が、検査対象の外のプロジェクトを指すとき |
| A03088 | `組版中にマニフェストかスタイルが変わりました` | ページのプレビューの組版の間に、manifest.toml か style.toml が変わったとき |
| A03249 | `Golem が本の PDF を作りませんでした。「問題」の一覧を確かめてから、組みなおしてください` | ページのプレビュー（ゲラと名前付き PDF を含む）の組版の後に、PDF が無いとき |
| A03092 | `同じ名前の項目があります：<パス>` | 移動の先に、同じ名前の項目があるとき |
| A03093 | `日本語の変換を確定してから移動してください` | 移動する項目のシートで、日本語の変換が確定していないとき |
| A03094 | `Golem LSP が移動計画の契約版 1 に対応していません` | Golem LSP が移動の計画に対応していないとき |
| A03095 | `Golem LSP が、ワークスペース内のすべての参照を調べる改名計画（契約版 2）に対応していません。対応する Golem に替えてから、もう一度「名前を変える」を選んでください` | Golem LSP が `golem/planFileMove` の契約版 2 を通知しないとき（[ADR 0265](adr/0265-require-a-complete-rename-plan-and-persistent-recovery.md)） |
| A03096 | `<名前> の名前は変えられません` | 改名する項目が、改名できない項目のとき（警告） |
| A03097 | `Golem LSP の検査対象が一致しません` | Golem LSP が返した検査対象が、ツリーと合わないとき |
| A03098 | `章登録を更新する前に保存してください：<パス>` | 章の登録を変える manifest.toml に、保存していない変更があるとき |
| A03099 | `開いている参照元を編集できません：<パス>` | 移動の参照の更新で、開いている参照元を書き換えられないとき |
| A03100 | `検査対象の変更が続いたため移動できませんでした` | 移動の計画を三回取りなおしても、検査対象が変わり続けたとき |
| A03101 | `Golem の参照編集にメタデータが含まれています` | Golem LSP の参照の編集が、ノートと目標のファイルを含むとき |
| A03102 | `日本語の変換を確定してから更新してください` | ほかのアプリでの移動の後の参照の更新で、日本語の変換が確定していないとき |
| A03103 | `Golem LSP が移動後の参照の更新に対応していません` | 参照の更新の計画しなおしで、Golem LSP が対応していないとき |
| A03104 | `メタデータを読めません：<パス>` | 移動に合わせるノートと目標のファイルを読めないとき |
| A03105 | `メタデータを確認できません：<パス>` | 移動の先のノートと目標のファイルを確かめられないとき |
| A03106 | `移動先にメタデータがあります：<キー>` | 移動の先に、同じシートのノートと目標がすでにあるとき |
| A03107 | `通常のファイルまたはフォルダではありません` | 移動の検査で、ワークスペースの中にファイルでもフォルダでもない項目があるとき |
| A03108 | `UTF-8 のパスではありません` | 移動の検査で、UTF-8 でない名前の項目があるとき |
| A03109 | `不正な相対パスです` | 移動の対象のパスが、ワークスペースからの相対パスにならないとき |
| A03110 | `シンボリックリンクは使えません` | 移動の対象のパスに、シンボリックリンクがあるとき |
| A03111 | `親フォルダではありません` | 移動の対象か先の親が、フォルダでないとき |
| A03112 | `通常のファイルではありません` | 移動で書き換えるファイルが、通常のファイルでないとき |
| A03113 | `親フォルダがありません` | 移動の先に親が無いとき |
| A03114 | `同じ登録済みワークスペース内で移動してください` | 移動の元と先が、同じワークスペースに無いとき |
| A03115 | `通常のフォルダではありません` | ワークスペースの根が、通常のフォルダでないとき |
| A03116 | `同名の項目を別の親フォルダに移動してください` | 移動の先の名前が、元の名前と違うか、親が同じとき |
| A03117 | `同じ名前の項目があります` | 移動の先に、同じ名前の項目があるとき |
| A03118 | `プロジェクト直下の設定ファイルは移動できません` | プロジェクト直下の設定ファイルを移そうとしたとき |
| A03119 | `同じフォルダの中で別の名前を付けてください` | 改名の先が、別のフォルダか元と同じ名前のとき |
| A03120 | `プロジェクト直下の設定ファイルの名前には変えられません` | プロジェクト直下で、`plot.csv`、`manifest.toml`、`style.toml` の名前に変えようとしたとき |
| A03121 | `未完の復旧記録があります` | 移動か改名の記録を書く前に、前の記録が残っているとき |
| A03122 | `中断した移動か改名を元に戻せないため、復旧を保留しました。中断した後に変わった項目：<パス>。復旧の記録：<パス>` | 復旧の記録にある項目が、記録の書き込みの前とも後とも違うとき。動かした項目が前と後のどちらのパスにあるかを決められないとき（[ADR 0265](adr/0265-require-a-complete-rename-plan-and-persistent-recovery.md)、[ADR 0342](adr/0342-move-a-file-whose-own-references-change.md)） |
| A03123 | `プロジェクトを含む項目は、ほかのプロジェクトの中へ移動できません` | プロジェクトを含む項目を、プロジェクトの中に移そうとしたとき |
| A03124 | `異なるファイルシステムへは移動できません` | 移動の先が、ほかのボリュームにあるとき |
| A03125 | `編集後に変更されたため保持しました` | 書き換えたファイルが、戻す前にほかで変わったとき |
| A03126 | `<エラー>\n<戻した結果>\n<パス> に保持しました` | 書き換えたファイルを戻せず、元の内容を一時のファイルに残したとき |
| A03127 | `計画取得後に本文が変わりました` | 移動の計画を取った後に、対象のファイルが変わったとき |
| A03128 | `元の内容をここに保持しました` | 書き換えの途中で止まり、元の内容を一時のファイルに残したとき |
| A03129 | `計画の適用中に本文が変わりました` | 書き換えの途中で、対象のファイルが変わったとき |
| A03130 | `移動処理中に検査対象の本文が変わりました` | 移動の途中で、検査対象のファイルが変わったとき |
| A03131 | `移動処理中に検査対象のフォルダの項目が変わりました` | 移動の途中で、検査対象のフォルダの項目が変わったとき |
| A03132 | `移動した項目を確認できません` | 移動の後に、移した項目が先に無いとき |
| A03133 | `計画取得後にフォルダの項目が変わりました` | 移動の計画を取った後に、フォルダの項目が変わったとき |
| A03134 | `同じファイルを二重に編集できません` | 移動の計画が、同じファイルを二度書き換えるとき |
| A03135 | `移動した項目を確認できないため戻せません` | 移動を戻すときに、移した項目が見つからないとき |
| A03136 | `移動した項目の所在を確認できません：<元> / <先>` | 移動を戻せず、移した項目が元にも先にも無いとき |
| A03137 | `登録済みのワークスペースではありません` | 参照の書き換えの対象が、登録したワークスペースでないとき |
| A03138 | `ワークスペースの外は編集できません` | 参照の書き換えが、ワークスペースの外のファイルを指すとき |
| A03139 | `ワークスペースで移動を実行中です` | 同じワークスペースで、ほかの移動か書き換えが動いているとき |
| A03140 | `golem <サブコマンド> に失敗しました（<下層の文>）` | 初期化で動かす golem が失敗したとき |
| A03141 | `フォルダ名を取得できません` | 初期化するフォルダに名前が無いとき |
| A03142 | `ルートが通常のフォルダではありません` | 初期化するワークスペースの根が、通常のフォルダでないとき |
| A03143 | `ルート外の一時フォルダを用意できません` | 初期化の生成先の一時のフォルダを、ワークスペースの外に作れないとき |
| A03144 | `初期化を実行中です` | 同じワークスペースの初期化が動いているとき |
| A03145 | `すでに Golem プロジェクトです` | 初期化するワークスペースの根が、すでにプロジェクトのとき |
| A03146 | `中に Golem プロジェクトのあるフォルダは初期化できません。\n<パスの一覧>` | 初期化するワークスペースの中に、プロジェクトがあるとき |
| A03147 | `生成先が通常のフォルダではありません` | golem new の生成先が、通常のフォルダでないとき |
| A03148 | `Git の内部ファイルを配置できません` | golem new の生成物が、.git の中に置くファイルを含むとき |
| A03149 | `生成された通常のファイルまたはフォルダではありません` | golem new の生成物に、ファイルでもフォルダでもない項目があるとき |
| A03150 | `生成結果に必要なファイルがありません` | golem new の生成物に、manifest.toml などが無いとき |
| A03151 | `生成された章がありません` | golem new の生成物に、章が無いとき |
| A03152 | `親フォルダに衝突があります` | 生成物を置く先の親に、フォルダでない項目があるとき |
| A03153 | `生成先と既存の項目が衝突します` | 生成物を置く先に、同じ名前の項目があるとき |
| A03154 | `作成後に親フォルダが変更されました` | 生成物を置いた後に、親のフォルダが変わったとき |
| A03155 | `作成後に変更されたため保持しました` | 置いた生成物を戻す前に、ほかで変わったとき |
| A03156 | `<エラー>。<パス> に保持しました（元の名前に戻せません: <下層の文>）` | 置いた生成物を元の名前に戻せず、一時の名前で残したとき |
| A03157 | `生成内容を書き込めません` | 生成物をファイルに書けないとき |
| A03158 | `ファイル名がありません` | コピーの先のパスに名前が無いとき |
| A03159 | `生成先の相対パスが不正です` | 生成物のパスが、生成先からの相対パスにならないとき |
| A03160 | `フォントの配置先が不正です` | フォントの置き先が、プロジェクトの fonts の外のとき |
| A03161 | `初期化中にルートが変わりました` | 初期化の途中で、ワークスペースの根が変わったとき |
| A03162 | `初期化中に生成した項目が変わりました` | 初期化の途中で、置いた生成物が変わったとき |
| A03163 | `<エラー>\n元に戻せなかった項目:\n<パスの一覧>` | 初期化を戻すときに、戻せない項目があったとき |
| A03164 | `パスに NUL があります` | 生成物のパスに NUL の文字があるとき |
| A03165 | `リンク先のパスが長すぎます` | 生成物のリンクの先のパスが長すぎるとき |
| A03166 | `Windows の Aleph では、まだ<機能>を使えません。macOS の Aleph で行ってください` | Windows の Aleph がまだ持たない機能を使ったとき。`<機能>` は「アシスタント」「プラグインから別のアプリで開く操作」（[ADR 0341](adr/0341-open-links-and-files-through-the-windows-shell-api.md)）のどちらか。「ファイルの変更の見張り」もあるが、画面には出さない |
| A03167 | `リンクなどの再解析ポイントは開けません` | Windows で、リンクを辿らずに開くパスか、開いたフォルダの中の名前が再解析ポイントのとき |
| A03168 | `<名前> は Windows で使えない名前です` | Windows で、開いたフォルダの中の名前が一つの名前でないか、作る名前と改名の先を Windows が別の名前か装置として読むとき |
| A03169 | `リンクではありません` | Windows で、リンクの先を読もうとした項目がリンクでないとき |
| A03170 | `パスを UTF-8 にできません：<パス>` | Windows で、バイト列として渡すパスが UTF-8 にならないとき |
| A03171 | `ファイルの移動の途中のため、ノートを変えられません：<ワークスペース>。移動が終わってから、もう一度操作してください` | 移動の途中に、そのワークスペースのノートを書き換えようとしたとき |
| A03172 | `ほかのファイルの移動の途中のため、ノートを移せません。移動が終わってから、もう一度操作してください` | 移動の途中に、別の移動がノートを移そうとしたとき |
| A03173 | `プロットのウィンドウの保存が 5 秒で終わりませんでした` | 移動の前に、プロットのウィンドウの保存を待ちきれなかったとき |
| A03174 | `プロジェクト外またはテキスト以外のファイル: <パス>` | Golem LSP の名前の変更が、プロジェクトの外か、テキストでないファイルを指したとき。「Golem LSP の定義、参照、名前の変更を終えられませんでした。…」の括弧に入る |
| A03175 | `Golem LSP からの改名応答を読み取れません` | 同じく、名前の変更の応答が形に合わないとき |
| A03176 | `Golem LSP から二種類の編集が返りました` | 同じく、名前の変更の応答が二つの形の編集を持つとき |
| A03177 | `Golem LSP からテキスト編集が返りませんでした` | 同じく、名前の変更の応答に編集が無いとき |
| A03178 | `Golem LSP からのテキスト編集を読み取れません` | 同じく、名前の変更の編集が形に合わないとき |
| A03179 | `Golem が理由を出さずに終わったため、本文を組めませんでした。シートを保存して、組みなおしてください` | 本文のプレビューの `golem build` が、何も出力せずに失敗したとき |
| A03180 | `ページの画像がないため、ページを表示できません。シートを保存して、組みなおしてください` | shem が理由を出さずにページの画像を描けなかったか、ページのプレビューのウィンドウに画像が届かなかったとき |
| A03181 | `分版の処理への依頼を読み取れませんでした` | 「分版」の処理を行う Worker に、依頼を渡せなかったとき |
| A03182 | `出力のファイルが上限（1 GiB）を超えているため、開けません。画像を小さくしてから、「更新」でもう一度作ってください` | 出力のファイルの検査で、ファイルの大きさが上限を超えたとき。この検査を呼ぶ画面はまだ無く、次の五つの文も同じである |
| A03183 | `出力のファイルの中の項目の数が上限（16,384）を超えているため、開けません。画像を減らしてから、「更新」でもう一度作ってください` | 同じ検査で、項目の数が上限を超えたとき |
| A03184 | `出力のファイルの中の <パス> が出力の範囲の外を指すため、開けません。「更新」でもう一度作ってください` | 同じ検査で、項目のパスが出力の外を指すとき |
| A03185 | `出力のファイルの中に <パス> が二つあるため、開けません。「更新」でもう一度作ってください` | 同じ検査で、正規化したパスが同じ項目が二つあるとき |
| A03186 | `出力のファイルの中の <パス> が上限（256 MiB）を超えているため、開けません。画像を小さくしてから、「更新」でもう一度作ってください` | 同じ検査で、一つの項目の大きさが上限を超えたとき |
| A03187 | `出力のファイルを展開した大きさが上限（2 GiB）を超えるため、開けません。画像を小さくしてから、「更新」でもう一度作ってください` | 同じ検査で、展開した大きさの合計が上限を超えたとき |
| A03188 | `finishing.json: JSON を読み取れません` | `finishing.json` が、JSON として読めないとき。「finishing.json を読めないため…」の括弧に入る |
| A03189 | `finishing.json: オブジェクトではありません` | `finishing.json` が、オブジェクトでないとき。「finishing.json を読めないため…」の括弧に入る |
| A03190 | `finishing.json: version は 1 または 2 である必要があります` | `finishing.json` が、`version` が 1 でも 2 でもないとき。「finishing.json を読めないため…」の括弧に入る |
| A03191 | `finishing.json: kind は cover または jacket である必要があります` | `finishing.json` が、`kind` が本体表紙でもカバーでもないとき。「finishing.json を読めないため…」の括弧に入る |
| A03192 | `finishing.json: paper.body と paper.output が必要です` | `finishing.json` が、用紙が無いか、形が合わないとき。「finishing.json を読めないため…」の括弧に入る |
| A03193 | `finishing.json: spine が不正です` | `finishing.json` が、背の形が合わないとき。「finishing.json を読めないため…」の括弧に入る |
| A03194 | `finishing.json: finish が不正です` | `finishing.json` が、加工の種類が合わないとき。「finishing.json を読めないため…」の括弧に入る |
| A03195 | `finishing.json: template が真偽値ではありません` | `finishing.json` が、`template` が真偽値でないとき。「finishing.json を読めないため…」の括弧に入る |
| A03196 | `finishing.json: binding は left または right である必要があります` | `finishing.json` が、version 2 で綴じ方向が合わないとき。「finishing.json を読めないため…」の括弧に入る |
| A03197 | `finishing.json: die が不正です` | `finishing.json` が、version 2 で型の形が合わないとき。「finishing.json を読めないため…」の括弧に入る |
| A03198 | `Golem が理由を出さずに終わったため、ページを組めませんでした。シートを保存して、組みなおしてください` | ページのプレビューの `golem build` が、何も出力せずに失敗したとき |
| A03199 | `分版の処理を読み込めませんでした` | 「分版」の処理を行う Worker を読み込めなかったとき。「分版の処理が途中で止まったため…」の括弧に入る |
| A03200 | `分版の処理の答えを読み取れませんでした` | 「分版」の処理を行う Worker の答えを読み取れなかったとき。同じ括弧に入る |
| — | `<下層の文>\n<パス> が残っています` | Windows でファイルを入れ替える途中で止まり、よけたファイルを元に戻せないとき。ほかの文の括弧に入る下層の文の後に続ける |
| A03203 | `表紙の生成計画を作れませんでした。表紙設定の JSON を直してから、もう一度「表紙を生成…」を選んでください（<理由>）` | 「表紙を生成…」で、`golem cover --plan` が失敗したか、その答えを読めないとき |
| A03204 | `表紙を生成できませんでした。表紙設定の JSON と出力先を確かめてから、もう一度「表紙を生成…」を選んでください（<理由>）` | 「表紙を生成…」で、`golem cover --output` が失敗したとき |
| A03205 | `golem cover --plan の JSON を読み取れません` | 「表紙の生成計画を作れませんでした」の文の括弧に入る理由。答えが JSON でないとき |
| A03206 | `golem cover --plan の出力がオブジェクトではありません` | 「表紙の生成計画を作れませんでした」の文の括弧に入る理由。答えが JSON のオブジェクトでないとき |
| A03207 | `golem cover --plan: kind は cover または jacket である必要があります` | 「表紙の生成計画を作れませんでした」の文の括弧に入る理由。答えの `kind` が違うとき |
| A03208 | `golem cover --plan: binding は left または right である必要があります` | 「表紙の生成計画を作れませんでした」の文の括弧に入る理由。答えの `binding` が違うとき |
| A03209 | `golem cover --plan: spine が不正です` | 「表紙の生成計画を作れませんでした」の文の括弧に入る理由。答えの `spine` の形が違うとき |
| A03210 | `golem cover --plan: trim / bleed / media が不正です` | 「表紙の生成計画を作れませんでした」の文の括弧に入る理由。答えの寸法の形が違うとき |
| A03211 | `golem cover --plan: finish が不正です` | 「表紙の生成計画を作れませんでした」の文の括弧に入る理由。答えの `finish` が違うとき |
| A03212 | `golem cover --plan: template が真偽値ではありません` | 「表紙の生成計画を作れませんでした」の文の括弧に入る理由。答えの `template` が違うとき |
| A03213 | `golem cover --plan に失敗しました` | 「表紙の生成計画を作れませんでした」の文の括弧に入る理由。Golem が何も言わずに失敗したとき |
| A03214 | `golem cover --output に失敗しました` | 「表紙を生成できませんでした」の文の括弧に入る理由。Golem が何も言わずに失敗したとき |
| A03215 | `移行できない旧記法または構文エラーがあります。下部パネルの「問題」タブを確認してください。` | 「旧記法を移行…」の検査で、`golem migrate --check` が診断を出したとき |
| A03216 | `移行の規則の一覧を Golem から得られませんでした。設定の「Golem・shem・ktav・Sofel」で Golem を確かめてから、もう一度「旧記法を移行…」を選んでください（<理由>）` | 「旧記法を移行…」で、移行の規則の一覧を得られないとき |
| A03217 | `Golem が理由を出さずに終わったため、旧記法を検査できませんでした。設定の「Golem・shem・ktav・Sofel」で Golem を確かめてから、もう一度「旧記法を移行…」を選んでください` | `golem migrate --check` が何も言わずに失敗したとき。「問題」に出す |
| A03218 | `Golem が理由を出さずに終わったため、ビルドできませんでした（終了コード <コード>）。もう一度「ビルド」を選んでください` | `golem build` が何も言わずに失敗したとき。「問題」に出す |
| A03219 | `Golem LSP の移動計画を取得できませんでした` | 移動を止めた文の括弧に入る理由。Golem の答えに文が無いとき |
| A03220 | `golem kinsoku が終了コード <コード> で終わりました` | 「禁則とぶら下げの設定を読めませんでした」の文の括弧に入る理由。Golem が何も言わずに終わったとき |
| A03221 | `golem kinsoku の出力を読めませんでした` | 「禁則とぶら下げの設定を読めませんでした」の文の括弧に入る理由。Golem の答えの形が違うとき |
| A03222 | `PPTX を表示できませんでした。「更新」でもう一度作ってください（<理由>）` | 出力した PPTX を読めないとき。括弧には、種類「出力のプレビュー」の理由が入る |
| A03223 | `この Golem では出力できません` | 選んだ形式を、選んだ Golem が出力できないとき。後に「利用可能な形式へ切り替えて確認できます。」を出す |
| A03224 | `この Aleph では表示できません` | 選んだ形式を、この Aleph が表示できないとき。前の文の後に「 / 」で続けることがある |
| A03225 | `plates.json の用途「<用途>」を、この Aleph は知りません。Aleph を新しくしてください` | 分版で、`plates.json` に知らない用途の版があるとき。用途ごとに一行を出し、警告にする（[ADR 0367](adr/0367-read-version-2-of-the-finishing-files.md)） |
| A03226 | `この Golem は golem aleph regex-matches に対応していないため、正規表現の一致を調べられません。設定の「Golem・shem・ktav・Sofel」で、Golem root ADR 0736 を含む Golem を選んでください` | 正規表現のパネルで、選んだ Golem が古いとき |
| A03227 | `Golem が理由を出さずに終わったため、正規表現の一致を調べられませんでした（golem aleph regex-matches、終了コード <コード>）。設定の「Golem・shem・ktav・Sofel」で Golem を確かめてください` | 正規表現のパネルで、Golem が何も言わずに失敗したとき |
| A03228 | `Golem の答え（regex-matches-v1）の形が違うため、正規表現の一致を調べられませんでした。設定の「Golem・shem・ktav・Sofel」で Golem の版を確かめてください` | 正規表現のパネルで、Golem の答えの形が違うとき |
| A03229 | `Golem の答え（regex-matches-v1）を JSON として読めないため、正規表現の一致を調べられませんでした。設定の「Golem・shem・ktav・Sofel」で Golem の版を確かめてください` | 正規表現のパネルで、Golem の答えが JSON でないとき |
| A03230 | `原稿の中の @style-def regex は「適用」で保存できません。「定義へ移動」を押して、原稿を直してください` | 正規表現のパネルで、原稿の中で定義した規則を適用しようとしたとき |
| A03231 | `style.toml に規則（<段落スタイル>[<番号>]）が見つからないため、適用できませんでした。「破棄」を押してから、規則を選びなおしてください` | 正規表現のパネルで、「適用」の前に、`style.toml` から規則が消えていたとき |
| A03232 | `組版の対応表がないため、ページ・段組で編集できません。シートを保存してページを組みなおすと、編集できます` | 「ページ・段組で編集」で、組版の結果か、原稿との対応表が無いとき |
| A03233 | `pages.json だけでは段数が分からないため、ページ・段組で編集できません。設定の「Golem・shem・ktav・Sofel」で、対応表を出す版の Golem を選んでください` | 「ページ・段組で編集」で、Golem が対応表を出さず、`pages.json` だけがあるとき |
| A03234 | `選んでいる表示の組版の結果がないため、ページ・段組で編集できません。シートを保存してページを組みなおすと、編集できます` | 「ページ・段組で編集」で、組版の結果が、選んだ表示（ゲラか仕上がり）のものでないとき |
| A03235 | `組版の結果が今の原稿と合わないため、ページ・段組で編集できません。シートを保存してページを組みなおすと、編集できます` | 「ページ・段組で編集」で、原稿を変えた後、まだ組みなおしていないとき |
| A03236 | `組版の対応表にこのファイルの本文がないため、ページ・段組で編集できません。シートを保存してページを組みなおすと、編集できます` | 「ページ・段組で編集」で、対応表に、開いた原稿の本文が無いとき |
| A03237 | `組版の対応表の位置が原稿の字の境と合わないため、ページ・段組で編集できません。シートを保存してページを組みなおすと、編集できます` | 「ページ・段組で編集」で、対応表の位置が、原稿の字の境でないとき |
| A03238 | `段の並びが原稿の順と合わないため、ページ・段組で編集できません。段の並びを変える要素がある原稿は、「ページ・段組で編集」を使わずに直してください` | 「ページ・段組で編集」で、段の並びが、原稿の並びと逆になるとき |
| A03239 | `プロジェクトの外のファイルは、ページ・段組で編集できません。プロジェクトの中の原稿を開いてください` | 「ページ・段組で編集」で、開いたファイルがプロジェクトの外にあるとき |
| A03240 | `この Golem の golem kinsoku は --schema 2 と --snapshot-stdin に対応しないので、禁則の集合を試せません。設定の「Golem・shem・ktav・Sofel」で、Golem root ADR 0675 を含む Golem を選んでください` | スタイルのパネルで、選んだ Golem が、禁則の集合の試しに対応しないとき |
| A03241 | `この Golem の golem build は、--snapshot-stdin と --no-output を使う試し組みに対応しないので、保存前の設定で試し組みできません。設定の「Golem・shem・ktav・Sofel」で、Golem root ADR 0674、0675、0776 を含む Golem を選んでください` | スタイルのパネルで、選んだ Golem が、試し組みに対応しないとき |
| A03242 | `この Golem の golem kinsoku は --schema 2 に対応しないので、集合ごとの追加と解除を編集できません。設定の「Golem・shem・ktav・Sofel」で、Golem root ADR 0675 を含む Golem を選んでください` | スタイルのパネルで、選んだ Golem が、集合ごとの追加と解除を返さないとき |
| A03243 | `Golem が理由を出さずに終わったため、禁則の集合を試せませんでした（golem kinsoku、終了コード <コード>）。設定を変えると、もう一度試します` | スタイルのパネルで、`golem kinsoku` が何も言わずに失敗したとき |
| A03244 | `golem kinsoku の答えの形が違うため、禁則の集合を試せませんでした。設定の「Golem・shem・ktav・Sofel」で Golem の版を確かめてください` | スタイルのパネルで、`golem kinsoku` の答えの形が違うとき |
| A03245 | `Golem が理由を出さずに終わったため、試し組みできませんでした（golem build、終了コード <コード>）。設定を変えると、もう一度試します` | スタイルのパネルで、試し組みの `golem build` が何も言わずに終わったとき |
| A03246 | `style.toml のこの表はインラインの表かドットのキーで書いてあるか、TOML として読めないので、パネルからは変えられません。「定義に移動」で直接直してください` | スタイルのパネルで、`style.toml` の書き方のせいで、パネルの変更を入れられないとき |
| A03247 | `Golem が理由を出さずに終わったため、診断の説明を得られませんでした（golem explain、終了コード <コード>）。設定の「Golem・shem・ktav・Sofel」で Golem の版を確かめてください` | 「問題」の「説明を開く」で、`golem explain` が何も言わずに失敗したとき。標準エラー出力があれば、その文をそのまま出す |
| A03248 | `Golem の言語サーバーが動いていません。設定の「<道具の設定の見出し>」で、Golem の行の「再読み込み」を押してください` | シートだけのプレビューを頼む言語サーバーが動いていないとき |
| — | `<件数> 件の許可を保存しました。<残りの用途>の許可は保存していません。` | 複数の許可の保存が途中で止まったとき。後に、止まった理由の文が続く |
| A03250 | `この位置の名前は変更できません。キャレットを定義か参照の名前に置いてから、もう一度「名前の変更」を選んでください` | 「名前の変更」で、Golem が変える所を返さなかったとき |
| A03251 | `残りの文字が今の原稿にないため、開けません。組みなおしてから、もう一度「残りを開く」を押してください` | 「問題」の行の「残りを開く」で、診断の後に原稿が変わっていたとき |
| A03252 | `このページには原稿との対応表がないため、移れません。対応表を出せる Golem で組みなおしてください` | 「ページへ」か「原稿へ」で、表示しているページの対応表が無いか読めないとき |
| A03253 | `原稿が組んだときから変わっているため、移れません。組みなおしてから、もう一度移ってください` | 「ページへ」か「原稿へ」で、表示しているページを組んだ後に原稿が変わっていたとき |
| A03254 | `style.toml に文字スタイルを足せませんでした。style.toml を読み書きできるかを確かめてから、もう一度「<項目の名前>」を選んでください（<理由>）` | 「打ち消し線のスタイルを作る」か「下線のスタイルを作る」で、`style.toml` を読むか書けなかったとき |

### 道具の実行ファイル

対象のファイル：`src-tauri/src/process.rs`、`app/golem-reload.ts`、`app/panini.ts`、`src-tauri/src/panini.rs`、`app/panini-deps.ts`

この種類は、golem、shem、ktav、Sofel の実行ファイルを探して動かすことと、設定の「Golem・shem・ktav・Sofel」での読み込みなおしと、設定の「panini」での panini の再読み込みを含む（[ADR 0008](adr/0008-golem-and-shem-binaries.md)、[ADR 0112](adr/0112-reload-golem-and-shem-binaries.md)、[ADR 0227](adr/0227-run-panini-in-the-canvas-editor-and-reload-it.md)）。
`src-tauri/src/lib.rs` の道具のコマンドは、文を `process.rs` の関数で作る。

コードの種類：04。次の番号：22。廃止したコード：なし

| コード | 文 | 出すとき |
| --- | --- | --- |
| A04001 | `<プログラム> を動かせませんでした。設定の「Golem・shem・ktav・Sofel」で、この道具の場所を確かめてください（<下層の文>）` | 道具の実行ファイルを起動できないとき |
| A04002 | `<道具> が設定の場所 <パス> に見つかりません。設定の「Golem・shem・ktav・Sofel」で、「選択」から選びなおすか「デフォルトに戻す」を押してください` | 設定で選んだ場所に、実行できる道具が無いとき |
| A04003 | `<道具> が見つかりません。設定の「Golem・shem・ktav・Sofel」の「選択」で、<道具> の場所を選んでください（探した場所：<場所の一覧>）` | 同梱のもの、~/.local/bin、Homebrew、PATH のどこにも道具が無いとき |
| A04004 | `Aleph の知らない道具です：<名前>。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、golem、shem、ktav、Sofel のほかの道具を渡したとき |
| A04005 | `<道具> が使える版かを確かめられませんでした。設定の「Golem・shem・ktav・Sofel」で、<道具> を新しい版にしてください（<パスと終了コード>）` | Sofel が描画の機能に応えないときと、ktav が版を返さないとき |
| A04006 | `<パス>、終了コード <数>` | 前の文の括弧に入る、確かめた実行ファイルと終了コード |
| A04007 | `ファイルの移動か参照の更新の途中のため、読み込みなおせません。移動が終わってから読み込みなおしてください` | 移動の途中で、Golem の「再読み込み」を押したか、Golem の場所を変えようとしたとき（警告） |
| A04008 | `<道具> を読み込みなおせませんでした。設定の「Golem・shem・ktav・Sofel」で、<道具> の場所を確かめてください（<下層の文>）` | 「再読み込み」で、道具が見つからないか確かめられないとき |
| A04009 | `panini を読み込みなおせませんでした。設定の「実験的な機能」の「panini」で、panini の場所を確かめてください（<誤りの文>）` | panini の再読み込みで、panini が見つからないとき |
| A04010 | `panini で検査できませんでした。設定の「実験的な機能」の「panini」で、panini の場所と版を確かめてください（<理由>）` | 設定の「panini」の欄の誤り。panini の検査か再読み込みが失敗したとき |
| A04011 | `panini が見つかりません。パスを選んでください。` | 前の二つの文の括弧に入る、panini が設定の場所にも探した場所にも無いこと |
| A04012 | `panini で検査できない種類のシートです：<種類>。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 括弧に入る、Aleph が gm、md、txt のほかのシートを検査に渡したこと |
| A04013 | `panini の出力を読めませんでした（<下層の文>）` | 括弧に入る、panini の出力の行を JSON として読めないこと |
| A04014 | `panini が終了コード <番号> で終わりました（<下層の文>）` | 括弧に入る、panini が失敗して終わったこと |
| A04015 | `panini に渡す一時フォルダを作れませんでした（<下層の文>）` | 括弧に入る、検査するシートを置く一時のフォルダを作れないこと |
| A04016 | `panini に渡す一時ファイルを書けませんでした（<下層の文>）` | 括弧に入る、検査するシートを一時のファイルに書けないこと |
| A04017 | `panini の係り受けの位置が本文と合いません` | 括弧に入る、panini の係り受けの位置がシートの本文の外を指すこと |
| A04018 | `panini の係り受けの出力を読めませんでした（<下層の文>）` | 括弧に入る、panini の係り受けの出力を JSON として読めないこと |
| A04019 | `係り受けを読めませんでした。設定の「実験的な機能」の「panini」で、panini の場所と版を確かめてください（<理由>）` | 診断のホバーか係り受けのパネルで、panini が係り受けを返さないとき |
| A04020 | `この診断の位置に、係り受けの語が見つかりません。次の検査の後に開きなおしてください` | 診断の位置が、panini の返した語と合わないとき |
| A04021 | `このウィンドウでは係り受けを読めません。メインウィンドウでシートを開いてください` | 係り受けを読む経路の無いウィンドウで、診断のホバーを開いたとき |

### 範囲の制限

対象のファイル：`src-tauri/src/guard.rs`、`src-tauri/src/web_path.rs`

コードの種類：05。次の番号：29。廃止したコード：なし

| コード | 文 | 出すとき |
| --- | --- | --- |
| A05001 | `Aleph の扱う範囲の外です：<パス>。設定の「ワークスペース」で、このパスを含むフォルダを足してください` | 画面が、ワークスペース、共有ライブラリ、設定のフォルダなどの外のパスを読み書きしようとしたとき |
| A05002 | `Git の管理ディレクトリ (.git) の中には書けません：<パス>` | 画面が、範囲の中の `.git` の下か、`.git` を指すシンボリックリンクの下に書こうとしたとき（[ADR 0204](adr/0204-keep-git-metadata-and-global-identity-out-of-webview-writes.md)） |
| A05003 | `<プログラム> の <サブコマンド> は Aleph から使えません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、golem か shem の許していないサブコマンドを動かそうとしたとき |
| A05004 | `<プログラム> のサブコマンドがありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、golem か shem をサブコマンド無しで動かそうとしたとき |
| A05005 | `<コマンド> の引数 <引数> は Aleph から使えません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、golem か shem に、許していないオプションか `-` で始まる位置引数を渡そうとしたとき。`<コマンド>` は `golem build` のようなプログラムとサブコマンドである（[ADR 0203](adr/0203-check-every-argument-of-golem-and-shem.md)） |
| A05006 | `<コマンド> の引数 <オプション> が二度あります。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、同じオプションを二度渡そうとしたとき（[ADR 0203](adr/0203-check-every-argument-of-golem-and-shem.md)） |
| A05007 | `<コマンド> の <オプション> に <値> は渡せません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、オプションに許していない値を渡そうとしたとき（[ADR 0203](adr/0203-check-every-argument-of-golem-and-shem.md)） |
| A05008 | `<コマンド> の <オプション> に値がありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、値を取るオプションを値無しで渡そうとしたとき（[ADR 0203](adr/0203-check-every-argument-of-golem-and-shem.md)） |
| A05009 | `<コマンド> に渡せる位置引数は <数> 個です（渡されたのは <数> 個）。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、サブコマンドの決まりと違う数の位置引数を渡そうとしたとき（[ADR 0203](adr/0203-check-every-argument-of-golem-and-shem.md)） |
| A05010 | `<コマンド> に空の引数があります。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、空の位置引数を渡そうとしたとき（[ADR 0203](adr/0203-check-every-argument-of-golem-and-shem.md)） |
| A05011 | `プロジェクトの名前 <名前> は使えません。「/」を含まない一つのフォルダ名にしてください` | `golem new` に渡す名前が、`/` を含むか、空か、`.` か `..` のとき（[ADR 0203](adr/0203-check-every-argument-of-golem-and-shem.md)） |
| A05012 | `プロジェクトの名前 <名前> は使えません。「/」「\\」「:」を含まず、「.」か空白で終わらない一つのフォルダ名にしてください` | Windows で、`golem new` に渡す名前が上の条件に当たるか、`\` か `:` を含むか、`.` か空白で終わるとき（[ADR 0336](adr/0336-confine-os-differences-and-refuse-what-windows-cannot-keep.md)） |
| A05013 | `診断のコード <コード> は golem explain に渡せない形のため、説明を出せません。Golem のマニュアルで、このコードを探してください` | `golem explain` の引数が、Golem のコード、プラグインのコード、Emet のコードのいずれにも合わないとき |
| A05014 | `golem explain に診断のコードがありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、`golem explain` を診断のコード無しで動かそうとしたとき |
| A05015 | `golem explain に渡せる診断のコードは一つだけです。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、`golem explain` に引数を二つ以上渡そうとしたとき |
| A05016 | `承認を取り消せないコネクタです：<コネクタ>。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | Claude Code、Codex、Gemini、Grok のほかのコネクタの承認を取り消そうとしたとき |
| A05017 | `プラグインの名前として使えません：<名前>。プラグインのファイルの名前を、.js で終わり、. で始まらず、フォルダの区切りと .. を含まないものにしてください` | プラグインのファイルの名前が決まりに合わないとき |
| A05018 | `プラグインをプラグインのフォルダにコピーできませんでした。フォルダの権限と空き容量を確かめてから、もう一度追加してください（<下層の文>）` | プラグインの追加で、フォルダを作れないかコピーできないとき |
| A05019 | `プラグインをプラグインのフォルダから外せませんでした。「フォルダを開く」でフォルダを開き、ファイルの権限を確かめてください（<下層の文>）` | プラグインの「外す」で、ファイルを消せないとき |
| A05020 | `<パス> は登録済みのワークスペースではありません。ワークスペースバーの「ワークスペースを足す…」で足してから、もう一度操作してください` | ツリーの中での移動か「Golem プロジェクトに初期化」で、設定に登録していないワークスペースを渡されたとき |
| A05021 | `<コマンド> の --list は単独で指定してください。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、`golem migrate --list` に他の引数やオプションを合わせて渡そうとしたとき |
| A05022 | `標準入力を渡す golem build に <オプション> がありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、標準入力を渡す `golem build` を `--snapshot-stdin` か `--no-output` 無しで動かそうとしたとき（[ADR 0333](adr/0333-run-the-style-panel-trial-without-writing-output.md)） |
| A05023 | `golem cover に --plan と --output は同時に渡せません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、`golem cover` に `--plan` と `--output` の両方を渡そうとしたとき |
| A05024 | `golem cover には --plan か --output のどちらかが必要です。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、`golem cover` に `--plan` も `--output` も渡さずに動かそうとしたとき |
| A05025 | `<パス> は、Aleph で扱えない形のパスです。末尾が「.」か空白の名前と、CON などの Windows が予約した名前を変えるか、別の場所を選んでから、もう一度操作してください` | Windows で、画面へ返すパスを、同じファイルを指す `/` の形にできないとき（[ADR 0334](adr/0334-normalize-windows-paths-for-the-screen.md)） |
| A05026 | `<パス> はドライブの直下のため、ワークスペースと共有ライブラリにできません。ドライブの中のフォルダを選んでください` | Windows で、ワークスペースか共有ライブラリにドライブの直下を選んだとき（[ADR 0334](adr/0334-normalize-windows-paths-for-the-screen.md)） |
| A05027 | `書き出しの印のない golem build は build フォルダに書けません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、「ビルド」の印の無い `golem build` を `tool` に渡したとき（[ADR 0377](adr/0377-keep-previews-out-of-the-build-folder.md)） |
| A05028 | `golem build は、途中で止める命令では動かせません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が `golem build` を `tool_stoppable` に渡したとき（[ADR 0377](adr/0377-keep-previews-out-of-the-build-folder.md)） |

### アシスタント

対象のファイル：`app/assistant/mount.ts`、`app/assistant/models.ts`、`app/assistant/tab.ts`、`app/assistant/edits.ts`、`app/assistant/manuscript.ts`、`app/assistant/applyflow.ts`、`src-tauri/src/assistant.rs`、`src-tauri/src/assistant_project.rs`、`src-tauri/src/assistant_manual.rs`、`src-tauri/src/models.rs`、`src-tauri/src/connectors.rs`、`src-tauri/src/llama.rs`、`src-tauri/src/llama/local_request.rs`、`app/assistant/request.ts`、`app/assistant/view.ts`

この種類は、アシスタントのパネルで頼む、答えを当てることと、設定の「アシスタント」でモデルとコネクタを扱うことを含む（[ADR 0081](adr/0081-assistant-with-local-llm-and-connectors.md)、[ADR 0089](adr/0089-revoke-connector-approval.md)）。
パネルと設定は、失敗を操作ごとの文で出し、Rust の側や答えの検査が返した理由を、その文の後に括弧で添える。
理由は、短い一文のまま、次の表とは別の「理由」の表に挙げる。
理由は、答えに添える注記（参照できなかったファイル、Golem の資料の先読みに失敗したことなど）にも入る。
プロンプト、Golem マニュアルの見出しと検索の語、コネクタの名前、承認のダイアログの文は、画面に届く文ではないので、`// ADR 0189: not an error text` の印を付けて比べる文から除く。

コードの種類：06。次の番号：134。廃止したコード：なし

| コード | 文 | 出すとき |
| --- | --- | --- |
| A06001 | `アシスタントから答えを得られませんでした。括弧の中の理由を確かめ、頼みかコネクタを変えてから、もう一度「送る」を押してください（<理由>）` | パネルで頼んだ答えを得られないとき |
| A06002 | `このシートを開けませんでした。ツリーからシートを開いてから、もう一度「適用」を押してください（<下層の文>）` | 「適用」で、答えの対象のシートを開けないとき |
| A06003 | `この案を当てられません。もう一度頼んで、新しい案を出してください（<理由>）` | 「適用」で、案をシートに当てられないとき |
| A06004 | `承認を取り消せませんでした。もう一度「承認を取り消す」を押してください（<理由>）` | 設定の「承認を取り消す」が失敗したとき |
| A06005 | `アシスタントの設定を読めませんでした。設定を閉じて、開きなおしてください（<理由>）` | 設定の「アシスタント」で、モデルの一覧を読めないとき |
| A06006 | `モデルをダウンロードできませんでした。ネットワークと空き容量を確かめてから、もう一度「ダウンロード」を押してください（<理由>）` | 設定の「ダウンロード」が失敗したとき |
| A06007 | `モデルをダウンロードできませんでした。ネットワークと空き容量を確かめてから、もう一度「再試行」を押してください（<理由>）` | アシスタントのモデルダウンロードが失敗したとき |
| A06008 | `モデルを消せませんでした。もう一度「消す」を押してください（<理由>）` | 設定のモデルの「消す」が失敗したとき |
| A06009 | `使うモデルを変えられませんでした。もう一度「使うモデル」で選んでください（<理由>）` | 設定の「使うモデル」を変えられないとき |
| A06010 | `llama-server のソケットのパスが .sock で終わりません：<パス>。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | Aleph が llama-server に渡すソケットのパスを誤ったとき |
| A06011 | `ローカルのコネクタを CLI として動かそうとしました。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | Aleph がローカルのコネクタを Claude Code や Codex と同じく動かそうとしたとき |

理由は次のとおりである。

| コード | 理由 | 出すとき |
| --- | --- | --- |
| A06012 | `プロジェクト内の章を指定してください。 <章>` | 原稿全体への答えが、プロジェクトの外の章を指したとき |
| A06013 | `マニフェストに章がありません` | 原稿全体に頼んだとき、マニフェストに章が無いとき |
| A06014 | `答えが JSON ではありません` | 答えを JSON として読めないとき |
| A06015 | `答えが explanation と edits を持つ形ではありません` | 答えが決めた形に合わないとき |
| A06016 | `<番号> 番目の案の形が正しくありません` | 編集案の一つが決めた形に合わないとき |
| A06017 | `二つの find の範囲が重なっています` | 二つの編集案が同じ範囲を書き換えようとしたとき |
| A06018 | `章を指定した編集案の形が正しくありません` | 原稿全体への答えの編集案が決めた形に合わないとき |
| A06019 | `頼んだ時点からシートが変わっています。` | 頼んだ後にシートが書き換わったとき |
| A06020 | `プロジェクトの外のファイルです：<パス>` | 答えが、プロジェクトの外のファイルを指したとき |
| A06021 | `プロジェクト内の通常ファイルを指定してください` | ローカルのモデルが、プロジェクトの通常のファイルでないものを参照しようとしたとき |
| A06022 | `開始行は1以上、行数は1〜<上限>を指定してください` | 参照の行の範囲が決まりに合わないとき |
| A06023 | `参照できるファイルの大きさを超えました` | 参照するファイルが大きすぎるとき |
| A06024 | `プロジェクトのファイルを読めません。<下層の文>` | 参照するファイルを読めないとき |
| A06025 | `UTF-8 テキストとして参照できません` | 参照するファイルが UTF-8 のテキストでないとき |
| A06026 | `指定範囲が大きすぎます。行数を減らしてください` | 参照の範囲が大きすぎるとき |
| A06027 | `指定された行範囲に本文がありません` | 参照の範囲が空のとき |
| A06028 | `参照資料がコンテキストに収まりません` | 参照した資料がコンテキストに収まらないとき |
| A06029 | `Golem マニュアルの <章> を読めません。<下層の文>` | 同梱の Golem マニュアルの章を読めないとき |
| A06030 | `一覧に無いモデルです：<モデル>` | 一覧に無いモデルを選ぼうとしたとき |
| A06031 | `モデルのファイル名が不正です：<ファイル名>` | モデルのファイル名にパストラバーサルや空文字列が含まれるとき |
| A06032 | `モデルのダウンロード元は HTTPS のみです：<URL>` | モデルのダウンロード元 URL が HTTPS で始まらないとき |
| A06033 | `モデルのリポジトリが不正です：<リポジトリ>` | モデルのリポジトリ名が不正なとき |
| A06034 | `モデルのリビジョンが不正です：<リビジョン>` | モデルのリビジョンが 40 桁の 16 進数でないとき |
| A06035 | `アシスタントが無効です。設定またはアシスタントタブで「アシスタントを有効にする」を押してください` | `assistantEnabled` が `false` のままローカル推論を呼んだとき |
| A06036 | `<モデル> の SHA-256 が一覧の値と合わないので消しました（<ハッシュ>、一覧は <ハッシュ>）` | ダウンロードしたモデルが壊れていたとき |
| A06037 | `<モデル> をダウンロードできませんでした（<下層の文>）` | モデルのダウンロードが失敗したとき |
| A06038 | `llama-server の答えが JSON ではありません：<下層の文>` | llama-server の答えを JSON として読めないとき |
| A06039 | `答えが <数> トークンで切れました (finish_reason: length)` | 答えが長さの上限で切れたとき |
| A06040 | `llama-server の答えに content がありません` | llama-server の答えに本文が無いとき |
| A06041 | `HTTP の chunked の本文が壊れています` | llama-server の HTTP の答えを読めないとき |
| A06042 | `HTTP の答えとして読めません` | llama-server の HTTP の答えを読めないとき |
| A06043 | `HTTP の答えが Content-Length より短いところで切れました` | llama-server の HTTP の答えが途中で切れたとき |
| A06044 | `llama-server が <状態> を返しました：<下層の文>` | llama-server がエラーを返したとき |
| A06045 | `llama-server の /tokenize の答えが不正です：<下層の文>` | トークンを数えられないとき |
| A06046 | `llama-server の /apply-template の答えに prompt がありません` | プロンプトの組み立てを確かめられないとき |
| A06047 | `llama-server が同梱されていません（<パス>）` | llama-server が見つからないとき |
| A06048 | `モデルのファイルがありません（<パス>）` | 使うモデルがダウンロードされていないとき |
| A06049 | `llama-server が終わりました（<状態>）：<下層の文>` | llama-server が起動の途中で終わったとき |
| A06050 | `llama-server が <秒> 秒で用意できませんでした：<下層の文>` | llama-server の起動が時間内に終わらないとき |
| A06051 | `ほかのモデルで答えている途中です` | ほかのモデルが答えている間に、別のモデルで頼んだとき |
| A06052 | `長いコンテキストで起動できません（<数> トークン）：<下層の文>` | 設定のコンテキストの長さでモデルを起動できないとき |
| A06053 | `コンテキスト上限を超えました` | 頼みと資料がコンテキストに収まらないとき |
| A06054 | `コンテキスト上限を超えました（入力 <数>、上限 <数> トークン）` | 頼みと資料がコンテキストに収まらないとき |
| A06055 | `コンテキスト上限を超えました：<下層の文>` | Claude Code か Codex が、コンテキストに収まらないと答えたとき |
| A06056 | `マニュアルを先読みする共通のトークン列がありません` | Golem の資料を先読みできないとき |
| A06057 | `先読みする資料がコンテキスト上限を超えました` | 先読みする Golem の資料がコンテキストに収まらないとき |
| A06058 | `答えが JSON の形に合いません：<下層の文>` | Claude Code か Codex の答えが決めた形に合わないとき |
| A06059 | `編集案の file が対象に合いません` | 編集案が、頼んだ対象のほかのファイルを指したとき |
| A06060 | `答えが JSON ではありません：<下層の文>` | Claude Code か Codex の答えを JSON として読めないとき |
| A06061 | `claude の出力が JSON ではありません：<下層の文>` | Claude Code の出力を JSON として読めないとき |
| A06062 | `gemini の出力が JSON ではありません：<下層の文>` | Gemini CLI の出力を JSON として読めないとき |
| A06063 | `gemini の出力に response がありません` | Gemini CLI の出力に `response` が無いとき |
| A06064 | `<コネクタ> の出力が JSON ではありません：<下層の文>` | Gemini API または Grok API の出力を JSON として読めないとき |
| A06065 | `<コネクタ> の応答形式が正しくありません` | Gemini API または Grok API の応答形式が正しくないとき |
| A06066 | `<コネクタ> の HTTP ステータスを読めません` | Gemini API または Grok API の HTTP ステータスを読めないとき |
| A06067 | `<コネクタ> が HTTP <数> を返しました：<下層の文>` | Gemini API または Grok API が 2xx 以外の HTTP ステータスを返したとき |
| A06068 | `API エラー` | Gemini または Grok のエラー応答から詳細を読めないときの補足の語 |
| A06069 | `Gemini の応答に本文がありません` | Gemini API の応答に本文が無いとき |
| A06070 | `Grok の応答に本文がありません` | Grok API の応答に本文が無いとき |
| A06071 | `<コネクタ> の応答に本文がありません` | Claude API または Codex API の応答に本文が無いとき |
| A06072 | `Claude Code が応答を拒否しました` | Claude API の HTTP 2xx 応答の `stop_reason` が `"refusal"` のとき |
| A06073 | `Claude Code の応答が上限トークンで切れました` | Claude API の HTTP 2xx 応答の `stop_reason` が `"max_tokens"` のとき |
| A06074 | `Gemini のモデル名が正しくありません：<モデル>` | Gemini のモデル名が許可文字以外を含むとき |
| A06075 | `Grok のモデル名が正しくありません：<モデル>` | Grok のモデル名が許可文字以外を含むとき |
| A06076 | `<コネクタ> のモデル名が正しくありません：<モデル>` | Claude または Codex のモデル名が許可文字以外を含むとき |
| A06077 | `Gemini のエンドポイント URL に使えない文字が含まれています` | Gemini のエンドポイント URL に禁止文字が含まれるとき |
| A06078 | `Grok のエンドポイント URL に使えない文字が含まれています` | Grok のエンドポイント URL に禁止文字が含まれるとき |
| A06079 | `<コネクタ> のエンドポイント URL に使えない文字が含まれています` | Claude または Codex のエンドポイント URL に禁止文字が含まれるとき |
| A06080 | `Gemini のエンドポイントは HTTPS URL のみです` | Gemini のエンドポイントが `https://` で始まらないとき |
| A06081 | `Grok のエンドポイントは HTTPS URL のみです` | Grok のエンドポイントが `https://` で始まらないとき |
| A06082 | `<コネクタ> のエンドポイントは HTTPS URL のみです` | Claude または Codex のエンドポイントが `https://` で始まらないとき |
| A06083 | `Gemini のエンドポイントにユーザー情報やポート番号は指定できません` | Gemini のエンドポイントにユーザー情報またはポート番号があるとき |
| A06084 | `Grok のエンドポイントにユーザー情報やポート番号は指定できません` | Grok のエンドポイントにユーザー情報またはポート番号があるとき |
| A06085 | `<コネクタ> のエンドポイントにユーザー情報やポート番号は指定できません` | Claude または Codex のエンドポイントにユーザー情報またはポート番号があるとき |
| A06086 | `許可されていない Gemini のエンドポイントです：<ホスト>` | Gemini のエンドポイントが公式ホスト以外のとき |
| A06087 | `許可されていない Grok のエンドポイントです：<ホスト>` | Grok のエンドポイントが `api.x.ai` 以外のとき |
| A06088 | `許可されていない <コネクタ> のエンドポイントです：<ホスト>` | Claude または Codex のエンドポイントが公式ホスト以外のとき |
| A06089 | `Gemini のエンドポイントのパスが正しくありません` | Gemini のエンドポイントのパスが不正なとき |
| A06090 | `Grok のエンドポイントのパスが正しくありません` | Grok のエンドポイントのパスが不正なとき |
| A06091 | `<コネクタ> のエンドポイントのパスが正しくありません` | Claude または Codex のエンドポイントのパスが不正なとき |
| A06092 | `GEMINI_API_KEY が設定されていないか、形式が正しくありません` | API モードで `GEMINI_API_KEY` が未設定か不正な形式のとき |
| A06093 | `XAI_API_KEY が設定されていないか、形式が正しくありません` | Grok で `XAI_API_KEY` が未設定か不正な形式のとき |
| A06094 | `中止しました` | Gemini または Grok の実行中に中止フラグが立ったとき |
| A06095 | `Gemini の実行設定がありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | Gemini を実行設定無しで動かそうとしたとき |
| A06096 | `Grok の実行設定がありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | Grok を実行設定無しで動かそうとしたとき |
| A06097 | `<コネクタ> の実行設定がありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | Claude Code または Codex を実行設定無しで動かそうとしたとき |
| A06098 | `<コネクタ> が <秒> 秒で答えませんでした` | Claude Code か Codex が時間内に答えないとき |
| A06099 | `一時のフォルダを作れません：<下層の文>` | Claude Code か Codex を動かす一時のフォルダを作れないとき |
| A06100 | `<コネクタ> が終了コード <数> で終わりました：<下層の文>` | Claude Code か Codex が失敗して終わったとき |
| A06101 | `Codex の答えのファイルを読めません：<下層の文>` | Codex の答えを読めないとき |
| A06102 | `ローカルで頼み直しても答えが出ませんでした：` | Claude Code か Codex で答えられず、ローカルで頼み直しても答えられないとき |
| A06103 | `<コネクタ> の利用は承認されていません` | 承認していないコネクタで頼んだとき |
| A06104 | `<コネクタ> の CLI モードの利用は承認されていません` | CLI モードの同意が無い状態で Claude Code または Codex の CLI モードを頼んだとき |
| A06105 | `<コネクタ> が見つかりません` | Claude Code か Codex の実行ファイルが見つからないとき |
| A06106 | `<モデル> をダウンロードしている途中です` | ほかのモデルをダウンロードしている間に、ダウンロードを頼んだとき |
| A06107 | `モデルの一覧に既定のモデルがありません` | 同梱のモデルの一覧に既定のモデルが無いとき |
| A06108 | `モデルのシャード一覧が空です：<モデル ID>` | 複数シャードモデルの `files` 配列が空のとき |
| A06109 | `モデルのファイル名が重複しています：<ファイル名>` | 複数シャードモデルの `files` に同じファイル名があるとき |
| A06110 | `モデルの合計サイズがオーバーフローしました：<モデル ID>` | 複数シャードモデルの合計サイズが `u64` を超えたとき |
| A06111 | `モデルの先頭シャードがトップレベル定義と一致しません：<モデル ID>` | 複数シャードモデルの先頭シャードが `file` または `sha256` と合わないとき |
| A06112 | `モデルのシャード合計サイズ（<合計>）がトップレベルサイズ（<サイズ>）と一致しません：<モデル ID>` | 複数シャードモデルの `size` の合計がトップレベルの `size` と合わないとき |
| A06113 | `モデルのファイルが定義されていません：<モデル ID>` | モデルのシャード一覧を解決できないとき |
| A06114 | `空きディスク容量が不足しているためダウンロードできません（必要：<必要容量>、空き：<空き容量>）。不要なファイルを削除して空き容量を確保してから、もう一度試してください` | ダウンロード対象モデルの合計サイズに対して空きディスク容量が足りないとき |
| — | `メモリ <推奨> 以上推奨（現在 <現在>）` | 検出したメモリ容量がモデルの推奨しきい値未満のとき |
| — | `メモリ容量を取得できませんでした` | メモリ容量を検出できず、モデルの推奨メモリ要件を確認できないとき |
| — | `空き容量 <推奨> 以上推奨（現在 <現在>）` | 検出した空きディスク容量がモデルの推奨しきい値未満のとき |
| — | `空き容量を取得できませんでした` | 空きディスク容量を検出できず、モデルの推奨ディスク要件を確認できないとき |
| A06115 | `モデルのダウンロード URL 数（<URL 数>）がシャード数（<シャード数>）と一致しません：<モデル ID>` | ダウンロード呼び出しの URL 数とモデルのシャード数が合わないとき |
| A06116 | `<モデル名>: ファイルが見つかりませんでした` | 削除対象のモデルのシャードファイルが一つも存在しなかったとき |
| A06117 | `モデルのフォルダの場所を得られません：<下層の文>` | ダウンロードしたモデルを置くフォルダの場所を OS から得られないとき |
| A06118 | `マニュアルの章ではありません：<章>` | 同梱の Golem マニュアルに無い章を読もうとしたとき |
| A06119 | `アプリのリソースのフォルダがありません` | 同梱のモデル、llama-server、Golem マニュアルを置くフォルダが見つからないとき |
| A06120 | `対象シートに Golem プロジェクトがありません` | 頼んだシートが Golem プロジェクトの中に無いのに、プロジェクトの資料を読もうとしたとき |
| A06121 | `書き換えの案が、今のテキストに当てられません` | 「この案は、今のシートに当てられません」の文の括弧に入る理由。適用の用意の間に、シートが変わったとき |
| A06122 | `頼んだときの選択の範囲が、今のシートにありません` | 「この案は、今のシートに当てられません」の文の括弧に入る理由。選んでいた文が書き換わったとき |
| A06123 | `頼んだときの選択の範囲が、今のシートの何か所にもあります` | 「この案は、今のシートに当てられません」の文の括弧に入る理由。選んでいた文と同じ文が、ほかにもあるとき |
| A06124 | `find が空です` | 「この案は、今のシートに当てられません」の文の括弧に入る理由。案の置き換える前の文が空のとき |
| A06125 | `<文> が見つかりません` | 「この案は、今のシートに当てられません」の文の括弧に入る理由。案の置き換える前の文が、今のシートに無いとき |
| A06126 | `<文> が <数> か所にあります` | 「この案は、今のシートに当てられません」の文の括弧に入る理由。案の置き換える前の文が、いくつもあるとき |
| A06127 | `golem check を実行できないため、書き換えた後のエラーの数を確かめられませんでした。適用した後に、下部パネルの「問題」で確かめてください` | 書き換えの案の前後の診断を比べる `golem check` を実行できないとき |
| A06128 | `<ファイル> の案が、読んだ範囲の文に当てられないため、除きました。要るときは、もう一度「送る」を押してください` | 原稿全体への頼みで、案の前の文が、読んだ範囲に無いとき。答えの後に並べる |
| A06129 | `<ファイル> の照合から出た案が、読んだ範囲の文に当てられないため、除きました。要るときは、もう一度「送る」を押してください` | 原稿全体への頼みで、照合の案の前の文が、読んだ範囲に無いとき |
| A06130 | `章ごとの結果を照合できませんでした。要るときは、もう一度「送る」を押してください（<理由>）` | 原稿全体への頼みで、章ごとの答えを照合する頼みが失敗したとき |
| A06131 | `<ファイル> の案を合わせて当てられないため、すべて除きました。要るときは、もう一度「送る」を押してください（<理由>）` | 原稿全体への頼みで、一つの章の案が重なるなどのとき |
| A06132 | `<ファイル> を読めないため、頼みに入れませんでした。ファイルを確かめてから、もう一度「送る」を押してください（<理由>）` | 原稿全体への頼みで、章のファイルを読めないとき。答えの後に並べる |
| A06133 | `この案は、今のシートに当てられません。範囲を選びなおすか頼みを変えてから、もう一度「送る」を押してください（<理由>）` | アシスタントの案の、置き換える前の文が今のシートと合わないとき |

### ライブラリ

対象のファイル：`src-tauri/src/ktav_library.rs`、`src-tauri/src/resource_library.rs`、`src-tauri/src/resource_library/templates.rs`、`src-tauri/src/resource_library/trash.rs`、`app/library-view.ts`、`app/library-view-model.ts`、`app/library-window.ts`、`app/library-ktav-compose.ts`、`app/library-ktav-type-controls.ts`、`app/font-glyph-axes.ts`、`app/ui/tree-library-copy.ts`、`app/libpanel.ts`、`app/library-ktav.ts`

この種類は、ライブラリの一覧、共有ライブラリへのコピーと Golem 用 Wasm の追加、ktav によるカタログの版の追加と見本と見本のキャッシュ、カタログフォルダの検証と版差の失敗、合成フォントの入力、プロジェクトテンプレート、共有アセットのゴミ箱、ファイルツリーからの「共有ライブラリにコピー」の文を含む（[ADR 0136](adr/0136-manage-resources-across-workspaces.md)、[ADR 0138](adr/0138-add-golem-wasm-from-the-library.md)、[ADR 0150](adr/0150-manage-project-template-assets.md)、[ADR 0154](adr/0154-manage-shared-fonts-with-ktav.md)、[ADR 0163](adr/0163-copy-tree-assets-to-the-shared-library.md)、[ADR 0171](adr/0171-manage-the-font-specimen-cache.md)、[ADR 0172](adr/0172-report-library-import-failures-in-a-toast.md)、[ADR 0173](adr/0173-trash-shared-assets-from-the-library.md)、[ADR 0317](adr/0317-share-default-ktav-catalog-state.md)）。
ktav が失敗して理由を返したときは、ktav の文を下層の文として扱い、「ktav が操作を終えられませんでした。…」の後に全角の括弧で添える。
ktav の文を Aleph の文の前に置くことも、ktav の文だけを出すこともしない。
フォントの取り込みでは、ktav の文を含むファイルごとの文に `<ファイル名>：` を前に付け、「取り込めなかったファイルがあります。…」の通知に一行ずつ出す。
ライブラリの一覧を作るときの文は、通知ではなく一覧の下に出る。
画面の側の通知は、Rust の側の文をそのまま出す。
ただし、ファイルツリーの「共有ライブラリにコピー」が失敗したときは、Rust の側の文を、「<ファイル名> を共有ライブラリにコピーできませんでした。…」の後に括弧で添える。

コードの種類：07。次の番号：194。廃止したコード：なし

| コード | 文 | 出すとき |
| --- | --- | --- |
| A07001 | `共有ライブラリのフォルダ <パス> を開けませんでした。フォルダがあるかを確かめるか、ライブラリの「フォルダを選ぶ…」で選びなおしてください（<下層の文>）` | 共有ライブラリのフォルダを開けないとき（ktav の管理先、フォントの置き場所、テンプレートワークスペースを用意するとき） |
| A07002 | `共有ライブラリに <パス> を作れませんでした。共有ライブラリのフォルダに書く権限があるかを確かめてから、もう一度操作してください（<下層の文>）` | 共有ライブラリの中に `fonts`、`.ktav`、`templates` などのフォルダを作れないとき |
| A07003 | `ktav の管理先 <パス> を読めませんでした。読む権限があるかを確かめてから、もう一度操作してください（<下層の文>）` | ktav の管理先 `.ktav` の中を読めないとき |
| A07004 | `ktav の管理先の <パス> は、通常のファイルでもフォルダでもありません。その項目を共有ライブラリの外に移してから、もう一度操作してください` | ktav の管理先 `.ktav` の中に、シンボリックリンクなどがあるとき |
| A07005 | `ktav のカタログフォルダ <パス> が絶対パスではありません。設定の「共有ライブラリ」の「ktav のカタログフォルダ」で、「選ぶ」から選びなおすか「デフォルトに戻す」を押してください` | `ktavCatalogDir` に絶対パスでない値が設定されているとき（[ADR 0317](adr/0317-share-default-ktav-catalog-state.md)） |
| A07006 | `ktav のカタログフォルダ <パス> が通常のフォルダではありません。設定の「共有ライブラリ」の「ktav のカタログフォルダ」で、「選ぶ」から選びなおすか「デフォルトに戻す」を押してください` | `ktavCatalogDir` がシンボリックリンクまたは通常ファイルなどフォルダでないとき（[ADR 0317](adr/0317-share-default-ktav-catalog-state.md)） |
| A07007 | `ktav のカタログフォルダ <パス> を開けませんでした。設定の「共有ライブラリ」の「ktav のカタログフォルダ」で、「選ぶ」から選びなおすか「デフォルトに戻す」を押してください（<下層の文>）` | `ktavCatalogDir` が存在しないか読めないとき（[ADR 0317](adr/0317-share-default-ktav-catalog-state.md)） |
| A07008 | `ktav の既定のカタログフォルダを決められませんでした。設定の「共有ライブラリ」の「ktav のカタログフォルダ」で、「選ぶ」からフォルダを選んでください` | `ktavCatalogDir` が未設定で、OS 既定カタログ先の解決に必要な環境変数などが欠けているとき（[ADR 0317](adr/0317-share-default-ktav-catalog-state.md)） |
| A07009 | `ktav の既定のカタログフォルダ <パス> が絶対パスではありません。設定の「共有ライブラリ」の「ktav のカタログフォルダ」で、「選ぶ」からフォルダを選んでください` | 解決された OS 既定カタログ先が絶対パスでないとき（[ADR 0317](adr/0317-share-default-ktav-catalog-state.md)） |
| A07010 | `ktav の既定のカタログフォルダ <パス> が通常のフォルダではありません。その項目を移すか、設定の「共有ライブラリ」の「ktav のカタログフォルダ」で「選ぶ」から別のフォルダを選んでください` | OS 既定カタログ先がシンボリックリンクや通常ファイルなどフォルダでないとき（[ADR 0317](adr/0317-share-default-ktav-catalog-state.md)） |
| A07011 | `ktav の既定のカタログフォルダ <パス> を開けませんでした。設定の「共有ライブラリ」の「ktav のカタログフォルダ」で「選ぶ」から別のフォルダを選ぶか、権限を確かめてください（<下層の文>）` | OS 既定カタログ先の状態を確認できないとき（[ADR 0317](adr/0317-share-default-ktav-catalog-state.md)） |
| A07012 | `設定した ktav は --catalog-dir に対応していません。設定の「Golem・shem・ktav・Sofel」で、新しい版の ktav を選んでください` | 古い `ktav` が `--catalog-dir` を未対応の引数として拒否したとき。文の後の括弧に ktav の診断の該当行を添える（[ADR 0317](adr/0317-share-default-ktav-catalog-state.md)） |
| A07013 | `<パス> は UTF-8 でない文字を含むため、ktav に渡せません。ファイルかフォルダの名前を変えてから、もう一度操作してください` | パスを ktav の引数にできないとき |
| A07014 | `検索が <秒> 秒で終わりませんでした。もう一度検索してください` | フォントの検索で、ktav が上限までに答えないとき（[ADR 0327](adr/0327-never-leave-the-font-search-waiting-without-end.md)） |
| A07015 | `ほかのフォントの操作が終わらないため、検索が <秒> 秒で終わりませんでした。その操作が終わってから、もう一度検索してください` | フォントの検索で、ほかの操作が共有ライブラリの状態のロックを上限まで持っていたとき |
| A07016 | `ktav が操作を終えられませんでした。括弧の中の ktav の理由を確かめてから、もう一度操作してください（<下層の文>）` | ktav が失敗し、理由を返したとき。括弧には ktav の文を入れ、ktav がパスを返したときは `<パス>: <ktav の文>` とする |
| A07017 | `ktav が終了コード <番号> で止まりましたが、理由を返しませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてから、もう一度操作してください` | ktav が失敗し、理由を返さなかったとき |
| A07018 | `ktav の結果を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください（<下層の文>）` | ktav の出力が JSON でないとき |
| A07019 | `ktav の検索結果を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の検索結果が配列でないとき |
| A07020 | `カタログのフォントではないため、この操作はできません。「カタログ」の一覧からフォントを選んでください` | カタログのフォントでない ID で、共有アセットへの追加か見本の取得を求めたとき |
| A07021 | `<パス> に一時フォルダを作れませんでした。共有ライブラリのフォルダに書く権限と空き容量を確かめてから、もう一度操作してください（<下層の文>）` | 版か見本を置く前の一時フォルダを作れないとき |
| A07022 | `<パス> に一時フォルダを作れませんでした。フォルダの中の .aleph-ktav-stage- で始まる項目を消してから、もう一度操作してください` | 一時フォルダの名前が、32 回続けて既にあったとき |
| A07023 | `ktav の結果の出力パスを読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の結果の出力パスが文字列でないとき |
| A07024 | `ktav の出力 <パス> が、指定した一時フォルダの直下にありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の出力が、渡した一時フォルダの直下にないとき |
| A07025 | `ktav の出力 <パス> が通常のファイルではありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の出力が通常のファイルでないとき |
| A07026 | `ktav の結果のライセンス文書の一覧を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の結果のライセンス文書の一覧が配列でないとき |
| A07027 | `ktav の結果にライセンス文書がありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の結果のライセンス文書の一覧が空のとき |
| A07028 | `ktav の結果の出力の一覧を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の結果の出力の一覧が配列でないとき |
| A07029 | `ktav の結果が、選んだ版と違います。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の結果の ID が、選んだ版の ID と違うとき |
| A07030 | `この版はすでに共有ライブラリの <パス> にあります。「共有アセット」の一覧から使ってください` | 「共有アセットに追加」で、同じ版が既に共有ライブラリにあるとき |
| A07031 | `版を <パス> に置けませんでした。共有ライブラリのフォルダに書く権限を確かめてから、もう一度「共有アセットに追加」を押してください（<下層の文>）` | 「共有アセットに追加」で、取り出した版を共有ライブラリに置けないとき |
| A07032 | `ktav の結果のフェイス番号を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の結果のフェイス番号が数でないとき |
| A07033 | `取り込み済みフォントの ID の形が違います。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が渡した取り込み済みフォントの ID の形が違うとき |
| A07034 | `ktav の結果が、選んだ取り込み済みフォントと違います。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の結果が、選んだ取り込み済みフォントと別のものを返したとき |
| A07035 | `ktav の結果にフォントのパスがありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の結果にフォントのパスがないとき |
| A07036 | `ktav の結果のフォント <パス> が、取り込み済みフォントの保存先にありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の結果のフォントが、取り込み済みフォントの保存先の外にあるとき |
| A07037 | `取り込み済みフォント <パス> を読めませんでした。ライブラリの「取り込み」で、フォントを取り込みなおしてください（<下層の文>）` | 取り込み済みフォントのファイルを読めないとき |
| A07038 | `取り込み済みフォント <パス> が通常のファイルではありません。ライブラリの「取り込み」で、フォントを取り込みなおしてください` | 取り込み済みフォントが通常のファイルでないとき |
| A07039 | `見本のファイル <パス> がありません。フォントを選びなおして、見本を開きなおしてください` | 見本の機能と可変軸を読むときや、見本を開くときに、見本のファイルがないとき |
| A07040 | `ktav の結果にフェイスがありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | `ktav font inspect` の結果にフェイスがないとき |
| A07041 | `見本として開いていないファイルの機能を読もうとしました。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 見本として返していないファイルの機能と可変軸を、画面が求めたとき |
| A07042 | `設定の ktav はフォントの一括編集（font batch）を持たないため、字形を開けず、別名でも保存できません。設定の「Golem・shem・ktav・Sofel」で、font batch を持つ ktav を選んでから、もう一度操作してください` | 「字形」の閲覧か別名保存で、設定の ktav が `font batch` を知らないとき（同梱の 1.0.0-rc7 など）。文の後の括弧に ktav の診断の最初の行を添える |
| A07043 | `設定の ktav は軸の値での字形の読み取り（--glyphs と --variations）を持たないため、字形を読めませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | 可変フォントの「字形」で、設定の ktav が `--glyphs` か `--variations` を知らないとき。文の後の括弧に ktav の診断の最初の行を添える |
| A07044 | `フォントに無いグリフ ID の字形を読もうとしました。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、空の一覧か 65,535 を超えるグリフ ID の字形の読み取りを求めたとき |
| A07045 | `可変軸の値として読めない値で字形を読もうとしました。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、4 文字でないタグか有限でない値での字形の読み取りを求めたとき |
| A07046 | `ktav の結果にグリフ <番号> がありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | 軸の値での読み取りの結果に、求めた字形が無いとき |
| A07047 | `ktav が変更列の操作 <番号> を拒んだため、別名で保存しませんでした。試し組みで操作 <番号> を直してから、もう一度保存してください（<ktav の診断>）` | 別名保存で、ktav が操作番号つきの診断で変更列を拒んだとき |
| A07048 | `版 1 または版 2 の形式でない変更列を保存しようとしました。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、版 1 または版 2 の形でない変更列（版 1 に `axes` を含む場合を含む）の保存を求めたとき |
| A07049 | `保存先に相対パスを渡しました。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、別名保存の保存先に相対パスを渡したとき |
| A07050 | `変更列を一時ファイル <パス> に書けませんでした。一時フォルダに書く権限と空きがあるかを確かめてから、もう一度保存してください（<下層の文>）` | 別名保存で、変更列の一時ファイルを書けないとき |
| A07051 | `ktav の保存の結果にフォントか記録のパスがありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | `ktav font batch apply` の結果に `font` か `record` がないとき |
| A07052 | `ktav の結果にフォントの SHA-256 がありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の結果に SHA-256 がないとき |
| A07053 | `見本の保存先に親のフォルダがありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 見本の保存先に親のフォルダがないとき |
| A07054 | `ktav が取り出したフォントの中身が、ktav の記録と違います。「キャッシュを削除」を押してから、もう一度見本を開いてください` | ktav が取り出した見本のフォントの SHA-256 が、ktav の記録と違うとき |
| A07055 | `見本を取り出しているあいだに、見本のキャッシュが削除されました。もう一度見本を開いてください` | 見本を取り出すあいだに「キャッシュを削除」が押されたとき |
| A07056 | `見本を <パス> に置けませんでした。共有ライブラリのフォルダに書く権限を確かめてから、もう一度見本を開いてください（<下層の文>）` | 取り出した見本を見本のキャッシュに置けないとき |
| A07057 | `ktav の結果のフォントの出力パスを読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の結果のフォントの出力パスが文字列でないとき |
| A07058 | `一時フォルダ <パス> が共有ライブラリの外にあります。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 一時フォルダのパスが共有ライブラリの外になったとき |
| A07059 | `見本のキャッシュ <パス> を読めませんでした。読む権限を確かめてから、もう一度「キャッシュを削除」を押してください（<下層の文>）` | 「キャッシュを削除」で、見本のキャッシュを読めないとき |
| A07060 | `見本のキャッシュの <パス> を消せませんでした。書く権限を確かめてから、もう一度「キャッシュを削除」を押してください（<下層の文>）` | 「キャッシュを削除」で、見本を消せないとき |
| A07061 | `見本のキャッシュ <パス> がフォルダではありません。その項目を共有ライブラリの外に移してから、もう一度「キャッシュを削除」を押してください` | 「キャッシュを削除」で、見本のキャッシュがフォルダでないとき |
| A07062 | `<パス> はフォントファイルではないため、取り込めません。拡張子が ttf、otf、ttc、otc の通常のファイルをドロップしてください` | ドロップしたものが、フォントファイルの通常のファイルでないとき |
| A07063 | `<パス> を読めませんでした。ファイルがあるかを確かめてから、もう一度ドロップしてください（<下層の文>）` | ドロップしたファイルのパスを解決できないとき |
| A07064 | `<パス> は Finder からドロップしたファイルではないため、取り込めません。Finder からファイルをもう一度ドロップしてください` | 画面が渡したパスが、ドロップしたファイルにないとき |
| A07065 | `システムフォントまたは手元のフォントではないため、この操作では追加できません。カタログから選ぶか、フォントファイルをドロップして取り込んでください` | システムフォントまたは手元のフォントでない ID で、検索結果からの共有アセットへの追加を求めたとき |
| A07066 | `このフォントはすでに共有アセットに取り込み済みです。「共有アセット」の一覧から使ってください` | 検索結果からの共有アセットへの追加で、対象がすでに取り込み済みフォントであるとき |
| A07067 | `フォントのファイルを読めないため、共有アセットに追加できません。フォントファイルがあるかを確かめてから、もう一度操作してください` | 検索結果からの共有アセットへの追加で、フォントのファイルが利用不可のとき |
| A07068 | `フォントファイル <パス> が見つからないか、通常のファイルではないため、共有アセットに追加できません。フォントファイルがあるかを確かめてから、もう一度操作してください` | 検索結果からの共有アセットへの追加で、フォントのパスが絶対パスでないか通常のファイルでないとき |
| A07069 | `フォントファイル <パス> を読めませんでした。ファイルがあるかを確かめてから、もう一度操作してください（<下層の文>）` | 検索結果からの共有アセットへの追加で、フォントのファイルを解決できないとき |
| A07070 | `ktav の取り込み結果にフォントのパスがありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | 検索結果からの共有アセットへの追加で、`ktav import` の結果にフォントのパスがないとき |
| A07071 | `<パス> を読めませんでした。読む権限を確かめてから、ライブラリの「更新」を押してください（<下層の文>）` | ライブラリの一覧を作るときに、ワークスペース、共有ライブラリ、プラグインのフォルダかファイルを読めないとき。一覧の下に出す |
| A07072 | `前の操作が途中で止まったため、共有ライブラリの操作を続けられません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 共有ライブラリの操作の排他が、前の操作の異常な終わりで使えなくなったとき |
| A07073 | `<パス> の書式が正しくありません。manifest.toml を直してから、ライブラリの「更新」を押してください（<下層の文>）` | ライブラリの一覧を作るときに、プロジェクトの manifest.toml を読み取れないとき。一覧の下に出す |
| A07074 | `<パス> を読めませんでした。読む権限を確かめてから、もう一度コピーしてください（<下層の文>）` | コピーの計画か適用で、コピー元か配置先のファイルを読めないとき |
| A07075 | `<パス> が通常のファイルではないため、コピーできません。その項目を移すか消してから、もう一度コピーしてください` | コピー元か配置先が、通常のファイルでないとき |
| A07076 | `選んでいるあいだに共有ライブラリの登録先が変わったため、追加をやめました。もう一度「Golem 用 Wasm を追加…」で選んでください` | 「Golem 用 Wasm を追加…」のダイアログのあいだに、共有ライブラリが変わったとき |
| A07077 | `<パス> は .wasm のファイルではないため、追加できません。「Golem 用 Wasm を追加…」で、通常の .wasm ファイルを選んでください` | 「Golem 用 Wasm を追加…」で、.wasm の通常のファイルでないものを選んだとき |
| A07078 | `<パス> の名前を読み取れないため、追加できません。ファイルの名前を UTF-8 の文字に変えてから、もう一度選んでください` | 「Golem 用 Wasm を追加…」で、名前か拡張子が UTF-8 でないファイルを選んだとき |
| A07079 | `<パス> を確かめられませんでした。共有ライブラリの plugins フォルダを読む権限を確かめてから、もう一度選んでください（<下層の文>）` | 「Golem 用 Wasm を追加…」で、置き場所の名前が空いているかを確かめられないとき |
| A07080 | `追加するファイルの名前を決められません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 「Golem 用 Wasm を追加…」で、番号を付けた名前がすべて使われているとき |
| A07081 | `<パス> は登録したフォルダのフォントではありません。ライブラリの「更新」を押してから、フォントを選びなおしてください` | ライセンス文書を探すフォントが、登録したフォルダのフォントでないとき |
| A07082 | `登録したワークスペースか共有ライブラリの外にはコピーできません。ライブラリの「更新」を押してから、配置先を選びなおしてください` | コピー元か配置先が、登録したフォルダの外にあるとき |
| A07083 | `コピー元の <パス> がありません。ライブラリの「更新」を押してから、選びなおしてください` | コピー元のファイルがないとき |
| A07084 | `<パス> が登録したワークスペースの外にあるため、宣言を足せません。ライブラリの「更新」を押してから、配置先を選びなおしてください` | 宣言を足す manifest.toml が、登録したフォルダの外にあるとき |
| A07085 | `<パス> がありません。プロジェクトの manifest.toml があるかを確かめてから、もう一度コピーしてください` | 宣言を足すプロジェクトに manifest.toml がないとき |
| A07086 | `<パス> の書式が正しくありません。manifest.toml を直してから、もう一度コピーしてください（<下層の文>）` | 宣言を足す manifest.toml を読み取れないとき |
| A07087 | `配置先 <パス> がプロジェクトの外にあります。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 配置先のパスがプロジェクトの外になったとき |
| A07088 | `<パス> の名前を読み取れないため、宣言を足せません。ファイルの名前を UTF-8 の文字に変えてから、もう一度コピーしてください` | Golem 用 Wasm の名前が UTF-8 でないとき |
| A07089 | `<パス> に、別の参照先を持つ同名の宣言 <名前> があります。その宣言の名前を変えるか消してから、もう一度コピーしてください` | manifest.toml に、別の参照先を持つ同名の宣言があるとき |
| A07090 | `共有できるファイル形式ではないため、コピーできません。Emet、フォント、画像、.wasm のファイルを選んでください` | コピー元が共有できる形式でないとき |
| A07091 | `<パス> は登録したプロジェクトでも共有ライブラリでもないため、コピーできません。配置先を選びなおしてください` | 配置先が、登録したプロジェクトでも共有ライブラリでもないとき |
| A07092 | `コピー元のパスにファイル名がありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | コピー元のパスにファイル名がないとき |
| A07093 | `コピー元と配置先が同じです。別の配置先を選んでください` | コピー元と配置先が同じファイルのとき |
| A07094 | `<パス> に書けませんでした。書く権限と空き容量を確かめてから、もう一度コピーしてください（<下層の文>）` | 配置先にファイルを書けないとき |
| A07095 | `<パス> を消せませんでした。書く権限を確かめてから、もう一度コピーしてください（<下層の文>）` | コピーの失敗を戻すときに、新しく置いたファイルを消せないとき |
| A07096 | `配置先 <パス> にフォルダがありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 配置先のパスに親のフォルダがないとき |
| A07097 | `<パス> を作れませんでした。書く権限を確かめてから、もう一度コピーしてください（<下層の文>）` | 配置先のフォルダを作れないとき |
| A07098 | `<パス> に作業用ファイルを作れませんでした。フォルダの中の .aleph-library- で始まる項目を消してから、もう一度コピーしてください` | 作業用ファイルの名前が、16 回続けて既にあったとき |
| A07099 | `<パス> が確認の後に変わったため、コピーをやめました。もう一度「コピー内容を確認…」を押してください` | 適用のときに、配置先のファイルが計画のときと違うとき。先に書いたファイルを戻せないときは、後に戻せない文を一行ずつ添える |
| A07100 | `<パス> に別の変更があるため、コピーの前に戻せませんでした。そのファイルを確かめて、手で直してください` | コピーの失敗を戻すときに、そのファイルに別の変更があるとき |
| A07101 | `確認の後に変わったか、上書きを確かめていないため、コピーをやめました。もう一度「コピー内容を確認…」を押してください` | 適用のときに、計画が確認のときと違うか、上書きを確かめていないとき |
| A07102 | `<パス> を読めませんでした。読む権限を確かめてから、もう一度操作してください（<下層の文>）` | テンプレートの登録かテンプレートからの作成で、コピー元を読めないとき |
| A07103 | `<パス> を作れませんでした。書く権限と空き容量を確かめてから、もう一度操作してください（<下層の文>）` | テンプレートの登録かテンプレートからの作成で、写し先のフォルダかファイルを作れないとき |
| A07104 | `<パス> を開けませんでした。フォルダがあるかを確かめてから、もう一度操作してください（<下層の文>）` | テンプレートの登録かテンプレートからの作成で、コピー元か保存先のフォルダを開けないとき |
| A07105 | `<パス> が通常のファイルではないため、写せません。その項目をプロジェクトの外に移してから、もう一度操作してください` | コピー元の中の項目が、開いた後に通常のファイルでなくなったとき |
| A07106 | `<パス> を写せませんでした。空き容量を確かめてから、もう一度操作してください（<下層の文>）` | コピー元のファイルを写す途中で失敗したとき |
| A07107 | `<パス> はシンボリックリンクか通常でない項目のため、写せません。リンクを実体に置き換えるか移してから、もう一度操作してください` | コピー元にシンボリックリンクなどがあるとき |
| A07108 | `<パス> に manifest.toml がないため、プロジェクトとして写せません。Golem のプロジェクトのフォルダを選んでください` | コピー元に manifest.toml がないとき |
| A07109 | `保存先のフォルダ <パス> がありません。フォルダがあるかを確かめてから、もう一度操作してください` | 保存先のフォルダがないとき |
| A07110 | `<パス> はコピー元の内側にあるため、保存できません。コピー元の外のフォルダを選んでください` | 保存先がコピー元の中にあるとき |
| A07111 | `<パス> と同じ名前の項目があります。別の名前を入力してください` | 保存先に同じ名前の項目があるとき |
| A07112 | `<パス> に置けませんでした。同じ名前の項目が無いかを確かめてから、もう一度操作してください（<下層の文>）` | 写したフォルダを保存先に置けないとき |
| A07113 | `<パス> に作業用フォルダを作れませんでした。フォルダの中の .aleph-template- で始まる項目を消してから、もう一度操作してください` | 作業用フォルダの名前が、32 回続けて既にあったとき |
| A07114 | `<パス> がフォルダではないため、テンプレートを一覧できません。その項目を移してから、ライブラリの「更新」を押してください` | 共有ライブラリの `templates` がフォルダでないとき。一覧の下に出す |
| A07115 | `テンプレートを登録できません。登録済みワークスペースのプロジェクトを選び、テンプレート名に / を含まない一つの名前を入力してください` | 「テンプレートを登録」で、登録済みワークスペースのプロジェクトでないか、名前が一つのフォルダ名でないとき |
| A07116 | `共有ライブラリが設定されていないため、テンプレートを登録できません。ライブラリの「フォルダを選ぶ…」か「フォルダを作る…」で、共有ライブラリを決めてください` | 「テンプレートを登録」で、共有ライブラリが未設定のとき |
| A07117 | `共有ライブラリのフォルダ <パス> がありません。ライブラリの「フォルダを選ぶ…」で選びなおしてください` | 「テンプレートを登録」で、共有ライブラリのフォルダがないとき |
| A07118 | `<パス> はテンプレートのため、テンプレートとして登録できません。テンプレートは「テンプレートワークスペースを開く」で開いて編集してください` | 「テンプレートを登録」で、テンプレートワークスペースのプロジェクトを選んだとき |
| A07119 | `共有ライブラリ <パス> がコピー元の内側にあるため、保存できません。共有ライブラリを含まないプロジェクトを選んでください` | 「テンプレートを登録」で、共有ライブラリがコピー元の中にあるとき |
| A07120 | `プロジェクトを作成できません。登録済みワークスペースを選び、新しいフォルダ名に / を含まない一つの名前を入力してください` | 「プロジェクトを作成」で、登録済みワークスペースでないか、名前が一つのフォルダ名でないとき |
| A07121 | `共有ライブラリが設定されていないため、テンプレートからプロジェクトを作成できません。ライブラリの「フォルダを選ぶ…」か「フォルダを作る…」で、共有ライブラリを決めてください` | 「プロジェクトを作成」で、共有ライブラリが未設定のとき |
| A07122 | `テンプレートワークスペースにはプロジェクトを作成できません。作成先に通常のワークスペースを選んでください` | 「プロジェクトを作成」で、作成先にテンプレートワークスペースを選んだとき |
| A07123 | `<パス> は共有ライブラリのテンプレートではありません。ライブラリの「更新」を押してから、テンプレートを選びなおしてください` | 「プロジェクトを作成」で、選んだものが共有ライブラリのテンプレートでないとき |
| A07124 | `<パス> を読めませんでした。読む権限を確かめてから、もう一度選んでください（<下層の文>）` | 「ゴミ箱に移す」で、対象か、共有ライブラリから対象までのパスを読めないとき |
| A07125 | `<パス> はシンボリックリンクを含むため移しません。リンクを実体に置き換えてから、もう一度選んでください` | 「ゴミ箱に移す」か戻すときに、共有ライブラリから対象までのパスか対象の中にシンボリックリンクがあるとき |
| A07126 | `共有ライブラリが切り替わりました。一覧を更新してから、もう一度選んでください` | メニューを開いたときの共有ライブラリと、今の共有ライブラリが違うとき |
| A07127 | `<パス> を共有ライブラリのアセットとして確かめられません。ライブラリの「更新」を押してから、もう一度選んでください` | 対象が今の共有ライブラリの一覧にないとき |
| A07128 | `<パス> が共有ライブラリの外にあります。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 移す対象のパスが共有ライブラリの外になったとき |
| A07129 | `<パス> は共有ライブラリの中の項目ではありません。共有ライブラリの中の項目を選んでください` | 移す対象が共有ライブラリそのものか、その外のとき |
| A07130 | `<パス> の名前を読み取れません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 移す対象か元の場所のパスに名前がないとき |
| A07131 | `テンプレート「<名前>」のシートが開いています。そのタブを閉じてから、もう一度ゴミ箱に移してください` | テンプレートの中のシートがタブで開いているとき |
| A07132 | `<パス> が確認の後に変わりました。ライブラリの「更新」を押してから、もう一度選んでください` | 確認の後に、対象の中身が変わったとき |
| A07133 | `ゴミ箱のフォルダ <パス> を作れませんでした。書く権限と空き容量を確かめてから、もう一度ゴミ箱に移してください（<下層の文>）` | ゴミ箱のフォルダを作れないとき |
| A07134 | `ゴミ箱 <パス> に項目を作れませんでした。書く権限を確かめてから、もう一度ゴミ箱に移してください` | ゴミ箱の項目の名前が、64 回続けて作れなかったとき |
| A07135 | `ゴミ箱の記録を作れませんでした。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。（<下層の文>）` | ゴミ箱の記録を JSON にできないとき |
| A07136 | `<パス> をゴミ箱に移せませんでした。アセットは元の場所にあります。書く権限と空き容量を確かめてから、もう一度ゴミ箱に移してください（<下層の文>）` | 対象をゴミ箱に移せないか、写しか記録を書けないとき |
| A07137 | `<パス> をゴミ箱に記録できず、元の場所にも戻せませんでした。<ゴミ箱のパス> から元の場所へ手で戻してください（<下層の文>）` | ゴミ箱の記録を書けず、対象を元の場所にも戻せないとき。括弧には、二つの下層の文を `; ` でつないで入れる |
| A07138 | `<パス> の写しをゴミ箱に置きましたが、元の場所から除けませんでした。ゴミ箱の項目を完全に消すか、元の場所の残りを手で除いてください（<下層の文>）` | 別のボリュームへの移動で、写した後に元の場所から消せないとき |
| A07139 | `ゴミ箱の項目の ID の形が違います。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が渡したゴミ箱の項目の ID の形が違うとき |
| A07140 | `ゴミ箱の項目 <パス> を読めませんでした。ゴミ箱を開きなおして、項目を選びなおしてください（<下層の文>）` | ゴミ箱の項目の記録を読めないとき |
| A07141 | `ゴミ箱の項目 <パス> の記録が壊れています。ゴミ箱の項目の中身を手で戻してください（<下層の文>）` | ゴミ箱の項目の記録を読み取れないとき |
| A07142 | `ゴミ箱の項目 <パス> は共有アセットの項目ではありません。ゴミ箱を開きなおして、項目を選びなおしてください` | ゴミ箱の項目が、共有アセットを移したものでないとき |
| A07143 | `<アセット名> は共有ライブラリが切り替わっているため戻せません。設定で元の共有ライブラリ <パス> に戻してから、もう一度戻してください` | 戻すときに、今の共有ライブラリが移したときと違うとき |
| A07144 | `<パス> の元の場所が共有ライブラリの外のため、戻せません。ゴミ箱の項目の中身を手で戻してください` | 記録の元の場所が共有ライブラリの外を指すとき |
| A07145 | `<パス> の元の場所に同じ名前の項目があるため戻せません。その項目の名前を変えるか移してから、もう一度戻してください` | 戻す先に同じ名前の項目があるとき |
| A07146 | `<パス> の元の場所を確かめられませんでした。共有ライブラリのフォルダを読む権限を確かめてから、もう一度戻してください（<下層の文>）` | 戻す先を確かめられないとき |
| A07147 | `ゴミ箱の <パス> がありません。ゴミ箱を開きなおして、項目を選びなおしてください（<下層の文>）` | ゴミ箱の項目に、移したアセットがないとき |
| A07148 | `元の場所 <パス> に親のフォルダがありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 元の場所のパスに親のフォルダがないとき |
| A07149 | `<パス> を作れませんでした。共有ライブラリのフォルダに書く権限を確かめてから、もう一度戻してください（<下層の文>）` | 戻す先のフォルダを作れないとき |
| A07150 | `<パス> を戻せませんでした。アセットはゴミ箱に残っています。書く権限と空き容量を確かめてから、もう一度戻してください（<下層の文>）` | アセットを元の場所に戻せないとき |
| A07151 | `取り込めなかったファイルがあります。各行の理由を確かめてから、そのファイルをもう一度取り込んでください<ファイルごとの文>` | ライブラリの取り込みに失敗したファイルがあるとき。後に、ファイルごとの文を一行ずつ添える（[ADR 0172](adr/0172-report-library-import-failures-in-a-toast.md)） |
| A07152 | `ほかのフォントの操作の途中のため、始められません。今の操作が終わってから、もう一度押してください。` | フォントの操作の途中で、別のフォントの操作を始めたとき |
| A07153 | `メインウィンドウから開いているタブを確かめられませんでした。メインウィンドウを開いてから、もう一度選んでください。` | 独立ウィンドウのライブラリで、メインウィンドウから開いているタブを確かめられないとき |
| A07154 | `<役割>のフォントが選ばれていません。<パス>のフォントを選んでください。` | 「合成フォント」で、役割のフォントを選んでいないとき |
| A07155 | `<役割>のサイズか比率が正の数値ではありません。<パス>のサイズと比率には正の数値を入力してください。` | 「合成フォント」で、サイズか比率が正の数値でないとき |
| A07156 | `<役割>は「中央を基準に伸縮」を使えません。中央を基準に伸縮できるのは、かなと特例文字でベースラインが 0 のときだけです。ベースラインを 0 にするか、「中央を基準に伸縮」を外してください。` | 「合成フォント」で「中央を基準に伸縮」を選び、役割がかなと特例文字のどちらでもないか、ベースラインが 0 でないとき |
| A07157 | `ファミリー名が空か、制御文字を含んでいます。制御文字を含まないファミリー名を入力してください。` | 「合成フォント」で、ファミリー名が空か制御文字を含むとき |
| A07158 | `特例文字 <番号> の文字が空です。特例文字 <番号> の文字を入力してください。` | 「合成フォント」で、特例文字の文字が空のとき |
| A07159 | `書体を検索できませんでした。括弧の中の理由を確かめて、その文の次の一手に従ってください（<文>）` | 「合成フォント」で書体を検索できないとき。括弧に、種類「合成フォントと見本」か、この種類の ktav の文が入る |
| A07160 | `合成フォントを作成できませんでした。括弧の中の理由を確かめて、その文の次の一手に従ってください（<文>）` | 「合成フォント」で合成フォントを作れないとき。括弧に、種類「合成フォントと見本」か、この種類の ktav の文が入る |
| A07161 | `レシピを読み込めませんでした。括弧の中の理由を確かめて、その文の次の一手に従ってください（<文>）` | 共有アセットの合成フォントの「レシピ」を読めないとき。括弧に、種類「合成フォントと見本」の文が入る |
| A07162 | `ktav の結果を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | 画面が受け取った ktav の機能と可変軸の結果の形が違うとき |
| A07163 | `共有ライブラリが設定されていないため、コピーできません。ライブラリの「フォルダを選ぶ…」か「フォルダを作る…」で、共有ライブラリを決めてください` | ファイルツリーの「共有ライブラリにコピー」で、共有ライブラリが未設定のとき |
| A07164 | `<ファイル名> と同名で内容が異なるアセットが共有ライブラリにあるため、コピーを中止しました。ライブラリの「コピー内容を確認…」で差を確かめてから、コピーしてください` | ファイルツリーの「共有ライブラリにコピー」で、同じ名前で中身の違うアセットがあるとき |
| A07165 | `<ファイル名> を共有ライブラリにコピーできませんでした。括弧の中の理由を確かめてから、もう一度コピーしてください（<下層の文>）` | ファイルツリーの「共有ライブラリにコピー」で、計画か適用が失敗したとき |
| A07166 | `共有ライブラリのフォルダが設定されていません。ライブラリの「フォルダを選ぶ…」か「フォルダを作る…」で設定してから、もう一度操作してください` | 共有ライブラリを設定する前に、ライブラリの操作（Golem 用 Wasm の追加、フォントの取り込み、テンプレートの登録など）を頼んだとき |
| A07167 | `<パス> に共有ライブラリを作れませんでした。選んだ場所に書く権限があるかを確かめてから、もう一度「フォルダを作る…」を押してください（<下層の文>）` | 「フォルダを作る…」で、選んだ場所に共有ライブラリを作れないとき |
| A07168 | `テンプレートワークスペースは、ワークスペースとして足せません。ライブラリの「プロジェクトテンプレート」で「テンプレートワークスペースを開く」を押してください` | 括弧に入る、「ワークスペースを足す…」で、テンプレートワークスペースを選んだこと。「ワークスペースを足せませんでした。…」の括弧に入る |
| A07169 | `選んだ共有ライブラリのテンプレートフォルダが、ワークスペースとして登録されています。設定の「ワークスペース」で、そのフォルダを「外す」で外してから、もう一度共有ライブラリを設定してください` | 共有ライブラリに選んだフォルダのテンプレートフォルダが、通常のワークスペースとして登録されているとき |
| A07170 | `テンプレートワークスペースの直下は Golem プロジェクトにできません。中にフォルダを作り、そのフォルダで「Golem プロジェクトに初期化」を選んでください` | テンプレートワークスペースの根で「Golem プロジェクトに初期化」を選んだとき |
| A07171 | `共有ライブラリのフォントをコピーできませんでした。プロジェクトのフォルダに書く権限があるかを確かめてから、もう一度操作してください（<下層の文>）` | 新しいプロジェクトを作ったときに、共有ライブラリのフォントをプロジェクトにコピーできないとき（警告） |
| A07172 | `style.toml のフォントのうち、プロジェクトにも共有ライブラリにも無いものがあります：<フォントの一覧>。ライブラリでフォントを取り込むか、style.toml のフォントを変えてください` | 新しいプロジェクトを作ったときに、style.toml の指すフォントを用意できなかったとき（警告） |
| A07173 | `可変軸の指定「<入力>」は「軸タグ=数値」（例：wght=600）の形式で入力してください。` | 合成フォントの可変軸入力が「軸タグ=数値」の形でないとき |
| A07174 | `可変軸の指定「<入力>」の軸タグまたは数値が正しくありません。` | 合成フォントの可変軸タグが空または制御文字を含むとき、または値が有限数でないとき |
| A07175 | `<位置>の可変軸「<タグ>」の指定が正しくありません。` | 合成レシピの検証で不正な可変軸タグまたは非有限数値が指定されたとき |
| A07176 | `フォントメモ <パス> の形式が正しくありません。ファイルを確認してください（<下層の文>）` | フォントメモの JSON が壊れているとき |
| A07177 | `フォントメモ <パス> を読めませんでした。読む権限があるかを確かめてから、もう一度操作してください（<下層の文>）` | フォントメモのファイルを読めないとき |
| A07178 | `フォント ID が空のため、メモを保存できません` | フォント ID が空のままメモを保存しようとしたとき |
| A07179 | `フォントメモを JSON にできませんでした: <下層の文>。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | フォントメモを JSON に変換できないとき |
| A07180 | `フォントメモ <パス> を保存できませんでした。共有ライブラリのフォルダに書く権限と空き容量を確かめてから、もう一度操作してください（<下層の文>）` | フォントメモを書けないとき |
| A07181 | `ライブラリを別ウィンドウで開けませんでした。もう一度「別ウィンドウで開く」を押してください（<理由>）` | ライブラリの「別ウィンドウで開く」で、ウィンドウを作れないか、答えが無いとき |
| A07182 | `ウィンドウからの応答がありません。` | 前の文の括弧に入る理由。新しいウィンドウが 6 秒のうちに答えないとき |
| A07183 | `ウィンドウが閉じられました。` | 前の文の括弧に入る理由。新しいウィンドウが、ライブラリを受け取る前に閉じたとき |
| A07184 | `共有ライブラリが設定されていません。左下の「管理」から「フォルダを選ぶ…」または「フォルダを作る…」で共有ライブラリを設定してから、もう一度操作してください。` | 共有ライブラリのフォルダを決めないまま、共有ライブラリへの操作を選んだとき |
| A07185 | `画像を表示できませんでした。ファイルが壊れていないかを確かめてください` | ライブラリの画像のデータを、画像として表示できないとき |
| A07186 | `画像を読み込めませんでした。項目を選びなおしてください` | ライブラリの画像のファイルを読めないとき |
| A07187 | `ライセンスを読み込めませんでした。項目を選びなおしてください` | ライブラリのフォントの、ライセンスのファイルを探せないとき |
| A07188 | `フォントを検索できませんでした。「もう一度検索」を押してください（<理由>）` | ライブラリのフォントの検索が失敗したとき |
| A07189 | `検索が <秒数> 秒で終わりませんでした。<ほかの操作を待っていたときの文>「もう一度検索」を押してください` | ライブラリのフォントの検索が時間の上限（[ADR 0327](adr/0327-never-leave-the-font-search-waiting-without-end.md)）に達したとき |
| A07190 | `見本のキャッシュの容量を読めませんでした。ライブラリを開きなおしてください（<理由>）` | ライブラリの見本のキャッシュの容量を得られないか、消せないとき |
| A07191 | `メモを保存できませんでした。メモを書き足すと、もう一度保存します（<理由>）` | ライブラリのフォントのメモを保存できないとき |
| A07192 | `メモを読み込めませんでした。フォントを選びなおしてください（<理由>）` | ライブラリのフォントのメモを読めないとき |
| A07193 | `このフェイスの機能と可変軸を読めませんでした。フォントを選びなおしてください（<理由>）` | ライブラリのフォントの「機能と可変軸」を、ktav から得られないとき |

### プラグイン

対象のファイル：`src-tauri/src/plugin_approval.rs`、`app/plugins/host.ts`、`app/plugins/sandbox.ts`、`app/plugins/contributions.ts`、`app/plugins/mount.ts`、`app/plugins/frame.js`

この種類は、Aleph プラグインを読み込んで動かすことと、プラグインの承認と、選んだファイルを別のアプリで開くことを含む（[ADR 0017](adr/0017-aleph-plugins.md)、[ADR 0115](adr/0115-isolate-tabs-and-authorize-ipc.md)、[ADR 0119](adr/0119-declarative-extension-points.md)、[ADR 0120](adr/0120-confirm-plugin-permissions.md)、[ADR 0222](adr/0222-judge-plugin-permissions-in-plugin-approval.md)）。
プラグインのコマンド、項目、下部パネルが失敗したときは、操作ごとの文の後に、プラグインが投げた誤りの文か、項目の登録が形に合わない理由を括弧で添える。
Rust の側の文は、設定の「Aleph プラグイン」と、プラグインの操作の失敗の通知に、そのまま出る。
プラグインのファイルの名前の文、プラグインの追加と「外す」の文は、種類「範囲の制限」で見直した。
承認のダイアログの文、ファイルを選ぶダイアログの題と絞り込みの名前は、画面に届く文ではないので、`// ADR 0189: not an error text` の印を付けて比べる文から除く。

コードの種類：08。次の番号：56。廃止したコード：なし

| コード | 文 | 出すとき |
| --- | --- | --- |
| A08001 | `プラグイン <名前> を読み込めませんでした。プラグインのファイルを直してから設定の「Aleph プラグイン」で「読みなおす」を押すか、このプラグインを無効にしてください（<下層の文>）` | プラグインを読み込めないか、起動が失敗したとき |
| A08002 | `プラグインが 10 秒のうちに起動を終えませんでした` | 前の文の括弧に入る、起動が時間内に終わらなかったこと |
| A08003 | `プラグイン <名前> の項目を登録できませんでした。プラグインの作者に知らせるか、設定の「Aleph プラグイン」でこのプラグインを無効にしてください（<理由>）` | プラグインの項目の登録が形に合わないか、同じ項目 ID を別の拡張点で登録したとき |
| A08004 | `プラグイン <名前> で誤りがありました。プラグインの作者に知らせるか、設定の「Aleph プラグイン」でこのプラグインを無効にしてください（<下層の文>）` | プラグインが、コマンドとステータスのほかの処理で誤りを報告したとき |
| A08005 | `プラグイン <名前> の「<見出し>」で誤りがありました。プラグインの作者に知らせるか、設定の「Aleph プラグイン」でこのプラグインを無効にしてください（<下層の文>）` | プラグインのコマンドか右クリックのメニューの項目が失敗したとき |
| A08006 | `プラグインが 30 秒のあいだ応答しませんでした` | 前の文の括弧に入る、コマンドに答えが返らなかったこと |
| A08007 | `プラグインを閉じました` | 前の文の括弧に入る、コマンドの途中でプラグインを閉じたこと |
| A08008 | `プラグイン <名前> の下部パネル「<見出し>」を起動できませんでした。プラグインの作者に知らせるか、設定の「Aleph プラグイン」でこのプラグインを無効にしてください（<下層の文>）` | 下部パネルの項目のフレームを起動できないとき |
| A08009 | `sandbox の付いた画面を作れないため、プラグインを起動できません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | プラグインを隔離する画面を作れないとき |
| A08010 | `プラグインの起動コードを安全に埋め込めません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | プラグインのフレームに渡す起動コードが、埋め込めない文字の並びを含むとき |
| A08011 | `プラグインの通信路が閉じています。設定の「Aleph プラグイン」で「読みなおす」を押してください` | 閉じたか知らない通信路で、承認や別のアプリで開くことを求めたとき |
| A08012 | `知らない権限 ID です：「<ID>」。プラグインの作者に、仕様書の権限 ID の一覧にある ID を使うよう知らせてください` | 一覧に無い権限 ID か、廃止した権限 ID を求めたとき |
| A08013 | `この通信路には操作の許可がありません。拒否した権限は、ライブラリの「Aleph プラグイン」で取り消してから、もう一度操作してください（権限 ID：<ID>、対象：<パス>）` | 許可の無い操作か、ほかの通信路に出した参照を使おうとしたとき |
| A08014 | `選んだファイルが動いたか名前が変わったため、別のアプリで開けません。ファイルツリーでファイルを選びなおしてから、右クリックのメニューでもう一度開いてください（対象：<パス>）` | 右クリックのメニューで選んだファイルが、開く前に動いたか、名前が変わったか、置き換わったとき。ファイルの情報を読めないときは、後に下層の文を括弧で添える |
| A08015 | `拡張子の無いファイルは別のアプリで開けません。拡張子の付いたファイルを選んでください（対象：<パス>）` | 拡張子の無いファイルを別のアプリで開こうとしたとき |
| A08016 | `プラグイン <名前> の <拡張子> を開くアプリが決まっていません。設定の「Aleph プラグイン」の「アプリを選ぶ…」で選んでください` | そのプラグインと拡張子に、開くアプリを選んでいないとき |
| A08017 | `この承認の要求はもう終わっています。承認が要るときは、プラグインの操作をもう一度してください` | 承認のダイアログで答えた要求が、すでに終わっていたとき |
| A08018 | `プラグインの承認の状態を読めません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 承認の状態を保つ領域が壊れたとき |
| A08019 | `対象のシート <パス> が見つかりません。ファイルツリーでシートを開きなおしてから、もう一度操作してください` | プラグインに渡すシートが、無いかファイルでないとき。パスを解決できないときは、後に下層の文を括弧で添える |
| A08020 | `プラグイン <名前> のファイルを読めませんでした。設定の「Aleph プラグイン」で「読みなおす」を押してください（<下層の文>）` | プラグインのフォルダかファイルを読めないとき |
| A08021 | `プラグイン <名前> のファイルが、プラグインのフォルダに見つかりません。設定の「Aleph プラグイン」で「読みなおす」を押してください` | プラグインのファイルが、フォルダの外を指すか、ファイルでないとき |
| A08022 | `プラグインのアプリの設定 <パス> を読めませんでした。このファイルを消してから、設定の「Aleph プラグイン」の「アプリを選ぶ…」で選びなおしてください（<下層の文>）` | 別のアプリで開くアプリの設定のファイルを読めないか、形が壊れているとき |
| A08023 | `プラグインのアプリの設定を JSON にできません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。（<下層の文>）` | アプリの設定を書く前に、文字列にできないとき |
| A08024 | `プラグインのアプリの設定 <パス> に書けませんでした。書く権限と空き容量を確かめてから、もう一度選んでください（<下層の文>）` | アプリの設定のファイルに書けないとき |
| A08025 | `拡張子の形が正しくありません：「<拡張子>」。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、プラグインの登録に無い形の拡張子でアプリを選ぼうとしたとき |
| A08026 | `設定したアプリ <パス> が見つかりません。設定の「Aleph プラグイン」の「アプリを選ぶ…」で選びなおしてください` | 設定したアプリが消えていたとき |
| A08027 | `<パス> を <アプリ> で開けませんでした。そのアプリが動くかを確かめてから、もう一度開いてください` | 設定したアプリでファイルを開けなかったとき。ファイルを開く `open` を動かせないときは、後に下層の文を括弧で添える |
| A08028 | `<パス> はアプリケーションではありません。「アプリを選ぶ…」で、名前が .app で終わるアプリケーションを選んでください` | 「アプリを選ぶ…」で、アプリケーションでないものを選んだとき。選んだもののパスを解決できないときは、後に下層の文を括弧で添える |
| A08029 | `<名前> は入っていないプラグインです。ライブラリを開きなおして、プラグインの一覧を確かめてください` | ライブラリで、プラグインのフォルダに無いプラグインを有効か無効にしようとしたとき |
| A08030 | `プラグインのフォルダを作れませんでした。~/Library/Application Support に書けるかと空き容量を確かめてから、もう一度操作してください（<下層の文>）` | 設定のフォルダの中に、プラグインのフォルダを作れないとき |
| A08031 | `拡張子は「.」と英数字、ハイフン、アンダースコアで一つ以上書いてください` | 「プラグイン の項目を登録できませんでした」の文の括弧に入る理由。項目の `extensions` の形が違うとき |
| A08032 | `項目の登録が不正です` | 「プラグイン の項目を登録できませんでした」の文の括弧に入る理由。項目がオブジェクトでないとき |
| A08033 | `項目 ID が空です` | 「プラグイン の項目を登録できませんでした」の文の括弧に入る理由。項目に `id` が無いとき |
| A08034 | `見出しが空です` | 「プラグイン の項目を登録できませんでした」の文の括弧に入る理由。項目に `label` が無いとき |
| A08035 | `権限 ID の配列がありません` | 「プラグイン の項目を登録できませんでした」の文の括弧に入る理由。項目に `permissions` が無いとき |
| A08036 | `知らない権限 ID です：「<権限の ID>」` | 「プラグイン の項目を登録できませんでした」の文の括弧に入る理由。`permissions` に知らない名前があるとき |
| A08037 | `ステータスの文字がありません` | 「プラグイン の項目を登録できませんでした」の文の括弧に入る理由。`status` の項目に `text` が無いとき |
| A08038 | `button は真偽値で書いてください` | 「プラグイン の項目を登録できませんでした」の文の括弧に入る理由。`status` の項目の `button` が真偽値でないとき |
| A08039 | `出す場所は tree、editor、tabs から一つ以上選んでください` | 「プラグイン の項目を登録できませんでした」の文の括弧に入る理由。`context-menu` の項目の `places` の形が違うとき |
| A08040 | `拡張点の種類が不正です` | 「プラグイン の項目を登録できませんでした」の文の括弧に入る理由。項目の `kind` が知らない名前のとき |
| A08041 | `項目 ID「<項目の ID>」は別の拡張点で登録済みです` | 「プラグイン の項目を登録できませんでした」の文の括弧に入る理由。同じ ID の項目が、別の種類で登録してあるとき |
| A08042 | `下部パネルを起動できませんでした。「読みなおす」を押しても直らなければ、プラグインの作者に知らせてください（<理由>）` | 設定の「Aleph プラグイン」の行に、下部パネルを起動できないプラグインがあるとき |
| A08043 | `panel を書き出していません` | プラグインの誤りを伝える文の括弧か「読めません」の後に入る理由。下部パネルの項目を開いたが、プラグインが `panel` を書き出していないとき |
| A08044 | `隔離したフレームから Tauri IPC に届きます` | プラグインの誤りを伝える文の括弧か「読めません」の後に入る理由。プラグインの枠から Tauri の IPC に届き、隔離が働いていないとき |
| A08045 | `親画面の DOM に届きます` | プラグインの誤りを伝える文の括弧か「読めません」の後に入る理由。プラグインの枠から親の画面の DOM に届き、隔離が働いていないとき |
| A08046 | `項目の登録が不正です` | プラグインの誤りを伝える文の括弧か「読めません」の後に入る理由。`registerContribution` の項目がオブジェクトでないとき |
| A08047 | `項目の処理が不正です` | プラグインの誤りを伝える文の括弧か「読めません」の後に入る理由。`registerContribution` の処理が関数でないとき |
| A08048 | `起動後はコマンドを登録できません` | プラグインの誤りを伝える文の括弧か「読めません」の後に入る理由。`activate` が終わった後に `registerCommand` を呼んだとき |
| A08049 | `コマンドの登録が不正です` | プラグインの誤りを伝える文の括弧か「読めません」の後に入る理由。`registerCommand` の名前か処理の形が違うとき |
| A08050 | `起動後はステータスを登録できません` | プラグインの誤りを伝える文の括弧か「読めません」の後に入る理由。`activate` が終わった後に `registerStatus` を呼んだとき |
| A08051 | `ステータスの登録が不正です` | プラグインの誤りを伝える文の括弧か「読めません」の後に入る理由。`registerStatus` の処理が関数でないとき |
| A08052 | `起動後は保存通知を登録できません` | プラグインの誤りを伝える文の括弧か「読めません」の後に入る理由。`activate` が終わった後に `onSave` を呼んだとき |
| A08053 | `保存通知の登録が不正です` | プラグインの誤りを伝える文の括弧か「読めません」の後に入る理由。`onSave` の処理が関数でないとき |
| A08054 | `別のアプリで開く対象の参照が不正です` | プラグインの誤りを伝える文の括弧か「読めません」の後に入る理由。`openExternal` の参照が文字列でないとき |
| A08055 | `activate を書き出していません` | プラグインの誤りを伝える文の括弧か「読めません」の後に入る理由。プラグインが `activate` を書き出していないとき |

### フォント

対象のファイル：`src-tauri/src/font_output.rs`、`src-tauri/src/font_output/page_preview.rs`、`src-tauri/src/font_output/publish.rs`、`src-tauri/src/font_output/reasons.rs`、`src-tauri/src/font_output/sheet.rs`、`src-tauri/src/font_import.rs`、`src-tauri/src/variants.rs`、`src-tauri/src/cmap.rs`、`src-tauri/src/font_specimens.rs`、`app/font-batch-inspect.ts`、`app/font-batch-session.ts`、`app/fontpanel.ts`

この種類は、ビルドの前にフォントの許諾と中身を確かめて成果物を build フォルダに置くこと、「出力フォントを確認…」での版の選択と個別許可、ライブラリでのフォントと ZIP の取り込みを含む（[ADR 0168](adr/0168-import-font-batches-and-zip.md)、[ADR 0178](adr/0178-check-font-licenses-and-digests-before-output.md)、[ADR 0179](adr/0179-confirm-output-permission-for-one-font-edition.md)）。
ビルドのときの文は、ビルドの失敗の通知に「出力フォントを確認…」と「下部パネルを開く」のボタンとともに出る。「出力フォントを確認…」のときの文は、エラーの通知にそのまま出る。
フォントごとの文は、`<形式> のフォント「<パス>」（<役割>、フェイス <番号>）: ` を前に付けて出す。
取り込みの文は、ライブラリの「取り込めなかったファイルがあります。」の通知に、`<ファイル名>：` を前に付けて一行ずつ出る。ZIP の中のフォントの文は、`<ZIP の名前>：<フォントの名前>：` を前に付ける。
ktav が返した文（ktav の起動と出力の読み取りの文）は、種類「ライブラリ」の `src-tauri/src/ktav_library.rs` が作る。
ktav が使用を認めないときの文は、理由と次の一手を「<理由>。<次の一手>（<ktav の理由コードと英文>）」の形につないで出す。「出力フォントを確認…」の一覧も同じ理由と次の一手を使う（[ADR 0365](adr/0365-permit-fonts-after-reading-their-terms.md)）。
Golem を起動できないときは、種類「道具の実行ファイル」の「<プログラム> を動かせませんでした。…」の文を出す。
ビルドのログに書く個別許可の行は、エラーの文ではないので、`// ADR 0189: not an error text` の印を付けて比べる文から除く。

コードの種類：09。次の番号：111。廃止したコード：なし

| コード | 文 | 出すとき |
| --- | --- | --- |
| — | `<形式> のフォント「<パス>」（<役割>、フェイス <番号>）` | フォントごとの文の前に付く、対象のフォント |
| A09001 | `<パス> を読めませんでした。ファイルがあり、読む権限があるかを確かめてから、もう一度操作してください（<下層の文>）` | 出力に使うフォント、添付文書、manifest.toml、style.toml、個別許可のファイルを読めないとき |
| A09002 | `プロジェクトの中の相対パスではありません` | 前の文か記録の文の括弧に入る、パスがプロジェクトの外を指すこと |
| A09003 | `ファイルの名前がありません` | 前の文か記録の文の括弧に入る、パスにファイルの名前が無いこと |
| A09004 | `通常のファイルではありません` | 前の文か、成果物を置けない文の括弧に入る、ファイルでないこと |
| A09005 | `プロジェクト <パス> を開けませんでした。フォルダがあり、読む権限があるかを確かめてから、もう一度操作してください（<下層の文>）` | ビルド、「出力フォントを確認…」、個別許可の追加で、プロジェクトのフォルダを開けないとき |
| A09006 | `一時フォルダを作れませんでした。ディスクの空き容量を確かめてから、もう一度操作してください（<下層の文>）` | Golem の成果物を受ける一時フォルダを作れないとき |
| A09007 | `プレビューの出力を置くフォルダ <パス> を作れませんでした。書く権限と空き容量を確かめてから、もう一度更新してください（<下層の文>）` | ページ、本文、出力形式のプレビューの置き場を作れないとき（[ADR 0330](adr/0330-build-output-previews-in-a-folder-rust-chooses.md)、[ADR 0377](adr/0377-keep-previews-out-of-the-build-folder.md)） |
| A09110 | `名前付き PDF の名前に使えません：「<名前>」。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、名前付き PDF の名前でないものをプレビューの名前に渡したとき（[ADR 0377](adr/0377-keep-previews-out-of-the-build-folder.md)） |
| A09008 | `Golem の出力を読めませんでした。もう一度操作してください（<下層の文>）` | 動いている Golem の出力か終了を読めないとき |
| A09009 | `出力フォントの選択の記録 <パス> を読めませんでした。このファイルを消してから、「出力フォントを確認…」で版を選びなおしてください（<下層の文>）` | `.aleph/font-approvals.json` を読めないか、形が壊れているとき |
| A09010 | `同じファイルとフェイスの選択が二つ以上あります` | 前の文の括弧に入る、記録に同じフォントが重なっていること |
| A09011 | `フォントを確かめているあいだに <パス> が変更されたため、出力を止めました。もう一度ビルドしてください` | フォントを確かめているあいだに manifest.toml か style.toml が変わったとき |
| A09012 | `<パス> は UTF-8 でない文字を含むため、ktav に渡せません。ファイルかフォルダの名前を変えてから、もう一度操作してください` | プロジェクトかフォントのパスを ktav の引数にできないとき |
| A09013 | `<パス> の SHA-256 が、確かめたときと違います。元のファイルに戻すか、「出力フォントを確認…」で版を選びなおしてください` | 出力に使うフォントか添付文書の中身が、Golem が確かめたときから変わったとき |
| A09014 | `<パス> の SHA-256 が、ktav で確かめたときと違います。元のファイルに戻してから、もう一度ビルドしてください` | プロジェクトのライセンス文書で ktav が使用を認めたフォントについて、その文書の中身が ktav が確かめたときから変わったとき |
| A09015 | `Golem が知らせたフォントの用途を、Aleph が扱えません。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください` | Golem の計画のフォントの用途が、Aleph の知らないものか形式に合わないとき |
| A09016 | `ktav の用途ごとの許諾の結果を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の許諾の結果の形が合わないとき |
| A09017 | `ライセンスを自動では確かめられません` | 理由：ktav の `embedded_license_incomplete`、`embedded_license_unverified`、`license_document_unverified` などで、規約を読めば許可できるとき（[ADR 0365](adr/0365-permit-fonts-after-reading-their-terms.md)） |
| A09018 | `規約が、許可したときから変わりました` | 理由：`permission_terms_changed` |
| A09019 | `隣のライセンス文書が、この書体のものか確かめられません` | 理由：`license_document_not_specific` で、規約を読めば許可できるとき |
| A09020 | `このライセンスの条文を PDF への埋め込みにどう当てはめるか、確認が要ります` | 理由：`license_review_required` で、規約を読めば許可できるとき |
| — | `「出力フォントを確認…」で規約を読んで、この出力での使用を許可してください` | 次の一手：規約を読めば許可できるとき |
| A09021 | `フォントの設定が、この出力への埋め込みか同梱を禁じています` | 理由：`embedding_restricted` |
| A09022 | `フォントの設定が、使う文字だけの埋め込みを禁じています` | 理由：`embedding_no_subsetting` |
| A09023 | `フォントの設定が、輪郭の埋め込みを禁じています` | 理由：`embedding_bitmaps_only` |
| — | `別の書体に替えるか、この出力に使える版を配布元に求めてください` | 次の一手：上の三つの理由のとき |
| A09024 | `フォントの埋め込みの設定を読み取れません` | 理由：`embedding_unverified` |
| — | `配布元からフォントを入手しなおすか、別の書体に替えてください` | 次の一手：`embedding_unverified` |
| A09025 | `フォントの中のライセンスと、隣の文書のライセンスが食い違っています` | 理由：`license_conflict` |
| — | `配布元で正しいライセンス文書を確かめて、置き換えてください` | 次の一手：`license_conflict` |
| A09026 | `このライセンスのフォントを、この出力に使ってよいかの決まりがありません` | 理由：`license_review_required` で、許可の対象にならないとき |
| — | `別の書体に替えてください` | 次の一手：同上 |
| A09027 | `フォントのファイルが、確かめたときから変わりました` | 理由：`font_changed` |
| — | `元のファイルに戻すか、「許可の内容…」で前の許可を取り消してから、規約を読んで許可してください` | 次の一手：`font_changed` |
| A09028 | `フォントのファイルを読めません` | 理由：`font_unavailable`、`invalid_font` |
| — | `フォントのファイルを入れなおしてください` | 次の一手：`font_unavailable`、`invalid_font` |
| A09029 | `この書体を出力に使えるか確かめられません` | 理由：許可の対象にならず、ほかの理由コードか、ktav が答えなかったとき |
| — | `別の書体に替えてください。直らないときは、詳細の文を添えて https://github.com/tett23/aleph/issues に報告してください` | 次の一手：同上 |
| A09030 | `この Aleph が使っている ktav は、規約を読んで許可する操作に対応していません` | 一覧の理由：規約文を持つフォントを、`--reviewed-terms` の無い ktav が断ったとき |
| — | `Aleph を更新するか、設定の「Golem・shem・ktav・Sofel」で新しい ktav を選んでください` | 次の一手：同上 |
| — | `詳しくは「出力フォントを確認…」で確かめられます` | 許可の対象にならないフォントでビルドが止まったとき、次の一手の後に付く |
| A09031 | `規約の文書 <パス> が、確かめているあいだに変わりました。「出力フォントを確認…」をもう一度開いてください` | ktav が調べてから Aleph が読むまでに、規約の文書が変わったとき |
| A09032 | `ktav が確かめたフォントの SHA-256 が、出力に使うフォントと違います。「出力フォントを確認…」で版を選びなおしてください` | ktav が確かめたフォントが、出力に使うフォントと違うとき |
| A09033 | `ktav の個別許可の結果を確かめられませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の個別許可の結果が、フォントのパスか条件と合わないとき |
| A09034 | `出力に使うフォントの版が決まっていません。「出力フォントを確認…」で版を選んでください` | 個別許可が無く、出力に使う版を選んでおらず、ktav がプロジェクトのライセンス文書で認めたフォントでもないとき（[ADR 0320](adr/0320-accept-fonts-verified-by-project-license-documents.md)） |
| A09035 | `承認済みの共有フォント「<ID>」が見つかりません。共有ライブラリのフォルダ <パス> が使えません。ライブラリの「管理」でフォルダを選びなおしてください` | 共有ライブラリの設定先が存在しないかフォルダ以外を指し、承認済みの共有ライブラリのフォントを ktav が見つけられず、出力も認めないとき（[ADR 0329](adr/0329-build-with-project-fonts-when-the-shared-library-is-missing.md)） |
| A09036 | `ktav が、要る許諾や記載の条件を確かめられませんでした。「出力フォントを確認…」で別の版を選ぶか、個別許可を追加してください` | ktav の結果が、許諾か本文の記載を求めるか、確かめられないとき |
| A09037 | `ktav が求めるライセンス文書を、成果物に含められません。「出力フォントを確認…」で、ライセンス文書のそろった版を選んでください` | ktav が求めるライセンス文書が、Golem の計画の添付文書に無いとき |
| A09038 | `この Golem はフォントの検査に対応していません。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください` | Golem がフォントの計画を返さないか、計画の種類か版が合わないとき |
| A09039 | `フォント「<パス>」: <理由>。<次の一手>（<G08004 と fsType の値>）` | フォントの設定が埋め込みを禁じているので、Golem が計画の前に止まったとき。理由と次の一手は、`embedding_restricted`、`embedding_no_subsetting`、`embedding_bitmaps_only` の文である（[ADR 0365](adr/0365-permit-fonts-after-reading-their-terms.md)） |
| A09040 | `原稿か設定にエラーがあるので、出力に使うフォントを確かめられませんでした。「問題」のエラーを直してから、もう一度開いてください（<診断のまとめ>）` | 「出力フォントを確認…」で、Golem がほかのエラーで計画の前に止まったとき |
| A09041 | `Golem のフォントの計画を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください（<Golem の出力>）` | Golem が計画を返さずに、診断でない文を出して終わったとき |
| A09042 | `Golem が知らせた出力の形式が、指定した形式と合いません。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください` | Golem の計画の形式が、ビルドで指定した形式の外のとき |
| A09043 | `Golem のフォントの計画に <pdf:名前> がないため、この PDF のフォントを確かめられません。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください` | 求めた名前付き PDF が Golem の計画に無いとき（[ADR 0332](adr/0332-publish-named-pdfs-after-their-font-check.md)） |
| A09044 | `Golem が知らせたフォントの出力の形式が、計画の形式にありません。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください` | Golem の計画のフォントの形式が、計画の形式に無いとき |
| A09045 | `Golem のビルドに使えない引数です：「<引数>」。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、ビルドの設定に無い引数を渡したとき |
| A09046 | `フォントを確かめているあいだに、フォントか許諾のファイルが変更されました。もう一度組みなおしてください` | 「シート」のページに埋め込むフォントを確かめているあいだに、もとのファイルが変わったとき |
| A09047 | `Golem に許諾の結果を返す入力がもうありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 許諾の結果を、Golem に二度返そうとしたとき |
| A09048 | `Golem に許諾の結果を返せませんでした。もう一度操作してください（<下層の文>）` | Golem の入力に許諾の結果を書けないとき |
| A09049 | `Golem の診断を読む処理が止まりました。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | Golem の診断を読む処理が途中で止まったとき |
| A09050 | `SHA-256 が、版を選んだときと違います。元のファイルに戻すか、「出力フォントを確認…」で版を選びなおしてください` | フォントの中身が、版を選んだときから変わったとき |
| A09051 | `Golem からビルドの完了の知らせを読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください` | Golem のビルドの完了の知らせの形が合わないとき |
| A09052 | `Golem のビルドの完了の知らせが、確かめた計画と合いません。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください` | 完了の知らせの種類、版、計画の ID が、確かめた計画と違うとき |
| A09053 | `ビルドのあいだに出力フォントの選択が変更されたため、出力を止めました。もう一度ビルドしてください` | 成果物を置く前に、出力フォントの選択の記録が変わったとき |
| A09054 | `ビルドのあいだに個別許可が変更されたため、出力を止めました。もう一度ビルドしてください` | 成果物を置く前に、ktav の個別許可の結果が変わったとき |
| A09055 | `ビルドのあいだに個別許可のファイル <パス> が変更されたため、出力を止めました。もう一度ビルドしてください` | 成果物を置く前に、`.ktav/font-permissions.json` が変わったとき |
| A09056 | `ktav の個別許可の一覧を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください（<下層の文>）` | 「出力フォントを確認…」で、ktav の個別許可の一覧の形が合わないとき |
| A09057 | `ktav のフォントの一覧を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | 「出力フォントを確認…」で、ktav のフォントの一覧が配列でないとき |
| A09058 | `<パス> のフォントか出力の用途が、確かめたときから変わりました。「出力フォントを確認…」からもう一度個別許可を追加してください` | 個別許可を追加するフォントか用途が、Golem の計画に無いとき |
| A09059 | `許可の根拠が空です。規約から根拠にする文を選ぶか、補足を書いてください` | 個別許可の根拠が空のとき |
| A09060 | `選んだ添付文書が、出力の計画にありません。「出力フォントを確認…」からもう一度個別許可を追加してください` | 個別許可で選んだ添付文書が、Golem の計画に無いとき |
| A09061 | `取り消す個別許可の ID が空です。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、空の ID で個別許可を取り消そうとしたとき |
| A09062 | `<パス> のフォントか版の候補が、確かめたときから変わりました。「出力フォントを確認…」で版を選びなおしてください` | 選んだ版が、Golem の計画か ktav の候補と合わなくなったとき |
| A09063 | `<パス> の版を ktav で確かめられませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください（<下層の文>）` | 選んだ版の ktav の情報の形が合わないとき |
| A09064 | `出力フォントの選択を JSON にできません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。（<下層の文>）` | 選択の記録を書く前に、文字列にできないとき |
| A09065 | `プロジェクトのフォルダをロックできませんでした。もう一度操作してください（<下層の文>）` | 成果物か選択の記録を書く前に、プロジェクトのフォルダをロックできないとき |
| A09066 | `前の成果物の build フォルダを元に戻せませんでした。成果物を開いているほかのアプリを閉じてから、もう一度操作してください（<下層の文>）` | Windows で、途中で止まった差し替えが退けた前の成果物を、`build/` に戻せないとき（[ADR 0336](adr/0336-confine-os-differences-and-refuse-what-windows-cannot-keep.md)） |
| A09067 | `成果物 <パス> を build フォルダに置けませんでした。書く権限と空き容量を確かめてから、もう一度ビルドしてください（<下層の文>）` | 成果物を写せないか、build フォルダと入れ替えられないとき |
| A09068 | `Golem の成果物を一時フォルダから読めませんでした。もう一度ビルドしてください（<下層の文>）` | Golem が成果物を書いた一時フォルダを読めないとき |
| A09069 | `Golem の成果物 <パス> が、確かめた出力の形式と合いません。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください` | Golem の成果物が、build フォルダの外か、確かめた形式の外にあるとき |
| A09070 | `<パス> がフォルダでないため、その中に成果物を置けません。この項目を消すか名前を変えてから、もう一度ビルドしてください` | 前の `build/pdf-outputs` がフォルダでないとき（[ADR 0332](adr/0332-publish-named-pdfs-after-their-font-check.md)） |
| A09071 | `<パス> は通常のファイルでもフォルダでもないため、build フォルダに置けません。この項目を消してから、もう一度ビルドしてください` | 前の成果物か Golem の成果物に、シンボリックリンクなどがあるとき |
| A09072 | `Golem が成果物を作りませんでした。「下部パネルを開く」でビルドログを確かめてから、もう一度ビルドしてください` | Golem が成果物を知らせたのに、一時フォルダに build フォルダが無いとき |
| A09073 | `<パス> の中に一時フォルダを作れませんでした。書く権限と空き容量を確かめてから、もう一度ビルドしてください（<下層の文>）` | 成果物をまとめる一時フォルダを、プロジェクトか出力形式のプレビューの置き場に作れないとき |
| A09074 | `一時フォルダの名前を扱えません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。（<下層の文>）` | 作った一時フォルダの名前が、プロジェクトの中の名前にならないとき |
| A09075 | `前の成果物の build フォルダを読めませんでした。読む権限を確かめてから、もう一度ビルドしてください（<下層の文>）` | 前のビルドの build フォルダを読めないとき |
| A09076 | `Golem の成果物 <パス> が、完了の知らせにありません。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください` | 一時フォルダに、完了の知らせに無い成果物があるとき |
| A09077 | `Golem が完了を知らせた成果物 <パス> が見つかりません。「下部パネルを開く」でビルドログを確かめてから、もう一度ビルドしてください` | 完了の知らせにある成果物が、一時フォルダに無いとき |
| A09078 | `出力フォントの選択を <パス> に書けませんでした。書く権限と空き容量を確かめてから、もう一度版を選んでください（<下層の文>）` | 選択の記録を書けないとき |
| A09079 | `ファイルを読めませんでした。ファイルがあり、読む権限があるかを確かめてから、もう一度取り込んでください（<下層の文>）` | 取り込むファイルを読めないとき |
| A09080 | `ZIP が壊れているため、取り込めません。ZIP を作りなおすか、ダウンロードしなおしてから取り込んでください（<下層の文>）` | ZIP の形が壊れているとき |
| A09081 | `中央ディレクトリの終端がありません` | 前の文の括弧に入る、ZIP の終わりの記録が無いこと |
| A09082 | `中央ディレクトリの終端の長さが合いません` | 前の文の括弧に入る、ZIP の終わりの記録の長さが合わないこと |
| A09083 | `フォントを一時フォルダに書き出せませんでした。ディスクの空き容量を確かめてから、もう一度取り込んでください（<下層の文>）` | ktav に渡す前に、フォントを一時フォルダに書けないとき |
| A09084 | `フォントファイルか ZIP ではないため、取り込めません。拡張子が ttf、otf、ttc、otc、zip の通常のファイルを選んでください` | 取り込むものが、フォントファイルか ZIP の通常のファイルでないとき |
| A09085 | `ドロップするか「フォントや ZIP を選ぶ…」で選んだファイルではないため、取り込めません。ファイルをもう一度ドロップしてください` | 画面が渡したパスが、ドロップしたファイルに無いとき |
| A09086 | `ZIP の中に使えない名前の項目があるため、取り込めません。ZIP を展開して、フォントファイルを取り込んでください` | ZIP の項目の名前が、`..`、絶対パス、`\`、`:` を含むとき |
| A09087 | `ZIP の中に、通常のファイルでもフォルダでもない項目があるため、取り込めません。ZIP を展開して、フォントファイルを取り込んでください` | ZIP にシンボリックリンクなどがあるとき |
| A09088 | `取り込むファイルの名前がありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 確かめた後のパスに、ファイルの名前が無いとき |
| A09089 | `容量が上限の 512 MB を超えるため、取り込めません。512 MB 以下のフォントファイルか ZIP を選んでください` | フォントファイルの容量が上限を超えるとき |
| A09090 | `ZIP64 の ZIP は取り込めません。ZIP を展開して、フォントファイルを取り込んでください` | ZIP が ZIP64 の形のとき |
| A09091 | `ZIP の項目数が上限を超えるため、取り込めません。ZIP を展開して、フォントファイルを取り込んでください` | ZIP の項目が 2048 を超えるとき |
| A09092 | `ZIP の容量が上限の 512 MB を超えるため、取り込めません。ZIP を展開して、フォントファイルを取り込んでください` | ZIP の容量が上限を超えるとき |
| A09093 | `暗号化された ZIP は取り込めません。ZIP を展開して、フォントファイルを取り込んでください` | ZIP の項目が暗号化されているとき |
| A09094 | `ZIP の中に同じ名前の項目 <パス> が二つ以上あるため、取り込めません。ZIP を展開して、フォントファイルを取り込んでください` | ZIP の中で項目の名前が重なるとき |
| A09095 | `ZIP の中の ZIP は取り込めません。外の ZIP を展開して、中の ZIP を取り込んでください` | ZIP の中に ZIP があるとき |
| A09096 | `ZIP を展開したときの容量が上限の 512 MB を超えるため、取り込めません。ZIP を展開して、要るフォントファイルだけを取り込んでください` | ZIP の項目の容量の合計が上限を超えるとき |
| A09097 | `ZIP の中の <パス> の大きさが、ZIP の記録と合いません。ZIP を作りなおすか、ダウンロードしなおしてから取り込んでください` | ZIP の項目を展開した大きさが、記録と違うとき |
| A09098 | `ZIP に取り込めるフォントがありません。拡張子が ttf、otf、ttc、otc のフォントファイルを含む ZIP を選んでください` | ZIP にフォントファイルが無いとき |
| A09099 | `異体字は一字ずつ探します。本文で一字だけを選んでから、もう一度「異体字を探す」を選んでください` | 「異体字を探す」で、選んだ文字が一字でないとき |
| A09100 | `本文のフォント <パス> の文字の表を読めないため、異体字を探せません。プロジェクトの style.toml で本文のフォントを確かめてください（<理由>）` | 「異体字を探す」で、本文のフォントを読めないか、文字の表（cmap）を読めないとき |
| A09101 | `フォントに cmap がありません` | 前の文の括弧に入る、フォントに cmap の表が無いこと |
| A09102 | `フォントの cmap に Unicode の表がありません` | 前の文の括弧に入る、cmap に Unicode の部分表が無いこと |
| A09103 | `<パス> のフォントの見本の一覧を読めませんでした。プロジェクトの manifest.toml があるかを確かめてから、フォントのパネルを開きなおしてください（<下層の文>）` | フォントのパネルで、プロジェクトのフォントの見本の一覧を読めないとき |
| A09104 | `<軸の値> の字形を読み込めませんでした。軸の値を選びなおしてください（<理由>）` | 字形の画面で、選んだ軸の値の字形を ktav から得られないとき |
| A09105 | `まだ試し組みをしていないため、別名で保存しませんでした。試し組みで結果を確かめてから、もう一度保存してください` | 字形の画面の「別名で保存」で、試し組みをしていないとき |
| A09106 | `試し組みのあとに変更があるため、別名で保存しませんでした。もう一度試し組みで結果を確かめてから、保存してください` | 字形の画面の「別名で保存」で、試し組みの後に編集したとき |
| A09107 | `保存先のフォルダが空のため、別名で保存しませんでした。保存先フォルダの絶対パスを入力してください。` | 字形の画面の「別名で保存」で、保存先が空のとき |
| A09108 | `保存先のフォルダが絶対パスでないため、別名で保存しませんでした。保存先フォルダは絶対パスで指定してください（既存のフォルダは上書きしません）。` | 字形の画面の「別名で保存」で、保存先が絶対パスでないとき |
| A09109 | `プロジェクトのフォント一覧を読み込めませんでした。この画面を開きなおしてください` | フォントのパネルか「全フォント」の見本で、プロジェクトのフォントを探せないとき |

### 書き出し

対象のファイル：`src-tauri/src/chapter_export.rs`

この種類は、ツリーで選んだ gm の原稿を一つの gm に結合して書き出す「選択した原稿を書き出す」を含む（[ADR 0066](adr/0066-chapter-membership-and-export.md)）。
保存先を選ぶ Tauri のコマンド（`export_chapters`）は `src-tauri/src/lib.rs` にあり、文は `chapter_export.rs` の関数で作る。
この種類の文は、種類「ファイル」の「選択した原稿を書き出せませんでした。…」の文の括弧に入って、エラーの通知に出る。
読む範囲の外の原稿を選んだときは、種類「範囲の制限」の文を出す。
「zip で書き出す…」の文は、種類「ファイル」で見直した。
PDF と EPUB は Golem のビルドが書き出し、その文は種類「Golem と LSP」で見直した。
ツリーの PDF と EPUB を見る画面（`app/preview/pdf.ts`、`app/preview/epub.ts`、`src-tauri/src/epub.rs`）の文は、書き出しではないので、種類「PDF と EPUB の表示」で見直した。

コードの種類：10。次の番号：11。廃止したコード：なし

| コード | 文 | 出すとき |
| --- | --- | --- |
| A10001 | `書き出す原稿が選ばれていません。ツリーで gm の原稿を選んでから、「選択した原稿を書き出す」を選んでください` | 書き出す原稿が一つも渡らなかったとき |
| A10002 | `保存先 <パス> の名前が .gm で終わっていないため、書き出せません。名前の末尾に .gm を付けて、もう一度「選択した原稿を書き出す」を選んでください` | 保存パネルで選んだ名前の拡張子が gm でないとき |
| A10003 | `書き出しの保存先にフォルダがありません：<パス>。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 保存パネルの返したパスに親が無いとき |
| A10004 | `保存先のフォルダ <パス> を開けませんでした。フォルダがあるかを確かめてから、もう一度「選択した原稿を書き出す」を選んでください（<下層の文>）` | 保存先のフォルダの実際のパスを求められないとき |
| A10005 | `書き出しの保存先にファイルの名前がありません：<パス>。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 保存パネルの返したパスにファイルの名前が無いとき |
| A10006 | `保存先 <パス> はシンボリックリンクのため、書き出せません。ほかの名前を付けて、もう一度「選択した原稿を書き出す」を選んでください` | 保存先がシンボリックリンクのとき |
| A10007 | `<パス> は gm の原稿ではないため、書き出せません。gm の原稿だけを選んでから、もう一度「選択した原稿を書き出す」を選んでください` | 書き出す原稿に、拡張子が gm でないファイルがあるとき |
| A10008 | `<パス> を読めませんでした。ファイルがあり、読む権限があるかを確かめてから、もう一度「選択した原稿を書き出す」を選んでください（<下層の文>）` | 書き出す原稿を読めないとき |
| A10009 | `保存先 <パス> は書き出す原稿の一つのため、上書きできません。ほかの名前を付けて、もう一度「選択した原稿を書き出す」を選んでください` | 保存先が、書き出す原稿のどれかと同じファイルのとき（[ADR 0066](adr/0066-chapter-membership-and-export.md)） |
| A10010 | `<パス> に書けませんでした。保存先の書く権限と空き容量を確かめてから、もう一度「選択した原稿を書き出す」を選んでください（<下層の文>）` | 一時ファイルを作れないか、書けないか、保存先に置き換えられないとき |
### PDF と EPUB の表示

対象のファイル：`app/preview/pdf.ts`、`app/preview/epub.ts`、`src-tauri/src/epub.rs`、`src-tauri/src/pdf_open.rs`

この種類は、ファイルツリーの PDF を shem で描いて見る画面と、shem で描けない PDF を「既定の PDF アプリで開く」ボタンで開くこと（[ADR 0129](adr/0129-app-context-menus.md)）、ファイルツリーの EPUB を読み取り専用のタブで見る画面（[ADR 0249](adr/0249-epub-reader-checks.md)）を含む。
PDF を開く Tauri のコマンド（`open_pdf`）と EPUB の Tauri のコマンド（`epub_open`、`epub_update`、`epub_close`）は `src-tauri/src/lib.rs` にあり、文は `src-tauri/src/pdf_open.rs` と `src-tauri/src/epub.rs` の関数で作る。
PDF を開けない文は、メインのウィンドウではエラーの通知に、シートのウィンドウではウィンドウの上の帯に、そのまま出る。
EPUB の文は、EPUB のタブの上の行に出る。Rust の側が返す EPUB の文は、「EPUB を開けませんでした。…」か「EPUB の表示を変えられませんでした。…」の文の括弧に入る。次の表の「括弧に入る」は、この二つの文の括弧に入ることを表す。
読む範囲の外の PDF と EPUB を開こうとしたときは、種類「範囲の制限」の文を出す。
プロジェクトのページのプレビューで shem が描けなかったときの文は、種類「Golem と LSP」で見直した。
PDF の画面で shem が描けなかったときは、エラーの文を出さずに「既定の PDF アプリで開く」ボタンを出す。

コードの種類：11。次の番号：33。廃止したコード：なし

| コード | 文 | 出すとき |
| --- | --- | --- |
| A11001 | `<パス> が無いか通常のファイルでないため、既定の PDF アプリで開けません。ファイルツリーで PDF を選びなおしてから、もう一度「既定の PDF アプリで開く」を押してください` | 「既定の PDF アプリで開く」を押したときに、PDF が無いか、通常のファイルでないとき |
| A11002 | `絶対パスでない PDF を開こうとしました：<パス>。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 既定の PDF アプリで開く PDF のパスが、絶対パスでないとき |
| A11003 | `拡張子が pdf でないファイルを PDF として開こうとしました：<パス>。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 既定の PDF アプリで開くファイルの拡張子が pdf でないとき |
| A11004 | `既定の PDF アプリで <パス> を開けませんでした。Finder でこの PDF を開けるかを確かめてください（<下層の文>）` | macOS で `/usr/bin/open` が失敗を返したときと、Windows のシェルが開けなかったとき |
| A11005 | `PDF を開く /usr/bin/open を起動できませんでした。もう一度「既定の PDF アプリで開く」を押してください（<下層の文>）` | macOS で `/usr/bin/open` を起動できないとき |
| A11006 | `EPUB を開けませんでした。括弧の中の理由を確かめてから、ファイルツリーでもう一度開いてください（<理由>）` | EPUB のタブで EPUB を開けないとき |
| A11007 | `EPUB の表示を変えられませんでした。括弧の中の理由を確かめてから、もう一度操作してください（<理由>）` | EPUB のタブで、リンク、目次、章の移動、表示の設定を変えられないとき |
| A11008 | `EPUB の本文を隔離する iframe を作れません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 括弧に入る、本文を表示する iframe が sandbox に対応していないこと |
| A11009 | `拡張子が epub でないファイルを EPUB として開こうとしました：<パス>。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 括弧に入る、開くファイルの拡張子が epub でないこと |
| A11010 | `<パス> を読めませんでした。ファイルがあり、読む権限があるかを確かめてから、ファイルツリーでもう一度開いてください（<下層の文>）` | 括弧に入る、EPUB を読めないこと |
| A11011 | `<パス> は通常のファイルではないため、EPUB として開けません。ファイルツリーで EPUB のファイルを選んでください` | 括弧に入る、EPUB が通常のファイルでないこと |
| A11012 | `<パス> は <上限> バイトより大きいため、開けません。画像を減らすなどして EPUB を小さくしてから、もう一度開いてください` | 括弧に入る、EPUB が Megillah の読める大きさの上限を超えること |
| A11013 | `<パス> を EPUB として読めませんでした。EPUB の形が壊れていないかを確かめ、作りなおしてから、もう一度開いてください（<下層の文>）` | 括弧に入る、Megillah が EPUB を読めないこと |
| A11014 | `EPUB の章を表示できませんでした。EPUB の形が壊れていないかを確かめ、作りなおしてから、もう一度開いてください（<下層の文>）` | 括弧に入る、Megillah が章の表示の文書を作れないこと |
| A11015 | `リンク先 <リンク> を開けませんでした。EPUB の中のリンク先を確かめるか、目次から章を選んでください（<下層の文>）` | 括弧に入る、本文のリンクの先を開けないこと |
| A11016 | `目次の項目の先を開けませんでした。EPUB の目次のリンク先を確かめるか、ほかの項目を選んでください（<下層の文>）` | 括弧に入る、目次の項目の先を開けないこと |
| A11017 | `隣の章を開けませんでした。目次から章を選んでください（<下層の文>）` | 括弧に入る、「前の章」「次の章」で章を開けないこと |
| A11018 | `目次の <番号> 番目の項目がありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 括弧に入る、画面が送った目次の番号に項目が無いこと |
| A11019 | `章の移動方向 <数> が -1 でも 1 でもありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 括弧に入る、画面が送った章の移動の向きが正しくないこと |
| A11020 | `この EPUB のタブは閉じています。ファイルツリーで EPUB をもう一度開いてください` | 括弧に入る、操作した EPUB のタブがもう無いこと |
| A11021 | `EPUB の表示の状態をロックできません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 括弧に入る、EPUB の表示の状態のロックが壊れていること |
| A11022 | `EPUB の表示の番号が上限に達しました。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 括弧に入る、EPUB のタブの番号を使い切ったこと |
| A11023 | `メインのウィンドウでないウィンドウ <ラベル> から EPUB を開こうとしました。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 括弧に入る、メインのウィンドウでないウィンドウから EPUB のコマンドを呼んだこと |
| A11024 | `EPUB を開いているあいだにウィンドウが閉じられました。ウィンドウを開きなおしてから、もう一度 EPUB を開いてください` | 括弧に入る、EPUB を開いているあいだにメインのウィンドウが閉じたこと |
| A11025 | `shem が理由を出さずに終わったため、PDF を描けませんでした。設定の「Golem・shem・ktav・Sofel」で、shem の行の「再読み込み」を押してください` | プロジェクトのページのプレビューで、shem が何も出力せずに失敗したとき。種類「Golem と LSP」の文の括弧に入る |
| A11026 | `PDF を描きなおせなかったため、前に描いたページを出しています。ファイルツリーでもう一度開くか、「既定の PDF アプリで開く」を押してください` | PDF の画面で、前に描いたページを残したまま、描きなおしに失敗したとき。ページの表示の操作の横に出す |
| A11027 | `表紙とカバーの仕上がりの画像を読めませんでした。PDF を開きなおしてください` | 表紙とカバーの仕上がりの画像を読めないとき |
| A11028 | `このページの本文を読み取れません。ほかのページを選ぶか、「既定の PDF アプリで開く」を押してください（<理由>）` | PDF の画面の本文の表示で、ページの本文を取り出せないとき |
| A11029 | `shem で描けない PDF です。「既定の PDF アプリで開く」を押してください` | PDF の画面で、shem が PDF を描けず、前に描いたページも無いとき |
| A11030 | `抽出に失敗しました` | 「このページの本文を読み取れません」の文の括弧に入る理由。shem が失敗したとき |
| A11031 | `テキストがありません` | 「このページの本文を読み取れません」の文の括弧に入る理由。ページに文字が無いとき |
| A11032 | `出力の上限を超えました` | 「このページの本文を読み取れません」の文の括弧に入る理由。ページの文が長すぎるとき |

### 合成フォントと見本

対象のファイル：`src-tauri/src/ktav_compose.rs`、`src-tauri/src/sofel_specimen.rs`、`app/font-specimen-canvas.ts`、`app/variants-panel.ts`、`app/library-ktav-emoji-preview.ts`

この種類は、ライブラリの「合成フォント」で ktav が合成フォントを作ることと絵文字の書体を探して見本を描くこと、共有アセットの合成フォントのレシピを読むこと、Sofel でフォント見本と異体字の見本を描くことを含む（[ADR 0155](adr/0155-compose-fonts-from-the-library.md)、[ADR 0158](adr/0158-inspect-composite-font-recipes.md)、[ADR 0159](adr/0159-render-font-specimens-with-sofel.md)、[ADR 0192](adr/0192-find-variant-characters.md)、[ADR 0198](adr/0198-list-font-features-and-axes-with-ktav-inspect.md)、[ADR 0268](adr/0268-preview-local-emoji-separately-from-composition.md)）。
Tauri のコマンド（`library_ktav_compose`、`library_ktav_emoji_search`、`library_ktav_emoji_render`、`library_ktav_recipe`、`render_font_specimen`、`render_variant_specimens`）は `src-tauri/src/lib.rs` にあり、文は `ktav_compose.rs` と `sofel_specimen.rs` の関数で作る。
文の出る場所は次のとおりである。

- 合成フォントを作るときの文は、「合成フォント」の下の行に、種類「ライブラリ」の「合成フォントを作成できませんでした。…」の文の括弧に入って出る。画面の側の確かめの文（種類「ライブラリ」）は、同じ行に `入力を確認してください：` を前に付けて出る。
- 書体を探すときの文は、各行の下に、種類「ライブラリ」の「書体を検索できませんでした。…」の文の括弧に入って出る。
- 「この Mac でプレビュー」で書体を探すときと絵文字の見本を描くときの文は、その下の行にそのまま出る。
- レシピの文は、共有アセットの「レシピ」の中に、種類「ライブラリ」の「レシピを読み込めませんでした。…」の文の括弧に入って出る。
- フォント見本の文は、見本の下の行に「フォント見本を描けませんでした。…」の文の括弧に入って出る。異体字の見本の文は、エラーの通知に「異体字の見本を描けなかったため、…」の文の括弧に入って出る。Sofel を動かして一つの行を描くときの文（Sofel の起動、出力の読み取り、1 行の画像の大きさ、Sofel の失敗の文）は、`見本の <行> 行目：` を前に付ける。

Rust の側は、画面の側の確かめ（種類「ライブラリ」の「<役割>のフォントが選ばれていません。…」など）を通った合成設定を、もう一度確かめる。
ktav の起動と出力の読み取りの文と、共有ライブラリのフォルダを開けないときや `fonts/composites` を作れないときの文は、種類「ライブラリ」の `src-tauri/src/ktav_library.rs` が作る。
Sofel の場所を決められないときは、種類「道具の実行ファイル」の文を出す。読む範囲の外のフォントは、種類「範囲の制限」の文を出す。

コードの種類：12。次の番号：70。廃止したコード：なし

| コード | 文 | 出すとき |
| --- | --- | --- |
| A12001 | `合成設定に、フォントが選ばれていない行があります。すべての文字種の行でフォントを選んでください` | 合成設定に、フォントの ID が空か空白だけか、制御文字を含む行があるとき |
| A12002 | `合成設定のサイズか比率が正の数値ではないか、ベースラインが数値ではありません。サイズと比率には正の数値を、ベースラインには数値を入力してください` | 合成設定に、サイズか比率が正の有限の数でないか、ベースラインが有限の数でない行があるとき |
| A12003 | `合成設定に「中央を基準に伸縮」を使えない行があります。中央を基準に伸縮できるのは、かなと特例文字でベースラインが 0 のときだけです。ベースラインを 0 にするか、「中央を基準に伸縮」を外してください` | 合成設定で、かなと特例文字のほかの行か、ベースラインが 0 でない行が「中央を基準に伸縮」を選んでいるとき |
| A12004 | `合成設定に、対象文字が空の特例文字があります。特例文字の「対象文字」を入力してください` | 合成設定に、対象文字が空の特例文字があるとき |
| A12005 | `合成設定の可変軸タグが空か、制御文字を含んでいます。正しい軸タグを入力してください` | 合成設定の可変軸タグが空か、制御文字を含むとき（[ADR 0295](adr/0295-follow-ktav-virtual-composite-and-axes.md)） |
| A12006 | `合成設定の可変軸の値が数値ではありません。有限の数値を入力してください` | 合成設定の可変軸の値が有限の数値でないとき（[ADR 0295](adr/0295-follow-ktav-virtual-composite-and-axes.md)） |
| A12007 | `合成設定の文字種の行に特例文字が入っています。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、文字種の行に特例文字を付けて渡したとき |
| A12008 | `ファミリー名が空か、ピリオドで始まるか、スラッシュ、バックスラッシュ、制御文字を含むため、合成フォントのフォルダを作れません。ほかのファミリー名を入力してください` | ファミリー名を一つのフォルダの名前にできないとき |
| A12009 | `選んだ絵文字の書体は、単色のアウトラインを持たないか、ktav が合成を許していないため、合成に使えません。「絵文字」の「合成用の単色書体」で、ほかの書体を選んでください` | 絵文字の行で選んだ書体を、合成に使えないとき（[ADR 0268](adr/0268-preview-local-emoji-separately-from-composition.md)） |
| A12010 | `共有ライブラリに同じ名前の合成フォント <パス> があります。ファミリー名を変えてから、もう一度「共有ライブラリに作成」を押してください` | 同じファミリー名の合成フォントが共有ライブラリにあるとき |
| A12011 | `Mac の時計の時刻を読めませんでした。システム設定で日付と時刻を確かめてから、もう一度「共有ライブラリに作成」を押してください（<下層の文>）` | 作業フォルダの名前に使う時刻を読めないとき |
| A12012 | `ktav の作業フォルダ <パス> がすでにあります。その項目を消してから、もう一度「共有ライブラリに作成」を押してください` | ktav が合成フォントを作る作業フォルダが、すでにあるとき |
| A12013 | `合成設定のファイル <パス> を書けませんでした。共有ライブラリのフォルダに書く権限と空き容量を確かめてから、もう一度「共有ライブラリに作成」を押してください（<下層の文>）` | ktav に渡す合成設定のファイルを作れないか、書けないとき |
| A12014 | `合成設定を TOML にできませんでした。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。（<下層の文>）` | ktav に渡す合成設定を TOML にできないとき |
| A12015 | `合成設定を JSON にできませんでした。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。（<下層の文>）` | ktav の出典情報と比べる合成設定を JSON にできないとき |
| A12016 | `<パス> は UTF-8 でない文字を含むため、ktav に渡せません。ファイルかフォルダの名前を変えてから、もう一度操作してください` | 共有ライブラリの中の合成設定のファイルか生成先のパスを ktav の引数にできないとき。共有ライブラリのフォルダの名前を変えれば直る |
| A12017 | `絵文字の見本を描く一時ファイル <パス> のパスが UTF-8 ではありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | Aleph が作った一時フォルダの中の見本のパスを ktav の引数にできないとき |
| A12018 | `ktav が作った <パス> を読めませんでした。もう一度「共有ライブラリに作成」を押してください（<下層の文>）` | ktav が作った生成先、合成フォント、出典情報、ライセンス文書のフォルダを開けないか、読めないとき |
| A12019 | `ktav が作った <パス> が通常のファイルではありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav が作った合成フォントか出典情報が、通常のファイルでないとき |
| A12020 | `ktav の結果にフォントのパスがありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の合成の結果に、合成フォントのパスが無いとき |
| A12021 | `ktav が合成フォントを、指定した生成先の外に置きました。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の返した合成フォントのパスが、生成先の `font.ttf` でも `font.otf` でもないとき |
| A12022 | `ktav の結果が実体合成フォントではありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | 実体合成の結果の `kind` が `"materialized"` 以外のとき（[ADR 0295](adr/0295-follow-ktav-virtual-composite-and-axes.md)） |
| A12023 | `ktav の結果が仮想合成フォントではありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | 仮想合成の結果の `kind` が `"virtual"` でないとき（[ADR 0295](adr/0295-follow-ktav-virtual-composite-and-axes.md)） |
| A12024 | `ktav の結果に仮想合成設定ファイルのパスがありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | 仮想合成の結果に、`virtual_config` が無いとき（[ADR 0295](adr/0295-follow-ktav-virtual-composite-and-axes.md)） |
| A12025 | `ktav が仮想合成設定ファイルを、指定した生成先の外に置きました。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の返した `virtual_config` が、生成先の `virtual-composite.toml` でないとき（[ADR 0295](adr/0295-follow-ktav-virtual-composite-and-axes.md)） |
| A12026 | `仮想合成の生成先に実体フォント <ファイル名> が作られました。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | 仮想合成の生成先に `font.ttf` または `font.otf` が存在するとき（[ADR 0295](adr/0295-follow-ktav-virtual-composite-and-axes.md)） |
| A12027 | `設定した ktav は仮想合成や可変軸の指定に対応していません。設定の「Golem・shem・ktav・Sofel」で、新しい版の ktav を選んでください（<下層の文>）` | 古い `ktav` が `--virtual` または `axes` を未対応として拒否したとき（[ADR 0295](adr/0295-follow-ktav-virtual-composite-and-axes.md)） |
| A12028 | `ktav の結果に出典情報のパスがありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の合成の結果に、出典情報のパスが無いとき |
| A12029 | `ktav が出典情報を、指定した生成先の外に置きました。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | ktav の返した出典情報のパスが、生成先の `composition.json` でないとき |
| A12030 | `ktav が作ったライセンス文書のフォルダが空か、通常のファイルでない項目を含んでいます。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | 生成先の `notices` が空か、通常のファイルでない項目を含むとき |
| A12031 | `ktav の出典情報 <パス> を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください（<下層の文>）` | ktav が作った出典情報が JSON として読めないとき |
| A12032 | `ktav の出典情報が、渡した合成設定と違います。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | 出典情報の合成設定が渡したものと違うか、出典情報にフォントの確かめの結果が無いとき |
| A12033 | `ktav の出典情報にライセンス文書がありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | 出典情報にライセンス文書の一覧が無いか、一覧が空のとき |
| A12034 | `ktav の出典情報のライセンス文書のパスを読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | 出典情報のライセンス文書のパスが文字列でないか、`notices` の直下を指さないとき |
| A12035 | `ktav の出典情報が挙げたライセンス文書 <パス> がありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | 出典情報が挙げたライセンス文書が、通常のファイルとして無いとき |
| A12036 | `合成フォントを <パス> に置けませんでした。共有ライブラリのフォルダに書く権限を確かめてから、もう一度「共有ライブラリに作成」を押してください（<下層の文>）` | 作った合成フォントを `fonts/composites` に移せないとき |
| A12037 | `ktav の検査結果が、選んだ書体の一つのフェイスではありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | 絵文字の書体の検査の結果の書体が選んだものと違うか、フェイスがちょうど一つでないとき |
| A12038 | `設定した ktav は絵文字の書体を検査できません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | 絵文字の書体の検査の結果に、絵文字の情報が無いとき |
| A12039 | `ktav の絵文字の検索結果を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください` | 絵文字の書体の検索の結果に、書体の一覧が無いとき |
| A12040 | `この書体の絵文字の見本は、この Mac では描けません。「書体」でほかの書体を選んでください` | 「この Mac でプレビュー」で選んだ書体を、Core Text で描けないとき |
| A12041 | `絵文字の見本を描く一時フォルダを作れませんでした。ディスクの空き容量を確かめてから、もう一度「描画」を押してください（<下層の文>）` | 絵文字の見本を受ける一時フォルダを作れないとき |
| A12042 | `ktav が描いた絵文字の見本 <パス> を読めませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください（<下層の文>）` | ktav が描いた絵文字の見本の画像を読めないとき |
| A12043 | `共有ライブラリの合成フォントでない <パス> のレシピを読もうとしました。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、`fonts/composites/<ファミリー名>/font.ttf`、`font.otf`、または `virtual-composite.toml` でないフォントのレシピを求めたとき |
| A12044 | `合成フォント <パス> を読めませんでした。フォルダがあるかを確かめてから、レシピを開きなおしてください（<下層の文>）` | レシピを読む合成フォントのフォルダを開けないか、フォントの種類を読めないとき |
| A12045 | `合成フォント <パス> が通常のファイルではありません。合成フォントを作りなおしてください` | レシピを読む合成フォントが、通常のファイルでないとき |
| A12046 | `合成フォントの出典情報 <パス> を読めませんでした。合成フォントを作りなおしてください（<下層の文>）` | 合成フォントの `composition.json` を開けないか、読めないとき |
| A12047 | `合成フォントの出典情報 <パス> が通常のファイルではありません。合成フォントを作りなおしてください` | 合成フォントの `composition.json` が、通常のファイルでないとき |
| A12048 | `合成フォントの出典情報 <パス> からレシピを読み取れませんでした。合成フォントを作りなおしてください（<下層の文>）` | 合成フォントの `composition.json` から合成設定を読み取れないとき |
| A12049 | `Sofel に渡す OpenType の機能の指定の形が違います。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、一つから四つの印字できる文字の並びでない機能のタグを渡したとき（[ADR 0198](adr/0198-list-font-features-and-axes-with-ktav-inspect.md)） |
| A12050 | `Sofel に渡す可変軸の指定の形が違います。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、`<タグ>=<数>` の形でない可変軸の座標を渡したとき（[ADR 0198](adr/0198-list-font-features-and-axes-with-ktav-inspect.md)） |
| A12051 | `<パス> は Sofel で見本を描けるフォントファイルではありません。拡張子が ttf、otf、ttc、otc、woff、woff2 のフォントを選んでください` | 見本を描くフォントの拡張子が、Sofel の扱うものでないとき |
| A12052 | `フォント <パス> を読めませんでした。ファイルがあるかを確かめてから、フォントを選びなおしてください（<下層の文>）` | 見本を描くフォントの情報を読めないとき |
| A12053 | `フォント <パス> が通常のファイルではありません。フォントを選びなおしてください` | 見本を描くフォントが、通常のファイルでないとき |
| A12054 | `見本文字列が長すぎるため、見本を描けません。見本文字列を UTF-8 で <上限のバイト数> バイト、<上限の行数> 行までに縮めてください` | 見本文字列が 4096 バイトか 32 行を超えるとき（[ADR 0159](adr/0159-render-font-specimens-with-sofel.md)） |
| A12055 | `見本文字列がヌル文字を含むため、見本を描けません。見本文字列からヌル文字を消してください` | 見本文字列がヌル文字を含むとき |
| A12056 | `見本の文字サイズ <数> ppem が 1〜<上限> ppem の外です。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が、1 から 128 の外の文字サイズを渡したとき |
| — | `見本の <行> 行目：<文>` | Sofel を動かして見本の一つの行を描けなかったときに、その文の前に付く。付く文は、Sofel の起動、出力の読み取り、1 行の画像の大きさ、Sofel の失敗の文である |
| A12057 | `Sofel が描いた見本全体の画像が <上限のバイト数> バイトを超えました。見本文字列の行を減らしてください` | 見本のすべての行の画像の大きさが、12 MiB を超えたとき |
| A12058 | `Sofel が描いた見本の 1 行の画像が <上限のバイト数> バイトを超えました。見本文字列の行を短くしてください` | 見本の一つの行の画像の大きさが、4 MiB を超えたとき |
| A12059 | `Sofel が描いた見本を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、Sofel を新しい版にしてください` | Sofel の出力が、正しい P5 の画像でないとき |
| A12060 | `Sofel <パス> を起動できませんでした。設定の「Golem・shem・ktav・Sofel」で、Sofel のバイナリを選びなおしてください（<下層の文>）` | Sofel を起動できないとき |
| A12061 | `Sofel の出力を読めませんでした。フォントを選びなおしてください（<下層の文>）` | 動いている Sofel の出力か終了を読めないとき |
| A12062 | `Sofel が見本を描けませんでした。括弧の中の Sofel の理由を確かめてから、フォントか見本文字列を変えてください（<下層の文>）` | Sofel が失敗して終わり、理由を返したとき。Sofel の文を下層の文として添える |
| A12063 | `Sofel が <終了の状態> で止まりましたが、理由を返しませんでした。設定の「Golem・shem・ktav・Sofel」で、Sofel を新しい版にしてください` | Sofel が失敗して終わり、理由を返さなかったとき |
| A12064 | `確かめ済みの見本の P5 のヘッダーを読めませんでした。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | Rust の側で確かめた見本の画像の、P5 のヘッダーを画面の側で読めないとき |
| A12065 | `確かめ済みの見本の P5 の画素数が合いませんでした。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | Rust の側で確かめた見本の画像の画素数が、画面の側でヘッダーと合わないとき |
| A12066 | `見本を描く Canvas を使えませんでした。ウィンドウを開きなおしてください` | 見本を描く Canvas の 2D の描画先を得られないとき |
| A12067 | `フォント見本を描けませんでした。括弧の中の理由を確かめて、その文の次の一手に従ってください（<文>）` | ライブラリとフォントのパネルで、フォント見本を描けないとき。括弧に、この種類の文が入る |
| A12068 | `異体字の見本を描けなかったため、候補を画面のフォントで表示しています。括弧の中の理由を確かめて、その文の次の一手に従ってください（<文>）` | 異体字のパネルで、候補の見本を描けないとき。候補は画面のフォントの文字で出す |
| A12069 | `本文が変わったので、異体字を差し込めませんでした。字を選びなおしてから、もう一度「異体字を探す」を選んでください` | 異体字の候補を選ぶ前に、選んでいた字か本文が変わったとき |

### 辞書

対象のファイル：`src-tauri/src/dictionary.rs`、`app/dictionary.ts`

この種類は、選んだ語を同梱辞書、辞書 by 物書堂、OS の辞書で引くことを含む（[ADR 0256](adr/0256-selection-dictionary.md)）。
Rust の側の文は、短い理由である。
同梱辞書を読み込めない理由は、辞書のパネルの「同梱辞書を読み込めませんでした。…」の括弧に入る。
引けなかった理由は、「辞書を引けませんでした。…」の括弧に入り、この文はトーストに出る。
外部の辞書を使えない理由は、「辞書を引く」のメニューの使えない項目に添えて出る。

コードの種類：13。次の番号：22。廃止したコード：なし

| コード | 文 | 出すとき |
| --- | --- | --- |
| A13001 | `同梱辞書を読み込めませんでした。Aleph を入れなおしてください（<理由>）` | 同梱辞書の登録か索引を読み込めないとき。辞書のパネルに出る |
| A13002 | `辞書を引けませんでした。もう一度「辞書を引く」から選んでください（<理由>）` | 同梱辞書か外部の辞書で引けなかったとき |
| A13003 | `dictionary.toml に <項目> がありません` | 括弧に入る、同梱辞書の登録に必要な項目が無いこと |
| A13004 | `<フォルダ>: dictionary.toml を読めません: <下層の文>` | 括弧に入る、同梱辞書の登録を読めないか、TOML として読めないこと |
| A13005 | `<フォルダ>: 言語タグ <言語タグ> は BCP 47 の形ではありません` | 括弧に入る、同梱辞書の言語タグが BCP 47 の形でないこと |
| A13006 | `<フォルダ>: 照合規則 <照合規則> を扱えません` | 括弧に入る、同梱辞書の照合規則を Aleph が知らないこと |
| A13007 | `<フォルダ>: ライセンスのファイル名 <ファイル名> は使えません` | 括弧に入る、ライセンスのファイル名が辞書のフォルダの外を指すこと |
| A13008 | `<フォルダ>: ライセンスの全文がないので、この辞書は使いません` | 括弧に入る、ライセンスの全文が無いこと |
| A13009 | `<フォルダ>: 索引を読めません: <下層の文>` | 括弧に入る、索引のファイルを読めないこと |
| A13010 | `<フォルダ>: 索引の SHA-256 が dictionary.toml と違います` | 括弧に入る、索引が登録と違うこと |
| A13011 | `索引の <番号> 行目を読めません` | 括弧に入る、索引の行の形が正しくないこと |
| A13012 | `辞書の索引を読めません: <下層の文>` | 括弧に入る、引くときに索引のファイルを読めないこと |
| A13013 | `引く語がありません` | 括弧に入る、選んだ範囲が空白だけであること。画面の側が先に「語を選んでください」と知らせるので、ふつうは届かない |
| A13014 | `同梱辞書が見つかりません` | 括弧に入る、同梱辞書が一つも登録されていないこと |
| A13015 | `辞書 by 物書堂が見つからないので渡せません` | 辞書 by 物書堂が入っていないこと。メニューの項目に添えるか、括弧に入る |
| A13016 | `この OS では標準の辞書を呼べません` | macOS のほかで、OS の辞書を使えないこと。メニューの項目に添えるか、括弧に入る |
| A13017 | `辞書を表示するウィンドウがありません` | OS の辞書を出すウィンドウが無いこと。メニューの項目に添えるか、括弧に入る |
| A13018 | `辞書を表示するウィンドウに中身がありません` | 括弧に入る、OS の辞書を出すウィンドウに表示の領域が無いこと |
| A13019 | `辞書 by 物書堂の URL を作れません` | 括弧に入る、選んだ語から辞書 by 物書堂を開く URL を作れないこと |
| A13020 | `辞書 by 物書堂が起動したかを確かめられませんでした` | 括弧に入る、辞書 by 物書堂が 10 秒のうちに起動を知らせなかったこと |
| A13021 | `辞書 by 物書堂を起動できませんでした（<下層の文>）` | 括弧に入る、macOS が辞書 by 物書堂を起動しなかったこと |

### Markdown から gm への変換

対象のファイル：`src-tauri/src/mdconvert.rs`、`src-tauri/src/mdconvert/latex.rs`、`src-tauri/src/mdconvert/manifest.rs`、`src-tauri/src/mdconvert/again.rs`、`src-tauri/src/mdconvert/record.rs`、`app/mdconvert.ts`、`app/import-run.ts`、`app/theorem-style.ts`、`app/reimport-notice.ts`

この種類は、「原稿に変換」で `.md`（GFM / Zenn）と `.tex`（LaTeX / TikZ）を `golem import` で `.gm` に変換し、必要なら作った章を `manifest.toml` の `chapters` に足すことと、ツリーで章を `chapters` に足すことを含む（[ADR 0016](adr/0016-markdown-to-gm.md)、[ADR 0061](adr/0061-valid-golem-from-markdown.md)、[ADR 0065](adr/0065-tree-create-and-convert.md)）。
Rust の側の文は短い理由で、「原稿に変換できませんでした。…」の括弧に入る。
ツリーで章を足せなかったときは、Rust の側の理由を、種類「ファイル」の「manifest.toml の章の一覧を更新できませんでした。…」の括弧に入れる。
読む範囲の外のファイルを渡されたときは、種類「範囲の制限」の文を出す。

コードの種類：14。次の番号：47。廃止したコード：なし

| コード | 文 | 出すとき |
| --- | --- | --- |
| A14001 | `原稿に変換できませんでした。括弧の中の理由を確かめてから、もう一度「原稿に変換」を選んでください（<理由>）` | 「原稿に変換」が失敗したとき |
| A14002 | `不正なファイルのパスです：<パス>` | 括弧に入る、パスに `..` が含まれること |
| A14003 | `ファイルのパスを確かめられません：<パス>` | 括弧に入る、パスの実体を UTF-8 のパスとして確かめられないこと |
| A14004 | `登録済みのワークスペースの外です：<パス>` | 括弧に入る、ファイルが登録したワークスペースの外にあること |
| A14005 | `<パス> が見つかりません` | 括弧に入る、変換元か `manifest.toml` が無いこと |
| A14006 | `プロジェクトの外です：<パス>` | 括弧に入る、変換先か章がプロジェクトの外にあること |
| A14007 | `<形式> 形式は .<拡張子> ファイルにだけ使えます：<パス>` | 括弧に入る、選んだ形式と変換元の拡張子が合わないこと |
| A14008 | `原稿ファイルが見つかりません：<パス>` | 括弧に入る、変換元が通常のファイルとして無いこと |
| A14009 | `golem import に対応した Golem が見つかりません。以前の変換器には切り替えません：<理由>` | 括弧に入る、Golem が見つからないこと |
| A14010 | `golem import に対応した Golem を起動できませんでした。以前の変換器には切り替えません：<理由>` | 括弧に入る、Golem を起動できないこと |
| A14011 | `この Golem は golem import（<形式> 変換）に対応していません。新しい版に更新してください。以前の変換器には切り替えません：<理由>` | 括弧に入る、同梱や設定の Golem が `golem import` に未対応なこと |
| A14012 | `golem import に失敗しました（<形式>）：<理由>` | 括弧に入る、`golem import` が 0 以外で終了したこと |
| A14013 | `プロジェクトが変わりました：<パス>` | 括弧に入る、確かめた後に変換元のプロジェクトが変わったこと |
| A14014 | `書き戻しを確かめられませんでした：<パスの一覧>` | 括弧に入る、書き込みに失敗し、書き戻したかを確かめられないファイルがあること |
| A14015 | `変換元の原稿、変換先、または manifest.toml が変わりました。もう一度「原稿に変換」から確認してください` | 括弧に入る、プレビュー後に変換元・変換先・`manifest.toml` が変わったこと |
| A14016 | `<原稿> を取り込みなおす前に戻せませんでした。原稿と取り込みの記録は変えていません（<理由>）` | 取り込みなおしの通知の「元に戻す」で、原稿か記録がその後に変わっていたか、原稿に未保存の直しがあったとき |
| A14017 | `原稿に未保存の直しがあります` | 括弧に入る、「元に戻す」を押したときに、原稿に未保存の直しがあること |
| A14018 | `日本語の変換を確定してからやりなおしてください` | 括弧に入る、取り込みなおす原稿で日本語の変換の途中であること |
| A14019 | `選んでいるあいだに <原稿> が直されました。もう一度「原稿に変換」から確認してください` | 括弧に入る、取り込みなおしの画面を出しているあいだに、原稿に未保存の直しが入ったこと |
| A14020 | `Markdown、原稿、取り込みの記録、または manifest.toml が変わりました。もう一度「原稿に変換」から確認してください` | 括弧に入る、取り込みなおしの画面を出した後に、どれかが変わったこと |
| A14021 | `選んでいない所が <数> か所あります` | 括弧に入る、全部を選ばずに保存しようとしたこと。画面の側がボタンを止めるので、ふつうは届かない |
| A14022 | `<パス> に、Git の競合が残っています。先に競合を直してください` | 括弧に入る、Markdown か原稿に、決まっていない Git の競合があること |
| A14023 | `取り込みの記録が、新しい Aleph の形（版 <版>）で書かれています。新しい Aleph で開いてください` | 括弧に入る、記録の `version` を知らないこと |
| A14024 | `取り込みの記録を読めません（<理由>）` | 元が分からない原稿の画面に出す、記録を JSON として読めないこと |
| A14025 | `取り込みの記録の版が正しくありません` | 元が分からない原稿の画面に出す、記録の `version` が 1 より小さいこと |
| A14026 | `取り込みの記録の中身が、書いたときと違います` | 元が分からない原稿の画面に出す、記録の `sha256` が合わないこと |
| A14027 | `前に取り込んだ Markdown を、もう一度変換できませんでした：<理由>` | 元が分からない原稿の画面に出す、記録の Markdown を今の Golem で変換できないこと |
| A14028 | `取り込みの記録がありません` | 元が分からない原稿の画面に出す、変換先を決めた後に記録が無くなったこと |
| A14029 | `取り込み先の原稿ではありません：<パス>` | 括弧に入る、取り込み先がワークスペースの中の `.gm` でないこと |
| A14030 | `取り込みの記録の場所を決められません：<パス>` | 括弧に入る、原稿のパスから記録の名前を作れないこと |
| A14031 | `取り込みの記録に書けない場所です：<パス>` | 括弧に入る、記録を置くルートから Markdown への相対パスを作れないこと |
| A14032 | `Markdown のほかは取り込みなおせません` | 括弧に入る、`.tex` の形式で取り込みなおそうとしたこと。ふつうは届かない |
| A14033 | `変換先を上書きするには確認が必要です` | 括弧に入る、上書きを確かめずに変換先を書こうとしたこと |
| A14034 | `gm の章が見つかりません：<パス>` | 括弧に入る、ツリーで足す章が gm のファイルとして無いこと |
| A14035 | `manifest.toml の chapters の入れ子が深すぎます` | 括弧に入る、`chapters` の入れ子が 64 段を超えること |
| A14036 | `manifest.toml の chapters の括弧が閉じていません` | 括弧に入る、`chapters` の項目の括弧が閉じていないこと |
| A14037 | `manifest.toml の chapters に扱えない項目があります` | 括弧に入る、`chapters` に文字列と表のほかの項目があること |
| A14038 | `manifest.toml の chapters は配列にしてください` | 括弧に入る、`chapters` が配列でないこと |
| A14039 | `manifest.toml の chapters の配列が閉じていません` | 括弧に入る、`chapters` の配列が閉じていないこと |
| A14040 | `変換元の原稿、変換先、style.toml、または manifest.toml が変わりました。もう一度「原稿に変換」から確認してください` | 括弧に入る、LaTeX のプレビュー後に、Golem に渡したファイル、足す設定、変換先、`manifest.toml` のどれかが変わったことと、プレビューでは止まらなかった変換が、保存で上限か出力の検査に当たったこと |
| A14041 | `style.toml がほかのアプリで変わっています。style.toml のシートで変更を確かめてから、もう一度「原稿に変換」を選んでください` | 括弧に入る、設定を足す保存で、ディスクの `style.toml` がシートの保存済みの中身と違うこと |
| A14042 | `style.toml のシートで日本語の変換を確定してから、もう一度「原稿に変換」を選んでください` | 括弧に入る、設定を足す保存で、`style.toml` のシートが日本語の変換の途中であること |
| A14043 | `style.toml を読めないので、定理などの設定を足せません` | 括弧に入る、Aleph が読めない `style.toml` に、Golem が足せると答えたこと。Golem も同じファイルを拒むので、ふつうは届かない |
| A14044 | `<原稿> を保存しました<登録>。定理などの設定が足りないので、まだ組めません。もう一度「原稿に変換」を選ぶと足せます` | 「保存するときに style.toml に足す」の印を外して保存したとき。`<登録>` は、章も登録したときの「（manifest.toml の chapters に登録しました）」で、登録しなければ無い |
| A14045 | `知らない形の答えです` | 「この Golem は…対応していません。…」の `<理由>` に入る、LaTeX の変換の答えを読めないか、`schema` が 1 でないこと |
| A14046 | `<原稿> を変換できませんでした。原稿の誤りではなく、変換の不具合です。原稿は変えていません。\nこの文を添えて https://github.com/tett23/aleph/issues に報告してください。報告は公開されるので、原稿は載せないでください。\n急ぐときは、章ごとに分けると、不具合に当たらない章を取り込めることがあります。（G10111）` | 上限を付けた LaTeX の変換が、golem の出力の検査に落ちたとき |

### 見た目の回帰

対象のファイル：`src-tauri/src/visual_regression.rs`、`app/visual-regression-mount.ts`、`app/visual-regression-view.ts`

この種類は、コマンドパレットの「見た目の回帰」で、visual-diff のフォルダを開くか二つの PDF を shem で比べることを含む（[ADR 0253](adr/0253-visual-regression-viewer.md)）。
Rust の側の文は、「見た目を比べられませんでした。…」の括弧に入り、見た目の回帰の画面の上の行に出る。
Rust の側の文のうち、書き手が次にできることを含むものは、括弧の中にそのまま残す。
ファイルとフォルダを選ぶダイアログの題、比べる二つの名前（基準、比較先）、shem の報告を読むときの見出しは、画面に届く文ではないので、`// ADR 0189: not an error text` の印を付けて比べる文から除く。

コードの種類：15。次の番号：16。廃止したコード：なし

| コード | 文 | 出すとき |
| --- | --- | --- |
| A15001 | `見た目を比べられませんでした。括弧の中の理由を確かめてから、もう一度「visual-diff フォルダを開く」か「二つの PDF を比較」を押してください（<理由>）` | 見た目の回帰の画面で、比べられなかったとき |
| A15002 | `見た目の回帰は、メインのウィンドウでだけ開けます。メインのウィンドウのコマンドパレットで、もう一度「見た目の回帰」を選んでください` | 括弧に入る、メインのほかのウィンドウから比べようとしたこと |
| A15003 | `比べる画像を置く一時のフォルダを作れませんでした（<下層の文>）` | 括弧に入る、キャッシュのフォルダに比べる画像のフォルダを作れないこと |
| A15004 | `新しい比較が始まりました` | 括弧に入る、比べている間に、次の比較が始まったこと |
| A15005 | `ファイル名を取得できません` | 括弧に入る、選んだパスにファイル名が無いこと |
| A15006 | `通常ファイルを選んでください` | 括弧に入る、選んだ PDF か visual-diff の中の項目が通常のファイルでないこと |
| A15007 | `親フォルダがありません` | 括弧に入る、選んだ PDF の親のフォルダが無いこと |
| A15008 | `visual-diff の画像または summary.md が見つかりません` | 括弧に入る、選んだフォルダが visual-diff の出力でないこと |
| A15009 | `shem で描画または比較ができませんでした。PDF と shem の版を確かめてください（<下層の文>）` | 括弧に入る、shem が失敗したこと |
| A15010 | `shem の差分結果を読み取れません。同じ版で PDF を再描画してください` | 括弧に入る、shem の比較の結果を読めないこと |
| A15011 | `shem の版がわかりません。設定で shem の実行ファイルを確かめてください` | 括弧に入る、shem が版を返さないこと |
| A15012 | `shem で画像を比較できませんでした。PDF と shem の版を確かめてください（<下層の文>）` | 括弧に入る、shem が画像の比較に失敗したこと |
| A15013 | `比較中に shem が変わりました。同じ版でもう一度描画してください` | 括弧に入る、比べている間に shem の実行ファイルが変わったこと |
| A15014 | `shem の差分結果と描画したページが一致しません。PDF を再描画してください` | 括弧に入る、shem の報告したページが描いたページの外を指すこと |
| A15015 | `画像を読み込めませんでした。タブを開きなおしてください` | 見た目の回帰の画面で、ページの画像を読めないとき。画像の代わりの文にする |

### ウィンドウ

対象のファイル：`src-tauri/src/lib.rs`、`src-tauri/src/window_guard.rs`、`app/tab-window.ts`、`app/sheet-window.ts`

この種類は、ウィンドウごとに使えるコマンドを分けること（[ADR 0205](adr/0205-limit-app-commands-per-window.md)、[ADR 0222](adr/0222-judge-plugin-permissions-in-plugin-approval.md)）と、タブを別のウィンドウで開くことと、項目を Finder やブラウザで開くこと（[ADR 0044](adr/0044-navigation-from-the-preview.md)、[ADR 0053](adr/0053-reveal-in-finder.md)）を含む。
`src-tauri/src/lib.rs` からは、`lib.rs` に残る文だけをこの表に挙げる。
メニューの項目の名前、ファイルを選ぶダイアログの題と絞り込みの名前、確認のダイアログの文、道具の版の表示は、画面に届く文ではないので、`// ADR 0189: not an error text` の印を付けて比べる文から除く。

コードの種類：16。次の番号：13。廃止したコード：なし

| コード | 文 | 出すとき |
| --- | --- | --- |
| A16001 | `このウィンドウからは使えないコマンドを頼まれました。ウィンドウ：<ウィンドウ>。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | ウィンドウごとに許したコマンドの中から、そのウィンドウに使わせないコマンドが呼ばれたとき（[ADR 0205](adr/0205-limit-app-commands-per-window.md)） |
| A16002 | `プラグインの通信路の識別子を作れませんでした。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。（<下層の文>）` | OS の乱数（unix では `/dev/urandom`、Windows では `BCryptGenRandom`）を読めず、プラグインの通信路、承認の待ち、許可、ファイルの参照の識別子を作れないとき |
| A16003 | `ウィンドウの NSWindow を得られませんでした。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。（<下層の文>）` | ファイルをウィンドウの外へ引き出すときに、ウィンドウを得られないとき |
| A16004 | `タブを別ウィンドウで開けませんでした。タブはそのまま残しています。もう一度「別ウィンドウで開く」を選んでください（<下層の文>）` | タブを別のウィンドウに移せないとき |
| A16005 | `http と https のほかのリンクはブラウザで開けません：<URL>。リンクの先を http か https で始まる URL にしてください` | プレビューで、http と https のほかのリンクをブラウザで開こうとしたとき |
| A16006 | `ブラウザで <URL> を開けませんでした。もう一度リンクを押してください（<下層の文>）` | OS がブラウザで開けなかったとき（[ADR 0341](adr/0341-open-links-and-files-through-the-windows-shell-api.md)） |
| A16007 | `プラグインのフォルダを Finder で開けませんでした。もう一度「フォルダを開く」を押してください（<下層の文>）` | 設定の「Aleph プラグイン」の「フォルダを開く」で、OS がフォルダを開けなかったとき（[ADR 0341](adr/0341-open-links-and-files-through-the-windows-shell-api.md)） |
| A16008 | `絶対パスでない項目を Finder で表示しようとしました：<パス>。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 「Finder で表示」に渡したパスが絶対パスでないとき |
| A16009 | `<パス> を Finder で表示できませんでした。もう一度「Finder で表示」を選んでください（<下層の文>）` | どの画面の「Finder で表示」でも、OS が項目を表示できなかったとき。項目が消えていたときも含む（[ADR 0341](adr/0341-open-links-and-files-through-the-windows-shell-api.md)） |
| A16010 | `ウィンドウからの応答がありません。` | 「タブを別ウィンドウで開けませんでした」の文の括弧に入る理由。新しいウィンドウが 6 秒のうちに答えないとき |
| A16011 | `ウィンドウが閉じられました。` | 「タブを別ウィンドウで開けませんでした」の文の括弧に入る理由。新しいウィンドウが、タブを受け取る前に閉じたとき |
| A16012 | `<ファイル名> を保存できませんでした。メインウィンドウの知らせを見てください` | シートのウィンドウで、保存が失敗したとき。理由はメインウィンドウの通知に出す |

### 設定

対象のファイル：`src-tauri/src/app_config.rs`、`app/main.ts`、`app/keybind.ts`

この種類は、Aleph の設定を読み書きすることと、設定とキャッシュのフォルダを用意することを含む（[ADR 0042](adr/0042-ipc-trust-boundary.md)、[ADR 0050](adr/0050-paths-the-writer-chooses.md)、[ADR 0099](adr/0099-explicit-light-and-dark-appearance.md)）。
設定とキャッシュのフォルダを用意できないときの文は、そのフォルダを使う操作の失敗として出る。

コードの種類：17。次の番号：9。廃止したコード：なし

| コード | 文 | 出すとき |
| --- | --- | --- |
| A17001 | `Aleph の設定のフォルダを用意できませんでした。~/Library/Application Support に書けるかと空き容量を確かめてから、もう一度操作してください（<下層の文>）` | 設定のフォルダの場所を得られないか、フォルダを作れないとき |
| A17002 | `Aleph のキャッシュのフォルダを用意できませんでした。~/Library/Caches に書けるかと空き容量を確かめてから、もう一度操作してください（<下層の文>）` | キャッシュのフォルダの場所を得られないか、フォルダを作れないとき |
| A17003 | `設定を保存できませんでした。~/Library/Application Support に書けるかと空き容量を確かめてから、もう一度設定を変えてください（<下層の文>）` | 設定のファイルを書けないとき |
| A17004 | `設定を JSON にできませんでした。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。（<下層の文>）` | Aleph が持つ設定を JSON に書き出せないとき |
| A17005 | `画面から届いた設定を JSON として読めませんでした。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。（<下層の文>）` | 画面が保存を頼んだ設定を JSON として読めないとき |
| A17006 | `外観を保存できませんでした。~/Library/Application Support に書けるかと空き容量を確かめてから、もう一度外観を選んでください（<下層の文>）` | 設定の「外観」で選んだ外観を保存できないとき。括弧には、ふつう「設定を保存できませんでした。…」が入る |
| A17007 | `<パス> の比較元を Git から読めないため、変わった行を示せません。Git パネルでリポジトリの状態を確かめてください（<理由>）` | エディタの行の変更の印に使う、コミット済みの文を Git から読めないとき。警告にする |
| A17008 | `このキーは使えません（アプリのメニューのキーです）。もう一度「＋」を押して、ほかのキーにしてください` | 「キーの割り当て」で、アプリのメニューが持つキーを割り当てようとしたとき（[ADR 0034](adr/0034-key-bindings.md)） |

### Aleph の不具合

対象のファイル：`src-tauri/src/messages.rs`、`app/csv.ts`、`app/editor/canvas-trial/host.ts`

この種類は、どの操作でも起こりうる Aleph の内部の不整合の文と、内部の不整合の文の後の文を含む。
ほかの種類の一覧の、内部の不整合の文は、後の文を含めて書く。

コードの種類：18。次の番号：8。廃止したコード：なし

| コード | 文 | 出すとき |
| --- | --- | --- |
| — | `Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 内部の不整合の文の、何が起きたかの後に続ける文 |
| A18001 | `Aleph の内部の状態を読めませんでした。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。（<下層の文>）` | ほかのスレッドが途中で止まり、そのスレッドの持っていた状態を読めないとき |
| A18002 | `Aleph の裏の処理が、答えを返す前に止まりました。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。（<下層の文>）` | 裏で動かした処理が、答えを返す前に止まったとき |
| A18003 | `メインスレッドに処理を渡せませんでした。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。（<下層の文>）` | クリップボード、ウィンドウ、外部の辞書の操作を、メインスレッドに渡せないとき |
| A18004 | `ファイルを選ぶダイアログが、パスでない項目を返しました。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。（<下層の文>）` | ファイルを選ぶダイアログが、パスにできない項目を返したとき |
| A18005 | `CSV・TSV の変換を読み込めませんでした。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | アプリの中の、CSV と TSV を読む WebAssembly を動かせないとき。表とプロットの画面にも出す |
| A18006 | `Canvas エディタのエンジンがビルドに入っていません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | アプリの中に、エディタのエンジンの WebAssembly が無いとき。エディタの代わりに出す |
| A18007 | `Canvas エディタを起動できませんでした。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | エディタのエンジンを動かせないとき。エディタの代わりに出し、後の括弧に下層の文を入れる |

### Emet

対象のファイル：`src-tauri/src/emet_wasm.rs`、`src-tauri/src/emet_repl.rs`、`app/emet-wasm.ts`、`app/emet-repl.ts`

この種類は、`.emet` ファイルの Wasm への変換（[ADR 0252](adr/0252-build-emet-wasm.md)）と Emet REPL（[ADR 0068](adr/0068-emet-repl-panel.md)）の文を含む。
変換の失敗の理由は、画面の側で「Emet を Wasm に変換できませんでした」の文の後の括弧に入れる。
履歴の読み書きと補完の準備の失敗は画面に出さないので、一覧に含めない。

コードの種類：19。次の番号：47。廃止したコード：なし

| コード | 文 | 出すとき |
| --- | --- | --- |
| A19001 | `同じ出力先への変換を実行中です：<パス>` | 同じ出力先への変換が、ほかのウィンドウなどで続いているとき |
| A19002 | `suite.lock.toml を読めません：<下層の文>` | 同梱の `suite.lock.toml` が TOML として読めないとき |
| A19003 | `suite.lock.toml に <対象> 向けの emet の SHA-256 がありません` | 同梱の `suite.lock.toml` に、この Mac 向けの emet の記載が無いとき |
| A19004 | `suite.lock.toml の emet の SHA-256 が 64 桁の小文字 16 進数ではありません：<値>` | 同梱の `suite.lock.toml` の emet の SHA-256 の形が違うとき |
| A19005 | `同梱のリソースフォルダが見つからないため、Emet の Wasm 変換は無効です` | アプリの中の `resources` が見つからないとき |
| A19006 | `suite.lock.toml が見つからないため、Emet の Wasm 変換は無効です（PATH 上の emet は使いません）：<パス>` | 同梱の `suite.lock.toml` を読めないとき |
| A19007 | `同梱の emet が見つからないため、変換は無効です（PATH 上の別の版は使いません）：<パス>` | 同梱の emet が無いか、実行できないとき |
| A19008 | `同梱の emet の期待 SHA-256 が固定されていないため、変換は無効です` | emet の SHA-256 の記載を得られないとき |
| A19009 | `同梱の emet のハッシュを計算できません（<パス>）：<下層の文>` | 同梱の emet を読めないとき |
| A19010 | `同梱の emet の SHA-256 が一致しないため、変換は無効です（期待: <期待した値>, 実際: <実際の値>）` | 同梱の emet が `suite.lock.toml` の記載と違うとき |
| A19011 | `不正なファイルのパスです：<パス>` | 変換するファイルのパスに `..` があるとき |
| A19012 | `ファイルのパスを確かめられません：<パス>` | 変換するファイルのパスをたどれないとき |
| A19013 | `.emet ファイルではありません：<パス>` | 変換するファイルの拡張子が `.emet` でないとき |
| A19014 | `対象のファイルが見つかりません：<パス>` | 変換するファイルが無いとき |
| A19015 | `対象のファイルが通常のファイルではありません：<パス>` | 変換する項目が、フォルダなどのとき |
| A19016 | `不正な保存先のパスです：<パス>` | 選んだ保存先のパスに `..` があるとき |
| A19017 | `登録済みのワークスペースの外です：<パス>` | 変換するファイルが、どのワークスペースにも無いとき |
| A19018 | `対象のファイルを読めません（<パス>）：<下層の文>` | 変換するファイルを読めないとき |
| A19019 | `プロジェクト内の相対パスを計算できません` | 変換するファイルの、プロジェクトからのパスを作れないとき |
| A19020 | `生成された一時ファイルを開けません：<下層の文>` | emet が作ったファイルを開けないとき |
| A19021 | `生成された Wasm ファイルが空または壊れています` | emet が作ったファイルが 8 バイトに足りないとき |
| A19022 | `生成されたファイルが有効な Wasm モジュールではありません` | emet が作ったファイルの先頭が Wasm の形でないとき |
| A19023 | `生成された Wasm の SHA-256 を計算できません：<下層の文>` | emet が作ったファイルを読みきれないとき |
| A19024 | `出力先の親ディレクトリがありません` | 出力先に親のフォルダが無いとき |
| A19025 | `出力先のディレクトリを作れません（<パス>）：<下層の文>` | 出力先のフォルダを作れないとき |
| A19026 | `出力先に一時ファイルを作れません：<下層の文>` | 出力先のフォルダに書けないとき |
| A19027 | `一時ファイルを開けません：<下層の文>` | emet が作った一時ファイルを開けないとき |
| A19028 | `出力ファイルへ書き込めません：<下層の文>` | 出力先に写せないとき |
| A19029 | `出力ファイルの同期に失敗しました：<下層の文>` | 出力先のファイルをディスクに書ききれないとき |
| A19030 | `出力ファイルを配置できません（<パス>）：<下層の文>` | 出力先のファイルを置きかえられないとき |
| A19031 | `変換の実行前に対象のファイルが変更、移動、または削除されました。やり直してください` | 変換の確認の後に、対象のファイルが変わったとき |
| A19032 | `出力先が指定されていません` | 出力先が決まらないまま変換を頼んだとき |
| A19033 | `出力先に同名のファイルがすでにあります：<パス>` | 上書きを認めていない出力先に、ファイルがあるとき |
| A19034 | `作業ディレクトリを決められません` | 変換するファイルに親のフォルダが無いとき |
| A19035 | `一時出力ファイルを作れません：<下層の文>` | 一時フォルダにファイルを作れないとき |
| A19036 | `同梱の emet を起動できませんでした（<パス>）：<下層の文>` | 同梱の emet を起動できないとき |
| A19037 | `Golem の版を確かめられないため、Emet REPL を始められませんでした（golem --version、終了コード <コード>）。設定の「Golem・shem・ktav・Sofel」で Golem を確かめてから、「再試行」を押してください` | `golem --version` が何も言わずに失敗したとき |
| A19038 | `golem --version が失敗したため、Emet REPL を始められませんでした。設定の「Golem・shem・ktav・Sofel」で Golem を確かめてから、「再試行」を押してください（<理由>）` | `golem --version` が理由を出して失敗したとき |
| A19039 | `GolemPrelude を読み込めないため、Emet REPL を始められませんでした（終了コード <コード>）。設定の「Golem・shem・ktav・Sofel」で Golem の版を確かめてから、「再試行」を押してください` | `golem repl emet` が何も言わずに失敗したとき |
| A19040 | `GolemPrelude を読み込めないため、Emet REPL を始められませんでした。設定の「Golem・shem・ktav・Sofel」で Golem の版を確かめてから、「再試行」を押してください（<理由>）` | `golem repl emet` が理由を出して失敗したとき |
| A19041 | `Golem が理由を出さずに終わったため、評価できませんでした（終了コード <コード>）。入力を確かめて、もう一度入力してください` | Golem が診断を出さずに評価に失敗したとき |
| A19042 | `<ファイル名> への変換がまだ続いているため、始めませんでした。終わってから、もう一度「Wasm に変換」を選んでください` | 同じ出力先への変換が終わる前に、もう一度「Wasm に変換」を選んだとき。警告にする |
| A19043 | `emet が理由を出さずに終わったため、Wasm に変換できませんでした。ファイルを確かめてから、もう一度「Wasm に変換」を選んでください` | emet が何も言わずに失敗したとき。「問題」に出す |
| A19044 | `<ファイル名> を Wasm に変換できませんでした。「問題」タブで診断を確かめてください` | emet が診断を出して失敗したとき |
| A19045 | `Emet を Wasm に変換できませんでした。括弧の中の理由を確かめてから、もう一度「Wasm に変換」を選んでください（<理由>）` | 変換を始められないか、できたファイルを置けないとき |
| A19046 | `Emet REPL を始められませんでした。「再試行」を押してください` | Rust の側が、理由を付けずに Emet REPL を始められなかったとき |

### 出力のプレビュー

対象のファイル：`src-tauri/src/pptx.rs`、`src-tauri/src/soft_proof.rs`

この種類は、PPTX の表示と、分版の表示に使う `shem.wasm`、印刷条件の ICC プロファイル、保存する画像（[ADR 0243](adr/0243-soft-proof-controls.md)）の文を含む。
PPTX を開けない理由は、画面の側で「PPTX を表示できませんでした」の文の後の括弧に入れる。

コードの種類：20。次の番号：31。廃止したコード：なし

| コード | 文 | 出すとき |
| --- | --- | --- |
| A20001 | `不正なアーカイブパスを拒否しました: <項目の名前>` | PPTX の中の項目の名前が絶対パスなどのとき |
| A20002 | `不正なアーカイブパスを拒否しました: <下層の文>` | PPTX の中の項目の名前を読めないとき |
| A20003 | `出力の範囲外を指す参照を拒否しました: <参照>` | PPTX の中の項目の名前か参照が `..` で外に出るとき |
| A20004 | `空のアーカイブパスを拒否しました: <項目の名前>` | PPTX の中の項目の名前が空のとき |
| A20005 | `外部資源への参照を拒否しました: <参照>` | PPTX の中の参照が URL を指すとき |
| A20006 | `PPTX が上限（1 GiB）を超えています` | PPTX のファイルが大きすぎるとき |
| A20007 | `PPTX アーカイブを開けませんでした: <下層の文>` | PPTX が ZIP として読めないとき |
| A20008 | `PPTX の項目数が上限（16,384）を超えています` | PPTX の中の項目が多すぎるとき |
| A20009 | `PPTX 項目の読み取りに失敗しました: <下層の文>` | PPTX の中の項目を読めないとき |
| A20010 | `正規化後に重複する項目があります: <項目の名前>` | PPTX の中に同じ名前の項目が二つあるとき |
| A20011 | `項目が上限（256 MiB）を超えています: <項目の名前>` | PPTX の中の項目の記載の大きさが上限を超えるとき |
| A20012 | `項目の展開に失敗しました (<項目の名前>): <下層の文>` | PPTX の中の項目を展開できないとき |
| A20013 | `展開後の項目が上限（256 MiB）を超えています: <項目の名前>` | PPTX の中の項目を展開すると上限を超えるとき |
| A20014 | `展開合計が上限（2 GiB）を超えています` | PPTX を展開した大きさの合計が上限を超えるとき |
| A20015 | `ppt/presentation.xml が見つかりません` | PPTX に `ppt/presentation.xml` が無いとき |
| A20016 | `ppt/presentation.xml が UTF-8 ではありません` | `ppt/presentation.xml` が UTF-8 でないとき |
| A20017 | `スライドの関連付け <参照の ID> が見つかりません` | スライドの参照の先が書かれていないとき |
| A20018 | `外部スライド参照を拒否しました: <参照>` | スライドの参照が PPTX の外を指すとき |
| A20019 | `スライドが見つかりません: <項目の名前>` | スライドの項目が PPTX に無いとき |
| A20020 | `スライドが UTF-8 ではありません: <項目の名前>` | スライドの項目が UTF-8 でないとき |
| A20021 | `PPTX を開けませんでした (<パス>): <下層の文>` | PPTX のファイルを読めないとき |
| A20022 | `分版を表示できません。shem.wasm が見つかりません（探した場所：<パスの一覧>）。shem ADR 0086 を含む shem の shem.wasm を、shem のバイナリと同じフォルダーに置いてから、もう一度「分版」を押してください` | `shem.wasm` がどこにも無いとき |
| A20023 | `分版を表示できません。<パス> を読めませんでした（<下層の文>）。ファイルの権限を確かめてから、もう一度「分版」を押してください` | `shem.wasm` を読めないとき |
| A20024 | `分版を表示できません。<パス> は WebAssembly ではありません。shem の shem.wasm を置きなおしてから、もう一度「分版」を押してください` | `shem.wasm` の先頭が Wasm の形でないとき |
| A20025 | `ICC プロファイルではありません` | 次の文の括弧に入る理由。選んだファイルに ICC プロファイルの見出しが無いとき |
| A20026 | `ファイルの長さがプロファイルの見出しと合いません` | 次の文の括弧に入る理由。プロファイルが途中で切れているなどのとき |
| A20027 | `CMYK の出力用プロファイルではありません` | 次の文の括弧に入る理由。プロファイルの種類か色の空間が違うとき |
| A20028 | `選んだファイルを印刷条件に使えません（<理由>）。CMYK の出力用 ICC プロファイル（.icc、.icm）を選びなおしてください` | 「印刷条件を選ぶ」で選んだファイルを使えないとき |
| A20029 | `<パス> を読めませんでした（<下層の文>）。ファイルの権限を確かめてから、もう一度選んでください` | 「印刷条件を選ぶ」で選んだファイルを読めないとき |
| A20030 | `確定した画像が PNG ではないため保存しませんでした。分版をもう一度表示してから保存してください` | 「PNG を保存」で、画面から届いた画像が PNG でないとき |

### 見本の本

対象のファイル：`src-tauri/src/publication_library.rs`、`app/publication-library.ts`

この種類は、ライブラリの「用途」の見本の本を開く、組んで試す、CI に書き出す操作（[ADR 0247](adr/0247-publication-library.md)）の文を含む。

コードの種類：21。次の番号：18。廃止したコード：なし

| コード | 文 | 出すとき |
| --- | --- | --- |
| A21001 | `見本「<ID>」が、同梱の見本にありません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 画面が頼んだ見本が、同じ Aleph の一覧に無いとき |
| A21002 | `見本の本に使う同梱のフォントを読めませんでした。Aleph を入れ直してください（<理由>）` | 同梱のフォントを読めないか、SHA-256 が合わないとき |
| A21003 | `<パス> の SHA-256 が一致しません` | 前の文の括弧に入る理由。同梱のフォントが壊れているとき |
| A21004 | `見本の中のパスが正しくありません：<パス>。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 見本のファイルのパスが空か、絶対パスのとき |
| A21005 | `見本の中のパスが、見本のフォルダの外を指しています：<パス>。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 見本のファイルのパスに `..` などがあるとき |
| A21006 | `見本の ID が正しくありません：<ID>。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。` | 見本の ID に `/` があるとき |
| A21007 | `見本の本のファイルを書けませんでした。保存先に書けるかと空き容量を確かめてから、もう一度操作してください（<理由>）` | 見本の本のフォルダかファイルを作れないとき |
| A21008 | `配布目録（公式 Docker イメージ）が未設定のため CI への書き出しを止めました。組版と校正はそのまま続けられます。` | 「CI に書き出す」で使う Docker イメージが決まっていないとき |
| A21009 | `試行フォルダのルートが見つかりません。もう一度「組版と panini 校正を試す」を実行してください。` | 「再検査」で、試した見本を置く一時フォルダが消えていたとき |
| A21010 | `試行フォルダが見つかりません。もう一度「組版と panini 校正を試す」を実行してください。` | 「再検査」で、試した見本のフォルダが消えていたとき |
| A21011 | `試行フォルダの外にあるため、検査できません。もう一度「組版と panini 校正を試す」を実行してください。` | 「再検査」で、フォルダが一時フォルダの外を指すとき |
| A21012 | `golem build が終了コード <コード> で失敗しました。` | 「組版に失敗しました」の文の括弧に入る理由。Golem が何も言わずに失敗したとき |
| A21013 | `golem build に失敗しました: <下層の文>` | 「組版に失敗しました」の文の括弧に入る理由。Golem が理由を出したとき |
| A21014 | `golem preflight が終了コード <コード> で終わりました` | 入稿条件の文の括弧に入る理由。Golem が何も言わずに終わったとき |
| A21015 | `<段>に失敗しました。文を読み、見本のファイルか設定を直してから「再検査」を押してください（<理由>）` | 試した見本の、組版か panini 校正が失敗したとき |
| A21016 | `入稿条件を満たしていません。文を読み、見本のファイルか設定を直してから「再検査」を押してください（<理由>）` | 試した見本が、`golem preflight` でエラーになったとき（[ADR 0326](adr/0326-give-sample-books-a-body-font-and-show-trial-errors.md)） |
| A21017 | `入稿条件を検査できませんでした。文を読み、見本のファイルか設定を直してから「再検査」を押してください（<理由>）` | 試した見本の `golem preflight` が、答えを出さずに終わったとき |

## 破棄した ADR

なし。
