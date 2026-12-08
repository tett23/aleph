# ADR 0157: macOS のパッケージ作成時に ktav を同梱する

Status: superseded [{"part":"実装すること","by":["docs/adr/0206-pin-bundled-tools-by-sha256.md"],"kind":"supplement"}]

## 文脈

[Aleph ADR 0154](0154-manage-shared-fonts-with-ktav.md) は、フォントを管理する ktav を配布物に同梱すると定める。Aleph が対象とする Apple Silicon 向け macOS で、パッケージ作成だけで ktav を用意できるようにする。

## 調査した事項

配布版の手順では、先に `scripts/bundle-tools.sh` で外部ツールなどを用意してから、Tauri でパッケージを作る。Tauri は `src-tauri/resources/` の内容を配布物に入れる。ktav v1.0.0-rc1 の Apple Silicon 向けアーカイブには、ktav の実行ファイルとライセンスがある。リリースには別ファイルとしてアーカイブの SHA-256 がある。

## 実装すること

Apple Silicon 向け macOS のパッケージを作る直前に、Tauri のフックから `scripts/bundle-tools.sh --ktav` を呼ぶ。この操作は `tools.versions` で固定した ktav のアーカイブを取得し、対応する SHA-256 と照合してから、実行ファイルとライセンスをアプリのリソースに置く。取得または照合に失敗したときはパッケージ作成を止める。Aleph は設定で実行ファイルを指定していないとき、同梱版を先に探す（[Aleph ADR 0153](0153-add-ktav-to-tool-settings.md)）。

## 不変条件

- I1: Apple Silicon 向け macOS のパッケージには、固定した版の ktav と配布元のライセンスが入る。
- I2: 配布元のアーカイブを取得できないときと SHA-256 が合わないときは、パッケージを作らない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| リソースに ktav がなく、照合に成功する | ktav とライセンスを同梱する | I1 |
| アーカイブを取得できない、または SHA-256 が異なる | フックが失敗する | I2 |

## 受けいれ条件

- A1: Apple Silicon の Mac で、生成した `Aleph.app` 内の ktav に `--version` を渡すと、固定した版が出る。

## テスト設計

ローカルのリリースを使い、Tauri の設定にあるフックから取得できること、取得失敗と SHA-256 の照合失敗で異常終了することを確かめる（I1、I2）。macOS でパッケージを作り、リソース内の ktav を実行し、ライセンスがあることを確かめる（A1）。

## トレードオフ

パッケージを作る環境は、ktav の配布元に接続できる必要がある。インストール後は、Aleph から同梱版を使える。

## 参考文献

- [ktav v1.0.0-rc1](https://github.com/tett23/ktav/releases/tag/v1.0.0-rc1)
- [Tauri の beforeBundleCommand](https://v2.tauri.app/reference/config/#beforebundlecommand)
