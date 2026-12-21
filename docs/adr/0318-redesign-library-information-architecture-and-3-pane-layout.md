# ADR 0318: ライブラリの情報設計を優先度階層（T1〜T4）と 3 ペイン構成に再設計する

Status: superseded-pending [{"part":"統一カテゴリツリーの項目の名前「用途別」","by":["docs/adr/0322-rename-the-purpose-category-to-sample-books.md"]}]

## 文脈

Aleph のライブラリ画面は、共有ライブラリ管理、横断アセット一覧、フォント管理（ktav と Sofel）、テンプレート管理、用途別出版ライブラリを段階的に統合した結果、ヘッダーとフッターの領域が肥大化している。
現在のヘッダーには、タイトルと別ウィンドウ切替、共有ライブラリのフォルダパスと設定ボタン、見本キャッシュの容量と削除ボタン、絞り込み検索欄、6 個の種別タブ、4 個のフォント管理サブタブが縦に積み上がっている。
さらにフッターには、高さ 44 px から 68 px 相当の常設ドロップ領域と状態メッセージ領域が置かれている。

その結果、書き手が最も頻繁に行う作業であるアセットの一覧走査、フォントの見本プレビュー、および詳細確認に使える画面高さが狭められている。
一方、共有ライブラリの初期設定や見本キャッシュ削除のような低頻度の管理操作が、検索欄やカテゴリ一覧と同じ一等地の画面領域を常に占有している。

この ADR は、ライブラリ内の要素を情報優先度階層（T1 から T4）へ分類し直したうえで、Font Book や macOS Finder に近い 3 ペイン構成へ情報設計を再構成する。

## 調査した事項

以下は、main のコミット `6e7626c` における実装と関連 ADR を確認した結果である。

### 現行のライブラリ画面の構造と領域占有

