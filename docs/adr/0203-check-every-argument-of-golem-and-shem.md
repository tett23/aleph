# ADR 0203: golem と shem に渡す引数を、Aleph が使う形だけに限る

Status: superseded-pending [{"part":"shem render の引数","by":["docs/adr/0274-draw-direct-pdfs-first-pages-first-and-read-them-in-view.md"],"kind":"supplement"},{"part":"golem import latex の引数","by":["docs/adr/0369-add-theorem-styles-when-importing-latex.md"],"kind":"supplement"},{"part":"上限を外す golem import latex の引数","by":["docs/adr/0374-go-on-when-a-latex-import-stops.md"],"kind":"supplement"}]

## 文脈

webview は IPC の `tool` コマンドで golem と shem を動かす。
[ADR 0042](0042-ipc-trust-boundary.md) は、実行ファイルを Rust が決め、引数の初めの語 (サブコマンド) を Aleph が使うものに限ると決めた。
同じ ADR は、サブコマンドより後の引数の検査を実装しないとし、オプションの差し込みは [ADR 0048](0048-paths-in-arguments-and-data-files.md) で扱うとした。
[ADR 0048](0048-paths-in-arguments-and-data-files.md) は、ファイルのパスに `./` を付けて `-` で始まらないようにすることを TypeScript の側で決めただけで、Rust の側でオプションを確かめることは決めていない。

2026-12-08 のセキュリティの監査 ([docs/audits/2026-12-08-security-audit.md](../audits/2026-12-08-security-audit.md) の指摘 1) は、この隙間から、webview が任意の実行ファイルとシェルスクリプトを動かせることを確かめた。
`golem build` は `--ktav PATH` で許諾の確認に使う実行ファイルを受け取り、`--check-font-licenses` と組むと、その実行ファイルをプロジェクトのルートで起動する。
監査は、`--ktav /bin/sh` を渡すと、プロジェクトに置いた `license` という名前のファイルがシェルスクリプトとして走ることを、手元の golem で確かめた。
同じく、`--staging-dir`、`--ktav-state-dir`、`golem new` の位置引数、`shem render` の位置引数は、範囲の外のパスを読み書きできる。
前提は webview でスクリプトが走ることで、その経路は見つかっていない。

この ADR は、Rust の `tool` コマンドで、サブコマンドより後の引数もすべて確かめる。
許すのは、Aleph が実際に使う引数の形だけとする。

## 調査した事項

