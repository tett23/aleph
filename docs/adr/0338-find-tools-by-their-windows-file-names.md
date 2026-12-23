# ADR 0338: Windows では道具を `.exe` の名前で探し、絶対パスだけを使う

Status: accepted-pending

## 文脈

Aleph は golem、shem、ktav、Sofel を、設定の値、アプリに同梱したもの、`~/.local/bin`、Homebrew、PATH の順に探す（[ADR 0008](0008-golem-and-shem-binaries.md)）。
しかし Windows では、設定で `.exe` のファイルを指したときにしか見つからない。
探す側は `golem` という名前のファイルを探し、実行できるかを決める側は拡張子が `exe` のファイルだけを認めるからである（[ADR 0336](0336-confine-os-differences-and-refuse-what-windows-cannot-keep.md)）。

この食い違いのために、探す順を確かめる 4 件のテストは Windows で動かしていない。

## 調査した事項

Aleph は [a15901e](https://github.com/tett23/aleph/tree/a15901ed02204b9b36a49ce7e4125bcb0f73f5c9) を読んだ。
Windows の実機では何も動かしていない。
以下の Windows での動作は、コードと Rust 1.100.1 の標準ライブラリのソースから読み取ったものである。

### 道具を探すコード

- [`candidates`](https://github.com/tett23/aleph/blob/a15901ed02204b9b36a49ce7e4125bcb0f73f5c9/src-tauri/src/process.rs#L222-L237) は、同梱のフォルダ、`~/.local/bin`、Homebrew、PATH の各フォルダに、道具の名前をそのままつなぐ。
- [`is_executable`](https://github.com/tett23/aleph/blob/a15901ed02204b9b36a49ce7e4125bcb0f73f5c9/src-tauri/src/platform/windows.rs#L103-L109) の Windows の側は、拡張子が `exe` の通常のファイルだけを認める。拡張子の大文字と小文字は区別しない。
- [`Roots::from_env`](https://github.com/tett23/aleph/blob/a15901ed02204b9b36a49ce7e4125bcb0f73f5c9/src-tauri/src/process.rs#L190-L199) は、ホームを環境変数 `HOME` だけから決める。`HOME` が無ければ、`~/.local/bin` を探さない。
- PATH の空の項目や `.` からは、相対パスの候補ができる。設定の値も、絶対パスかを確かめずに使う。

名前から道具を探す製品のコードは、どれも `process::find` を使う。
panini とコネクタの CLI は、それで見つからないときにログインシェルにも尋ねる。

| 道具 | 探す所 | Windows での今の扱い |
| --- | --- | --- |
| golem、shem、ktav、Sofel | [`resolve_tool_path`](https://github.com/tett23/aleph/blob/a15901ed02204b9b36a49ce7e4125bcb0f73f5c9/src-tauri/src/lib.rs#L3697-L3707) | 見つからない |
| panini、Claude Code などのコネクタの CLI | [`panini::find`](https://github.com/tett23/aleph/blob/a15901ed02204b9b36a49ce7e4125bcb0f73f5c9/src-tauri/src/panini.rs#L119-L126)、[`connectors::find`](https://github.com/tett23/aleph/blob/a15901ed02204b9b36a49ce7e4125bcb0f73f5c9/src-tauri/src/connectors.rs#L1158-L1170) | 見つからない。見つかっても起動を拒む。ログインシェルの起動も拒む（どちらもプロセスグループが要るため。[ADR 0336](0336-confine-os-differences-and-refuse-what-windows-cannot-keep.md)） |

次のものは `process::find` を通らずに起動する。どれもこの ADR では変えない。

- 同梱の emet は、Windows では[初めから `emet.exe` を探す](https://github.com/tett23/aleph/blob/a15901ed02204b9b36a49ce7e4125bcb0f73f5c9/src-tauri/src/emet_wasm.rs#L20-L23)。
- `/usr/bin/open` と `/usr/bin/curl` は macOS の絶対パスで書いてあり、名前では探さない。
- 同梱の `llama-server` は、同梱のフォルダのパスで起動する。アシスタントの一部なので、Windows では拒む（[ADR 0336](0336-confine-os-differences-and-refuse-what-windows-cannot-keep.md)）。

### 標準ライブラリ

- `std::env::consts::EXE_SUFFIX` は、Windows では `.exe`、macOS では空である。
- `std::env::home_dir` は、Windows では `USERPROFILE` を読み、無いか空なら OS に尋ねる。`HOME` は読まない。macOS では `HOME` を読み、無いか空なら OS に尋ねる。
- `Path::is_absolute` は、Windows ではドライブか共有の名前とルートの両方があるときだけ真になる。`\tools`、`C:tools`、`/opt/homebrew` は偽である。
- `Command` は、パスの区切りを含む相対パスの `.exe` を、そのまま OS に渡す。OS は Aleph の作業フォルダを基準にそれを読む。
- `Command` は、`.bat` と `.cmd` のファイルを渡されると `cmd.exe` で動かす。標準ライブラリの文書は、この動かし方を将来なくすかもしれないと書いている[^bat]。

### Windows の配布物

四つの道具のどれにも、公開した Windows の配布物は無い（2026-12-23 に GitHub Releases を見た）。

| 道具 | 最新のリリース | Windows の配布物についての決定 |
| --- | --- | --- |
| golem | v0.1.0-rc4 | 配布しない（[tett23/golem ADR 0004](https://github.com/tett23/golem/blob/24f04efcd0de2b251e7b8327389e2d251ad63a09/docs/adr/0004-binary-distribution-and-release.md)）。CI では `golem.exe` を組んで検査している |
| shem | v0.1.0-rc13 | 配布しない（[tett23/shem ADR 0001](https://github.com/tett23/shem/blob/8dda40de09e8fda067ae57cdce71f43c34caf674/docs/adr/0001-scope-golem-contract-and-determinism.md)） |
| ktav | v1.0.0-rc7 | `ktav.exe` を配布すると決めた（[tett23/ktav ADR 0076](https://github.com/tett23/ktav/blob/d88738cb231ce90ee7cd1e96ccfc04a5f8d65e0a/docs/adr/0076-support-windows-and-ci-builds.md)）。タグ v1.0.0-rc9 の[実行](https://github.com/tett23/ktav/actions/runs/50233385271)では Windows のビルドが成功したが、公開の手順が失敗し、リリースは無い |
| Sofel | v1.0.0-rc6 | 対象に無い（[tett23/sofel ADR 0132](https://github.com/tett23/sofel/blob/f3cda04e564accc34d6945afd84f0b6294b0ab1b/docs/adr/0132-publish-tagged-github-releases.md)） |

Aleph の側も、`tools.versions` は macOS の配布物だけを指し、`tauri.conf.json` が作る配布物は macOS の `app` だけである。
したがって、探し方を直しても、今 Windows で見つけられるのは、利用者が自分で用意した `.exe` だけである。

## 実装すること

### 探すファイルの名前

`candidates` は、道具の名前に `std::env::consts::EXE_SUFFIX` を付けて探す。
Windows では `golem.exe`、macOS では今と同じ `golem` になる。
同梱の道具も同じ名前とし、Windows では `resources/golem.exe` に置く。
この名前は、[ADR 0250](0250-native-windows-ci.md) がバンドルに置くと決めた名前と同じである。

### 絶対パスだけを使う

`process::find` は、絶対パスでない候補と設定の値を使わない。
`.exe` を付けて探すだけだと、PATH に `.` があるときに、Aleph の作業フォルダに置かれた `golem.exe` を動かしてしまうからである。
この決まりは macOS にも同じく当てはめ、OS による分岐を作らない。

`/opt/homebrew` は Windows では絶対パスでないので、この決まりで候補から外れる。
見つからないときの文が並べる「探した場所」にも、使わない候補は出さない。

### ホーム

`Roots::from_env` は、ホームを `std::env::home_dir()` で決める。
Windows では `USERPROFILE` になり、Git Bash などが `HOME` を別の場所にしていても、それに左右されない。

### 文書とテスト

- `docs/specifications.md` の探す順に、Windows での名前、ホーム、Homebrew を探さないこと、絶対パスだけを使うことを書く。
- `process.rs` の 4 件のテストから `windows-pending: ADR 0336 a tool is looked for without its .exe` の印を外し、Windows でも動かす。[docs/budgets.md](../budgets.md) の「Windows で保留の機能とテスト」の値を 4 下げる。
- この ADR を採択するときに、[ADR 0008](0008-golem-and-shem-binaries.md) のステータスの行に、この ADR が「探す順」を補うことを記す。

## 実装しないこと

- `.cmd`、`.bat`、拡張子の無いファイルを道具として認めること。四つの道具はどれもネイティブの実行ファイルで、これらを要しない。また、バッチファイルは `cmd.exe` を通るので、「シェルを通さない」という [ADR 0008](0008-golem-and-shem-binaries.md) の決まりに反する。
- 設定の値に `.exe` を補うこと。設定は、使うファイルそのものを指す。
- `%LOCALAPPDATA%\Programs` のような Windows だけの場所を足すこと。PATH に入れるか、設定で指せばよい。
- Windows の配布物を同梱すること。配布物が公開されてから、`tools.versions` と一緒に別の ADR で決める。
- ログインシェルに尋ねる探し方、`/usr/bin/open`、`/usr/bin/curl` を Windows に移すこと。
- 取り込み済みフォントの見本のパスの比べ方を変えること。理由は次の節に書く。

### 取り込み済みフォントの見本を含めない理由

[`imported_specimen`](https://github.com/tett23/aleph/blob/a15901ed02204b9b36a49ce7e4125bcb0f73f5c9/src-tauri/src/ktav_library.rs#L1070-L1080) は、`canonicalize` した共有フォルダを、ktav が返すパスの先頭から取り除く。
Windows の `canonicalize` は `\\?\C:\…` の形を返すので、ktav が `C:\…` を返せば一致せず、見本を開けない。

しかし、今の ktav ではこの不一致は起きないと読める。
ktav も[取り込み先のフォルダを `canonicalize` し](https://github.com/tett23/ktav/blob/d88738cb231ce90ee7cd1e96ccfc04a5f8d65e0a/src/imports.rs#L70-L74)、その下のパスを返すので、両方が `\\?\` の付いた形になる。
実際の `ktav.exe` では確かめていない。
道具を探すこととは原因も直す所も違うので、不一致が確かめられたときに別の修正とする。

## 型とデータ構造

公開する関数の型は変えない。
`process.rs` の中の変更は、次の形になる。

```rust
fn candidates(name: &str, place: Place, roots: &Roots) -> Vec<PathBuf> {
    let file = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    let paths: Vec<PathBuf> = match place { /* as before, joining `file` */ };
    paths.into_iter().filter(|path| path.is_absolute()).collect()
}
```

`find` は、設定の値にも `is_absolute` を求める。

## 不変条件

ここで「候補」とは、`searched` が返し、設定の値が無いときに `find` が順に調べるパスをいう。

- I1: どの候補も、ファイルの名前が道具の名前に `EXE_SUFFIX` を付けたものに等しい。
- I2: どの候補も、`find` が返すどのパスも、絶対パスである。
- I3: Windows で `find` が返すパスは、拡張子が `exe` の通常のファイルである。そうでない候補は飛ばして、次の候補を調べる。
- I4: `find` は、設定の値が空でなければその値だけを調べ、空か無ければ、同梱、`~/.local/bin`、Homebrew、PATH の順で、I2 と I3 を満たす最初のものを返す（macOS では I3 の代わりに実行権を見る）。
- I5: `Roots::from_env` のホームは、`USERPROFILE`（Windows）か `HOME`（macOS）が空でなければ、その値に等しい。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| どこにも道具が無い | 無し | I4 |
| PATH の二つのフォルダの両方に `golem.exe`（Windows） | 先のフォルダのもの | I1, I4 |
| 先のフォルダに `golem`、`golem.cmd`、`golem.exe` という名前のフォルダ、次のフォルダに `golem.exe`（Windows） | 次のフォルダのもの | I3 |
| 作業フォルダに道具があり、PATH が空の項目と `.` だけ | 無し | I2 |
| 設定の値が、作業フォルダにある道具の相対パス | 無し | I2, I4 |
| PATH に `\tools` と `C:tools`（Windows） | 候補に入らない | I2 |
| Homebrew の場所が `/opt/homebrew`（Windows） | 候補に入らない | I2 |
| 設定の値が `golem.cmd` の絶対パス（Windows） | 無し。ほかの場所も探さない | I3, I4 |
| `HOME` と `USERPROFILE` が違うフォルダ（Windows） | `USERPROFILE` のフォルダ | I5 |

## 受けいれ条件

- A1: CI の `app-windows` の `cargo test` で、印を外した 4 件と、I1 から I5 のテストが通る。
- A2: `app-windows` で、ホームの `.local/bin/golem.exe` に置いた本物の実行ファイルを、名前 `golem` で見つけて起動でき、終了コード 0 が返る。
- A3: `sh scripts/count-windows-pending.sh` の出す数が、この変更の前より 4 少ない。
- A4: macOS の `cargo test --locked` が通る。

## テスト設計

テストはすべて `process.rs` に置き、`adr0338_i1_…` の形の名前を付ける。
探す場所の根は引数で渡し、一時フォルダを指す。
印を外す 4 件では、PATH を `std::env::join_paths` で作る。
偽の道具は、macOS では今のシェルスクリプト、Windows では中身を問わない `.exe` のファイルにする。`find` は中身を読まないからである。

作業フォルダと環境変数に依る I2 と I5 は、テストの実行ファイルを子プロセスとして起動し、その作業フォルダと環境変数を変えて確かめる。
ほかのテストと並んで動くので、テストのプロセス自身の作業フォルダと環境変数は変えない。

A2 は、テストの実行ファイルを `golem.exe` としてコピーし、`find` が返したパスを `process::run` に `--list` を付けて渡す。
コピーした実行ファイルが Windows で起動できるかは、確かめていない。
A1 と A4 は CI の結果で、A3 は予算の検査で確かめる。

## トレードオフ

配布物が無いうちに直すので、すぐに助かるのは、`.exe` を自分で用意する人だけである。
それでも、変更が小さく、Windows で止めている 4 件のテストを戻せて、ktav の Windows の配布物が出たときに待たずに使えるので、先に直すほうを選んだ。

macOS でも、PATH の相対パスの項目と、相対パスの設定の値が使えなくなる。
[ADR 0008](0008-golem-and-shem-binaries.md) は設定の値を絶対パスと決めているので、設定についてはその決まりを守るだけである。
PATH の相対パスの項目は、作業フォルダによって違うものを指すので、使えなくてよいとした。

バッチファイルで包んだ道具は、設定で指しても使えない。
このとき、画面には「設定の場所に見つかりません」と出て、拡張子が理由だとは分からない。
四つの道具はこの形で配られないので、専用の文は足さない。

## 参考文献

- [ADR 0008](0008-golem-and-shem-binaries.md)、[ADR 0250](0250-native-windows-ci.md)、[ADR 0336](0336-confine-os-differences-and-refuse-what-windows-cannot-keep.md)
- Rust の標準ライブラリの文書: [`std::env::home_dir`](https://doc.rust-lang.org/std/env/fn.home_dir.html)、[`std::env::consts::EXE_SUFFIX`](https://doc.rust-lang.org/std/env/consts/constant.EXE_SUFFIX.html)、[`Path::is_absolute`](https://doc.rust-lang.org/std/path/struct.Path.html#method.is_absolute)

[^bat]: Rust の標準ライブラリの文書、[`std::process` の「Batch file special handling」](https://doc.rust-lang.org/std/process/index.html#batch-file-special-handling)
