# ADR 0336: OS の違いを `platform` に閉じ、Windows で保てない機能は拒む

Status: superseded-pending [{"part":"機能ごとの決定 の、二つの項目の入れ替え","by":["docs/adr/0339-exchange-files-on-windows-by-three-renames.md"],"kind":"supplement"},{"part":"機能ごとの決定 の、プロセスグループ","by":["docs/adr/0340-stop-process-trees-on-windows-with-job-objects.md"],"kind":"supplement"}]

## 文脈

`src-tauri` は Windows（`x86_64-pc-windows-msvc`）で一度もコンパイルできていない。CI の `app-windows`（[ADR 0250](0250-native-windows-ci.md)）は足してから一度も成功しておらず、[PR 582](https://github.com/tett23/aleph/pull/582) で後ろの手順まで動かして初めて分かった。指示者は、移植が済むまで `app-windows` だけをマージの条件から外し、移植を並行して進めると決めた。移植が済めば条件に戻す（[issue 583](https://github.com/tett23/aleph/issues/583)）。それまでにマージした変更は、Windows では確かめられていない。

コンパイルできない箇所の多くは、シンボリックリンクと競合を避ける手順、排他ロック、原子的な置き換えのように、ほかの ADR の不変条件を支えるコードである。そのため、コンパイルを通すだけの置き換えは、Windows で不変条件を黙って弱める。この ADR は、OS の違いを置く場所と、機能ごとに Windows で等価にするか拒むかを決める。

## 調査した事項

コードは [6498279](https://github.com/tett23/aleph/tree/6498279) を読んだ。エラーは PR 582 の[実行](https://github.com/tett23/aleph/actions/runs/51047597001/job/157611347435)のログで数えた。Windows の実機では何も動かしていない。

`cargo test` は lib で 104 個、lib のテストで 212 個のエラーを出した。場所（ファイル、行、桁）で数えると 212 か所、31 ファイルで、104 か所が製品のコード（15 ファイル）、108 か所がテストだけのコードである。種類ごとの数は次のとおりで、合計は 212 になる。

| 種類 | 製品 | テスト | 主な場所 |
| --- | --- | --- | --- |
| パーミッションの mode（`from_mode`、`mode()`、`OpenOptionsExt::mode`） | 26 | 79 | [`ktav_library.rs` のテスト](https://github.com/tett23/aleph/blob/6498279/src-tauri/src/ktav_library.rs#L1704-L1715) 34、[`connectors.rs`](https://github.com/tett23/aleph/blob/6498279/src-tauri/src/connectors.rs#L1343-L1378) 10、`process.rs` 10、[`project_init.rs`](https://github.com/tett23/aleph/blob/6498279/src-tauri/src/project_init.rs#L114) 9 |
| ディレクトリの記述子を起点にする操作（`openat`、`fstatat`、`readlinkat`、`fdopendir`、`renameat`、`RENAME_EXCHANGE`） | 29 | 0 | [`project_init/relative.rs`](https://github.com/tett23/aleph/blob/6498279/src-tauri/src/project_init/relative.rs#L43-L251) 28、`assistant_project.rs:156` |
| ファイルの同一性と時刻（`dev`、`ino`、`mtime`、`ctime`） | 21 | 0 | [`project_init.rs`](https://github.com/tett23/aleph/blob/6498279/src-tauri/src/project_init.rs#L273-L296) 16、[`plugin_approval.rs`](https://github.com/tett23/aleph/blob/6498279/src-tauri/src/plugin_approval.rs#L172-L180) 3、`watchfs.rs` 2 |
| シンボリックリンクを作るテスト | 0 | 21 | `ktav_library.rs` 5、`guard.rs` 3、`git/tests.rs` 3 ほか 9 ファイル |
| パスのバイト列（`OsStrExt`） | 11 | 0 | [`git.rs`](https://github.com/tett23/aleph/blob/6498279/src-tauri/src/git.rs#L579) 5、`relative.rs` 4、`git/identity.rs` 2 |
| UNIX ソケット | 1 | 7 | [`llama.rs:274`](https://github.com/tett23/aleph/blob/6498279/src-tauri/src/llama.rs#L274)、`llama/fake_server.rs` 6 |
| `flock` | 7 | 0 | [`font_output/publish.rs`](https://github.com/tett23/aleph/blob/6498279/src-tauri/src/font_output/publish.rs#L50-L69) |
| プロセスグループと `kill` | 4 | 1 | [`connectors.rs`](https://github.com/tett23/aleph/blob/6498279/src-tauri/src/connectors.rs#L1263-L1273) 2、`stall.rs:357` 2、`ktav_library.rs:1822` |
| `O_NOFOLLOW` で開く | 3 | 0 | [`font_import.rs:100`](https://github.com/tett23/aleph/blob/6498279/src-tauri/src/font_import.rs#L97-L106) |
| Apple のフレームワークのリンク | 2 | 0 | [`fsevents.rs`](https://github.com/tett23/aleph/blob/6498279/src-tauri/src/fsevents.rs#L47-L66) |

ログに出ない問題も、コードから読める。数は下限であり、コンパイルが通った後のリンクとテストの失敗は確かめられていない。

- `extern "C"` で宣言した `kill`（[`connectors.rs:1208`](https://github.com/tett23/aleph/blob/6498279/src-tauri/src/connectors.rs#L1208-L1228)）と `openat` などは、コンパイルを通ってもリンクで失敗する（推測。リンクまで進んだ実行は無い）。
- `#!/bin/sh` のスクリプトを書く箇所が 15 ファイルに 41 個ある。一つは製品が書き出す `docker.sh`（`publication_library.rs:1310`）で、残りはテストの偽の道具と入力である。`/usr/bin/curl`（`connectors.rs:22`）と `$SHELL -l -c 'command -v …'`（`connectors.rs:1149`）は製品のコードにある。
- [`guard.rs:469`](https://github.com/tett23/aleph/blob/6498279/src-tauri/src/guard.rs#L468-L471) は `golem new` の名前から `/` だけを拒む（[ADR 0203](0203-check-every-argument-of-golem-and-shem.md) I9）。Windows では `\` と `:` も区切りになる。
- unix でない OS の分岐がすでに 6 ファイルにある。`fsops.rs:384` と `tree_move.rs:365` は `Unsupported` で拒む。[`tree_move/recovery.rs:28`](https://github.com/tett23/aleph/blob/6498279/src-tauri/src/tree_move/recovery.rs#L18-L35) は同一性を常に `(0, 0)` にするので、すべてのファイルが同じと判定される。`#[cfg(unix)]` は、テストに付いたものを含めて 28 か所にある。
- `relative` は 8 ファイル（`project_init`、`assistant_project`、`font_output`、`font_output/publish`、`ktav_compose`、`ktav_library`、`resource_library/templates`、`visual_regression`）が 102 か所で使う。`exchange` は [`publish.rs:247`](https://github.com/tett23/aleph/blob/6498279/src-tauri/src/font_output/publish.rs#L244-L251) だけが使い、前の `build` と新しい成果物を一度に入れ替える（[ADR 0178](0178-check-font-licenses-and-digests-before-output.md) I4）。

手元の検査、依存、Windows の API について確かめたことは、次のとおりである。

- 手元の Mac で `cargo check --lib --target x86_64-pc-windows-msvc --locked --offline` を動かすと、`libz-sys v1.1.33` のビルドが `stdio.h` を見つけられずに止まる。`src-tauri` の全体は手元では検査できない。
- `windows-sys = "=0.61.2"` だけに依存する別のクレートは、同じ Mac で `cargo +1.100.1 check --target x86_64-pc-windows-msvc --offline` が通った。`NtCreateFile`、`GetFileInformationByHandleEx` と `FILE_ID_INFO`、`std::os::windows::fs::OpenOptionsExt`、`File::lock`、`symlink_file` を呼ぶコードで確かめた。`windows-sys 0.61.2` は `Cargo.lock` にあり、Windows では `tempfile`、`zip`、`rfd`、`muda` など 8 個のクレートが使う（`cargo tree --target x86_64-pc-windows-msvc -i windows-sys@0.61.2 --depth 1`）。macOS の依存木には現れない。
- Rust 1.100 の標準ライブラリのソースで、`File::lock` は 1.89 から安定で Windows では `LockFileEx` を呼ぶこと、`MetadataExt::file_index` と `volume_serial_number`、`std::os::windows::net` は不安定であることを確かめた。ディレクトリのハンドルに `LockFileEx` が使えるかは、文書[^lk]では確かめられなかった。
- `NtCreateFile` は、`RootDirectory` にディレクトリのハンドルを渡すと、名前をそのディレクトリからの相対として開く。`FILE_FLAG_OPEN_REPARSE_POINT` は再解析ポイントを辿らずに開く[^nt]。
- `FILE_RENAME_INFO` は、`RootDirectory` が NULL で名前が一つのとき同じディレクトリの中で改名し、`ReplaceIfExists` で置き換えるかを決める[^ri]。二つの項目を一度に入れ替える API は、調べた範囲では見つからなかった。ファイルの同一性は、ボリュームの通し番号とファイルの識別子の組で比べる。ReFS では 64 ビットの識別子は一意でなく、`FILE_ID_INFO` の 128 ビットを使う[^id]。

## 案の比較

OS の違いを置く場所は、各ファイルに `cfg` を置く案と、一つのモジュールに閉じる案を比べた。前者は変更が小さいが、31 ファイルに Windows の `unsafe` と判断が散り、弱めた分岐（`recovery.rs:28` のようなもの）を見つけにくい。後者は呼び出しの書き換えが要るが、等価か拒むかの判断が一か所に集まり、検査のスクリプトで境界を守れる。後者を採る。

進め方は、等価な実装をすべて作ってから緑にする案と、まず拒んで緑にし、緑になった CI の下で等価な実装を足す案を比べた。前者は、Windows で一度も動かしたことのない 1000 行ほどの `unsafe` を、赤い CI の往復だけで仕上げることになり、その間にマージされるほかの変更が Windows を壊しても見つからない。後者は、Windows でしばらく使えない機能が残るが、Windows の版は配っていないので失うものが無い。後者を採る。

Windows の API の宣言は、`windows-sys` を直接の依存にする案と、`extern "system"` を手で書く案を比べた。手で書く案は依存の行を足さないが、`OBJECT_ATTRIBUTES` などの構造体の誤りをコンパイラが見つけられない。`windows-sys` はすでに `Cargo.lock` にあり、新しいクレートを足さないので、`[target.'cfg(windows)'.dependencies]` に同じ版を書く。これは `objc2` を「すでに木にある」として直接の依存にした扱いと同じである。

## 実装すること

`src-tauri/src/platform/` を足し、`std::os::unix`、`std::os::fd`、`std::os::windows`、`libc`、`windows_sys`、`extern` の宣言をここに集める。`platform` は `std` と `windows-sys` だけに依存し、`crate::` を参照しない。`project_init/relative.rs` は `platform/relative/unix.rs` へ移し、`project_init::relative` は再エクスポートにして呼び出しの 102 か所を変えない。unix の側は今のコードを移すだけにし、macOS の動作を変えない。

`platform` の外に今ある OS ごとのコード（`fsops.rs`、`tree_move.rs`、`zipout.rs`、`models.rs`、macOS だけのモジュールなど）は、`scripts/check-platform-boundary.allow` に挙げて残す。この一覧は減らすことだけを許す。`recovery.rs:28` と `tree_move.rs:469` の弱めた分岐は、第一段で `FileId` に置き換える。

### 機能ごとの決定

| 機能 | Windows での扱い | 段 |
| --- | --- | --- |
| パスのバイト列 | UTF-8 の文字列として渡す。UTF-8 にできないパスは誤りにする | 1 |
| ファイルの同一性と時刻 | `FILE_ID_INFO` と `FILE_BASIC_INFO` をハンドルから読む `FileId` と `Stamp` | 1 |
| 辿らずに開く（`font_import`） | `FILE_FLAG_OPEN_REPARSE_POINT` で開き、再解析ポイントなら拒む | 1 |
| 実行権（`0o755`、`0o111`） | 対象なし。実行できるかは、通常のファイルで拡張子が `exe` であることで決める | 1 |
| `0o600` と `0o700` | 親の ACL を継ぐ。秘密を置く呼び出し（コネクタ、`llama`）は機能ごと拒む | 1 |
| `golem new` の名前 | `\` と `:` を含む名前、末尾が `.` か空白の名前も拒む | 1 |
| ファイルの監視と WebKit のプロセスの停止（`stall`） | 監視は始めずに `watch_roots` が `false` を返す。保存は今もディスクを先に確かめる。`stall` の `kill` は `cfg(target_os = "macos")` に入れる | 1 |
| アシスタント（コネクタ、`llama`、プロセスグループ、UNIX ソケット） | 拒む。別の ADR で決める | 1 |
| `relative` の全部 | 第一段は拒む。第二段で `NtCreateFile` と `FILE_RENAME_INFO` による等価な実装にする | 1、2 |
| 排他ロックと `build` の入れ替え | 第一段は拒む。第二段で、`FileId` を名前にしたロックのファイルをキャッシュに置いて `File::lock` を取り、その下で前の `build` を決まった名前へ退けて新しいものを置く。ロックを取ったときに `build` が無く退けたものがあれば戻す | 1、2 |

拒む関数は `platform::unsupported(機能)` の誤り（`ErrorKind::Unsupported`、文は「Windows の Aleph では、まだ <機能> を使えません。macOS の Aleph で行ってください」）を返す。成功を返して何もしない実装は、表で「対象なし」としたものだけに許す。

### 段と作業の単位

第一段は `app-windows` を緑にする。最初に P0 をマージし、その後の四つはファイルが重ならないので、別々の PR で並行して進める。どの PR も `app-windows` のほかの検査がすべて通ることをマージの条件とする。第一段が終わって `app-windows` が main で成功したら、`app-windows` をマージの条件に戻す。行数は変える行の見積もりである。コンパイルが通った後に Windows で落ちるテストの修正（GE）は、数が分からない。

| 単位 | ファイル | 行 |
| --- | --- | --- |
| P0 | `platform/`（`relative` の Windows 側は拒むだけ）、`Cargo.toml`、`lib.rs` の `mod`、`EntryKind` への書き換え（8 ファイル、約 25 か所）、検査のスクリプトと CI | 450 |
| GA | `project_init*`、`assistant_project.rs`、`resource_library/*`、`visual_regression*` | 200 |
| GB | `font_output*`、`font_import.rs`、`ktav_compose.rs`、`ktav_library.rs`、`sofel_specimen.rs`、`panini.rs` | 260 |
| GC | `connectors.rs`、`llama*`、`models.rs`、`assistant.rs`、`stall.rs` | 180 |
| GD | `git*`、`plugin_approval.rs`、`watchfs.rs`、`fsevents.rs`、`lib.rs`、`tree_move*`、`fsops.rs`、`guard.rs`、`dropcopy.rs`、`chapter_export.rs`、`mdconvert/tests.rs`、`emet_wasm.rs`、`process.rs` | 300 |

第二段は、緑になった後のふつうの PR である。W1 は `relative` の Windows 側（約 600 行、テストを含む）、W2 は偽の道具（約 250 行と 15 ファイルのテスト）、W3 はシンボリックリンクのテスト（約 120 行）、W4 は排他ロックと `build` の入れ替え（約 200 行、W1 の後）である。W1、W2、W3 は互いに独立している。

### Windows で動かさないテストと確かめ方

第一段で Windows から外すテストは、`#[cfg(unix)]` の直前の行に `// windows-pending: ADR 0336 <理由>` を書く。外したテストは macOS の CI で今のとおり動くので、[ADR 0211](0211-run-every-numbered-check-in-ci.md) の「番号付きの検査を CI で動かす」は保たれる。実行時にスキップするテストは足さないので、[ADR 0297](0297-zero-test-skip-budget.md) の数は変わらない。mode のビットそのものを確かめるテストのように Windows に対象が無いものは、`// unix-only: <理由>` と書き、数えない。`scripts/count-windows-pending.sh` は、`windows-pending` の印と `platform::unsupported(` の呼び出しを数えて出す。[docs/budgets.md](../budgets.md) に「Windows で保留の機能とテスト（件）`<=` 値」の行を足し、値は第一段を終えたときの数にして、第二段の PR ごとに下げる。

偽の道具は、第二段で `platform::testkit::fake_tool(dir, name, script)` に集める。unix では今と同じ `#!/bin/sh` のファイルを `0o755` で作る。Windows では Git for Windows の `sh.exe` にスクリプトを渡す `name.cmd` を作り、`sh.exe` が無ければテストを失敗させる。シンボリックリンクは `platform::testkit::symlink` で作り、作れなければ失敗させる。

確かめ方は二つである。手元では `scripts/check-windows-platform.sh` が、`platform` だけを `#[path]` で含む一時のクレートを作り、`cargo check --target x86_64-pc-windows-msvc` と `cargo clippy` を通す。`platform` の外のコードと、リンク、実行は `app-windows` でだけ確かめる。`app-windows` は今の二つの手順（`cargo test --target x86_64-pc-windows-msvc --locked`、`cargo build --release --target x86_64-pc-windows-msvc --locked`）を変えない。

## 実装しないこと

- Windows でのアシスタント、ファイルの監視（`ReadDirectoryChangesW`）、秘密を置くフォルダの ACL の設定。それぞれ別の ADR で決める。
- 画面へ渡すパスの形（[ADR 0334](0334-normalize-windows-paths-for-the-screen.md) で決める）。`scripts/check-platform-boundary.allow` に挙げた既存のコードを `platform` へ移すこと。
- `app-windows` のジョブの分割、手順の省略、実行時のスキップ。[ADR 0250](0250-native-windows-ci.md) の残り（同梱の手順、インストーラーの試験）。

## 型とデータ構造

```rust
// platform。unix と windows で同じ署名にする。relative は今の関数のまま entry_kind だけ EntryKind を返す
pub enum EntryKind { File, Directory, Link, Other }
pub struct FileId { volume: u64, index: u128 }         // unix では dev と ino
pub struct Stamp { id: FileId, len: u64, attributes: u32, modified: i128, changed: i128 }
pub fn file_id(file: &File) -> io::Result<FileId>;     pub fn stamp(file: &File) -> io::Result<Stamp>;
pub fn open_nofollow(path: &Path) -> io::Result<File>; pub fn is_executable(path: &Path) -> bool;
pub fn create_private_file(path: &Path) -> io::Result<File>; pub fn create_private_dir(path: &Path) -> io::Result<()>;
pub fn path_bytes(path: &Path) -> io::Result<Vec<u8>>; pub fn path_from_bytes(bytes: &[u8]) -> io::Result<PathBuf>;
pub fn lock_dir(dir: &File, cache: &Path) -> io::Result<DirLock>; pub fn unsupported(feature: &str) -> io::Error;
```

## 不変条件

- I1: `src-tauri/src` のうち `platform/` と `scripts/check-platform-boundary.allow` のファイルを除くコードに、`std::os::unix`、`std::os::fd`、`std::os::windows`、`libc::`、`windows_sys::`、`extern "C"`、`extern "system"` が現れない。
- I2: `platform` の Windows の側の関数は、「機能ごとの決定」の表で等価か対象なしとしたものを除き、`ErrorKind::Unsupported` を返す。
- I3: `file_id` は、同じファイルを二度開くと等しく、同じ名前に置き換えた別のファイルでは異なる。
- I4: `golem new` の名前の検査は、Windows で `\`、`:` を含む名前と、末尾が `.` か空白の名前を拒む。
- I5: Windows の `relative` の操作は、渡した名前が再解析ポイントなら辿らず、保持したディレクトリを指していたパスを別のフォルダに差し替えた後も、保持したディレクトリの中で起きる。
- I6: `lock_dir` は、同じディレクトリのロックを二つの持ち主に同時に渡さない。
- I7: Windows の `build` の入れ替えは、二つの改名のどこで止まっても、次にロックを取った後の `build` が、前の成果物の全体か新しい成果物の全体である。
- I8: `fake_tool` で作った道具は、空白、引用符、日本語を含む引数を、渡したとおりに受け取る。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `platform` の外に `use std::os::unix::fs::PermissionsExt;` を足す | 検査が失敗する | I1 |
| Windows で `relative::directory`（第一段） | `Unsupported` | I2 |
| 同じファイルを二度開く。消して同じ名前で作り直す | 前者は `FileId` が等しく、後者は異なる | I3 |
| `a\b`、`C:x`、`name.`、`name`（Windows） | 前の三つを拒み、最後を通す | I4 |
| 名前がジャンクション。親のパスに別のフォルダを置いてから `new_file` | 前者は開かずに誤り、後者は保持したフォルダにできる | I5 |
| ロックを持ったまま、もう一度取る | 二度目は前のロックを離すまで返らない | I6 |
| 前の `build` を退けた直後に止める | 次のロックの後、`build` は前の成果物 | I7 |
| 引数 `a b`、`"q"`、`日本語` | 三つとも同じ文字列で届く | I8 |

## 受けいれ条件

- A1: `app-windows` の `cargo test --target x86_64-pc-windows-msvc --locked` と `cargo build --release --target x86_64-pc-windows-msvc --locked` が成功する。
- A2: macOS の `cargo test --locked` が通り、動いたテストの件数が変更の前より減らない。
- A3: `sh scripts/count-windows-pending.sh` の出す数が、別の ADR に送ったアシスタントと監視の分だけになる。

## テスト設計

`scripts/check-platform-boundary.test.ts` の `adr0336_i1_…` は、禁じた語を含むファイルと一覧にあるファイルで検査の結果を確かめる。`platform` のテストは `adr0336_i2_…`（Windows だけ）と `adr0336_i3_…`（両方の OS）を持ち、`guard.rs` に `adr0336_i4_…` を足す。第二段では、W1 が `adr0336_i5_…`、W4 が `adr0336_i6_…` と `adr0336_i7_…`、W2 が `adr0336_i8_…` を、それぞれ Windows と macOS の両方で動く形で足す。I7 は、二つの改名の間に誤りを差し込める関数を分けて確かめる。A1 と A2 は CI の結果で、A3 は予算の検査で確かめる。

## トレードオフ

第一段の後も、Windows ではプロジェクトの初期化、フォントを確かめた出力の公開、合成フォント、アシスタントが使えない。黙って弱く動かすより、誤りの文で拒むほうを選んだ。

`0o600` と `0o700` を親の ACL に任せるので、ほかの利用者が書けるフォルダにプロジェクトを置くと、Git の設定の一時ファイルなどがその ACL に従う。利用者のプロファイルの下の既定の ACL は確かめていない。秘密を置く経路を拒むことで、影響を秘密でないファイルに限る。

Windows の `build` の入れ替えは一度の操作ではないので、二つの改名の間にほかのプロセスが `build` を見ると無い。Aleph の中ではロックで隠し、止まった後は次のロックで戻すが、外の道具からは一瞬見える。

`platform` へ移すので、macOS のバイナリは同じにならない。同じにするのは動作であり、A2 で確かめる。手元では `platform` しか検査できないので、ほかのコードの Windows の誤りは CI の往復で見つける。

偽の道具を `sh.exe` と `cmd` で動かす方法が引数をそのまま渡せるかは、確かめていない。I8 のテストが Windows で通らなければ、偽の道具を Rust の実行ファイルにする案を別の ADR で決める。

## 参考文献

[^nt]: Microsoft Learn, [NtCreateFile function (winternl.h)](https://learn.microsoft.com/en-us/windows/win32/api/winternl/nf-winternl-ntcreatefile)、[CreateFileW function (fileapi.h)](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-createfilew)
[^ri]: Microsoft Learn, [FILE_RENAME_INFO structure (winbase.h)](https://learn.microsoft.com/en-us/windows/win32/api/winbase/ns-winbase-file_rename_info)、[FILE_RENAME_INFORMATION structure (ntifs.h)](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/ntifs/ns-ntifs-_file_rename_information)
[^id]: Microsoft Learn, [BY_HANDLE_FILE_INFORMATION structure (fileapi.h)](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/ns-fileapi-by_handle_file_information)
[^lk]: Microsoft Learn, [LockFileEx function (fileapi.h)](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-lockfileex)
