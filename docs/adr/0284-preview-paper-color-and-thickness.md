# ADR 0284: 用紙の色と紙厚を分版プレビューと製本プレビューに反映する

Status: accepted-pending

## 文脈

[ADR 0243](0243-soft-proof-controls.md) の分版プレビューは、紙白のオンとオフを切り替えるだけであり、色付きの用紙や任意の紙白を設定できない。
そのため、印刷前にクリーム紙や色紙の上で絵柄がどう見えるかを Aleph 上で確認できなかった。
さらに、後続の 3D 製本プレビューでページの積層厚を求めるには、用紙ごとの紙厚または坪量とかさの入力が必要になる。
[shem ADR 0110](https://github.com/tett23/shem/blob/0f9a8a61bea5c3c940f08f2c43fe3c48d12fb444/docs/adr/0110-preview-paper-color-and-thickness.md) は `shem.wasm` に明示の紙白と紙厚の解決機能を追加した。
本 ADR では、この機能を取り込んで用紙の色と紙厚を Aleph のプレビューで扱えるようにする。

## 調査した事項

`shem` コミット `0f9a8a6` の [wasm/paper.ts](https://github.com/tett23/shem/blob/0f9a8a61bea5c3c940f08f2c43fe3c48d12fb444/wasm/paper.ts) は `PaperStock` 型と `resolvePaperThickness` 関数を定義する。
`resolvePaperThickness` は、実測値または製品仕様の紙厚があれば優先し、なければ坪量とかさの積で推定し、坪量のみの場合は仮のかさ 1.0 cm³/g を用いる。
紙厚の由来は `measured`、`manufacturer`、`estimated-from-bulk`、`estimated-default-bulk`、`unset` の五種類に分類される。

同コミットの [wasm/proof.ts](https://github.com/tett23/shem/blob/0f9a8a61bea5c3c940f08f2c43fe3c48d12fb444/wasm/proof.ts) は `PaperProofExtension` として `shem_proof_has_media_white` と `shem_proof_render_paper_xyz` を追加している。
同ファイルの `preparePaperProofCanvas` は、紙白の由来を `profile`、`explicit`、`unset`、`disabled` の四種類で返し、明示色を使った場合に近似フラグを立てる。

一方、Aleph コミット `606d7c2` の [app/preview/proof/wasm.ts](https://github.com/tett23/aleph/blob/606d7c24a645c14877e142e08a773456b1757362/app/preview/proof/wasm.ts) にある `PROOF_EXPORTS` は、`shem_proof_render` までを必須とし、`shem_proof_has_media_white` と `shem_proof_render_paper_xyz` を持たない。
同コミットの [app/preview/proof/state.ts](https://github.com/tett23/aleph/blob/606d7c24a645c14877e142e08a773456b1757362/app/preview/proof/state.ts) の `Proof` 型は `paper: boolean` だけを持ち、明示の紙白 CIE XYZ (D50) や紙白の由来を保持しない。

## 実装すること

### Wasm 拡張の検出と後方互換

`app/preview/proof/wasm.ts` では、`shem_proof_has_media_white` と `shem_proof_render_paper_xyz` を任意の拡張関数として検出する。
古い `shem.wasm` でも分版プレビュー自体は起動できるようにし、拡張がない場合は明示の紙白指定を無効化して理由を示す。
理由の案内には `shem ADR 0110` に対応した `shem.wasm` が必要である旨を書く。

### 用紙設定の入力と紙白の反映

[ADR 0243](0243-soft-proof-controls.md) の分版パネルに用紙設定の欄を設け、用紙名、出力 ICC、紙白の指定方法、および紙厚の条件を入力できるようにする。
紙白の指定方法では、出力 ICC の媒体白点（`wtpt`）を使う既定の動作に加えて、CIE XYZ (D50) による明示色を指定できるようにする。
明示色が指定された場合は、`shem_proof_render_paper_xyz` を使って `wtpt` 補正と同じ位置で一度だけ適用し、WebGL2 近似表示にも同じ補正を反映する。

画面と PNG 書き出しの状態表示には、現在の紙白が「出力 ICC 由来」「明示色（近似）」「未指定」「無効」のいずれであるかを示す。
出力 ICC が有効であっても、`shem_proof_has_media_white` が偽を返し、かつ明示色も指定されていない場合は、紙白なしのモードで描画して未指定と表示する。

### 分版の再利用

同じ PDF、ページ、dpi、および出力 ICC のまま用紙色だけを切り替えた場合、`shem_proof_prepare` を再実行しない。
既存の分版データ（`planes`）と `separationKey` を保ったまま表示世代だけを進め、WebGL2 近似と確定画像を更新する。
出力 ICC を変更した場合のみ、既存の手順で分版を作り直す。

### 紙厚の解決とエラー処理

用紙の厚みには、実測または製品仕様の紙厚（µm）、坪量（g/m²）、かさ（cm³/g）、または連量（kg）と原紙寸法（mm）を入力できるようにする。
連量が入力された場合は、`連量 ÷ 原紙1枚の面積` で坪量へ換算する。
実測または製品仕様の紙厚が指定されていればその値を優先し、なければ坪量とかさの積で µm を推定する。
坪量だけがある場合は仮のかさ 1.0 cm³/g を用いて推定し、どちらの情報もない場合は未設定とする。

非有限値、および正でない寸法、坪量、かさ、連量、紙白 XYZ 成分は入力エラーとして拒み、描画と計算に渡さない。
解決した紙厚（µm または未設定）とその由来は画面に表示し、製本プレビューへ渡せる形にする。

## 実装しないこと

印刷工程の適合判定、実機色校正、裏写り、光沢、および表面の凹凸の推定は行わない。
用紙設定は表示専用とし、RIP 出力、PDF/X-4 の検査、およびプロジェクトのビルド設定への書き戻しは行わない。

## 型とデータ構造

`app/preview/proof/state.ts` および用紙設定モジュールに次の型を導入する。

```text
PaperColorXyz = [number, number, number]
PaperColorSource = "profile" | "explicit" | "unset" | "disabled"
PaperThicknessSource =
  | "measured"
  | "manufacturer"
  | "estimated-from-bulk"
  | "estimated-default-bulk"
  | "unset"

PaperThickness =
  | { micrometers: number, source: Exclude<PaperThicknessSource, "unset"> }
  | { micrometers: null, source: "unset" }

PaperStock = {
  name?: string,
  outputIcc?: Uint8Array,
  colorXyzD50?: PaperColorXyz,
  grammageGsm?: number,
  bulkCm3PerG?: number,
  thickness?: { micrometers: number, source: "measured" | "manufacturer" },
  reamWeight?: { kilograms: number, widthMm: number, heightMm: number },
}
```

`Proof` 型には `paperColorXyzD50: PaperColorXyz | null` を追加する。
`separationKey` の構成要素（`pdfSha256`, `page`, `dpi`, `profileSha256`）は変更しない。

## 不変条件

- I1: 同じ出力 ICC とページで用紙色だけを変更しても、`separationKey` は変化せず、`shem_proof_prepare` は再実行されない。
- I2: 明示の紙白 CIE XYZ (D50) を指定して確定した PNG は、同じ入力と設定で `shem_proof_render_paper_xyz` が出力する PNG とバイト一致し、由来は `explicit` と表示される。
- I3: 実測または製品仕様の紙厚が与えられた場合は坪量からの推定値より優先され、坪量だけから求めた値には仮のかさによる推定の由来が付く。
- I4: 非有限値または 0 以下の用紙寸法、坪量、かさ、連量、紙白 XYZ 成分は入力エラーとして拒まれ、状態に反映されない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 同一出力 ICC で紙白を出力 ICC 由来から明示のクリーム色へ切り替える | 分版を再利用し、明示色の確定 PNG を得る | I1, I2 |
| 坪量 80 g/m²、かさ 1.5 cm³/g | 120 µm、由来 `estimated-from-bulk` | I3 |
| 坪量 80 g/m²、かさ 1.5 cm³/g、製品仕様紙厚 144 µm | 144 µm、由来 `manufacturer` | I3 |
| 坪量 80 g/m² のみ | 80 µm、由来 `estimated-default-bulk` | I3 |
| 紙厚に 0 または NaN を指定する | 入力エラーを返し、前回の有効値を保つ | I4 |

## 受けいれ条件

- A1: 分版プレビューで出力 ICC の紙白と明示のクリーム色 XYZ を切り替え、WebGL2 近似表示と確定 PNG の変化、および由来と近似の表示を目視で確認できる。
- A2: 同一坪量で紙厚が異なる用紙と、連量と原紙寸法のみを指定した用紙を設定し、計算された紙厚と由来が表示されることを確認できる。

## テスト設計

`ADR 0284 I1: 用紙色の変更で分版を再利用する` は、モックまたは Wasm バックエンド上で `paperColorXyzD50` を変更したときに `separate` が再呼び出しされないことを確かめる。
`ADR 0284 I2: 明示の紙白 XYZ が確定 PNG に反映される` は、非中立の明示色を設定した確認描画の PNG バイト列を `shem_proof_render_paper_xyz` の直接出力と比較する。
`ADR 0284 I3, I4: 紙厚の優先順位と入力検証を確かめる` は、実測値、製品仕様値、かさ推定、仮のかさ、連量換算、および 0 以下や非有限値の拒否を単体テストで検査する。
A1 と A2 は実機で試料 PDF を開き、色の切り替えと紙厚表示のスクリーンショットまたは操作記録を残す。

## トレードオフ

`shem.wasm` の拡張関数を任意検出にすることで、古い `shem.wasm` を置いた環境でも既存の分版機能が壊れない。
その一方、明示色プレビューを使うには `shem ADR 0110` 以降の `shem.wasm` への更新が必要になる。

## 参考文献

- [ADR 0243: 本組プレビューで版と印刷条件を選ぶ](0243-soft-proof-controls.md)
- [shem ADR 0110: 用紙の色と紙厚をプレビューに反映する](https://github.com/tett23/shem/blob/0f9a8a61bea5c3c940f08f2c43fe3c48d12fb444/docs/adr/0110-preview-paper-color-and-thickness.md)
- [shem wasm/paper.ts](https://github.com/tett23/shem/blob/0f9a8a61bea5c3c940f08f2c43fe3c48d12fb444/wasm/paper.ts)
- [shem wasm/proof.ts](https://github.com/tett23/shem/blob/0f9a8a61bea5c3c940f08f2c43fe3c48d12fb444/wasm/proof.ts)
