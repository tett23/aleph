# ADR 0206: 同梱する golem、shem、ktav、Sofel を SHA-256 で固定する

Status: accepted-pending

## 文脈

Aleph の配布物は、golem、shem、ktav、Sofel の実行ファイルを同梱する。
配布物を作るスクリプト `scripts/bundle-tools.sh` は、それぞれのリリースから配布物を取り、同じリリースにある照合のファイル (`SHA256SUMS` か `<archive>.sha256`) と照らしてから入れる。
この照合は、[ADR 0008](0008-golem-and-shem-binaries.md)、[ADR 0154](0154-manage-shared-fonts-with-ktav.md)、[ADR 0157](0157-bundle-ktav-for-macos.md)、[ADR 0160](0160-manage-and-bundle-sofel.md) が決めた。

2026-12-08 のセキュリティの監査 ([docs/audits/2026-12-08-security-audit.md](../audits/2026-12-08-security-audit.md) の指摘 5) は、この照合が転送の壊れしか防がないと指摘した。
照合のファイルを配布物と同じリリースから取るので、リリースの配布物と照合のファイルが一緒に差し替えられると、スクリプトは差し替えを見つけられない。
タグを別のコミットへ付け替えたときも同じである。
一方、同じ `tools.versions` の llama.cpp とアシスタントの既定のモデルは、リポジトリに書いた SHA-256 と照らしている。

この ADR は、四つの道具の配布物の SHA-256 を `tools.versions` に書き、スクリプトがその値と照らすようにする。

## 調査した事項

