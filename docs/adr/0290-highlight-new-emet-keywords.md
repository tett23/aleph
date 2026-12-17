# ADR 0290: Emet の新しいキーワードをシンタックスハイライトする

Status: accepted-pending

## 文脈

tett23/emet では、行多相レコードと `newtype` / `deriving via`（[emet ADR 0086](https://github.com/tett23/emet/blob/1871743/docs/adr/0086-row-polymorphic-records-and-deriving-via.md)）、QTT 多重度と依存パターン拡張（[emet ADR 0087](https://github.com/tett23/emet/blob/1871743/docs/adr/0087-qtt-multiplicities-and-dependent-pattern-extensions.md)）、全称型（`forall`）、および型クラスと代数的エフェクトの構文が導入された。

しかし、Aleph のエディタが使う Emet の字句解析には古いキーワード一覧しか登録されていないため、これらの新しいキーワードが通常の識別子として扱われ、キーワード色で強調されない。
本 ADR では、Emet 文法のキーワード定義に合わせて Aleph のシンタックスハイライトを更新する。

## 調査した事項

tett23/emet の `origin/main` コミット `1871743` にある [grammar/Emet.hpeg](https://github.com/tett23/emet/blob/1871743/grammar/Emet.hpeg) には、次の `Kw*` 予約語規則が定義されている。
`pub`、`data`、`newtype`、`type`、`import`、`where`、`case`、`of`、`otherwise`、`class`、`instance`、`deriving`、`via`、`default`、`effect`、`perform`、`handle`、`with`、`resume`、`assume`、`in`、`lazy`、`forall` である。

一方、Aleph の [app/ed/lang.ts](../../app/ed/lang.ts#L71) にある `EMET_KEYWORDS` は `/(pub|inline|block|filter|fn|import|as|where|case|of|let|in|if|then|else|data|type|otherwise)\b/` だけを定義している。
そのため、`newtype`、`deriving`、`via`、`with`、`forall`、`class`、`instance`、`default`、`effect`、`perform`、`handle`、`resume`、`assume`、`lazy` が `t-keyword` として色分けされない。

## 実装すること

`app/ed/lang.ts` の `EMET_KEYWORDS` に、既存のキーワード（`inline`、`block`、`filter`、`fn`、`as`、`let`、`if`、`then`、`else` を含む）を保ったまま、不足している 14 個のキーワードを追加する。
追加する語は `newtype`、`deriving`、`via`、`with`、`forall`、`class`、`instance`、`default`、`effect`、`perform`、`handle`、`resume`、`assume`、`lazy` である。

単語境界の扱いは既存の `\b` を維持し、キーワードを接頭辞に含む識別子（例: `newtypeName`、`without`、`lazily`）は引き続き `t-var` として扱う。

## 実装しないこと

Emet の型注釈と多重度演算子（`%0 ->`、`%1 ->`、`%ω ->`）の専用トークン種別の新設、および LSP のセマンティックトークン仕様の変更は行わない。

## 型とデータ構造

型やデータ構造の追加・変更はない。

## 不変条件

- I1: `emet` 言語のトークナイザは、`grammar/Emet.hpeg` のすべての `Kw*` 語および既存の `EMET_KEYWORDS` の語を単独のトークンとして受け取ったとき、`t-keyword` を返す。
- I2: キーワードで始まるが識別子文字が続く語（例: `newtypeFoo`、`withValue`）は `t-keyword` にならず `t-var` を返す。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `newtype T = T Int deriving (Eq) via Int` | `newtype`、`deriving`、`via` が `t-keyword` | I1 |
| `forall a. effect E where handle x with resume` | `forall`、`effect`、`where`、`handle`、`with`、`resume` が `t-keyword` | I1 |
| `newtypeFoo withValue` | どちらも `t-var` | I2 |

## 受けいれ条件

- A1: `.emet` シートで `newtype`、`deriving`、`via`、`with`、`forall`、`effect`、`handle`、`resume` 等を含むコードを開き、キーワード色で表示されることを自動テストおよび画面で確認できる。

## テスト設計

[app/ed/lang.test.ts](../../app/ed/lang.test.ts) に境界表の各入力を検証する単体テストを追加し、全追加キーワードが `t-keyword` になること、および識別子接頭辞が `t-var` に留まることを確かめる。

## トレードオフ

Golem 側の古い拡張構文との後方互換を保つため `block`、`filter`、`fn` 等を残しつつ追加する方式を採る。
予約語と文脈キーワードを区別しないため文脈キーワードが識別子位置に出た場合もキーワード色になるが、行単位の軽量字句解析としての単純さを優先する。

## 参考文献

- [emet ADR 0086: 行多相レコードと deriving via](https://github.com/tett23/emet/blob/1871743/docs/adr/0086-row-polymorphic-records-and-deriving-via.md)
- [emet ADR 0087: QTT 多重度と依存パターン拡張](https://github.com/tett23/emet/blob/1871743/docs/adr/0087-qtt-multiplicities-and-dependent-pattern-extensions.md)
