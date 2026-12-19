# ADR 0316: 下部パネルの Emet REPL に LSP 連携と補完を追加する

Status: accepted-pending

## 文脈

[ADR 0068](0068-emet-repl-panel.md) で下部パネルに Emet REPL を追加し、[ADR 0307](0307-syntax-highlight-emet-repl.md) で字句シンタックスハイライト、[ADR 0308](0308-persist-emet-repl-history.md) で最大 20,000 件の永続入力履歴を整備した。
しかし現在の入力欄（`app/emet-repl.ts`）は素の `<textarea>` と背面ハイライト層のみで構成され、定義済み関数や標準関数の補完、型ホバー、入力中のインライン診断を利用できない。

そのため、プロジェクトの原稿ファイルや `git status` を一切汚さずに、Emet REPL の入力欄へ `golem lsp` を用いた補完、ホバー、およびインライン診断の仕組みを導入する。
本 ADR は、仮想ドキュメントの同期とオフセット変換、補完ポップアップの UI とキー競合解決、ホバーと診断の再利用、LSP 非稼働時のフォールバック、および非同期応答の破棄規則を定める。

## 調査した事項

調査対象は Aleph のコミット `afc580a7942def77bbd87fe5a1ced72c032e186f`、ローカルの `golem 0.1.0-rc4`（`/Users/tett23/.local/bin/golem`）、および Golem の `modules/golem-lsp/` ソースである。

まず、Aleph の REPL 実装を確認した。
`app/emet-repl.ts:343-349` は `<pre class="er-highlight">` と `<textarea class="er-input">` を重ね、同一の `font`、`line-height`、`white-space: pre-wrap`、`overflow-wrap: anywhere` を共有している（`app/style.css:1299-1302`）。
`src-tauri/src/emet_repl.rs:42-46` はセッションごとに受け入れた宣言群 `declarations: Vec<String>` を保持し、評価時は `entry.declarations.join("\n\n")` の後ろに `\n\n` を挟んで `request.input` を連結して `golem repl emet` へ渡す（`src-tauri/src/emet_repl.rs:327-331`）。
また、`src-tauri/src/emet_repl.rs:339-341` は標準出力が空のとき宣言として `entry.declarations` に追加し、`ReplResponse::Value("定義しました")` を返す。

次に、Aleph の既存 LSP 基盤と UI 共通部品を確認した。
`src-tauri/src/lsp.rs:46-78` の `Servers::start` は `temporary = true` を指定するとプロジェクト用スロットと分離した専用スロットで `golem lsp` を起動できる。
ただし `src-tauri/src/lib.rs:4034-4038` の `lsp_start` は `may(&app, &cwd.to_string_lossy(), RD)?` で読み込み権限を検査するため、一時キャッシュディレクトリなどを渡す場合は許可範囲または専用コマンドの設計が必要になる。
`app/ui/dom.ts:8` は [ADR 0314](0314-dismiss-popovers-on-outside-press-and-blur.md) の `dismissOnOutside` を再エクスポートし、`app/ui/dismiss.ts:70` は IME を考慮した LIFO スタックの `pushEscapeHandler` を提供する。
`app/editor/canvas-trial/completion.ts:10,35-84` の `createCompletion` は `COMPLETE_DELAY = 120` と、要求番号 `seq`、テキスト版数 `revision`、選択移動回数 `moves`、IME 変換中フラグによる古い応答破棄を実装している。
`app/ed/lang.ts:71-72` は Emet のキーワード正規表現 `EMET_KEYWORDS` を定義している。
`app/style.css:466-477` および `app/style.css:1388-1395` は [ADR 0301](0301-scroll-and-wrap-editor-hover-content.md) に基づく `.ed-popup`、`.editor-hover`、`.hover-excerpt` の折り返しとスクロールのスタイルを定義している。
`app/style.css:497-500` の `.ed-complete` は行の高さ上限や `min-height: 24px` を指定していない。

さらに、`golem lsp` のソースと実機応答（`golem 0.1.0-rc4`）を確認した。
検証した事実は次のとおりである。

