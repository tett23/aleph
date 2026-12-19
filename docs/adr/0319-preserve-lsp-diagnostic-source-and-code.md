# ADR 0319: LSP 診断の表示用 source と code を保持し、内部バケット名 default と分離する

Status: proposed

## 文脈

下部パネルの「問題」タブには、LSP 由来のエディタ診断の本来の出どころ（`golem` など）と診断のコード（`G05004`、`emet/E02102` など）が表示されず、内部の置換バケット名である `default` が表示されていた。
そのため、書き手はどのツールが出した診断か、どのコードの診断かを下部パネルから判別できなかった。

また、[ADR 0190](0190-fold-problems-to-show-golem-explain.md) は「実装しないこと」でエディタ診断の LSP コードを問題の行に通さないとしていた。
しかし、今回の修正では置換バケット名と表示用の `source` および `code` を明確に分離し、LSP が返す `code` も `Problem.code` まで通す。
本 ADR はその分離と、`ADR 0190` の当該箇所の一部置き換えを記録する。

## 調査した事項

調べた版は `d799a40` である。

- [app/lsp/client.ts:6-11](https://github.com/tett23/aleph/blob/d799a40/app/lsp/client.ts#L6-L11) の `LspDiagnostic` 型は `range`、`severity`、`message`、`source` を持つが、`code` を持たない。
- [app/lsp/mount.ts:83-85](https://github.com/tett23/aleph/blob/d799a40/app/lsp/mount.ts#L83-L85) の `attachCanvasLspDiagnostics` は、`setDiagnostics` の第 2 引数（置換単位のバケット名）に `"default"` を渡している。
- [app/lsp/mount.ts:163-167](https://github.com/tett23/aleph/blob/d799a40/app/lsp/mount.ts#L163-L167) の `toDiagnostics` は `d.source` を保持するが、`code` を落としている。
- [app/ed/diag.ts:6-7](https://github.com/tett23/aleph/blob/d799a40/app/ed/diag.ts#L6-L7) の `Diag` 型と [app/editor/types.ts:143](https://github.com/tett23/aleph/blob/d799a40/app/editor/types.ts#L143) の `Editor.diagnostics` 戻り値型は、`code` を持たない。
- [app/editor/canvas-trial/check-diagnostics.ts:62-70](https://github.com/tett23/aleph/blob/d799a40/app/editor/canvas-trial/check-diagnostics.ts#L62-L70) の `lineDiagnostics` は、各診断の `source` に置換バケット名を入れ、`code` を空文字列にしている。
- [app/editor/canvas-trial/host.ts:233](https://github.com/tett23/aleph/blob/d799a40/app/editor/canvas-trial/host.ts#L233) は、`entry.source === "default"` で LSP 由来の診断を選んで右クリックのコードアクション対象にしている。
- [app/editor/canvas-trial/check-diagnostics.ts:75-84](https://github.com/tett23/aleph/blob/d799a40/app/editor/canvas-trial/check-diagnostics.ts#L75-L84) の `editorDiagnostics` は、各診断自身の `d.source` を捨てて置換バケット名（`"default"` など）で上書きしている。
- [app/problemsmount.ts:49-60](https://github.com/tett23/aleph/blob/d799a40/app/problemsmount.ts#L49-L60) の `editorProblems` は、`source: x.source ?? ""` としてバケット名 `"default"` をそのまま出力し、`code` を `""` に固定している。
- [app/problems.ts:26-37](https://github.com/tett23/aleph/blob/d799a40/app/problems.ts#L26-L37) の `GOLEM_PROBLEM_SOURCES` は `check`、`lint`、`preflight`、`build`、`migrate`、`試し組み` の 6 つであり、`golem` は含まれないため、[ADR 0315](0315-copy-missing-fonts-from-diagnostics.md) の `isMissingFontProblem` の対象には影響しない。
- [src-tauri/src/guard.rs:240-252](https://github.com/tett23/aleph/blob/d799a40/src-tauri/src/guard.rs#L240-L252) の `explain_args` は、`golem_code`、`plugin_code`、`emet_code` に一致する単一の診断コード（`G05004` や `emet/E02102` など）を許可している。

## 実装すること

- `LspDiagnostic` に `code?: string | number` を追加し、`Diag` と `Editor.diagnostics` の戻り値型に `code?: string` を追加する。
- `app/lsp/mount.ts` の `toDiagnostics` は、`d.code` を文字列化して前後空白を除去し、空でないときだけ `code` として保持する。
  `attachCanvasLspDiagnostics` が `setDiagnostics` に渡す第 2 引数は、既存の置換単位と `host.ts:233` のコードアクション判定を保つため `"default"` のままにする。
- `app/editor/canvas-trial/check-diagnostics.ts` の `editorDiagnostics` は、表示用の `source` を `d.source ?? (bucket === "default" ? "" : bucket)` で決め、空のときは `source` プロパティを省く。
  あわせて `d.code` が定義されていればそのまま返す。
  一方で、`lineDiagnostics` は既存の `"default"` フィルタ（`host.ts:233`）と [ADR 0235](0235-show-the-dependency-structure-of-panini-p02005-in-the-hover.md) の panini 吹き出し仕様を保つため、置換バケット名を `source` に、`""` を `code` に入れ続ける。
- `app/problems.ts` に `EditorDiagnostic` 型と `fromEditor` を追加し、`app/problemsmount.ts` の `editorProblems` から呼び出して `source: x.source ?? ""` と `code: x.code ?? ""` を `Problem` へ渡す。
  これにより、LSP の診断が非空の `code` を持つ場合も、既存の [ADR 0190](0190-fold-problems-to-show-golem-explain.md) の `problemRows` が開閉の印を付けて `golem explain` を呼び出せる。
- [ADR 0190](0190-fold-problems-to-show-golem-explain.md) のステータス行に、「実装しないこと」のうち「エディタの診断 (LSP) のコードを、問題の行に通すこと」を本 ADR で置き換えた旨を記録する。
- `docs/specifications.md` の Canvas エディタ診断と下部パネル「問題」タブの記述を本 ADR に合わせて更新する。

## 実装しないこと

- `setDiagnostics` の第 2 引数（`"default"` バケット名）や `canvas-trial/host.ts` の `entry.source === "default"` 判定の変更。
- `panini` の `rule` フィールドを `Problem.code` に流すこと（[ADR 0235](0235-show-the-dependency-structure-of-panini-p02005-in-the-hover.md) のとおり空のままにする）。
- `app/problem-explain.ts` の重複排除や開閉キー規則、および `guard.rs` の `explain_args` 検査規則の変更。
- LSP 診断の `codeDescription` URL を使って説明を開くこと。

## 型とデータ構造

変更する型は次のとおりである。

```ts
// app/lsp/client.ts
export type LspDiagnostic = {
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
  severity?: number;
  code?: string | number;
  message: string;
  source?: string;
};

// app/ed/diag.ts
export type Diag = { from: number; to: number; severity: Severity; message: string; source?: string; code?: string; rule?: string };

// app/problems.ts
export type EditorDiagnostic = { line: number; col: number; severity: "error" | "warning" | "info" | "hint"; message: string; source?: string; code?: string };
```

## 不変条件

- I1: `toDiagnostics` は `LspDiagnostic` の `source` を保持し、`code` が文字列または数値で空白除去後に非空ならその文字列を `code` に保持し、未定義や空白のみなら `code` を省略し、`attachCanvasLspDiagnostics` は置換バケット名 `"default"` を渡し続ける。
- I2: `editorDiagnostics` は各診断自身の `source` を優先し、それが無い `"default"` バケットの診断では `source` を省略して `"default"` を返さず、`d.code` があればそのまま返す。
- I3: `lineDiagnostics` は置換バケット名を `source` に、`""` を `code` に入れ続け、バケット単位の置換は他バケットの診断に影響しない。
- I4: `fromEditor` は `source` と `code` を欠落時に `""` として `Problem` に写像し、`hint` と `info` を `"info"` に写像し、`"default"` バケット名を出力しない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| LSP 診断 `{ source: "golem", code: "G05004" }` | バケット `"default"` のまま、`Diag` に `source: "golem"`、`code: "G05004"` | I1 |
| LSP 診断 `{ source: "golem", code: "emet/E02102" }` | `Diag` に `source: "golem"`、`code: "emet/E02102"` | I1 |
| LSP 診断 `{ source: "golem", code: 42 }` | `Diag` に `code: "42"` | I1 |
| LSP 診断 `{ source: "golem", code: "   " }` | `Diag` の `code` は `undefined` | I1 |
| LSP 診断 `source` なし、`code` なし | `Diag` の `source` と `code` は `undefined` | I1 |
| `"default"` バケット、`{ source: "golem", code: "G05004" }` | `editorDiagnostics` は `source: "golem"`、`code: "G05004"` | I2 |
| `"default"` バケット、`source` なし、`code: "G01001"` | `editorDiagnostics` は `source` 省略、`code: "G01001"` | I2 |
| `"default"` バケット、`source` なし、`code` なし | `editorDiagnostics` は `source` と `code` を省略 | I2 |
| `"panini"` バケット、`{ rule: "P02005" }` | `editorDiagnostics` は `source: "panini"`、`code` 省略 | I2 |
| `"proofread"` バケット、`{ source: "punctuation" }` | `editorDiagnostics` は `source: "punctuation"`、`code` 省略 | I2 |
| `"default"` バケットを `lineDiagnostics` に渡す | `source: "default"`、`code: ""` | I3 |
| `"default"` バケットを空配列で置換する | `"default"` の診断だけ消え、`"panini"` と `"proofread"` が残る | I3 |
| `fromEditor` に `golem`/`G05004`、`emet`/`emet/E02102`、`hint` 裸診断 | `Problem` と `problemsCopyText` に `"default"` が出ず、本来の `source` と `code` が残る | I4 |

## 受けいれ条件

- A1: `golem` の LSP 診断（`G05004` および `emet/E02102`）が `fromEditor` を経て `Problem` とコピー文字列に本来の `source` と `code` 付きで現れ、`"default"` を含まず、`problemRows` が開閉の印（`toggle: "closed"`）を付ける。

## テスト設計

- I1 は `app/lsp/canvas-diagnostics.test.ts` で、`attachCanvasLspDiagnostics` 経由の `toDiagnostics` 出力とバケット名 `"default"` を確認する。
- I2 と I3 は `app/editor/canvas-trial/check-diagnostics.test.ts` で、`editorDiagnostics` と `lineDiagnostics` の出力とバケット置換分離を確認する。
- I4 と A1 は `app/problems.test.ts` で、`fromEditor`、`problemsCopyText`、`problemRows` を確認する。
- テスト名は `ADR 0319 I<番号>: ` または `ADR 0319 A<番号>: ` で始める。

## トレードオフ

- `proofread` の各診断は `d.source`（`punctuation` など）を持つため、`editorDiagnostics` の表示 `source` もバケット名 `proofread` ではなく規則 ID になる。
  どの規則が検出したかが下部パネルで直接分かる一方で、バケット名での一括判別はしなくなる。
- LSP が非 Golem 形式のコードを返した場合、`problemRows` は開閉の印を付ける。
  押されたときは既存の `guard.rs` の `explain_args` が拒否してエラー文を表示するため、安全性は保たれる。

## 参考文献

- [ADR 0190: 問題の行を折りたたみ、開くと golem explain の説明を出す](0190-fold-problems-to-show-golem-explain.md)
- [ADR 0230: Canvas エディタで LSP の診断を出し、⌘S で整形する](0230-show-lsp-diagnostics-and-format-on-save-in-the-canvas-editor.md)
- [ADR 0235: panini の P02005 のホバーに、その文の係り受けを出す](0235-show-the-dependency-structure-of-panini-p02005-in-the-hover.md)
- [ADR 0293: golem migrate の .emet 移行と emet/E0xxxx 診断に対応する](0293-follow-golem-migrate-emet-and-emet-diagnostics.md)
- [ADR 0315: 不足フォントの診断行と通知から共有ライブラリを操作できるようにする](0315-copy-missing-fonts-from-diagnostics.md)
