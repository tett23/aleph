# 本番の Canvas エディタと試作の WebKit 計測（CI の macOS 15 ランナー）

[ADR 0260](../adr/0260-compare-prototype-against-the-production-canvas.md) の比較ハーネスを CI の macOS 15 ランナーで動かし、本番の Canvas エディタと試作エンジンを測った。
組は原稿の形式（Markdown と Golem）、四つの大きさ、組み方向（横書きと縦書き）の組み合わせで、全16組ある。
両エディタとも、全16組で入力の時間を得た。
縦書きの8組では、本番の Canvas エディタの表示位置が PageDown で変わらず、ページ送りの計測値を得られなかった。
置き換えの可否は未判定である。

## 出典

この記録の計測条件と測定値は、すべて CI の成果物 `editor-webkit-bench` の JSON から取った。
下の実行の結論とジョブの名前は、`gh run view 49165282319 -R tett23/aleph` の出力から取った。
JSON は [計測値の JSON](2026-12-14-editor-webkit-ci-macos-15.json) として、成果物のまま置いた。
その SHA-256 は `d237b58d34975a084e1fdf79d95938c814cbdc0efe53dfa94d7f67f184fcb4cb` である。

- 実行: https://github.com/tett23/aleph/actions/runs/49165282319 （`main` への push、結論は success）
- ジョブ: `app` （ステップ「Compare the editor components in WKWebView」）
- コミット: `89248fbcff198c9ed50fcb91a955d17c05fc4353`
- ランナー: `macos-15`

## 計測条件

計測条件は、全16組の両エディタで一致した。
JSON の各組の `conditions` と、`canvas.conditions` と `prototype.conditions` を比べると、食い違う組は無かった。
共通の条件は次のとおりである。

| JSON のキー | 値 |
| --- | --- |
| `commit` | `89248fbcff198c9ed50fcb91a955d17c05fc4353` |
| `runner` | `macos-15` |
| `platform` | `Version 15.8.3 (Build 24H241) Darwin arm64` |
| `webkit` | `20621.3.11.11.3` |
| `viewport` | 幅 800、高さ 600、`scale` 1 |
| `font.family` | `"Hiragino Mincho ProN", serif` |
| `font.size` | 18 |
| `font.lineHeight` | 1.8 |

原稿の条件は、形式と大きさごとに次のとおりだった。
縦書きと横書きは同じ原稿を使い、`inputHash` も同じだった。

| `language` | `size` | `characters` | `bytes` | `inputHash` |
| --- | --- | --- | --- | --- |
| markdown | small | 3,462 | 10,240 | `fnv1a32:c2b7060c` |
| markdown | medium | 34,604 | 102,402 | `fnv1a32:028d2335` |
| markdown | large | 357,024 | 1,048,576 | `fnv1a32:b148a02a` |
| markdown | xlarge | 1,000,000 | 2,935,466 | `fnv1a32:02cae4fa` |
| golem | small | 3,436 | 10,240 | `fnv1a32:96ebe7f5` |
| golem | medium | 34,344 | 102,402 | `fnv1a32:a1482c23` |
| golem | large | 352,781 | 1,048,577 | `fnv1a32:f5b946b6` |
| golem | xlarge | 1,000,000 | 2,971,706 | `fnv1a32:5d767286` |

## 計測の方法

CI のステップは、`sh scripts/build-canvas.sh` で本番の Canvas エンジンをビルドし、`sh scripts/bench-editor-webkit.sh` の出力を JSON に書いた。
試作エンジンは、同じジョブの前のステップで `sh scripts/build-canvas-prototype.sh` がビルドした。
JSON の `method` は計測の方法を、`memory` はメモリの量り方を、`inputCount` は入力の回数を示す。

- `method`: `WKWebView native text insertion to the second animation frame and PageDown until the viewport settles`
- `memory`: `WebAssembly linear memory bytes after input and PageDown`
- `inputCount`: 30