- `initialize` の応答能力（実機確認）: `completionProvider` は `{"resolveProvider": false, "triggerCharacters": ["[", " "], "workDoneProgress": false}` であり、`.` と `:` はトリガー文字に含まれない（`Golem/Lsp/Server.hs:236`）。`hoverProvider` は `{"workDoneProgress": false}` である。
- URI 解決（`Golem/Lsp/Server.hs:637-658` と実機確認）: `route` は `uriToFilePath` を呼ぶため、`emet-repl://` のような非 `file://` スキームの仮想 URI は無視され、補完は `[]`、ホバーは `null` になった。`file://` スキームで拡張子が `.emet` の URI であれば、ディスク上にファイルを作成せず `manifest.toml` が無い空ディレクトリでも `didOpen` の VFS オーバーレイ（`wsOverlay`）だけで補完とホバーが応答した。
- デバウンス（`Golem/Lsp/Server.hs:78-79,845-851`）: サーバー側は `didOpen` と `didChange` の後に `debounceMicros = 100000`（100 ms）待ってから `updateFile` を実行する。待機せずに `textDocument/completion` を送ると空配列 `[]` が返り、待機後に送ると候補が返った。
- 補完形式と種別（`Golem/Lsp/Server.hs:530-548,1123-1139` と `Golem/Lsp/Features.hs:2257-2287`）: 応答は `CompletionList` ではなく `CompletionItem[]` 配列である。`.emet` の補完では `label` と `kind` が返り、`detail` は `eicDetail` があるときだけ付くが、`documentation` は `Features.hs:2283` で落とされる。実機で `double :: Int -> Int` を含む入力から `doub` を補完すると `[{"kind": 3, "label": "double"}]` が返った。
- 裸の式と束縛（実機確認）: 受け入れ済み宣言に続けて `_repl_probe = ma` のように一時束縛で包むと、`map`、`maybe`、`max`、`maxBound`、`mapM` など標準関数の候補が返った。一方、`didOpen` で `_repl_probe = ma` を送った後に `didChange` で裸の式 `doub` へ書き換えて 0.3 秒後に補完すると、前の版の一時束縛名 `_repl_probe` が候補として返った（`didChange` で構文が不完全な版を送ったときの再索引化の遅れまたはキャッシュ挙動。原因の詳細は未確認）。新規 `didOpen` で裸の式 `doub` を送った場合は `[{"kind": 3, "label": "double"}]` が返った。
- ホバー形式（`Golem/Lsp/Server.hs:578-580` と実機確認）: 応答は `MarkupContent { kind: "plaintext", value }` または `null` であり、実機で `double` のホバーは ``"`double :: Int -> Int`"`` を返した。位置計算はいずれも UTF-16 である（`Golem/Lsp/Features.hs:473-476`）。
- 診断の制限（`Golem/Lsp/Workspace.hs:266-268,384-417` と実機確認）: `refreshLoose` の対象は `.gm` のみであり、`diagnosticsFor` はプロジェクト外の単独 `.emet` の診断を含まない。実機の空ディレクトリでは `manifest.toml` の `G03016`（`manifest.toml がありません`）だけが `publishDiagnostics` で送信され、`session.emet` 宛の診断は送信されなかった。
- プロジェクト側 LSP との干渉（`Golem/Lsp/Workspace.hs:310` と `Golem/Lsp/Features.hs:467-471`）: プロジェクト用の `golem lsp` に REPL の `.emet` を送ると `emetProjectFiles` に混入し、`didClose` のたびに `fullEvaluate` が走る。

なお、`golem-emet` 側の `Golem/Emet/Embed.hs:37-46` には `ideLint`、`ideHover`、`ideCompletions` 等があるが、`golem-lsp` の `publishDiagnostics` から単独 `.emet` の診断を返す経路は `golem 0.1.0-rc4` には存在しない。

## 実装すること

### 1. 専用 LSP セッションと仮想ドキュメント同期

