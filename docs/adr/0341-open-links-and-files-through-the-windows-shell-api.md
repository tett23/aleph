# ADR 0341: Windows では、リンクとファイルをシェルの API で開き、macOS のパスを起動しない

Status: accepted-pending

## 文脈

Aleph には、macOS の絶対パスで書いた外のプログラムの起動が残っている。
`/usr/bin/open` は、Windows では今のドライブの `\usr\bin\open` を指し、ふつうはそこに何も無いので、起動に失敗すると読める。
そのうえ、Rust の標準ライブラリは `.exe` を付けた名前も探すので、そこに `open.exe` を置かれると、Aleph はそれを動かしてしまう。

この ADR は、利用者が触る操作ごとに、Windows で対応する手段を使うか、理由を示して拒むかを決める。

## 調査した事項

Aleph は [c8f40a1](https://github.com/tett23/aleph/tree/c8f40a12f3e84df69c0dc658351c01d580a5df40) を読んだ。
Windows の実機では何も動かしていない。

### macOS のパスを使う箇所

| 操作 | 箇所 | Windows での今 |
| --- | --- | --- |
| プレビューのリンクをブラウザで開く | [`open_url`](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/lib.rs#L2248-L2263) | 失敗する |
| プラグインのフォルダを開く | [`open_plugins_folder`](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/lib.rs#L2265-L2278) | 失敗する |
| 「Finder で表示」（ツリー、タブ、ライブラリ、ビルド） | [`reveal_path`](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/lib.rs#L2286-L2305) | 失敗する |
| 「既定の PDF アプリで開く」 | [`pdf_open::open`](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/pdf_open.rs#L44-L61) | 失敗する |
| プラグインから、設定したアプリで開く | [`plugin_open_external`](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/plugin_approval.rs#L719-L757) | 失敗する。アプリの選択も `.app` のフォルダだけを受ける |
| Emet REPL | [作業フォルダの `/tmp`](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/lib.rs#L4349-L4356)（2 か所） | そのフォルダが無ければ、golem を起動できない |
| アシスタントの `/usr/bin/curl` | [`CURL_PATH`](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/connectors.rs#L23)、[モデルのダウンロード](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/lib.rs#L2703-L2712) | 起動する前に、アシスタントとして拒む |
| ログインシェルの `/bin/zsh` | [`login_shell`](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/lib.rs#L2925-L2931) | 起動する前に、プロセスグループが無いとして拒む |

`open_url` は、[`http` と `https` で、ホストのある URL だけ](https://github.com/tett23/aleph/blob/c8f40a12f3e84df69c0dc658351c01d580a5df40/src-tauri/src/nav.rs#L18-L22)を、解析して書き直した形で渡す。
`pdf_open` は、絶対パスで、拡張子が `pdf` の通常のファイルだけを渡す。
画面が渡すパスは、Windows では `C:/a/b` の形である（[ADR 0334](0334-normalize-windows-paths-for-the-screen.md)）。

### Windows の API

- `ShellExecuteExW` は、ファイル、フォルダ、URL を、関連付けたアプリで開く。渡した文字列の環境変数は、`SEE_MASK_DOENVSUBST` を付けたときだけ展開する[^info]。
- 実行ファイルを渡すと、それを起動する[^exec]。
- 呼ぶ前に COM の初期化が要る。すぐに終わるスレッドから呼ぶときは `SEE_MASK_NOASYNC` を付ける[^exec][^info]。
- `SHOpenFolderAndSelectItems` は、項目を選んだ状態で、親のフォルダをエクスプローラーで開く。これも COM の初期化が要る[^select]。

両方を `windows-sys 0.61.2` で呼ぶ試しのクレートは、Mac での `cargo +1.100.1 check --target x86_64-pc-windows-msvc --offline` に通った。
リンクと実行は確かめていない。

## 案の比較

開く手段は、次の三つを比べた。

| 案 | 判断 |
| --- | --- |
| シェルの API を直に呼ぶ | 採る。コマンドラインを組み立てないので、引用の誤りが起きない。依存は features だけが増える |
| `cmd /c start` か `explorer.exe /select,` を起動する | 採らない。`&`、`%`、カンマ、空白を含むパスと URL の引用を、相手ごとに書く必要がある |
| `tauri-plugin-opener` などのクレート | 採らない。依存が増える。要るのは二つの呼び出しだけである |

## 実装すること

### 開く操作と表示する操作

`platform` に、既定のアプリで開く `open_item` と、選んで表示する `reveal_item` を足す。
`open_url`、`open_plugins_folder`、`pdf_open::open` は前者を、`reveal_path` は後者を呼ぶ。

- macOS では、今と同じ引数で `/usr/bin/open` を起動する。
- Windows では、`ShellExecuteExW` と `SHOpenFolderAndSelectItems` を呼ぶ。呼ぶたびに短いスレッドを作り、そこで COM を初期化する。呼び出し元の COM の状態に依らないためである。
- どちらにも当たらない OS では、今と同じく `/usr/bin/open` を起動する。

### 渡すものの決まり

URL とパスは、どの OS でもシェルのコマンドラインに入れない。
Windows では、次の決まりも守る。

- 動詞は `open` に固定し、引数と環境変数の展開を使わない。
- `open_item` に渡すのは、`web_url` を通った URL、`pdf_open::check` を通った PDF、Rust が決めたプラグインのフォルダの三つだけにする。`ShellExecuteExW` は実行ファイルを起動するので、ほかのファイルを渡さない。
- `reveal_item` は、項目を選ぶだけで、開かない。
- パスは、`\\?\` の前置きを外し、`/` を `\` にしてから渡す。

### 失敗の表示

開けなかったときは、今の誤りの文に、OS の理由を添えて出す。
今は、`open` が起動した後に失敗しても、リンク、フォルダ、「Finder で表示」では何も出ない。
この場合にも同じ文を出し、macOS でもそうする。

### プラグインから別のアプリで開く操作

Windows では拒む。
アプリを選ぶ操作は、選ぶ画面を出す前に拒み、開く操作は、ファイルを渡す前に拒む。
`.app` に当たるものが Windows には無く、任意の `.exe` を選んで起動することを許すかは、プラグインの権限（[ADR 0119](0119-declarative-extension-points.md)）と合わせて決める必要があるからである。

### Emet REPL の作業フォルダ

`/tmp` の代わりに `std::env::temp_dir()` を使う。
この変更は macOS にも当てはめ、OS による分岐を作らない。

### curl とログインシェル

`/usr/bin/curl` は変えない。
使うのはアシスタントだけで、Windows では起動する前に拒んでいる。
ログインシェルは、[ADR 0340](0340-stop-process-trees-on-windows-with-job-objects.md) の提案で、Windows では尋ねないと決める。

### 文書

`docs/specifications.md` に、操作ごとの Windows での扱いと、失敗の表示を書く。
[docs/budgets.md](../budgets.md) の「Windows で保留の機能とテスト」の値を 1 上げる（プラグインから開く操作の拒否）。

## 実装しないこと

- 画面と誤りの文の「Finder」を、Windows での呼び名に変えること。画面の語をまとめて直すときに決める。
- 開くアプリを利用者が選ぶこと（「プログラムから開く」）。
- Windows でのアシスタントと、`curl.exe` への置き換え。

## 型とデータ構造

```rust
// platform
pub enum NotOpened { NotStarted(io::Error), Refused(String) }
/// Opens a checked URL, PDF or folder with the program the system has for it.
pub fn open_item(target: &OsStr) -> Result<(), NotOpened>;
/// Shows an item, selected, in the file manager.
pub fn reveal_item(path: &Path) -> Result<(), NotOpened>;
```

`NotStarted` は、`/usr/bin/open` を起動できないときだけに使う。
`windows-sys` の features に、`Win32_System_Com`、`Win32_System_Registry`、`Win32_UI_Shell`、`Win32_UI_Shell_Common`、`Win32_UI_WindowsAndMessaging` を足す。
新しいクレートは足さない。

## 不変条件

- I1: `open_item` に渡る URL は、`http` か `https` で始まり、空白、`"`、制御文字を含まない。
- I2: `open_item` に渡るファイルは、拡張子が `pdf` の通常のファイルか、プラグインのフォルダである。
- I3: Windows では、`&`、`%`、`^`、カンマ、空白、日本語を含むパスも、その名前の項目だけを指す。
- I4: 無い項目を渡すと、`open_item` も `reveal_item` も誤りを返す。
- I5: Windows では、プラグインから別のアプリで開く操作と、アプリを選ぶ操作は、`Unsupported` の文を返し、何も起動しない。
- I6: Emet REPL の作業フォルダは、どの OS でも、`std::env::temp_dir()` に等しい。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `file:///C:/a.exe`、`javascript:…`、空の文字列 | 開かずに誤り | I1 |
| `https://example.com/a b?"&calc` | 空白と `"` を符号化した一つの URL | I1 |
| `a.pdf.exe`、`a.pdf` という名前のフォルダ | 開かずに誤り | I2 |
| `a & b %TEMP% ^,日本.pdf` | その名前のファイル | I3 |
| `C:/a/b.gm`、`\\?\C:\a\b.gm`（Windows） | どちらも `C:\a\b.gm` を渡す | I3 |
| 消えた項目を表示する | 誤り | I4 |
| Windows で、アプリを選ぶ | 選ぶ画面を出さずに拒む | I5 |

## 受けいれ条件

- A1: CI の `app-windows` の `cargo test` で、I1 から I6 のテストが通る。
- A2: macOS の `cargo test --locked` が通る。
- A3: `sh scripts/count-windows-pending.sh` の出す数が、この変更の前より 1 多い。
- A4: Windows の画面で、リンクが既定のブラウザで、PDF が既定のアプリで開き、「Finder で表示」がその項目を選んだエクスプローラーを出す。

## テスト設計

テストの名前は `adr0341_i1_…` の形にする。
I1、I2、I5、I6 は、渡す前の検査の関数と戻り値で確かめる。
I3 は、Windows のシステムフォルダにある、すぐ終わる小さなプログラムを、表の名前（拡張子は `exe`）で一時フォルダに写し、`ShellExecuteExW` を呼ぶ内側の関数に渡して、成功が返ることを確かめる。
名前を読み違えれば、ファイルが無いという誤りになる。
I4 は、消したファイルのパスを渡して確かめる。

A4 は手で確かめる。
CI では、開いた窓を確かめられないからである。
Windows の版はまだ配っていないので、確かめるのは配る前でよい。

## トレードオフ

「Finder で表示」という文は、Windows では実際に開くものと合わない。

既定のアプリが無いときに、Windows がどう答えるかは確かめていない。
誤りの窓は出さない指定（`SEE_MASK_FLAG_NO_UI`）を付けるが、安全の確認の窓は出ることがある[^info]。

macOS では、`open` が失敗したときに、今まで出なかった誤りの文が出るようになる。
何も起きない理由が分かるほうを選んだ。

## 参考文献

[^exec]: Microsoft Learn, [ShellExecuteW function](https://learn.microsoft.com/en-us/windows/win32/api/shellapi/nf-shellapi-shellexecutew)、[ShellExecuteExW function](https://learn.microsoft.com/en-us/windows/win32/api/shellapi/nf-shellapi-shellexecuteexw)
[^info]: Microsoft Learn, [SHELLEXECUTEINFOW structure](https://learn.microsoft.com/en-us/windows/win32/api/shellapi/ns-shellapi-shellexecuteinfow)
[^select]: Microsoft Learn, [SHOpenFolderAndSelectItems function](https://learn.microsoft.com/en-us/windows/win32/api/shlobj_core/nf-shlobj_core-shopenfolderandselectitems)
