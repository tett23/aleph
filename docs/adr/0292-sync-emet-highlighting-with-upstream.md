# ADR 0292: Emet の字句ハイライト定義を tett23/emet と同期し差分を自動検査する

Status: accepted-pending

## 文脈

`tett23/emet` は `0f7a8ae`（PR #139、[tett23/emet ADR 0096](https://github.com/tett23/emet/blob/0f7a8ae/docs/adr/0096-sync-peg-hs-head-and-highlight-generation.md)）において、[grammar/Emet.hpeg](https://github.com/tett23/emet/blob/0f7a8ae/grammar/Emet.hpeg) へ `%highlight` 注釈を導入し、TextMate 文法（[editors/textmate/emet.tmLanguage.json](https://github.com/tett23/emet/blob/0f7a8ae/editors/textmate/emet.tmLanguage.json)）と tree-sitter 定義（`editors/tree-sitter-emet/`）を生成するようになった。

一方、Aleph の [app/ed/lang.ts](../../app/ed/lang.ts) には手書きの Emet 字句トークナイザがあり、[ADR 0290](0290-highlight-new-emet-keywords.md) で新しいキーワードの一部を追加したものの、シンボルリテラルや新しい演算子、区切り記号、予約語分類への追従が追いついていない。
本 ADR では、Aleph の Emet 字句色付けを `tett23/emet` のハイライト定義と整合させ、両者の差分を自動検査する方針を定める。

## 調査した事項

