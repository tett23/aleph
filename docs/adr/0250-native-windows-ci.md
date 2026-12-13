# ADR 0250: Windows で Aleph と同梱ツールの書き出しを検査する

Status: accepted-pending

## 文脈

CLI の検査だけではアプリが別のツールを起動する不具合を検出できない。

## 調査した事項

[CI](../../.github/workflows/ci.yml) は macOS で本番ビルドを検査する。
[ADR 0206](0206-pin-bundled-tools-by-sha256.md) は同梱する四ツールの固定を定める採択済みの案である。

## 実装すること

### ビルドとテスト

GitHub Actions の `windows-latest` x64 に Windows SDK、MSVC、WebView2、固定した Rust と最新 LTS の Node を用意する。
WSL を使わず PowerShell から `npm ci`、型検査、フロントのテスト、Canvas の生成、本番ビルドを行う。
Rust のテストと Tauri の release ビルドに `x86_64-pc-windows-msvc` を指定する。
バンドル準備はネイティブのスクリプトで行い、検査済みの golem.exe、shem.exe、ktav.exe、sofel.exe、emet.exe、panini.exe を配置する。
検証したハッシュと実際に起動した絶対パスを検査記録に残す。
キャッシュは OS、CPU、ツールチェーンとロックのハッシュで分ける。

### 統合試験

PR と main の変更で上記を実行し、ビルド入力を含まない文書のみの変更では文書と記録の検査を残す。
夜間と配布時にはインストーラーを一時環境へ導入し、標準ユーザーで実際のアプリを起動する。
初回起動、見本の複製、原稿の保存、プレビュー、PDF と EPUB の出力、終了と再読込を自動操作する。
日本語と空白を含むパス、CRLF、拡張子の大文字、既存出力への再保存を含める。

Golem root ADR 0668 と同じ入力と引数を使い、Windows CLI とアプリの書き出しの双方を同一 run の Linux の基準に照合する。
Aleph 単独の CI でも同じ版の Linux CLI ジョブを走らせる。
画像は shem の確定出力を照合し、WebView のスクリーンショットは失敗調査にだけ使う。
失敗、検査漏れ、署名後の再試験の欠落があれば公開を止める。

## 実装しないこと

外部で設定したツールや開発用サーバーを本番ビルドの代わりに使わない。

## 型とデータ構造

比較対象には同じ試験の識別子を付ける。

```text
Output = {path: RelativePath, length: Nat, sha256: Hex64}
Run = {id: Text, platform: Text, inputsSha256: Hex64, outputs: List<Output>}
```

## 不変条件

- I1: 同梱ツールを指定した試験は検証したバイナリだけを起動する。
- I2: Aleph の必須出力の SHA-256 は同一入力の Linux 基準と一致する。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| PATH に別版 | 同梱版を使用 | I1 |
| 同梱版なし | 失敗 | I1 |
| 日本語名の本 | PDF と EPUB が一致 | I2 |

## 受けいれ条件

- A1: 署名済みのインストーラーから導入したアプリでも同じ見本を書き出せる。

## テスト設計

`adr0250_i1_bundle` で同名の別版と欠落を試す。
`adr0250_i2_export` は保存直前と直後の入力ハッシュも照合する。
`adr0250_a1_install` は [ADR 0248](0248-signed-distribution.md) の検証済み配布物で同じ試験を繰り返す。

## トレードオフ

実際のインストールを含む検査は時間を要するため、PR のビルド検査と公開前の検査を分ける。

## 参考文献

なし
