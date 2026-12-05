# ADR 0153: ktav を外部ツールの設定に加える

Status: proposed

## 文脈

ktav はフォントとライセンスを管理する外部ツールである。Aleph で使う外部ツールの場所と版を確認するため、Golem と shem を設定する節で ktav も扱う。

## 調査した事項

Golem と shem の設定には、使っているバイナリの場所と `--version` の出力を表示する。設定では、バイナリの選択、再読み込み、デフォルトへの復帰ができる（[ADR 0008](0008-golem-and-shem-binaries.md)、[ADR 0112](0112-reload-golem-and-shem-binaries.md)）。Aleph の作業環境にある ktav で `ktav --version` を実行すると、`ktav 1.0.0-rc1` と表示された。

## 実装すること

設定の節の名前を「Golem・shem・ktav」とし、shem の下に「ktav のバイナリ」を追加する。「LSP 停止」の案内にも新しい節名を使う（[ADR 0147](0147-guide-recovery-from-stopped-lsp.md)）。ktav の行では、見つけたバイナリのパスと版を表示し、見つからない場合は理由を表示する。

ktav の行では「選択」「再読み込み」「デフォルトに戻す」が使える。パスを直接入力した場合は、既存のネイティブの確認を経て `ktavPath` に保存する。

ktav のパスが指定されていない場合は、既存の外部ツールと同じく、同梱リソース、`~/.local/bin`、Homebrew、`PATH` の順で探す。設定画面から ktav に渡す引数は `--version` とする。

## 不変条件

- I1: ktav の行に、選択された実行ファイルのパスと版、または見つからない理由が出る。
- I2: ktav の明示パスは既存のネイティブの選択か確認を経て保存し、デフォルトに戻すと ktav の明示パスだけを外す。
- I3: ktav の再読み込みでは、その行の情報だけを更新し、Golem の LSP 接続を作り直さない。
- I4: ktav の追加後も、プロジェクトのツール実行口が受け付けるツールとサブコマンドは変わらない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| ktav を既定の場所の一つから見つけた | パスと版を出す | I1 |
| ktav が見つからない | ktav の行に理由を出す | I1 |
| パスの確認をキャンセルした | それまでのパスを使う | I2 |
| ktav の明示パスをデフォルトに戻した | ktav を既定の順で探す | I2 |
| ktav を再読み込みした | ktav の情報を読み、Golem LSP はそのまま使える | I3 |
| プロジェクトのツール実行口で ktav を実行しようとした | 実行を拒む | I4 |

## 受けいれ条件

- A1: 設定の同じ節で Golem、shem、ktav の三つの行が順に表示される。
- A2: macOS で手元の ktav が見つかり、設定のパスと版がそのバイナリの出力と合う。

## テスト設計

Rust のテストで、ktav のパスの保存とプロジェクトのツール実行口の制限を確かめる（I2、I4）。TypeScript のテストで、ktav の行の表示と再読み込みを確かめる（I1、I3、A1）。macOS では設定を開き、三つの行と ktav の検出結果を確認する（A1、A2）。

## 参考文献

- [Aleph ADR 0008](0008-golem-and-shem-binaries.md)
- [Aleph ADR 0042](0042-ipc-trust-boundary.md)
- [Aleph ADR 0050](0050-paths-the-writer-chooses.md)
- [Aleph ADR 0112](0112-reload-golem-and-shem-binaries.md)
- [Aleph ADR 0147](0147-guide-recovery-from-stopped-lsp.md)
