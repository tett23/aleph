# ktav の受けいれ用 Aleph で白画面になったときの記録

2026 年 12 月 13 日 19:32 JST に、macOS 27.0 (26A428)、ARM64 の検証用 Aleph のプロセスを `sample 50236 1 8` で採取した。
検証用アプリのバンドル ID は `dev.tett23.aleph.ktav-acceptance`、バージョンは 1.0.0-rc7 だった。
検証用ビルドには、採択案のコミット `6e781e4` と実装コミット `9f6d6ac`、`edeaf36` の両方を含めた。
[採択 PR #393](https://github.com/tett23/aleph/pull/393)
[絵文字プレビューの PR #395](https://github.com/tett23/aleph/pull/395)
[字形閲覧の PR #394](https://github.com/tett23/aleph/pull/394)

## 観測

終了操作に応答しなかったプロセスの実行ファイルを照合し、終了を確認してから検証アプリを起動した。
新しいプロセスでも白画面が出た。
検証アプリ専用の WebKit データとキャッシュを退避して起動しても白画面が再現した。
試行後に検証アプリを終了し、退避したデータを元の位置に戻した。

採取した 78 サンプルのうち、メインスレッドの 48 サンプルは WebKit の `IPC::Connection::dispatchIncomingMessages` から `WTF::WordLock::lock` に入っていた。
このサンプルで観測したのは Aleph 側のスタックであり、待ちの相手や発生原因は未確認である。
絵文字・字形の画面を開く前に白画面となったため、今回の試行では画面上の受けいれ条件を確認できなかった。
[WebView の停止からの復旧を定める ADR 0226](../adr/0226-recover-webviews-stuck-on-a-lost-gpu-process.md)

## 添付

[プロセスサンプル全文](2026-12-13-ktav-acceptance-aleph.sample.txt)

SHA-256: `5ee703f37175ae6ed61addd59155b12ceab90fbf2e16ff51ec0a00fdd486b7c7`
