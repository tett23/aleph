# ADR 0314: 非モーダルのポップオーバーを外側押下、フォーカス喪失、Esc で共通に閉じる

Status: accepted-pending

## 文脈

指示者から、ワークスペース切替メニュー（`data-wsmenu`）を開いたあと Canvas エディタをクリックしてもメニューが閉じないとの報告があった。
一方で、ファイルツリーをクリックしたときは同じメニューが閉じる。

この不具合は、ドロップダウンメニューが外側の押下を `mouseup` だけで監視し、Canvas エディタが `pointerdown` で `preventDefault()` を呼んで互換のマウスイベントを抑止するために起きる。
同じ構造は、他の `pointerdown` 抑止面、`mousedown` だけまたは `mouseup` だけを監視する非モーダルのオーバーレイ、および `<iframe>` 内へのクリックにも潜んでいる。
[ADR 0143](0143-dismiss-context-menus-on-outside-press.md) がコンテキストメニューについて整えた外側押下の仕組みを、すべての非モーダルなポップオーバーへ広げ、`window.blur` と IME を考慮した `Escape` を含めた共通の規約とヘルパーに統一する。

## 調査した事項

調査したコミットは `8eec9aba03bb6406856ffbc6f24cd6e5fb914314` である。

第一の原因は、共通メニュー関数 [`menu`](../../app/ui/dom.ts) のリスナー登録にある。
[`app/ui/dom.ts:156-157`](../../app/ui/dom.ts#L156-L157) は、`context` が真のコンテキストメニューのときだけ `pointerdown`（捕捉フェーズ）を登録し、偽のドロップダウンメニューでは `mouseup`（捕捉フェーズ）だけを登録する。
この動作は [`app/ui/menu-dom.test.ts:119-120`](../../app/ui/menu-dom.test.ts#L119-L120) の `"dropdowns still dismiss on mouseup"` で固定されている。
さらに、`!context` の経路は [`app/ui/dom.ts:100`](../../app/ui/dom.ts#L100) で `e.button !== 0` を検査せず、`Escape`（[`app/ui/dom.ts:138-155`](../../app/ui/dom.ts#L138-L155)）も `window.blur` も持たない。

第二の原因は、`pointerdown` で `event.preventDefault()` を呼ぶ操作面である。
[`app/editor/canvas-trial/view.ts:837-846`](../../app/editor/canvas-trial/view.ts#L837-L846) は主ボタン押下（`!state.composing && event.button === 0 && !event.ctrlKey`）で `event.preventDefault()` を呼ぶため、WKWebView では互換の `mousedown` と `mouseup` が届かない場合がある（[ADR 0143](0143-dismiss-context-menus-on-outside-press.md)）。
同様に、[`app/editor/canvas-gutter/gutter.ts:220-227`](../../app/editor/canvas-gutter/gutter.ts#L220-L227) は印または行番号の領域で `pointerdown` の既定動作と伝播を止め（228 行から 234 行でも `mousedown`、`mouseup`、`dblclick` を止める）、[`app/font-batch-inspect.ts:329-331`](../../app/font-batch-inspect.ts#L329-L331) も `canvas` の `pointerdown` で無条件に `event.preventDefault()` を呼ぶ。
そのため、`mouseup` や `mousedown` に頼るオーバーレイは、これらの操作面を押しても閉じない。

第三の原因は、`<iframe>` 内への操作が親の `document` にイベントとして届かないことである。
Aleph には次の 4 箇所の `<iframe>` がある。

- [`app/preview/epub.ts:19-22`](../../app/preview/epub.ts#L19-L22)：EPUB プレビュー（`sandbox="allow-same-origin"`）
- [`app/difftab/frame.ts:72-74`](../../app/difftab/frame.ts#L72-L74)：差分タブ（`sandbox="allow-scripts"`）
- [`app/plugins/sandbox.ts:10-14`](../../app/plugins/sandbox.ts#L10-L14) と [`app/plugins/sandbox.ts:46-60`](../../app/plugins/sandbox.ts#L46-L60)：プラグイン本体と下部パネル（`sandbox="allow-scripts"`。前者の `spawnPlugin` は 21 行で非表示）
- [`app/preview/error-frame.ts:12-14`](../../app/preview/error-frame.ts#L12-L14)：プレビューのエラー表示（`sandbox=""`）

利用者がこれらの内部をクリックしても親 `document` では `pointerdown`、`mousedown`、`mouseup` のいずれも発火せず、親側で検知できるのは `window` の `blur` である。

`app/` 内の非モーダルなオーバーレイ 9 種類を調べた結果を次の表に示す。

| コンポーネント | 箇所 | 外側押下 | `window.blur` | `Escape`（IME 検査） | 備考 |
| --- | --- | --- | --- | --- | --- |
| ドロップダウンメニュー（`data-wsmenu`、`more-actions`、`format-toolbar`） | [`app/ui/dom.ts:156-157`](../../app/ui/dom.ts#L156-L157) | `mouseup` のみ（`button` 未検査） | なし | なし | 呼出元は [`shell.ts:149`](../../app/ui/shell.ts#L149)、[`shell.ts:171`](../../app/ui/shell.ts#L171)、[`format-toolbar.ts:145`](../../app/editor/format-toolbar.ts#L145)、[`format-toolbar.ts:150`](../../app/editor/format-toolbar.ts#L150) |
| コンテキストメニュー（`menu(..., context)`） | [`app/ui/dom.ts:138-157`](../../app/ui/dom.ts#L138-L157) | `pointerdown` と `mouseup`（`button === 0`） | なし | `m` の `keydown`（なし） | フォーカスが `m` 外だと `Escape` が届かない |
| ドリルダウンメニュー | [`app/ui/drill-menu.ts:273-284`](../../app/ui/drill-menu.ts#L273-L284)、[`318-323`](../../app/ui/drill-menu.ts#L318-L323) | `pointerdown` と `mouseup`（`button === 0`） | なし | 各パネルの `keydown`（なし） | `AbortSignal` で解除 |
| セレクトメニュー | [`app/ui/select-menu.ts:185-210`](../../app/ui/select-menu.ts#L185-L210)、[`252-256`](../../app/ui/select-menu.ts#L252-L256) | `pointerdown` と `mouseup`（`button` 未検査） | なし | `listbox` の `keydown`（なし） | 102 行から 104 行でアンカー再クリックをトグル |
| コマンドパレット | [`app/palette.ts:96-107`](../../app/palette.ts#L96-L107)、[`119-125`](../../app/palette.ts#L119-L125) | `mousedown` のみ | なし | `input` の `keydown`（`isComposing` のみ） | 開いてから 400ms の遅延押下ガードあり |
| 辞書パネル | [`app/dictionary-panel.ts:41-50`](../../app/dictionary-panel.ts#L41-L50) | `mousedown` のみ | なし | `document` 捕捉（なし） | 閉じるとき `target.restore()` を呼ぶ |
| Canvas ホバー | [`app/editor/canvas-trial/hover.ts:203-220`](../../app/editor/canvas-trial/hover.ts#L203-L220) | `mousedown` のみ | あり（`!pinned()`） | `document` 捕捉（あり） | Canvas 本文は [`view.ts:838`](../../app/editor/canvas-trial/view.ts#L838) で `hideHover()` を呼ぶが、他の抑止面は対象外 |
| ビルド設定ポップアップ | [`app/projectbuildmount.ts:262-273`](../../app/projectbuildmount.ts#L262-L273) | `mouseup` のみ（`setTimeout` 登録） | なし | `popup` の `keydown`（なし） | 閉じたときに `outside` が解除されず次の `mouseup` まで残る。277 行でトグル |
| DOM 差分ホバー | [`app/ed/diff-hover.ts:184`](../../app/ed/diff-hover.ts#L184)、[`239-250`](../../app/ed/diff-hover.ts#L239-L250) | なし | あり | `document` 捕捉（あり） | キーボードで開いた場合はポインター移動でも閉じない |

なお、[`app/ed/panels.ts:35-60`](../../app/ed/panels.ts#L35-L60) の補完リストはエディタのキー入力とフォーカス遷移で寿命管理され、独立した外側押下リスナーを持たない。
また、[`app/problemsmount.ts:356`](../../app/problemsmount.ts#L356) の `pointerdown` はシングルクリック遅延のキャンセルでありポップオーバーではない。
[`app/ui/dom.ts:172-185`](../../app/ui/dom.ts#L172-L185) の `choiceDialog` はモーダルダイアログであり、[ADR 0278](0278-separate-choices-from-cancel.md) に従う。

## 実装すること

[`app/ui/dom.ts`](../../app/ui/dom.ts) に、非モーダルのポップオーバーを閉じる共通ヘルパー `dismissOnOutside` を追加する。
このヘルパーは、外側押下、`window.blur`、および `Escape` を一つのライフサイクルにまとめ、解除関数を返す。

外側押下の監視は、`document` の捕捉フェーズで `pointerdown` と `mouseup` の両方を登録する。
`pointerdown` を登録するのは、`preventDefault()` によって互換マウスイベントが抑止される操作面（Canvas エディタ、ガター、`font-batch-inspect`）でも即座に閉じるためである。
`mouseup` を残すのは、オーバーレイタイトルバー付近で `pointerdown` や `mousedown` が `mouseup` より後に届く WKWebView の挙動（[`app/ui/press.ts:1-19`](../../app/ui/press.ts#L1-L19)）でも閉じるためである。
いずれも主ボタン（`e.button === 0`）だけを外側押下として扱い、副ボタン押下（`e.button !== 0`）では閉じない（コンテキストメニューの再表示時の閉じる処理は既存の [`app/ui/context-menu.ts:108-111`](../../app/ui/context-menu.ts#L108-L111) の `contextmenu` 監視が担う）。
外側押下のリスナーは `event.preventDefault()` も `event.stopPropagation()` も呼ばず、クリックが押した先の要素へそのまま届くようにする。

`inside`（単一または複数の要素）および `anchor` に含まれる要素への押下は、外側押下とみなさない。
`anchor` を除外することで、アンカーボタンを再クリックしたときに「閉じてから即座に開き直す」ちらつきを防ぎ、`select-menu` や `buildpop` と同じトグル動作を保てる。
あわせて、`menu()` のドロップダウン（`!context`）は現在開いているドロップダウンのアンカーを記憶し、同じ `anchor` で再度 `menu()` が呼ばれたときは閉じ直して空の追記関数を返すトグル動作にする。
座標判定や遅延押下ガードが必要な箇所のために、任意の述語 `isInside?: (event: MouseEvent) => boolean` と `ignorePress?: (event: MouseEvent) => boolean` を受け付ける。
これにより、ビルド設定ポップアップの `within` 判定と `clientX < 0 || clientY < 0` 除外（[`app/projectbuildmount.ts:236-239`](../../app/projectbuildmount.ts#L236-L239)、[`268`](../../app/projectbuildmount.ts#L268)）、およびコマンドパレットの 400ms 遅延押下ガード（[`app/palette.ts:119-122`](../../app/palette.ts#L119-L122)）を損なわずに移行できる。
コマンドパレットの 400ms ガードでは、遅延押下を無視する間だけ `ignorePress` 内で `event.preventDefault()` を呼び、入力欄のフォーカスを保つ既存の振る舞いを維持する。

フォーカス喪失の監視は、`window.blur` を登録して閉じる。
これにより、別ウィンドウへの切り替えと、EPUB プレビュー、差分タブ、プラグインパネル、プレビューのエラー表示の各 `<iframe>` 内へのクリックでポップオーバーが閉じる。
ピン止め中の Canvas ホバー（[`app/editor/canvas-trial/hover.ts:203-204`](../../app/editor/canvas-trial/hover.ts#L203-L204)）のように外側押下とフォーカス喪失では残しつつ `Escape` では閉じるべき場合は、任意の述語 `canDismiss?: (reason: DismissReason) => boolean` で契機ごとに制御する。

`Escape` の監視は、[ADR 0278](0278-separate-choices-from-cancel.md) と同じ判定（`event.key === "Escape" && !event.isComposing && event.keyCode !== 229`）を使う [`closeOnEscape`](../../app/ui/choice-dialog.ts#L14-L24) の規約に従う。
捕捉フェーズの `window` リスナーは登録順（FIFO）で発火するため、先に開いた非モーダルのポップオーバーが後から開いた別のポップオーバーやモーダルの `Escape` を先に奪わないよう、`dismissOnOutside` が内部に LIFO のスタックを持ち、最上位の有効な項目だけが `Escape` を処理して `preventDefault()` と `stopImmediatePropagation()` を呼ぶ。
`Escape` で閉じたときは、任意の `onEscape` が渡されていればそれを呼び（開く前の要素へのフォーカス復元など）、それ以外は `onDismiss` を呼ぶ。

解除関数を呼ぶか `signal` を abort すると、`pointerdown`、`mouseup`、`window.blur`、および `Escape` スタック登録のすべてを即座に解除する。
解除関数は複数回呼んでも安全（冪等）とし、項目選択、再表示による差し替え、`Escape`、フォーカス喪失、外側押下のいずれの経路で閉じても確実に解除を呼ぶ。

表に挙げた 9 種類のオーバーレイ（ドロップダウンメニュー、コンテキストメニュー、ドリルダウンメニュー、セレクトメニュー、コマンドパレット、辞書パネル、Canvas ホバー、ビルド設定ポップアップ、DOM 差分ホバー）を `dismissOnOutside` へ移行する。
ビルド設定ポップアップの `setTimeout(..., 0)` による遅延登録と、閉じたときにリスナーが残る問題（[`app/projectbuildmount.ts:265-273`](../../app/projectbuildmount.ts#L265-L273)）もあわせて解消する。
[`app/ui/menu-dom.test.ts:119-120`](../../app/ui/menu-dom.test.ts#L119-L120) の古い期待（ドロップダウンが `pointerdown` では閉じないという確認）は、`pointerdown` 単体で閉じ、`mouseup` 単体でも閉じることを確かめる形に更新する。
実装時に `docs/specifications.md` のメニューとポップオーバーの説明を更新する。

## 実装しないこと

- `choiceDialog` や確認ダイアログなどモーダルダイアログの外側押下や `Escape` 方針の変更（[ADR 0278](0278-separate-choices-from-cancel.md) を維持する）。
- `app/editor/canvas-trial/view.ts`、`app/editor/canvas-gutter/gutter.ts`、`app/font-batch-inspect.ts` における `pointerdown` の `preventDefault()` 呼び出しの削除。
- `<iframe>` 内から親へクリック位置を通知する `postMessage` 経路の追加。
- 補完リスト（[`app/ed/panels.ts`](../../app/ed/panels.ts)）のライフサイクル変更。

## 型とデータ構造

[`app/ui/dom.ts`](../../app/ui/dom.ts) に次のオプション型と関数を追加する。

```ts
export type DismissReason = "outside" | "blur" | "escape";

export type DismissOnOutsideOptions = {
  /** ポップオーバー本体（複数パネルを持つ場合は配列）。内部の押下は閉じない。 */
  inside: Node | readonly Node[];
  /** ポップオーバーを開いたアンカー要素。再押下のトグルを許すため外側押下から除外する。 */
  anchor?: Node | null;
  /** 座標ベースなど、DOM の包含関係以外で内側とみなす判定。 */
  isInside?: (event: MouseEvent) => boolean;
  /** 一時的に無視する押下の判定（例: ビルド設定の負座標、パレットの遅延押下ガード）。 */
  ignorePress?: (event: MouseEvent) => boolean;
  /** 指定した契機で閉じる処理を実行してよいかの判定（例: ピン止め中のホバーは outside と blur で false）。 */
  canDismiss?: (reason: DismissReason) => boolean;
  /** window.blur で閉じるか。既定は true。 */
  blur?: boolean;
  /** Escape（IME 変換中を除く）で閉じるか。既定は true。 */
  escape?: boolean;
  /** 外側押下、blur、または onEscape 未指定時の Escape で呼ばれる。 */
  onDismiss: (reason: DismissReason) => void;
  /** Escape 専用の閉じる処理（フォーカス復元など）。未指定時は onDismiss("escape")。 */
  onEscape?: () => void;
  /** 解除と連動させる AbortSignal。 */
  signal?: AbortSignal;
};

export const dismissOnOutside = (options: DismissOnOutsideOptions): (() => void) => { ... };
```

## 不変条件

- I1: 登録したポップオーバーの外側で主ボタン（`button === 0`）の `pointerdown` が起きると、互換マウスイベントが無くてもポップオーバーが閉じ、かつ押下イベントの既定動作と伝播は止められない。
- I2: 登録したポップオーバーの外側で主ボタン（`button === 0`）の `mouseup` だけが届いた場合も、オーバーレイタイトルバー経路としてポップオーバーが閉じる。
- I3: 副ボタン押下（`button !== 0`）、`inside` 内、`anchor` 内、または `isInside` や `ignorePress` が真を返す押下では、ポップオーバーは閉じない。
- I4: `blur` が有効かつ `canDismiss("blur")` が真のときに `window.blur` が起きると閉じ、`canDismiss("blur")` が偽のときは閉じない。
- I5: `escape` が有効のとき、IME 変換中（`isComposing` または `keyCode === 229`）でない `Escape` を押すとスタック最上位の有効なポップオーバーだけが閉じてその打鍵の既定動作と伝播が止まり、変換中の `Escape` では閉じない。
- I6: 解除関数の呼び出しまたは `signal` の abort 後はすべてのイベント監視が無効になり、解除関数を複数回呼んでも副作用や例外を起こさない。
- I7: ドロップダウンメニュー（`!context`）を開いた状態で同じ `anchor` を再度押すと、開き直さずに閉じる。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 外側で `pointerdown`（`button === 0`）のみ発火 | 閉じ、既定動作と伝播は妨げない | I1 |
| 外側で `mouseup`（`button === 0`）のみ発火 | 閉じる | I2 |
| 外側で `pointerdown`（`button === 2`）発火 | 閉じない | I3 |
| `inside` 内または `anchor` 内で主ボタン押下 | 閉じない | I3 |
| `ignorePress` が真の押下（400ms 以内など） | 閉じない | I3 |
| `window.blur` 発火（`canDismiss("blur")` が真、または未指定） | 閉じる | I4 |
| `window.blur` 発火（ピン止め中などで `canDismiss("blur")` が偽） | 閉じない | I4 |
| 変換中でない `Escape` を 2 層重なった状態で押下 | 上層のポップオーバーだけ閉じ、下層は残る | I5 |
| `isComposing: true` または `keyCode: 229` の `Escape` | 閉じない | I5 |
| ピン止め中のホバー（`outside` と `blur` が偽、`escape` が真）で `Escape` | 閉じる | I4, I5 |
| 解除後に外側 `pointerdown`、`mouseup`、`window.blur`、`Escape` を発火 | コールバックは呼ばれない | I6 |
| ドロップダウンを開いた状態で同じ `anchor` を再押下 | 開き直さずに閉じる | I7 |

## 受けいれ条件

- A1: ワークスペース切替メニュー（`data-wsmenu`）、ツールバーの「その他の操作」（`more-actions`）、書式ツールバーのメニューを開き、Canvas エディタ本文をクリックするとメニューが閉じ、クリック位置にキャレットが移動する。
- A2: 同じメニューを開いた状態で、EPUB プレビュー、差分タブ、またはプラグイン下部パネルの `<iframe>` 内をクリックすると、メニューが閉じる。
- A3: コマンドパレットと辞書パネルを開いた状態で、Canvas エディタ本文やガターをクリックすると閉じる。
- A4: ワークスペース切替メニュー、ビルド設定ポップアップ、セレクトメニューを開いた状態で、同じトリガーボタンを再クリックすると閉じる。
- A5: タイトルバー付近で `pointerdown` が遅延する状況でも、メニュー項目の実行とパレット表示直後の入力維持が壊れない。
- A6: 変換中の `Escape` でポップオーバーが閉じず、変換外で `Escape` を押すと閉じる。

## テスト設計

`app/ui/dom.ts` の `dismissOnOutside` に対する単体テストを追加し、`ADR 0314 I1: …` から `I6` の名前で境界表の各行を検査する。
特に、イベントが `pointerdown` のみ、`mouseup` のみ、`button === 2`、重なりスタック時の `Escape`、IME 変換中の `Escape`、解除後の再発火、および複数回解除の冪等性を検証する。

[`app/ui/menu-dom.test.ts`](../../app/ui/menu-dom.test.ts) の 119 行から 120 行を、ドロップダウンも `pointerdown` 単体で閉じること、`mouseup` 単体でも閉じること、同じ `anchor` で再度 `menu()` を呼ぶとトグルで閉じること（`ADR 0314 I7`）を確かめるテストに更新する。
あわせて、コマンドパレットの 400ms 遅延押下ガード維持、ビルド設定ポップアップの即時解除、および Canvas ホバーのピン止め中 `window.blur` 維持をユニットテストで確かめる。
A1 から A6 は macOS の Tauri 実機で確認する。

## トレードオフ

すべての非モーダルポップオーバーで `pointerdown` と `mouseup` の両方を監視するため、1 押下につき最大 2 回判定が走るが、最初の `pointerdown` で閉じてリスナーが解除されるため、通常のクリックでは実質 1 回で終わる。
`window.blur` で一律に閉じると、ウィンドウ外へフォーカスを移してメニューを見比べたい場面でも閉じるが、Aleph のポップオーバーは一時的な操作メニューであり、`<iframe>` クリックで残り続ける不具合の害のほうが大きい。
ピン止め可能な Canvas ホバーは `canDismiss` で例外扱いとし、比較閲覧の利便性を残す。
`Escape` の LIFO スタックを `app/ui/dom.ts` に持つため状態が一つ増えるが、登録順（FIFO）によって背面のポップオーバーが前面の操作を奪う不具合を防げる。

### 確認事項

- `menu()` のドロップダウンを再クリックしたときの振る舞いは、本 ADR では `select-menu` と `buildpop` に合わせてトグル（閉じる）としているが、開き直しを望む場合は採択前に指定する。
- 非メニューのポップオーバー（コマンドパレット、辞書パネル、ビルド設定ポップアップ）で右クリック（`button === 2`）をしたとき、本 ADR では [ADR 0143](0143-dismiss-context-menus-on-outside-press.md) と同じ主ボタン限定（閉じない）に揃えているが、右クリックでも閉じたい場合は指定する。
- キーボードで開いた DOM 差分ホバー（[`app/ed/diff-hover.ts:216`](../../app/ed/diff-hover.ts#L216)）は本 ADR では外側押下で閉じる対象に含めているが、ポインター操作と独立して残したい場合は採択前に指定する。

## 参考文献

- [ADR 0095](0095-keep-context-menus-in-viewport.md)
- [ADR 0143](0143-dismiss-context-menus-on-outside-press.md)
- [ADR 0257](0257-drill-down-context-menus.md)
- [ADR 0278](0278-separate-choices-from-cancel.md)