プロジェクト用 `golem lsp` との干渉を避けるため、REPL 専用に `temporary = true` の `golem lsp` プロセスを 1 つ起動する。
ルートディレクトリはアプリ管理の隔離ディレクトリ（例: アプリキャッシュ配下の `emet-repl-lsp/`）とし、Rust 側に REPL 専用 LSP 起動コマンド（または `may()` の許可例外）を用意して、プロジェクトが開かれていない状態でも起動できるようにする。
ドキュメント URI は `file://<repl_dir>/session-<id>.emet` とし、ディスク上には `.emet` ファイルも `manifest.toml` も一切書き出さない。

受け入れ済み宣言の正本は Rust 側の `ReplSession.declarations` とする。
`emet_repl_eval` の応答（または専用メタデータ）で宣言数が変わったことをフロントエンドへ明示的に伝え、日本語の表示文字列 `"定義しました"` の比較に頼らない。
LSP へ同期する仮想ドキュメントは、受け入れ済み宣言を `\n\n` で結合したプレリュード部の後ろに `\n\n` と現在の入力部を連結して組み立てる。

入力部が宣言ではなく式として評価中と判断できる場合（行内にトップレベルの `::` や `=` 定義がなく、`import` 等で始まらない単一式など）は、先頭行を固定の非公開名 `__aleph_repl_input__ = ` で包む。
この接頭辞で包むときは、入力 `<textarea>` の 0 始まり行と UTF-16 列を仮想ドキュメントの行と列へ双方向に変換し、逆変換ではプレリュード部の行や接頭辞内の列を範囲外として除外する。
さらに、補完候補の受け取り時に内部束縛名 `__aleph_repl_input__`（および以前の接頭辞に一致する内部名）を無条件に除外する。

セッションのリセット時または終了時、およびウィンドウを閉じるときは、`textDocument/didClose` を送ってから専用 `golem lsp` プロセスを停止する。
リセットで新しいセッションを開く場合は新しい `<id>` の URI を使い、前のセッションの一時束縛やキャッシュが残らないようにする。

### 2. 非同期同期と古い応答の破棄

`didChange` の同期は `COMPLETE_DELAY = 120` ms（[ADR 0236](0236-make-the-canvas-editor-the-only-editor.md) の `app/editor/canvas-trial/completion.ts:10` に準拠）でデバウンスし、入力操作を LSP の応答待ちで絶対にブロックしない。
クライアント状態として `sessionEpoch`（リセットやクローズで増加）、`revision`（入力本文または宣言集合の変更で増加）、`selectionSeq`（キャレット位置の変更で増加）、および `requestSeq`（各要求ごとに増加）を保持する。
補完、ホバー、および診断の応答を受け取ったとき、現在の `sessionEpoch`、`revision`、`selectionSeq`、`requestSeq` のいずれかが一致しない場合、または IME 変換中の場合は、その応答を破棄して UI を更新しない。

### 3. 補完ポップアップの UI と操作

補完要求の発火条件は次のとおりとする。
ただし IME 変換中（`isComposingKeyEvent(e, composing)` が真）はいかなる発火も候補操作も行わない。

- 識別子文字（`[A-Za-z0-9_']`）の追加入力（120 ms デバウンス）。
- `.` の入力（120 ms デバウンス）。
- `::` の 2 文字目の `:` の入力（120 ms デバウンス）。
- `Ctrl+Space` の明示的な押下（0 ms 遅延）。

ポップアップはカスタム DOM で描画し、ネイティブの `<select>` や `<datalist>` は使わない。
要素には `role="listbox"`、各候補行には `role="option"` と `aria-selected`、入力欄には `aria-controls`、`aria-expanded`、`aria-activedescendant` を付与する。
各候補行は WCAG 2.2 の最小ターゲット寸法を満たす `min-height: 24px` とし、一覧には `max-height` と `overflow-y: auto` を指定して、選択移動時に `scrollIntoView({ block: "nearest" })` で可視範囲へ追従させる。
各候補行のクリックは `mousedown` で `preventDefault()` を呼んで `<textarea>` のフォーカスを保ったまま確定する。

ポップアップの表示位置は、`<textarea>` と同一のフォント、行高、余白、`white-space: pre-wrap`、`overflow-wrap: anywhere`、`scrollTop`、`scrollLeft` を共有する計測用ミラー層（[ADR 0307](0307-syntax-highlight-emet-repl.md) の `.er-highlight` と同規約）のキャレット矩形から求める。
画面下端に収まらない場合はキャレットの上側へ反転し、左右はビューポート内にクランプする（`app/ed/panels.ts:21-31` の `placePopup` と同じ方針）。