各組の時間は、計測のページ [`bench/editor/webkit.ts`](https://github.com/tett23/aleph/blob/89248fbcff198c9ed50fcb91a955d17c05fc4353/bench/editor/webkit.ts) が次のように測る。
開く時間 `openMs` は、エディタを作り始めてから、作り終えた後の二つ目のアニメーションフレームまでである。
本番 Canvas では、作り終えたことを `data-canvas-ready` の属性が現れるまで待って確かめる。
入力の時間は、WKWebView のテキスト入力で一文字を30回送り、各入力イベントから二つ目のアニメーションフレームまでを測った値の中央値 `inputMedianMs` と95パーセンタイル `inputP95Ms` である。
ページ送りの時間 `pageMs` は、WKWebView から PageDown のキーを送り、そのキーのイベントから、表示位置が変わり、三つの連続するフレームで変わらなくなるまでである。
メモリ `memoryBytes` は、入力とページ送りの後の WebAssembly の線形メモリのバイト数である。

## 結果

表の「試作」は試作エンジンを指す。
表の時間はミリ秒で、「開く／入力の中央値／入力の95パーセンタイル／ページ送り」の順に、`metrics` の値を整数に丸めて示す。
メモリは `metrics.memoryBytes` のバイト数である。
「計測値なし」は、`metrics` に `pageMs` が無いことを示す。

| 原稿 | 大きさ | 組み方向 | 本番 Canvas の時間 | 試作の時間 | 本番 Canvas のメモリ | 試作のメモリ |
| --- | --- | --- | --- | --- | --- | --- |
| markdown | small | 横 | 961／32／38／265 | 66／32／35／48 | 1,835,008 | 1,310,720 |
| markdown | small | 縦 | 184／31／35／計測値なし | 42／32／50／62 | 1,769,472 | 1,310,720 |
| markdown | medium | 横 | 161／32／38／258 | 78／32／34／51 | 3,735,552 | 1,703,936 |
| markdown | medium | 縦 | 480／32／61／計測値なし | 56／32／35／49 | 3,932,160 | 1,703,936 |
| markdown | large | 横 | 183／32／34／266 | 93／32／47／51 | 7,208,960 | 5,832,704 |
| markdown | large | 縦 | 160／32／46／計測値なし | 73／32／46／52 | 7,208,960 | 5,832,704 |
| markdown | xlarge | 横 | 164／34／46／261 | 194／32／46／34 | 20,709,376 | 15,204,352 |
| markdown | xlarge | 縦 | 140／38／48／計測値なし | 127／32／37／49 | 20,709,376 | 15,204,352 |
| golem | small | 横 | 95／32／35／268 | 53／32／35／42 | 1,835,008 | 1,310,720 |
| golem | small | 縦 | 79／32／33／計測値なし | 39／32／35／50 | 1,769,472 | 1,310,720 |
| golem | medium | 横 | 85／32／35／266 | 43／32／35／46 | 4,063,232 | 1,703,936 |
| golem | medium | 縦 | 136／32／34／計測値なし | 42／32／34／49 | 3,735,552 | 1,703,936 |
| golem | large | 横 | 106／32／34／266 | 122／32／34／49 | 7,208,960 | 5,832,704 |
| golem | large | 縦 | 97／32／37／計測値なし | 61／32／35／50 | 7,208,960 | 5,832,704 |
| golem | xlarge | 横 | 118／32／42／269 | 213／32／34／48 | 20,643,840 | 15,269,888 |
| golem | xlarge | 縦 | 120／32／38／計測値なし | 97／32／35／52 | 20,643,840 | 15,073,280 |

本番 Canvas の markdown small 横の開く時間 961 ms は、ほかの組の値より大きい。
この組は、実行の中で最初に測った組である。
値が大きい原因は未確認である。

## 時間の判定

両側の値がそろった組では、ハーネスが時間の判定を `timingChecks` に記録した。
`inputP95` は、xlarge を除く組で、試作の入力の95パーセンタイルが本番 Canvas の値以下かを示す。
`open` は、large の組だけで、試作の開く時間が本番 Canvas の値以下かを示す。
判定の式は [`bench/editor/compare.ts`](https://github.com/tett23/aleph/blob/89248fbcff198c9ed50fcb91a955d17c05fc4353/bench/editor/compare.ts) にある。

横書きの8組は `status` が `measured` で、判定は次のとおりだった。

| 原稿 | 大きさ | `inputP95` | `open` |
| --- | --- | --- | --- |
| markdown | small | true | 判定しない |
| markdown | medium | true | 判定しない |
| markdown | large | false | true |
| markdown | xlarge | 判定しない | 判定しない |
| golem | small | true | 判定しない |
| golem | medium | true | 判定しない |
| golem | large | true | false |
| golem | xlarge | 判定しない | 判定しない |

markdown large では、試作の入力の95パーセンタイル 47 ms が、本番 Canvas の 34 ms より長かった。
golem large では、試作の開く時間 122 ms が、本番 Canvas の 106 ms より長かった。

全体の `timingChecksPass` は `false` である。
この値は、全16組の `status` が `measured` で、かつ全組の `timingChecks` がすべて true のときだけ true になる。
今回は、上の二つの false に加えて、縦書きの8組の `status` が `unjudged` だった。

## 未判定の項目と理由

縦書きの8組は、`status` が `unjudged` である。
各組の `reasons` は、どれも次の二つだった。

- `canvas: Error: PageDown did not move the editor viewport`
- `canvas: no valid pageMs`

本番 Canvas の縦書きでは、PageDown を送っても表示位置が変わらず、ページ送りの時間を測れなかった。
試作の縦書きでは、8組ともページ送りの時間を得ており、試作の側の `reasons` は空である。

置き換えの可否は、JSON の `replacementDecision` が `unjudged` である。
その理由 `replacementReason` は `This benchmark does not establish the required editing and scroll invariants of ADR 0194, ADR 0182 and ADR 0183.` である。
この理由のとおり、このベンチマークは時間とメモリを測り、[ADR 0194](../adr/0194-evaluate-a-rust-wasm-editor-engine.md)、[ADR 0182](../adr/0182-macos-text-editing-keys-in-the-canvas-editor.md)、[ADR 0183](../adr/0183-steady-canvas-editor-display.md) の編集とスクロールの不変条件を確かめない。
