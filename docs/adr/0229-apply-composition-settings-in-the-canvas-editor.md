# ADR 0229: Canvas エディタの折り返しに禁則とぶら下げ組を反映する

Status: accepted-pending

## 文脈

[ADR 0090](0090-editor-composition-settings.md) は、エディタの折り返しに、プロジェクトの禁則とぶら下げ組の設定を反映すると決めた。
この反映は、エディタの拡張として通常のエディタにだけ取り付けている。
Canvas エディタは、いつも既定の値 (強い禁則、ぶら下げ無し) で組む。

[ADR 0227](0227-run-panini-in-the-canvas-editor-and-reload-it.md) は、Canvas エディタで動かない拡張を、それぞれ別の ADR で決めるとした。
[ADR 0227](0227-run-panini-in-the-canvas-editor-and-reload-it.md) はこの拡張を「和文の組みの検査」と呼んだが、実際は検査ではなく、折り返しの設定である。
メンテナーは、扱わないことにした機能も ADR にすることを求めた。

Canvas のエンジンは、禁則の強さとぶら下げを、組みの設定として受け取れる。
そこで、Canvas エディタにも同じ値を渡す。

## 調査した事項

調べた版は 402da89 である。

- 通常のエディタでは、拡張が `t.view.setComposition` を呼んで折り返しを変える ([app/compositionmount.ts:29](https://github.com/tett23/aleph/blob/402da89/app/compositionmount.ts#L29)、[app/composition.ts:45-49](https://github.com/tett23/aleph/blob/402da89/app/composition.ts#L45-L49))。
- 組みの値の対象は、プロジェクトの `gm` (`golem kinsoku` で読んだ値) と、ほかの `gm`、`md`、`txt` (既定の値) で、それ以外の種類には値が無い (`null`) ([app/composition.ts:33-34](https://github.com/tett23/aleph/blob/402da89/app/composition.ts#L33-L34) の `targetOf`)。
- 通常のエディタは、作ったときに、覚えている値か既定の値ですぐ組み、`golem kinsoku` の答えが来たら組み直す ([app/compositionmount.ts:41-42](https://github.com/tett23/aleph/blob/402da89/app/compositionmount.ts#L41-L42))。
- `style.toml` を保存したときと、Golem を読み込みなおしたときに、値を読み直す ([app/compositionmount.ts:48-65](https://github.com/tett23/aleph/blob/402da89/app/compositionmount.ts#L48-L65))。
  読み直す対象は、拡張を取り付けた `TextEditor` の集合にあるプロジェクトだけで、無いプロジェクトの値は捨てる ([app/compositionmount.ts:61-64](https://github.com/tett23/aleph/blob/402da89/app/compositionmount.ts#L61-L64))。
- Canvas のエンジンの組みの設定は、`strict` と `hanging` を持つ ([canvas-engine/src/layout.rs:19-20](https://github.com/tett23/aleph/blob/402da89/canvas-engine/src/layout.rs#L19-L20))。
- Canvas エディタは、`strict: true, hanging: false` を固定して渡す ([app/editor/canvas-trial/view.ts:120](https://github.com/tett23/aleph/blob/402da89/app/editor/canvas-trial/view.ts#L120))。
- Canvas エディタは、縦書きを切り替えるときに組みの設定を変えてエンジンに送り直すが、変換の途中は送り直さず、スクロールの位置を 0 に戻す ([app/editor/canvas-trial/view.ts:675-689](https://github.com/tett23/aleph/blob/402da89/app/editor/canvas-trial/view.ts#L675-L689))。
- Canvas エディタは `emet` も開く。
- Canvas のエンジンは、wasm を読み終えてから作られる ([app/editor/canvas-trial/host.ts:541-544](https://github.com/tett23/aleph/blob/402da89/app/editor/canvas-trial/host.ts#L541-L544))。
- Canvas のエンジンの禁則と、通常のエディタの WebKit の `line-break: strict` と `auto` が、同じ行で折り返すかは未確認である。

## 実装すること

- 組みの値を、エディタの種類によらずシートごとに求める関数を、今の拡張から分ける。
  値の無い種類 (`emet` など) では、既定の値を使う。
- 値を読み直す対象を、エディタの種類によらず、開いているシートのプロジェクトにする。
- Canvas エディタに、組みの値を受ける `setComposition` を足す。
  受けた値で組みの設定の `strict` と `hanging` を書き換え、エンジンに送り直す。
  スクロールの位置は変えない。
  変換の途中に受けた値は覚えておき、変換が終わったときに送る。
  エンジンを作る前に受けた値は、エンジンを作るときに使う。
- Canvas エディタは、作ったときに、覚えている値か既定の値で組み、`golem kinsoku` の答えが来たら `setComposition` で渡す。
  `style.toml` を保存したときと、Golem を読み込みなおしたときも、読み直した値を `setComposition` で渡す。
- 仕様書の禁則とぶら下げ組の節に、Canvas エディタでも反映することを書く。

## 実装しないこと

- Canvas のエンジンの禁則の文字の表を、WebKit の `line-break` と同じにすること。
  二つの折り返しの違いは、この ADR では揃えない。
- 禁則とぶら下げのほかの組みの設定 (字詰め、行送りなど) を Canvas エディタに反映すること。

## 不変条件

- I1：組みの値を求める関数は、プロジェクトの `gm` には `golem kinsoku` で読んだ値を、それ以外には既定の値を返す。
- I2：変換の途中でなければ、Canvas エディタの組みの設定の `strict` と `hanging` は、最後に受けた組みの値と等しい。
  変換が終われば、変換の途中に受けた最後の値と等しくなる。
- I3：`setComposition` で値が変わらないときは、エンジンに送り直さない。
- I4：`setComposition` は、スクロールの位置を変えない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| プロジェクトの `gm`、`golem kinsoku` が loose、ぶら下げ有り | loose、ぶら下げ有り | I1 |
| プロジェクトの外の `md` | strict、ぶら下げ無し | I1 |
| `emet` | strict、ぶら下げ無し | I1 |
| Canvas エディタに loose、ぶら下げ有りを渡す | `strict: false`、`hanging: true` | I2 |
| 変換の途中に loose を渡し、変換を終える | 変換の後に `strict: false` | I2 |
| 同じ値をもう一度渡す | 送り直しは 0 回 | I3 |
| 縦に 500 スクロールした後に値を渡す | スクロールは 500 のまま | I4 |

## 受けいれ条件

- A1：`style.toml` でぶら下げ組を有効にしたプロジェクトの `.gm` を、描画方式を Canvas にして開くと、行末に句読点がぶら下がって組まれる。
- A2：A1 のまま `style.toml` のぶら下げ組を無効にして保存すると、開いている Canvas エディタの句読点がぶら下がらなくなる。

## テスト設計

- I1 は、組みの値を求める関数を、`golem kinsoku` を差し替えて node のテストで確かめる。
- I2 から I4 は、Canvas エディタの組みの設定を扱う部分を、エンジンへの送り直しとスクロールを差し替えた関数に分け、node のテストで確かめる。
- テストの名前は `ADR 0229 I<番号>: ` で始める。
- A1 と A2 は、試験用の識別子でビルドした Aleph で手で確かめる。
  1. 設定で描画方式を Canvas にする。
  2. `style.toml` でぶら下げ組を有効にしたプロジェクトの `.gm` に、行末に句点が来る長さの段落を書いて開き、句点が行の外にぶら下がることを確かめる (A1)。
  3. `style.toml` でぶら下げ組を無効にして保存し、同じ句点が次の行に送られるか、行の中に収まることを確かめる (A2)。

## トレードオフ

- Canvas エディタと通常のエディタで、禁則の細部が違って折り返すことがありうる (未確認)。
  この ADR は、プロジェクトの設定を Canvas エディタに届けることだけを決める。

## 参考文献

- [ADR 0090: エディタの折り返しに禁則とぶら下げ組を反映する](0090-editor-composition-settings.md)
- [ADR 0227: Canvas エディタでも panini で検査し、panini の行に「再読み込み」を置く](0227-run-panini-in-the-canvas-editor-and-reload-it.md)