ポップアップを閉じる操作は [ADR 0314](0314-dismiss-popovers-on-outside-press-and-blur.md) の `dismissOnOutside`（`app/ui/dom.ts`）に統一し、`pointerdown`、`mouseup`、`window.blur`、および IME を考慮した LIFO の `Escape` を一つのライフサイクルで管理する。
`anchor` には `.er-input-wrap`（入力欄とハイライト層のコンテナ）を渡し、入力欄内のクリックでちらつくのを防ぐ。

キー入力の競合は次の表の優先順で解決する。

| キー操作 | 補完ポップアップ表示中 | 補完ポップアップ非表示時 |
| --- | --- | --- |
| IME 変換中（全キー） | 介入しない（候補確定や移動もしない） | 介入しない（[ADR 0068](0068-emet-repl-panel.md) I4） |
| `ArrowUp` / `ArrowDown` | 候補の選択を移動し `preventDefault()`。履歴移動は行わない | 既存どおり `shouldNavigateHistory` で履歴移動（[ADR 0308](0308-persist-emet-repl-history.md)） |
| `Enter`（修飾なし） | 選択中の候補を挿入して閉じる。REPL 送信は行わない | REPL へ送信（[ADR 0068](0068-emet-repl-panel.md)） |
| `Shift+Enter` | ポップアップを閉じ、改行を入力する | 改行を入力する |
| `Tab` | 選択中の候補を挿入して閉じ `preventDefault()` | 既定のフォーカス移動 |
| `Escape`（変換外） | ポップアップだけを閉じる（[ADR 0314](0314-dismiss-popovers-on-outside-press-and-blur.md) LIFO）。入力は消さない | 既存どおり何もしない |
| `Ctrl+C` | ポップアップを閉じ、入力を取り消す（[ADR 0068](0068-emet-repl-panel.md) I5） | 入力を取り消す |

### 4. ホバーとインライン診断

ホバーは、入力欄内の識別子上でのポインタ停止（計測用ミラー層でポインタ座標を UTF-16 オフセットへ変換）またはキーボードの明示操作で `textDocument/hover` を発行する。
キーボードのショートカット割り当ては確認事項で定める。
表示には [ADR 0301](0301-scroll-and-wrap-editor-hover-content.md) のスタイル方針（`.ed-popup`、`.editor-hover`、`.editor-hover-content` の高さ上限とスクロール、`overscroll-behavior: contain`、`.hover-excerpt` の `white-space: pre-wrap; overflow-wrap: anywhere;`）を再利用し、閉じる処理は [ADR 0314](0314-dismiss-popovers-on-outside-press-and-blur.md) の `dismissOnOutside` を使う。
返された `MarkupContent` の本文は HTML エスケープしたうえで表示し、コード片が含まれる場合は `highlightEmetHtml`（[ADR 0307](0307-syntax-highlight-emet-repl.md)）で色付けする。

診断の `publishDiagnostics` は、現在の REPL セッションの `.emet` URI と完全一致する通知だけを受け入れる。
`manifest.toml` など別 URI の診断（`G03016` 等）はすべて無視する。
受け入れた診断の範囲（UTF-16 行と列）は入力部へ逆変換し、プレリュード部や入力末尾より外を指す診断は破棄する。
入力部へ写像された診断は、`.er-highlight` 背面層（[ADR 0307](0307-syntax-highlight-emet-repl.md)）に波線付きの `span` として重ねて描画し、全テキストを HTML エスケープする。
`golem 0.1.0-rc4` では単独 `.emet` の診断が送信されないため、その間はインライン診断領域を空に保ち（評価時のエラー診断表示は [ADR 0068](0068-emet-repl-panel.md) のまま維持）、Golem 側が単独 `.emet` の `publishDiagnostics` に対応した時点でそのまま表示される構造にする。

### 5. フォールバック