確かめたのは、コミット [626bca1](https://github.com/tett23/aleph/tree/626bca1) の `tools.versions` と `scripts/bundle-tools.sh` である。

- `tools.versions` の四つの道具の行は、名前、タグ、配布物の名前の三つの欄だけを持つ ([tools.versions:6-10](https://github.com/tett23/aleph/blob/626bca1/tools.versions#L6-L10))。
  例は `golem v0.1.0-rc4 golem-{tag}-aarch64-macos.tar.gz` である。
- llama.cpp の行は、タグ、配布物の名前、リポジトリ、SHA-256、写すファイルを持つ ([tools.versions:14](https://github.com/tett23/aleph/blob/626bca1/tools.versions#L14))。
  モデルの行は、ファイル、リポジトリ、リビジョン、SHA-256 を持つ ([tools.versions:19](https://github.com/tett23/aleph/blob/626bca1/tools.versions#L19))。
- スクリプトの行の振り分けは、名前とタグの後の欄が一つなら `released`、そのほかは `pinned` を呼ぶ ([scripts/bundle-tools.sh:266-274](https://github.com/tett23/aleph/blob/626bca1/scripts/bundle-tools.sh#L266-L274))。
- `released` は、配布物と照合のファイルを同じリリースの URL から取り、照合のファイルの値と配布物の SHA-256 が一致しなければ止まる ([scripts/bundle-tools.sh:99-111](https://github.com/tett23/aleph/blob/626bca1/scripts/bundle-tools.sh#L99-L111))。
  照合のファイルは、ktav では `<archive>.sha256`、そのほかでは `SHA256SUMS` である。
- 照合に失敗したときは、何も入れずに止まる。
  テスト `an archive that does not match stops the script and is not installed` と `a later archive that does not match leaves nothing installed, not even the earlier one` が確かめている ([scripts/bundle-tools.test.ts:198](https://github.com/tett23/aleph/blob/626bca1/scripts/bundle-tools.test.ts#L198)、[:213](https://github.com/tett23/aleph/blob/626bca1/scripts/bundle-tools.test.ts#L213))。
- `pinned` は、引数を五つ `shift` してから写すファイルを見る ([scripts/bundle-tools.sh:132-135](https://github.com/tett23/aleph/blob/626bca1/scripts/bundle-tools.sh#L132-L135))。
  欄の数が足りない行を `pinned` に渡すと、`shift` が失敗してスクリプトは終了コード 1 で止まる。
- `--ktav` と `--macos` のモードは、ktav と Sofel の行の欄の数がちょうど三つであることを求め、そうでなければ終了コード 64 で止まる ([scripts/bundle-tools.sh:79-90](https://github.com/tett23/aleph/blob/626bca1/scripts/bundle-tools.sh#L79-L90))。
  Tauri は macOS のパッケージを作る前に `sh scripts/bundle-tools.sh --macos` を動かす ([src-tauri/tauri.macos.conf.json:5](https://github.com/tett23/aleph/blob/626bca1/src-tauri/tauri.macos.conf.json#L5)、[ADR 0157](0157-bundle-ktav-for-macos.md))。
- 照合に成功した行は、`checked <名前> <タグ>` を出す ([scripts/bundle-tools.sh:122](https://github.com/tett23/aleph/blob/626bca1/scripts/bundle-tools.sh#L122))。
- 照合のしかたは、仕様書 ([docs/specifications.md:372](https://github.com/tett23/aleph/blob/626bca1/docs/specifications.md#L372)、[:374](https://github.com/tett23/aleph/blob/626bca1/docs/specifications.md#L374))、スクリプトの頭の注記 ([scripts/bundle-tools.sh:5-7](https://github.com/tett23/aleph/blob/626bca1/scripts/bundle-tools.sh#L5-L7))、`tools.versions` の注記 (`tools.versions:4-5`) にも書かれている。

## 実装すること

`tools.versions` の四つの道具の行に、配布物の SHA-256 の欄を足す。
行の形は、名前、タグ、配布物の名前、SHA-256 の四つの欄とする。

```
golem v0.1.0-rc4 golem-{tag}-aarch64-macos.tar.gz <64 桁の 16 進数>
```

`scripts/bundle-tools.sh` は、配布物を一つも取る前に、`golem`、`shem`、`ktav`、`sofel` の名前の行をすべて検査する。
欄がちょうど四つで、四つめが 64 桁の小文字の 16 進数でない行が一つでもあれば、使い方の誤りとして終了コード 64 で止まる。
`--ktav` と `--macos` のモードの欄の数の検査 (`NF != 3`) も、`NF != 4` に直す。

行の振り分けは、名前で決める。
四つの道具の名前の行は `released` に渡し、そのほかは、いまのとおり欄の数で `released` か `pinned` に渡す。

`released` は、配布物の SHA-256 を、`tools.versions` の値と照らす。
リリースの照合のファイルとの照合も、いまのとおり続ける。
どちらかが一致しなければ、何も入れずに止まる。
両方と一致した行は、`checked <名前> <タグ> against tools.versions` を出す。

道具の版を上げるときは、タグと SHA-256 を同じ変更で書き換える。
SHA-256 は、リリースの照合のファイルの値を写すのではなく、取った配布物から計算した値を書く。
このことを、`tools.versions` の頭の注記に書く。
同じ変更で、仕様書の照合の記述 ([docs/specifications.md:372](https://github.com/tett23/aleph/blob/626bca1/docs/specifications.md#L372)、`:374`) と、スクリプトの頭の注記と、`tools.versions` の注記を、二つの照合を行う形に直す。
[ADR 0157](0157-bundle-ktav-for-macos.md) の I1 と I2 のテスト ([scripts/bundle-tools.test.ts:111-196](https://github.com/tett23/aleph/blob/626bca1/scripts/bundle-tools.test.ts#L111-L196)) の `tools.versions` の行も、四つの欄に直す。

### 元の ADR の扱い

この ADR を採択するとき、[ADR 0008](0008-golem-and-shem-binaries.md)、[0154](0154-manage-shared-fonts-with-ktav.md)、[0157](0157-bundle-ktav-for-macos.md)、[0160](0160-manage-and-bundle-sofel.md) のステータスに、`{"part":"実装すること","by":["docs/adr/0206-pin-bundled-tools-by-sha256.md"],"kind":"supplement"}` を足す。

## 実装しないこと

- 配布物の署名 (Sigstore、minisign など) を確かめること。
  四つの道具の今の版のリリースは、署名のファイルを出していない。
  `gh release view <タグ> -R tett23/<名前> --json assets -q '.assets[].name'` で golem v0.1.0-rc4、shem v0.1.0-rc9、ktav v1.0.0-rc7、sofel v1.0.0-rc1 の配布物の名前を並べると、照合のファイル (`SHA256SUMS` か `.sha256`) のほかに `.sig`、`.minisig`、`.sigstore` などの署名のファイルは無かった (2026-12-08)。
- リリースの照合のファイルとの照合をやめること。
  照合を二つにしても、取るファイルが一つ増えるだけで、害は無い。
- llama.cpp とモデルの行の形を変えること。

## 不変条件

- I1: `tools.versions` の SHA-256 と一致しない配布物を取ったとき、スクリプトは何も入れずに止まる。リリースの照合のファイルがその配布物と一致していても止まる。
- I2: `tools.versions` の SHA-256 とリリースの照合のファイルの両方と一致する配布物は、いまのとおり入る。
- I3: 四つの道具の行に SHA-256 の欄が無いとき、または欄が 64 桁の小文字の 16 進数でないとき、スクリプトは配布物を一つも取らずに終了コード 64 で止まる。`--ktav` と `--macos` のモードでも同じである。
- I4: リポジトリの `tools.versions` の四つの道具の行は、どれも SHA-256 の欄を持つ。
- I5: リリースの照合のファイルと一致しない配布物を取ったとき、スクリプトは何も入れずに止まる。`tools.versions` の SHA-256 と一致していても止まる。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 配布物と照合のファイルを一緒に差し替えたリリース (どちらも互いに一致し、`tools.versions` と一致しない) | 止まり、何も入れない | I1 |
| `tools.versions` と一致し、照合のファイルとも一致する配布物 | 入り、`checked … against tools.versions` を出す | I2 |
| `tools.versions` と一致し、照合のファイルと一致しない配布物 | 止まり、何も入れない | I5 |
| SHA-256 の欄の無い golem の行 | 何も取らずに終了コード 64 | I3 |
| 二行めの shem の行だけ欄が無い | golem も取らずに終了コード 64 | I3 |
| 63 桁の SHA-256 の欄 | 終了コード 64 | I3 |
| 大文字を含む 64 桁の SHA-256 の欄 | 終了コード 64 | I3 |
| `--macos` で、SHA-256 の欄の無い ktav の行 | 終了コード 64 | I3 |
| `--macos` で、四つの欄の ktav と sofel の行 | 入る | I2 |
| リポジトリの `tools.versions` | 四つの行とも SHA-256 の欄を持つ | I4 |

## 受けいれ条件

- A1: macOS で `sh scripts/bundle-tools.sh` と `sh scripts/bundle-tools.sh --macos` を動かすと、道具がいまのとおり入り、四つの道具の行ごとに `checked <名前> <タグ> against tools.versions` を出す。

## テスト設計

`scripts/bundle-tools.test.ts` の、偽のリリースを使うテストに、境界の表の行ごとのテストを足す (I1、I2、I3、I5)。
I4 は、リポジトリの `tools.versions` を読み、四つの行の欄を確かめるテストで確かめる。
テストの名前は `ADR 0206 I1: …` の形にする。

A1 は手で確かめる。

1. macOS で `sh scripts/bundle-tools.sh` を動かし、golem、shem、ktav、sofel の行ごとに `checked <名前> <タグ> against tools.versions` が出て、`src-tauri/resources/` に四つの実行ファイルが入ることを確かめる (A1)。
2. `sh scripts/bundle-tools.sh --macos` を動かし、ktav と sofel の行に同じ出力があることを確かめる (A1)。

## トレードオフ

- 道具の版を上げるたびに、SHA-256 を書き写す手間が増える。
  しかし、llama.cpp とモデルの行はすでに同じ手間をかけており、手順は揃う。
- 照合のファイルと `tools.versions` の両方で照らすと、二つが食い違ったときにどちらが正しいかを書き手が調べる手間が出る。
  食い違いは差し替えの兆しなので、止まって調べるのが望ましい。

## 参考文献

- [docs/audits/2026-12-08-security-audit.md](../audits/2026-12-08-security-audit.md)
- [ADR 0008: Golem と shem の呼び出し](0008-golem-and-shem-binaries.md)
- [ADR 0154: 共有ライブラリのフォントを ktav で扱う](0154-manage-shared-fonts-with-ktav.md)
- [ADR 0157: macOS のパッケージ作成時に ktav を同梱する](0157-bundle-ktav-for-macos.md)
- [ADR 0160: Sofel を同梱して設定から管理する](0160-manage-and-bundle-sofel.md)
