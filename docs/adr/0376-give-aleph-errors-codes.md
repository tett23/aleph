# ADR 0376: Aleph のエラーと警告の文に、A と 5 桁のコードを付ける

Status: accepted-pending

## 文脈

Aleph 自身のエラーには、コードが無い。
たとえば「シート」のプレビューは、「この原稿は本の並びにないので、シートを組めません」とだけ出す。
書き手がこのエラーを検索や報告に使うには、文を丸ごと写すしかない。
指示者は、プレビューのエラーにコードを出すよう求めている。

一方、[ADR 0189](0189-say-what-to-do-next-in-error-messages.md) は、エラーのコードの体系を Aleph に作ることを「実装しないこと」に挙げた。
この ADR はその項目を変え、コードの形、付ける範囲、番号の管理、画面での見せ方を決める。
[ADR 0189](0189-say-what-to-do-next-in-error-messages.md) の文の書き方の決まりは変えない。採択のときに、[ADR 0189](0189-say-what-to-do-next-in-error-messages.md) のステータスに、この項目の置き換えを記録する。

golem のコードがプレビューで落ちる不具合は、[PR 654](https://github.com/tett23/aleph/pull/654) で直す。この ADR は、その直しが main に入った後に実装する。

## 調査した事項

Aleph は main のコミット `7dfcfe3`、golem は `9aa4f57` で読んだ。

**文の一覧。** 仕様書の「エラーと警告の文」は、18 の種類に 968 の文を持つ ([specifications.md:2361](https://github.com/tett23/aleph/blob/7dfcfe31fa640d8cc17448860c9ca60d7e5b49d3/docs/specifications.md#L2361))。数は `parseKinds` で数えた。「Golem と LSP」は 135 で、最も多い「ライブラリ」は 180 である。一つの種類の中に同じ文は無いが、四つの文は複数の種類にある (「親フォルダがありません」など)。

**検査。** `app/error-messages.test.ts` は、種類ごとに、対象のファイルの文と一覧の文が一致することを確かめる ([error-messages.test.ts:31](https://github.com/tett23/aleph/blob/7dfcfe31fa640d8cc17448860c9ca60d7e5b49d3/app/error-messages.test.ts#L31))。文は Rust と TypeScript のどちらでもソースの文字列で、同じ関数 `screenTexts` が両方から取り出す ([error-messages-check.ts:96](https://github.com/tett23/aleph/blob/7dfcfe31fa640d8cc17448860c9ca60d7e5b49d3/app/error-messages-check.ts#L96))。

**検査から漏れる文。** プレビューの文の一部は、一覧に無い。

- `app/preview/` の 6 ファイルの 13 の文は、どの種類の対象のファイルにも入っていない (`book-pdf.ts`、`book3d-host.ts`、`publication.ts`、`publication-view.ts`、`proof/height3d.ts`、`proof/proof-worker.ts`)。`screenTexts` を各ファイルに当てて数えた。
- `new Error(x || "文")` のように、式の途中に文を書いた箇所は、`screenTexts` が拾わない。`app/preview/` に四つある ([mount.ts:244](https://github.com/tett23/aleph/blob/7dfcfe31fa640d8cc17448860c9ca60d7e5b49d3/app/preview/mount.ts#L244)、[mount.ts:317](https://github.com/tett23/aleph/blob/7dfcfe31fa640d8cc17448860c9ca60d7e5b49d3/app/preview/mount.ts#L317)、[window.ts:301](https://github.com/tett23/aleph/blob/7dfcfe31fa640d8cc17448860c9ca60d7e5b49d3/app/preview/window.ts#L301)、[finishing.ts:311](https://github.com/tett23/aleph/blob/7dfcfe31fa640d8cc17448860c9ca60d7e5b49d3/app/preview/finishing.ts#L311))。

**文の重なり。** プレビューのエラーは二つの文からなる。内側の理由の文 ([mount.ts:637](https://github.com/tett23/aleph/blob/7dfcfe31fa640d8cc17448860c9ca60d7e5b49d3/app/preview/mount.ts#L637)) を、外側の文が `withCause` で括弧に入れて通知に出す ([mount.ts:804](https://github.com/tett23/aleph/blob/7dfcfe31fa640d8cc17448860c9ca60d7e5b49d3/app/preview/mount.ts#L804))。

**重大度。** 通知の `level` を実行のときに決める文は、「ファイル」などにある ([dropin.ts:65](https://github.com/tett23/aleph/blob/7dfcfe31fa640d8cc17448860c9ca60d7e5b49d3/app/dropin.ts#L65))。「Golem と LSP」の対象のファイルには無い。

**下層のコード。** golem のコードは `G`、段階の 2 桁、番号の 3 桁で、廃止した番号を再利用しない ([tett23/golem ADR 0061](https://github.com/tett23/golem/blob/9aa4f571c6a67817d4ffac9be2cb740d37ba7e44/docs/adr/0061-five-digit-diagnostic-codes.md))。golem の CLI は `a.gm:2:1: error[G01017]: ` の形で出す ([CommandsSpec.hs:1733](https://github.com/tett23/golem/blob/9aa4f571c6a67817d4ffac9be2cb740d37ba7e44/modules/golem-cli/test/CommandsSpec.hs#L1733))。emet のコードは、golem を通ると `emet/E04001` の形になる ([specifications.md:14819](https://github.com/tett23/golem/blob/9aa4f571c6a67817d4ffac9be2cb740d37ba7e44/docs/specifications.md#L14819))。`A` と 5 桁の語は、aleph、golem、emet、shem、ktav、sofel の手元の `origin/main` のどのテキストファイルにも無い (`git grep -IwE 'A[0-9]{5}'` が 0 行)。

## 実装すること

### コードの形

コードは、`A`、種類の 2 桁、番号の 3 桁とする (`A03017` など)。先頭の字で、golem の `G` とも emet の `emet/E` とも見分けられる。

種類の番号は、今の一覧の順に次のとおり割り当てる。種類を足すときは 19 から続ける。
01 ファイル、02 Git、03 Golem と LSP、04 道具の実行ファイル、05 範囲の制限、06 アシスタント、07 ライブラリ、08 プラグイン、09 フォント、10 書き出し、11 PDF と EPUB の表示、12 合成フォントと見本、13 辞書、14 Markdown から gm への変換、15 見た目の回帰、16 ウィンドウ、17 設定、18 Aleph の不具合

### 付ける範囲と段階

コードは、付ける種類の一覧の文のすべてに、一つずつ付ける。括弧に入る理由の文にも付ける。実装は種類ごとに分け、種類ごとに一つのプルリクエストにする。

この ADR で実装するのは、プレビューに文を出す次の二つの種類だけとする。

1. **Golem と LSP**: 指示者が求めたプレビューのエラーを含む。上の「検査から漏れる文」の 6 ファイルと、`window.ts`、`finishing.ts` をこの種類の対象のファイルに足し、文を [ADR 0189](0189-say-what-to-do-next-in-error-messages.md) の形に見直してからコードを付ける。式の途中に書いた四つの文は、`screenTexts` が拾う形に書き直す。
2. **PDF と EPUB の表示**: 残りのプレビューの文である。

残りの 16 の種類にコードを付けるかどうかは、二つの種類を実装した後、指示者がプレビューで実物を見てから決める。それまでは、残りの種類の文にコードを付けない。種類の番号は、決めた後に付け直さずに済むように、「コードの形」の節で先に割り当てておく。

### 番号の置き場と割り当て

番号の正は、仕様書の一覧とする。コードを付けた種類では、表の先頭に「コード」の列を足し、表の前に「コードの種類：03。次の番号：136。廃止したコード：なし」の形の一行を置く。

- 初めて付けるときは、表の順に 001 から割り当てる。その後に足す文には「次の番号」を使い、表の中の位置は問わない。
- 出すときの条件が同じなら、文を直してもコードは変えない。条件が別のものになるときは、新しいコードを付ける。
- 文を消すときは、そのコードを「廃止したコード」に移す。廃止したコードは使い回さない。
- 同じ文が別の種類にもあるときは、種類ごとに別のコードを付ける。

### ソースでの書き方

コードは、Rust でも TypeScript でも、`"error[A03017]: この原稿は…"` のように文の文字列の先頭にそのまま書く。コードから文を引く表や、生成するファイルは作らない。

- 重大度は、文が単独で出るときの通知の `level` に合わせて `error` か `warning` とする。括弧の中にだけ出る理由の文は `error` とする。
- `level` を実行のときに決める文は、`${level}[A01023]: ` のように差し込む。
- `with_cause`、`withCause`、`internal`、`internalError` は変えない。渡す文の先頭にコードがあれば、できた文の先頭にもコードが来る。

### 画面での見せ方

通知もプレビューも、文をそのまま出す。golem の CLI と同じ `error[<コード>]: ` の形が、文の頭に付く。

外側の文と理由がどちらもコードを持つときは、どちらも消さず、それぞれの文の頭に出す。外側が Aleph の文、内側が理由という [ADR 0189](0189-say-what-to-do-next-in-error-messages.md) の順は変えない。下層の文は、書き換えずに受け取ったまま出す。

| 場合 | 通知の文 |
| --- | --- |
| 理由が Aleph の文 | `error[A03016]: シートのページを組めませんでした。…（error[A03017]: この原稿は本の並びにないので、…）` |
| 理由が golem の診断 | `error[A03015]: プレビューを更新できませんでした。…（a.gm:3:1: error[G02022]: 壊れた式）` |

プレビューの中では、同じ二つの文を、外側を太字の行に、理由をその下の段落に出す (PR 654 の配置)。この ADR の例の番号は説明のためのもので、実際の番号は実装のときに割り当てる。

## 実装しないこと

- 残りの 16 の種類の文にコードを付けること。付けると決めたときは、この ADR の決まりに従う。
- コードから説明を引く機能。[ADR 0190](0190-fold-problems-to-show-golem-explain.md) の説明は `golem explain` で引くもので、変えない。
- golem、emet、shem、ktav などの下層のコードを、Aleph のコードに置き換えること。
- 情報の通知 (`level` が `info`) と確認のダイアログにコードを付けること。
- エラーを見分けるプログラムの条件を、文の比較からコードの比較に変えること。

## 型とデータ構造

`app/error-messages-check.ts` の型を次のようにする。

```ts
type Listed = { code: string | null; text: string };
type Coded = { severity: "error" | "warning" | "<>" | null; code: string | null; text: string }; // "<>" は実行のときに決まる重大度。text は前書きを除いた文
type Kind = {
  name: string; files: string[]; texts: Listed[];
  codes: { kind: string; next: number; retired: string[] } | null; // コードを付けていない種類は null
};
```

## 不変条件

- I1: コードを付けた種類では、ソースの文とコードの組の集合が、一覧の文とコードの組の集合と一致する。文は [ADR 0189](0189-say-what-to-do-next-in-error-messages.md) I1 と同じ置き換えをしてから比べる。
- I2: コードは `A` と 5 桁で、上の 2 桁はその種類の番号であり、一覧の全体で重ならない。
- I3: コードを付けた種類では、001 から「次の番号」の一つ前までのどの番号も、表か「廃止したコード」のどちらか一方に、ちょうど一度ある。
- I4: 通知のオブジェクトが `level` を文字列で持つとき、その `message` の文の重大度は `level` と等しい。
- I5: 外側の文と理由を合わせた文は、外側のコードと、理由にあるコードのすべてを、この順に含む。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| コードを付けていない種類の文 (コード無し) | 検査を通る | I1 |
| コードを付けた種類に、コードの無い文か、一覧と違うコードの文が一つある | 検査が落ちる | I1 |
| 二つの文が同じコードを持つ | 検査が落ちる | I2 |
| 行を消し、コードを廃止に移さない | 検査が落ちる | I3 |
| 廃止したコードを、新しい文に付ける | 検査が落ちる | I3 |
| `level: "warning"` の通知に `error[…]` の文を渡す | 検査が落ちる | I4 |
| 理由が空 | 外側のコードだけが出る | I5 |
| 理由がコードの無い下層の文 (OS など) | 外側のコードと、下層の文がそのまま出る | I5 |
| 理由が golem の診断二つ | 外側のコードの後に、golem のコードが二つ出る | I5 |

## 受けいれ条件

- A1: 本の並びに無い `.gm` を「シート」で開くと、プレビューと通知の両方に、外側の文と理由の `A` のコードが出る。
- A2: golem がエラーを出す原稿では、プレビューと通知の両方に、`A` のコードと golem の `G` のコードが出る。
- A3: 段階 1 の後、`app/preview/` でエラーの文を持つファイルは、どれかの種類の対象のファイルに入っている。
- A4: 二つの種類のほかの文には、コードが付いていない。
- A5: 仕様書の「エラーと警告の文」に、コードの形、種類の番号、割り当ての決まりがある。

## テスト設計

- I1 から I4 は、`app/error-messages.test.ts` で、仕様書とソースを読んで確かめる。表の「検査が落ちる」入力は、小さな一覧とソースの文字列を検査の関数に渡して確かめる。
- I5 は、`withCause` と `with_cause` のテストで、表の三つの入力を確かめる。
- A1 と A2 は、Tauri のデバッグ版で起こし、画面で確かめる。A3 は、`screenTexts` を `app/preview/` の全ファイルに当てるテストで、A4 は、ほかの種類の文が `A` のコードを持たないことを確かめるテストで確かめる。A5 は、仕様書を読んで確かめる。
- 文の先頭を比べている既存のテストは、コードを含む文に直す。
- テストの名前には、この ADR と不変条件の番号を入れる。

## トレードオフ

- **`aleph/E00001` の形**: 出どころは明らかだが、長い。一つの文にコードが二つ並ぶので、短い `A` と 5 桁にする。
- **`[A03017]` だけを付ける形**: 重大度は通知のアイコンでも分かるので、短くできる。しかし、並んで出る golem の `error[G02022]: ` と形がずれるので採らない。
- **最も内側のコードだけを出す**: 文は短くなる。しかし、どの操作で起きたかを表すコードが報告に残らないので、両方を出す。代わりに通知が長くなる。長い通知は [ADR 0111](0111-fit-long-notifications-on-screen.md) の折りたたみで扱う。
- **コードから文を引く表をソースに置く**: 番号の正をソースに置ける。しかし、Rust と TypeScript の両方に表か生成の手順が要る。文字列に直接書けば、コードを `rg` で探すと出す箇所が見つかる。
- **すべての種類に一度に付ける**: 途中でコードのある文と無い文が混ざらない。しかし、968 の文を一度に見直すことになるので、求められたプレビューだけを先に実装する。その間は、コードのある通知と無い通知が混ざる。
- I3 では、最後の番号の行を消し、「次の番号」も一つ戻した変更を見つけられない。コードの意味を変えたことも、機械では見つけられない。この二つは、仕様書の差分のレビューで確かめる。

## 参考文献

なし
