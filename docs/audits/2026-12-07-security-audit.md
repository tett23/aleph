# セキュリティの監査 (2026-12-07)

- 日付: 2026-12-07
- 読んだコミット: `c06717e13bf868cea0947ad970e008933b329db8`
- 範囲: リポジトリ全体。メンテナーの問い「XSS できるか」を中心に、書き手が開く内容から WebView でスクリプトが走るか、走ったときに何に届くかを見た。
- 使ったモデル: Claude Code の `auditor` (Fable)
- 指定した推論の強さ: 指定なし
- `auditor` が報告した推論の強さ: 低 (low)
- 監査の前後で、作業ツリーは変わらなかった (`git status`、`HEAD`、`git stash list`、`git diff HEAD` の shasum、追跡していないファイルの shasum を比べた)。

以下は `auditor` が返した指摘を、変えずに貼ったものである。

---

reasoning effort: 低 (low)。対象は `/private/tmp/claude-501/s/020389780792/scratchpad/aleph-adrs` (HEAD `c06717e13bf868cea0947ad970e008933b329db8`、`git rev-parse HEAD` で確認)。アプリのビルドと起動、`cargo test` は行っていない。確認はコードを読むことと、node による 2 回の実行だけである。

## 結論

書き手が開く内容から WebView でスクリプトが走る経路は、読んだ範囲では見つからなかった。
- 根拠 1 (CSP): `src-tauri/tauri.conf.json:17` の `script-src` は `'self' 'wasm-unsafe-eval' blob:` と sha256 が 2 つで、`'unsafe-inline'` と `'unsafe-eval'` が無い。インラインの `<script>`、`on*` 属性、`javascript:` の URL は走らない。
- 根拠 2 (sink): `innerHTML` などの sink は 112 箇所ある (`rg -n "innerHTML|outerHTML|insertAdjacentHTML|srcdoc|DOMParser|createContextualFragment" app` からテストと fixtures を除いた数)。`esc(` で始まらない `${}` を拾う自作スクリプトで候補を 385 行に絞り、内容由来の値を扱う行を読んだ。全行は読んでいない (未確認の 1)。
- スクリプトが走らない HTML の差し込みと、境界の緩みは、下の指摘のとおり (すべて「低」、指摘 8 だけ条件付きの「中」)。

## 指摘

1. 観点: golem の診断 JSON を検査せずに HTML に入れる。重大度: 低。
   - 根拠: `app/diag/parse.ts:21-22` は `JSON.parse` の結果を `v as Diagnostic[]` と型だけ付けて返す。`app/diag/mount.ts:50-53` は `class="dgi ${d.severity}"`、`${d.span.line}`、`${d.span.column}`、`${r.span.line}` を `esc` なしで入れる。`app/assistant/mount.ts:104` の `${d.span.line}` も同じ。
   - 何が問題か: golem の標準エラーの JSON でこれらが文字列だと、属性と要素を差し込める。CSP でスクリプトは走らない。同じ行の `message`、`code`、`facts`、`span.file` は `esc` を通る。問題パネルの側は `app/problems.ts:27` で severity を 3 値に正規化している。
   - 未確認: 原稿や Golem の `.wasm` プラグインが、golem の出力の `severity` と `line` を文字列にできるか。

2. 観点: ウィンドウ間の通知イベントの `level` を検査せずにクラスへ入れる。重大度: 低。
   - 根拠: `app/ui/notices.ts:40` が `aleph:notified` の payload を `main.receive` に渡す。`app/notify.ts:178-195` の `receive` は `event.level` を検査せずに `add` に渡す。`app/ui/notices.ts:76` の `lv-${n.level}` と `data-id="${n.id}"`、`app/problemsmount.ts:69` の `lv-${n.level}` が `esc` なし。
   - 何が問題か: `core:event:default` を持つウィンドウ (`src-tauri/capabilities/default.json` の `main`、`plain-*`、`pages-*`、`plot-*`、`imelog-*`) のどれかでスクリプトが走れば、main の DOM に属性を差し込める。単独では起点にならない。

