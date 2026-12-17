# ADR 0296: ktav の一括編集版 2 と拡張ライセンス種別に追従する

Status: accepted-pending

## 文脈

`tett23/ktav` は HEAD（`fd12d66`、`v1.0.0-rc8-157-gfd12d66`）において、[tett23/ktav ADR 0077](https://github.com/tett23/ktav/blob/fd12d66/docs/adr/0077-advanced-composition-and-batch-font-editing.md) でフォント一括編集（`Batch`）の版 2 を導入し、[tett23/ktav ADR 0079](https://github.com/tett23/ktav/blob/fd12d66/docs/adr/0079-rational-attribute-based-license-assessment.md) でライセンス性質モデルと標準 SPDX ライセンス種別の拡張を導入した。
Aleph には [ADR 0251](0251-canvas-font-editor.md) の字形ブラウザ、[ADR 0269](0269-apply-font-editor-batches-through-ktav.md) の `font batch apply` 連携、および [ADR 0178](0178-check-font-licenses-and-digests-before-output.md) の出力用途ライセンス検査がある。
しかし、現行の Aleph は変更列のバージョンを `1` に固定して拒否しており、字形ブラウザとライセンス表示の型やテストも拡張された出力に対応していない。
本 ADR は、`ktav` の一括編集版 2 と拡張ライセンス種別に追従する仕様を定める。

なお、Aleph の [tools.versions](../../tools.versions#L12) は現時点で `ktav v1.0.0-rc7` を参照しており、[ADR 0077](0077-hand-sidebar-files-outside.md) と [ADR 0079](0079-read-titles-again-on-save.md) を含む `ktav` の次期リリースはまだ公開されていない。
そのため、本 ADR の実装と検証はモックおよびローカルの `ktav` HEAD バイナリを用いて行い、`tools.versions` の更新は次期リリース公開後に別変更として実施する前提を置く。

## 調査した事項

`ktav` HEAD（`fd12d66`）の実装を確認した結果、一括編集とライセンス表現は次のとおり変更されている。

- **`Batch` 版 2 と縦組みおよび可変軸操作**: [src/glyphs/batch.rs](https://github.com/tett23/ktav/blob/fd12d66/src/glyphs/batch.rs#L23-L69) は `Batch` に `version: 2` と省略可能な `axes: Option<BTreeMap<String, f64>>` を追加し、`Operation` に `SetVerticalAdvance`（JSON タグ `setVerticalAdvance`）と `SetVerticalPair`（JSON タグ `setVerticalPair`）を追加した。さらに `PairPosFormat2` と重なるペアへの `SetPair` と `SetVerticalPair` が許可される。
- **`FontView` の縦組みメトリクスと軸一覧**: [src/glyphs/edit/batch_view.rs](https://github.com/tett23/ktav/blob/fd12d66/src/glyphs/edit/batch_view.rs#L15-L46) の `FontView` には `axes: Vec<Axis>` と `names: Vec<NameView>` が含まれ、`GlyphView` に `vertical: Option<(u16, i16)>` が追加されている。また [src/compose_layout/batch.rs](https://github.com/tett23/ktav/blob/fd12d66/src/compose_layout/batch.rs#L12-L22) の `PairView` には `y_advance: i16` が追加されている。
- **拡張 `LicenseKind` と判定結果**: [src/model.rs](https://github.com/tett23/ktav/blob/fd12d66/src/model.rs#L71-L97) の `LicenseKind` に `CC-BY-4.0`、`CC-BY-ND-4.0`、`CC0-1.0`、`BSD-2-Clause`、`BSD-3-Clause`、`MPL-2.0`、`UFL-1.0` が追加された。また、改変禁止ライセンスは合成や編集では拒否される一方、埋め込みが許される場合は `PdfEmbed` で許可され、`CC0-1.0` 等では `HtmlBundle` でも `status: "none"`（添付文書不要）となる。

一方、Aleph の現行実装を確認した結果、次のギャップと既存構造を確かめた。

- **`apply_batch` の版 1 固定**: [src-tauri/src/ktav_library.rs](../../src-tauri/src/ktav_library.rs#L823-L841) の `version_one` は `batch["version"] == 1` のみを許可しており、`version: 2` の変更列を内部エラー `"版 1 でない変更列を保存しようとしました"` で拒否する。
- **字形ブラウザの型定義不足**: [app/font-glyph-model.ts](../../app/font-glyph-model.ts#L18-L30) の `Glyph` には `vertical` がなく、`Pair` には `y_advance` がなく、`FontBatchView` には `axes` がない。
- **出力ライセンス検査と表示**: [src-tauri/src/font_output.rs](../../src-tauri/src/font_output.rs#L80) は `license_kind` を `Option<String>` として受け取り、[check_license](../../src-tauri/src/font_output.rs#L393-L441) は `status == "none"` かつ文書 0 件を許容している。また [app/library-ktav.ts](../../app/library-ktav.ts#L71-L72) の `ktavLicenseText` も `license_kind` 文字列をそのまま表示する。ただし、追加された 7 つの SPDX 識別子、`CC0-1.0` の添付文書不要判定、および改変禁止ライセンスが `PdfEmbed` で許可される経路を検証するテストが不足している。

## 実装すること

### 1. `apply_batch` の版 1 と版 2 の両対応

[src-tauri/src/ktav_library.rs](../../src-tauri/src/ktav_library.rs) の `version_one` 検査を `supported_batch` へ置き換え、`version` が `1` または `2` の変更列を受け入れる。
`version` が `1` のときは、従来どおり `sha256` が文字列、`face` が非負整数、`edits` が配列であることを確かめた上で、`axes` を含まないことを要求する。
`version` が `2` のときは、`axes` が省略されているかまたは有限数値を持つ文字列マップであることを確かめ、各操作の最終検証（`setVerticalAdvance` や `setVerticalPair` の妥当性、および操作番号付きエラー）は `ktav font batch apply` に委ねる。

### 2. 字形ブラウザモデルの縦組みと可変軸の拡張

[app/font-glyph-model.ts](../../app/font-glyph-model.ts) の `Glyph` 型に `vertical?: [number, number] | null`、`Pair` 型に `y_advance?: number`、`FontBatchView` 型に `axes?: { tag: string; min: number; default: number; max: number }[]` と `names?: { id: number; platform: number; encoding: number; language: number; text: string }[]` を追加する。
[app/font-glyph-model.ts](../../app/font-glyph-model.ts) の `glyphProperties` および [app/font-batch-inspect.ts](../../app/font-batch-inspect.ts) のプロパティ表示では、`glyph.vertical` が存在するときに垂直送りと上側サイドベアリングを表示できるようにする。

### 3. 拡張ライセンス種別の検証と表示の保証

[src-tauri/src/font_output/tests.rs](../../src-tauri/src/font_output/tests.rs) および [app/library-ktav.test.ts](../../app/library-ktav.test.ts) に、`CC-BY-4.0`、`CC-BY-ND-4.0`、`CC0-1.0`、`BSD-2-Clause`、`BSD-3-Clause`、`MPL-2.0`、`UFL-1.0` を含むテストを追加する。
具体的には、`CC0-1.0` が `HtmlBundle` 用途で `status: "none"` かつ添付文書 0 件として許可されること、`CC-BY-ND-4.0` が `PdfEmbed` 用途で許可されること、および `ktavLicenseText` がこれら SPDX 識別子を欠落なく表示することを確かめる。

## 実装しないこと

- 字形ブラウザでの縦組みメトリクス編集 UI や、`Batch` 版 2 の変更列を生成する対話エディタの新設。
- Linux の `/usr/share/doc/*/copyright`（DEP-5）の Aleph 側での直接パースや独自ライセンス判定ロジックの実装。
- 本 ADR 時点での [tools.versions](../../tools.versions) のタグ更新。

## 型とデータ構造

[app/font-glyph-model.ts](../../app/font-glyph-model.ts) の型定義を次のとおり拡張する。
既存の `FontBatchView` 互換を保つため、新規フィールドは省略可能とする。

```typescript
// app/font-glyph-model.ts
export type InspectAxis = {tag: string; min: number; default: number; max: number};
export type NameView = {id: number; platform: number; encoding: number; language: number; text: string};
export type Glyph = {
  id: number;
  name: string | null;
  advance: number;
  left_side_bearing: number;
  vertical?: [number, number] | null;
  outline: Outline;
};
export type Pair = {
  left: number;
  right: number;
  x_advance: number;
  y_advance?: number;
  lookup: number;
  subtable: number;
  features: string[];
};
export type FontBatchView = {
  sha256: string;
  face: number;
  units_per_em: number;
  names?: NameView[];
  characters: Record<string, number>;
  glyphs: Glyph[];
  axes?: InspectAxis[];
  pairs: Pair[];
  conditional_pairs: {kind: "class" | "context" | "featureVariation"}[];
  positioning_unavailable: string | null;
};
```

## 不変条件

- I1: `apply_batch` は `version: 1`（`axes` なし）および `version: 2`（`axes` 任意）の変更列を受け入れて `ktav font batch apply` へ渡し、`version` が `1` と `2` 以外の変更列および `version: 1` に `axes` を含む変更列は `ktav` を起動せず拒否する。
- I2: `ktav font batch apply` が `Operation N:` の形式で版 2 操作を拒否した場合、`batch_failure` は操作番号 `N` を含む利用案内メッセージを返す。
- I3: `glyphProperties` は `glyph.vertical` が存在する字形では垂直送りと上側サイドベアリングを含め、`glyph.vertical` が `null` または未定義の字形では従来どおり横組み項目のみを返す。
- I4: `font_output` のライセンス検査と `ktavLicenseText` は、`ktav` が返す標準 SPDX ライセンス（`CC-BY-4.0`、`CC-BY-ND-4.0`、`CC0-1.0`、`BSD-2-Clause`、`BSD-3-Clause`、`MPL-2.0`、`UFL-1.0`）を改変せず扱い、`status: "none"` かつ文書 0 件の許可結果をそのまま通過させる。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `version: 1` に `axes: { wght: 500 }` を含める | `ktav` を起動せず拒否する | I1 |
| `version: 2` に `axes: { wght: 500 }` と `setVerticalAdvance` を含める | 検証を通過し `ktav font batch apply` を実行する | I1 |
| `version: 3` の変更列を `apply_batch` へ渡す | `ktav` を起動せず拒否する | I1 |
| `ktav` が `Operation 2: ...` で失敗を返す | 操作番号 `2` を含む案内メッセージを返す | I2 |
| `vertical: [1000, 120]` を持つ `Glyph` の `glyphProperties` | 垂直送り `1000` と TSB `120` の項目を含む | I3 |
| `CC0-1.0` かつ `status: "none"` かつ文書 0 件の `license check` 結果 | `check_license` が許可し、`ktavLicenseText` が `"CC0-1.0"` を返す | I4 |

## 受けいれ条件

- A1: `Batch` 版 2（縦組み操作と可変軸指定を含む）をモックまたはローカル `ktav` HEAD バイナリへ渡して `apply_batch` が完了し、`FontBatchView` の縦組みメトリクスが字形ブラウザで参照できる。
- A2: `CC0-1.0` や `CC-BY-ND-4.0` を含む拡張 SPDX ライセンスについて、出力用途判定とライブラリ一覧表示のテストがすべて通過する。

## テスト設計

- `src-tauri/src/ktav_library.rs` に単体テスト `adr0296_i1_i2_apply_batch_accepts_v2_and_rejects_v1_with_axes` を追加し、`version: 2` の受入、`version: 1` + `axes` の拒否、`version: 3` の拒否、および `Operation N:` エラー文言の整形を検証する。
- `app/font-glyph-model.test.ts` に単体テスト `ADR 0296 I3: glyphProperties includes vertical metrics when present` を追加し、`vertical` の有無によるプロパティ表示を検証する。
- `src-tauri/src/font_output/tests.rs` に単体テスト `adr0296_i4_spdx_licenses_and_document_free_cc0_pass` を追加し、`CC0-1.0` の `HtmlBundle` 文書不要許可と `CC-BY-ND-4.0` の `PdfEmbed` 許可を検証する。
- `app/library-ktav.test.ts` に `ADR 0296 I4: ktavLicenseText displays extended SPDX identifiers` を追加し、7 つの追加 SPDX 識別子の表示を検証する。

## トレードオフ

`apply_batch` で `version: 2` の個々の操作構造（`setVerticalAdvance` 等）を Aleph 側で厳密にスキーマ検証せず `ktav` へ委ねる設計は、今後の操作追加に対する追従コストを下げる。
一方で、`version: 1` への `axes` 混入や未知バージョンのような明らかな形式違反だけは `ktav` 起動前に防ぐことで、不要なプロセス起動と一時ファイル作成を避けられる。

## 参考文献

- [tett23/ktav ADR 0077: 合成と一括編集でクラスカーニング・縦組み・可変フォントに対応する](https://github.com/tett23/ktav/blob/fd12d66/docs/adr/0077-advanced-composition-and-batch-font-editing.md)
- [tett23/ktav ADR 0079: ライセンス性質モデルに基づく合理的で網羅的なライセンス判定を導入する](https://github.com/tett23/ktav/blob/fd12d66/docs/adr/0079-rational-attribute-based-license-assessment.md)
- [ADR 0178: ktav で出力フォントの用途ごとの許諾を確かめる](0178-check-font-licenses-and-digests-before-output.md)
- [ADR 0251: 読み取り専用の字形ブラウザを追加する](0251-canvas-font-editor.md)
- [ADR 0269: font batch apply で試した変更列を保存する](0269-apply-font-editor-batches-through-ktav.md)
