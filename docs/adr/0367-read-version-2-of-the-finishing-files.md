# ADR 0367: `plates.json` と `finishing.json` の version 2 を読む

Status: accepted-pending

## 文脈

Golem は、箔の種類、デボス、型抜きの線、製本の指示から求めた背幅を、印刷用 PDF の隣の JSON に書くようになる。
Golem root ADR 0839「箔の種類とデボスを版に書く」と Golem root ADR 0843「変形断裁と角丸と窓」は、`plates.json` の version 2 に材料と四つの用途を足す。
Golem root ADR 0842「製本の指示を production.json に書く」と Golem root ADR 0843 は、`finishing.json` の version 2 に製本の指示の背幅と、切る形である型を足す。

しかし、今の Aleph はどちらの version 2 も拒む。
Golem が先に version 2 を書くと、「分版」から加工版の用途が消え、表紙の仕上がりの確認が止まる。
そのため、Aleph の対応を Golem より先に入れる。

また、`plates.json` の知らない用途は、何も知らせずに特色として扱われる。
刷らない加工版が刷る特色に見えるので、この扱いも変える。

## 調査した事項

本節の Aleph の事実は、main の 135a19bd のソースで確かめた。

### `plates.json` を読む所

- 読む所は「分版」と、ページのプレビューの「分版」の浮き札の二つで、どちらも `platesJson` を通る（[view.ts L366-L370](https://github.com/tett23/aleph/blob/135a19bd5d758ecc74acfc292ecbea56234cd92b/app/preview/proof/view.ts#L366-L370)、[readout.ts L75-L82](https://github.com/tett23/aleph/blob/135a19bd5d758ecc74acfc292ecbea56234cd92b/app/preview/proof/readout.ts#L75-L82)）。
- `platesJson` は、`version` が 1 でないと「形が違います」のエラーにする（[plates.ts L70](https://github.com/tett23/aleph/blob/135a19bd5d758ecc74acfc292ecbea56234cd92b/app/preview/proof/plates.ts#L70)）。エラーのときは、理由の文を出し、5 番目以降の版をすべて特色として扱う。
- 用途が既知の 9 種に無い版は、読み飛ばす（[plates.ts L73-L77](https://github.com/tett23/aleph/blob/135a19bd5d758ecc74acfc292ecbea56234cd92b/app/preview/proof/plates.ts#L73-L77)）。用途の無い版は `spot` になるので、理由の文も出ない（[view.ts L141](https://github.com/tett23/aleph/blob/135a19bd5d758ecc74acfc292ecbea56234cd92b/app/preview/proof/view.ts#L141)）。
- 濃度の表示は、`spot` と `white` を「特色」に、ほかを「加工」に分ける（[ink.ts L48-L54](https://github.com/tett23/aleph/blob/135a19bd5d758ecc74acfc292ecbea56234cd92b/app/preview/proof/ink.ts#L48-L54)）。
- 加工面の表示は、`height`、`varnish`、`op-varnish`、`high-uv` の版だけを使う（[view.ts L154-L161](https://github.com/tett23/aleph/blob/135a19bd5d758ecc74acfc292ecbea56234cd92b/app/preview/proof/view.ts#L154-L161)）。総インキ量の警告は、C、M、Y、K の版だけから求める（[ink.ts L24-L30](https://github.com/tett23/aleph/blob/135a19bd5d758ecc74acfc292ecbea56234cd92b/app/preview/proof/ink.ts#L24-L30)）。

### `finishing.json` を読む所

- PDF を直接開いたとき、同じディレクトリに `finishing.json` があれば、開いた PDF の名前によらず表紙の確認に入る（[pdf.ts L440-L453](https://github.com/tett23/aleph/blob/135a19bd5d758ecc74acfc292ecbea56234cd92b/app/preview/pdf.ts#L440-L453)）。
- `parseFinishing` は、`version` が 1 でないもの、`cover` と `jacket` のほかの `kind`、`explicit` と `automatic` のほかの `spine.mode` を拒む（[finishing.ts L78-L103](https://github.com/tett23/aleph/blob/135a19bd5d758ecc74acfc292ecbea56234cd92b/app/preview/finishing.ts#L78-L103)）。知らないキーは調べない。
- 画像は `shem cover-preview` が描く。Aleph は `finishing.json` のパスだけを渡し、JSON から読んだ値は状態欄に使う（[finishing.ts L113-L154](https://github.com/tett23/aleph/blob/135a19bd5d758ecc74acfc292ecbea56234cd92b/app/preview/finishing.ts#L113-L154)）。
- shem のエラーは、`cover-preview` の無い shem のときだけ、通常の表示への切り替えを添える（[finishing.ts L156-L176](https://github.com/tett23/aleph/blob/135a19bd5d758ecc74acfc292ecbea56234cd92b/app/preview/finishing.ts#L156-L176)）。
- 今の shem は、version 2 を `version: expected integer 1` のエラーにする（[shem の finishing.rs L51-L54](https://github.com/tett23/shem/blob/a59c2b108558687c55dcbbd9c232f13ceeef1ce4/src/cli/cover_preview/finishing.rs#L51-L54)）。

## 実装すること

### `plates.json` の version 2

`platesJson` は、`version` が 1 と 2 の `plates.json` を読む。
version 2 の用途は、version 1 の 9 種に次の四つを足した 13 種とする。

| 用途 | 版の一覧の表示 |
| --- | --- |
| `deboss` | 加工：デボス |
| `cut` | 加工：切る線（刷らない線） |
| `crease` | 加工：折り筋（刷らない線） |
| `perforate` | 加工：ミシン目（刷らない線） |

version 2 の版は `material` を必ず持ち、値は空でない文字列か `null` とする。
文字列なら、版の一覧の詳細に「材料：ツヤ消し金 No.8」の形で、解釈せずエスケープして出す。
四つの用途の濃度は「加工」の行に出し、加工面の表示と総インキ量の警告には使わない。
`cut`、`crease`、`perforate` の版も、ほかの版と同じく代替色で重ね、表示を切り替えられる。

### 知らない用途

その version に無い用途の文字列を持つ版は、特色とも加工版とも扱わず、「用途不明」とする。
版の一覧には「用途不明（`laser`）」の形で元の文字列を出し、濃度は「用途不明 版の名前：100%」の行に分ける。
理由の文の場所には、「plates.json の用途「laser」を、この Aleph は知りません。Aleph を新しくしてください」と出す。
ほかの版の用途は、そのまま使う。

`version` が 3 以上の整数なら、「plates.json の version 3 を、この Aleph は読めません。Aleph を新しくしてください」のエラーとする。
版の項目がオブジェクトでない、`name` か `role` が文字列でない、または version 2 の `material` が上の形でないときは、今の「形が違います」のエラーとし、エラーのときの扱いは変えない。

### `finishing.json` の version 2

`parseFinishing` は、`version` が 1 と 2 の `finishing.json` を読む。
version 2 では、次の三つを version 1 との違いとして調べる。

- `binding` は `left` か `right` とする。
- `spine.mode` に `production` を許し、`widthMm`、`blockThicknessMm`、`adjustmentMm` を有限の数、`productionPdfSha256` を文字列とする。
- `die` は `null` か、`outline`（配列か `null`）、`corners`（数の `radiusMm` と配列の `at` を持つオブジェクトか `null`）、`windows`（配列）、`pdf`（文字列か `null`）を持つオブジェクトとする。

パスの形、角の名前、寸法の範囲は shem が調べるので、Aleph では調べず、shem の診断をそのまま出す。
状態欄では、`production` の背幅を「背幅 5.2 mm（束幅 4.9 mm、補正 0.3 mm）」と出す。
`die` があれば、「型：角丸 5 mm（2 か所）、窓 1」の形で、輪郭の有無、角丸の半径と数、窓の数を足す。

### `golem cover --plan` の背幅

「表紙を生成」が読む `golem cover --plan` の `spine.mode` でも、`production` を許す。
今の [cover.ts L46-L50](https://github.com/tett23/aleph/blob/135a19bd5d758ecc74acfc292ecbea56234cd92b/app/cover.ts#L46-L50) は `explicit` と `automatic` のほかを拒む。
Golem の `--plan` と `finishing.json` は同じ関数で `spine` を書くので、Golem が `production` に対応すると、今のままでは表紙を生成できなくなる見込みである。

### 型で抜いた画像

型で抜いた画像は [shem ADR 0146](https://github.com/tett23/shem/blob/main/docs/adr/0146-preview-die-cut-covers.md) の既定の動きに任せ、`shem cover-preview` の引数は変えない。
「仕上がり」では型で抜いた画像が、「塗り足し」では抜く前の画像が出る。
「断裁・折り線」をオンにすると、型の輪郭と窓の縁も線で出る。
型を止める操作は、「塗り足し」で抜く前の絵柄を見られるので足さない。

`golem cover` は、型の線だけの `die.pdf` を `finishing.json` の隣に書く。
開いた PDF のファイル名が、`die` のキー `pdf` の値と等しいときは、表紙の確認に入らず、通常の PDF の表示にする。
表紙の PDF ではないので、shem が SHA-256 の違いで止まるからである。

### 古い shem

version 2 の `finishing.json` で、shem の診断が `version: expected integer 1` で終わるときは、shem が古いと判断する。
今の `cover-preview` の無い shem と同じ場所に、`この shem は finishing.json の version 2 に対応していません。shem ADR 0146 に対応した shem が必要です。`と、通常の表示への切り替えを出す。
同梱の shem は、[shem ADR 0146](https://github.com/tett23/shem/blob/main/docs/adr/0146-preview-die-cut-covers.md) を含むリリースが出た後に `tools.versions` で上げる。

## 実装しないこと

- 背の無い表紙の板（`kind` の `board`）は読まず、今と同じ `kind` のエラーにする。Golem root ADR 0844「コデックス装」は採択されていないので、採択するときに別の ADR で足す。
- `finishing-plates.json` と `production.json` は読まない。
- 箔の色、デボスの凹み、折り筋の見た目は描かない。`material` から色を推定しない。
- `plates.json` に載っていない特色の版は、今と同じく特色として扱う。

## 型とデータ構造

```ts
type PlateRole = /* 今の 9 種 */ | "deboss" | "cut" | "crease" | "perforate";
type PlateUse =
  | { kind: "known"; role: PlateRole; maxUm: number | null; material: string | null }
  | { kind: "unknown"; text: string };

type FinishingDie = {
  outline: unknown[] | null; windows: unknown[];
  corners: { radiusMm: number; at: unknown[] } | null; pdf: string | null;
};
type ProductionSpine = { widthMm: number; mode: "production"; productionPdfSha256: string; blockThicknessMm: number; adjustmentMm: number };
type FinishingV2 = Omit<FinishingV1, "version" | "spine"> & {
  version: 2; binding: "left" | "right"; spine: FinishingSpine | ProductionSpine; die: FinishingDie | null;
};
```

## 不変条件

- I1: 形が正しく、用途が既知の 9 種だけの version 1 の `plates.json` と、version 1 の `finishing.json` では、表示と shem に渡す引数が今と同じである。
- I2: 読めた `plates.json` に載る版のうち、特色として出るのは、用途が `spot` か `white` の版だけである。
- I3: 知らない用途が一つでもあれば、その文字列が理由の文に出て、既知の用途の版の表示は変わらない。
- I4: `material` の値は、版の一覧の詳細のほかの表示を変えない。
- I5: version 2 の `finishing.json` で shem に渡す引数は、同じ設定の version 1 と同じ並びである。
- I6: 読めない JSON では理由を出し、それが `finishing.json` なら shem を呼ばず、`--plan` なら表紙を生成しない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| version 2 で `plates` が空 | エラーなし、用途なし | I2 |
| version 2 で 13 種を一つずつ | 特色は `spot` と `white` だけ | I2 |
| version 1 の `cut`、version 2 の `laser` | その版だけ用途不明、理由の文 | I2, I3 |
| `material` が `null`、`"<b>金</b>"`、`""`、キーなし | 表示なし、文字のまま表示、エラー、エラー | I4 |
| `plates.json` の version 3 | Aleph を新しくする案内のエラー | I6 |
| `finishing.json` の version 2 で `die` が `null`、キーなし | 通る、エラー | I5, I6 |
| `spine.mode` が `production` の version 2、version 1 | 通る、エラー | I5, I6 |
| `--plan` の `spine.mode` が `production`、`unknown` | 通る、エラー | I6 |
| `kind` が `board`、`finishing.json` の version 3 | エラー | I6 |

## 受けいれ条件

- A1: 箔（材料つき）、デボス、切る線の版を持つ PDF を「分版」で開くと、三つの版に用途が、箔に材料が出る。浮き札では三つとも「加工」の行に出る。
- A2: 角丸と窓のある表紙で、「仕上がり」に抜いた画像、「塗り足し」に抜く前の画像が出て、状態欄に型と背幅の内訳が出る。
- A3: [shem ADR 0146](https://github.com/tett23/shem/blob/main/docs/adr/0146-preview-die-cut-covers.md) の無い shem では、A2 の表紙に必要な shem の案内が出て、通常の表示に切り替えられる。
- A4: A2 の表紙の隣の `die.pdf` を開くと、通常の PDF の表示になる。

## テスト設計

- `ADR 0367 I2, I3: …` は `plates.test.ts`、`ink.test.ts`、`readout.test.ts` に置き、13 種と知らない用途を version ごとに通す。
- `ADR 0367 I4: …` は、`material` だけが違う二つの入力の、版の一覧と濃度の行を比べる。
- `ADR 0367 I1, I5: …` と `ADR 0367 I6: …` は `finishing.test.ts` に置き、境界の表の行を通して、引数と、`runTool` を呼んだ回数を確かめる。
- `ADR 0367 A3: …` と `ADR 0367 A4: …` は、shem の答えを決めた偽の `runTool` と、`redraw.test.ts` と同じ仕掛けのタブで確かめる。
- A1 と A2 は、対応した Golem と shem の出力ができてから、画面で手で確かめる。それまでは手で書いた version 2 の JSON を使う。

[仕様書](../specifications.md) の「版の一覧」「指した画素」「浮き札」「表紙とブックカバーの仕上がり確認」を同じ変更で直す。

## トレードオフ

知らない用途をファイル全体のエラーにすれば、shem の製版と同じ厳しさになる。
しかし、Aleph の「分版」は確かめるための表示なので、読めた用途まで消さず、分からない版だけを示す。

古い shem の判定は診断の文面に頼るので、文面が変わると案内が出ず、診断がそのまま出る（誤った画像は出ない）。

## 参考文献

- [ADR 0243](0243-soft-proof-controls.md)、[ADR 0286](0286-preview-cover-finishing.md)、[ADR 0288](0288-generate-covers-with-golem-cover.md)、[ADR 0323](0323-show-ink-coverage-under-the-pointer-in-the-page-preview.md)
- Golem root ADR 0839、0842、0843 と、Golem の未採択の草案 0844 と、[shem ADR 0145](https://github.com/tett23/shem/blob/main/docs/adr/0145-read-plates-json-version-2.md)、[shem ADR 0146](https://github.com/tett23/shem/blob/main/docs/adr/0146-preview-die-cut-covers.md)（version 2 の形を、2026-12-30 に手元の作業ツリーの文面で確かめた。どれもまだ各リポジトリの main に無く、shem へのリンクはマージの後に開ける）