`golem` が未導入、専用 `golem lsp` が起動失敗または終了、あるいは要求がタイムアウトした場合でも、REPL 本体の入力と評価、および履歴ナビゲーション（[ADR 0308](0308-persist-emet-repl-history.md)）はエラー停止せずに動作を続ける。
補完はクライアント側のフォールバックとして、`app/ed/lang.ts:71-72` の `EMET_KEYWORDS` に含まれる Emet 予約語と、受け入れ済み宣言から抽出した識別子を前方一致で候補に出す。
フォールバック時は入力を妨げる警告モーダルやエラー行を出さない。

## 実装しないこと

- プロジェクト内の `.gm` や `.emet` ファイルへの書き込み、または一時 `.emet` ファイルのプロジェクトディレクトリへの配置。
- プロジェクト用 `golem lsp` プロセスの `wsOverlay` への REPL バッファ混入。
- `golem 0.1.0-rc4` における評価コマンド `emet_repl_eval` の入力中の投機的呼び出し（副作用や負荷を避けるため）。
- Golem 本体への LSP 拡張の実装（単独 `.emet` の `publishDiagnostics` 対応は別リポジトリの課題とする）。
- 補完スニペットの展開（`snippetSupport: false` を維持する）。
- [ADR 0272](0272-keep-the-specification-out-of-the-readme.md) に基づく README の編集（実装時は `docs/specifications.md` のみを更新する）。

## 型とデータ構造

`app/emet-repl-lsp.ts`（新規モジュール案）に純粋なオフセット変換、応答フィルタ、およびフォールバック補完を置く。

```ts
export type ReplVirtualDoc = {
  /** 仮想ドキュメント全文（受け入れ済み宣言 + 区切り + 入力部） */
  text: string;
  /** 入力部先頭が仮想ドキュメントの何行目（0 始まり）から始まるか */
  inputStartLine: number;
  /** 入力部 1 行目の先頭に付与した接頭辞の UTF-16 長（裸の式のとき `__aleph_repl_input__ = `.length、それ以外は 0） */
  firstLinePrefixLen: number;
  /** 除去すべき内部束縛名 */
  internalName: string | null;
};

export type Utf16Pos = { line: number; character: number };
export type Utf16Range = { start: Utf16Pos; end: Utf16Pos };

export type ReplCompletionItem = {
  label: string;
  kind?: number;
  detail?: string;
  source: "lsp" | "keyword" | "local";
};

export type ReplDiagnostic = {
  range: Utf16Range;
  severity: number;
  message: string;
  code?: string;
};

export type ReplRequestStamp = {
  sessionEpoch: number;
  revision: number;
  selectionSeq: number;
  requestSeq: number;
};

export type ReplLspBridge = {
  start: (sessionId: string) => Promise<{ uri: string; ready: boolean }>;
  sync: (uri: string, version: number, text: string) => void;
  complete: (uri: string, pos: Utf16Pos) => Promise<ReplCompletionItem[]>;
  hover: (uri: string, pos: Utf16Pos) => Promise<string | null>;
  close: (uri: string) => Promise<void>;
  onDiagnostics: (handler: (uri: string, diagnostics: ReplDiagnostic[]) => void) => () => void;
};
```

Rust 側 `src-tauri/src/emet_repl.rs` の応答（または `EvalResponse` 拡張）には、受け入れ済み宣言の更新をフロントエンドが正確に知るための `declarations_changed: bool` または `declarations: Vec<String>` を追加できるようにする（詳細は実装時に既存 IPC 型 `EmetReplResponse` の後方互換性を保って決める）。

## 不変条件

