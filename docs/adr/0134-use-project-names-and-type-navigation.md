# ADR 0134: 設定の名前と型への操作を Golem LSP につなぐ

Status: accepted-pending

## 文脈

Aleph は原稿と Emet の右クリックでシンボルを操作する。
プロジェクトの設定で定義された名前や、原稿と Emet の名前の型についても、同じエディタから調べたい。

## 調査した事項

- Aleph はプロジェクト直下の `style.toml` の補完を扱う。[ADR 0128](0128-complete-golem-style-settings.md)
- 原稿と Emet のコンテキストメニューは定義、参照、改名を扱う。改名の項目は Golem の改名機能とカーソル位置の文字列から選ぶ。[ADR 0132](0132-expose-lsp-symbol-operations-in-context-menus.md)
- 最新のコンテキストメニューの実装では、シンボル操作とホバーの問い合わせを原稿と Emet に限っている。[LSP 接続の実装](../../app/lsp/mount.ts)

## 実装すること

プロジェクト直下の `style.toml` と `manifest.toml` でも、Golem が提供する名前の補完、定義への移動、改名、型または種類のホバーを表示する。TOML の補完対象を `style.toml` に限っていた [ADR 0128](0128-complete-golem-style-settings.md) の規則に `manifest.toml` を加える。
原稿と Emet の既存の操作は同じ方法で使えるようにする。
名前空間の解決と型は Golem の応答から得る。原稿の import 名前空間の改名には、原稿と Emet の既存の改名と同じく `textDocument/rename` を使う。

初期化時に改名の事前確認に対応すると通知する。
Golem が `prepareRename` に対応する場合は、サーバーがその位置で改名できる名前を返したときにだけ「名前の変更」を出す。
入力欄にはサーバーが返した現在の名前を入れる。
事前確認に対応しない Golem では、既存の判定を使う。[ADR 0132](0132-expose-lsp-symbol-operations-in-context-menus.md)

型の定義を提供する Golem には `textDocument/typeDefinition` を送り、開ける位置が返った場合に「型の定義へ移動」を出す。
移動先が複数なら一覧から選ぶ。
Emet のコードアクションは、既存のメニューで Golem の応答を表示する。これらの操作は、サーバーが関係する機能を提供する場合に有効になる。

要求前に未保存の内容を送る。
応答を待つ間に文書か位置が変わった場合は古い応答を使わない。
位置の検証と、プロジェクト内のファイルに対する編集の適用には既存の規則を使う。[ADR 0132](0132-expose-lsp-symbol-operations-in-context-menus.md)

## 実装しないこと

Aleph 独自の名前解決と、プロジェクト直下の二つの設定ファイル以外の TOML へのシンボル操作の追加。

## 不変条件

- `I1`: サーバーが事前確認に対応する場合、改名の項目と初期値は選んだ位置への事前確認の結果に一致する。
- `I2`: 型の定義の候補は、返されたプロジェクト内の有効なファイル位置だけからなる。
- `I3`: 要求後に対象が変わった場合、古い応答からメニューや編集を作らない。
- `I4`: 新しい TOML の操作は、プロジェクト直下の `style.toml` と `manifest.toml` に限る。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 事前確認が現在名と範囲を返す | 改名項目と現在名の初期値が出る | I1 |
| 事前確認の結果が空 | 改名項目を出さない | I1 |
| 型の候補がプロジェクト外だけ | 型の定義の項目を出さない | I2 |
| 応答を待つ間にカーソルを動かす | 古い位置の操作を出さない | I3 |
| `manifest.toml` と同名のサブディレクトリのファイル | プロジェクト直下のファイルだけで要求 | I4 |

## 受けいれ条件

- `A1`: 実際の Aleph で設定と原稿の名前を引き、定義への移動と改名を使える。
- `A2`: 原稿または Emet の名前から型の定義を開き、Emet の選択範囲で Golem の修正を適用できる。

## テスト設計

`ADR 0134 I1, I2, I3, I4` は、模擬サーバーで機能の有無、古い応答、対象外ファイルと範囲外の候補を調べる。
`ADR 0134 A1, A2` は、対応した Golem を使い、実際の Aleph の補完欄、ホバー、コンテキストメニュー、適用後の文書を照合する。

## トレードオフ

メニューを作る前に事前確認が一往復増える。未対応のサーバーでも、既存の操作を使えるようにする。

## 参考文献

- [ADR 0128](0128-complete-golem-style-settings.md)
- [ADR 0132](0132-expose-lsp-symbol-operations-in-context-menus.md)
- [Golem root ADR 0552](https://github.com/tett23/golem/blob/db1872ed5/docs/adr/0552-rename-manuscript-import-namespaces.md)
- [Golem root ADR 0553](https://github.com/tett23/golem/blob/db1872ed5/docs/adr/0553-prepare-symbol-renames-in-lsp.md)
- [Golem root ADR 0554](https://github.com/tett23/golem/blob/db1872ed5/docs/adr/0554-jump-to-lsp-type-definitions.md)
- [Golem root ADR 0555](https://github.com/tett23/golem/blob/db1872ed5/docs/adr/0555-offer-emet-code-actions.md)
- [Golem root ADR 0556](https://github.com/tett23/golem/blob/db1872ed5/docs/adr/0556-complete-and-navigate-project-names-in-lsp.md)
