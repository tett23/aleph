# ADR 0295: ktav の仮想合成フォントと可変フォント軸対応に追従する

Status: accepted-pending

## 文脈

`tett23/ktav` は HEAD（`fd12d66`、`v1.0.0-rc8-157-gfd12d66`）において、仮想合成フォントの出力と実体と仮想の判定を定める [tett23/ktav ADR 0080](https://github.com/tett23/ktav/blob/fd12d66/docs/adr/0080-virtual-composite-fonts.md) および可変フォントの静的インスタンス化を含む [tett23/ktav ADR 0077](https://github.com/tett23/ktav/blob/fd12d66/docs/adr/0077-advanced-composition-and-batch-font-editing.md) を採択して実装した。
Aleph には [ADR 0155](0155-compose-fonts-from-the-library.md) で定めた合成フォント作成機能があるが、現行実装は物理フォントファイルを生成する実体合成と静的な文字種別指定のみを前提としている。
そのため、`ktav` が新しく対応した仮想合成モードと可変フォントのデザイン軸座標指定を Aleph から利用できない。
本 ADR は、`ktav` の仮想合成フォントおよび合成レシピの可変軸対応に追従する仕様を定める。

なお、Aleph の [tools.versions](../../tools.versions#L12) は現時点で `ktav v1.0.0-rc7` を参照しており、[ADR 0077](0077-hand-sidebar-files-outside.md) と [ADR 0080](0080-skip-app-checks-for-docs-only-changes.md) を含む `ktav` の次期リリースはまだ公開されていない。
そのため、本 ADR の実装と検証はモックおよびローカルの `ktav` HEAD バイナリを用いて行い、`tools.versions` の更新は次期リリース公開後に別変更として実施する前提を置く。

## 調査した事項

`ktav` HEAD（`fd12d66`）の実装を確認した結果、合成と検査のコマンドおよびデータ構造は次のとおり拡張されている。

- **`ktav compose` の仮想合成モード**: [src/bin/ktav.rs](https://github.com/tett23/ktav/blob/fd12d66/src/bin/ktav.rs#L870-L898) は `--virtual` フラグを受け取り、`ComposeResult`（[src/compose_ttf.rs](https://github.com/tett23/ktav/blob/fd12d66/src/compose_ttf.rs#L328-L339)）を JSON 出力する。仮想モードでは物理フォントファイル（`font.ttf` または `font.otf`）を生成せず、`kind` が `"virtual"`、`font` が `None`、`virtual_config` に `virtual-composite.toml` のパス、`composition` に `composition.json` のパスが入る。
- **仮想合成時のライセンス要件**: `ktav` [ADR 0080](0080-skip-app-checks-for-docs-only-changes.md) により、仮想モードでは改変禁止（`ND`）ライセンス、macOS 同梱システムフォント、異なるライセンス間の混在、および Reserved Font Name 制約が許容される。また、出力先の `notices/` には公開ライセンス文書のみが置かれ、添付文書が不要な構成では 0 件になり得る。
- **実体と仮想の判定 API**: [src/probe.rs](https://github.com/tett23/ktav/blob/fd12d66/src/probe.rs#L494-L500) の `CompositeInspection` と [src/bin/ktav.rs](https://github.com/tett23/ktav/blob/fd12d66/src/bin/ktav.rs#L1095-L1121) の `ktav font inspect --file` は、ディレクトリ、`composition.json`、および `virtual-composite.toml` を対象として `kind`（`"materialized"` または `"virtual"`）を判定する。
- **合成レシピの可変軸指定**: `ktav` [ADR 0077](0077-hand-sidebar-files-outside.md) により、`Adjustment` に `axes: BTreeMap<String, f64>` が追加され、合成の入口で可変フォントを静的インスタンス化できるようになった。

一方、Aleph の現行実装を確認した結果、次の箇所が未対応であることを確かめた。

- **バックエンドのレシピ型**: [src-tauri/src/ktav_compose.rs](../../src-tauri/src/ktav_compose.rs#L19-L35) の `Adjustment` には `#[serde(deny_unknown_fields)]` が付いており、`axes` フィールドを持たない。
- **バックエンドの出力検証**: [src-tauri/src/ktav_compose.rs](../../src-tauri/src/ktav_compose.rs#L167-L273) の `output` 関数は、`result["font"]` の存在、出力ディレクトリ内の `font.ttf` または `font.otf` の存在、および `notices/` 内に 1 件以上のファイルが存在することを必須としている。
- **レシピ再読込のパス判定**: [src-tauri/src/ktav_compose.rs](../../src-tauri/src/ktav_compose.rs#L498-L518) の `inspect_recipe` は `fonts/composites/<family>/font.ttf` または `font.otf` のみを合成フォントの起点として受け付ける。
- **フロントエンドの合成フォームとコマンド戻り値**: [app/library-ktav-compose.ts](../../app/library-ktav-compose.ts#L17-L118) の `Adjustment` 型とフォーム UI には `axes` 指定、仮想合成モード切り替え、およびシステムフォント検索元（`"system"`）が存在しない。さらに [app/library-view.ts](../../app/library-view.ts#L256) と [src-tauri/src/lib.rs](../../src-tauri/src/lib.rs) の `library_ktav_compose` は `{ font: string }` のみを返している。

## 実装すること

### 1. 合成レシピの `axes` 対応

[src-tauri/src/ktav_compose.rs](../../src-tauri/src/ktav_compose.rs) の `Adjustment` および [app/library-ktav-compose.ts](../../app/library-ktav-compose.ts) の `Adjustment` 型に、省略可能な可変フォント軸マップ `axes`（キーが 4 文字の軸タグ、値が数値）を追加する。
バックエンドの `validate_adjustment` では、軸タグが空でないことと、各軸座標が有限数値であることを検証し、軸範囲と未知タグの最終検証は `ktav` 側へ委ねる。

フロントエンドの合成フォームでは、各文字種の行に任意の軸座標（例: `wght=600`）を入力または指定できる補助欄を設け、未入力時は `axes` を省略して既存レシピ形式との後方互換を保つ。

### 2. 仮想合成フォント（`--virtual`）への対応

`library_ktav_compose` コマンドおよび [src-tauri/src/ktav_compose.rs](../../src-tauri/src/ktav_compose.rs) の `compose` に、出力モード（実体合成または仮想合成）を受け取る引数を追加する。
実体合成時は従来どおり `ktav compose <RECIPE> --to <DIR>` を実行し、仮想合成時は `--virtual` フラグを付けて実行する。

仮想合成時の `output` 検証では、次の規則で成果物を確かめる。

- `result["kind"]` が `"virtual"` であることを確認し、`result["virtual_config"]` が作業ディレクトリ直下の `virtual-composite.toml` を指す通常ファイルであることを確かめる。
- `result["composition"]` が作業ディレクトリ直下の `composition.json` を指し、保存された `recipe` が入力レシピと一致することを確かめる。
- 仮想合成時は `font.ttf` および `font.otf` が生成されていないことを確認し、`notices/` ディレクトリが存在する場合は中の全項目が通常ファイルであることを確かめる（`notices` が 0 件のライセンス構成も許容する）。

フロントエンドの合成フォーム（[app/library-ktav-compose.ts](../../app/library-ktav-compose.ts)）には「仮想合成として作成」の選択を追加する。
仮想合成を選んだ場合は、検索元の選択肢に「システムフォント（`"system"`）」を加え、システムフォントや改変禁止フォントを仮想合成の構成要素として選べるようにする。
`library_ktav_compose` の戻り値は実体パスまたは仮想設定ファイルパスと種別（`kind`）を返し、[app/library-view.ts](../../app/library-view.ts) で共有アセット一覧へ反映する。

### 3. 共有ライブラリ内の実体と仮想の識別および古い `ktav` への案内

[src-tauri/src/ktav_compose.rs](../../src-tauri/src/ktav_compose.rs) の `inspect_recipe` が、`fonts/composites/<family>/virtual-composite.toml` を渡された場合にも仮想合成フォントとして認識し、対応する `composition.json` からレシピを読み取れるようにする。
あわせて、仮想合成や `axes` を解釈できない古い `ktav`（`v1.0.0-rc7` 等）を実行して `ktav` が未対応のフラグやフィールドを拒否した場合は、設定の「Golem と shem と ktav と Sofel」から新しい版の `ktav` を選ぶよう案内するメッセージを返す。

## 実装しないこと

- Aleph 側での `virtual-composite.toml` の独自組版解釈や、Golem 側の仮想合成フォント描画実装。
- 本 ADR 時点での [tools.versions](../../tools.versions) のタグ更新と配布アーカイブ差し替え。
- 仮想合成フォントから実体合成フォントへの自動変換フォールバック。

## 型とデータ構造

[src-tauri/src/ktav_compose.rs](../../src-tauri/src/ktav_compose.rs) と [app/library-ktav-compose.ts](../../app/library-ktav-compose.ts) の主要な型を次のとおり拡張する。

```rust
// src-tauri/src/ktav_compose.rs
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum CompositeKind {
    #[default]
    Materialized,
    Virtual,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case", deny_unknown_fields)]
pub(super) struct Adjustment {
    pub font: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub characters: Option<String>,
    #[serde(default = "hundred")]
    pub size: f64,
    #[serde(default)]
    pub baseline: f64,
    #[serde(default = "hundred")]
    pub vertical_scale: f64,
    #[serde(default = "hundred")]
    pub horizontal_scale: f64,
    #[serde(default)]
    pub scale_from_center: bool,
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub axes: std::collections::BTreeMap<String, f64>,
}

#[derive(Clone, Debug, Serialize)]
pub(super) struct ComposeOutcome {
    pub kind: CompositeKind,
    pub path: PathBuf,
}
```

```typescript
// app/library-ktav-compose.ts
export type CompositeKind = "materialized" | "virtual";

type Adjustment = {
  font: string;
  size: number;
  baseline: number;
  "vertical-scale": number;
  "horizontal-scale": number;
  "scale-from-center": boolean;
  axes?: Record<string, number>;
};
```

## 不変条件

- I1: `axes` を含まない従来レシピで実体合成を実行するとき、生成される TOML には `axes` キーが出力されず、従来の `ktav compose` 呼び出しと出力検証を維持する。
- I2: 仮想合成モードでは `ktav compose` に `--virtual` を渡し、出力先に物理フォントファイル（`font.ttf` または `font.otf`）が存在しないことと `virtual-composite.toml` および `composition.json` が作業ディレクトリ内に揃うことを検証する。
- I3: 仮想合成モードで `notices/` が空である場合（添付文書不要なライセンス構成）はエラーにせず、作業ディレクトリ外のパスが `virtual_config` または `composition` に含まれる場合は拒否して出力先へ移動しない。
- I4: `inspect_recipe` は `fonts/composites/<family>/font.ttf`、`font.otf`、および `virtual-composite.toml` のみを合成フォントとして受け入れ、それ以外のパスを拒否する。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `axes` なしの従来レシピで実体合成 | TOML に `axes` を含めず `font.ttf` 等を検証して成功 | I1 |
| 仮想合成モードで `virtual-composite.toml` と空 `notices/` が返る | 物理フォントなし、`kind: "virtual"` として成功 | I2, I3 |
| 仮想合成結果の `virtual_config` が作業ディレクトリ外を指す | エラーを返し、共有ライブラリに出力先を作成しない | I3 |
| `fonts/composites/my-virtual/virtual-composite.toml` を `inspect_recipe` へ渡す | 対応する `composition.json` から `Recipe` を返す | I4 |
| `fonts/composites/my-virtual/other.toml` を `inspect_recipe` へ渡す | 合成フォントでないエラーを返す | I4 |

## 受けいれ条件

- A1: モックまたはローカル `ktav` HEAD バイナリを用い、可変フォント軸を指定した実体合成レシピと、システムフォントを含む仮想合成レシピの双方が Aleph の共有ライブラリに作成できる。
- A2: 作成された仮想合成フォントが共有ライブラリの合成フォントとして識別され、レシピの再読込および未対応 `ktav` 実行時の更新案内が動作する。

## テスト設計

- `src-tauri/src/ktav_compose.rs` に単体テスト `adr0295_i1_recipe_omits_empty_axes_and_serializes_given_axes` を追加し、`axes` のシリアライズ互換性を検証する。
- `src-tauri/src/ktav_compose.rs` に単体テスト `adr0295_i2_i3_virtual_compose_validates_config_and_allows_empty_notices` および `adr0295_i3_virtual_compose_rejects_outside_virtual_config` を追加し、仮想合成の出力検証と境界エラーを検証する。
- `src-tauri/src/ktav_compose.rs` に単体テスト `adr0295_i4_inspect_recipe_reads_virtual_composite_toml` を追加し、`virtual-composite.toml` からのレシピ読込と不正パス拒否を検証する。
- `app/library-ktav-compose.test.ts` に `buildRecipe` の `axes` 出力と仮想合成モード選択時の `"system"` 検索元許可を確かめる単体テストを追加する。

## トレードオフ

仮想合成フォントの作成結果で `notices/` の 0 件を許容すると、実体合成で必須としていたライセンス文書存在チェックが仮想モードでは緩くなる。
しかし、`CC0-1.0` のように `requires_notice` が偽となる構成フォントを仮想合成する仕様（`ktav` [ADR 0080](0080-skip-app-checks-for-docs-only-changes.md)）と整合させるには、`composition.json` の `notices` 記録が指すファイルがすべて実在することを確認しつつ 0 件を許す必要がある。

また、`tools.versions` を更新せずに追従実装を先行させるため、バンドル版の `ktav v1.0.0-rc7` 環境では仮想合成と `axes` 指定がエラーになる。
ただし、未対応エラー時に新しい版の `ktav` を案内する既存導線へ接続することで、次期リリース公開前後の双方で安全に運用できる。

## 参考文献

- [tett23/ktav ADR 0077: 合成と一括編集でクラスカーニング・縦組み・可変フォントに対応する](https://github.com/tett23/ktav/blob/fd12d66/docs/adr/0077-advanced-composition-and-batch-font-editing.md)
- [tett23/ktav ADR 0080: 仮想合成フォントの出力と実体・仮想の判定を導入する](https://github.com/tett23/ktav/blob/fd12d66/docs/adr/0080-virtual-composite-fonts.md)
- [ADR 0155: ktav の合成フォントを共有ライブラリから作成・管理する](0155-compose-fonts-from-the-library.md)