- I1: 仮想ドキュメント同期と LSP の起動と停止は、プロジェクト配下のすべてのファイル、および REPL 専用ディレクトリ配下の `.emet` ファイルと `manifest.toml` を一切作成、変更、削除しない。
- I2: `inputToVirtualPos` と `virtualToInputPos` は、入力部範囲内のすべての UTF-16 位置（サロゲートペアを含む）について往復一致し、プレリュード部および接頭辞内の位置は `null` を返す。
- I3: `sessionEpoch`、`revision`、`selectionSeq`、`requestSeq` のいずれかが現在値と異なるか、IME 変換中である応答は、補完候補、ホバー、および診断のどれにも反映されない。
- I4: 補完ポップアップに内部束縛名（`__aleph_repl_input__`）は決して現れない。
- I5: 補完ポップアップ表示中に `ArrowUp`、`ArrowDown`、`Enter`、`Tab` を押しても、履歴移動（[ADR 0308](0308-persist-emet-repl-history.md)）や REPL 送信は実行されない。
- I6: IME 変換中（`isComposing` または `keyCode === 229`）は、補完の発火、選択移動、確定、および `Escape` 閉じのいずれも実行されない。
- I7: 補完ポップアップの各候補行は高さ `24px` 以上を持ち、`Escape`（変換外）、外側押下、`window.blur` のいずれかで [ADR 0314](0314-dismiss-popovers-on-outside-press-and-blur.md) の共通ライフサイクルを通して閉じ、解除後にリスナーが残らない。
- I8: `publishDiagnostics` のうち REPL セッション URI 以外の通知（`manifest.toml` など）は破棄され、ホバー本文およびインライン診断の文字列はすべて HTML エスケープされて描画される。
- I9: `golem lsp` が利用不可、起動失敗、またはタイムアウトの状態でも、入力と評価と履歴移動は止まらず、`EMET_KEYWORDS` によるキーワード補完が動作する。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 宣言 2 行と空行の後、裸の式 `f x` を先頭接頭辞付きで同期 | `inputToVirtualPos(0, 2)` が `(3, prefixLen + 2)` を返し、逆変換が `(0, 2)` を返す | I2 |
| プレリュード行（`line < inputStartLine`）または接頭辞内の列を指す診断 | `virtualToInputRange` が `null` を返し描画しない | I2, I8 |
| 補完応答の返却前に 1 文字追加またはキャレット移動またはリセット | 古い応答は破棄されポップアップは更新されない | I3 |
| LSP が `__aleph_repl_input__` と `map` を返す | ポップアップには `map` のみ表示される | I4 |
| ポップアップ表示中に `ArrowUp`、`Enter`、`Tab` | 候補移動または挿入のみ起き、履歴移動と REPL 送信は起きない | I5 |
| ポップアップ非表示中に先頭行で `ArrowUp`、`Enter` | 履歴移動および REPL 送信が従来どおり起きる | I5 |
| IME 変換中に `Enter`、`Escape`、識別子確定前の入力 | 補完の発火、確定、閉じのいずれも起きない | I6 |
| ポップアップ表示中に外側 `pointerdown`、`window.blur`、変換外 `Escape` | ポップアップが閉じ、入力本文は維持される | I7 |
| `manifest.toml` 宛の `G03016` 診断通知 | 無視され REPL のインライン診断に出ない | I8 |
| 診断またはホバー本文に `<script>` を含む | HTML エスケープされてテキストとして描画される | I8 |
| `golem lsp` の起動が拒否された状態で `im` を入力 | エラー停止せず `import` などのキーワード候補が出る | I9 |
| セッションのリセットとウィンドウクローズ | `didClose` が送られ、プロジェクトディレクトリに差分が出ない | I1 |

## 受けいれ条件

- A1: プロジェクトを開いていない状態でも、REPL で宣言した関数名と標準関数が補完ポップアップに並び、クリックまたは `Enter` / `Tab` で挿入できる。
- A2: 入力中のシンボルに対するホバーが [ADR 0301](0301-scroll-and-wrap-editor-hover-content.md) の折り返しとスクロールで表示され、[ADR 0314](0314-dismiss-popovers-on-outside-press-and-blur.md) の規則で閉じられる。
- A3: `golem lsp` を停止または未導入にした環境でも、Emet キーワード補完と永続履歴が動作し、エラーで入力不能にならない。
- A4: 補完やホバーを繰り返し使った前後で、`git status` とプロジェクトディレクトリ内に REPL 起因のファイルや変更が現れない。

## テスト設計

単体テストは `app/emet-repl-lsp.test.ts`（または `app/emet-repl.test.ts` の追記）に配置し、テスト名に不変条件番号を含める。

