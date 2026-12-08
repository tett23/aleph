# ADR 0204: webview から `.git` の中とグローバルの Git の名前を黙って書かせない

Status: accepted-pending

## 文脈

Aleph の webview は、ワークスペースの中のファイルを、Rust のコマンドを通して書く。
Rust は、書く先がワークスペースなどの範囲の中かを `guard::Reach::check` で確かめる ([ADR 0042](0042-ipc-trust-boundary.md)、[ADR 0048](0048-paths-in-arguments-and-data-files.md))。
範囲の外へ書くのは、書き手がネイティブのダイアログで選んだときだけとした ([ADR 0050](0050-paths-the-writer-chooses.md))。

2026-12-08 のセキュリティの監査 ([docs/audits/2026-12-08-security-audit.md](../audits/2026-12-08-security-audit.md)) は、この範囲に二つの穴を指摘した。
一つめ (指摘 2) は、ワークスペースの中の `.git/` に webview から書けることである。
`.git/config` に `core.fsmonitor` を書くと、書き手が後でそのフォルダで git のコマンドを使ったときに、書かれたコマンドが走る。
remote の URL を書き換えて、Aleph の push で原稿を別の接続先へ送らせる経路にもなる。
二つめ (指摘 4) は、グローバルの Git の設定の `user.name` と `user.email` を、確認なしで webview から書けることである。
これは、書き手のすべてのリポジトリの署名を黙って変える。

どちらも、webview でスクリプトが走ったときの被害を広げる穴である。
この ADR は、`.git` の中への書き込みを拒み、グローバルの名前の保存にネイティブの確認を挟む。

## 調査した事項

