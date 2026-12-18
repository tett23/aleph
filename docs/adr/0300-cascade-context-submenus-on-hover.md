# ADR 0300: コンテキストメニューのサブメニューをホバーと矢印キーで横に展開する

Status: accepted-pending

## 文脈

[ADR 0257](0257-drill-down-context-menus.md) はコンテキストメニューの項目を用途別のグループに整理し、同じパネル内で一覧を切り替えて「‹ 戻る」で親へ戻るドリルダウン操作を採用した。
しかし、同じ場所でパネルを切り替える方式では、現在開いている階層の位置関係が見えにくく、別のグループの中身を続けて見比べるたびに「戻る」操作が必要になる。
また、デスクトップの標準的なメニューに慣れた利用者にとっては、グループ項目にポインターを重ねたときにサブメニューが横に開く方が操作の予測がつきやすい。

そのため、この ADR は [ADR 0257](0257-drill-down-context-menus.md) の項目分類と階層データ構造を維持しつつ、「進む、戻る、閉じる」および「実装しないこと」の横に別のメニューを重ねない制約を、親項目の横に別パネルを開くカスケード式のサブメニューへ置き換える。
この ADR の採択時には、[ADR 0257](0257-drill-down-context-menus.md) のステータス行へ部分的な置換を記録する。

## 調査した事項