`tett23/emet` の `origin/main`（`0f7a8ae`）にある `grammar/Emet.hpeg`（125 行目から 170 行目、842 行目から 973 行目）および `editors/textmate/emet.tmLanguage.json` と、Aleph の [app/ed/lang.ts](../../app/ed/lang.ts#L71-L101)、[app/style.css](../../app/style.css#L437-L439)、および [app/editor/canvas-trial/host.ts](../../app/editor/canvas-trial/host.ts#L86-L88) を突合し、次の差分を確認した。

- **予約語と単語境界の差分**: `Emet.hpeg` は `Reserved`（`pub`、`data`、`newtype`、`type`、`import`、`where`、`case`、`of`、`otherwise`、`class`、`instance`、`deriving`、`default`、`effect`、`perform`、`handle`、`with`、`resume`、`assume`、`in`、`lazy`、`forall`、および `DisallowedKw` の `as`、`if`、`then`、`else`、`for`、`while`、`let`）と `KwVia`（`via`）を `keyword` としているが、`EMET_KEYWORDS` には `for` と `while` が無い。さらに `EMET_KEYWORDS` は `\b` を使うため、`IdentCont`（`[A-Za-z0-9_']`）に含まれる `'` が単語境界になり、`type'` や `via'` の先頭部分が `t-keyword` と誤認される。
- **シンボルリテラルと文字リテラルの欠如**: `Emet.hpeg` は `SymQ`（`:"..."`）と `CharLit`（`'...'`）を `string` に、`SymId`（`:[A-Za-z_][A-Za-z0-9_']*`）と `Unit`（`()`）を `constant` に分類しているが、`app/ed/lang.ts` にはこれらの規則が無い。そのため `:foo` は `foo` が `t-var` に、`:"foo"` は `"foo"` だけが `t-string` に、`'a'` は `a` が `t-var` になる。
- **数値リテラルの差分**: `Emet.hpeg` の `Num` は指数表記（`[eE][+-]?[0-9]*`）を含むが、`app/ed/lang.ts` は `\d+(\.\d+)?` しか認識しない。
- **演算子と区切り記号の差分**: `Emet.hpeg` は `**`、`++`、`%`、`:=`、`@`、`?` を `operator` に、`(`、`)`、`[`、`]`、`{`、`}`、`::`、`:`、`,`、`;` を `punctuation` に分類している。一方、`app/ed/lang.ts` には `**`、`++`、`%`、`:=`、`@`、`?` が無く、`::` が `t-operator` になっており、その他の区切り記号はクラス無しでスキップされている。
- **トークンクラスの配色対応**: `app/style.css` と `app/editor/canvas-trial/host.ts` には `t-punct`（`--faint`）、`t-keyword` と `t-operator`（`--cmd`）、`t-string`、`t-type`、`t-number`（`--expr`）があるが、`constant` に対応する `t-constant` の配色規則はまだ無い。

## 実装すること

### 1. `app/ed/lang.ts` の Emet 字句規則の同期

[app/ed/lang.ts](../../app/ed/lang.ts) の `emet` トークナイザを `Emet.hpeg` の `%highlight` 分類に合わせて更新する。
[ADR 0290](0290-highlight-new-emet-keywords.md) で維持を決めた旧 Golem 互換要素（`inline`、`block`、`filter`、`fn` のキーワード、および `{- ... -}` ブロックコメント）は互換維持のため残し、それ以外を次の規則で揃える。

| `Emet.hpeg` カテゴリ | 対象トークン | Aleph クラス | 配色グループ |
| --- | --- | --- | --- |
| `comment` | `--...`、既存の `{- ... -}` | `t-comment` | `--faint` |
| `string` | `StrLit`（`"..."`）、`CharLit`（`'...'`）、`SymQ`（`:"..."`） | `t-string` | `--expr` |
| `constant` | `SymId`（`:[A-Za-z_][A-Za-z0-9_']*`）、`Unit`（`()`） | `t-constant` | `--expr` |
| `number` | `Num`（整数、小数、指数表記 `[eE][+-]?\d+`） | `t-number` | `--expr` |
| `keyword` | `Reserved`（`for`、`while` を含む全語）、`KwVia`、旧互換 4 語 | `t-keyword` | `--cmd` |
| `type` | `Upper`（`[A-Z][\w']*`） | `t-type` | `--expr` |
| `operator` | `->`、`=>`、`**`、`++`、`==`、`/=`、`<=`、`>=`、`&&`、`||`、`+`、`-`、`*`、`/`、`%`、`<`、`>`、`=`、`\|`、`:=`、`@`、`?`、`\`、`.` | `t-operator` | `--cmd` |
| `punctuation` | `::`、`:`、`(`、`)`、`[`、`]`、`{`、`}`、`,`、`;` | `t-punct` | `--faint` |

マッチング順序は最長一致を保つため、`SymQ`（`:"..."`）を `SymId`（`:foo`）および `Colon`（`:`）より先に、`ColonColon`（`::`）と `ColonEq`（`:=`）を `Colon`（`:`）より先に、複数文字演算子（`**`、`++`、`->`、`=>`、`==`、`/=`、`<=`、`>=`、`&&`、`||`）を 1 文字演算子より先に評価する。
キーワード判定の末尾境界には `\b` ではなく `(?![A-Za-z0-9_'])` を使い、`type'` や `via'` を `t-var` として扱う。
`app/style.css` と `app/editor/canvas-trial/host.ts` に `t-constant` を `--expr` グループとして追加する。

### 2. 上流定義のスナップショット保持と自動差分検査

`tett23/emet` の `editors/textmate/emet.tmLanguage.json` から抽出したカテゴリと規則の一覧（参照リビジョンを記録）を Aleph リポジトリ内にテスト用定義（例: `app/ed/emet-highlight.json`）として保持し、自動テストで `app/ed/lang.ts` との整合を検証する。
自動テストでは、スナップショット内の各 `repository` ルール（TextMate スコープから Aleph トークンクラスへの写像表に従う）に対する代表入力が、`app/ed/lang.ts` の `emet` トークナイザで期待どおりのクラスを返すことを検査する。
スナップショット側に新しいルールまたは新しい予約語が増えた場合、あるいは既存ルールのカテゴリが変わった場合に、許可リスト外の差分としてテストが失敗するようにする。

## 実装しないこと

- tree-sitter パーサーや TextMate 正規表現エンジンの Aleph エディタ本体への組み込み。
- LSP の `semantic_tokens`（[ADR 0277](0277-show-definitions-in-symbol-hovers-and-emet-inlay-hints.md)）の置き換え。
- `tett23/emet` リポジトリをビルド時やテスト時にネットワーク越しで取得する仕組み（ローカルのスナップショット定義で完結させる）。

## 型とデータ構造

スナップショットのメタデータおよびテスト用対応表は、次の構造を持つ JSON として保持する。

```ts
export type EmetHighlightSnapshot = {
  sourceRepo: "tett23/emet";
  sourceRev: string;
  rules: Record<string, {
    scope: string;
    sample: string;
    expectedClass: string;
  }>;
  keywords: string[];
};
```

## 不変条件

- I1: `app/ed/lang.ts` の `emet` トークナイザは、`Emet.hpeg` の `%highlight` が割り当てたすべてのカテゴリ（`comment`、`string`、`constant`、`number`、`keyword`、`type`、`operator`、`punctuation`）に対し、上表で定めた Aleph のトークンクラスを返す。
- I2: シンボルリテラル `:"..."` は `t-string` として 1 トークンになり、`:foo` は `t-constant` として 1 トークンになり、`:` が単独の `t-punct` に分離しない。
- I3: キーワード文字列の直後に `'` または英数字、`_` が続く識別子（例: `type'`、`via'`、`forEach`）は `t-keyword` にならず `t-var` を返す。
- I4: スナップショット定義にある全キーワードと全ハイライト規則の代表入力のうち、旧互換許可リスト以外の項目が `app/ed/lang.ts` と食い違う場合、自動検査テストが失敗する。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `:sym :"quoted" 'a' ()` | `:sym` と `()` が `t-constant`、`:"quoted"` と `'a'` が `t-string` | I1, I2 |
| `x := a ** b ++ [1e-3, 2]` | `:=`、`**`、`++` が `t-operator`、`[`、`,`、`]` が `t-punct`、`1e-3` が `t-number` | I1 |
| `for while type' via'` | `for`、`while` が `t-keyword`、`type'`、`via'` が `t-var` | I1, I3 |
| `f :: Int -> Int` | `::` が `t-punct`、`->` が `t-operator` | I1 |
| スナップショットへの未対応ルール追加 | 差分検査テストが失敗する | I4 |

## 受けいれ条件

- A1: `.emet` シートでシンボルリテラル、文字リテラル、指数表記数値、新しい演算子（`:=`、`**`、`++`、`%`、`@`、`?`）、区切り記号、および `for`/`while` を含むコードが意図した配色で表示される。
- A2: `app/ed/lang.test.ts` の同期検証テストが、スナップショットと `app/ed/lang.ts` の全規則一致を検証して通過する。

## テスト設計

[app/ed/lang.test.ts](../../app/ed/lang.test.ts) に、境界入力表を検証する単体テスト（`ADR 0292 I1, I2, I3: ...`）およびスナップショットファイル `app/ed/emet-highlight.json` を読み込んで全キーワードと全規則のトークン出力を照合するテスト（`ADR 0292 I4: ...`）を追加する。
あわせて、`tett23/emet` の `editors/textmate/emet.tmLanguage.json` から `app/ed/emet-highlight.json` を更新する同期スクリプトを置き、手動更新時の抜け漏れを防ぐ。

## トレードオフ

TextMate 正規表現（`(?>(...))` や所有量指定子 `++` など、PCRE / Oniguruma 固有構文を含む）をそのまま JavaScript の `RegExp` として実行すると互換性問題が起きるため、軽量スキャナは手動で維持し、スナップショットとの対応検査で同期を担保する方式を採る。
これにより、エディタの行単位増分トークナイズの性能と単純さを保ちながら、上流文法の変更追従漏れを機械的に検出できる。

## 参考文献

- [tett23/emet ADR 0096: peg-hs を HEAD（5d4e8fc）へ更新し highlight 生成機能に追従する](https://github.com/tett23/emet/blob/0f7a8ae/docs/adr/0096-sync-peg-hs-head-and-highlight-generation.md)
- [tett23/emet grammar/Emet.hpeg（0f7a8ae）](https://github.com/tett23/emet/blob/0f7a8ae/grammar/Emet.hpeg)
- [tett23/emet editors/textmate/emet.tmLanguage.json（0f7a8ae）](https://github.com/tett23/emet/blob/0f7a8ae/editors/textmate/emet.tmLanguage.json)
- [ADR 0290: Emet の新しいキーワードをシンタックスハイライトする](0290-highlight-new-emet-keywords.md)
