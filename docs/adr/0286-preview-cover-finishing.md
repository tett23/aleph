# ADR 0286: 表紙とブックカバーの断裁と折り線と PP 加工を確認する

Status: accepted-pending

## 文脈

Golem は本体表紙および袖付きブックカバーの一ページ PDF とともに、断裁、パネル位置、用紙条件、および PP 加工種別を記録した `finishing.json` を出力する（Golem root ADR 0697）。
しかし、現在の Aleph は `shem render --box trim` しか呼び出せないため、塗り足し（`bleed`）との切り替え、断裁線や背と袖の折り線の確認、および外面の PP 加工（グロスまたはマット）の概算確認を行えない。
[shem ADR 0112](https://github.com/tett23/shem/blob/0f9a8a61bea5c3c940f08f2c43fe3c48d12fb444/docs/adr/0112-preview-golem-cover-finishing.md) は `shem cover-preview` コマンドを追加し、PDF と `finishing.json` を照合した上でガイドと PP 加工を重畳する機能を提供した。
本 ADR では、Aleph から `shem cover-preview` を安全に呼び出し、表紙とブックカバーの仕上がり確認を行えるようにする。

## 調査した事項

`shem` コミット `0f9a8a6` の [src/cli/cover_preview.rs](https://github.com/tett23/shem/blob/0f9a8a61bea5c3c940f08f2c43fe3c48d12fb444/src/cli/cover_preview.rs) は `shem cover-preview --finishing <finishing.json> [--box trim|bleed] [--dpi N] [--guides] [--pp] <input.pdf> <output.png>` を実装している。
同コマンドは入力 PDF の SHA-256 と `finishing.json` の `pdfSha256`、`TrimBox`、`BleedBox`、およびパネル配置（`front`, `spine`, `back`, `frontFlap`, `backFlap`）を検証し、不整合があれば `finishing.json: <項目パス>: <理由>` を標準エラーへ出して非ゼロ終了する。
また、`template` が真の場合は標準エラーに設計用テンプレートである旨の案内を出力し、PDF 内の絵柄はそのまま保持する。

一方、Aleph コミット `606d7c2` の [src-tauri/src/guard.rs](https://github.com/tett23/aleph/blob/606d7c24a645c14877e142e08a773456b1757362/src-tauri/src/guard.rs#L274-L314) にある `shape` 関数は、`("shem", "render")` だけを許可し、オプションも `--dpi` と `--box trim` に限定している。
同ファイルの `Takes` 列挙型は `Nothing`、`OneOf`、`Dpi` だけを持ち、オプション値としてファイルパスを検査するバリアントを持たない。

## 実装すること

### コマンドガードの拡張

`src-tauri/src/guard.rs` の `Takes` に `Path(Access)` を追加し、`--finishing` の引数値を既存の到達範囲検査（`Access::Read`）で検証できるようにする。
`shape` 関数に `("shem", "cover-preview")` を追加し、許可するオプションを `--finishing`（`Takes::Path(Access::Read)`）、`--box`（`trim` または `bleed`）、`--dpi`（既存の 36 から 1200 の整数検証）、`--guides`（`Takes::Nothing`）、および `--pp`（`Takes::Nothing`）とする。
位置引数は入力 PDF（`Positional::Path(Access::Read)`）と出力 PNG（`Positional::Path(Access::Write)`）の二つに限定する。

### 表紙とブックカバーのプレビュー制御

表紙またはブックカバーの一ページ PDF に同じ出力ディレクトリの `finishing.json` が付随する場合、プレビューのツールバーに加工確認の操作を表示する。
操作では、表示範囲（仕上がり `trim` と塗り足し `bleed`）、ガイド表示（`--guides` による断裁線と背と袖と表裏の折り線）、および PP 加工表示（`--pp` によるグロスまたはマットの概算光沢）を独立して切り替えられるようにする。

`finishing.json` の種別（本体表紙 `cover` またはブックカバー `jacket`）、背幅と算出モード（明示または自動）、本文と表紙の用紙情報、および PP 加工種別（`none`、`pp-gloss`、`pp-matte`）を状態欄に表示する。
`template` が真の場合は設計用テンプレートである旨の案内を表示し、絵柄はそのまま描画する。

### エラー処理と未対応版の案内

`shem cover-preview` が `finishing.json: ...` の検証エラーで非ゼロ終了した場合は、その診断をそのままプレビューに表示し、古い画像を上書きまたは誤認しない。
使用中の `shem` バイナリが `cover-preview` に対応していない場合は、`shem ADR 0112` に対応した `shem` が必要である旨を案内し、通常の `shem render` による表示へ切り替えられるようにする。
ボックス、ガイド、および PP 加工の切り替えによって元の PDF、`finishing.json`、および分版や RIP 出力は変更しない。

## 実装しないこと

`finishing.json` の生成や編集、Aleph 側での背幅と袖幅の再計算、PP 用の特色や製版 TIFF の作成、および印刷所の仕上がり適合判定は行わない。

## 型とデータ構造

`finishing.json` の読み取りに用いる形式は [shem ADR 0112](https://github.com/tett23/shem/blob/0f9a8a61bea5c3c940f08f2c43fe3c48d12fb444/docs/adr/0112-preview-golem-cover-finishing.md) の `FinishingV1` と一致させる。

```text
FinishingV1 = {
  version: 1,
  pdfSha256: LowercaseHex64,
  page: 1,
  kind: "cover" | "jacket",
  trimBox: PdfRect,
  bleedBox: PdfRect,
  panels: List<{ kind: "front" | "spine" | "back" | "frontFlap" | "backFlap", box: PdfRect }>,
  paper: { body: FinishingPaper, output: FinishingPaper },
  spine: { widthMm: number, mode: "explicit" }
       | { widthMm: number, mode: "automatic", bodyPages: number, adjustmentMm: number },
  finish: "none" | "pp-gloss" | "pp-matte",
  template: boolean,
}
```

## CLI の呼び出しとヘルプ

Aleph の Rust 側が `guard.rs` を通じて呼び出す `shem cover-preview` の構文は次のとおりである。

```text
shem cover-preview --finishing <finishing.json> [--box trim|bleed]
                   [--dpi <N>] [--guides] [--pp] <input.pdf> <output.png>
```

既定の描画ボックスは `trim` とし、`--guides` と `--pp` は UI のトグル状態に応じて付与する。

## 不変条件

- I1: `guard.rs` は `shem cover-preview` に対して許可されたオプション（`--finishing` 読み取りパス、`--box trim|bleed`、`--dpi` 36 から 1200、`--guides`、`--pp`）と入出力パス以外の引数を受け付けない。
- I2: `finishing.json` のハッシュ不一致、ボックス不整合、または未知の加工種別で `shem cover-preview` が非ゼロ終了した場合、エラー診断を表示してプレビュー画像を生成しない。
- I3: 表示範囲、ガイド、および PP 加工を切り替えても、入力 PDF と `finishing.json` のバイト列は変わらない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `shem cover-preview --finishing out/finishing.json --box bleed --dpi 150 --guides --pp in.pdf out.png` | `guard.rs` が許可する | I1 |
| `shem cover-preview --finishing /etc/passwd in.pdf out.png` または未知の `--format` | `guard.rs` が拒否する | I1 |
| `pdfSha256` が一致しない `finishing.json` | 診断を表示し、出力画像を更新しない | I2 |
| `trim` と `bleed`、ガイド、PP を交互に切り替える | 入力 PDF と `finishing.json` の SHA-256 が一致する | I3 |

## 受けいれ条件

- A1: 本体表紙と左右綴じのブックカバーの `finishing.json` 付き出力を開き、仕上がりと塗り足し、断裁と折り線ガイド、および PP グロスとマットの切り替えを確認できる。
- A2: `template: true` の出力で設計用テンプレートの案内が表示され、ハッシュ不一致の `finishing.json` では診断が表示されることを確認できる。

## テスト設計

`adr0286_i1_guard_allows_cover_preview_and_rejects_extras` は `src-tauri/src/guard.rs` の単体テストとして、許可される `cover-preview` 引数列、範囲外 DPI、到達範囲外の `--finishing` パス、および未知フラグの拒否を検証する。
`ADR 0286 I2, I3: finishing の検証失敗表示と非破壊を切り替える` は、異常時のエラー表示と、トグル切り替え前後での入力 PDF と `finishing.json` のハッシュ一致を確かめる。
A1 と A2 は Golem が出力した共同見本を用い、実機で操作と表示を確認する。

## トレードオフ

`shem cover-preview` を CLI 経由で呼び出すことで、PDF 座標と `geometry-v1` の照合および PP 反射計算を Aleph 側に重複実装せずに済む。
その一方、`cover-preview` 未対応の古い `shem` バイナリでは通常の `shem render` へフォールバックする必要がある。

## 参考文献

- [ADR 0203: 外部ツールの引数を制限する](0203-check-every-argument-of-golem-and-shem.md)
- [shem ADR 0112: Golem の表紙とブックカバーの断裁・PP 加工を確認する](https://github.com/tett23/shem/blob/0f9a8a61bea5c3c940f08f2c43fe3c48d12fb444/docs/adr/0112-preview-golem-cover-finishing.md)
- [shem src/cli/cover_preview.rs](https://github.com/tett23/shem/blob/0f9a8a61bea5c3c940f08f2c43fe3c48d12fb444/src/cli/cover_preview.rs)
- [src-tauri/src/guard.rs](../../src-tauri/src/guard.rs)