[802bafd](https://github.com/tett23/aleph/tree/802bafd2c19d80bb3bfa09405b93bf4ff7b98348) 時点で、コンテキストメニューのモデル、表示、配置計算、スタイルおよび検証フィクスチャを調査した。

- [app/ui/drill-menu-model.ts](https://github.com/tett23/aleph/blob/802bafd2c19d80bb3bfa09405b93bf4ff7b98348/app/ui/drill-menu-model.ts) は `DrillGroup` と `DrillItem` による入れ子の木構造と、空グループおよび重複区切りを除く `visibleDrillItems` を定義している。
  `drillLevel` は単一パネル表示向けに識別子の配列から一つの階層の項目列を取り出す。
- [app/ui/drill-menu.ts](https://github.com/tett23/aleph/blob/802bafd2c19d80bb3bfa09405b93bf4ff7b98348/app/ui/drill-menu.ts) の `openDrillMenu` は単一の `.menu.drill-menu` 要素を生成し、`levels` スタックと先頭の「‹ 戻る」行（`.drill-back`）で同じパネルの中身を入れ替える。
  グループ行は `aria-haspopup="menu"` と右端の矢印 `›`（`.drill-arrow`）を持つが、`aria-expanded` を持たず、ポインターの進入では展開しない。
- [app/ui/menu-position.ts](https://github.com/tett23/aleph/blob/802bafd2c19d80bb3bfa09405b93bf4ff7b98348/app/ui/menu-position.ts) の `menuBounds` は可視領域から上下左右 4px の余白（幅または高さが 8px 未満の軸は 0）を除いた配置領域を計算する。
  `menuPosition` はアンカーの下または上にパネルを配置する関数であり、親項目の左右横にサブメニューを置く計算を持たない。
- [app/ui/context-menu.ts](https://github.com/tett23/aleph/blob/802bafd2c19d80bb3bfa09405b93bf4ff7b98348/app/ui/context-menu.ts)、[app/ui/dom.ts](https://github.com/tett23/aleph/blob/802bafd2c19d80bb3bfa09405b93bf4ff7b98348/app/ui/dom.ts) および [app/ui/user-menus.ts](https://github.com/tett23/aleph/blob/802bafd2c19d80bb3bfa09405b93bf4ff7b98348/app/ui/user-menus.ts) は `showDrillContextMenu`、`drillMenu` および利用者の設定を変換する `userSection` を通じて階層メニューを起動している。
- [app/style.css](https://github.com/tett23/aleph/blob/802bafd2c19d80bb3bfa09405b93bf4ff7b98348/app/style.css#L311-L322) は `.menu`、`.menu[role="menu"]`（`z-index: 80`）、`.menu.drill-menu`（幅 `260px`、`overflow: auto`）、`.drill-menu > .drill-back` および `.drill-menu .drill-arrow` を定義している。
  ただし `.menu div` には `min-height: 24px` の明示指定がなく、[ADR 0291](0291-style-all-ui-controls-and-enforce-minimum-target-size.md) が定める最小ターゲット高さを余白と行高に委ねている。
- [app/fixtures/drill-context-menu.ts](https://github.com/tett23/aleph/blob/802bafd2c19d80bb3bfa09405b93bf4ff7b98348/app/fixtures/drill-context-menu.ts) は WKWebView 上で「‹ 戻る」行と単一パネルの切り替えを前提に検査している。

## 実装すること

### サブメニューの別パネル展開と戻る行の廃止

グループ項目（`DrillGroup`）を開いたときは同じパネルの中身を入れ替えず、親パネルの横に独立したサブメニューパネル（`role="menu"`）を追加で表示する。
これにより、親パネルと展開中の各サブメニューパネルは同時に DOM 上に存在し、親パネルの先頭に置いていた「‹ 戻る」ヘッダー（`.drill-back`）は廃止する。

グループ項目の行には `role="menuitem"`、`aria-haspopup="menu"`、展開状態に応じた `aria-expanded`（展開中は `"true"`、非展開時は `"false"`）、および右端の矢印記号 `›`（`.drill-arrow`、`aria-hidden="true"`）を付与する。
親パネル上で展開中のグループ行には視覚的な選択状態を保ち、子パネルを閉じたときに別のグループが開かれていなければ選択状態を解除する。

[ADR 0257](0257-drill-down-context-menus.md) が定めた項目分類、空グループと重複区切りの除去、`visibleDrillItems`、および利用者の設定形式は維持する。
シンボルやコードアクションなど遅れて届く応答を受信したときは、開いているサブメニュー階層を保ったまま対象グループを更新し、現在開いているグループが空になった場合はそのサブメニューとその子孫だけを閉じる。

### カスケード配置と画面内収まり

ルートパネルの配置は [ADR 0095](0095-keep-context-menus-in-viewport.md) に従い、`menuBounds` と `menuPosition` を用いて配置領域内に収める。
サブメニューパネルは親パネル内の対応するグループ行の外接矩形をアンカーとして横に配置する。

水平方向は原則として親項目の右側（`anchor.right` に接する位置、または視認性を損なわない 2px 以下の重なり）にサブメニューの左端を置く。
サブメニューの幅が配置領域の右端を超える場合は、親項目の左側（`anchor.left - measured.width`）へ折り返して配置する。
左右のどちら側にも完全には収まらない狭い画面では、配置領域の左端と右端のあいだにクランプする。

垂直方向は親項目の上端（`anchor.top`）にサブメニューの上端を合わせる位置を優先し、下端が配置領域を超える場合は上方向へずらして配置領域内に収める。
サブメニューの高さが配置領域を超える場合は、パネルの最大高さを配置領域の高さに制限して内部を縦スクロール可能にする。
サブメニューの `z-index` は親パネルより大きく保ち、ウィンドウおよび `visualViewport` のリサイズまたはスクロール時には開いている全パネルの位置を再計算する。

### ホバー展開と兄弟項目間の遷移

ポインターがグループ行へ進入したときは、短いホバー意図遅延（150ms を基準とする）の経過後にそのグループのサブメニューを開く。
ただし、別のサブメニューがすでに開いている状態で親パネル内の別項目へポインターが移ったときは、展開中のサブメニューへ斜めに移動する途中での意図しない閉じを防ぐため、一定の猶予または三角セーフゾーン判定を挟んでから旧サブメニューとその子孫を閉じ、新しい項目がグループであればそのサブメニューを開く。

ポインターが開いているサブメニューパネルの領域内に移動したときは、親パネルからポインターが外れてもサブメニューを閉じずに維持する。
親パネルの実行項目へポインターが移り、上記の猶予を越えて留まったときは開いているサブメニューとその子孫を閉じる。
グループ行をクリックしたとき、またはキーボードで `Enter` もしくは空白キーを押したときは、遅延を待たずに即座にサブメニューを開く。

### キーボード操作とフォーカス管理

各パネル内では `ArrowUp` と `ArrowDown` でそのパネル内の有効項目（区切りと `aria-disabled="true"` を除く）を循環する。
グループ行にフォーカスがある状態で `ArrowRight`、`Enter`、または空白キーを押したときは、そのサブメニューを開き、子パネル内の最初の有効項目（有効項目がなければ子パネル自体）へフォーカスを移す。
実行項目にフォーカスがある状態で `ArrowRight` を押しても実行しない。

サブメニューパネル内にフォーカスがある状態で `ArrowLeft` を押したときは、そのサブメニューと開いている子孫パネルをすべて閉じ、親パネルの対応するグループ行へフォーカスを戻す。
ルートパネルにフォーカスがある状態で `ArrowLeft` を押しても何も起こさない。

`Escape` は開いている階層に関わらずすべてのパネルを閉じ、メニューを開く前の起点要素へフォーカスを戻す。
[ADR 0143](0143-dismiss-context-menus-on-outside-press.md) に従い、開いているいずれのパネルにも含まれない領域を主ボタンで押したときはすべてのパネルを閉じ、押した先の操作を続ける。
実行項目はクリック（`pointerdown` と `click` の対象一致を確認し、非同期更新による行の取り違えを防ぐ）または `Enter` もしくは空白キーで一度だけ実行し、すべてのパネルを閉じる。

### スタイルと最小ターゲットサイズ

`.menu div`（`[role="menuitem"]`）の最小高さを `min-height: 24px` とし、[ADR 0291](0291-style-all-ui-controls-and-enforce-minimum-target-size.md) が定める WCAG 2.2 SC 2.5.8 以上のターゲットサイズを満たす。
展開中の親グループ行（`[aria-expanded="true"]`）の背景色、ホバー、`:focus-visible`、無効項目および区切り線の配色は、[app/style.css](https://github.com/tett23/aleph/blob/802bafd2c19d80bb3bfa09405b93bf4ff7b98348/app/style.css) のテーマ変数（`--bg`、`--sel`、`--faint`、`--border`）を用いる。
廃止する「‹ 戻る」行のスタイル（`.drill-menu > .drill-back` と `.drill-heading`）は削除する。

## 実装しないこと

- OS ネイティブメニュー（macOS の `NSMenu` 等）への置き換え。
- コンテキストメニュー以外の単層メニューおよびカスタム選択メニュー（`.select-menu`）のカスケード化。
- `config.json` の `contextMenus` スキーマや項目分類の変更。

## 型とデータ構造

`DrillGroup` と `DrillItem` は [ADR 0257](0257-drill-down-context-menus.md) の定義をそのまま使う。
表示状態の管理には単一パネル用の `levels` スタックに代えて、現在開いているパネルの列（ルートおよび展開中の各サブメニューパネル）を保持する構造を用い、`Row` 型から `"back"` バリアントを除く。
配置計算には `menu-position.ts` へサブメニュー用の純粋関数 `submenuPosition` を追加する。

```text
Panel = {
  group?: DrillGroup
  element: HTMLElement
  rows: Row[]
  opener?: HTMLElement
}

submenuPosition(anchor: Rect, measured: Size, bounds: Rect): Origin
```

## 不変条件

- I1: すべての有効な階層項目にはホバー、クリック、`ArrowRight` のいずれでも到達でき、表示中のルートパネルおよび全サブメニューパネルの外接矩形は、正の面積を持つ配置領域の内側に収まる。
- I2: サブメニューの開閉、ホバーによる遷移、`ArrowRight`、`ArrowLeft`、`Escape` の操作だけでは実行項目を実行せず、選んだ実行項目だけを一度実行する。
- I3: 別の兄弟項目へホバーを移したときは古いサブメニューとその子孫が閉じ、非同期応答（シンボルとコードアクション）が届いても開いているサブメニュー階層とフォーカスおよび元の項目整合を保つ。
- I4: メニュー内のすべての有効な項目（`[role="menuitem"]:not([aria-disabled="true"])`）のターゲット高さは 24 CSS px 以上であり、親グループ行は `aria-haspopup="menu"` と現在の展開状態に一致する `aria-expanded` を持つ。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 画面右端でグループ項目を開く | サブメニューが親項目の左側へ折り返し、配置領域内に収まる | I1 |
| 画面下端で長いサブメニューを開く | サブメニューが上方向へ調整され、配置領域の高さに収まってスクロールできる | I1 |
| グループ項目のクリック、`ArrowRight`、子で `ArrowLeft`、`Escape` | 操作を実行せず開閉とフォーカス復帰のみを行い、ルートで `ArrowLeft` は何もしない | I2 |
| グループ A 展開中に兄弟のグループ B へホバーして留まる | グループ A とその子孫が閉じ、グループ B のサブメニューだけが開く | I3 |
| 2 段目のサブメニュー展開中に別グループの非同期応答が届く | 開いている 2 段目のサブメニューとフォーカスが保たれ、別グループのみ更新される | I3 |
| ライトとダークの両テーマでメニュー項目とグループ行を描画する | 全有効項目の高さが 24 CSS px 以上になり、`aria-expanded` が展開状態と一致する | I4 |

## 受けいれ条件

- A1: 本文、ファイルツリー、タブおよび診断の印のコンテキストメニューで、マウスホバーとキーボード（`ArrowRight`、`ArrowLeft`、`ArrowUp`、`ArrowDown`、`Enter`、`Escape`）の双方によりサブメニューの展開、移動、項目実行および取消ができることを、WKWebView フィクスチャを含む自動テストで確かめる。
- A2: macOS の開発版 Aleph で画面の四隅からコンテキストメニューを開き、ライトテーマとダークテーマの双方でカスケード表示、左右折り返し、ちらつき防止、24 CSS px 以上のターゲットサイズ、および外側クリックによる全パネル閉鎖を目視で確かめ、結果を記録する。

## テスト設計

配置計算の純粋関数はユニットテスト（`app/ui/menu-position.test.ts`）で `ADR 0300 I1: ...` の形式で境界入力（右端での左折り返し、左端でのクランプ、下端での上方向調整、極小ビューポート）を検証する。
階層モデルの変換と非同期更新の整合は既存の [app/ui/drill-menu-model.test.ts](https://github.com/tett23/aleph/blob/802bafd2c19d80bb3bfa09405b93bf4ff7b98348/app/ui/drill-menu-model.test.ts) を維持して検証する。

DOM と WKWebView 上の実配置およびイベント遷移は [app/fixtures/drill-context-menu.ts](https://github.com/tett23/aleph/blob/802bafd2c19d80bb3bfa09405b93bf4ff7b98348/app/fixtures/drill-context-menu.ts) で `ADR 0300 I1: ...` から `ADR 0300 I4: ...` および `ADR 0300 A1: ...` のテスト名により以下を検証する。

- 画面の四隅（`x = 0, innerWidth`、`y = 0, innerHeight`）で複数段のサブメニューを展開し、全パネルの `getBoundingClientRect()` がビューポート内に収まること、および右端で左側に展開されること。
- ポインター進入からホバー意図遅延後のサブメニュー展開、兄弟項目へのホバー移動時の旧サブメニュー自動クローズ、および展開中サブメニュー領域への移動時に閉じないこと。
- `ArrowRight` でサブメニューが開き最初の有効項目へフォーカスが移ること（無効項目を飛ばすこと）、`ArrowLeft` でサブメニューが閉じて親グループ行へフォーカスが戻ること、`Escape` で全パネルが閉じて起点へフォーカスが戻ること。
- 非同期応答が届いても開いているサブメニューが維持され、押下と解放のあいだに届いた更新で意図しない項目が実行されないこと。
- すべての有効な `[role="menuitem"]` の高さが 24 CSS px 以上であること、および `aria-haspopup="menu"` と `aria-expanded` が展開状態と一致すること。
- メニュー外の `pointerdown` で開いている全パネルが閉じ、押下イベントが元の要素へ渡ること。

`A2` は macOS の開発版 Aleph でライトとダークの両テーマのスクリーンショットを含めて目視確認し、結果を `docs/audits/` に記録する。

## トレードオフ

親パネルと複数のサブメニューパネルを同時に表示するため、画面端では右側に十分な余白がなく左側へ折り返す場合や、横幅の狭いウィンドウでパネル同士が重なる場合がある。
しかし、親階層の文脈を保ったまま視線の移動だけで複数グループを比較でき、「‹ 戻る」を毎回押す手数がなくなる利点が上回る。

## 参考文献

- [ADR 0095](0095-keep-context-menus-in-viewport.md)
- [ADR 0143](0143-dismiss-context-menus-on-outside-press.md)
- [ADR 0209](0209-name-invariants-and-tests-by-the-shared-rule.md)
- [ADR 0257](0257-drill-down-context-menus.md)
- [ADR 0291](0291-style-all-ui-controls-and-enforce-minimum-target-size.md)
