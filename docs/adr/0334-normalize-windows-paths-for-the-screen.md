# ADR 0334: Rust が画面へ渡す Windows のパスを `/` の形にそろえる

Status: accepted-pending

## 文脈

画面の側（TypeScript）は、パスの区切りを `/` と決めている。しかし、Rust の側は OS の形のままパスを返す。そのため Windows では、画面の側が `C:\…` の絶対パスを相対のパスとして扱い、ファイル名も取り出せない。

この不具合は、CI の `app-windows`（[ADR 0250](0250-native-windows-ci.md)）の失敗の一部になっている。`app-windows` が赤い PR はマージしないので、`app-windows` を緑にするには、この不具合を直す必要がある。

## 調査した事項

コードは [7079a62](https://github.com/tett23/aleph/tree/7079a62) を読んだ。CI の結果は、テストのパスの作り方と CRLF を直した [PR 582](https://github.com/tett23/aleph/pull/582) の[実行](https://github.com/tett23/aleph/actions/runs/51047597001/job/157611347435)のログで数えた。Windows での動作は手元で試していない。

### CI の結果

- `node --test` は 2239 件のうち 22 件が失敗し、スキップは 0 件だった。
- 22 件のうち 5 件が、`C:\…` の形のパスを `/` の区切りで読むことによる失敗である。残る 17 件の原因は、製品のパスの扱いではない。

| テスト | 件数 | ログの失敗 |
| --- | --- | --- |
| `app/library.test.ts` | 4 | `C:\…\A.otf` から名前を取り出せない。写す先が `…\p\plugins\C:\…` になる |
| `app/preview/finishing.test.ts` | 1 | `D:\a\aleph\aleph\C:\…` を開こうとする |

- `src-tauri` はコンパイルできなかった。`cargo test` と release ビルドのどちらでも、lib に 104 個のエラーが出た。そのため、Rust が Windows で返すパスの形は、CI でも確かめられていない。

### コード

- Rust は、次の経路で OS の形のままパスを返す（コードから読んだこと）。[`list_tree`](https://github.com/tett23/aleph/blob/7079a62/src-tauri/src/fsops.rs#L139) と [`list_dir`](https://github.com/tett23/aleph/blob/7079a62/src-tauri/src/fsops.rs#L520-L530) は、渡したフォルダに `\` で名前が続く形になる。[ワークスペースの追加](https://github.com/tett23/aleph/blob/7079a62/src-tauri/src/lib.rs#L2270-L2289)は、ダイアログのパス（`C:\…`）を設定に書く。[監視](https://github.com/tett23/aleph/blob/7079a62/src-tauri/src/lib.rs#L146-L158)は `canonicalize` したフォルダを使うので、`\\?\C:\…` になる。ただし見張りの実装は macOS の FSEvents だけである。
- 画面の側の `startsWith("/")` は、テストを除く `app/` の 7 ファイル、12 行にある。3 行は URL と書庫の中のパスを、9 行はファイルのパスを判定する。9 行のうち [`emet-wasm.ts`](https://github.com/tett23/aleph/blob/7079a62/app/emet-wasm.ts#L61) と [`font-batch-session.ts`](https://github.com/tett23/aleph/blob/7079a62/app/font-batch-session.ts#L47) はドライブ文字も見る。`/` しか見ないのは、[`path.ts`](https://github.com/tett23/aleph/blob/7079a62/app/path.ts#L18-L50) の 4 行と、[`migrate.ts`](https://github.com/tett23/aleph/blob/7079a62/app/migrate.ts#L155)、[`xhtml.ts`](https://github.com/tett23/aleph/blob/7079a62/app/preview/xhtml.ts#L79)、[`cover.ts`](https://github.com/tett23/aleph/blob/7079a62/app/cover.ts#L157) の各 1 行の、計 7 行である。`root + "/"` で始まるかを見る「下にあるか」の判定は、34 ファイル、50 行にある。
- [`uriOf`](https://github.com/tett23/aleph/blob/7079a62/app/lsp/protocol.ts#L16) は `C:/a` から `file://C%3A/a` を作る。[`pathOfFileUri`](https://github.com/tett23/aleph/blob/7079a62/app/lsp/file-rename.ts#L35-L39) は `file:///C:/a` から `/C:/a` を作り、サーバー名のある URI を拒む。

## 実装すること

### Rust が返すときに、画面のパスにする

画面の側で扱うパスの形を「画面のパス」と呼び、macOS では今の文字列、Windows では `C:/a/b` か `//server/share/a` とする。Rust に `web_path(&Path) -> Option<String>` を足し、コマンドの戻り値、イベント、設定で画面へ渡すパスをすべて通す。誤りの文に埋め込むパスは OS の形のまま残す。macOS では変換しないので、ファイル名の `\` は残る。Windows の変換は、文字列だけを見る関数 `windows_web_path(&str) -> Option<String>` で次のとおりに行う。

1. `\\?\C:\` を `C:/` に、`\\?\UNC\server\share` を `//server/share` にし、残る `\` を `/` にする。ドライブ文字は大文字にし、ほかの大文字と小文字は変えない。
2. 変換すると元のファイルを指さなくなるパスには `None` を返す。`\\?\Volume{…}`、`\\.\`、末尾が `.` か空白の名前、`CON` などの予約された名前が当たる。一覧からは除き、一つのパスを返すコマンドは誤りにする。

画面から受けるパスは、変換せずに `Path` として使う。Rust の標準ライブラリは、Windows で `/` も区切りとして読む。ドライブの直下（`C:/`）は末尾の `/` のために「下にあるか」の判定が `C://` を探すので、ワークスペースと共有ライブラリには選べないことにし、理由を示して断る。

### `path.ts` は `/` のまま、ルートの形だけを足す

`path.ts` は `\` を区切りとして扱わない。基準のフォルダが `C:/` か `//` で始まるときだけ Windows の規則を使い、`/` しか見ない 7 行をその規則に置き換える。

- `resolve` は `C:/` と `//server/share/` を保ち、`..` でその上へ出ない。基準のフォルダを受けない `argPath` は、`C:/` で始まるパスに `./` を付けない。
- `underRoot` と `within` は、Windows では `\` か `:` を含むパスも拒む。`..\` でルートの外へ出ることを、[ADR 0048](0048-paths-in-arguments-and-data-files.md) と同じく防ぐためである。
- 道具の出力にあるパスは、新しい関数 `fromTool(root, p)` で、`root` が Windows の形のときだけ `\` を `/` にする。`uriOf` と `pathOfFileUri` は、`file:///C:/a` と `file://server/share/a` も扱う。
- 調査で挙げた 5 件のテストは、`node:fs` を使う偽の `Fs` と一時のフォルダのパスを、Rust と同じく画面のパスにする。

## 実装しないこと

- `src-tauri` を Windows でコンパイルして動かすための移植。[ADR 0336](0336-confine-os-differences-and-refuse-what-windows-cannot-keep.md) で決める。
- `node --test` の残る 17 件の失敗を直すこと。製品のパスの扱いを変えずに直せるので、PR 582 で進める。
- `app-windows` のジョブの分割、手順の省略、テストの除外とスキップ。
- [ADR 0250](0250-native-windows-ci.md) の残り（ネイティブの同梱の手順、インストーラーの試験）。

## 不変条件

- I1: 基準のフォルダが `/` 一つで始まるとき、`path.ts` の関数の結果は、この ADR の前と同じである。
- I2: `windows_web_path` が返す文字列は `\` を含まず、大文字のドライブ文字の `C:/` か `//server/share` で始まる。
- I3: 変換すると元のファイルを指さなくなるパスに、`windows_web_path` は `None` を返す。
- I4: Windows のフォルダを基準にした `resolve` の結果は、ドライブか共有のルートより上に出ない。
- I5: Windows のルートの `underRoot` と `within` は、`\` か `:` を含むパスと絶対パスに `null` を返す。
- I6: 絶対の画面のパス `p` で、`pathOfFileUri(uriOf(p))` は `p` である。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 基準 `/w` の `resolve` に `a\b.png`、`../../x` | `/w/a\b.png`、`/x` | I1 |
| `\\?\c:\本\a.gm`、`C:\`、`\\?\UNC\srv\share\a` | `C:/本/a.gm`、`C:/`、`//srv/share/a` | I2 |
| `\\?\C:\a.`、`\\?\C:\CON`、`\\?\Volume{…}\a` | `None` | I3 |
| 基準 `C:/w`、`//srv/share/w` の `resolve` に `../../x` | `C:/x`、`//srv/share/x` | I4 |
| ルート `C:/w` の `underRoot` に `..\x`、`D:/x`、`a:b` | `null` | I5 |
| `C:/本/a b.gm`、`//srv/share/a`、`/w/a\b` | 往復で同じ | I6 |

## 受けいれ条件

- A1: `app-windows` が一つのジョブのまま、型検査、画面のビルド、`node --test`、Canvas のテスト、rustfmt、`src-tauri` の `cargo test`、release ビルドのすべての手順で成功する。`node --test` は失敗 0 件、スキップ 0 件である。
- A2: 同じコミットで、macOS の `app` が成功する。

## テスト設計

- I1、I4、I5 は `app/path.test.ts`、I6 は `app/lsp/` のテストに、`ADR 0334 I1: …` の形の名前で書く。
- I2 と I3 は Rust の `adr0334_i2_…`、`adr0334_i3_…` とし、macOS の `app` でも動かす。各コマンドが `web_path` を通ることは Windows でだけ差が出るので、`list_tree`、`list_dir`、設定の読み書きのテストを `app-windows` の `cargo test` で動かす。
- A1 と A2 は、CI の結果で確かめる。A1 は、PR 582 の直しと [ADR 0336](0336-confine-os-differences-and-refuse-what-windows-cannot-keep.md) の移植がそろってから満たせる。

## 案の比較

| 退けた案 | 理由 |
| --- | --- |
| `path.ts` を `/` と `\` の両方に対応させる | 「下にあるか」の 50 行も直す必要があり、macOS の名前に入る `\` と区切りを見分けにくい |
| 画面の側の入口（`api.ts` など）で変換する | Rust を呼ぶファイルが 12 個に分かれ、戻り値の文字列がパスかを型で見分けられない |

## トレードオフ

- `web_path` は `src-tauri` が Windows でコンパイルできるまで、本物のコマンドを通しては確かめられない。それまでは、文字列の変換だけを macOS で確かめる。
- 新しいコマンドが `web_path` を通し忘れても、そのコマンドのテストが無ければ見つからない。
- Windows では、ドライブの直下をワークスペースにできず、変換できない名前のファイルを扱えない。
- Windows の Golem などが `C:/…` の引数を受けるかと、どの形のパスを出すかは未確認である。
- 5 件を直すと、同じテストの後ろの行で別の失敗が出る可能性がある。A1 で確かめる。

## 参考文献

- [Microsoft Learn: Naming Files, Paths, and Namespaces](https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file)
- [PR 582](https://github.com/tett23/aleph/pull/582)
