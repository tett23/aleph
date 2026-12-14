# ADR 0231: Canvas エディタで Wiki リンクを検査し、⌘-クリックで開く

Status: superseded [{"part":"実装しないことの、点線と Wiki リンクの補完","by":["docs/adr/0236-make-the-canvas-editor-the-only-editor.md"],"kind":"replace"},{"part":"⌘-クリックの口のほかの使い手","by":["docs/adr/0277-show-definitions-in-symbol-hovers-and-emet-inlay-hints.md"],"kind":"supplement"}]

## 文脈

[ADR 0027](0027-wikilinks-in-markdown.md) は、`.md` のシートの Wiki リンクを決めた。
通常のエディタでは、エディタの拡張として、検査、点線、⌘-クリックでの移動、補完を持つ。
Canvas エディタは、エディタの拡張を取り付けないので、Wiki リンクの字に色を付けるだけである。

[ADR 0227](0227-run-panini-in-the-canvas-editor-and-reload-it.md) は、Canvas エディタで動かない拡張を、それぞれ別の ADR で決めるとした。
メンテナーは、扱わないことにした機能も ADR にすることを求めた。
そこで、Wiki リンクの機能のうち、Canvas エディタで動かすものと、動かさないものを決める。

## 調査した事項

調べた版は 402da89 と、[ADR 0227](0227-run-panini-in-the-canvas-editor-and-reload-it.md) を入れた main である。

