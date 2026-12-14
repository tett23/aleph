# ロードマップ

今後実装する機能と、これから検討する事項を並べる。
検討を始めるときに ADR を書き、実装を終えたらここから消して [仕様](specifications.md) と ADR に移す。
最後の「手で確かめる項目」には、実装と自動のテストは終わったが、ADR が求める手の確かめが残っている項目を並べる。確かめた結果をプルリクエストか `docs/audits/` に書いたら、項目を消す。

## v1 の分版プレビュー

- **DNP の RIP 検査に使う見本の確認**：本組の PDF で DIC・PANTONE の特色、白インク、ニス、箔とエンボスを版ごとに表示する。
  [ADR 0243](adr/0243-soft-proof-controls.md) の単独表示と総インキ量の警告を使い、同じ表示色の版の取り違えと下色の抜けを入稿前に確認する。

## 日本語の形態素解析による文章の検査

[ADR 0030](adr/0030-spelling-and-grammar.md) の文章の検査は、形態素の解析なしに文字の並びで判断できる規則に絞った。
形態素の解析があれば、次のような検査ができる。

- 二重助詞（「私は彼は」「の」の連続など）
- 文の係り受けの誤り
- 敬語の誤り
- 受け身の多用
- ら抜き言葉と表記ゆれの、決まった一覧によらない検出

決めることは、解析の仕組み（自前で書くか、辞書をどう持つか）、辞書の大きさと配り方、依存を増やさない方針との折り合いである。
メンテナーが、[ADR 0030](adr/0030-spelling-and-grammar.md) の下書きのレビューで、ロードマップに載せるよう求めた（2026-11-08）。

## 右クリックでネイティブのメニューを出さない

画面の中で右クリックしたときに、webview のネイティブのコンテキストメニュー (「再読み込み」「要素の詳細を表示」など) を出さないようにする。
コードを読んだかぎりでは、ツリー、タブ、キーワードのパネルなど、Aleph が自分のメニューを出す場所のほかでは、右クリックを止めていないので、ネイティブのメニューが出る (画面では確かめていない)。

決めることは、次のとおりである。

- エディタとテキストの入力欄で、コピーや貼り付けのメニューを残すか、Aleph のメニューを出すか。
- 開発のときに「要素の詳細を表示」を使えるようにするか。

メンテナーが求めた (2026-11-18)。

## 手で確かめる項目

