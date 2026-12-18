# ADR 0301: エディタホバーの内容領域に高さ上限を適用し定義抜粋を折り返す

Status: accepted-pending

## 文脈

Emet などのシンボルホバーを開いた際、内容が長いときにホバー内をホイールやトラックパッドでスクロールできず、また定義抜粋の長い行が横方向に折り返されない。
[ADR 0237](0237-pin-move-and-scroll-editor-hovers.md) は見出しと操作ボタンを残して内容領域だけをスクロールさせる方針を定めているが、スタイルとホイール判定の実装が噛み合っていない。

## 調査した事項

- [hover.ts](../../app/editor/canvas-trial/hover.ts) L92-95 は見出しの高さを差し引いた利用可能高さを `--hover-content-height` として計算しているが、[style.css](../../app/style.css) L1384 の `.editor-hover-content` には `max-height` が指定されておらず、L1391 の `.canvas-change-hover:not(.whole-scroll) .ed-diff-scroll` でしか使われていない。
- [style.css](../../app/style.css) L1359-1366 の `.editor-hover` は `height` を持たず `max-height` のみを持つフレックスコンテナであるため、WebKit 上で `.editor-hover-content` の高さが利用可能高さに縮まず、内容がクリップされて `scrollHeight` と `clientHeight` の差が生まれない。
- [hover.ts](../../app/editor/canvas-trial/hover.ts) L180-188 の `wheel` ハンドラは `region.scrollTop + region.clientHeight < region.scrollHeight - 1` を満たさないときに `event.preventDefault()` を呼ぶため、内容領域が縮まない状態や端のサブピクセル差でスクロール自体を止めてしまう。
- [style.css](../../app/style.css) L471 の `.ed-popup .hover-excerpt` は `white-space: pre; overflow-x: auto;` になっており、ホバーの横幅で折り返されない。

## 実装すること

1. [style.css](../../app/style.css) の `.editor-hover-content` に `flex: 1 1 auto;` と `max-height: var(--hover-content-height);` を設定し、内容が見出しを除いた高さ上限を超えたときに内容領域自体が必ずスクロール可能になるようにする。
2. [hover.ts](../../app/editor/canvas-trial/hover.ts) の `wheel` ハンドラでは、`region` がスクロール可能な方向への入力（サブピクセル誤差を考慮して `scrollTop + clientHeight < scrollHeight - 0.5` および `scrollTop > 0.5`）を妨げないようにし、背景エディタへの伝播は `event.stopPropagation()` と `overscroll-behavior: contain` によって遮断する。
3. [style.css](../../app/style.css) の `.ed-popup .hover-excerpt` を `white-space: pre-wrap; overflow-wrap: anywhere;` に改め、`.ed-popup .hover` にも `overflow-wrap: anywhere;` を明示して、Emet の型シグネチャと定義抜粋がホバー幅で折り返されるようにする。
4. 実装と同時に [仕様書](../specifications.md) を更新する（[ADR 0272](0272-keep-the-specification-out-of-the-readme.md) に従い README は変更しない）。

## 実装しないこと

- ホバーの最大幅（520px）や配置・ピン止め・移動の仕様変更。

## 不変条件

- I1: `.editor-hover-content` の最大高さは `--hover-content-height` に制約され、内容がそれを超えるときは内容領域内でスクロールできる。
- I2: ホバー内でホイールやトラックパッドを操作しても、背後のエディタのスクロール位置は変わらない（[ADR 0237](0237-pin-move-and-scroll-editor-hovers.md) I3）。
- I3: `.ed-popup .hover` および `.ed-popup .hover-excerpt` の長い行はホバーの最大幅内で折り返され、横方向の溢れを起こさない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `--hover-content-height` を超える Emet シンボルホバーで下方向ホイール | `.editor-hover-content` の `scrollTop` が増え、背後エディタは動かない | I1, I2 |
| 長い型シグネチャと長い定義抜粋行を含む Emet ホバー | 折り返されて横スクロールバーを出さず、最大幅内に収まる | I3 |

## 受けいれ条件

- A1: 実機（Tauri WKWebView）上で長い Emet コードホバーを開き、ホバー内を上下にスクロールできること、かつ長い行が横幅で折り返されること。

## テスト設計

- I1・I2・I3 について、CSS ルール（`.editor-hover-content` の `max-height: var(--hover-content-height)`、`.hover-excerpt` の `white-space: pre-wrap` / `overflow-wrap: anywhere`）および `hover.ts` のホイール処理の単体テスト・フィクスチャテストを追加する。
- A1 はビルド後の macOS Tauri 版で Emet ファイルの長いシンボルホバーを開いて確認する。

## トレードオフ

定義抜粋（`.hover-excerpt`）を折り返すことで、長い 1 行のコードが複数行にわたって表示されるようになるが、横スクロール操作なしにホバー内で全文を読めることを優先する。

## 参考文献

- [ADR 0237](0237-pin-move-and-scroll-editor-hovers.md)
