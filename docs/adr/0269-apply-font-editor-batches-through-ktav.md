# ADR 0269: フォントエディターの閲覧と別名保存を ktav の一括編集 CLI につなぐ

Status: accepted-pending

## 文脈

[ADR 0251](0251-canvas-font-editor.md) は Canvas のフォントエディターを段階的に導入し、v3 で試し組みと別名保存を行うと定めている。
この ADR では、管理下のフォントを読み、画面上の変更列を保存するまでの ktav との接続を定める。

## 調査した事項

Aleph のフォントライブラリは設定済みの ktav を別プロセスとして起動し、結果を JSON として読む。
起案時点の main からはフォントの一括編集 CLI を呼び出す経路を確認できなかった。
ktav の一括編集 CLI は、閲覧データを返す `font batch inspect` と、版 1 の変更列を適用する `font batch apply` を持つ。
[ライブラリの ktav 呼び出し](https://github.com/tett23/aleph/blob/a176709e775424a594b0378dd5667c25edb40fe1/src-tauri/src/ktav_library.rs)、
[ktav ADR 0061](https://github.com/tett23/ktav/blob/a2e7cdcec88542a48333a1ee1b8841623ab04e23/docs/adr/0061-expose-font-batches-to-cli-clients.md)

## 実装すること

管理下のフォントを開くときは、Rust 側のライブラリから同じ状態ディレクトリと書体 ID で `font batch inspect FONT_ID --json` を呼ぶ。
得られたフォントのハッシュとフェイス番号を変更列の原本情報に使う。
閲覧のみの版で提供する操作は、字形や位置調整の参照までとする。

v3 では、画面の操作と Emet が作った操作列を、同じ版 1 の変更列として保持する。
送りの変更と横組みの個別ペアを含む試し組みでは、同じ書体、文字列、機能指定を使い、字形列と各字形の送りを比較できるようにする。
利用者が別名保存を確定したあと、Rust 側は版 1 の JSON を一時ファイルに書き、`font batch apply FONT_ID edits.json --to DIR --json` を呼ぶ。
適用の診断は操作番号を保持して表示し、成功した場合は ktav が返したフォントと記録を使う。

## 実装しないこと

原本の上書きと ktav の版 1 の変更列の拡張は扱わない。

## 不変条件

- I1: 保存に渡す変更列の原本情報と操作順は、最後に確認した試し組みの変更列と等しい。
- I2: 閲覧、試し組み、取り消しだけでは `font batch apply` を呼ばない。
- I3: ktav が原本や変更列を拒んだ場合は、診断と、診断に操作番号があればその番号を表示し、成功として表示しない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 閲覧または取り消し | apply の呼び出し 0 回 | I2 |
| 送り幅 1 件と個別ペア 1 件の変更後に別名保存 | 試し組みと同じ変更列を apply に渡す | I1 |
| 末尾の操作が原本と衝突する変更列 | ktav の操作番号を表示し、保存を完了と表示しない | I3 |

## 受けいれ条件

- A1: Aleph で一字の送り幅と一組のカーニングを変更すると、試し組みと、同じ変更列を保存したフォントを組み直した結果で、字形列と各字形の送りが一致する。

## テスト設計

`adr0269_i1_i2_i3` は ktav 呼び出しの引数と、成功・失敗時の画面の応答を比較する。
A1 は v3 の実機と一括編集 CLI を備えた ktav で確認する。
この結果を ktav の一括編集の受けいれ記録にも使う。

## トレードオフ

既存の ktav の設定と原本検査を共用できる一方、編集機能には対応 CLI の版が要る。
読み込んだ原本と同じ版を保存に使えなかったときは、読み直しが必要になる。

## 参考文献

- [ktav ADR 0055](https://github.com/tett23/ktav/blob/a2e7cdcec88542a48333a1ee1b8841623ab04e23/docs/adr/0055-batch-font-edits.md)
- [ktav ADR 0061](https://github.com/tett23/ktav/blob/a2e7cdcec88542a48333a1ee1b8841623ab04e23/docs/adr/0061-expose-font-batches-to-cli-clients.md)
