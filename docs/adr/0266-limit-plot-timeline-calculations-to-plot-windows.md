# ADR 0266: プロットの時系列計算をプロットを表示するウィンドウに許す

Status: accepted-pending

## 文脈

[ADR 0116](0116-own-domain-logic-in-rust.md) はプロットのデータ処理を Rust に移すと決める。
暦とガントチャートを別ウィンドウでも表示するには、プロットを表示する側から時系列の計算を呼ぶ必要がある。
[ADR 0205](0205-limit-app-commands-per-window.md) と [ADR 0214](0214-share-app-commands-between-sheet-and-tab-windows.md) は別ウィンドウのコマンドの集合を固定しているため、時系列の呼び出しを追加するにはこの集合を更新する。

## 調査した事項

Aleph の `857a061` では、`plot-*` にプロット用の capability を割り当てる。 [プロットの capability](https://github.com/tett23/aleph/blob/857a061598c8524b71fe8c02cc072f969d594151/src-tauri/capabilities/plot.json)
共有 capability の検査は、`sheet-1`、`tab-plot-1`、`tab-diff-1` に同じ十五のコマンドが許されることを確かめる。 [権限テスト](https://github.com/tett23/aleph/blob/857a061598c8524b71fe8c02cc072f969d594151/src-tauri/tests/adr0205_window_commands.rs#L258-L272)

## 実装すること

時系列の計算を `plot_timeline` にまとめる。
要求には行ごとの開始と終了、表示対象の行と暦の順序を含める。
応答は暦の順序、バーの範囲とレーンを返す。
計算はファイル、設定、外部ツールを読まず、要求の値だけを使う。
別ウィンドウからは、プロット専用の `plot-*` とプロットのタブを移した `tab-plot-*` だけに `plot_timeline` を許す。
プロットのタブには、共有の capability とは別に、そのコマンド一つを許す capability を割り当てる。

[ADR 0205](0205-limit-app-commands-per-window.md) の `plot-*` の行にこのコマンドを加える。
[ADR 0214](0214-share-app-commands-between-sheet-and-tab-windows.md) の共有 capability の検査に、`tab-plot-*` の追加を記録し、シートと差分の期待する集合を区別する。

## 実装しないこと

- シートの別ウィンドウや差分のタブへの計算コマンドの追加。
- ファイル操作を許すコマンドと組み合わせた権限の追加。

## 不変条件

- I1: 別ウィンドウからの `plot_timeline` は、プロットを表示するウィンドウに限って許される。
- I2: 同じ時系列の入力に対し、ウィンドウによって暦、範囲、レーンの結果は変わらない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `plot-1` と `tab-plot-1` から同じ時系列を送る | 両方が成功し、同じ結果を返す | I1, I2 |
| `sheet-1` や `tab-diff-1` から呼ぶ | 権限で拒否する | I1 |

## 受けいれ条件

- A1: メインのプロットと、プロットを開く二種類の別ウィンドウで、同じ暦とガントチャートが描かれる。

## テスト設計

アプリの権限一覧を読み、境界の表のウィンドウに許されるコマンドを照合する。
プロット用のテストデータで、各ウィンドウが表示に使う暦、バーの範囲とレーンを比較する。

## トレードオフ

共有 capability とは別にプロット用の割り当てを管理する一方、時系列の計算を使えるウィンドウを限定できる。
