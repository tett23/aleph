# ADR 0226: GPU のプロセスを失って止まった WebView を戻す

Status: accepted-pending

## 文脈

2026-12-09 に、本物の Aleph のウィンドウが白いまま戻らなくなった。
そのとき、Mac はスワップを 19.5 GB のうち 18 GB 余り使い、強い負荷を受けていた。
ログには、WebKit が GPU のプロセスを応答しないと判断して終わらせようとし、失敗した記録が残っていた。

[ADR 0187](0187-light-page-previews-and-recover-from-webview-crashes.md) は、WebView のコンテンツのプロセスが落ちたときに、その WebView を読み直すと決めた。
しかし、今回の白い画面では、コンテンツのプロセスは落ちていない。
そのため、[ADR 0187](0187-light-page-previews-and-recover-from-webview-crashes.md) の読み直しは働かず、利用者が Aleph を終えて起動し直すまで、画面は戻らなかった。

メンテナーは、GPU のプロセスを失ったら自動で読み直すことを求めた。
調べると、GPU のプロセスを失ったことを Aleph に知らせる口は、wry にも Tauri にも WebKit の Objective-C の API にも無かった。
そこで、ページの心拍が途切れたことで止まった WebView を見つけ、止まった原因のプロセスを終わらせて戻す。

## 調査した事項

調べた版は 75be0ac である。
WebKit は macOS 27.0 (26A428) の系の WebKit (22625.1.29.11.27) を調べた。

### 事故のログ

`/usr/bin/log show --predicate 'process == "aleph"'` で、事故の時刻のログを読んだ。

- 19:33 から、Aleph の main thread が 0.6 秒から 3 秒止まる記録が続き、19:37:35 には 7.77 秒止まった。
- 19:36:46 に、WebKit は GPU のプロセス (PID 41764) を `became unresponsive, terminating it` とし、`gpuProcessExited: reason=Unresponsive` を出した。
- 19:37:43 に、次の GPU のプロセス (PID 86066) も同じく応答しないと判断され、`Could not signal service com.apple.WebKit.GPU: 1: Operation not permitted` が出た。
- その後、ウィンドウは白いままだった。
  コンテンツのプロセスは生きていて、[ADR 0187](0187-light-page-previews-and-recover-from-webview-crashes.md) のログの行 (`stopped at ... reloading it`) は出なかった。

### wry と Tauri

- 使っている版は tauri 2.12.5、tauri-runtime-wry 2.12.3、wry 0.57.1 である (src-tauri/Cargo.lock)。
- wry は、ナビゲーションの delegate のうち `webViewWebContentProcessDidTerminate:` だけを実装する (wry-0.57.1/src/wkwebview/class/wry_navigation_delegate.rs:100)。
  wry のソースに GPU を扱う処理は無い (`rg -i gpu` で 0 件)。
