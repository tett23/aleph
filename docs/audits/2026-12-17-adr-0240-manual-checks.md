# [ADR 0240](../adr/0240-show-panini-dependencies-from-line-numbers.md) の受けいれ条件の確かめ

macOS で、`main`（コミット `16ac572`）の隔離デバッグ版（`dev.tett23.aleph.accept`）を起動し、[ADR 0240](../adr/0240-show-panini-dependencies-from-line-numbers.md) の受けいれ条件の一部を確かめた。
A2 後半（診断の印からの従来の診断表示）の実機クリック確認が未完了であるため、同 ADR のステータスは `accepted-pending` のまま維持する。

## 環境

- macOS、隔離識別子 `dev.tett23.aleph.accept` のデバッグ版（`main` `16ac572`）を使用した。
- ローカル HEAD バイナリ（`panini-lint` `f31bdad`）を使用した。

## 結果（一部確認）

| 条件 | 操作 | 結果 |
| --- | --- | --- |
| A1 | `sample-book/notes.txt` の診断が無い 2 行目の行番号をクリックした | カーソル位置（行 1, 列 1）を変えずに「係り受け」ホバーが開き、構文木を読めることを確認した |
| A2（一部） | `sample-book/notes.txt` の 2 行目にカーソルを置いて `Shift+Cmd+U` を押した | 「係り受け」ホバーが開くことを確認した。なお、診断印優先の自動検証 `app/fixtures/canvas-gutter.ts:121`（`ADR 0240 I2: the mark has priority over the number`）および `app/editor/canvas-gutter/gutter.test.ts:115` は合格している |

## 未確認・保留

- A2 後半: 1 行目の診断印のクリックで従来の診断が表示されることの実機確認は、今回の座標操作では `係り受け` が表示されたため保留とした。