確かめたのは、コミット [626bca1](https://github.com/tett23/aleph/tree/626bca1) の実装と、手元の golem と shem の `--help` である。

### いまの検査

- `tool_now` は、`guard::allowed(&name, &args)` で引数を、`may(&app, &cwd, RD)` で作業ディレクトリを確かめてから、引数をそのまま `process::run` に渡す ([src-tauri/src/lib.rs:2381-2385](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/lib.rs#L2381-L2385))。
  実行ファイルは `tool_path` が設定から決め、golem と shem のほかは拒む ([src-tauri/src/lib.rs:2356-2361](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/lib.rs#L2356-L2361))。
- `allowed` は、`golem explain` のほかは、初めの語が一覧にあるかだけを見る ([src-tauri/src/guard.rs:222-238](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/guard.rs#L222-L238))。
  一覧は、golem が `build`、`check`、`fmt`、`lint`、`new`、`preflight`、`lsp`、`--version`、`kinsoku`、shem が `render`、`--version` である ([src-tauri/src/guard.rs:173-185](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/guard.rs#L173-L185))。
  `golem explain` は、診断のコードを一つだけ許す ([src-tauri/src/guard.rs:207-218](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/guard.rs#L207-L218))。
- `may` は作業ディレクトリだけを範囲 (`Reach`) と照らし、引数の中のパスは照らさない ([src-tauri/src/lib.rs:219-221](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/lib.rs#L219-L221))。
- `allowed` を呼ぶテストは、サブコマンドの許可と拒否 (`only_the_subcommands_aleph_uses_pass`、[src-tauri/src/guard.rs:565](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/guard.rs#L565))、`golem explain` (`adr0190_i4_…`、[:586](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/guard.rs#L586))、`golem kinsoku` (`adr0090_i1_…`、[:620](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/guard.rs#L620))、ktav を `tool` で動かせないこと (`adr0153_i2_i4_…`、[:798](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/guard.rs#L798))、誤りの文 (`adr0189_i3_…`、[:904](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/guard.rs#L904)) である。
  サブコマンドより後の引数を拒むことを確かめるテストは、`golem explain` のほかに無い。

### Aleph が渡す引数

webview から `tool` を呼ぶ入口は [app/api.ts:93](https://github.com/tett23/aleph/blob/626bca1/app/api.ts#L93) の一つである。
引数の形は次の九つである。
`golem build` の引数は `projectbuild.ts` の `buildArgs` が作り、`projectbuildmount.ts` が渡す ([app/projectbuildmount.ts:49-50](https://github.com/tett23/aleph/blob/626bca1/app/projectbuildmount.ts#L49-L50))。
`argPath` は、絶対のパスをそのまま、相対のパスに `./` を付けて返す ([app/path.ts:43](https://github.com/tett23/aleph/blob/626bca1/app/path.ts#L43))。

| 場所 | 引数 |
| --- | --- |
| [app/diag/mount.ts:31-32](https://github.com/tett23/aleph/blob/626bca1/app/diag/mount.ts#L31-L32) | `golem preflight --format json`、`golem check --format json -v`、`golem lint --format json -v` |
| [app/projectbuild.ts:20-29](https://github.com/tett23/aleph/blob/626bca1/app/projectbuild.ts#L20-L29) | `golem build --format json --no-notices --profile <dev か prod>`、加えて任意で `--target <t>` と `--marks <m>`。値は `readBuildOptions` が列挙の値に絞る |
| [app/preview/mount.ts:114](https://github.com/tett23/aleph/blob/626bca1/app/preview/mount.ts#L114) | `golem build --target html` |
| [app/preview/mount.ts:231](https://github.com/tett23/aleph/blob/626bca1/app/preview/mount.ts#L231) | `golem build --target pdf` |
| [app/lsp/mount.ts:265](https://github.com/tett23/aleph/blob/626bca1/app/lsp/mount.ts#L265) | `golem fmt <ファイル>`。ファイルは作業ディレクトリからの相対のパスに `./` を付けたもの |
| [app/ui/tree.ts:461](https://github.com/tett23/aleph/blob/626bca1/app/ui/tree.ts#L461) | `golem new <名前> --no-fonts`。名前は書き手が入れる |
| [app/compositionmount.ts:17](https://github.com/tett23/aleph/blob/626bca1/app/compositionmount.ts#L17) | `golem kinsoku <プロジェクトの絶対パス>` |
| [app/problemsmount.ts:101](https://github.com/tett23/aleph/blob/626bca1/app/problemsmount.ts#L101) | `golem explain <コード>` |
| [app/preview/pdf.ts:18](https://github.com/tett23/aleph/blob/626bca1/app/preview/pdf.ts#L18) | `shem render --dpi <数> <PDF> <出力のディレクトリ>`。PDF と出力のディレクトリは `argPath` を通したパスで、出力のディレクトリは `temp_dir` が返す一時のディレクトリ |

- `golem --version` と `shem --version` は、Rust の `tool_info_now` が `process::run` を直に呼び、`tool` を通らない ([src-tauri/src/lib.rs:2677-2687](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/lib.rs#L2677-L2687))。
- `golem lsp` は `lsp_start` の別の経路で起動し、`tool` を通らない。
- `shem render` に渡す dpi は、設定の値なら 36 から 1200 に丸め ([app/config.ts:145](https://github.com/tett23/aleph/blob/626bca1/app/config.ts#L145))、自動の値なら 72 から 1200 に丸める ([app/preview/pages.ts:75-80](https://github.com/tett23/aleph/blob/626bca1/app/preview/pages.ts#L75-L80))。
  設定の値の丸めは範囲に収めるだけで小数を残し ([app/config.ts:99-100](https://github.com/tett23/aleph/blob/626bca1/app/config.ts#L99-L100))、自動の値は `Math.ceil` で整数にする。
  `shem render` には `String(dpi)` を渡すので、設定の値が小数なら小数のまま渡る ([app/preview/pdf.ts:18](https://github.com/tett23/aleph/blob/626bca1/app/preview/pdf.ts#L18))。

### golem と shem のオプション

手元の `golem` と `shem` (`~/.local/bin`) の `--help` を動かして確かめた。

- `golem build` は `[--target html|epub|text|pdf|pdf-screen] [--profile dev|prod] [--marks japanese|western|none] [--no-notices] [-v|--verbose] [--format human|json] [--font-approval] [--staging-dir DIR] [--check-font-licenses] [--ktav PATH] [--ktav-state-dir DIR]` を受ける。
  `--ktav PATH` は「許諾確認に使う ktav の実行ファイル」である。
- `golem check` と `golem lint` は、パスを取るオプションを持たない。
- `golem preflight` は `[--rules FILE]` でファイルのパスを取る。
- `golem fmt` は `[--check] [FILE]`、`golem new` は `DIR [--language ja|en] [--no-fonts] [--screen]`、`golem kinsoku` は `[PATH]` を受ける。
- `shem render` は `[--dpi <N>] [--format png|ppm] [--pages <range>] [--jobs <N>] <input.pdf> <output directory>` を受ける。

## 実装すること

`guard::allowed` を、引数の全体を確かめる関数に替える。
許す形は、サブコマンドごとに、受けるオプションと値の形、位置引数の数と種類で決める。
決めた形に合わない引数が一つでもあれば、実行せずに誤りを返す。
誤りの文は、合わなかった引数を示す。

### 許す形

| サブコマンド | オプション | 位置引数 |
| --- | --- | --- |
| `golem build` | `--format json`、`--no-notices`、`--profile dev\|prod`、`--target html\|epub\|text\|pdf\|pdf-screen`、`--marks japanese\|western\|none` | なし |
| `golem check` | `--format json`、`-v` | なし |
| `golem lint` | `--format json`、`-v` | なし |
| `golem preflight` | `--format json` | なし |
| `golem fmt` | なし | 書けるファイルのパスを一つ |
| `golem new` | `--no-fonts` | 作業ディレクトリの直下に作る名前を一つ |
| `golem kinsoku` | なし | 読めるパスを一つ |
| `golem explain` | なし | いまのとおり、診断のコードを一つ |
| `shem render` | `--dpi <36 から 1200 の整数>` | 読める PDF のパスと、書けるディレクトリのパスの二つ |

- オプションの語は、表の語と完全に一致するものだけを許す (`--format=json`、`--for` のような略は許さない)。
- オプションは、それぞれ高々一度だけ許す。
  値を取るオプションは、次の引数を値とする (`--opt=value` の形は許さない)。
- 位置引数は、`-` で始まってはならない。
  [ADR 0048](0048-paths-in-arguments-and-data-files.md) のとおり、TypeScript の側は相対のパスに `./` を付けて渡す。
- 位置引数のパスは、絶対のパスならそのまま、相対のパスなら作業ディレクトリとつないで解き、範囲 (`Reach`) と照らす。
  `golem fmt` のファイルと `shem render` の出力のディレクトリは書けること (`WR`)、`golem kinsoku` のパスと `shem render` の PDF は読めること (`RD`) を求める。
- `golem new` の名前は、`/` を含まず、`.` と `..` でない一つの名前に限る。作る先 (作業ディレクトリと名前をつないだパス) は書けることを求める。
- `golem lsp`、`golem --version`、`shem --version` は、`tool` から外す。
  どれも `tool` を通らない経路で使っている。

この検査は Rust の `src-tauri/src/guard.rs` に置き、範囲と照らす部分は `Reach` を受け取る純粋な関数にする。

TypeScript の側は、`shem render` に渡す dpi を `Math.round` で整数にしてから渡す。

### [ADR 0042](0042-ipc-trust-boundary.md) の扱い

この ADR を採択するとき、[ADR 0042](0042-ipc-trust-boundary.md) の「実装しないこと」のうち「git や golem に渡すサブコマンド以外の引数の検査」を、この ADR で置き換える。
[ADR 0042](0042-ipc-trust-boundary.md) のステータスに、`{"part":"実装しないこと (サブコマンド以外の引数の検査)","by":["docs/adr/0203-check-every-argument-of-golem-and-shem.md"]}` を足す。

## 実装しないこと

- golem と shem の側で、危険なオプションを外すこと。Golem の機能は Golem の側にあるので、Aleph は渡す引数を絞る。
- `golem build` の `--font-approval`、`--staging-dir`、`--check-font-licenses`、`--ktav`、`--ktav-state-dir` を Aleph から使うこと。
  使うときは、別の ADR で、値を Rust が決める形を決める。
- git の引数の検査を変えること。
  `allowed` は golem と shem のほかの実行ファイルを拒み ([src-tauri/src/guard.rs:222-238](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/guard.rs#L222-L238))、テストも `git` を拒むことを確かめている ([src-tauri/src/guard.rs:579](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/guard.rs#L579))。
  git の操作は [ADR 0105](0105-use-libgit2-without-git-executable.md) で libgit2 に移り、`tool` を通らない。

## 不変条件

- I1: Aleph が渡す引数の形 (「調査した事項」の表の九つ) は、どれも検査を通る。
- I2: 「許す形」の表に無いオプション (`--ktav`、`--staging-dir`、`--rules` など) を一つでも含む引数は、拒まれる。
- I3: 値を列挙で決めたオプションに、列挙の外の値を渡した引数は、拒まれる。
- I4: 同じオプションを二度含む引数は、拒まれる。
- I5: 位置引数の数がサブコマンドの決まりと違う引数は、拒まれる。
- I6: 位置引数のパスが範囲の外に解ける引数、または求める読み書きを範囲が許さない引数は、拒まれる。
- I7: `-` で始まる位置引数は、拒まれる。
- I8: `golem lsp`、`golem --version`、`shem --version` は、`tool` で拒まれる。
- I9: `golem new` の名前が、`/` を含むか、`.` か `..` であるときは、拒まれる。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `golem build --format json --no-notices --profile dev --target pdf --marks none` | 通る | I1 |
| `golem build --target pdf --check-font-licenses --ktav /bin/sh` | 拒む | I2 |
| `golem build --staging-dir /tmp/x` | 拒む | I2 |
| `golem preflight --format json --rules /etc/passwd` | 拒む | I2 |
| `golem build --target exe` | 拒む | I3 |
| `golem build --format human` | 拒む | I3 |
| `golem build --target pdf --target html` | 拒む | I4 |
| `golem fmt` (位置引数なし) | 拒む | I5 |
| `golem fmt ./a.gm ./b.gm` | 拒む | I5 |
| `golem fmt ./a.gm` (作業ディレクトリが範囲の中) | 通る | I1 |
| `golem fmt ../../outside.gm` (範囲の外に解ける) | 拒む | I6 |
| `golem new /abs/path --no-fonts` | 拒む | I9 |
| `golem new ../x --no-fonts` | 拒む | I9 |
| `golem new .. --no-fonts` | 拒む | I9 |
| `golem new book --no-fonts` (作業ディレクトリが範囲の中) | 通る | I1 |
| `golem kinsoku /範囲の中/p` (絶対のパス) | 通る | I1 |
| `golem explain G01001` | 通る | I1 |
| `shem render --dpi 144 ./a.pdf /一時のディレクトリ/out` | 通る | I1 |
| `shem render --dpi 36 ./a.pdf ./out` | 通る | I1 |
| `shem render --dpi 1200 ./a.pdf ./out` | 通る | I1 |
| `shem render --dpi 150.5 ./a.pdf ./out` | 拒む | I3 |
| `golem check --format=json` | 拒む | I2 |
| `shem render --dpi 144 ./a.pdf /範囲の外/out` | 拒む | I6 |
| `shem render --dpi 0 ./a.pdf ./out` | 拒む | I3 |
| `shem render --dpi 1201 ./a.pdf ./out` | 拒む | I3 |
| `golem kinsoku -x` | 拒む | I7 |
| `golem lsp` | 拒む | I8 |
| `shem --version` | 拒む | I8 |

## 受けいれ条件

- A1: macOS のデバッグ版で、診断、ビルド、プレビュー (HTML と PDF)、整形、プロジェクトの作成、組版の確かめ、診断の説明が、いまのとおり動く。

## テスト設計

Rust のテストで、境界の表の行ごとに、検査の関数を確かめる (I1 から I9)。
範囲は、テストの中で作る一時のディレクトリを根に持つ `Reach` で作る。
I1 の `Reach` は、`shem render` の出力に使う一時のディレクトリも書ける範囲に含める。
I1 は、「調査した事項」の表の九つの形をすべて通すことで確かめる。
テストの名前は `adr0203_i1_…` の形にする。
TypeScript の側で渡す引数を作る関数 (`projectbuild.ts` の引数を作る部分など) にテストがあるものは、その出力を Rust のテストの入力の表と同じにする。

A1 は手で確かめる。

1. `config.json` を控え、作業用のワークスペースだけを開くようにする。
2. Golem のプロジェクトのシートを開き、問題の一覧に診断が出ることを確かめる。診断の一つで説明を開く。
3. ツールバーのビルドで PDF を作り、プレビューで HTML と PDF を見る。
4. シートを整形し、ファイルツリーから新しいプロジェクトを作り、組版の確かめを開く。
5. どの操作でも、`tool` の誤りが出ないことを確かめる (A1)。
6. `config.json` を元に戻す。

## トレードオフ

- Aleph が golem の新しいオプションを使うたびに、Rust の表も直す必要がある。
  [ADR 0042](0042-ipc-trust-boundary.md) がサブコマンドの一覧で同じ手間を受け入れており、表が一つの場所にあれば手間は小さい。
- 検査が golem の引数の読み方と食い違うと (たとえば golem が `--opt=value` も受けるとき)、検査を通った引数を golem が別の意味で読むおそれがある。
  `--opt=value` と `-` で始まる位置引数を拒むので、検査が通す引数は、golem の `--help` の形のとおりに読まれる。

## 参考文献

- [docs/audits/2026-12-08-security-audit.md](../audits/2026-12-08-security-audit.md)
- [ADR 0042: IPC の信頼の境界と CSP](0042-ipc-trust-boundary.md)
- [ADR 0048: 引数とデータのファイルのパスをワークスペースの中に限る](0048-paths-in-arguments-and-data-files.md)