3. 観点: プレビューの別ウィンドウが、イベントで届いた HTML をそのまま入れる。重大度: 低。
   - 根拠: `app/preview/window.ts:56-66` が `aleph:plain` の `sections` を `preparePlain` に渡し、`app/preview/render.ts:47` が `${s.html}` を `innerHTML` に入れる (`title` だけ `esc`)。
   - 何が問題か: 送り手の照合が無く、イベントを出せるウィンドウならどれでも任意の HTML を入れられる。CSP は同じなのでスクリプトは走らない。main の側は `sanitize` か `plainHtml` を通した HTML を送る (`app/preview/mount.ts:411`)。

4. 観点: Mermaid の SVG から外部画像を除く処理が、引用符なしの属性を見落とす。重大度: 低。
   - 根拠: `app/preview/svgimages.ts:7` の `ATTR` は引用符つきの値だけに合う。node で実行した結果、入力 `<svg><image href="https://e/a.png"/><image href=https://e/b.png /><img src=//e/c.png><a xlink:href="https://e/">x</a></svg>` に対して、出力は `<svg><image href=https://e/b.png /><img src=//e/c.png><a xlink:href="https://e/">x</a></svg>`。
   - 何が問題か: 引用符なしの外部参照が残る。読み込みは CSP の `img-src 'self' blob: data:` で止まる (ファイルの 3 行目のコメントもそう書く)。
   - 未確認: Mermaid 12.3.0 が引用符なしの属性を出すか (`node_modules` が無く、動かしていない)。

5. 観点: SVG の `<a xlink:href>` が、リンクのクリックの捕捉に掛からない見込み。重大度: 低。
   - 根拠: `app/links.ts:32` は `closest("a[href], a.wikilink")` で捕まえる。HTML として解析した SVG の `xlink:href` は名前空間つきの属性になり、`[href]` に合わないはずである (DOM では未実行)。指摘 4 の出力のとおり、Mermaid の SVG の `<a xlink:href>` は `stripRemoteImages` の後も残る。
   - 何が問題か: 確認のダイアログを通らずに遷移が始まる。遷移そのものは Rust が止める (`src-tauri/src/lib.rs:2535-2547`、`src-tauri/src/nav.rs:5-15` は自分のページ、`blob:`、`about:blank`、`about:srcdoc` だけを通す)。
   - 未確認: Mermaid の `securityLevel: "strict"` (`app/preview/render.ts:77`) でリンクが SVG に出るか。実機でのクリックの挙動。

6. 観点: Markdown の URL の検査が、プレビューの XHTML の検査より弱い。重大度: 低。
   - 根拠: `app/md.ts:40` の `safeUrl` は `/^\s*(javascript|vbscript|data):/i` だけで、スキームの途中のタブや先頭の制御文字を見ない。`app/preview/xhtml.ts:34-41` は `squeeze` で制御文字を除き、http、https、相対、`#` だけを通す。
   - 何が問題か: `java\tscript:` のような `href` が属性に残る。クリックは `linkAction` が捨てる。node で実行した結果、`linkAction("java\tscript:alert(1)")`、`"\x01javascript:1"`、`"data:text/html,x"`、`"file:///x"` はすべて `{"kind":"none"}`、`"https://e/"` だけ `{"kind":"browser"}` だった。CSP も `javascript:` を止める。二重の防御の一段目だけが緩い。

