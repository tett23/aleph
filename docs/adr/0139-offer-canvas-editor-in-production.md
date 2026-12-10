# ADR 0139: 本番版で通常エディタと Canvas を切り替える

Status: superseded [{"part":"「エディタの描画方式」の切り替えと、選ぶまで通常エディタを使うこと (I1 の切り替え、I2、I3)","by":["docs/adr/0236-make-the-canvas-editor-the-only-editor.md"],"kind":"replace"}]

## 文脈

本番版でも、設定から通常エディタと Canvas を切り替えて同じ原稿を編集したい。

## 調査した事項

Aleph は開発版の起動時に Canvas の Wasm があるかを調べ、見つかった場合にエディタの切り替えを表示する。
本番版の起動処理は Canvas を登録せず、Tauri の本番用コンテンツセキュリティポリシー（CSP）は Wasm のコンパイルを許可していない。[Aleph ADR 0133](0133-switch-editor-renderers-in-development-settings.md)

## 実装すること

本番版のビルドに、独立した Rust crate が生成する Canvas の Wasm を含める。
本番用の CSP には Wasm のコンパイルに必要な `wasm-unsafe-eval` を許可する。
Wasm はアプリに同梱したファイルから読み、接続先にはアプリ自身のオリジンを加える。

本番版の「設定」→「エディタ」に「エディタの描画方式」を表示する。
最初の選択は通常エディタとし、保存した「通常」または「Canvas」の選択を次の起動で使う。
対応する本文タブと Emet タブには選択をその場で反映する。
切り替え時に引き継ぐ内容と適用範囲は、[Aleph ADR 0133](0133-switch-editor-renderers-in-development-settings.md) に従う。

## 実装しないこと

Canvas への統一と、切り替えの廃止。
本番版での開発用ベンチマークの実行。

## 採択時の記録

[Aleph ADR 0133](0133-switch-editor-renderers-in-development-settings.md) の「実装すること」のうち、本番版で切り替えを表示するかどうかをこの ADR で置き換える。

## 不変条件

- I1: Aleph の本番版をビルドすると、Canvas の Wasm とエディタの切り替えが入る。
- I2: 本番版はエディタの選択が未設定なら通常エディタを使い、設定済みなら保存した選択を使う。
- I3: 開発用のベンチマークは開発版の試験起動でだけ実行する。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| Wasm を生成していない作業ツリーから本番版をビルドする | ビルドで Wasm を生成し、アプリに含める | I1 |
| 選択が未設定の本番版を起動する | 通常エディタを表示する | I2 |
| Canvas を選んだ後で本番版を再起動する | 対応するシートに Canvas を使う | I2 |
| 試験起動用の変数を設定して本番版をビルドする | 本番版で開発用ベンチマークは実行しない | I3 |

## 受けいれ条件

- A1: macOS の本番版で本文を開き、「エディタの描画方式」から「通常」と「Canvas」を行き来できる。

## テスト設計

エディタ選択のテストで、本番版の既定値、保存した選択、開発用の試験起動の判定を確かめる（I2、I3）。
本番用のアプリをビルドして、本文を開いたまま設定で Canvas と通常を切り替える（I1、A1）。

## トレードオフ

本番版のエディタを切り替えて試せるようになる。
本番版のビルドでは Rust の Wasm ターゲットと、Wasm を作る時間が追加で必要になる。

## 参考文献

- [Aleph ADR 0126](0126-canvas-editor-dev-trial.md)
- [Aleph ADR 0133](0133-switch-editor-renderers-in-development-settings.md)
