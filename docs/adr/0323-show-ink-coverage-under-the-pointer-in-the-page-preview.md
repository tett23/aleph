# ADR 0323: ページのプレビューで、ポインタの下のインキ量と版を出す

Status: accepted-pending

## 文脈

校正者は、本組のページの黒い文字や罫が K の一版だけで刷られるかを、ページを見ながら手早く確かめたい。
C、M、Y を含むリッチブラックや、RGB の画像から変換された黒は、画面では K 100 % の黒と見分けにくい。
しかし、刷ると版ずれで色がにじみ、細い文字ほど読みにくくなる。

今の Aleph でこれを確かめる手段は、「分版」の画面だけである（[ADR 0243](0243-soft-proof-controls.md)）。
「分版」はページのプレビューに重ねる別の画面で、印刷条件を選び、版を一つずつ表示し、「指した画素」の濃度を出す。
そのため、ページをめくりながら黒の版を確かめるには、ページごとに「分版」を開いて閉じる必要がある。

本 ADR は、ページのプレビューのまま、ポインタの下の画素の版ごとのインキ量を出す機能を決める。
K のみかどうかは、利用者がその数値を読んで確かめる。
分版の費用がかかるので、この機能は見出しのボタンを押したときだけ動かす。

## 調査した事項

ページのプレビューの見出しの作りは次のとおりである。