- Tauri は、コンテンツのプロセスが終わったときの口 `Builder::on_web_content_process_terminate` を持つ (tauri-2.12.5/src/app.rs:1910)。
  Aleph はこの口に `crash::on_terminate` を渡し、その中で WebView を読み直す ([src-tauri/src/lib.rs:2927](https://github.com/tett23/aleph/blob/75be0ac/src-tauri/src/lib.rs#L2927)、[src-tauri/src/crash.rs:45-51](https://github.com/tett23/aleph/blob/75be0ac/src-tauri/src/crash.rs#L45-L51))。
- GPU のプロセスを失ったときの口は、wry にも Tauri にも無い。

### WebKit

- SDK の公開のヘッダで、プロセスの終わりを知らせるものは `webViewWebContentProcessDidTerminate:` (WKNavigationDelegate.h:167) だけである。
- objc の runtime で WebKit のすべてのプロトコルとクラスのメソッドを並べ、`gpu` と、`terminat` かつ `process` を含む名前を探した。
  - WKNavigationDelegatePrivate には、`_webView:webContentProcessDidTerminateWithReason:` などコンテンツのプロセスのためのものだけがあり、GPU のためのものは無い。
  - `-[WKWebView _webProcessIdentifier]` と `-[WKWebView _gpuProcessIdentifier]` がある。
- C の API の `WKContextClientV3` と `V4` には `gpuProcessDidCrash` がある (WKContext.h:117,133,138)。
  ただし、WKProcessPool から WKContextRef を得る公開の方法は無く、使えるかは未確認である。
- WebKit のソース (main の 42332bca) では、GPU のプロセスが 30 秒のうちに 3 回落ちると、すべてのコンテンツのプロセスを終わらせる ([WebProcessPool.cpp#L570-L591](https://github.com/WebKit/WebKit/blob/42332bca2d1dafffc9d5f6259645b6f9188e8c48/Source/WebKit/UIProcess/WebProcessPool.cpp#L570-L591))。
  2 回までは終わらせない。
  事故で応答しないと判断された GPU のプロセスは 2 回だったので、この仕組みは働かなかった。
  このソースが系の WebKit と同じ版かは未確認である。

### 再現

試験用の Aleph (識別子 `dev.tett23.aleph.qa-main` のデバッグ版) で再現した。
ページにはプラグインを置き、`setInterval` と `requestAnimationFrame` が動いた回数と `document.visibilityState` を数えた。

- **GPU のプロセスを `kill -9` で終わらせた**：WebKit は新しい GPU のプロセスを 0.05 秒で起動し、画面は白くならなかった。
  `setInterval` と `requestAnimationFrame` は途切れなかった。
- **GPU のプロセスを `kill -STOP` で止めた**：約 15 秒後に、事故と同じ三つのログの行が出た。
  画面は白くなり、古い GPU のプロセスは生き残り、新しい GPU のプロセスは起動しなかった。
  `kill -CONT` で動かし直しても、2 分あまり白いままだった。
- このとき、コンテンツのプロセスの main thread は、`sample` の 867 の標本のすべてで、描画の途中に GPU のプロセスとの通信 (`IPC::StreamClientConnectionBuffer::tryAcquire`) で待っていた。
  `setInterval` も `requestAnimationFrame` も止まり、コンテンツのプロセスの CPU 時間は 10 秒のあいだ増えなかった。
  コンテンツのプロセスが終わったことを知らせる delegate は、private のものも含めて呼ばれなかった。
- 負荷が高いときには、操作をしなくても同じことが起きた。
  試験用の Aleph の起動の直後に、GPU のプロセスが起動の途中で約 75 秒止まり、応答しないと判断されて、画面が白いままになった。
- 白いままのときに、生き残った古い GPU のプロセスを `kill -9` で終わらせると、WebKit は新しい GPU のプロセスを起動し、画面が戻った。
  ページは読み直されず、`setInterval` の数は続いた。
- 白いままのときに、コンテンツのプロセスを `kill -9` で終わらせると、`crash::on_terminate` が呼ばれて WebView が読み直され、画面が戻った (2 回試し、2 回とも戻った)。
  [ADR 0187](0187-light-page-previews-and-recover-from-webview-crashes.md) の通知も出た。
  古い GPU のプロセスは生き残った。
- 白いままのときに `_gpuProcessIdentifier` は 0 を返し、古い GPU のプロセスの PID は得られない。
  `_webProcessIdentifier` は、コンテンツのプロセスの PID を返した (`ps` で `com.apple.WebKit.WebContent` であることを確かめた)。
- GPU とコンテンツのプロセスの実行ファイルは、`/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/` の下の `com.apple.WebKit.GPU.xpc/Contents/MacOS/com.apple.WebKit.GPU` と `com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent` である (`ps -axo command`)。
- 上の `kill` は、Aleph の外のシェルから同じ利用者で送った。
  Aleph のプロセスから送れるかは未確認である。

### 心拍が途切れる場合

ページの心拍が途切れても、止まったとは限らない。

- 試験用の Aleph のウィンドウを、別の不透明なウィンドウで 65 秒覆った。
  `visibilityState` は `hidden` になり、`setInterval` の間隔は最長で 67.6 秒、`requestAnimationFrame` の間隔は 68.0 秒あいた。
  覆っているあいだ、`setInterval` は一度も動かなかった。
- 最小化したときと、別の Space に移したときは未確認である。

## 実装すること

macOS だけで行う。
Linux と Windows では行わない。

### 言葉

- **WebView の名前**：Tauri の WebView のラベルである。
  Aleph のウィンドウは WebView を一つずつ持ち、WebView の名前はウィンドウの名前と同じである。
- **見え続けた時間**：ウィンドウが見えるようになってからの時間である。
  見えなくなったときと、判断をやり直したとき (下の「見張り」) に 0 から数え直す。
- **黙った時間**：最後の心拍、最後の処置、見張りがその WebView を初めて見つけた時刻のうち、いちばん遅いものからの時間である。
- **止まった**：見え続けた時間と黙った時間が、どちらも 30 秒以上であることをいう。

### 心拍

- ページは、起動の処理 ([ADR 0187](0187-light-page-previews-and-recover-from-webview-crashes.md) の問い合わせと同じ app/main.ts) で、すぐに一つ、その後は 5 秒ごとに、Rust の側へ心拍を送る。
  `document.visibilityState` が `visible` になったときにも、すぐに一つ送る。
- 心拍は Tauri のコマンド `webview_heartbeat` とし、Rust の側は、送ってきた WebView の名前と、受けた時刻を覚える。

### 見張り

- Rust の側は、見張りのスレッドを一つ持ち、1 秒ごとに、その時点で開いているすべての WebView を調べる。
  閉じた WebView の記録は、そのときに消す。
  心拍がまだ一つも届いていない WebView も、見つけた時刻から黙った時間を数える。
- ウィンドウが見えているかと、プロセスの PID は、main thread で読み、見張りのスレッドとのあいだの記録に置く。
  見張りのスレッドは main thread を待たない。
  - 見えているとは、`NSWindow` の `occlusionState` に `NSWindowOcclusionStateVisible` が含まれ、ウィンドウが最小化されていないことをいう。
  - PID は `-[WKWebView _gpuProcessIdentifier]` と `-[WKWebView _webProcessIdentifier]` で読む。
    読む前に `respondsToSelector:` で確かめ、メソッドが無いときと値が 0 のときは、PID が無いものとする。
    GPU のプロセスの PID は、値が 0 でないときだけ覚え直し、0 のときは前に覚えた値を保つ。
- 時刻は `std::time::Instant` で測る。
- 次のどちらかのとき、見張りは、すべての WebView の判断をやり直す (見え続けた時間を 0 にする)。
  - 前の見張りから 5 秒より長くあいたとき (Mac が眠っていたか、Aleph が止まっていた)。
  - main thread で読んだ記録が 5 秒より古いとき (main thread が止まっている)。
- 判断の関数と次の処置を決める関数は、副作用を持たない。
  - 判断の関数は、前の状態 (前の見張りの時刻、見えるようになった時刻、最後の心拍、最後の処置、初めて見つけた時刻) と、今の時刻と、見えているかを受け、止まったかどうかと次の状態を返す。
  - 次の処置を決める関数は、今の段と、処置に使える GPU のプロセスの PID があるかを受け、処置と次の段を返す。

### 処置

止まった WebView には、次の順で処置をする。
段は WebView ごとに持つ。

| 段 | 処置に使える GPU の PID があるとき | 無いとき |
| --- | --- | --- |
| 0 | `gpu` (段 1 へ) | `webcontent` (段 2 へ) |
| 1 | `webcontent` (段 2 へ) | `webcontent` (段 2 へ) |
| 2 | `webcontent` (段 3 へ) | `webcontent` (段 3 へ) |
| 3 | `give up` (段 4 へ) | `give up` (段 4 へ) |
| 4 | 何もしない | 何もしない |

- `gpu`：GPU のプロセスに `SIGKILL` を送る。
  WebKit が新しい GPU のプロセスを起動すれば、ページは読み直さずに戻る。
- `webcontent`：その WebView のコンテンツのプロセスに `SIGKILL` を送る。
  コンテンツのプロセスが終わると、[ADR 0187](0187-light-page-previews-and-recover-from-webview-crashes.md) の読み直しと通知が働く。
  コンテンツのプロセスの PID が無いときは、送らずにログに書き、段は進める。
- `give up`：何も終わらせず、ログに書く。
- **処置に使える GPU の PID** とは、覚えている GPU のプロセスの PID のうち、実行ファイルのパスが `com.apple.WebKit.GPU.xpc/Contents/MacOS/com.apple.WebKit.GPU` で終わり、まだ処置で終わらせていないものをいう。
  GPU のプロセスは WebView のあいだで共有されうるので、同じ PID には一度しか `SIGKILL` を送らない。
- `webcontent` で送るのは、実行ファイルのパスが `com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent` で終わるプロセスにだけである。
- 実行ファイルのパスは `proc_pidpath` で得る。
  PID が別のプロセスに使い回されていても、別のプロセスを終わらせないためである。
  パスが得られないプロセスには送らない。
- `SIGKILL` を送れなかったとき (`kill` が誤りを返したとき) も、段は進め、誤りの番号をログに書く。
- 段は、見えなくなっても、判断をやり直しても保つ。
  最後の処置から 10 分のあいだ処置をしなかったときに、段 0 に戻す。
  そのため、読み直したページが心拍を送ってからまた止まることを繰り返しても、処置は `give up` で止まる。
- 処置をするたびに、標準エラー出力のログに一行を書く。
  行は、WebView の名前、時刻 (UNIX 時刻の秒)、処置の名前を含み、`gpu` と `webcontent` では、終わらせようとした PID と、送れたか (送れなかったときは誤りの番号) も含む。
- `gpu` の処置だけで戻ったときは、利用者に通知を出さない。

### 文書

- 仕様書の [ADR 0187](0187-light-page-previews-and-recover-from-webview-crashes.md) の段落の後に、この ADR の振る舞いを書く。

## 実装しないこと

- C の API の `gpuProcessDidCrash` は使わない。
  WKProcessPool から WKContextRef を得る公開の方法が無く、使えるかを確かめられていないためである。
  また、GPU のプロセスが落ちても自分で戻る場合 (`kill -9` の再現) にも呼ばれ、止まったかどうかは分からない。
- unified log を読んで判断しない。
  ログの文は WebKit の版で変わりうるためである。
- ページの側から読み直さない。
  止まったページでは JavaScript が動かないためである。
- 処置の前に利用者に尋ねない。
  止まったウィンドウには、尋ねる画面を出せないためである。
- Linux と Windows の WebView は扱わない。
- 止まる原因 (メモリの不足など) は取り除かない。

## 不変条件

- I1：見え続けた時間と黙った時間のどちらかが 30 秒未満なら、判断の関数は「止まっていない」を返す。
- I2：見え続けた時間と黙った時間がどちらも 30 秒以上なら、判断の関数は「止まった」を返す。
- I3：前の見張りから 5 秒より長くあいたとき、または main thread で読んだ記録が 5 秒より古いときは、判断の関数は「止まっていない」を返し、次の状態の見え続けた時間は 0 である。
- I4：次の処置を決める関数は、「処置」の節の表のとおりの処置と次の段を返す。
- I5：最後の処置から 10 分のあいだ処置をしなかった WebView の段は 0 である。
  10 分に満たないときは、段を保つ。
- I6：`gpu` の処置は GPU の接尾辞で、`webcontent` の処置は WebContent の接尾辞で、実行ファイルのパスが終わるプロセスにだけ `SIGKILL` を送る。
  パスが得られないプロセスには送らない。
- I7：処置のログの行は、WebView の名前、時刻、処置の名前を含む。
  `gpu` と `webcontent` の行は、PID と、送れたかを含む。
  `give up` の行は PID を含まない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 見え続けて 0 秒、黙って 600 秒 | 止まっていない | I1 |
| 見え続けて 29.9 秒、黙って 60 秒 | 止まっていない | I1 |
| 見え続けて 60 秒、黙って 29.9 秒 | 止まっていない | I1 |
| 処置の直後 29.9 秒、見え続けて 60 秒 | 止まっていない | I1 |
| 見え続けて 30 秒、黙って 30 秒 | 止まった | I2 |
| 心拍が一度も無く、見つけてから 30 秒、見え続けて 30 秒 | 止まった | I2 |
| 処置の後 30 秒、見え続けて 60 秒 | 止まった | I2 |
| 見え続けて 60 秒、黙って 60 秒、前の見張りから 5 秒 | 止まった | I2, I3 |
| 見え続けて 60 秒、黙って 60 秒、前の見張りから 5.1 秒 | 止まっていない、見え続けた時間は 0 | I3 |
| 見え続けて 60 秒、黙って 60 秒、main thread の記録が 5.1 秒前 | 止まっていない、見え続けた時間は 0 | I3 |
| 段 0、GPU の PID あり | `gpu`、段 1 | I4 |
| 段 0、GPU の PID なし | `webcontent`、段 2 | I4 |
| 段 1 | `webcontent`、段 2 | I4 |
| 段 2 | `webcontent`、段 3 | I4 |
| 段 3 | `give up`、段 4 | I4 |
| 段 4 | 何もしない、段 4 | I4 |
| 段 2、最後の処置から 9 分 59 秒 | 段 2 | I5 |
| 段 2、最後の処置から 10 分 | 段 0 | I5 |
| `gpu`、パスが GPU の接尾辞 | 送る | I6 |
| `gpu`、パスが WebContent の接尾辞 | 送らない | I6 |
| `webcontent`、パスが WebContent の接尾辞 | 送る | I6 |
| `webcontent`、パスがテストのプロセス自身 | 送らない | I6 |
| パスが得られない (プロセスが無い) | 送らない | I6 |
| `gpu`、PID 123、送れた | 行に名前、時刻、`gpu`、123、送れたことを含む | I7 |
| `webcontent`、PID 456、誤りの番号 1 | 行に名前、時刻、`webcontent`、456、誤りの番号 1 を含む | I7 |
| `give up` | 行に名前、時刻、`give up` を含み、PID を含まない | I7 |

## 受けいれ条件

- A1：試験用のビルドで、GPU のプロセスに `kill -STOP` を送って画面を白くし、`kill -CONT` で動かし直すと、Aleph は利用者の操作なしに 90 秒以内に画面を戻す。
  ログに `gpu` か `webcontent` の処置の行が出て、送れたことが書かれている。
- A2：試験用のビルドで、ウィンドウを別のウィンドウで 2 分覆ってから覆いを外しても、処置のログの行は出ず、ページは読み直されない。
- A3：試験用のビルドで、ウィンドウを最小化して 2 分置いてから戻しても、処置のログの行は出ず、ページは読み直されない。
- A4：試験用のビルドで、ウィンドウを別の Space に移して 2 分置いてから戻しても、処置のログの行は出ず、ページは読み直されない。

## テスト設計

- I1 から I5 は、判断の関数と次の処置を決める関数に、時刻と状態を引数で渡して、Rust の単体テストで確かめる。
- I6 は、パスを調べる関数に、テストのプロセス自身の PID と、存在しない PID を渡して確かめる。
  GPU と WebContent のパスに合う場合は、パスの文字列と処置の名前を受ける関数で確かめる。
- I7 は、ログの行を作る関数で確かめる。
- I1 から I7 のテストの名前は、`adr0226_i<番号>_<内容>` の形にする。
- A1 から A4 は手で確かめる。
  手順は次のとおりである。
  1. 試験用の識別子でビルドした Aleph を起動し、`/usr/bin/log` で GPU のプロセスの PID を調べる。
  2. A1：その PID に `kill -STOP` を送り、画面が白くなったら `kill -CONT` を送る。
     90 秒以内に画面が戻り、標準エラー出力に処置の行が出ることを確かめる。
  3. A2：ウィンドウを別のアプリのウィンドウで 2 分覆い、覆いを外す。
     処置の行が出ず、ページの状態 (開いているシート、カーソルの位置) が残ることを確かめる。
  4. A3：ウィンドウを最小化して 2 分置き、戻す。
     3 と同じことを確かめる。
  5. A4：ウィンドウを別の Space に移して 2 分置き、戻す。
     3 と同じことを確かめる。

## トレードオフ

- ページの心拍は、止まりの原因を区別しない。
  負荷のせいでページが 30 秒以上動かないだけでも、処置をする。
  その場合、`gpu` の処置は GPU のプロセスを終わらせるが、再現では GPU のプロセスを終わらせてもページは読み直されなかった。
  `webcontent` の処置まで進むと、保存していない変更が自動保存の時点まで戻る。
- GPU のプロセスは WebView のあいだで共有されうる。
  一つの WebView が止まったと判断すると、ほかの WebView の GPU のプロセスも終わらせうる。
  再現では、GPU のプロセスを終わらせたときに、ページは自分で戻った。
  コンテンツのプロセスが WebView のあいだで共有されるかは未確認である。
- private の API (`_gpuProcessIdentifier`、`_webProcessIdentifier`) を使う。
  macOS の版が変わると無くなりうる。
  無くなったときは PID が無いものとして扱い、`_webProcessIdentifier` も無ければ、処置はログを書くだけになる。
- Aleph のプロセスから WebKit のプロセスに `SIGKILL` を送れるかは未確認である。
  送れないと、処置はログを書くだけになる。
  A1 で確かめる。
- 見えているかを `occlusionState` で判断するのは、WebKit が `visibilityState` を `hidden` にする条件と同じだという推測に依る。
  食い違うと、覆われているのに心拍が止まったと判断しうる。
  A2 から A4 で確かめる。
- 見張りは main thread を待たないので、main thread が 5 秒より長く止まるあいだは判断をしない。
  そのため、Aleph の main thread も止まるほどの負荷では、戻るのが遅れる。
- 30 秒という時間は、WebKit が GPU のプロセスを応答しないと判断するまでの約 15 秒に、余裕を足して決めた。
  短くすると戻るのが早くなるが、負荷による誤りが増える。

## 参考文献

- [ADR 0187: ページのプレビューを見える範囲だけ読み、WebView の落ちたことを知らせて戻す](0187-light-page-previews-and-recover-from-webview-crashes.md)
- [WebKit WebProcessPool.cpp (42332bca)](https://github.com/WebKit/WebKit/blob/42332bca2d1dafffc9d5f6259645b6f9188e8c48/Source/WebKit/UIProcess/WebProcessPool.cpp)
- [WebKit GPUProcessProxy.cpp (42332bca)](https://github.com/WebKit/WebKit/blob/42332bca2d1dafffc9d5f6259645b6f9188e8c48/Source/WebKit/UIProcess/GPU/GPUProcessProxy.cpp)
- [wry 0.57.1](https://github.com/tauri-apps/wry/tree/wry-v0.57.1)