確かめたのは、コミット [626bca1](https://github.com/tett23/aleph/tree/626bca1) のコードである。

### 範囲の検査

- `Reach::check` は、パスを解決してルートの下にあるかだけを見る ([src-tauri/src/guard.rs:137-168](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/guard.rs#L137-L168))。
  `.git` を除く処理は無い (`rg -c '\.git' src-tauri/src/guard.rs` は 0 件)。
- 書き込みの検査 (`Access::Write`) は、`src-tauri/src/lib.rs` の 28 の箇所が使う (`git show 626bca1:src-tauri/src/lib.rs | grep -c "WR)"` は 28)。
  ファイルの操作の `write_text`、`make_dir`、`create_entry`、`rename_path`、`move_path`、`remove_path`、`copy_file`、`write_bytes` などと、ライブラリのコマンド (360 行から 806 行) が含まれる。
  ほかに `mdconvert.rs`、`dropcopy.rs`、`git.rs` も同じ検査を通る。
- Aleph の TypeScript の側は、`.git` の下にファイルを書かない。
  ファイルツリーは、設定の「隠しファイルを表示」を入れない限り、`.` で始まる名前を出さない ([src-tauri/src/fsops.rs:22-26](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/fsops.rs#L22-L26))。
- Git の操作の側には、すでに同じ考えの検査がある。
  `literal_path` は、パスの成分が大文字と小文字を区別せずに `.git` に等しいものを拒む ([src-tauri/src/git.rs:348-350](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/git.rs#L348-L350))。
  macOS の既定のファイルシステム (APFS) は大文字と小文字を区別しないので、`.GIT/config` も `.git/config` と同じファイルになる。

### グローバルの名前の保存

- `git_save_global_identity` は、`may()` もネイティブの確認も通らずに `git::save_global_identity` を呼ぶ ([src-tauri/src/lib.rs:1649-1656](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/lib.rs#L1649-L1656))。
  引数は `target`、`name`、`email` で、`Result<git::Identity, git::Error>` を返す。
  TypeScript の側は `app/git-ipc.ts` の `saveGlobalIdentity` が `GitIdentity` として受ける ([app/git-ipc.ts:49](https://github.com/tett23/aleph/blob/626bca1/app/git-ipc.ts#L49))。
- 書く先は、Rust が求めたグローバルの設定 (`~/.gitconfig` か XDG の設定) と一致するものに限られる。
  書く鍵は `user.name` と `user.email` だけで、改行と NUL は拒む ([src-tauri/src/git/identity.rs:109-121](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/git/identity.rs#L109-L121)、[:134-137](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/git/identity.rs#L134-L137)、[:155-160](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/git/identity.rs#L155-L160)、[:174](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/git/identity.rs#L174))。
- 画面の側は、設定の「Git」の節の「グローバルに保存」のボタンが呼ぶ ([app/git-settings.ts:45-52](https://github.com/tett23/aleph/blob/626bca1/app/git-settings.ts#L45-L52)、[:89](https://github.com/tett23/aleph/blob/626bca1/app/git-settings.ts#L89))。
  保存に成功すると、返った値で欄を描き直し、「保存しました」と出す。
- ネイティブの確認は、`confirm(app, title, message, ok)` が出す ([src-tauri/src/lib.rs:1399-1409](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/lib.rs#L1399-L1409))。
  実行ファイルのパスを変える `set_binary` が、書く前にこれを呼び、やめたときは `None` を返す ([src-tauri/src/lib.rs:1589-1603](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/lib.rs#L1589-L1603))。

## 実装すること

### `.git` の中への書き込みを拒む

`Reach::check` は、`Access::Write` のとき、次のどちらかに当てはまるパスを拒む。

- 渡されたパスの、範囲のルートより下の成分のどれかが、大文字と小文字を区別せずに `.git` に等しい。
- 解決したパスの、範囲のルートより下の成分のどれかが、大文字と小文字を区別せずに `.git` に等しい。

成分を範囲のルートより下で数えるのは、ルートそのものの位置によって範囲の全体が書けなくなることを避けるためである。

解決したパスも見るのは、ワークスペースの中のシンボリックリンクが `.git` を指すときにも拒むためである。
拒んだときの誤りの文は、範囲の外と区別して「Git の管理ディレクトリ (.git) の中には書けません：<パス>」とする。
読み込み (`Access::Read`) は変えない。

`.git` を含むパスは、ゴミ箱 (`trash`) の中でも書き込みを拒む。
そのほかの、ゴミ箱と設定のディレクトリへの扱いは変えない。

### グローバルの名前の保存に確認を挟む

`git_save_global_identity` は `AppHandle` を受け、書く前に `confirm` でネイティブの確認を出す。
返す型は `Result<Option<git::Identity>, git::Error>` に替え、`app/git-ipc.ts` の `saveGlobalIdentity` も `GitIdentity | null` を受ける。
確認の題は「Git のグローバルの設定を変える」、文は「すべてのリポジトリの既定の名前とメールアドレスを <名前> <<メール>> にしますか。保存先：<パス>」、押すボタンは「保存する」とする。
名前かメールアドレスの欄が空のときは、文の中のその値を「(空)」と書く。
書き手がやめたときは、何も書かずに `None` を返す。
書き手が押したときは、いまのとおり書き、保存した後の値を `Some` で返す。

画面の側は、`null` が返ったとき、入れた値を欄に残し、「保存しませんでした」と出す。
`null` を返すのはグローバルの保存だけで、リポジトリの保存の扱いは変えない。

## 実装しないこと

- `.git` の中を読むことを拒むこと。
  Aleph の機能のいくつか (隠しファイルを表示したときのツリー、検索) は読めることに頼る。
  読むだけでは、git のコマンドを走らせる経路にならない。
- `.gitignore`、`.gitattributes`、`.gitmodules` への書き込みを拒むこと。
  これらはパスの成分が `.git` に等しくないので、この ADR の検査に掛からない。
  `.gitattributes` の filter は `.git/config` の定義が無ければ走らないので、`.git` を守れば足りる。
- リポジトリの設定の `user.name` と `user.email` の保存 (`git_operation` の `saveIdentity`、[src-tauri/src/git.rs:267](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/git.rs#L267)) に確認を挟むこと。
  書く先が Rust の求めたリポジトリの `.git/config` に限られ、ワークスペースの外に及ばないためである。
- `Reach` を通らない、Rust だけが書くファイル (設定の `config.json` など) を変えること。
- `.git` という名前を持たないリポジトリの形を拒むこと。
  git は、`HEAD`、`objects/`、`refs/` を持つフォルダを bare のリポジトリとして読むので、ワークスペースの中にそれらと `config` を書けば、`core.fsmonitor` を持つリポジトリを `.git` なしで作れる。
  ファイルの名前だけでは普通の原稿と区別できないので、この ADR では拒まない。
  書き手がそのフォルダで git を使わない限り、書かれたコマンドは走らない。

## 不変条件

- I1: パスの成分のどれかが大文字と小文字を区別せずに `.git` に等しいとき、`Reach::check(p, Access::Write)` は誤りを返す。
- I2: 解決したパスの成分のどれかが大文字と小文字を区別せずに `.git` に等しいとき、`Reach::check(p, Access::Write)` は誤りを返す。
- I3: 渡されたパスと解決したパスのどちらの成分にも `.git` に等しいものが無いとき、`Reach::check` の結果はこの ADR の前と同じである。
- I4: `Reach::check(p, Access::Read)` の結果は、この ADR の前と同じである。
- I5: グローバルの名前の保存で、書き手が確認をやめたとき、グローバルの設定のファイルの中身は変わらず、コマンドは `None` を返す。
- I6: グローバルの名前の保存で、書き手が確認を押したとき、この ADR の前と同じ値が書かれ、コマンドは保存した後の値を返す。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| ワークスペースの `.git/config` に書く | 拒む | I1 |
| ワークスペースの `.GIT/config` に書く | 拒む | I1 |
| ワークスペースの `sub/.git/hooks/pre-commit` に書く | 拒む | I1 |
| ワークスペースの `.git` そのものを消す | 拒む | I1 |
| ワークスペースの `link/config` に書く。`link` は `.git` へのシンボリックリンク | 拒む | I2 |
| ワークスペースの `.gitignore` に書く | 許す | I3 |
| ワークスペースの `a.git/x` (成分は `a.git`) に書く | 許す | I3 |
| ワークスペースの `.git/config` を読む | いまのとおり許す | I4 |
| 範囲の外の `/tmp/x` に書く | いまのとおり拒む | I3 |
| グローバルの保存で確認をやめる | ファイルは変わらず `None` | I5 |
| グローバルの保存で確認を押す | 書かれて `Some` | I6 |

## 受けいれ条件

- A1: macOS のデバッグ版で、設定の「Git」の節から「グローバルに保存」を押すと確認のダイアログが出て、「やめる」では `~/.gitconfig` が変わらず、「保存する」では変わる。

## テスト設計

I1 から I4 は、`src-tauri/src/guard.rs` のテストで、一時のディレクトリに作ったワークスペースと `.git` とシンボリックリンクを使い、境界の表の行ごとに `Reach::check` を呼んで確かめる。
テストの名前は `adr0204_i1_…` の形にする。

I5 と I6 は、確認の答えとグローバルの設定の先を引数に取る関数に保存の判断を切り出し、一時のディレクトリをグローバルの設定の先にして、答えごとにファイルの中身と返り値を確かめる。
画面の側の `None` の扱いは、`app/git-settings.ts` の保存の関数を差し替えるテストで、欄の値が残り「保存しませんでした」と出ることを確かめる (`ADR 0204 I5: …`)。

A1 は手で確かめる。
`~/.gitconfig` を書き換えるので、メンテナーの許しを得てから、元の中身を控えて行い、終えたら戻す。

1. macOS のデバッグ版で設定の「Git」の節を開き、名前を変えて「グローバルに保存」を押す。確認のダイアログが出ることを確かめる (A1)。
2. 「やめる」を押し、`~/.gitconfig` の `user.name` が変わらず、欄に入れた値が残ることを確かめる (A1)。
3. もう一度押して「保存する」を押し、`~/.gitconfig` の `user.name` が変わることを確かめる (A1)。

## トレードオフ

- 書き手が Aleph のツリーから `.git` の中のファイルを直したいときに、直せなくなる。
  隠しファイルを表示したうえで `.git` を直す使い方は Aleph の目的の外であり、ほかのエディタで直せる。
- `.git` という名前を持たない bare のリポジトリの形は残る (「実装しないこと」)。
  `.git` を拒むことで、書き手がふだん git を使うリポジトリの設定は守れる。
- グローバルの保存のたびに確認が一つ増える。
  グローバルの名前を変えることはまれで、すべてのリポジトリに及ぶので、確認の手間は釣り合う。

## 参考文献

- [docs/audits/2026-12-08-security-audit.md](../audits/2026-12-08-security-audit.md)
- [ADR 0042: IPC の信頼の境界と CSP](0042-ipc-trust-boundary.md)
- [ADR 0048: 引数とデータのファイルのパスをワークスペースの中に限る](0048-paths-in-arguments-and-data-files.md)
- [ADR 0050: 書き手が選んだパスだけを、範囲と実行ファイルに足す](0050-paths-the-writer-chooses.md)
- [Git のドキュメント: core.fsmonitor](https://git-scm.com/docs/git-config#Documentation/git-config.txt-corefsmonitor)
