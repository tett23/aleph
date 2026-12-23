# ADR 0340: Windows では、時間の上限を付けた道具を Job Object に入れて子孫ごと止める

Status: accepted-pending

## 文脈

Windows の Aleph では、ライブラリのフォントの検索と、panini の校正と係り受けが動かない。
どちらも外の道具を時間の上限付きで動かし、上限を過ぎると、道具が起こしたプロセスも含めて止める（[ADR 0327](0327-never-leave-the-font-search-waiting-without-end.md)、[ADR 0223](0223-proofread-with-panini-as-an-experiment.md)）。
macOS はこれをプロセスグループで行うが、Windows にはそれが無いので、起動する前に拒んでいる（[ADR 0336](0336-confine-os-differences-and-refuse-what-windows-cannot-keep.md)）。
この拒否のために、16 件のテストを Windows で動かしていない。

この ADR は、Windows で子孫ごと止める手段を決める。

## 調査した事項

Aleph は [c8f40a1](https://github.com/tett23/aleph/tree/c8f40a12f3e84df69c0dc658351c01d580a5df40) を読んだ。
Windows の実機では何も動かしていない。

### 使う箇所

起動と停止は `platform::spawn_group` と `platform::kill_group` を通り、製品のコードで呼ぶのは二か所である。

- [`process::run_until`](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/process.rs#L60-L115): 共有フォントの検索。
- [`connectors::run_timed_with`](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/connectors.rs#L1238-L1310): panini、ログインシェルへの問い合わせ、アシスタントのコネクタ。

アシスタントには別の拒否がある。
コネクタは、キーと原稿をファイルに書く前に [`assistant_supported`](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/connectors.rs#L2007) で止まる。

panini とコネクタの CLI は、決まった場所に無いとき、[ログインシェル](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/lib.rs#L2925-L2931)に場所を尋ねる。
シェルは環境変数 `SHELL` か `/bin/zsh` で、Windows では `spawn_group` の拒否だけがその起動を止めている。

### Job Object

- ジョブに入れたプロセスが `CreateProcess` で作る子は、既定で同じジョブに入る。抜けられるのは、ジョブに `BREAKAWAY` の制限を付けたときだけである。`Win32_Process.Create`（WMI）で作ったプロセスは入らない[^job]。
- `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` を付けると、最後のハンドルを閉じたときに、ジョブのすべてのプロセスが終わる[^limit]。Aleph が異常終了したときも、ハンドルが閉じるので同じになる。
- Windows 8 からはジョブを入れ子にできる[^nested]。Aleph や CI がすでにジョブの中で動いていても、入れられると読める。
- `CREATE_SUSPENDED` で作ったプロセスは、`ResumeThread` を呼ぶまで動かない[^flags]。
- Rust 1.100.0 から、`std` の `ChildExt::main_thread_handle` で最初のスレッドのハンドルを取れる。このリポジトリの Rust は 1.100.1 である。

下の「実装すること」の手順を `windows-sys 0.61.2` で書いた試しのクレートは、Mac での `cargo +1.100.1 check --target x86_64-pc-windows-msvc --offline` に通った。
リンクと実行は確かめていない。

## 案の比較

| 案 | 判断 |
| --- | --- |
| 止めたまま起動し、ジョブに入れてから動かす | 採る。最初の子が生まれる前にジョブに入る |
| 起動してからジョブに入れる | 採らない。入れる前に生まれた子が、ジョブの外に残る |
| 起動の属性 `PROC_THREAD_ATTRIBUTE_JOB_LIST` で渡す | 採らない。`std` の `spawn_with_attributes` が安定していない |
| `taskkill /T` で親子をたどる | 採らない。親が先に終わった子孫をたどれない（推測） |

## 実装すること

### ジョブでの起動と停止

Windows の `spawn_group` は、次の順に行う。

1. 名前の無いジョブを作り、`KILL_ON_JOB_CLOSE` だけを付ける。ハンドルは子に継がせない。
2. `CREATE_SUSPENDED` で道具を起動する。
3. 道具をジョブに入れる。
4. 最初のスレッドを動かす。

3 か 4 が失敗したら、止めたままの道具を終わらせて誤りを返す。
ジョブに入らない道具を動かすことはしない。

停止は `TerminateJobObject` で行う。
ジョブのハンドルを持つ必要があるので、`spawn_group` は `Child` の代わりに、`Child` とジョブを持つ `Group` を返す。
unix の `Group` は `Child` だけを持ち、動作を変えない。

### ログインシェル

Windows では、ログインシェルに道具の場所を尋ねない。
`login_shell` は `Option` を返し、Windows では `None` にする。
`spawn_group` が動くと、Git Bash が置く `SHELL` の値や `/bin/zsh` を、今のドライブのパスとして起動しうるからである。

### 使えるようになるもの

共有フォントの検索と、panini の校正と係り受けの拒否を外す。
アシスタントは `assistant_supported` で拒んだままにする。

### 文書とテスト

`docs/specifications.md` に、Windows での止め方と、ログインシェルに尋ねないことを書く。
16 件のテストの `windows-pending: ADR 0336 a group of processes is refused` の印と、拒むことを確かめる Windows のテストを外す。
[docs/budgets.md](../budgets.md) の「Windows で保留の機能とテスト」の値を 17 下げる（テスト 16 件と `unsupported` の呼び出し 1 か所）。
この ADR を採択するときに、[ADR 0336](0336-confine-os-differences-and-refuse-what-windows-cannot-keep.md) のステータスの行に、この ADR がプロセスグループを補うことを記す。

## 実装しないこと

- Windows でのアシスタント。[ADR 0336](0336-confine-os-differences-and-refuse-what-windows-cannot-keep.md) のとおり別の ADR で決める。
- 上限の無い道具（golem、shem など）をジョブに入れること。
- メモリや CPU の制限。
- コンソールの窓を出さない指定（`CREATE_NO_WINDOW`）。道具の起動すべてに関わるので、ここでは決めない。
- 道具の探し方（[ADR 0338](0338-find-tools-by-their-windows-file-names.md) の提案）。

## 型とデータ構造

```rust
// platform
pub struct Group { pub child: Child, /* Windows only */ job: OwnedHandle }
pub fn spawn_group(command: &mut Command) -> io::Result<Group>;
impl Group { pub fn kill(&self) -> io::Result<()>; }
```

`windows-sys` の features に、`Win32_Security`、`Win32_System_JobObjects`、`Win32_System_Threading` を足す。
新しいクレートは足さない。

## 不変条件

- I1: `Group::kill` が成功すると、道具とその子孫は、親が先に終わったものも含めて終わる。ただし、WMI で作ったプロセス（Windows）と、自分でグループを抜けたプロセス（unix）を除く。
- I2: Windows では、`Group` を捨てると、残っている子孫が終わる。
- I3: Windows の `spawn_group` が誤りを返したとき、道具のコードは一つも動いていない。
- I4: `run_until` は、期限までに終わった道具について、`run` と同じ終了コード、標準出力、標準エラー出力を返す。
- I5: Windows では、アシスタントへの依頼は、コネクタを起動する前に `Unsupported` を返す。道具を探すときに、ログインシェルを起動しない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 子を起こして待つ道具を止める | 子も終わる | I1 |
| 子を残して先に終わった道具を止める | 子も終わる | I1 |
| 子を残して終わった道具の `Group` を捨てる（Windows） | 子も終わる | I2 |
| 無い道具 | 誤り | I3 |
| すぐ終わる道具、パイプの容量を超えて出力する道具 | `run` と同じ結果 | I4 |
| 期限を過ぎる道具 | `None` が返り、子孫が終わる | I1, I4 |
| `SHELL` を設定した Windows で、panini が見つからない | 「見つかりません」。シェルは動かない | I5 |

## 受けいれ条件

- A1: CI の `app-windows` の `cargo test` で、印を外した 16 件と I1 から I5 のテストが通る。
- A2: `sh scripts/count-windows-pending.sh` の出す数が、この変更の前より 17 少ない。
- A3: macOS の `cargo test --locked` が通る。

## テスト設計

テストの名前は `adr0340_i1_…` の形にする。
子孫が終わったことは、子孫に標準出力のパイプを継がせ、読む側が終わりに達することで確かめる。これは、今の macOS のテストと同じ方法で、両方の OS で使える。
プロセスの番号で確かめる `ktav_library.rs` のテストは、この方法に書き換える。
I3 のうち、ジョブに入れる段の失敗は、ジョブのハンドルを引数で受ける内側の関数に、無効なハンドルを渡して起こす。
A1 と A3 は CI の結果で、A2 は予算の検査で確かめる。

## トレードオフ

道具がふつうに終わった後、残した子の扱いが OS で違う。
macOS では動き続け、Windows では `Group` を捨てたときに終わる。
ktav と panini が、終わった後も動く子を残すという記録は見つからなかった。
Aleph が落ちたときに道具を残さない利点を取り、この違いを受けいれる。

WMI で作ったプロセスは止められない。
macOS でも、自分でグループを抜けたプロセスは止められない。

ログインシェルに尋ねないので、Windows で決まった場所と PATH に無い panini は、設定で場所を選ぶ必要がある。

## 参考文献

[^job]: Microsoft Learn, [Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)、[AssignProcessToJobObject function](https://learn.microsoft.com/en-us/windows/win32/api/jobapi2/nf-jobapi2-assignprocesstojobobject)
[^limit]: Microsoft Learn, [JOBOBJECT_BASIC_LIMIT_INFORMATION structure](https://learn.microsoft.com/en-us/windows/win32/api/winnt/ns-winnt-jobobject_basic_limit_information)
[^nested]: Microsoft Learn, [Nested Jobs](https://learn.microsoft.com/en-us/windows/win32/procthread/nested-jobs)。どちらかのジョブに画面の制限があるときは、入れ子にできない。
[^flags]: Microsoft Learn, [Process Creation Flags](https://learn.microsoft.com/en-us/windows/win32/procthread/process-creation-flags)