7. 観点: CSP が使っている範囲より広い。重大度: 低。
   - 根拠 (ADR との食い違い): `docs/adr/0042-ipc-trust-boundary.md:21` は `frame-src blob:` を PDF のためとする。今のコードで iframe を作るのは `app/plugins/sandbox.ts:9`、`app/preview/error-frame.ts:11`、`app/difftab/frame.ts:71` の 3 箇所で、どれも `srcdoc` を使う。blob の URL は `<img>` と、プラグインのフレームの中の `import` にしか使われていない (`rg -n "createObjectURL|createElement\(\"iframe\"\)" app`)。
   - 根拠 (ハッシュ): `tauri.conf.json:17` の 2 つのハッシュは main の文書にも効く。`openssl dgst -sha256 -binary app/plugins/frame.js | openssl base64` は `xmdittongS+lgQ6qR4IESu+Ia+/Slqs6z7PAoc/fJDk=` で、CSP の値と一致した。
   - 何が問題か: main の DOM に HTML を差し込めれば、sandbox なしの `srcdoc` の iframe でこの 2 つの起動コードをアプリのオリジンで走らせられる。ただし、どちらも `event.source === window.parent` の `init` とポートが無ければ何もしない (`app/plugins/frame.js:3`、`app/difftab/frame.ts` の `runtime` の先頭)。差し込みだけでは使えない。`frame-src blob:` と `nav.rs:13` の `blob:` 全許可は、使われていない余地である。

8. 観点: スクリプトが走ったと仮定したときに届く範囲。重大度: 中 (前提が成り立てば)。
   - 根拠: 
     - ファイル: `read_text`、`write_text` などは `may()` を通る (`src-tauri/src/lib.rs:712-753`)。`guard.rs` の `Reach::check` は、読みをワークスペース、共有ライブラリ、キャッシュ、設定のディレクトリ、Finder から落としたパスに、書きをワークスペースなどとゴミ箱に限る。`config.json` と `plugins/` には書けない。
     - 設定: `guard::merge` は `workspaces` を足すこと、実行ファイルのパス、`assistantApproved` を変えることを捨てる。
     - プロセス: `tool` は golem と shem の初めの語だけを見る (`lib.rs:2190-2194`、`guard::allowed`)。残りの引数は検査しない。`docs/adr/0042-ipc-trust-boundary.md:65` が「実装しないこと」として [ADR 0048](../adr/0048-paths-in-arguments-and-data-files.md) に委ねている。
     - `open_url` は http と https だけを通す (`lib.rs:1269`、`nav.rs:18-22`)。`install_plugin`、`add_workspace`、`set_binary` はネイティブのダイアログを要する。
   - 何が問題か: 登録したワークスペースの全ファイルの読み書きと、golem と shem の任意の引数での実行には届く。任意の実行ファイルの起動と、範囲の外のパスには、この確認の範囲では届かない。
   - 未確認: golem の出力先などの引数で範囲の外に書けるか ([ADR 0048](../adr/0048-paths-in-arguments-and-data-files.md) の実装は読んでいない)。

## 問題が見つからなかった項目

