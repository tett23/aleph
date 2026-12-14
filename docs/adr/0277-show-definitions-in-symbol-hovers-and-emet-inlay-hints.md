# ADR 0277: シンボルのホバーに定義を添え、⌘-クリックで定義へ移り、Emet に型のインレイヒントを出す

Status: accepted-pending

## 文脈

メンテナーは、2026-12-14 に、Canvas エディタで次の三つを求めた。

- Emet のコードにポインターを重ねたら、型と定義を出し、定義へ移れるようにする。
- 原稿（`.gm`）と `style.toml` の名前（スタイルの名前、変数、ラベルなど）でも、同じように定義を出し、定義へ移れるようにする。
- Emet を書いている間、VS Code の rust-analyzer のように、推論した型をコードの中に出す。この型は文書のテキストではなく、選んでコピーしても型は入らない。

この三つのうち、名前の型と定義を求める仕組みは、すでに Aleph にある。
[ADR 0132](0132-expose-lsp-symbol-operations-in-context-menus.md) と [ADR 0134](0134-use-project-names-and-type-navigation.md) は、右クリックのメニューに「定義へ移動」「参照を表示」「型の定義へ移動」を置き、ポインターを重ねた名前に Golem LSP のホバーの文言を出すと決めた。
[ADR 0236](0236-make-the-canvas-editor-the-only-editor.md) は、このホバーを Canvas エディタに移した。
足りないのは、ホバーから定義を見ること、クリック一つで定義へ移ること、型をコードの中に出すことの三つである。

Aleph は、名前の解決や型の推論を自分で作らず、Golem LSP の応答を使う（CLAUDE.md の「実装の約束」）。
そのため、この ADR は Aleph の画面の側だけを決める。
型のインレイヒントを返すサーバーの側は、メンテナーが同じ日に、tett23/emet の言語サーバーと IDE の問い合わせで作り、Golem が Emet の埋め込み（Golem root ADR 0659）の後に中継すると決めた。

## 調査した事項

