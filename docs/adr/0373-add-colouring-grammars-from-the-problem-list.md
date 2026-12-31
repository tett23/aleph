# ADR 0373: 色分けの無い言語の文法を、問題の一覧から本に足す

Status: accepted-pending

## 文脈

Golem は、使う人の少ない言語の色分けの文法（`.hpeg`）を実行ファイルに同梱しない。
使う人は、文法のファイルをプロジェクトに置き、`style.toml` の `[code.grammars]` に書いて足す（[tett23/golem ADR 0873](https://github.com/tett23/golem/blob/main/docs/adr/0873-read-colouring-grammars-at-run-time.md)）。
文法は、Golem のリリースのアーカイブの `share/golem/grammars/` で配る提案である（[tett23/golem ADR 0887](https://github.com/tett23/golem/blob/main/docs/adr/0887-share-colouring-grammars-in-extensions.md)）。

しかし、Aleph の利用者は、Golem のアーカイブを直接は扱わない。
メンテナーは、配る文法を Aleph から使えるようにする方針を示した。
この ADR は、その文法を Aleph に同梱し、本に写す操作を決める。

## 調査した事項

`a417c645` のソースと仕様書で確かめた。

- `scripts/bundle-tools.sh` は、Golem のアーカイブを `tools.versions` の SHA-256 と照らし、実行ファイルとライセンスだけを取り出す（[bundle-tools.sh](https://github.com/tett23/aleph/blob/a417c645/scripts/bundle-tools.sh#L110-L148)）。
- 同梱の Golem は v0.1.0-rc4 で、`[code.grammars]` にも文法の配布にも対応していない。
- 画面の通信は CSP で IPC に限り、画面からのファイルの読み書きは、ワークスペース、共有ライブラリ、一時のディレクトリの下に限る（[ADR 0042](0042-ipc-trust-boundary.md)、[ADR 0208](0208-close-html-injection-gaps-from-the-2026-12-07-audit.md)）。
- 問題の一覧には、不足するフォントを写すボタンの前例がある（[ADR 0315](0315-copy-missing-fonts-from-diagnostics.md)）。
- ライブラリからのコピーは、Rust が計画を作り、確認の後に中身が変わっていれば適用をやめる（[resource_library.rs](https://github.com/tett23/aleph/blob/a417c645/src-tauri/src/resource_library.rs#L877-L897)）。
- 色分けの無い言語の警告 G04109 は、コードブロックに書いた言語の名前を指す（[CodeLanguages.hs](https://github.com/tett23/golem/blob/b2d94205a/modules/golem-evaluate/src/Golem/Evaluate/CodeLanguages.hs#L24-L29)）。関数やフィルタが作ったブロックでは、そのブロックを指す。

## 実装すること

### 1. 同梱

`bundle-tools.sh` は、Golem のアーカイブの `share/golem/grammars/` を `src-tauri/resources/golem-grammars/` に写す。
SHA-256 の検査は Golem のアーカイブのもので足り、`tools.versions` に行は足さない。
実行ファイルと文法が同じアーカイブから来るので、二つの版は必ずそろう。

### 2. 問題の一覧のボタン

G04109 の行に「文法を本に足す」のボタンを出す。
出すのは、次のすべてを満たすときである。

- 警告の位置の文字列が、小文字にすると、同梱した文法のファイルの名前（拡張子を除く）と一致する。
- 使っている Golem が、同梱したものである。設定で別の Golem を選んでいると、文法を読める保証が無いからである。

押すと、写すファイルと `style.toml` に足す行を見せ、「足す」で適用する。

### 3. 適用

Rust は、言語の名前とプロジェクトだけを画面から受け取り、写す元は同梱のフォルダから自分で決める。
適用では、次のものを一つのまとまりとして書く。

- `grammars/<名前>.hpeg`
- `grammars/LICENSE-golem`（Golem の MIT License の文）
- `style.toml` の `[code.grammars]` の `<名前> = "grammars/<名前>.hpeg"`。表が無ければ、ファイルの終わりに足す。

`style.toml` は、書く前に TOML として読み直す。
元の内容に一つのキーを足したものと等しくなければ何も書かず、足す行を示して手で書くよう案内する。
同じ名前で中身の違う文法のファイルがあれば、上書きせずに理由を示す。

適用の後は、本をもう一度検査する。

### 4. 後の版

本に写した文法は、Aleph を更新しても替えない。
同じ本の色を保つためである。
新しい Golem で読めなくなったときは、Golem のエラーが問題の一覧に出る。
利用者は、そのファイルを消してから、ボタンで写し直す。

このため、G04109 に加えて、`[code.grammars]` が指すファイルが無いエラーの行にも、2 節と同じ条件でボタンを出す。
このとき言語の名前は `style.toml` のキーから取り、キーがあれば足さない。

## 実装しないこと

- 文法をネットワークから取得しない。CSP と権限は変えない。
- 本の外の文法を参照しない。
- ライブラリに文法の種類を足さない。自分で書いた文法は、ファイルとして本に置き、`style.toml` に書く。
- 文法を編集する画面は作らない。

## 不変条件

- I1: 適用が成功すると、3 節の三つのほかのファイルは変わらず、`style.toml` は `[code.grammars]` のキーが高々一つ増えるだけである。
- I2: 適用しないか失敗したとき、プロジェクトのどのファイルも変わらない。
- I3: ボタンは、同梱した文法がある言語で、同梱の Golem を使うときにだけ出る。
- I4: 写した文法は、同梱した文法とバイト単位で同じである。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `[code.grammars]` の無い `style.toml` | 表と一行を足す | I1, I4 |
| 表に別の言語がある | 一行だけを足す | I1 |
| `code = { … }` と一行で書いた `style.toml` | 書かずに、足す行を示す | I2 |
| 中身の違う同じ名前の文法がある | 書かずに理由を示す | I2 |
| 確認の間に `style.toml` が変わる | 書かずに理由を示す | I2 |
| `../x` のような言語の名前 | ボタンを出さず、Rust も拒む | I2, I3 |
| 同梱に無い言語、別の Golem | ボタンを出さない | I3 |

## 受けいれ条件

- A1: 同梱の文法がある言語のコードを書き、ボタンから足すと、警告が消え、プレビューのコードに色が付く。

## テスト設計

I1、I2、I4 は Rust の一時ディレクトリのテストで、I3 は画面の側の単体テストで、表の行ごとに確かめる。
A1 は、対応した Golem を同梱した試験用のアプリで、メンテナーが手で確かめる。

## トレードオフ

- 対応した Golem を `tools.versions` に入れるまで、この機能は使えない。実装は Golem を上げる変更と一緒に入れる。
- 文法だけの直しも、Golem と Aleph の次のリリースまで届かない。
- `style.toml` は手で書いてもらう案もある。操作は減るが、ファイルを写しただけで一行を書き忘れると、色が付かない理由が分かりにくい。

## 参考文献

- [ADR 0042: IPC の信頼の境界と CSP](0042-ipc-trust-boundary.md)
- [ADR 0206: 同梱する golem、shem、ktav、Sofel を SHA-256 で固定する](0206-pin-bundled-tools-by-sha256.md)
- [ADR 0315: 不足フォントの診断行と通知から共有ライブラリを操作できるようにする](0315-copy-missing-fonts-from-diagnostics.md)
- [tett23/golem ADR 0873](https://github.com/tett23/golem/blob/main/docs/adr/0873-read-colouring-grammars-at-run-time.md)
- [tett23/golem ADR 0887](https://github.com/tett23/golem/blob/main/docs/adr/0887-share-colouring-grammars-in-extensions.md)