- Markdown の生 HTML: `app/md.ts:46-68,126-163` はテキスト、コード、alt、URL、言語名をすべて `esc` する。表の `aligns` は Rust の `table_alignment` の値 (`src-tauri/src/mdgm.rs:207-210`)。画像は外部とワークスペースの外を読まない (`md.ts:118-123`)。
- Golem の XHTML: `app/preview/xhtml.ts:22-31,46-73` はタグと属性の許可リストで作り直す。node の実行で、`onclick`、`style`、`href="java\tscript:…"` は消え、`class` の中の `"` は `&quot;` になり、`script`、`iframe` は中身ごと消え、`file:` と `//` の `href` は消えた。`node --test app/esc.test.ts app/links.test.ts app/preview/xhtml.test.ts` は 12 件すべて通った。
- SVG: `app/preview/render.ts:65-70` は blob の `<img>` で出す。ライブラリの画像も `image.src` (`app/library-view.ts:389-401`)。SVG を文書として開く iframe や `object` は無い。
- Mermaid: `securityLevel: "strict"` (`app/preview/render.ts:77`)。誤りの文は `esc` する (`:82`)。
- shem の PNG: パスを `esc` して `data-src` に入れ、blob の `<img>` にする (`app/preview/render.ts:144-149`)。
- ファイル名とフォルダ名: `app/ui/tree.ts:103-116`、`app/ui/shell.ts:200-205`、`app/trashpanel.ts:157`、`app/keywordpanel.ts:45-53`、`app/bookmarkpanel.ts:70-72` は `esc` を通す。ブックマークとメタの JSON は型を検査する (`app/bookmarks.ts:21-35`、`app/notes.ts:10-33`)。
- 問題パネル、通知、検索: 本文は `esc` (`app/problemsmount.ts:60-70`、`app/ui/notices.ts:69`、`app/searchpanel.ts:46`)。
- git: コミットの要約と ID、差分の本文は `esc` (`app/gitpanel.ts:147`、`app/difftab/text.ts:48-63`)。差分のタブは `sandbox="allow-scripts"` の iframe と専用の CSP、`MessageChannel` で動く (`app/difftab/frame.ts:63-73`)。
- アシスタントの答え: `explanation`、`reason`、`note`、`model`、`references`、差分は `esc` (`app/assistant/mount.ts:91-136`)。
- プラグイン: `allow-scripts` だけの sandbox、`connect-src 'none'` の CSP、IPC と親の DOM に届くときは起動しない自己検査 (`app/plugins/sandbox.ts:5-18`、`app/plugins/frame.js:9-19`)。承認のダイアログと状態の表示は `esc` (`app/plugins/approval-dialog.ts:39`、`app/plugins/mount.ts:98`、`app/library-view.ts:353-357`)。
- プロット: セル、レーン名、ラベルは `esc`、色は固定の `PALETTE` (`app/plot/view.ts:45-46,74,81,160-167,180`)。
- Tauri の設定: `withGlobalTauri`、asset protocol、remote の capability は `tauri.conf.json` と `capabilities/*.json` に無い (`rg -n "dangerous|unsafe-eval|withGlobalTauri|assetProtocol|remote"` は CSP の `wasm-unsafe-eval` の 2 行だけ)。capability の `windows` は名前で限られている。

## 未確認

1. sink の全行。候補 385 行のうち、次のファイルは一部しか読んでいない: `app/library-view.ts`、`app/library-ktav*.ts`、`app/libpanel.ts`、`app/attach.ts`、`app/ui/mergedialog.ts`、`app/editor/panes.ts`、`app/tools.ts`、`app/ed/*`、`app/fontpanel.ts`、`app/difftab/snapshot-view.ts`、`app/embed.ts`、`app/wikilinkmount.ts:157` の埋め込みの展開。
2. 実機での CSP の効き方。ビルドしたアプリでの確認はしていない。
3. macOS の WKWebView で、sandbox の iframe から `window.webkit.messageHandlers.ipc` に届くか。`app/plugins/frame.js:9` は `__TAURI_INTERNALS__`、`__TAURI__`、`ipc` だけを見て、`webkit.messageHandlers` を見ない (`rg -n "messageHandlers" app src-tauri/src` は fixtures だけ)。Tauri の invoke key で拒まれる見込みだが、動かしていない。
4. `open_pdf` (`src-tauri/src/lib.rs:1135-1157`)。`may()` は canonical なパスで範囲を見るが、拡張子と `is_file` は元のパスで見て `/usr/bin/open` に渡す。ワークスペースの中の `x.pdf` という名前のシンボリックリンクが `.command` などを指すとき、書き手が「PDF を開く」を押すと何が開くかは、sandbox で `open` を動かせず確かめていない (XSS ではなく、開いた内容からの実行の経路)。
5. `may()` で確かめた後に元のパスで読み書きする間の、シンボリックリンクの差し替え (TOCTOU)。webview からシンボリックリンクを作れるコマンドがあるかも見ていない。
6. Rust の `guard.rs`、`nav.rs` のテストの実行。`tab_ipc.rs`、`plugin_approval.rs`、`assistant*.rs`、`git/`、`lsp.rs`、`process.rs` は読んでいない。
7. mermaid 12.3.0、dompurify 3.5.1、tauri 2.12.5 (`package-lock.json`、`Cargo.lock`) の既知の脆弱性の照合。
