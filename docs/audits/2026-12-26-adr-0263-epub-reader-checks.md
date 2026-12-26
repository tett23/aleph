# EPUB 検査の引き継ぎと共通コアの確認（2026-12-26）

[ADR 0263](../adr/0263-reproducible-epub-reader-checks.md) の検査用 EPUB 四冊と、試料のハッシュに結び付く観測記録を用意した。
既存の読書環境の検査と公開条件は [ADR 0249](../adr/0249-epub-reader-checks.md) に従う。

## A1 の確認結果

試験用 AlephCovers 1.0.0-rc7 dev を macOS 27.0（26A428）で使った。
`fiction.epub` の試験用コピーは、マニフェストの SHA-256 と一致した。
縦組みを有効にし、目次から第二章を開いて、`chapter-2.xhtml#note` の注本文を確認した。

確認した表示と別端末での未検査理由を[観測記録](../epub-reader-checks/observations/a094aad18ca7782b69c7a8d160e05a14b02ae19667034b1cbb700ef35a05ff3a)に追加した。
同じ Mac の Apple Books 9.0（6655）にも同じコピーを読み込んだ。
Aleph と Apple Books の両方で第二章の本文を確認し、`chapter-2.xhtml#second` の履歴に両リーダーの実測を追記できた。
記録コマンドの自動テストは、同じ項目への追記、試料を差し替えたときの履歴の保持、実際に開いたファイルのハッシュ照合を検査した。
別端末で同じ項目を開いて観測を追記する A1 は未確認である。

## A2 の確認結果

四冊について SHA-256、目次、章順、注の参照先を Aleph の EPUB 閲覧コードと固定版 Megillah で照合する Rust テストを追加した。
macOS と Windows の既存 CI は、このテストを通常の Cargo テストの一部として実行する。
ローカルの macOS では `cargo test --offline --locked --lib epub::tests` で、このテストを含む EPUB 関連テスト9件が成功した。
GitHub Actions での実行は未確認である。