- **アシスタントの手の確かめ（[ADR 0081](adr/0081-assistant-with-local-llm-and-connectors.md) A2、A4、A5）**：[ADR 0081](adr/0081-assistant-with-local-llm-and-connectors.md) の、ネットワークを切った Mac でダウンロードなしに答えが返ること（A2、A4）と、ログアウトした Claude Code でローカルに頼み直すこと（A5）を、`scripts/bundle-tools.sh` で同梱したデバッグ版で確かめる。同じ ADR の A3 と A6、[ADR 0088](adr/0088-diff-tab-and-commit-before-applying.md) の A1〜A4 は、2026-11-18 にデバッグ版で確かめ、結果をこの項目を短くしたプルリクエストに書いた。
- **承認の取り消し（[ADR 0089](adr/0089-revoke-connector-approval.md) A1）**：[ADR 0089](adr/0089-revoke-connector-approval.md) の、Claude Code を承認した後に設定で取り消すと行が「承認していません」になり、次に頼むと承認のダイアログがもう一度出ることを、デバッグ版で確かめる。
- **コンテキストメニューの配置（[ADR 0095](adr/0095-keep-context-menus-in-viewport.md) A1、A2）**：Tauri で、ツリーの上下左右の端から右クリックして項目を選べることを確かめる。最小のウィンドウで WebView を拡大し、メニューをスクロールして最後の項目を選ぶ。
- **選択と一致する箇所のハイライト（[ADR 0091](adr/0091-selection-occurrence-highlights.md)）**：Tauri で、マウスによる選択、英語と複数行の選択、スクロールで画面内に入った一致の表示を確かめる。日本語の変換中に本文の更新要求が届いたときは、変換終了後の本文とハイライトを確かめる。
- **日本語入力の Esc（[ADR 0092](adr/0092-ime-escape-isolation.md) A1、A2）**：macOS 標準の日本語入力と利用環境の SKK で、新しいシートの名前を入力するダイアログと、縦書きと横書きのエディタで変換を Esc で取り消す。ダイアログとサジェストが残り、背面のショートカットが動かないことを確かめる。変換を取り消したときのイベント順を記録し、回帰テストに使う。
- **新しいシートの形式（[ADR 0093](adr/0093-ask-sheet-extension.md) A1、A2）**：プロジェクトの内外で拡張子のない名前を入力し、Markdown と Golem をそれぞれ選んで作る。プロジェクト内では Golem のシートが章になることを確かめる。右クリックの「シートを追加」でも全形式を一つずつ作り、ツリーの表示と開くエディタを確かめる。
- **プレビュー更新後の位置（[ADR 0097](adr/0097-restore-preview-scroll-on-refresh.md) A1、A2）**：タブと別ウィンドウの本文とページを途中までスクロールして保存または組み直しを行う。横書き、縦書き、ズーム後、画像を含む本文で復元を確かめる。縦書きでは画面上の位置と WebKit の負の `scrollLeft` を記録する。
- **バイナリの再読み込み（[ADR 0112](adr/0112-reload-golem-and-shem-binaries.md) A1〜A5）**：Tauri のデバッグ版で、シートを開いたまま Golem をソースからビルドして同じパスに入れなおし、「再読み込み」で版、診断、色分けが新しくなること、「選択」で別の Golem に替わること、「デフォルトに戻す」でデフォルトの探し方（同梱のものがあれば同梱のもの）に戻り、パスが空の行では押せないこと、開いているタブと保存していない変更が残ることを確かめる。
- **選択ハイライトの配置（[ADR 0102](adr/0102-stable-editor-geometry-for-selection-highlights.md) A1〜A3）**：Tauri で短いシートのダークと複数シートのライトを開き、縦書きと横書きの選択反復を確かめる。短文、長文の途中、複数シートの各条件でマウスによる選択と解除も繰り返し、幅や位置が動かないことを確かめる。明暗両テーマで選択、検索結果、診断、一致の枠を区別できることと、日本語の変換中と確定後の表示も確かめる。今回確認できた表示条件とキー操作は、[手動確認の記録](audits/2026-11-22-adr-0100-0102-manual-follow-up.md) に残した。
- **長い通知（[ADR 0111](adr/0111-fit-long-notifications-on-screen.md) A1〜A5）**：Tauri のデバッグ版で、エラーを数十件出す使い捨てのプロジェクトをビルドし、通知の折りたたみと展開、× で閉じること、ウィンドウの高さを縮めたとき、積み重ねのスクロールバーを掴むこと、複数の通知を展開したとき（「ほか n 件の通知」を押してすべてを見せたときを含む）に積み重ねが突き抜けないことを確かめる。
- **ツリーでの移動（[ADR 0100](adr/0100-move-tree-files-and-folders.md) A2、A4）**：ドラッグ中に移動先と無効な行き先の印を見分けられることと、ドラッグの途中で Esc を押すと取り消せることを Tauri で確かめる。Finder からツリーへのコピーと、ツリーからウィンドウ外への受け渡しが、それぞれ一度だけ行われることも確かめる。同梱の Golem 0.1.0-rc4 は移動計画に未対応のため、内部移動の確認には契約版 1 に対応する Golem を指定する。
- **問題の絞りこみ（[ADR 0110](adr/0110-filter-problems-by-severity.md) A1〜A3）**：Tauri のデバッグ版で、エラー、警告、notice を出す使い捨てのプロジェクトを開き、「問題」のタブの横の数を押して絞りこみと解除、ほかのタブからの切り替え、絞りこんだ行から位置を開くことを確かめる。
- **ドラッグ表示（[ADR 0103](adr/0103-show-tree-drag-preview.md) A1〜A3、未完了の手動確認）**：ライトとダークで、シート、資料、空のフォルダ、子孫を持つフォルダ、プロジェクトを実際のマウスでドラッグし、押したままの表示、スクロール、画面端、取消、Finder への受け渡し、画像の挿入を確かめる。自動テストと今回の実機操作の範囲は、[検証記録](audits/2026-11-22-adr-0103-validation.md) に残した。内部移動には契約版 1 に対応する Golem を指定する。
- **ツリーの切り取りと貼り付け（[ADR 0109](adr/0109-cut-and-paste-in-the-tree.md) A1〜A7）**：使い捨てのワークスペースで、`planFileMove` に応じる Golem を設定して、右クリックのメニューで切り取り、コピー、貼り付けを確かめる。A3、A4、A7 はペーストボードを書き換えるので、メンテナーの許しを得てから確かめる。A7 では、ほかのアプリケーションでのコピーでペーストボードの `changeCount` が増えることも確かめる。
- **リボンの無効の理由（[ADR 0098](adr/0098-ribbon-enabled-and-selected-states.md) A2 の残り）**：Tauri で、薄いプロットの項目にポインターを乗せ、`plot.csv` の有無と読み取りの失敗で、ツールチップの理由が再起動なしに変わることを確かめる。A1 と、A2 のうち可否の更新は [手の確かめの記録](audits/2026-11-23-adr-0098-0099-manual-checks.md) で確かめた。
- **変更の印と差分のタブ（[ADR 0104](adr/0104-preview-gutter-diff-and-open-diff-tab.md) A1〜A4）**：縦書きとダークテーマに切り替え、ウィンドウの上下左右の端で変更のホバーを読めることと、診断の印には診断のホバーが出ることを確かめる。ホバー内で 10 秒静止し、両方の領域から離れると閉じることを確かめる。長い変更の末尾でホイールを回しても背後の本文が動かないことと、別の印でも同じ差分のタブを再利用し、押した直後に未保存の編集がディスクに書かれていないことを確かめる。自動テストと済んだ手動確認は [検証記録](audits/2026-11-22-adr-0104-validation.md) に残した。
- **共有アセットのゴミ箱（[ADR 0173](adr/0173-trash-shared-assets-from-the-library.md) A1、A2）**：Tauri のデバッグ版で、使い捨ての共有ライブラリを設定し、タブのライブラリと独立ウィンドウのライブラリから共有アセットを一件ずつ右クリックでゴミ箱に移す。行が一覧から消えること、通知の「戻す」とサイドバーのゴミ箱の「戻す」からそれぞれ戻すと元の場所で再び表示されることを確かめる。
- **共有ライブラリの手の確かめ（[ADR 0154](adr/0154-manage-shared-fonts-with-ktav.md) A2、[ADR 0155](adr/0155-compose-fonts-from-the-library.md) A1、A2、[ADR 0161](adr/0161-refine-shared-library-layout.md) A1、A2、[ADR 0162](adr/0162-preview-fonts-from-the-catalog.md) A1、[ADR 0172](adr/0172-report-library-import-failures-in-a-toast.md) A1）**：Tauri のデバッグ版と使い捨ての共有ライブラリで、[ADR 0212](adr/0212-complete-manual-acceptance-procedures-and-section-shapes.md) の「手の受けいれ条件の手順」に従って確かめる。結果は、上の [ADR 0081](adr/0081-assistant-with-local-llm-and-connectors.md)、[0089](adr/0089-revoke-connector-approval.md)、[0109](adr/0109-cut-and-paste-in-the-tree.md)、[0173](adr/0173-trash-shared-assets-from-the-library.md) の項目の結果とともに、[ADR 0212](adr/0212-complete-manual-acceptance-procedures-and-section-shapes.md) が決める `docs/audits/` の記録に番号ごとに書き、その変更で [ADR 0212](adr/0212-complete-manual-acceptance-procedures-and-section-shapes.md) を `accepted` にする。
- **タブの隔離と別ウィンドウの残りの確かめ（[ADR 0115](adr/0115-isolate-tabs-and-authorize-ipc.md) A1 のコピー、[ADR 0175](adr/0175-open-any-tab-in-a-separate-window.md) A1 のプロット、A2）**：Tauri のデバッグ版で、右のプレビューのエラーをドラッグで選び、⌘C でコピーできることを確かめる。画面操作からは ⌘C を送れないので、人が押す。プロットのタブは、`plot.csv` のあるプロジェクトで右クリックから別ウィンドウに移して戻す。A2 は、自動保存を止めるか間隔を長くし、移した原稿のウィンドウで書いた未保存の変更が、戻した後も未保存のまま残ることを確かめる。ほかの条件の結果は、[2026-12-14 の ADR 0115 の記録](audits/2026-12-14-adr-0115-acceptance-partial.md)、[A3 の記録](audits/2026-12-14-adr-0115-a3.md)、[ADR 0276 の記録](audits/2026-12-14-adr-0276-acceptance.md) に残した。
- **定義の欄とインレイヒントの Golem 待ち（[ADR 0277](adr/0277-show-definitions-in-symbol-hovers-and-emet-inlay-hints.md) A3 の後半、A4）**：[Golem root ADR 0556](https://github.com/tett23/golem/blob/0859f9ed8/docs/adr/0556-complete-and-navigate-project-names-in-lsp.md) を含む Golem のリリースで、原稿の `@style box` の `box` を ⌘-クリックし、`style.toml` の `[paragraph-styles.box]` へ移るのを確かめる（A3 の後半）。インレイヒントを中継する Golem で、`where` の束縛を持つ `.emet` を開き、束縛の後に型が出ることと、その行を選んでコピーしてテキストのエディタに貼ると型が入らないことを確かめる（A4）。
