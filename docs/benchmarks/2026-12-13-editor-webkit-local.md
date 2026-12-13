# 本番の Canvas エディタと試作の WebKit 計測（メンテナーの Mac）

[ADR 0260](../adr/0260-compare-prototype-against-the-production-canvas.md) の比較ハーネスで、Markdown と Golem の原稿をそれぞれ四つの大きさ、縦書きと横書きで測った。
両エディタは全16組で原稿を開いて編集できた。
縦書きの8組では、本番の Canvas エディタの表示位置が PageDown で変わらず、ページ送りの計測値を得られなかった。
この記録はローカル計測で、CI ランナーの値は未確認である。

## 計測条件

Aleph の `88700f5` に比較ハーネスの実装差分を当てた作業ツリーで、両エンジンをビルドした。
環境は Darwin arm64、macOS 27.0 (26A428)、WKWebView 22625.1.29.11.27 である。
ウィンドウは 900 × 660 pt、エディタは 800 × 600 CSS px で、本文の書体は Hiragino Mincho ProN、文字サイズは 18 CSS px、行送りは1.8倍だった。
本番の Canvas はシートウィンドウで使うエディタのコンポーネントを起動した。
どちらの試験も外部サービスに接続せず、同じ生成原稿を使った。

```sh
sh scripts/build-canvas.sh
sh scripts/build-canvas-prototype.sh
ALEPH_EDITOR_BENCH_COMMIT=88700f5+implementation ALEPH_EDITOR_BENCH_RUNNER=local-maintainer-mac \
  sh scripts/bench-editor-webkit.sh > editor-webkit-bench.json
```

原稿を開く時間は、エディタを作り始めてから描画を待った二つ目のアニメーションフレームまでとした。
入力は WKWebView のテキスト入力で「仮」を一文字ずつ30回送り、各入力イベントから二つ目のアニメーションフレームまでを測った。
ページ送りは WKWebView に PageDown を一回送り、表示位置が変わってから三つの連続するフレームで位置が変わらなくなるまでを測った。
メモリは、その後に WebAssembly の線形メモリをバイト数で測った。

## 結果

表の時間はミリ秒で、「開く／入力の95パーセンタイル／ページ送り」の順である。
入力の中央値、線形メモリのバイト数、原稿と環境の条件、組ごとの比較は [計測値の JSON](2026-12-13-editor-webkit-local.json) にある。

| 原稿 | 大きさ | 組み方向 | 本番 Canvas | 試作 |
| --- | --- | --- | --- | --- |
| markdown | small | 横 | 85／38／266 | 107／36／49 |
| markdown | small | 縦 | 49／103／計測値なし | 31／34／50 |
| markdown | medium | 横 | 71／36／282 | 31／37／49 |
| markdown | medium | 縦 | 136／43／計測値なし | 30／35／57 |
| markdown | large | 横 | 60／35／282 | 84／34／65 |
| markdown | large | 縦 | 54／38／計測値なし | 42／35／49 |
| markdown | xlarge | 横 | 73／39／283 | 176／34／47 |
| markdown | xlarge | 縦 | 77／51／計測値なし | 71／36／49 |
| golem | small | 横 | 45／39／282 | 32／35／51 |
| golem | small | 縦 | 45／33／計測値なし | 31／38／52 |
| golem | medium | 横 | 64／35／265 | 31／36／49 |
| golem | medium | 縦 | 60／33／計測値なし | 28／34／66 |
| golem | large | 横 | 46／35／285 | 90／37／48 |
| golem | large | 縦 | 50／41／計測値なし | 37／44／47 |
| golem | xlarge | 横 | 65／41／280 | 179／37／48 |
| golem | xlarge | 縦 | 98／37／計測値なし | 61／37／43 |

必要な値がそろったのは横書きの8組だった。
横書きの中では、両形式の中の原稿と Golem の大の原稿で、試作の入力の95パーセンタイルが本番 Canvas より長かった。
両形式の大の原稿では、試作を開く時間も本番 Canvas より長かった。
縦書きの欠けた計測と操作の不変条件があるため、置き換えの可否は未判定である。
