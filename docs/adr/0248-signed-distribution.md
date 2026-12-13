# ADR 0248: 配布するアプリと同梱ツールを署名し macOS で公証する

Status: accepted-pending

## 文脈

出版社と大学の管理者が、発行元と改変の有無を確かめて導入できる配布物を用意する。
OS の信頼評価と組織の実行ポリシーは個々の端末にも依存する。

## 調査した事項

[ADR 0206](0206-pin-bundled-tools-by-sha256.md) は取得した配布物のハッシュを検査する方針を採択している。
署名者と公証の検査は別に要る。

## 実装すること

### リリースの入口

メンテナーは Apple Developer Program のチーム、Developer ID Application 証明書、公証用の App Store Connect API キーを用意する。
Windows は SignPath のプロジェクト、成果物の定義、正式配布用の証明書と承認ポリシーを設定する。
GitHub の信頼するリポジトリ、ワークフロー、保護タグと配布環境を限定する。
PR は秘密情報なしでビルドと負例の検査だけを行う。

配布ジョブは保護したタグのコミットと検査用 suite ロックを照合する。
Golem root ADR 0668 の決定性検査と [ADR 0250](0250-native-windows-ci.md) の署名前試験が通った同じ run の成果物 ID と SHA-256 を固定する。
署名専用ジョブは承認後にだけ資格情報を取得し、取得済みのファイルを検証してから署名する。
署名ジョブで候補のコードやビルドスクリプトを実行しない。
配布対象は Aleph、同梱する各ツールと suite が単独配布する macOS と Windows の実行ファイルとする。
各製品の配布ワークフローから同じ検証手順を呼ぶ。

### macOS

1. 一時キーチェーンに証明書と秘密鍵を読み込み、Team ID を照合する。
2. 同梱 CLI、ライブラリ、ヘルパー、アプリ本体の順に Developer ID で署名する。
   実行ファイルには Hardened Runtime と安全なタイムスタンプを使い、必要な entitlement だけを指定する。
3. `codesign --verify --deep --strict --verbose=2` でアプリを検査し、配布用 DMG を作って署名する。
   単独 CLI も署名後に公証対象の DMG に収める。
4. `xcrun notarytool submit FILE.dmg --wait --output-format json` に API キー、キー ID、発行者 ID を渡す。
   応答 ID と状態を保存し、Accepted 以外では公開を止めて `notarytool log` の結果を確認する。
5. `xcrun stapler staple` と `xcrun stapler validate` を同じ DMG に順に実行する。
   マウントしたアプリに `spctl --assess --type execute --verbose` を実行し、署名者を再確認する。
   成否にかかわらず一時キーとキーチェーンを破棄する。

### Windows

1. SignPath の GitHub 連携に組織、プロジェクト、署名ポリシー、成果物定義と `github-artifact-id` を渡す。
   署名要求 ID を記録し、承認と署名の完了を待つ。
2. 対象の EXE と DLL の Authenticode 署名に SHA-256 と RFC 3161 のタイムスタンプを求める。
   署名済みの内部ファイルだけをパッケージジョブに渡し、再コンパイルせずに MSI またはインストーラー EXE を作る。
   外側のファイルも新たな成果物 ID で署名する。
3. 各ファイルで `signtool verify /pa /all /v /tw` の成功と警告なしを求める。
   証明書チェーン、想定した発行者、タイムスタンプと対象ファイルの集合を検査し、展開後の内部ファイルも照合する。

### 公開の判定

署名後の導入試験は秘密情報のない別ジョブで実施する。
署名前後のハッシュ、タグ、要求 ID、署名者、試験結果を結び、最終配布物からロックを確定する。
端末の信頼設定を変更せず、対象組織の標準イメージと標準権限で試す。
警告が出れば OS、ポリシー、表示内容と発行者を記録し、その環境で警告なしとする判定を保留する。
拒否、期限切れ、検査失敗時に未署名版を代わりに出さない。

## 実装しないこと

全端末で警告が消えるとは保証しない。
隔離属性の除去、Gatekeeper や SmartScreen の無効化を導入手順に含めない。

## 型とデータ構造

署名前の決定性検査と配布時の照合に別のハッシュを使う。
疑似コードの `?` は省略可能な値を表す。

```text
ReleaseFile = {target: Text, path: Text, unsignedSha256: Hex64, signedSha256: Hex64,
               signature: Text, notarizationId: Text?}
```

## 不変条件

- I1: 未承認の run には署名権限を渡さない。
- I2: 署名、公証の対象の一つでも検査に失敗すれば公開しない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 外部 PR | 署名ジョブなし | I1 |
| 公証中、拒否、期限切れ | 公開停止 | I2 |
| 内部 DLL の一つが未署名 | 公開停止 | I2 |
| 署名後に一バイト変更 | 検査失敗 | I2 |

## 受けいれ条件

- A1: 対象の管理端末で正規のダウンロードから標準権限で導入し、発行元不明や未公証の警告がなく見本を出力できる。

## テスト設計

`adr0248_i1_policy` でタグと run の取り違えを拒む。
`adr0248_i2_gate` は偽の応答とテスト署名で中断、拒否、改変、タイムスタンプ欠落を検査する。
A1 はメンテナーが対象 OS ごとにブラウザから配布候補を取得して導入し、表示した発行元、警告の有無、初回起動、見本の出力ハッシュを記録する。

## トレードオフ

発行元と配布経路を追える一方、公証と承認の待ち時間が増え、署名後のバイト列は時刻にも依存する。

## 参考文献

[Apple の公証手順](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow/)、[SignPath の GitHub 連携](https://docs.signpath.io/trusted-build-systems/github)、[SignTool](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool)、[SmartScreen の評価](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation)
