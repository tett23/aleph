# ADR 0128: style.toml の LSP 補完と合成フォントの表示名

Status: superseded [{"part":"TOML の補完対象と不変条件 I1","by":["docs/adr/0134-use-project-names-and-type-navigation.md"],"kind":"replace"}]

## 文脈

Golem は `style.toml` の `unicode-fonts` で、文字や文字種ごとに使用するフォントを選ぶ。
Aleph でこの設定を書いたり、見出しや文字スタイルに合成フォントを割り当てたりするときに、Golem が返す補完候補を使いたい。
フォントの役割を候補から選ぶ際は、設定された表示名も見て選べるようにする。

## 調査した事項

- Aleph はプロジェクト内の TOML の内容をすでに Golem LSP に同期する。エディタから補完を要求する機能は `.gm` と `.emet` のシートに付けている。[Aleph の LSP 接続](https://github.com/tett23/aleph/blob/1e8591da9e5bb611851dec1c95b1762c5230e09b/app/lsp/mount.ts#L158)
- Aleph の補完欄は候補の `label` の横に `detail` を表示し、確定時は `insertText` があればその値を挿入する。補完を手動で呼ぶキーは Ctrl+Space である。[Aleph の補完欄](https://github.com/tett23/aleph/blob/1e8591da9e5bb611851dec1c95b1762c5230e09b/app/ed/panels.ts#L28)、[Aleph のキー操作](https://github.com/tett23/aleph/blob/1e8591da9e5bb611851dec1c95b1762c5230e09b/app/ed/editor.ts#L195)
- [Golem root ADR 0549](https://github.com/tett23/golem/blob/eb303e5a540084072a94e3b542b70bc626ca34f7/docs/adr/0549-compose-pdf-fonts-by-unicode-class.md) を含む Golem に `textDocument/completion` を送り、`[fonts.body]` 内で `unicode-fonts` が候補に返ることを確認した。手元の旧バイナリでは、このキーは候補に返らなかった。

## 実装すること

### 補完の対象

Golem プロジェクト直下の `style.toml` を開いたときは、既存の文書同期とプロジェクトの LSP 接続を使って `textDocument/completion` を送る。
Ctrl+Space で補完を呼べる。
入力中は、カーソルの直前に入力済みの候補の一部があるときも補完を呼ぶ。
送信前にエディタの編集内容を LSP に反映し、保存前の新しい役割や表示名を補完に使う。
候補の有無と内容は Golem が決める。
空の応答やサーバーの応答が得られないときは、候補欄を閉じる。

### 表示と入力

補完には、サーバーが返した `label`、`detail`、`insertText` と既存の候補欄を使う。
確定すると、カーソル位置までの入力済みのキー、ヘッダーの区切りの後ろの名前、または値の入力片を、サーバーが返した挿入文字列で置き換える。
`insertText` がなければ `label` を使う。
引用符の中で補完したときは、値の入力片を置き換え、外側の引用符は残す。
カーソルや文書が変わった後に返った古い候補は表示しない。

合成フォントの表示名を提供する Golem では、フォント役割の候補の `detail` に表示名を載せる契約とする。
たとえば表示名が「本文明朝と約物」の役割 `body` は、候補欄に役割名と表示名を並べ、確定すると引用符の有無に応じた役割名を挿入する。
同じ表示名の候補も役割名で区別できる。
`detail` を返さない Golem の候補は役割名だけを表示する。
表示名の決め方は Golem 側の提案 0550 に従う。
Aleph は `display-name` を読み取って候補を作る処理を持たず、表示名を提供しない Golem でも通常の設定補完を使う。

## 実装しないこと

- `manifest.toml` や、プロジェクト直下の `style.toml` 以外の TOML ファイルへの LSP 補完の追加。
- TOML の LSP による整形、ホバー、色付け、エディタ内の診断表示の追加。
- フォント見本のパネルから合成フォントの設定を編集する機能。

## 不変条件

- `I1`: TOML の補完要求はプロジェクト直下の `style.toml` に限り、送信済みの最新のテキストとカーソル位置で、そのプロジェクトの Golem LSP に送る。
- `I2`: 候補の表示名の有無や重複によらず、確定時に入力するのはサーバー指定の挿入文字列である。
- `I3`: 置換するのは入力済みの補完対象だけで、前後の引用符や区切りは残る。
- `I4`: 古い応答や空の応答では補完欄を表示しない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| プロジェクト直下の `style.toml` に `unicode-fo` を入力 | キー候補を要求し、確定すると `unicode-fonts` を一度だけ挿入する | I1, I3 |
| `[fonts.` の直後、または別のキーに続く `.` の後ろで補完 | ドットより後ろの名前を挿入する | I3 |
| `font = "bo"` の閉じる引用符の直前で `body` を選択 | `font = "body"` になり、候補欄の表示名は設定に入らない | I2, I3 |
| 同じ表示名の `body` と `heading` | 両方を表示し、それぞれの役割名を挿入する | I2 |
| 旧版の Golem が `detail` なしの候補を返す | 役割名を表示して挿入する | I2 |
| プロジェクト外、またはプロジェクト内の別の TOML | この補完要求を送らない | I1 |
| 応答を受け取る前に入力を変更する | 変更前の候補は表示しない | I4 |

## 受けいれ条件

- `A1`: Aleph で `style.toml` を開き、Ctrl+Space またはキーの入力から Golem の補完候補を選べる。
- `A2`: 表示名を提供する Golem では、未保存の表示名の変更が次の補完候補に反映され、選択した役割名を引用符が一組になる形で挿入できる。

## テスト設計

- `ADR 0128 I1, I4` のテストは、模擬 LSP への文書同期と補完要求を調べる。対象外のファイル、カーソルの移動、編集中の応答、空の応答を含める。
- `ADR 0128 I2, I3` のテストは、候補欄と適用後のテキストを調べる。表示名がない場合と同じ表示名の候補、引用符の内外、ドットとハイフンを含む入力、日本語と補助平面の文字が手前にある行を含める。
- `ADR 0128 A1, A2` の結合テストは、Golem LSP と Aleph のエディタを接続し、`[fonts.body]` のキー候補と、文字スタイルの `font` の候補を確かめる。表示名を保存せずに変更して候補を呼び直し、更新後の表示名と挿入される役割名を照合する。

## トレードオフ

既存の LSP 接続と候補欄を使えば、Aleph が Golem の設定スキーマや表示名の規則を持つ必要がない。
表示名が候補に出るかは、選択した Golem の対応による。

## 参考文献

- [ADR 0009](0009-lsp-and-formatting.md)
- [ADR 0112](0112-reload-golem-and-shem-binaries.md)
- [Language Server Protocol 3.17](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/#textDocument_completion)
