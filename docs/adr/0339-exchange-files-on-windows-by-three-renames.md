# ADR 0339: Windows では、二つのファイルの入れ替えを三つの改名で行い、中断した分を戻す

Status: accepted-pending

## 文脈

ツリーの移動（[ADR 0100](0100-move-tree-files-and-folders.md)）、改名（[ADR 0071](0071-update-path-references-on-rename.md)）、外で移した項目への参照の追従（[ADR 0108](0108-follow-moves-made-outside.md)）、Markdown などから原稿への変換は、Windows の Aleph では動かない。
どれも、すでにあるファイルを書き換えるときに二つのファイルを一度に入れ替えるが、Windows にはその API が見つからず、始める前に拒んでいるからである（[ADR 0336](0336-confine-os-differences-and-refuse-what-windows-cannot-keep.md)）。
この拒否のために、17 件のテストを Windows で動かしていない。

この ADR は、途中で止まっても原稿を失わないという macOS と同じ性質を、Windows でどう満たすかを決める。

## 調査した事項

Aleph は [c8f40a1](https://github.com/tett23/aleph/tree/c8f40a12f3e84df69c0dc658351c01d580a5df40) を読んだ。
Windows の実機では何も動かしていない。

### 今の書き換えの手順

- [`write_checked`](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/tree_move.rs#L361-L414) は、新しい本文を同じフォルダの一時ファイルに書き、元のファイルと入れ替える。入れ替えの後、一時ファイルの名前に移った元の本文を読み、計画のときと違えば入れ替えを戻す。確かめてから入れ替えるまでの間に入った、外のアプリの編集を失わないためである。
- [復旧の記録](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/tree_move/recovery.rs#L41-L49) は、移動の前後のパスと、書き換えるファイルごとの前後の本文を持つ（[ADR 0265](0265-require-a-complete-rename-plan-and-persistent-recovery.md)）。中断すると、[次の移動か改名の前に](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/tree_move/recovery.rs#L107-L172)これを読んで元へ戻す。
- 復旧は、ファイルの今の本文が、書き換えの前とも後とも違うときは競合とし、何も戻さない。ファイルが無いときも、書き換えの前にあったものなら競合になる。
- 変換は、[記録を付けずに](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/mdconvert.rs#L430-L431)書き換える。
- 同じワークスペースでの二重の実行は、[プロセスの中の一覧](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/tree_move.rs#L756-L767)だけで防ぐ。二つ目の Aleph の起動を防ぐ仕組みは、`src-tauri` に見つからなかった。

### Windows で違うこと

- 既存の項目を置き換えない改名 [`rename_new`](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/platform/windows.rs#L121-L138) は、Windows でも実装してあり、テストがある。
- NTFS では、ファイルの識別子は削除するまで変わらない[^id]。移動した項目を識別子で見分ける今の方法は、NTFS で使える。
- 開いたファイルを含むフォルダは改名できない[^rename]。プロセスの作業フォルダも、そのプロセスが動いている間は移動も改名もできない[^cwd]。Golem LSP は[プロジェクトのフォルダを作業フォルダにして](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/lsp.rs#L91-L97)動くので、プロジェクトを含むフォルダの移動は、LSP が動いている限り失敗すると読める。
- 記録を書く処理は、[フォルダを `File::open` で開いて同期する](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/tree_move/recovery.rs#L82-L88)。Windows でフォルダを開くには `FILE_FLAG_BACKUP_SEMANTICS` が要り[^create]、`File::open` はこれを付けないので失敗する。開けたとしても、ディスクへ書き出す `FlushFileBuffers` は書き込みの権限を求め[^flush]、フォルダに使えるかは文書に無い。
- `std::fs::remove_file` は、Windows でも読み取り専用のファイルを消す（Rust 1.100.1 の標準ライブラリのソース）。

### 試した結果

macOS の `exchange` を下の「入れ替え」の三つの改名に置き換え、「復旧」の表の扱いを足した試しの版を作り、macOS で動かした。
`tree_move` の今のテスト 21 件と、入れ替えのテスト 1 件はすべて通った。
三つの書き換えのそれぞれで、1 つ目と 2 つ目の改名の後に止まった状態を作るテストも、復旧で元のパスと内容に戻り、控えは残らなかった。
Windows での動作と、二つの Aleph のロック、起動時の処理は試していない。

## 案の比較

| 案 | 中断したときの状態 | 判断 |
| --- | --- | --- |
| 三つの改名で入れ替える | 元のファイルが、決まった名前で同じフォルダに残る | 採る。すでにテストのある `rename_new` だけで書け、呼び出し側の手順が変わらない |
| `ReplaceFileW` | 途中の失敗では、元のファイルが控えの名前にだけ残ることがある[^replace] | 採らない。復旧の処理が同じだけ要る。元のファイルの ACL を引き継ぐ利点はある |
| Transactional NTFS | 無い | 採らない。Microsoft が、将来の版に無いかもしれないとして代わりの手段を勧めている[^txf] |
| ファイルに直に上書きする | 本文が途中で切れる | 採らない |

## 実装すること

### 入れ替え

Windows の `platform::exchange(a, b)` は、次の順に改名する。
**控え** は、`a` と同じフォルダの `.aleph-previous-<a の名前>` をいう。

1. `a` を控えに改名する。
2. `b` を `a` に改名する。
3. 控えを `b` に改名する。

どの改名も既存の項目を置き換えない。
2 か 3 が失敗したら、済んだ改名を逆の順に戻してから誤りを返す。
控えがすでにあれば 1 が失敗し、何も変わらない。
控えが残るときは、誤りの文に控えのパスを入れる。

戻す改名も失敗すると、誤りを返したのに `a` が元のままでないことがある。
そこで `write_checked` は、入れ替えの誤りの後に `a` を読み、元の本文でなければ「書き換えた」と扱う。
すると巻き戻しがそのファイルも対象にし、戻せなければパスを知らせて記録を残す。

`check_atomic_renames` と、それによる拒否は消す。

### 復旧

復旧は、競合を調べる前に、記録にあるファイルごとに控えを調べる。
フォルダごと移した後かもしれないので、移動の前と後の両方のパスで調べる。

| ファイル | 控え | 扱い |
| --- | --- | --- |
| 無い | ある | 控えを元の名前に戻す |
| ある | 書き換えの前か後の本文と同じ | 競合が一つも無いと分かった後で、控えを消す |
| ある | どちらとも違う | 競合とし、控えのパスも知らせる |

その後は、今の復旧の手順をそのまま行う。
新しい本文を書いた一時ファイルは、今の macOS と同じく、中断すると残ることがある。

Aleph の起動時にも、登録したワークスペースの記録を読み、1 行目の扱いだけを行う。
次の移動まで待つと、それまで原稿や `manifest.toml` が無いように見えるからである。

変換も、移動と同じ記録を付けて書き換える。
記録が無いと、控えを元に戻す手がかりが無いからである。

### 二つの Aleph

移動、改名、書き換え、復旧は、記録のフォルダに置くワークスペースごとのロックのファイルを、`File::try_lock` で取ってから行う。
取れなければ、今の「ワークスペースで移動を実行中です」で断る。
ロックが無いと、二つ目の Aleph が、一つ目の実行中の記録を中断したものと読んで戻してしまう。
このロックは macOS でも取る。

### Golem LSP と記録の同期

- Windows では、移動の前に、移す項目かその下を作業フォルダとする Golem LSP を止める。移動の後のつなぎ直しは、今の処理が行う。
- 記録のフォルダの同期は `platform::sync_dir` に移す。unix では今と同じにし、Windows では何もしない。

### 文書とテスト

`docs/specifications.md` に上の手順を書く。
17 件のテストと、[ADR 0342](0342-move-a-file-whose-own-references-change.md) が先に足す 3 件のテストの `windows-pending` の印を外す。
拒むことを確かめる Windows のテストも外す。
[docs/budgets.md](../budgets.md) の「Windows で保留の機能とテスト」の値を 21 下げる（テスト 20 件と `unsupported` の呼び出し 1 か所）。
この ADR を採択するときに、[ADR 0336](0336-confine-os-differences-and-refuse-what-windows-cannot-keep.md) のステータスの行に、この ADR が二つの項目の入れ替えを補うことを記す。

## 実装しないこと

- 電源断からの復旧。[ADR 0265](0265-require-a-complete-rename-plan-and-persistent-recovery.md) が守るのはプロセスの終了であり、今の macOS も、書き換える[本文をディスクへ同期していない](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/tree_move.rs#L306-L334)。
- 元のファイルの ACL と代替データストリームの引き継ぎ。書き換えたファイルは、フォルダの ACL を継ぐ。
- `build` の差し替え（[ADR 0336](0336-confine-os-differences-and-refuse-what-windows-cannot-keep.md)）の変更。
- 一つのファイルの移動で、そのファイル自身の参照も書き換える場合の修正。今の macOS でも失敗する。確かめのテストを足して macOS で動かすと、`moved=false` と「移動した項目を確認できません」が返り、ファイルは移動先に、記録は 1 件残った。入れ替えで識別子が変わるためである。OS によらない不具合なので、[ADR 0342](0342-move-a-file-whose-own-references-change.md) で先に直す。

## 型とデータ構造

```rust
// platform
/// Leaves `a` as it was when it fails, unless the renames back fail too.
pub fn exchange(a: &Path, b: &Path) -> Result<()>;
/// Where a stopped `exchange` may have left what `path` named. None on Unix.
pub fn set_aside(path: &Path) -> Option<PathBuf>;
/// Does nothing on Windows.
pub fn sync_dir(dir: &Path) -> Result<()>;
```

復旧の記録の形は変えない。

## 不変条件

- I1: `exchange` をどの改名の後で止めても、二つのファイルの内容は、`a`、`b`、控えのどれかの名前で、どちらも完全に残る。
- I2: `exchange` は、`a`、`b` のほかの既存の項目を、置き換えも削除もしない。
- I3: 書き換え、巻き戻し、復旧の途中のどこで止まっても、その後に外の編集が無ければ、復旧はすべてのファイルを元のパスと内容に戻し、控えを残さない。
- I4: 復旧は、記録の前後の本文のどちらとも違う内容を、上書きも削除もしない。
- I5: 起動時の処理の後、記録にあり、書き換えの前にあったファイルは、控えだけがある状態に無い。
- I6: 一つのワークスペースの移動、改名、書き換え、復旧は、プロセスが違っても同時に二つ動かない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 1 の後、2 の後で止める | 二つの内容が残る。復旧で元に戻る | I1, I3 |
| 控えの名前の項目がすでにある | 誤り。三つとも元のまま | I2 |
| 1 の後に、外のアプリが `a` の名前でファイルを作る | 誤り。外のファイルも控えも残る | I1, I2, I4 |
| フォルダを移した後、その中のファイルの 1 の後で止める | 復旧で元のフォルダと内容に戻る | I3 |
| 控えの本文を外から変えてから復旧する | 競合として控えのパスを知らせ、消さない | I4 |
| 1 の後で止め、起動する | 元の名前で読める | I5 |
| ロックのファイルを別に持ったまま改名する | 断り、何も変えない | I6 |
| 参照が無い移動 | 入れ替えを行わず移る | I3 |

## 受けいれ条件

- A1: CI の `app-windows` の `cargo test` で、印を外した 20 件と I1 から I6 のテストが通る。
- A2: `app-windows` で、移すフォルダを作業フォルダとする子プロセスを `lsp::Servers` に登録して移動し、成功する。
- A3: `sh scripts/count-windows-pending.sh` の出す数が、この変更の前より 21 少ない。
- A4: macOS の `cargo test --locked` が通る。

## テスト設計

テストの名前は `adr0339_i1_…` の形にする。
I1 と I2 は `platform` に置き、改名の間に呼ぶ関数を引数で渡して止める。
I3 から I5 は `tree_move` に置く。止まった状態は、今の `interrupted` で途中まで進めた後、控えへの改名をテストが行って作る。
I6 は、同じファイルを別に開いてロックを持ち、断ることを確かめる。
記録の件数を数えるテストは、ロックのファイルを数えないように直す。
A1、A2、A4 は CI の結果で、A3 は予算の検査で確かめる。

## トレードオフ

Windows では、書き換えの間、ファイルが元の名前に無い瞬間がある。
その間に読む外のアプリには、無いように見える。
異常終了すると、次に Aleph を起動するまでその状態が残る。

ほかのアプリが削除の共有を許さずに開いているファイルや、その下を含むフォルダは、Windows では移せず、誤りになる。
書き換えの途中で起きたときは、巻き戻すか、戻せないパスを知らせて記録を残す。

Windows で移動に失敗すると、止めた Golem LSP は最長 60 秒つながらない（`app/lsp/mount.ts` の `RETRY_AFTER`）。

名前に 16 文字を足すので、上限に近い長い名前のファイルは書き換えられず、誤りになる。
FAT のボリュームでは、改名で識別子が変わることがある[^id]。動作は確かめていない。

参照を調べる Golem に、公開した Windows の配布物は無い。
使えるのは、`golem.exe` を自分で用意した利用者だけである。

## 参考文献

[^id]: Microsoft Learn, [BY_HANDLE_FILE_INFORMATION structure](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/ns-fileapi-by_handle_file_information)
[^rename]: Microsoft Learn, [FILE_RENAME_INFORMATION structure](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/ntifs/ns-ntifs-_file_rename_information)。開いたファイル自身も改名できないと書くが、削除の共有を許して開いたファイルについては触れていない。
[^cwd]: Microsoft Learn, [SetCurrentDirectory function](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-setcurrentdirectory)
[^create]: Microsoft Learn, [CreateFileW function](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-createfilew)
[^flush]: Microsoft Learn, [FlushFileBuffers function](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-flushfilebuffers)
[^replace]: Microsoft Learn, [ReplaceFileW function](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-replacefilew) の ERROR_UNABLE_TO_MOVE_REPLACEMENT_2
[^txf]: Microsoft Learn, [Alternatives to using Transactional NTFS](https://learn.microsoft.com/en-us/windows/win32/fileio/deprecation-of-txf)
