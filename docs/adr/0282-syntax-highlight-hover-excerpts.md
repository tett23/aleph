# ADR 0282: Emet などのシンボルホバーと定義の抜き書きにシンタックスハイライトを適用する

Status: accepted-pending

## 文脈

[ADR 0277](0277-show-definitions-in-symbol-hovers-and-emet-inlay-hints.md) の受け入れ確認において、Emet のシンボルにポインターを重ねたとき、ホバーのシグネチャ行と定義の抜き書きがすべて単色のプレーンテキストとして表示されることが確認された。
エディタ本文ではレキシカルハイライトによりキーワード・型・演算子・コメントが色分けされているため、ホバー内でも同じ色分けを効かせて読みやすくする必要がある。

## 調査した事項

`main` の `93758c1` で、ホバーの生成、描画、およびシンタックスハイライトの仕組みを調べた。

[app/editor/canvas-trial/hover-content.ts:7-17](https://github.com/tett23/aleph/blob/93758c1/app/editor/canvas-trial/hover-content.ts#L7-L17) の `hoverHtml` は、LSP が返す説明文 `found.text` を `<div class="hover">` に、定義の抜き書き `found.excerpt.lines` を `<pre class="hover-excerpt">` に出力する。
どちらも文字列を `esc()` で HTML エスケープするのみで、トークンごとの `<span>` 分割を行っていない。

[app/style.css:233-237](https://github.com/tett23/aleph/blob/93758c1/app/style.css#L233-L237) は、`.ed:not(.no-fallback)` の配下に限って `.t-mark`・`.t-comment`・`.t-cmd`・`.t-keyword`・`.t-operator`・`.t-expr`・`.t-string`・`.t-type`・`.t-number` などの色を定めている。
[app/style.css:262](https://github.com/tett23/aleph/blob/93758c1/app/style.css#L262) の `.ed-popup .hover-excerpt` は `color: var(--text)` と等幅フォント `var(--mono)` のみを持ち、`.ed` の外にあるためエディタのトークン色規則が当たらない。

[app/ed/lang.ts:382-422](https://github.com/tett23/aleph/blob/93758c1/app/ed/lang.ts#L382-L422) の `createHighlighter(languageOf(kind))` は、`gm`・`emet`・`md`・`toml` などの言語種別 `kind` に応じて、先頭行から状態を引き継ぎながら各行のトークン範囲（`from`, `to`, `className`）を純粋に計算できる。
[app/lsp/mount.ts:459-463](https://github.com/tett23/aleph/blob/93758c1/app/lsp/mount.ts#L459-L463) の `symbolHoverAt` は、定義先ファイルのパス `first.path` と全文 `source`、開始行 `first.line`（0 始まり）を取得して `definitionExcerpt(source, first.line)` を呼んでおり、抜き書きの言語種別と先行行の文脈を手元に持っている。

## 実装すること

### 定義の抜き書きのハイライト

`definitionExcerpt`（またはその補助関数）は、定義先の全文 `source`、開始行 `line` に加えて、定義先ファイルの種別 `kind` を受け取る。
`createHighlighter(languageOf(kind))` で 1 行目から抜き書きの末尾行まで状態を進め、抜き書き対象の各行についてトークン列を取得する。
各行の文字列をトークン範囲に沿って分割し、トークンがある部分には `<span class="t-<className>">...</span>` を、トークン外の空白や記号はそのまま出力する。
すべてのテキスト片は `esc()` で HTML エスケープし、8 行を超えて省略される末尾の `"…"` にはトークン色クラスを付けない。

### ホバー説明文のハイライト

`symbolHoverAt` は、ホバー対象ファイルの種別が `emet` であるとき、LSP の `textDocument/hover` が返した説明文の先頭コード行（型シグネチャ行）についても `languageOf("emet")` のハイライターでトークン分割し、ホバー本文に色付きで表示する。
`emet` 以外のファイル（`gm` や `toml` など）の説明文や、プレーンな日本語説明文は従来どおりエスケープしたテキストとして扱う。

### スタイルシートの適用範囲

[app/style.css](https://github.com/tett23/aleph/blob/93758c1/app/style.css) のトークン色規則（`.t-mark`・`.t-comment`・`.t-keyword`・`.t-operator`・`.t-expr`・`.t-string`・`.t-type`・`.t-number` など）を、`.ed:not(.no-fallback)` だけでなく `.ed-popup` の配下（`.ed-popup .hover` と `.ed-popup .hover-excerpt`）にも適用する。
プロポーショナル本文向けの縮小指定（`font-size: 0.86em`）はすでに `var(--mono)` を使う `.hover-excerpt` やコード行には重ねない。

## 実装しないこと

- 未開の定義先ファイルに対して LSP へ `textDocument/semanticTokens/full` を追加要求すること。ホバー表示の応答遅延を避けるため、手元の `source` とレキシカルハイライターで即時に色付けする。
- ホバー内の抜き書きの行クリックによるジャンプや、コードブロックの折りたたみ UI を追加すること。定義先への移動は既存の定義ラベル行のクリックが担う。

## 型とデータ構造

`DefinitionExcerpt`（[app/editor/types.ts](https://github.com/tett23/aleph/blob/93758c1/app/editor/types.ts)）に各行のトークン分割結果、またはハイライト済み行データを保持する。

```ts
export type HighlightSpan = {
  text: string;
  className?: string;
};

export type DefinitionExcerpt = {
  lines: string[];
  highlightedLines?: HighlightSpan[][];
  truncated: boolean;
};
```

`SymbolHover` にも同様に、ホバー説明文をハイライト済み行として渡せる任意フィールド `highlightedText?: HighlightSpan[][]` を持たせる。
任意フィールドとすることで、既存の `SymbolHover` や `DefinitionExcerpt` を直接組み立てる単体テストを壊さずに段階的に切り替えられる。

## 不変条件

- I1: 既知の言語 `kind`（`emet`・`gm`・`toml` など）で定義の抜き書きをハイライトするとき、各行の `HighlightSpan` の `text` を順に連結した文字列は元の行文字列と完全に一致する。
- I2: 未知の言語（`txt` や空文字）またはトークンが存在しない行では、元のテキストを HTML エスケープしたまま出力し、空の `<span>` や色クラスを付与しない。
- I3: 定義の開始行より前に複数行にまたがる構文や状態（ブロックコメントなど）がある場合、1 行目から状態を進めて抜き書き行をハイライトする。
- I4: 抜き書きが 8 行を超えて省略されるとき、末尾の `"…"` には色クラスを付けず、すべての出力テキストに HTML エスケープを適用する。
- I5: `emet` のホバー説明文をハイライトするとき、元の文字列と空白・改行を欠落させず、HTML エスケープを保つ。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `emet` の 1 行定義（`<` と `&` を含む） | `<span>` 連結が元の行と一致し、`<` と `&` がエスケープされる | I1, I4 |
| 未知の拡張子 `""` または `"txt"` | `<span>` を付けず `esc()` 済み文字列のみ出力 | I2 |
| 1〜3 行目がブロックコメント内で 4 行目が定義 | 状態を引き継いで 4 行目のコメント・通常トークンが正しく色分けされる | I3 |
| 9 行以上の定義（`truncated: true`） | 先頭 8 行のみハイライトされ、9 行目の `"…"` は色クラスなし | I4 |
| `emet` の型シグネチャ `pairs :: String -> List (String, String)` | キーワード・演算子・型に `t-*` クラスが付き文字欠落がない | I5 |

## 受けいれ条件

- A1: 開発版の Aleph で `book-filters` の `fn/book.emet` を開き、`pairs` にポインターを重ねると、ホバー上の `pairs :: String -> List (String, String)` と定義の抜き書き（`pub pairs :: ...`）にキーワード・型・演算子の色が付く。
- A2: 同じワークスペースの `.gm` で `@style-def` を参照するシンボルにポインターを重ねると、抜き書きの `@style-def` 行に Golem のレキシカルハイライトの色が付く。

## テスト設計

- `I1` から `I4` は、`app/lsp/symbol-hover.test.ts` および `app/editor/canvas-trial/hover-content.test.ts` に `ADR 0282 I1: ...` の形式で単体テストを追加し、各境界ケースを検証する。
- `I5` は、`app/editor/canvas-trial/hover-content.test.ts` で Emet シグネチャの `hoverHtml` 出力（タグ、クラス、エスケープ、文字一致）を検証する。
- `A1` と `A2` は、macOS の開発版 Aleph を起動して実際のホバー表示をスクリーンショットで確認し、結果を `docs/audits/` に記録する。

## トレードオフ

LSP の `semanticTokens/full` を定義先ファイルごとに取得する案は、より精密な意味情報に基づく色付けができる反面、未開のファイルを開くたびに追加の LSP 往復と同期管理が必要になり、ホバー表示が遅れる。
既存の `createHighlighter(languageOf(kind))` を使う案は、手元のテキストだけで即時に完結し、純粋関数として単体テストも容易である。
意味トークンが必要になった場合は、`highlightedLines` の生成元を拡張するだけで対応できるため、まずはレキシカルハイライトで実装する。

## 参考文献

- [ADR 0277: シンボルのホバーに定義を添え、⌘-クリックで定義へ移り、Emet に型のインレイヒントを出す](0277-show-definitions-in-symbol-hovers-and-emet-inlay-hints.md)
- [ADR 0009: Golem LSP との中継、診断、semantic tokens による色付け、整形と ⌘S](0009-lsp-and-formatting.md)