[`mountLibraryView`](../../app/library-view.ts#L85-L176) は、画面全体をヘッダー（`.resource-library-head`）、中央領域（`.resource-library-layout` または `[data-ktav-pane]`）、およびフッター（`.resource-library-foot`）の縦 3 段に分けている。

ヘッダー内部には次の 5 段が常設または条件付きで縦に並ぶ（[`app/library-view.ts:115-150`](../../app/library-view.ts#L115-L150)、[`app/library-view.css:48-200`](../../app/library-view.css#L48-L200)）。

1. タイトル「ライブラリ」と「別ウィンドウで開く」または「タブに戻す」のボタン行（[`app/library-view.ts:116-119`](../../app/library-view.ts#L116-L119)）。
2. 共有ライブラリのパス表示、`フォルダを選ぶ…`、`フォルダを作る…` の枠行（[`app/library-view.ts:120-126`](../../app/library-view.ts#L120-L126)）。
3. フォントの「共有アセット」表示時のみ現れる見本のキャッシュ容量と「キャッシュを削除」の行（[`app/library-view.ts:127-130`](../../app/library-view.ts#L127-L130)、[`253-255`](../../app/library-view.ts#L253-L255)）。
4. 検索範囲セレクト、検索語入力欄、「更新」ボタンを並べた `.resource-library-filters` 行（[`app/library-view.ts:131-135`](../../app/library-view.ts#L131-L135)）。
5. 6 種別タブ（`emet`、`plugin`、`font`、`image`、`template`、`purpose`）を並べた `.resource-library-kinds` 行と、フォント選択時のみ現れる 4 モードの `.ktav-font-nav` 行（[`app/library-view.ts:136-149`](../../app/library-view.ts#L136-L149)、[`243`](../../app/library-view.ts#L243)）。

中央領域は、フォントの「検索」「取り込み」「合成フォント」では `.resource-library-layout` を隠して独立ペイン `.ktav-font-pane` に切り替える（[`app/library-view.ts:244-246`](../../app/library-view.ts#L244-L246)）。
`.resource-library-layout` と `.ktav-font-layout` はどちらも `grid-template-columns: minmax(0, 1.55fr) minmax(260px, 1fr)` の 2 ペイン構成であり、幅 660 px 以下のときだけ縦積みに切り替わる（[`app/library-view.css:202-208`](../../app/library-view.css#L202-L208)、[`452-461`](../../app/library-view.css#L452-L461)、[`470-474`](../../app/library-view.css#L470-L474)、[`775-784`](../../app/library-view.css#L775-L784)）。

フッター `.resource-library-foot` には、常設のドロップ領域 `.resource-library-drop`（`min-height: 44px`、上下マージン各 `8px`、上下パディング各 `7px`）と「フォントや ZIP を選ぶ…」ボタン、および状態通知 `[data-library-note]` が置かれている（[`app/library-view.ts:170-176`](../../app/library-view.ts#L170-L176)、[`app/library-view.css:345-370`](../../app/library-view.css#L345-L370)）。
また、「検索」および「取り込み」の [`mountKtavCatalog`](../../app/library-ktav.ts#L454-L471) は内部にもう一つの検索フォーム `.ktav-search` と状態段落 `[data-ktav-status]` を持つ（[`app/library-ktav.ts:458-468`](../../app/library-ktav.ts#L458-L468)）。
プラグイン一覧では一覧上部の `.resource-library-toolbar` 内にプラグイン種別セレクト、「Aleph プラグインを追加…」、「Golem 用 Wasm を追加…」の 3 要素が置かれている（[`app/library-view.ts:153-164`](../../app/library-view.ts#L153-L164)）。

### ドラッグ＆ドロップと未設定時の案内

Rust 側のウィンドウイベント処理は `tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, position })` のみを捕捉して `aleph:library-native-drop` を発火しており、`DragDropEvent::Enter`、`Over`、`Leave` は画面へ通知していない（[`src-tauri/src/lib.rs:4535-4555`](../../src-tauri/src/lib.rs#L4535-L4555)）。
画面側は `aleph:library-native-drop` を受け取った際、`dropZoneContains(drop, dropClientPoint(payload.position))` で常設フッター `[data-library-drop]` の矩形内に座標が入った場合だけ取り込みを実行している（[`app/library-view.ts:1045-1048`](../../app/library-view.ts#L1045-L1048)、[`app/dropin.ts:28-35`](../../app/dropin.ts#L28-L35)）。

共有ライブラリ未設定時、「検索」「取り込み」「合成フォント」では `.ktav-setup` に「ヘッダーから共有ライブラリのフォルダを選んでください。」と出す一方（[`app/library-view.ts:264-267`](../../app/library-view.ts#L264-L267)）、通常の「共有アセット」や他のカテゴリでは一覧自体が空になり、設定ボタンへの直接導線を持たない。
エラー文面の一部にも「先にヘッダーから共有ライブラリを設定してください。」という古い位置への言及が残っている（[`app/library-view.ts:791`](../../app/library-view.ts#L791)、[`803`](../../app/library-view.ts#L803)）。

### 既存 ADR とテストの制約

本再設計に関係する既存 ADR の契約は次のとおりである。

- [ADR 0152](0152-prompt-for-a-missing-shared-library.md): 初回表示時に共有ライブラリが未設定または無効なら、起動中 1 回だけネイティブのフォルダ選択ダイアログを出す（[`app/library-first-open.ts:1-8`](../../app/library-first-open.ts#L1-L8)、[`app/library-view.ts:1078-1081`](../../app/library-view.ts#L1078-L1081)）。
- [ADR 0161](0161-refine-shared-library-layout.md): 共有ライブラリのパスと操作をヘッダーに置き、一覧とは別に高さのあるドロップ領域を置く。これを検査する WebKit フィクスチャ [`app/fixtures/library-layout.ts:76-94`](../../app/fixtures/library-layout.ts#L76-L94) は `[data-act=pick-library]` と `[data-act=make-library]` の常時クリック到達性と `.resource-library-filters` 内の高さ統一を検証している。
- [ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md): フォント詳細欄の先頭にファミリー名、フェイス、版、取得操作をまとめ、見本の下に折りたたみ「機能と可変軸」を置き、出所とライセンスを「フォント情報」に出す。
- [ADR 0171](0171-manage-the-font-specimen-cache.md): 見本キャッシュの容量表示と削除を「共有アセット」のヘッダーに置く（[`app/library-view.ts:127-130`](../../app/library-view.ts#L127-L130)、[`app/library-ktav.ts:216-240`](../../app/library-ktav.ts#L216-L240)）。
- [ADR 0189](0189-say-what-to-do-next-in-error-messages.md): エラーと警告の文に、何が起きたかと次の一手を書く。
- [ADR 0234](0234-put-the-font-detail-actions-beside-the-family-name.md): フォント詳細の先頭 `.ktav-detail-head` でファミリー名の右に操作ボタン（`.ktav-detail-actions`）を並べ、その下にフェイスと版を置く（[`app/library-ktav.ts:585-593`](../../app/library-ktav.ts#L585-L593)、[`app/library-view.css:519-545`](../../app/library-view.css#L519-L545)）。
- [ADR 0305](0305-add-memo-field-to-library-font-info.md): フォント詳細の「フォント情報」セクションの下にメモ欄 `[data-ktav-memo]` を置く（[`app/library-ktav.ts:332-342`](../../app/library-ktav.ts#L332-L342)）。[`app/library-ktav.test.ts:324-341`](../../app/library-ktav.test.ts#L324-L341) は `フォント情報`、ライセンス表示、`data-ktav-memo` の出現順を検査している。
- [ADR 0314](0314-dismiss-popovers-on-outside-press-and-blur.md): 非モーダルポップオーバーの閉じ方は [`dismissOnOutside`](../../app/ui/dismiss.ts#L102-L151) に統一する。

また、既存単体テストにはコード構造やスタイルを直接検査するものがある。
[`app/library-view-model.test.ts:97-101`](../../app/library-view-model.test.ts#L97-L101) は `library-view.ts` 内の `scope.onchange = () => { state = withScope(state, scope.value); filters(); };` および `filters()` が外部書き込みを行わないことを正規表現で検証している。
[`app/font-batch-inspect.test.ts:78-80`](../../app/font-batch-inspect.test.ts#L78-L80) はコントロールの `min-height >= 24px` と `appearance: none` を確認しており、これは [ADR 0251](0251-canvas-font-editor.md) および WCAG 2.2 AA のターゲットサイズ要件に沿っている。
別ウィンドウで開いた場合の最小寸法は `720 x 560` である（[`app/library-window.ts:164-165`](../../app/library-window.ts#L164-L165)）。

## 実装すること

### 情報優先度階層（T1〜T4）の定義

ライブラリ画面の全要素を、書き手の利用頻度と視認の必要性に応じて次の 4 階層へ整理する。

| 優先度 | 定義 | 配置する要素 | 振る舞いの方針 |
| --- | --- | --- | --- |
| T1（主作業・常時前面） | 項目を探し、選び、見本や内容を判断する中核要素 | 左サイドバーカテゴリツリー、単一上部ツールバー、一覧ペイン、右詳細ペインのタイトル、主ボタン、見本、および本文プレビュー | 画面の大半を占有し、スクロールなしまたは最短操作で到達できる |
| T2（補助情報・静かに併記） | 判断を補う属性、折りたたみ詳細、記録欄 | 一覧行の所属、状態、およびライセンス、詳細ペインの 1 行メタデータ（版、出所、ライセンス等）、折りたたみ `<details>`（「機能と可変軸」「レシピ」「詳細・パス」）、メモ欄（[ADR 0305](0305-add-memo-field-to-library-font-info.md)） | `--text-2` と抑えた文字サイズで視線を奪わず、必要なときだけ展開および編集できる |
| T3（設定と維持・退避） | 初期設定やまれな維持管理のための操作 | 共有ライブラリのパス、「フォルダを選ぶ…」「フォルダを作る…」、見本のキャッシュ容量と「キャッシュを削除」（[ADR 0171](0171-manage-the-font-specimen-cache.md)）、「別ウィンドウで開く」または「タブに戻す」 | 左サイドバー下端に固定した「管理」ボタンから 1 クリックで開くポップオーバーへ収容する。ただし `libraryDir` 未設定または消失時はメインペインの empty state にもフォルダ設定を出す |
| T4（一時的・該当時のみ） | 作業中の特定瞬間だけ現れる補助と通知 | ファイルドラッグ中のドロップオーバーレイ、非空時のステータス表示とエラー通知（[ADR 0189](0189-say-what-to-do-next-in-error-messages.md)） | 通常時は領域を占有せず（0 px）、該当イベント時やメッセージ非空時だけ表示する |

### 3 ペイン構成と各ペインの責務

ライブラリ画面（タブおよび別ウィンドウの両方）を、左サイドバー、中央メインエリア上部ツールバー付き一覧、右詳細ペインの 3 ペイン構成とする。

```text
+--------------------+--------------------------------------------------------------+
| 左サイドバー (~190px) | 単一ツールバー (~44px): [検索入力] [範囲/絞込] [更新] [文脈主操作]  |
|                    +------------------------------+-------------------------------+
| ▼ フォント          | 中央ペイン: 一覧 / 検索結果   | 右ペイン: 詳細                |
|   ・共有アセット     |   (全高スクロール)           |   見出し + 主ボタン (ADR 0234) |
|   ・検索            |                              |   補助メタデータ行 (T2)       |
|   ・取り込み        |                              |   見本プレビュー / 編集欄 (T1) |
|   ・合成フォント     |                              |   <details> 機能と可変軸 (T2)  |
|                    |                              |   <details> レシピ / 詳細・パス |
| ・Emet             |                              |   メモ欄 (ADR 0305, T2)       |
| ・プラグイン        |                              |                               |
| ・画像             |                              |                               |
| ・プロジェクトテンプレ |                              |                               |
| ・用途別           |                              |                               |
|                    |                              |                               |
| [ 管理 ▾ ]  (固定) | [T4: 非空時のみステータスバー]  [ドラッグ中のみドロップオーバーレイ] |
+--------------------+------------------------------+-------------------------------+
```

#### 左サイドバー（T1 ナビゲーション + T3 入り口固定）

左サイドバーの幅は `190px` 程度（最小幅を保ちつつ狭い画面では調整）とし、上部に統一カテゴリツリー、下端に「管理」ボタンを固定配置する。
統一カテゴリツリーは「フォント」を親項目として展開し、その子項目に「共有アセット」「検索」「取り込み」「合成フォント」を並べ、続けて「Emet」「プラグイン」「画像」「プロジェクトテンプレート」「用途別」を並べる。
このツリーは従来の `.resource-library-kinds` と `.ktav-font-nav` を置き換え、カテゴリ間の現在位置を一か所で示す。

サイドバー下端の「管理」ボタンは独立した固定フッター行に置き、カテゴリツリーがスクロールしても常に画面内に留まる。
「合成フォント」を選んだときは、フォーム操作に十分な幅を確保するため中央ペインと右ペインを統合した単一メインエリアとして `mountKtavCompose` を表示し、左サイドバーの選択状態と「管理」ボタンはそのまま維持する。

#### 単一ツールバー（T1 操作行）

中央と右のメインエリア最上部には、高さ `44px` 程度の単一ツールバーを置く。
このツールバーは、従来の `.resource-library-filters`、`.resource-library-toolbar`、および `.ktav-search` の 3 か所に分散していた検索、絞り込み、更新、追加操作を統合し、同一行上のセレクト、単行入力欄、ボタンの外枠高さを統一する（[`docs/design-principles.md`](../design-principles.md#セレクトと入力欄の高さ)）。

ツールバーの左側から右側にかけて、検索語入力欄（該当ビュー時）、絞り込みセレクト（種別に応じて検索範囲、プラグイン種別、検索対象、用途）、更新ボタン、そしてその画面で最も主要な追加または開く操作ボタンを最大一つだけ配置する。
種別ごとのツールバー構成は次の表に従う。

| 選択中のカテゴリ | 検索入力欄 | 絞り込みセレクト | 更新 | 文脈主操作（右端・最大一つ） |
| --- | --- | --- | --- | --- |
| フォント / 共有アセット | あり（名前、パス） | なし | あり | なし |
| フォント / 検索 | あり（ファミリー名、スタイル） | 検索対象（`[data-ktav-source]`） | なし（検索実行ボタンまたは即時検索） | `カタログを取得`（対象が「カタログ」または「すべて」のとき） |
| フォント / 取り込み | あり（ファミリー名、スタイル） | なし | なし | `フォントや ZIP を選ぶ…`（`[data-act="pick-font-imports"]`） |
| フォント / 合成フォント | なし | なし | なし | なし |
| Emet | あり（名前、パス、プロジェクト） | 検索範囲（`[data-library-scope]`） | あり | なし |
| プラグイン | あり（名前、パス、プロジェクト） | 検索範囲、プラグイン種別 | あり | `プラグインを追加…`（メニューで「Aleph プラグインを追加…」と「Golem 用 Wasm を追加…」を選択） |
| 画像 | あり（名前、パス、プロジェクト） | 検索範囲（`[data-library-scope]`） | あり | なし |
| プロジェクトテンプレート | あり（テンプレート名、パス） | なし | あり | `テンプレートワークスペースを開く`（`catalog.shared` 設定時） |
| 用途別 | あり（キーワード） | 用途（6 用途とすべて） | なし | なし |

「検索」および「取り込み」において、ツールバーに検索欄と `[data-ktav-source]` および `[data-ktav-update]` を引き上げるため、[`mountKtavCatalog`](../../app/library-ktav.ts#L454-L471) 内部の重複した `.ktav-search` 行は削除し、ツールバーのイベントから `mountKtavCatalog` の検索と更新のハンドラを駆動する。
「プラグイン」の「プラグインを追加…」は、押下時に [`app/ui/dom.ts`](../../app/ui/dom.ts) のドロップダウンメニュー（[ADR 0314](0314-dismiss-popovers-on-outside-press-and-blur.md) で `dismissOnOutside` へ統一済み）を開き、「Aleph プラグインを追加…」と「Golem 用 Wasm を追加…」を提供する。
なお、`scope.onchange` と `filters()` の契約（[`app/library-view-model.test.ts:97-101`](../../app/library-view-model.test.ts#L97-L101)）は維持する。

#### 一覧ペインと右詳細ペイン（T1 閲覧と主操作 + T2 補助と折りたたみ）

一覧ペインはツールバーの下から画面下端まで全高を使い、独立してスクロールする。
行内の補助列（所属、状態、ライセンス、入手元）は `--text-2` とやや小さい文字サイズで静かに表示し、ファミリー名またはアセット名を主役とする。

右詳細ペインは、先頭見出しと主操作ボタンを T1 として最上部に配置し、その直下に T2 の補助メタデータ行、続けて見本プレビュー領域（T1）、折りたたみ `<details>` 群（T2）、メモ欄またはコピー先選択（T2）を順に配置する。
フォントの詳細（「共有アセット」「検索」「取り込み」）では、[ADR 0234](0234-put-the-font-detail-actions-beside-the-family-name.md) に従って `.ktav-detail-head` 内にファミリー名 `h3` と `.ktav-detail-actions`（主操作に `.ktav-primary` を付与した「共有アセットに追加」、および「字形」「Finder で表示」または「エディタで開く」）を同じ行に並べる。
その直下の 1 行に、スタイル、版、出所、ライセンスを `--text-2` で文字サイズを抑えた簡潔なメタデータ行としてまとめる。
「検索」および「取り込み」では、見本領域の直下に「機能と可変軸」の折りたたみ `<details>` を置き、「共有アセット」の合成フォントでは「レシピ」の折りたたみ `<details>` を置く。
さらに詳細な絶対パスと相対パス、配置宣言、コピー先計画などの低頻度詳細は「詳細・パス」の折りたたみ `<details>` に収め、通常時は見本とメモ欄を圧迫しないようにする。
`fontInfoSectionMarkup`（[`app/library-ktav.ts:332-342`](../../app/library-ktav.ts#L332-L342)）の「フォント情報」セクション内では、出所とライセンスの静かな表示の直下に `[data-ktav-memo]`（[ADR 0305](0305-add-memo-field-to-library-font-info.md)）を保つ。

### 管理ポップオーバー（T3 退避と 1 クリック到達）

左サイドバー下端の「管理」ボタン（`aria-expanded`、`aria-controls`、`aria-haspopup="dialog"` またはメニュー相当の適切な属性を持つ）を押すと、その上方または右側に非モーダルの「管理」ポップオーバーが開く。
ポップオーバーには次の T3 項目を縦に整理して配置する。

1. 共有ライブラリのパス表示（`[data-library-location]`）、`フォルダを選ぶ…`（`[data-act="pick-library"]`）、`フォルダを作る…`（`[data-act="make-library"]`）。
2. 見本のキャッシュ容量（`[data-ktav-cache-size]`）と `キャッシュを削除`（`[data-act="clear-specimen-cache"]`）。`catalog.shared` があるときに有効化し、開いた時点で最新の容量を取得する。
3. ウィンドウ配置の切替ボタン（タブ表示中は「別ウィンドウで開く」、独立ウィンドウ表示中は「タブに戻す」）。

ポップオーバーの開閉寿命は [`dismissOnOutside`](../../app/ui/dismiss.ts#L102-L151)（[ADR 0314](0314-dismiss-popovers-on-outside-press-and-blur.md)）で管理する。
ポップオーバー外側の主ボタン押下、`window.blur`、および IME 変換中を除く `Escape` で閉じ、`Escape` で閉じたときは「管理」トリガーボタンへフォーカスを戻す。
トリガーボタン自体を再クリックしたときは `anchor` 除外によりトグルで閉じ、ポップオーバーを閉じた後は `aria-expanded="false"` を更新する。

### 未設定時の empty state と初回ダイアログ

共有ライブラリ `catalog.shared` が未設定または無効な場合、メインペインには empty state（[`docs/design-principles.md`](../design-principles.md#中身のない一覧とビュー)）を表示し、共有ライブラリが必要なビュー（「共有アセット」「検索」「取り込み」「合成フォント」「プロジェクトテンプレート」の登録欄等）では empty state 内に「共有ライブラリが設定されていません。」の説明とともに「フォルダを選ぶ…」と「フォルダを作る…」を直接提示する。
「Emet」「プラグイン」「画像」などワークスペース側の項目や「用途別」を表示しているときは一覧自体は維持しつつ、共有ライブラリへの追加やドロップが伴う操作を選んだ場合およびエラー文面から「管理」または設定アクションへ誘導する。
起動後初回にライブラリを開いたときのネイティブダイアログ自動表示と起動中 1 回制限（[ADR 0152](0152-prompt-for-a-missing-shared-library.md)）はそのまま維持する。

### 一時的ドロップオーバーレイと通知（T4）

常設フッターの `.resource-library-drop` を削除し、通常時は一覧と詳細ペインを下端まで伸ばす。
取り込みのボタン操作は「取り込み」カテゴリのツールバー右端（「フォントや ZIP を選ぶ…」）へ常設する。

ファイルをドラッグしてライブラリ画面上へ入ったときだけ、メインエリア全体を覆うドラッグオーバーレイを表示し、現在の宛先（「取り込み」または「共有ライブラリ」）と受け入れ可能な拡張子を明示する。
これをタブ表示および独立ウィンドウの両方で一貫して動かすため、Rust 側の [`on_window_event`](../../src-tauri/src/lib.rs#L4535-L4555) で `tauri::WindowEvent::DragDrop` の `Enter`、`Over`、`Leave`、`Drop` をそれぞれ `aleph:library-native-drag`（状態と座標を含む）および既存の `aleph:library-native-drop` として `main` と `library` ウィンドウへ届ける。
ドロップ先の判定は、従来の狭いフッター矩形（`dropZoneContains(drop, ...)`）ではなくライブラリ画面コンテナの可視領域全体（ただし「テンプレート」および「用途別」では受け入れ対象外としてオーバーレイを出さない）に対して行い、ドロップ後またはウィンドウ外への離脱後にオーバーレイを即座に隠す。
また、HTML5 の `dragenter`、`dragleave`、`drop` によるブラウザ検証フィクスチャ向けフォールバックも備え、テスト時にオーバーレイ表示を再現できるようにする。

ステータス通知（`[data-library-note]`、`[data-ktav-status]`）は空文字のとき非表示（`hidden` および `:empty { display: none; }`）とし、非空のときだけ表示する。
エラー発生時は文字色とアイコン等で視認性を保ち、[ADR 0189](0189-say-what-to-do-next-in-error-messages.md) に従って「何が起きたか」と「次の一手（例: 左下の「管理」から共有ライブラリを設定する等）」を示す。

### WCAG 2.2 AA と狭いウィンドウへの対応

すべてのボタン、サイドバー項目、ツールバー入力欄、セレクトトリガー、ポップオーバー内ボタン、折りたたみ `<summary>` は `min-height: 24px` 以上を確保し、キーボードの `Tab` と `Shift+Tab`、矢印キー（サイドバーツリー内の上下移動）で操作でき、`:focus-visible` の明確なフォーカス輪郭を表示する。
「管理」ボタンには `aria-expanded` と `aria-controls` を付与し、サイドバーと一覧と詳細ペインには適切なランドマークロールおよび `aria-label` を付与する。

画面幅が `660px` 以下の狭い表示（[`app/library-view.css:452`](../../app/library-view.css#L452)、[`775`](../../app/library-view.css#L775)）では、3 ペインが横並びで潰れないよう、左サイドバーを上部のコンパクトなカテゴリ選択帯（または折りたたみメニュー + 「管理」ボタン）に畳み、一覧ペインと詳細ペインを上下 2 段に積んでそれぞれ個別にスクロール可能にする。

### 既存 ADR との関係と文書の更新

- [ADR 0161](0161-refine-shared-library-layout.md): 共有フォルダ操作のヘッダー常設と常設ドロップ領域の要件を、本 ADR により置き換える（`superseded` として記録する）。ただし「共有アセット」の一覧対象を共有ライブラリに限定する `ADR 0161 I1` と、同一まとまり内のコントロール高さをそろえる `ADR 0161 I3` は維持する。
- [ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md): 詳細欄の「見本 → 折りたたみ『機能と可変軸』 → フォント情報」の順を保ちつつ、メタデータ行の簡潔化と「詳細・パス」折りたたみの追加を行うため、`superseded`（`kind: "supplement"`）として補足する。
- [ADR 0171](0171-manage-the-font-specimen-cache.md): 見本キャッシュ容量表示と削除ボタンの配置先を「共有アセット」ヘッダーから「管理」ポップオーバーへ移すため、配置部分を本 ADR で更新する。
- [ADR 0152](0152-prompt-for-a-missing-shared-library.md)、[ADR 0234](0234-put-the-font-detail-actions-beside-the-family-name.md)、[ADR 0305](0305-add-memo-field-to-library-font-info.md)、[ADR 0314](0314-dismiss-popovers-on-outside-press-and-blur.md)、[ADR 0189](0189-say-what-to-do-next-in-error-messages.md): それぞれの不変条件と契約を本 ADR の 3 ペイン構成の中で維持する。
- 実装時には [`docs/specifications.md`](../specifications.md) のライブラリ節を更新し、`AGENTS.md`（[ADR 0272](0272-keep-the-specification-out-of-the-readme.md)）に従って README は変更しない。

## 実装しないこと

- ライブラリのバックエンドコマンド（`library_inventory`、`library_ktav_*`、`library_plan`、`library_apply` 等）のファイル形式や保存先仕様の変更。
- 合成フォント作成フォーム（[`app/library-ktav-compose.ts`](../../app/library-ktav-compose.ts)）や字形ダイアログ（[`app/font-batch-inspect.ts`](../../app/font-batch-inspect.ts)）、用途別パネル（[`app/publication-library.ts`](../../app/publication-library.ts)）の内部機能仕様そのものの変更。
- `LibraryViewState` の永続化項目や別ウィンドウとの状態受け渡しプロトコル（[`app/library-window.ts`](../../app/library-window.ts)）における不要な破壊的変更。
- ドラッグ＆ドロップ以外の方法で新しく一括取り込みできる別種別のファイル形式の追加。

## 不変条件

- I1: 幅が `660px` を超えるとき、ライブラリは左サイドバー（カテゴリツリーと下端固定の「管理」ボタン）、単一ツールバーを載せた中央一覧ペイン、右詳細ペインの 3 ペインを横並びに表示し、`.resource-library-kinds` と `.ktav-font-nav` の横帯を別個に出さない。
- I2: T3 の設定と維持の操作（共有ライブラリパス、`フォルダを選ぶ…`、`フォルダを作る…`、見本キャッシュ容量と `キャッシュを削除`、ウィンドウ切替）は常設ヘッダーに置かず「管理」ポップオーバー内にのみ常駐させ、T4 のドロップ領域はドラッグ中以外に出さず、状態欄は空文字のとき非表示かつ高さ 0 とする。
- I3: 上部ツールバーは現在の種別とモードに対応する検索欄、絞り込み、更新、および最大一つの文脈主操作だけを 1 行（折り返し時は同グループの高さ統一を維持）で表示し、すべての対話要素は `min-height >= 24px` と `appearance: none`（独自セレクト、ボタン、単行入力）を満たす。
- I4: `catalog.shared` が `null` または利用不能なとき、共有ライブラリを必要とするビューの中央領域には empty state と「フォルダを選ぶ…」「フォルダを作る…」のボタンを直接表示し、起動後初回表示の自動ダイアログ 1 回制限（[ADR 0152](0152-prompt-for-a-missing-shared-library.md)）を保つ。
- I5: 左サイドバー下端の「管理」ボタンは一覧やカテゴリツリーのスクロール量にかかわらず常に画面内で押下でき、1 回の押下で「管理」ポップオーバーを開いて `aria-expanded` を `"true"` にし、[`dismissOnOutside`](../../app/ui/dismiss.ts#L102-L151) による外側押下、`window.blur`、非変換中の `Escape`、またはトリガー再押下で閉じて `aria-expanded` を `"false"` に戻す（`Escape` 時はトリガーへフォーカスを戻す）。
- I6: フォント詳細ペインは、先頭行にファミリー名と操作ボタン（[ADR 0234](0234-put-the-font-detail-actions-beside-the-family-name.md)）、続けて `--text-2` の 1 行補助メタデータ、見本領域、折りたたみ `<details>`（「機能と可変軸」「詳細・パス」）、および「フォント情報」配下の `[data-ktav-memo]`（[ADR 0305](0305-add-memo-field-to-library-font-info.md)）をこの順に配置し、一覧と詳細ペインはそれぞれ独立してスクロールする。
- I7: ファイルドラッグがライブラリ上にある間だけドロップオーバーレイを表示して離脱またはドロップで即座に消し、受け入れ可能種別の表示中にライブラリ領域内へドロップされたファイルを取り込み処理へ渡す。

境界の入力は次のとおりである。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 通常のウィンドウ幅（1120×810）でライブラリを開く | 左サイドバー、ツールバーと一覧、右詳細の 3 ペインが表示され、常設ドロップバーは無く、状態欄は非表示である | I1, I2, I3 |
| 共有ライブラリが `null` の状態で「取り込み」や「共有アセット」を開く | 初回自動ダイアログ後は、メイン領域の empty state に「フォルダを選ぶ…」「フォルダを作る…」が出る | I4 |
| 一覧が 80 件あり最下部までスクロールした後、左サイドバーの「管理」を押す | スクロールせずに 1 クリックで「管理」ポップオーバーが開き、キャッシュ削除とフォルダ設定を押せる | I2, I5 |
| 「管理」ポップオーバーを開いた状態で外側をクリック、または非変換 `Escape` を押す | ポップオーバーが閉じ、`aria-expanded="false"` になり、`Escape` 時は「管理」ボタンにフォーカスが戻る | I5 |
| フォント詳細でファミリー名、1 行メタデータ、見本、折りたたみ、メモ欄の順を確認する | 見本が折りたたみや詳細パスより上に大きく表示され、メモ欄が「フォント情報」配下に保たれる | I6 |
| 「取り込み」または「画像」でファイルをライブラリ領域へドラッグして離脱、またはドロップする | ドラッグ中のみオーバーレイが出て、離脱で消え、ドロップで取り込みが実行されてオーバーレイが消える | I7 |
| 画面幅を 660 px 以下に狭める | 左ナビゲーションが上部へ畳まれ、一覧と詳細が縦積みに切り替わり、重なりやはみ出しなく操作できる | I1, I3 |

## 受けいれ条件

- A1: macOS の Tauri デバッグ版でライブラリをタブおよび独立ウィンドウ（720×560 以上）で開き、左サイドバーで全カテゴリとフォント 4 モードを切り替え、単一ツールバーのみを使って検索、絞り込み、および種別主操作が機能すること。
- A2: 共有ライブラリ未設定で開いたときに初回ダイアログをキャンセルしても、メイン領域の empty state から共有ライブラリを設定して即座に一覧と右詳細（見本、折りたたみ、およびメモ）を確認できること。
- A3: 一覧を最後までスクロールした状態から 1 クリックで「管理」ポップオーバーを開き、見本キャッシュの削除、共有ライブラリの変更、および別ウィンドウ切替を実行でき、外側押下、`window.blur`、および `Escape` で閉じること。
- A4: Finder からフォント、ZIP、画像、Emet、Wasm をライブラリ画面上へドラッグするとドラッグ中だけオーバーレイが表示され、ドロップで登録と取り込みが完了し、660 px 以下の狭い幅およびキーボード操作のみで全操作に到達できること。

## テスト設計

単体テストと WebKit フィクスチャテストで不変条件 `I1`〜`I7` を検証し、テスト名には `ADR 0318 I<番号>: ` を付ける。

- [`app/library-view-model.test.ts`](../../app/library-view-model.test.ts): `scope.onchange` と `filters()` の既存契約（`ADR 0136 I2`）を維持しつつ、種別とフォントモードに応じたツールバー構成判定ヘルパーをテストする（`I3`）。
- [`app/library-ktav.test.ts`](../../app/library-ktav.test.ts): `fontInfoSectionMarkup` と `detailMarkup` の並び（見出し、操作ボタン、1 行メタデータ、見本、折りたたみ `<details>`、およびメモ欄）をテストし、既存の `ADR 0305` テストも引き続き通ることを確かめる（`I6`）。
- [`app/font-batch-inspect.test.ts`](../../app/font-batch-inspect.test.ts): 新しいサイドバー、ツールバー、管理ポップオーバーのコントロールが `min-height >= 24px` と `appearance: none` を満たす CSS 規則を検査する（`I3`）。
- [`app/fixtures/library-layout.ts`](../../app/fixtures/library-layout.ts): WebKit 実行環境で 3 ペインの幾何配置（`I1`）、常設ドロップバー不在と状態欄非表示（`I2`）、ツールバー同一行の高さ揃え（`I3`）、`catalog.shared === null` 時の empty state（`I4`）、スクロール後の「管理」ポップオーバー 1 クリック開閉と `dismissOnOutside` による外側押下、`Escape`、`blur` 解除および `aria-expanded`（`I5`）、660 px 以下のレスポンシブ折り返し（`I1`）、およびドラッグオーバーレイの表示と解除（`I7`）を検証する。
- [`app/fixtures/catalog-specimen.ts`](../../app/fixtures/catalog-specimen.ts): 詳細ペイン内の `ADR 0234` および `ADR 0169` 関連のレイアウト検証が 3 ペイン環境でもすべて通ることを確認する（`I6`）。
- `src-tauri`: `DragDropEvent::Enter` / `Over` / `Leave` / `Drop` のイベント変換ヘルパーに対するユニットテストを追加する（`I7`）。

`A1`〜`A4` は macOS の Tauri デバッグ版で実機起動し、タブ表示、独立ウィンドウ（1120×810 および 720×560）、660 px 未満の狭いタブ幅、Finder からの実ファイルドラッグ＆ドロップ、およびキーボード操作によって手で確認する。

## トレードオフ

3 ペイン化により左サイドバー（`~190px`）が常時表示されるため、中央一覧と右詳細が使える横幅は従来より `190px` 狭くなる。
ただし、独立ウィンドウの最小幅は `720px`、既定幅は `1120px`であり、左 `190px` を除いても中央と右に `530px` から `930px` 以上を確保でき、さらに `660px` 以下では縦積みと上部ナビゲーションへ退避することで実用性を保てる。
一方で、従来の 5 段ヘッダーと常設フッターが消えることで縦方向の見通しと表示件数は大幅に向上する。

T3 の設定と維持の操作を「管理」ポップオーバーへ集約することで、共有ライブラリの現在パスは常時視界には出なくなる。
代わりに、未設定時は empty state へ直接提示し、設定済み時は 1 クリックでポップオーバーからパス確認、変更、キャッシュ削除へ届く設計とし、日常の閲覧体験を優先した。

### 未決事項

- プラグインカテゴリのツールバー右端の文脈主操作は、本 ADR では「プラグインを追加…」のドロップダウンメニューに「Aleph プラグインを追加…」と「Golem 用 Wasm を追加…」をまとめる案を採っているが、ボタンを 2 つ並べるほうがよい場合は実装前に選択する。
- ドラッグ＆ドロップのオーバーレイは Tauri の `WindowEvent::DragDrop(Enter/Over/Leave)` を Rust から送信する前提としているが、WebView 内の位置座標を細かく出し分けるかウィンドウ全体を一律のドロップ受付面とするかは実装時の WKWebView 挙動確認で確定してよい。

## 参考文献

- [デザインの原則](../design-principles.md)
- [ADR 0136](0136-manage-resources-across-workspaces.md)
- [ADR 0137](0137-detach-the-library-window.md)
- [ADR 0152](0152-prompt-for-a-missing-shared-library.md)
- [ADR 0161](0161-refine-shared-library-layout.md)
- [ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md)
- [ADR 0171](0171-manage-the-font-specimen-cache.md)
- [ADR 0189](0189-say-what-to-do-next-in-error-messages.md)
- [ADR 0234](0234-put-the-font-detail-actions-beside-the-family-name.md)
- [ADR 0272](0272-keep-the-specification-out-of-the-readme.md)
- [ADR 0305](0305-add-memo-field-to-library-font-info.md)
- [ADR 0314](0314-dismiss-popovers-on-outside-press-and-blur.md)