- Wiki リンクの拡張の対象は `md` だけである ([app/wikilinkmount.ts:180-181](https://github.com/tett23/aleph/blob/402da89/app/wikilinkmount.ts#L180-L181))。
- 拡張は、本文が変わってから 500 ミリ秒待って索引を作り直す ([app/wikilinkmount.ts:187-196](https://github.com/tett23/aleph/blob/402da89/app/wikilinkmount.ts#L187-L196))。
  一度の走査で、行き先の無いリンクに点線を引き (`setLayer`)、行き先が無い、候補が複数ある、見出しが無いリンクを出どころ `wikilink` の診断で出す ([app/wikilinkmount.ts:60-81](https://github.com/tett23/aleph/blob/402da89/app/wikilinkmount.ts#L60-L81) の `mark`)。
- ⌘-クリックの位置を含むリンクを、両端を含めて探し (`x.from <= pos && pos <= x.to`)、`follow` を呼ぶ ([app/wikilinkmount.ts:199-210](https://github.com/tett23/aleph/blob/402da89/app/wikilinkmount.ts#L199-L210))。
  `follow` は、行き先があれば開き、行き先が無ければ「<名前>.md を作りますか」と尋ねて作る ([app/wikilinkmount.ts:84-100](https://github.com/tett23/aleph/blob/402da89/app/wikilinkmount.ts#L84-L100))。
- リンクの補完を持つ ([app/wikilinkmount.ts:219-226](https://github.com/tett23/aleph/blob/402da89/app/wikilinkmount.ts#L219-L226))。
- シートの今のパスは、`ctx.editors` から、その `TextEditor` を持つエディタの鍵を探して引く ([app/wikilinkmount.ts:183](https://github.com/tett23/aleph/blob/402da89/app/wikilinkmount.ts#L183))。
  シートの名前を変えると、エディタは新しいパスで `ctx.editors` に残る ([app/editor/panes.ts:248-254](https://github.com/tett23/aleph/blob/402da89/app/editor/panes.ts#L248-L254))。
  Canvas エディタは `edit` に `null` を返す。
- [ADR 0227](0227-run-panini-in-the-canvas-editor-and-reload-it.md) の検査の口は、`text`、`listen`、`setDiagnostics` を持ち、シートのパスを持たない。
- Canvas エディタは、Wiki リンクの字に色を付ける ([app/editor/canvas-trial/host.ts:77](https://github.com/tett23/aleph/blob/402da89/app/editor/canvas-trial/host.ts#L77))。
  字の範囲に線を引く処理は無い。
- Canvas エディタは、左のボタンの `pointerdown` で、⌘ を押していても選択を始める ([app/editor/canvas-trial/view.ts:736-744](https://github.com/tett23/aleph/blob/402da89/app/editor/canvas-trial/view.ts#L736-L744))。
  二度目の `click` では、⌘ を見ずに単語を選ぶ ([app/editor/canvas-trial/view.ts:755-770](https://github.com/tett23/aleph/blob/402da89/app/editor/canvas-trial/view.ts#L755-L770))。
  座標から本文の文字と文字のあいだの位置を引く `hitTest` を外に出している ([app/editor/canvas-trial/view.ts:961](https://github.com/tett23/aleph/blob/402da89/app/editor/canvas-trial/view.ts#L961))。
- [ADR 0197](0197-canvas-editor-accessibility.md) は、「実装しないこと」に「Canvas のエディタに補完を足すこと」を挙げた。

## 実装すること

### 検査

- [ADR 0227](0227-run-panini-in-the-canvas-editor-and-reload-it.md) の検査の口に、シートの今のパスを返す `path()` を足す。
  エディタは、`ctx.editors` の中で自分を持つ鍵を返す。
- Wiki リンクの索引の作り直しと、出どころ `wikilink` の診断を、シートの検査に移す。
  パスは `path()` で引く。
- 通常のエディタの点線は、エディタの拡張に残す。
  拡張は点線だけを引き、診断はシートの検査が置く。
  どちらも同じリンクの解析を使う。

### ⌘-クリック

- Canvas エディタに、⌘ を押した左のボタンの `pointerdown` を、選択より先に受ける口を足す。
  口は、`hitTest` が返す位置を受け、処理したかどうかを返す。
  処理したときは、選択を始めず、それに続く `click` でも選択を変えない。
- Wiki リンクは、この口で、通常のエディタと同じく両端を含めて位置を含むリンクを探し、あれば `follow` を呼ぶ。
  リンクの外なら処理せず、今のとおり選択を始める。

### 文書

- 仕様書の Wiki リンクの節に、Canvas エディタでの振る舞いを書く。
- [ADR 0227](0227-run-panini-in-the-canvas-editor-and-reload-it.md) のステータスの行に、「実装すること の シートの検査」への補足として、この ADR を記録する。

## 実装しないこと

- Canvas エディタで、行き先の無いリンクに点線を引くこと。
  行き先が無いことは、診断の印と吹き出しで知らせる。
  字の範囲に線を引く描き方を Canvas エディタに足す必要があり、ほかの装飾と合わせて決めるためである。
- Canvas エディタの Wiki リンクの補完 ([ADR 0197](0197-canvas-editor-accessibility.md) のとおり)。

## 不変条件

- I1：Wiki リンクの検査の登録は、`md` のシートには検査を返し、ほかには `null` を返す。
- I2：検査の口の `path()` は、シートの名前を変えた後は新しいパスを返す。
- I3：⌘ を押した左のボタンの `pointerdown` を口が処理したときは、その `pointerdown` と、それに続く `click` で、Canvas エディタの選択は変わらない。
- I4：位置を両端を含めて含むリンクがあれば `follow` を一度呼んで処理したと返し、無ければ呼ばずに処理しなかったと返す。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `md` のシート | 検査を返す | I1 |
| `gm` のシート | `null` | I1 |
| `a.md` を `b.md` に名前を変えた後 | `path()` は `b.md` | I2 |
| ⌘-クリック、口が処理した | 選択は前のまま | I3 |
| ⌘-ダブルクリック、口が処理した | 選択は前のまま | I3 |
| ⌘-クリック、口が処理しなかった | 選択を始める | I3 |
| `[[a]]` の `a` の前の位置 | `follow` を 1 回 | I4 |
| `[[a]]` の直後の位置 | `follow` を 1 回 | I4 |
| `[[a]] x` の `x` の前の位置 (リンクの 1 字後) | 呼ばない、処理しなかった | I4 |
| 行き先の無い `[[z]]` | `follow` を 1 回 (作るかを尋ねる) | I4 |

## 受けいれ条件

- A1：描画方式を Canvas にし、行き先の無い Wiki リンクを含む `.md` を開くと、その行の余白に印が出て、印に重ねると行き先が無いことが出る。
- A2：描画方式を Canvas にし、行き先のある Wiki リンクを ⌘-クリックすると、行き先のシートが開く。

## テスト設計

- I1 と I2 は、検査の登録と検査の口を node のテストで確かめる。
- I3 は、`pointerdown` と `click` の口を、選択の処理を差し替えて node のテストで確かめる。
- I4 は、位置からリンクを引いて `follow` を呼ぶかを決める関数を node のテストで確かめる。
- テストの名前は `ADR 0231 I<番号>: ` で始める。
- A1 と A2 は、試験用の識別子でビルドした Aleph で手で確かめる。
  1. 設定で描画方式を Canvas にする。
  2. `[[無いシート]]` を含む `.md` を開き、その行の余白の印と吹き出しを確かめる (A1)。
  3. 同じフォルダの別の `.md` を指す `[[名前]]` を ⌘-クリックし、そのシートが開くことを確かめる (A2)。

## トレードオフ

- Canvas エディタでは、行き先の無いリンクが字の上では分からず、余白の印で分かる。
- 通常のエディタでは、点線の拡張と検査が同じ解析を二度行う。
- ⌘ を押した `pointerdown` を Canvas エディタの外の処理に渡す口ができる。
  ほかの拡張がこの口を使うときは、処理したと返す拡張が一つになるように決める必要がある。

## 参考文献

- [ADR 0027: Markdown のシートのウィキリンク](0027-wikilinks-in-markdown.md)
- [ADR 0197: Canvas のエディタを、読み上げとキーボードで使えるようにする](0197-canvas-editor-accessibility.md)
- [ADR 0227: Canvas エディタでも panini で検査し、panini の行に「再読み込み」を置く](0227-run-panini-in-the-canvas-editor-and-reload-it.md)