- ページのプレビューの見出しは 2 段で、本組のときは 2 段目の右端に「分版」、ゲラのときは「ゲラ PDF」を置く（[ADR 0321](0321-stack-the-pages-preview-head-in-two-scrolling-rows.md)、[app/preview/mount.ts](https://github.com/tett23/aleph/blob/9c02f2ae7b9ecf9e5267b3bfdb8ba4a831af21e7/app/preview/mount.ts#L654-L665) の `modeActions`）。
- 「分版」は、組んだ PDF（`data.pdf`）を、ページのプレビューと同じ dpi（`data.dpi`）で分ける（[app/preview/mount.ts](https://github.com/tett23/aleph/blob/9c02f2ae7b9ecf9e5267b3bfdb8ba4a831af21e7/app/preview/mount.ts#L688-L689)）。
- ページのプレビューのタブの状態（`tab.book` など）はメモリの上の値で、プロジェクトが変わると作り直す（[app/preview/mount.ts](https://github.com/tett23/aleph/blob/9c02f2ae7b9ecf9e5267b3bfdb8ba4a831af21e7/app/preview/mount.ts#L630-L633)）。

「分版」の分版と濃度の計算は、次の部品でできている。

- `instantiateProof` は shem.wasm を読み込み、分版の API（[tett23/shem ADR 0086](https://github.com/tett23/shem/blob/main/docs/adr/0086-webgl2-separation-preview-and-soft-proof.md)）の関数が足りないときは理由の文を返す（[app/preview/proof/wasm.ts](https://github.com/tett23/aleph/blob/9c02f2ae7b9ecf9e5267b3bfdb8ba4a831af21e7/app/preview/proof/wasm.ts#L57)）。
- `createShemBackend` の `separate` は、プロファイルを渡さないと PDF の出力インテントで一ページを分ける。`plane` は版の 16 bit の値を wasm のメモリから複製して返す（[app/preview/proof/wasm.ts](https://github.com/tett23/aleph/blob/9c02f2ae7b9ecf9e5267b3bfdb8ba4a831af21e7/app/preview/proof/wasm.ts#L131-L166)）。この backend は、一度に一ページの分版だけを持つ。
- `densityAt` は、C、M、Y、K と合計、特色と白インク、加工版を分けて、16 bit の値を 0.1 % 単位に丸めた百分率で返す（[app/preview/proof/ink.ts](https://github.com/tett23/aleph/blob/9c02f2ae7b9ecf9e5267b3bfdb8ba4a831af21e7/app/preview/proof/ink.ts#L35-L56)）。
- 5 番目以降の版の役割は、PDF の隣の plates.json で決める（[app/preview/proof/plates.ts](https://github.com/tett23/aleph/blob/9c02f2ae7b9ecf9e5267b3bfdb8ba4a831af21e7/app/preview/proof/plates.ts#L62) の `platesJson`）。plates.json に無い版は特色として扱う（[app/preview/proof/view.ts](https://github.com/tett23/aleph/blob/9c02f2ae7b9ecf9e5267b3bfdb8ba4a831af21e7/app/preview/proof/view.ts#L113)）。
- 「分版」の画面は、ポインタの位置を、重ねた画面の矩形に対する比で版の画素に直す（[app/preview/proof/view.ts](https://github.com/tett23/aleph/blob/9c02f2ae7b9ecf9e5267b3bfdb8ba4a831af21e7/app/preview/proof/view.ts#L470-L479)）。

ページのプレビューの画像と座標の作りは次のとおりである。

- 通常の表示では、shem が `data.dpi` で描いた PNG を各ページの画像に出す。「仕上がり」の表示では、仕上がりの枠（trim）で描いた別の PNG を出す（[app/preview/mount.ts](https://github.com/tett23/aleph/blob/9c02f2ae7b9ecf9e5267b3bfdb8ba4a831af21e7/app/preview/mount.ts#L323-L336)、[app/preview/mount.ts](https://github.com/tett23/aleph/blob/9c02f2ae7b9ecf9e5267b3bfdb8ba4a831af21e7/app/preview/mount.ts#L744)）。
- layout-map.json の各ページは `mediaBox` と `trimBox` を持ち（[app/preview/layout-map.ts](https://github.com/tett23/aleph/blob/9c02f2ae7b9ecf9e5267b3bfdb8ba4a831af21e7/app/preview/layout-map.ts#L17)）、`geometryFor` と `toImage` で PDF の矩形を画像の画素に直せる（[app/preview/page-geometry.ts](https://github.com/tett23/aleph/blob/9c02f2ae7b9ecf9e5267b3bfdb8ba4a831af21e7/app/preview/page-geometry.ts#L39-L75)。ファイルの注釈は [ADR 0238](0238-scroll-preview-to-the-selected-source-file.md) を挙げる）。

テストと shem の版は次のとおりである。

- `npm test` は `node --test` で `app`、`scripts`、`bench` の下の `*.test.ts` を動かす（[package.json](https://github.com/tett23/aleph/blob/9c02f2ae7b9ecf9e5267b3bfdb8ba4a831af21e7/package.json#L10)）。`app/preview/proof/shem.test.ts` は、同梱の、または `ALEPH_TEST_SHEM_WASM` が指す shem.wasm で分版を確かめる。
- 同梱の shem は v0.1.0-rc13 である（`grep -n shem tools.versions` の出力 `10:shem v0.1.0-rc13 …`）。
- shem のリポジトリで `shem_proof_prepare` を初めて入れたコミットは `86cb492` で、それを含むタグは v0.1.0-rc13 の一つである（`git log -S shem_proof_prepare --reverse` と `git tag --contains 86cb492` の出力）。v0.1.0-rc13 のリリースには `shem.wasm` の資産がある（`gh release view v0.1.0-rc13 -R tett23/shem --json assets` の出力）。
- 仕様書の「ページの分版」は「それを含む shem のリリースはまだ無い」と書く（[docs/specifications.md](https://github.com/tett23/aleph/blob/9c02f2ae7b9ecf9e5267b3bfdb8ba4a831af21e7/docs/specifications.md#L1347)）。この記述は上の事実と食い違う可能性があるが、同梱の shem.wasm で分版が動くかは確かめていない（未確認）。

## 実装すること

### ボタン

本組のページのプレビューの見出しの 2 段目に、トグルボタン「インキ量」を「分版」の左隣に置く。
ボタンは `aria-pressed` でオンとオフを示し、初期値はオフとする。
title は「ポインタの下の版ごとのインキ量を出す（docs/adr/0323）」とする。

ボタンを置く場所は、本組のページのプレビューに限る。
ゲラのときはボタンを出さない。
製本 3D のときはボタンを無効にし、title を「製本 3D では使えません。単ページか見開きに切り替えてください」とする。
本文と出力形式のプレビュー、別ウィンドウのページのプレビューにはボタンを置かない。

オンとオフは、プロジェクトのページのプレビューのタブごとにメモリの上で保つ。
設定には保存せず、アプリを開き直すとオフに戻る。
プロジェクトが変わってタブの状態を作り直すときも、オフに戻る。

### オフのとき

オフのあいだは、分版をせず、ページの画像に pointer のイベントのリスナーを付けない。
オンからオフにしたときは、リスナーを外し、浮き札を消し、版のキャッシュを捨て、分版の Worker を止める。

### 分版とキャッシュ

オンのとき、ポインタがページの画像に入ると、そのページだけを分ける。
分版には「分版」と同じ部品（`api.proofWasm`、`instantiateProof`、`createShemBackend`、`api.readBytes`）を使い、Worker の中で動かす（「Worker」の項）。
PDF はページのプレビューと同じ `data.pdf`、dpi は `data.dpi` とする。
印刷条件は選ばず、プロファイルを渡さないで PDF の出力インテントで分ける。
版の役割は、「分版」と同じく PDF の隣の plates.json から読む。

分版のキーは、PDF の SHA-256、ページ番号、dpi の三つとする。
同じキーの分版は一度だけ作り、版の値をキャッシュに置く。
キャッシュの上限は、置いた版の値のバイト数の合計で 128 MiB（134,217,728 byte）とする。
新しいページを入れて上限を超えるときは、上限に収まるまで最も前に使ったページから捨てる。
ただし、いま指しているページは捨てない。そのため、一ページだけで上限を超えるときは、そのページだけをキャッシュに置く。
組みなおしで PDF の SHA-256 が変わったときは、前の PDF のページをすべて捨てる。

### Worker

分版は、メインスレッドではなく一つの Web Worker（module の Worker）で動かす。
shem.wasm の分版は同期の呼び出しで、一ページを分けるあいだ呼んだスレッドを止めるからである。
Worker は、ボタンを初めてオンにしたときに作り、オフにしたときに止める。

メインスレッドは、shem.wasm のバイト列と PDF のバイト列と PDF の SHA-256 を Worker に渡し、続けてページと dpi を頼む。
Worker は shem.wasm を読み込み、`createShemBackend` で分け、版の名前、寸法、版の値を返す。
版の値の `ArrayBuffer` は、複製せずに転送（transfer）する。
PDF の SHA-256 が変わったときは、新しい PDF のバイト列を渡し直し、Worker は前の PDF を閉じる。

Worker は頼まれた順に一ページずつ分ける。
メインスレッドは、返ってきた分版のキーが今の PDF の SHA-256 と合わなければ、その結果を捨てる。
ポインタが未分版のページに入ったときは、浮き札に「分版しています…」を出す。
分けているあいだに動いたポインタは最後の位置だけを覚え、分け終えたらその位置の値を出す。

### 座標

ポインタの位置は、ポインタの下にあるページの画像の矩形（`getBoundingClientRect`）と、画像の画素の寸法（`naturalWidth`、`naturalHeight`）から、画像の画素に直す。
画像の中の連続の位置を `tx = (clientX − left) / width × naturalWidth` とし、y も同じく `ty` とする。

通常の表示では、版の画素を `(floor(tx), floor(ty))` とする。
このとき、画像の画素の寸法が分版の `width` と `height` に等しくなければ、対応が取れないものとする。

「仕上がり」の表示では、layout-map のそのページの `mediaBox` で `geometryFor` を作り、`toImage` で `trimBox` を画素に直した矩形の左上を `(ox, oy)` とする。
版の画素は `(floor(tx + ox), floor(ty + oy))` とする。
layout-map が無いとき、そのページが無いとき、または画素がこの式で版の外に出るときは、対応が取れないものとする。

対応が取れないときは、浮き札に理由（例：「仕上がり表示の位置を版に合わせられません。通常の表示に切り替えてください」）を出し、数値は出さない。
ポインタの下の要素がページの画像でないとき（ページの外、余白、ノドの帯の上など）は、浮き札を消す。
「分版」の画面を開いているあいだも、浮き札を消す。

### 浮き札

浮き札は、ポインタの右下に小さく出す。
はみ出すときは、ポインタの左や上に寄せてプレビューのペインの中に収める。
浮き札はポインタのイベントを受けない（`pointer-events: none`）。

浮き札には、`densityAt` の値を「分版」の「指した画素」と同じ形で出す。
すなわち、C、M、Y、K、合計を百分率で小数一桁まで出し、特色と白インクは版の名前ごとに、加工版は「加工」と名前を添えて別の行に出す。
K のみかどうかのような判定の行は出さない。

plates.json を読めない、または別の PDF のものだったときは、5 番目以降の版を特色として扱い、浮き札の末尾に `platesJson` の理由の文を出す。

### 失敗したとき

shem.wasm を読めない、分版の API が足りない、出力インテントで分けられないときは、浮き札に [ADR 0189](0189-say-what-to-do-next-in-error-messages.md) に従って、何が起きたかと次に何をすればよいかを出す。
文は「分版」の文（`app/preview/proof/messages.ts`）を使い、出力インテントで分けられないときは「「分版」で印刷条件を選んで確かめてください」を添える。
ボタンはオンのままとし、同じ PDF とページでは同じ失敗を繰り返さないよう、失敗もキーごとにキャッシュに置く。

### モジュールと文書

浮き札の行、座標の変換、キャッシュは、DOM に触れない純粋な関数として `app/preview/proof/readout.ts` に置く。
Worker の本体は `app/preview/proof/readout-worker.ts` に置き、Worker との通信の型も同じファイルから出す。
ボタン、リスナー、浮き札の描画は `app/preview/mount.ts`（必要なら `app/preview/proof/` の新しいファイル）に置く。
仕様書の「ページの分版」の後に、この機能の節を足す。
そのとき、同梱の shem.wasm で分版が動くかを確かめ、「shem のリリースはまだ無い」の記述を事実に合わせて直す。

## 実装しないこと

- 印刷条件の選択。印刷条件を選んで確かめるのは「分版」の画面の役目とする。
- K のみかどうかの判定の表示と、K のみでない箇所をページ全体で塗り分けて示すこと。今回は指した一点の数値だけを出し、必要なら別の ADR で決める。
- 総インキ量の上限の警告と斜線。
- クリックでの浮き札の固定と、値のコピー。
- 指した画素が文字か画像か罫かなど、PDF のオブジェクトの判別。
- ゲラ、製本 3D、本文と出力形式のプレビュー、別ウィンドウのページのプレビューでの表示。
- オンとオフの保存。

## 型とデータ構造

```text
Key       = {pdfSha256: Hex64, page: Nat, dpi: Nat}
Separated = Ready {key: Key, width: Nat, height: Nat, labels: List<Text>,
                   roles: List<PlateRole?>, planes: List<Uint16Array>}
          | Failed {key: Key, message: Text}
Cache     = {pdfSha256: Hex64?, entries: List<Separated>, bytes: Nat}   -- 新しい順、bytes は版の値の合計
Readout   = Off | On {cache: Cache, pending: Key?, last: Point?}
Hit       = Pixel(Nat) | Outside | Unmapped(Text)           -- Pixel は y × width + x
Placement = {rect: Rect, natural: Size, plates: Size, offset: (Rational, Rational)}
ToWorker   = Open {wasm: Bytes, pdf: Bytes, pdfSha256: Hex64} | Separate {key: Key}
FromWorker = Separated(Separated) | Error(Text)   -- 版の値の ArrayBuffer は転送する
```

`offset` は通常の表示で `(0, 0)`、「仕上がり」の表示で `(ox, oy)` とする。

## 不変条件

- I1: ボタンがオフのあいだは、ポインタがどう動いても、Worker に分版を頼む回数は 0 である。
- I2: 同じキーの分版は、キャッシュから捨てられるまで一度だけ頼み、キャッシュの版の値の合計は、置いたページが一つのときを除いて 128 MiB を超えない。
- I3: 浮き札の数値は、同じ版と同じ画素について `densityAt` が返す値に等しい。
- I4: 座標の変換は、版の中の画素（0 ≤ x < width かつ 0 ≤ y < height）のときだけ `Pixel` を返し、対応が取れないときは `Unmapped` を返して数値を出さない。
- I5: PDF の SHA-256 が変わったあとは、前の PDF の分版はキャッシュに残らず、前の PDF のキーで返ってきた結果はキャッシュに入らない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| オフのまま、ページの上でポインタを 100 回動かす | 分版の依頼は 0 回 | I1 |
| 同じページを二度指す | 分版の依頼は 1 回 | I2 |
| 合計がちょうど 128 MiB になるページを入れる | 何も捨てない | I2 |
| 合計が 128 MiB を 1 byte 超えるページを入れる | 最も前に使ったページを捨てる | I2 |
| 一ページだけで 128 MiB を超える | そのページだけを置く | I2 |
| 全版 0 | C、M、Y、K、合計がすべて 0.0 % | I3 |
| K = 65535 | K 100.0 %、合計 100.0 % | I3 |
| C = 26214、M = 19661、Y = 19661、K = 65535 | C 40.0 %、M 30.0 %、Y 30.0 %、K 100.0 %、合計 200.0 % | I3 |
| K = 1 だけ | K 0.0 %（`densityAt` と同じ丸め） | I3 |
| 特色「DIC 123」= 65535 | 特色の行に「DIC 123：100%」 | I3 |
| ニス = 65535 | 加工の行にニス 100 % | I3 |
| 通常の表示、`tx = 0` | `Pixel`（x = 0） | I4 |
| 通常の表示、`tx = width − 0.5` | `Pixel`（x = width − 1） | I4 |
| 通常の表示、`tx = width` | `Outside` | I4 |
| 通常の表示、画像の `naturalWidth` が分版の `width` より 1 大きい | `Unmapped` | I4 |
| 「仕上がり」、200 dpi、`trimBox` が `mediaBox` の 3 mm 内側（ox = 23.622…）、`tx = 0.5` | `Pixel`（x = 24） | I4 |
| 「仕上がり」、layout-map が無い | `Unmapped`（理由の文） | I4 |
| 組みなおしで PDF の SHA-256 が変わる | 前の PDF の分版を捨て、指したページを分け直す | I5 |
| 前の PDF のキーの結果が、PDF が変わった後に返る | キャッシュに入れず捨てる | I5 |

## 受けいれ条件

- A1: `app/preview/proof/` のテスト用 PDF（K 100 % の矩形と、C 40 % M 30 % Y 30 % K 100 % の矩形を DeviceCMYK で塗り、CMYK の出力インテントを持つもの）を、同梱の、または `ALEPH_TEST_SHEM_WASM` が指す shem.wasm で Worker と同じ経路で分け、前者の画素の浮き札の行が C 0.0 %、M 0.0 %、Y 0.0 %、K 100.0 %、後者が C 40.0 %、M 30.0 %、Y 30.0 %、K 100.0 % になる。
- A2: macOS の Aleph で、K 100 % の本文、リッチブラック（C 40 % M 30 % Y 30 % K 100 % など）の文字か罫、RGB の黒の画像を含む本組の PDF を開き、「インキ量」をオンにして、それぞれの上の浮き札で C、M、Y が 0 か 0 でないかを読み分けられることを、通常の表示と「仕上がり」の表示で確かめる。あわせて、オフのあいだは浮き札が出ないこと、初めてページを指したときにスクロールが止まらないことを確かめる。

## テスト設計

テストの名前は `ADR 0323 I1: …` の形とし、`app/preview/proof/readout.test.ts` に置いて `npm test`（`node --test`）で動かす。

- I1 は、分版の依頼を数える偽の Worker と、`readout.ts` のオンオフの状態を使い、オフのままポインタの位置を 100 回渡して、依頼が 0 回であることを確かめる。
- I2 と I5 は、偽の Worker でキャッシュに表の順にキーと版の大きさを渡し、依頼の回数、版の値の合計、捨てたキー、捨てた結果を確かめる。
- I3 は、表の版の値を直に作った `Uint16Array` で浮き札の行を作る関数を呼び、`densityAt` の返す値と一致することを確かめる。
- I4 は、座標の変換の関数に表の矩形、画像の寸法、版の寸法、layout-map の箱を渡し、`Pixel`、`Outside`、`Unmapped` を確かめる。
- A1 は、`app/preview/proof/fixture.ts` にテスト用 PDF を足し、`shem.test.ts` と同じ方法で shem.wasm を読んで、名前 `ADR 0323 A1: …` のテストで確かめる。
- A2 は手で確かめ、結果を PR か `docs/audits/` に記録する。それまで、この ADR は実装の後も `accepted-pending` に留まる（[ADR 0212](0212-complete-manual-acceptance-procedures-and-section-shapes.md)）。

## トレードオフ

- 初めて指したページでは、分版が終わるまで値が出ない。分版は Worker で走るので、そのあいだもスクロールやほかの操作は止まらない。代わりに、shem.wasm と PDF のバイト列を Worker にも持たせるので、その分のメモリを使う。
- 版のキャッシュはメモリを使う。一ページの量は「版の数 × 2 byte × 画素の数」で、A5（148 × 210 mm）を 200 dpi で分けると 1166 × 1654 画素、CMYK の 4 版で 15,428,512 byte（約 14.7 MiB）で、128 MiB には 8 ページが収まる（計算による。実測ではない）。ページの寸法と dpi で一ページの量が大きく変わるので、上限はページ数ではなくバイト数（128 MiB）で決め、オフで捨てる。
- 浮き札はポインタでしか出ず、キーボードでは使えない。キーボードで画素を指す操作は、今回は「分版」の画面に任せる。
- 印刷条件を選ばず出力インテントで分けるので、出力インテントの無い PDF では値を出せない。そのときは「分版」で印刷条件を選ぶよう案内する。

## 参考文献

- [ADR 0189](0189-say-what-to-do-next-in-error-messages.md)
- [ADR 0212](0212-complete-manual-acceptance-procedures-and-section-shapes.md)
- [ADR 0238](0238-scroll-preview-to-the-selected-source-file.md)
- [ADR 0243](0243-soft-proof-controls.md)
- [ADR 0321](0321-stack-the-pages-preview-head-in-two-scrolling-rows.md)
- [tett23/shem ADR 0086: WebGL2 separation preview and soft proof](https://github.com/tett23/shem/blob/main/docs/adr/0086-webgl2-separation-preview-and-soft-proof.md)