調べたのは、Aleph の [bc641ef](https://github.com/tett23/aleph/tree/bc641ef4c48ba8850048f2ac1041b79259728cba) と、メンテナーの手元の Golem `0.1.0-rc4`（`golem --version`）である。

### Aleph の今の振る舞い

- Canvas エディタは、ポインターが 350 ミリ秒止まると、エディタの拡張の `hover` を呼び、返った文字列をホバーに出す（[app/editor/canvas-trial/view.ts:761-781](https://github.com/tett23/aleph/blob/bc641ef4c48ba8850048f2ac1041b79259728cba/app/editor/canvas-trial/view.ts#L761-L781)）。拡張の `hover` は文字列か `null` だけを返す（[app/editor/types.ts:16](https://github.com/tett23/aleph/blob/bc641ef4c48ba8850048f2ac1041b79259728cba/app/editor/types.ts#L16)）。
- LSP の拡張の `hover` は `textDocument/hover` だけを送る（[app/lsp/mount.ts:368](https://github.com/tett23/aleph/blob/bc641ef4c48ba8850048f2ac1041b79259728cba/app/lsp/mount.ts#L368)）。定義は、右クリックのメニューを作るときにだけ `textDocument/definition` で求める（[app/lsp/mount.ts:440-460](https://github.com/tett23/aleph/blob/bc641ef4c48ba8850048f2ac1041b79259728cba/app/lsp/mount.ts#L440-L460)）。メニューは名前の字の並びを `[\p{L}_][\p{L}\p{M}\p{N}_-]*` で探す（[app/lsp/mount.ts:448](https://github.com/tett23/aleph/blob/bc641ef4c48ba8850048f2ac1041b79259728cba/app/lsp/mount.ts#L448)）。
- ⌘ を押した左のボタンの `pointerdown` は、選択より先に `ctx.canvasMetaPointer` の口が受ける（[app/editor/canvas-trial/view.ts:783](https://github.com/tett23/aleph/blob/bc641ef4c48ba8850048f2ac1041b79259728cba/app/editor/canvas-trial/view.ts#L783)、[app/editor/canvas-trial/host.ts:850](https://github.com/tett23/aleph/blob/bc641ef4c48ba8850048f2ac1041b79259728cba/app/editor/canvas-trial/host.ts#L850)）。今この口を使うのは、`md` の文書の Wiki リンクだけである（[app/wikilinkmount.ts:193](https://github.com/tett23/aleph/blob/bc641ef4c48ba8850048f2ac1041b79259728cba/app/wikilinkmount.ts#L193)、[ADR 0231](0231-check-and-follow-wiki-links-in-the-canvas-editor.md)）。
- LSP のクライアントは、初期化で `definition` などの機能を申し出るが、`inlayHint` は申し出ない（[app/lsp/client.ts:166](https://github.com/tett23/aleph/blob/bc641ef4c48ba8850048f2ac1041b79259728cba/app/lsp/client.ts#L166)、`rg inlayHint app` は 0 件）。
- Canvas エディタの配置は Rust の canvas-engine が文字列から作り、字の送りの上書き（`advances`）を位置ごとに持つ（[canvas-engine/src/lib.rs:51](https://github.com/tett23/aleph/blob/bc641ef4c48ba8850048f2ac1041b79259728cba/canvas-engine/src/lib.rs#L51)）。テキストに無い幅を位置の間に置く仕組みは無い。

### Golem rc4 の応答

Golem の例 `examples/driver/book-filters`（[208ea04f8](https://github.com/tett23/golem/tree/208ea04f8/examples/driver/book-filters) で入った。rc4 にも origin/main にも無く、メンテナーの手元の main にある）の写しに `golem lsp` を起動した。
`initialize` の後に文書を開き、`textDocument/hover` と `textDocument/definition` を送った（Node のスクリプトで標準入出力を中継した）。
`.gm` の二行は、写しに足した試しのファイルである。
下の表の行と字は 0 から数える。

| 位置 | ホバー | 定義 |
| --- | --- | --- |
| `fn/book.emet` 12 行 49 字（`pairs` の呼び出し） | `pairs :: String -> List (String, String)` | `fn/lib.emet` 17 行 4〜9 字 |
| `fn/lib.emet` 9 行 4 字（等式の引数 `text`） | `text :: String` | 同じ位置 |
| `.gm` の `[style em: ...]` の `em`（同じファイルの `@style-def`） | 無し | 同じファイルの `@style-def` の名前 |
| `.gm` の `@style box`（`style.toml` の段落スタイル） | 無し | 空 |
| `style.toml` の `[paragraph-styles.box]` の `box` | `box :: 段落スタイル` | 同じ位置 |

- 定義の応答は `LocationLink` の配列で、`targetRange` と `targetSelectionRange` はどちらも名前の範囲だけを指す。宣言の全体は指さない。
- `fn/lib.emet` の 17 行と 18 行はシグネチャと等式で、19 行は空の行である。
- `initialize` の応答の機能に `inlayHintProvider` は無い。Golem の origin/main（[0859f9e](https://github.com/tett23/golem/commit/0859f9ed8)）と tett23/emet の origin/main（[5019a22](https://github.com/tett23/emet/commit/5019a22)）にも、`inlayHint` を扱うコードは無い（`git grep -i inlay`）。
- 原稿から `style.toml` の名前へ移ることは、[Golem root ADR 0556](https://github.com/tett23/golem/blob/0859f9ed8/docs/adr/0556-complete-and-navigate-project-names-in-lsp.md) の受けいれ条件 A1 が決めているが、rc4 では空が返った。

## 実装すること

### ホバーに定義を添える

- LSP の拡張の `hover` は、`textDocument/hover` と、サーバーが定義に対応していれば `textDocument/definition` を同時に送る。
- ホバーは、上に LSP の文言を、下に定義の欄を出す。どちらか片方だけでも出す。
- 定義の欄は、定義ごとにプロジェクトからの相対パスと 1 から数えた行の番号を並べ、押すとその位置を開く。開く前に、応答を求めたときから文書が変わっていないかを確かめる（[ADR 0132](0132-expose-lsp-symbol-operations-in-context-menus.md) I3 と同じ）。
- 欄に並べる定義は、右クリックのメニューと同じ規則で、プロジェクトの中のテキストの位置に絞る（[ADR 0132](0132-expose-lsp-symbol-operations-in-context-menus.md) I1）。そのうえで、ポインターの位置を名前の範囲（`targetSelectionRange`、`Location` では `range`）に含む同じファイルの定義を除く。定義そのものの上で同じ場所を指しても意味が無いためである。残りが無ければ欄を出さない。
- 欄の最初の定義には、抜き書きを添える。抜き書きは、定義の行から、次の空の行の前の行までとし、8 行を超えるときは初めの 8 行だけを出して、切ったことを末尾の `…` の一行で示す。Emet の宣言はシグネチャと等式を続けて書き、次の宣言とのあいだを空の行で区切る。`style.toml` の表も、見出しから次の空の行までに書く。抜き書きのテキストは、開いているエディタの内容、無ければディスクの内容から取り、どちらも読めなければ抜き書きを出さない。
- エディタの拡張の `hover` は、文字列のほかに、文言と定義の欄を持つ値を返せるようにする（[ADR 0236](0236-make-the-canvas-editor-the-only-editor.md) が決めた拡張の型を広げる）。ほかの拡張の文字列のホバーは、今のとおり文言として並べる。
- キーボードで開くホバー（[ADR 0197](0197-canvas-editor-accessibility.md)）も同じ内容を出す。

### ⌘-クリックとキーで定義へ移る

- LSP の拡張は、`.gm`、`.emet` と、LSP の名前を扱う設定のファイル（`style.toml`、`manifest.toml`、[ADR 0134](0134-use-project-names-and-type-navigation.md)）について、`ctx.canvasMetaPointer` に口を足し、Wiki リンクの口の後に並べる。Wiki リンクの口は `md` の文書だけを受けるので、二つの口が同じ押下を受けることは無い。
- 口は、押した位置が名前の字の並びの中か両端にあるときだけ押下を受け、受けた押下では選択を始めない（[ADR 0231](0231-check-and-follow-wiki-links-in-the-canvas-editor.md) I3）。名前の字の並びは、右クリックのメニューと同じ `[\p{L}_][\p{L}\p{M}\p{N}_-]*` で探す。並びの外では押下を受けず、今のとおり選択を始める。
- 受けた後に `textDocument/definition` を送り、ホバーの欄と同じ規則でプロジェクトの中に絞る。残りが一つならそこを開き、二つ以上なら右クリックのメニューと同じ一覧から選ばせ、無ければ何もしない。
- キーボードでは、コマンド「定義へ移動」でキャレットの位置の定義へ移る。既定のキーは `Mod-Alt-d` とする。[ADR 0197](0197-canvas-editor-accessibility.md) が既定のキーにファンクションキーを使わないと決めているので、VS Code の F12 は使わない。コマンドはコマンドパレットに載り、キーは [ADR 0034](0034-key-bindings.md) の設定で替えられる。

### Emet の型のインレイヒント

- LSP のクライアントは、初期化で `textDocument.inlayHint` の機能を申し出る。
- サーバーが `inlayHintProvider` を持つときだけ、開いている `.emet` の文書について `textDocument/inlayHint` を送る。範囲は文書の全体とする。送るのは、文書を開いたとき、同じプロジェクトのどれかの文書の `didChange`（[ADR 0009](0009-lsp-and-formatting.md) の 250 ミリ秒の後）か `didSave` を送った後、サーバーから `workspace/inlayHint/refresh` を受けたときである。ほかのファイルの型を変えると、この文書のヒントも変わるためである。
- 応答のヒントは、その位置の字の間に、地の文より小さく薄い字で描く。`paddingLeft` と `paddingRight` があれば、その側に半角の空きを足す。ラベルが部品の配列のときは、部品の文字列をつないで描く。
- canvas-engine に、テキストの位置の前に幅だけを置く「空き」の一覧を渡す口を足す。空きは配置の送りと折り返しに入るが、文字列にも、キャレットの止まる位置の一覧にも入らない。エンジンは `advances` と同じく、編集と取り消しのたびに空きを消し、TypeScript の側が、その時点で描くヒントから空きを作って渡し直す。
- クリックの位置が空きの上なら、空きの左半分は空きの前の位置に、右半分は空きの後の位置に寄せる。キャレットは空きの中に止まらない。
- 編集の後は、応答が来るまで、編集した範囲に掛かるヒントを消し、ほかのヒントの位置を編集に合わせてずらす。挿入の位置がヒントの位置と等しいときも、そのヒントは掛かるものとして消す。応答が来たら、その応答が今のテキストの版に対するものであれば、全体を置き換える。古い版への応答は捨てる。
- 設定の「エディタ」の節に「Emet の型のヒントを表示」を置く。既定は表示とする。切ると、要求を送らず、描いているヒントを消す。

### 文書

- 仕様書のホバー、⌘-クリック、キーの一覧、エディタの設定の節に、この ADR の振る舞いを書く。
- [ADR 0132](0132-expose-lsp-symbol-operations-in-context-menus.md) のステータスの行に「ホバー」の部分への、[ADR 0236](0236-make-the-canvas-editor-the-only-editor.md) に拡張の `hover` の型への、[ADR 0231](0231-check-and-follow-wiki-links-in-the-canvas-editor.md) に「⌘-クリック」の口のほかの使い手への補足として、この ADR を記録する。
- ロードマップの「手で確かめる項目」に、Golem のリリースを待つ A3 の後半と A4 を載せる。

## 実装しないこと

- 型の推論、名前の解決、インレイヒントの中身を Aleph で作ること。tett23/emet と Golem の側で決める。
- `.gm` と設定のファイルのインレイヒント。原稿は組版の行で書くので、字の間に字を足すと行の見た目が崩れる。要るときは別の ADR で決める。
- 抜き書きの色付け。抜き書きは等幅の地の色で出す。
- ⌘ を押している間に、ポインターの下の名前に下線を引くこと。
- インレイヒントのラベルの部品が持つ位置（`InlayHintLabelPart.location`）への移動、ヒントのホバー、ヒントのダブルクリックでの挿入（`textEdits`）、`inlayHint/resolve`。
- 縦書きの文書でのインレイヒント。`.emet` の文書は縦書きにならない（[app/toolbar.ts:8-10](https://github.com/tett23/aleph/blob/bc641ef4c48ba8850048f2ac1041b79259728cba/app/toolbar.ts#L8-L10)）。

## 型とデータ構造

```ts
// app/editor/types.ts
type HoverDefinition = {
  path: string;               // 開くファイル
  line: number;               // 0 から数える
  character: number;          // UTF-16 の単位
  label: string;              // プロジェクトからの相対パスと 1 から数えた行。例 "fn/lib.emet:18"
};
type DefinitionExcerpt = {
  lines: string[];            // 定義の行からの抜き書き。8 行まで
  truncated: boolean;         // 9 行目以降を切ったとき true。表示では末尾に "…" の一行を足す
};
type SymbolHover = {
  text: string | null;        // LSP のホバーの文言
  definitions: HoverDefinition[];
  excerpt: DefinitionExcerpt | null; // 最初の定義の抜き書き。読めないときと定義が無いときは null
};
// 拡張の hover は、今の文字列に加えて SymbolHover を返せる
hover?: (pos: number) => Promise<string | SymbolHover | null>;

// canvas-engine に渡す空き
type Gap = {
  offset: number;             // この位置の字の前に置く。単位は advances の鍵と同じ
  width: number;              // CSS ピクセル
};
```

## 不変条件

- I1：ホバーの定義の欄は、サーバーが返した位置のうち、プロジェクトの中のテキストの位置だけを並べ、一つも無ければ欄を出さない。
- I2：ポインターの位置を名前の範囲に含む同じファイルの定義は、欄に並べない。
- I3：抜き書きは、定義の行から始まり、空の行を含まず、8 行を超えない。`truncated` は、定義の行から次の空の行（無ければファイルの終わり）までが 8 行を超えるときだけ真である。
- I4：⌘-クリックの口は、押した位置が `[\p{L}_][\p{L}\p{M}\p{N}_-]*` に合う字の並びの中か両端にあるときだけ押下を受ける。
- I5：⌘-クリックと「定義へ移動」は、プロジェクトの中に絞った定義が一つならその位置を開き、二つ以上なら一覧を出し、無ければ何も開かない。要求の後に文書が変わったときは何も開かない。
- I6：インレイヒントの有無で、エディタのテキスト、コピーする文字列、検索の結果、取り消しの履歴は変わらない。
- I7：キャレットの位置とクリックで決まる位置は、つねにテキストの位置であり、空きの左半分は空きの前、右半分は空きの後の位置になる。
- I8：描くヒントは、今のテキストの版への応答のヒントか、その後の編集で位置をずらしたヒントだけであり、編集した範囲に掛かるヒント（挿入の位置がヒントの位置と等しいものを含む）は描かない。
- I9：サーバーが `inlayHintProvider` を持たないとき、または設定で切ったときは、`textDocument/inlayHint` を送らない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 定義の応答が空 | 定義の欄を出さない | I1 |
| 定義がプロジェクトの外だけ | 定義の欄を出さない | I1 |
| 定義が一つ、プロジェクトの中 | 欄に一行、抜き書きを添える | I1, I3 |
| 等式の引数 `text` の上（定義が同じ位置） | LSP の文言だけ | I2 |
| 定義が二つで、一つがポインターの位置 | 欄にもう一つだけ | I2 |
| 定義の行の次が空の行 | 抜き書きは 1 行、`truncated` は偽 | I3 |
| 定義の行から空の行の前まで 8 行ちょうど | 8 行、`truncated` は偽 | I3 |
| 定義の行から空の行の前まで 9 行 | 8 行、`truncated` は真 | I3 |
| 定義の行がファイルの最後の行 | 抜き書きは 1 行 | I3 |
| `pairs` の `p` の前で ⌘-クリック | 押下を受ける | I4 |
| `pairs` の `s` の後で ⌘-クリック | 押下を受ける | I4 |
| 空白の上で ⌘-クリック | 受けない、選択を始める | I4 |
| 行末（名前の後ろに空白がある行）で ⌘-クリック | 受けない | I4 |
| `->` の上で ⌘-クリック | 受けない | I4 |
| 定義が空 | 何も開かない | I5 |
| 定義がプロジェクトの外だけ | 何も開かない | I5 |
| 定義が一つ | その位置を開く | I5 |
| 定義が二つ | 一覧を出す | I5 |
| 要求の後に一字打つ | 何も開かない | I5 |
| ヒントのある行を選んでコピー | コピーした文字列はテキストの範囲と等しい | I6 |
| ヒントのある文書で、ヒントのラベルの文字列を検索 | ヒントの無い文書と同じ結果 | I6 |
| 空きを渡した後に一字打って取り消す | テキストと取り消しの履歴は、空きを渡さない場合と同じ | I6 |
| 空きの左端から幅の 49% の位置をクリック | 空きの前の位置 | I7 |
| 空きの左端から幅の 51% の位置をクリック | 空きの後の位置 | I7 |
| ヒントの前で一字消す | ヒントは一字前へずれる | I8 |
| ヒントの位置の字を消す | 応答まで、そのヒントを描かない | I8 |
| ヒントの位置ちょうどに一字打つ | 応答まで、そのヒントを描かない | I8 |
| 版 3 の要求への応答が、版 4 の後に届く | 捨てる | I8 |
| `inlayHintProvider` の無い Golem rc4 | 要求を送らない | I9 |
| 設定を切る | 要求を送らず、ヒントを消す | I9 |

## 受けいれ条件

- A1：開発版で Golem rc4 を使い、`book-filters` の例の `fn/book.emet` の `pairs` にポインターを重ねると、`pairs :: String -> List (String, String)` と、`fn/lib.emet:18` の定義の欄と、シグネチャと等式の二行の抜き書きが出る。欄を押すと `fn/lib.emet` の 18 行目が開く。
- A2：同じ `pairs` を ⌘-クリックすると `fn/lib.emet` の 18 行目が開く。キャレットを `pairs` に置いて `Mod-Alt-d` を押しても同じである。
- A3：原稿の `[style em: ...]` の `em` にポインターを重ねると、定義の欄と `@style-def` の行の抜き書きだけが出て、⌘-クリックで `@style-def` へ移る。`style.toml` の `[paragraph-styles.box]` の `box` では、`box :: 段落スタイル` だけが出る。原稿の `@style box` から `style.toml` への移動は、[Golem root ADR 0556](https://github.com/tett23/golem/blob/0859f9ed8/docs/adr/0556-complete-and-navigate-project-names-in-lsp.md) を含む Golem のリリースを待って確かめる。
- A4：`inlayHint` を返す Golem で `.emet` を開くと、型を書いていない束縛に型が出る。その行を選んでコピーし、貼った文字列に型が入らない。Golem の中継を待って確かめる。

## テスト設計

- I1、I2：定義の応答とポインターの位置から定義の欄を作る純粋な関数を `app/lsp/` に置き、表の入力で確かめる。名前は `ADR 0277 I1: ...` の形にする。
- I3：抜き書きを作る純粋な関数を、表の行数の入力で確かめる。
- I4：⌘-クリックの口が押下を受けるかを決める述語を、表の位置で確かめる。I4 で受けた押下の選択は、[ADR 0231](0231-check-and-follow-wiki-links-in-the-canvas-editor.md) I3 のテストと同じ形で確かめる。
- I5：LSP の偽のクライアント（[app/lsp/style-completion.test.ts](https://github.com/tett23/aleph/blob/bc641ef4c48ba8850048f2ac1041b79259728cba/app/lsp/style-completion.test.ts) の形）で、表の定義の応答と、応答の前にテキストを変えた場合を確かめる。
- I6、I7：canvas-engine の Rust のテストで、空きを渡した配置と渡さない配置の、文字列、止まる位置の数と並び、ヒットテスト、編集と取り消しの後の文字列と履歴を比べる。名前は `adr0277_i6_...` の形にする。コピーと検索は、ヒントを持つ Canvas エディタの TypeScript のテストで確かめる。
- I8：ヒントの位置を編集でずらす純粋な関数を、表の入力で確かめる。古い版の応答を捨てることは、偽のクライアントで確かめる。
- I9：偽のクライアントの `initialize` の応答に `inlayHintProvider` が無いとき、または設定を切ったときに、送った要求に `textDocument/inlayHint` が無いことを確かめる。
- 手の確かめ（結果は PR か `docs/audits/` に残し、残すまでこの ADR を `accepted-pending` に留める。[ADR 0212](0212-complete-manual-acceptance-procedures-and-section-shapes.md)）。
  1. A1、A2：Golem の `examples/driver/book-filters` を使い捨てのワークスペースに写し、Golem rc4 を `golemPath` にした開発版の Aleph で開く。`fn/book.emet` の 13 行目の `pairs` にポインターを重ね、ホバーの文言、定義の欄、二行の抜き書きを見る。欄を押して `fn/lib.emet` の 18 行目が開くのを見る。`fn/book.emet` に戻り、同じ `pairs` を ⌘-クリックし、次にキャレットを置いて `Mod-Alt-d` を押し、どちらも同じ位置が開くのを見る。
  2. A3：同じワークスペースに `@style-def character em` と `本文[style em: 強調]。` の二行の `.gm` を足して開き、`em` にポインターを重ねて定義の欄と抜き書きを見る。`em` を ⌘-クリックして `@style-def` の行へ移るのを見る。`style.toml` に `[paragraph-styles.box]` を足し、`box` にポインターを重ねて `box :: 段落スタイル` を見る。
  3. A3 の後半：Golem root ADR 0556 を含むリリースで、`@style box` の `box` を ⌘-クリックし、`style.toml` の `[paragraph-styles.box]` へ移るのを見る。
  4. A4：インレイヒントを中継する Golem で、`where` の束縛を持つ `.emet` を開き、束縛の後に型が出るのを見る。その行を選んでコピーし、テキストのエディタに貼って型が入らないのを見る。

## トレードオフ

- 抜き書きの範囲を空の行で決めるのは、サーバーの `targetRange` が名前だけを指すためである。サーバーが宣言の全体を `targetRange` に返すようにすれば正確になるが、tett23/emet と Golem の両方の変更を待つことになる。空の行の規則は、宣言の中に空の行があると、その手前で切る。
- ⌘-クリックが名前の上の押下を受けるので、名前の上では ⌘-クリックで選択を始められない。Canvas エディタで ⌘-クリックに選択の役は無い（[ADR 0231](0231-check-and-follow-wiki-links-in-the-canvas-editor.md)）。定義の無い名前の上の ⌘-クリックは、何も起こさない。
- 編集の間にヒントを消すと、打つたびに型がちらつく。全部を残すと、古い型が新しいコードの横に残る。編集した範囲だけを消すのは、その間をとった。
- インレイヒントは、サーバーが対応するまで画面に出ない。Aleph の側を先に作るのは、LSP の標準の要求だけに頼り、サーバーの側の進み具合に縛られないためである。

## 参考文献

- [Language Server Protocol Specification 3.17: Inlay Hint Request](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/#textDocument_inlayHint)
- [Language Server Protocol Specification 3.17: Goto Definition Request](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/#textDocument_definition)