- `ADR 0316 I1: リセットとクローズで didClose を送り一時ファイルを書かない`（モック bridge による送信順序とクリーンアップ確認）。
- `ADR 0316 I2: inputToVirtualPos と virtualToInputPos が宣言付きと接頭辞付きとサロゲートペアで往復一致する`。
- `ADR 0316 I3: revision、selectionSeq、sessionEpoch、requestSeq の不一致および IME 変換中の応答を破棄する`。
- `ADR 0316 I4: 内部束縛名 __aleph_repl_input__ を補完候補から除外する`。
- `ADR 0316 I5: ポップアップ表示中の ArrowUp、ArrowDown、Enter、Tab は履歴移動と送信を抑止する`。
- `ADR 0316 I6: IME 変換中のキーイベントは補完の発火、移動、確定、閉じを行わない`。
- `ADR 0316 I7: 候補行 min-height が 24px 以上で dismissOnOutside により閉じ解除後に反応しない`。
- `ADR 0316 I8: 別 URI の診断を破棄し診断とホバー文字列を HTML エスケープする`。
- `ADR 0316 I9: LSP 利用不可時に EMET_KEYWORDS のフォールバック補完を返し入力を止めない`。

実機確認（`ADR 0316 A1` から `A4`）は macOS の Tauri 版ビルドで、プロジェクト未開放時と開放時の双方について、補完挿入、ホバー表示とスクロール、IME 変換、`golem` 未設定時のフォールバック、および `git status` 無汚染を手動で確認する。

## トレードオフ

REPL 専用の `temporary = true` な `golem lsp` を 1 プロセス起動する構成は、プロジェクト用プロセスとは別にメモリを消費する。
しかし、プロジェクトの `emetProjectFiles` 汚染や `didClose` 時の `fullEvaluate` 誘発、およびプロジェクト未開放時の LSP 停止をまとめて回避できる利点が大きい。

また、裸の式を一時束縛名で包む方式は、内部名のフィルタリングと 1 行目列オフセット変換が必要になる。
それでも `golem 0.1.0-rc4` の実機確認で標準関数（`map`、`maybe`、`max` など）が安定して補完されたため、裸の式のまま送るより実用的である。

### 確認事項

- `golem 0.1.0-rc4` では単独 `.emet` への `publishDiagnostics` が送信されないため、インライン診断を当面は空のままにして Golem 側の対応を待つ方針か、非破壊の別経路（例: 独立サブプロセスでの構文検査）を用意するかを採択前に決める。
- REPL 専用の `golem lsp` 起動について、`lsp_start` の `may()` 検査を緩めるのではなく、Rust 側で `app_cache_dir()` 配下の固定ディレクトリを使う専用 IPC コマンド（`emet_repl_lsp_start` など）を新設する構成でよいか確認する。
- 補完ポップアップ表示中の `Enter` は本 ADR では「候補確定（送信しない）」としているが、`Tab` 確定のみにして `Enter` は送信させたい場合は採択前に指定する。
- キーボードからのホバー表示トリガーは暫定で未固定のため、必要なショートカット（例: `Ctrl+Shift+H` や `Alt+H`）を採択時に指定する。
- プロジェクトで開いている `.emet` ファイルの定義を REPL の補完やホバーから直接参照したいか（本 ADR では隔離を優先し非対応としている）を確認する。

## 参考文献

- [ADR 0009](0009-lsp-and-formatting.md)
- [ADR 0068](0068-emet-repl-panel.md)
- [ADR 0236](0236-make-the-canvas-editor-the-only-editor.md)
- [ADR 0272](0272-keep-the-specification-out-of-the-readme.md)
- [ADR 0282](0282-syntax-highlight-hover-excerpts.md)
- [ADR 0301](0301-scroll-and-wrap-editor-hover-content.md)
- [ADR 0307](0307-syntax-highlight-emet-repl.md)
- [ADR 0308](0308-persist-emet-repl-history.md)
- [ADR 0314](0314-dismiss-popovers-on-outside-press-and-blur.md)
- `golem 0.1.0-rc4`（`Golem/Lsp/Server.hs`、`Golem/Lsp/Features.hs`、`Golem/Lsp/Workspace.hs`、`Golem/Emet/Embed.hs`）
