# セキュリティの監査 (2026-12-08)

- 日付: 2026-12-08
- 読んだコミット: `9cd547b8ac7861ebb93b325cc0b2e1341831be50`
- 範囲: リポジトリ全体。前回の監査 ([2026-12-07-security-audit.md](2026-12-07-security-audit.md)) は XSS を中心に見たので、それ以外の観点 (秘密の情報の混入、外から来る入力の扱い、権限、依存の取り込みと固定) を厚く見るよう頼んだ。
- 使ったモデル: Claude Code の `auditor` (Fable)
- 指定した推論の強さ: 指定なし
- `auditor` が報告した推論の強さ: 低 (low)
- 監査の前後で、作業ツリーは変わらなかった (監査に使った worktree で、`git status`、`HEAD`、`git stash list`、`git diff HEAD` の shasum、追跡していないファイルの shasum を比べた)。

以下は `auditor` が返した指摘を、変えずに貼ったものである。ADR の番号へのリンクだけを `adr-guard links --fix` で足した。

---


- 推論の強さ (reasoning effort): 低 (low)
- 読んだコミット: `9cd547b8ac7861ebb93b325cc0b2e1341831be50` (`git rev-parse HEAD` を `/private/tmp/claude-501/s/020389780792/scratchpad/audit-1208` で実行して確認)
- 範囲: リポジトリ全体 (`app/`、`src-tauri/`、`scripts/`、`.github/workflows/`、`.githooks/`、依存の固定)。XSS の sink は前回 (`docs/audits/2026-12-07-security-audit.md`) が見たので読み直していない。
- 動かしたもの: `rg`、`git`、`node` (lock の集計)、手元の `golem 0.1.0-rc4` (`~/.local/bin/golem`) と `git 2.56.0` を `$TMPDIR` の使い捨てのディレクトリで実行。アプリのビルドと起動、`cargo test`、`npm audit`、`cargo audit` は行っていない。
- 対象の作業ツリーには書いていない (終了時の `git status --porcelain | wc -l` は `0`)。`$TMPDIR` に作った検証用のディレクトリは消した。

## 指摘

### 重大度: 中

**1. 観点: 外から来る入力の扱い (golem の引数)。`tool` コマンドで、webview から任意の実行ファイルとシェルスクリプトを動かせる。**

- 根拠 (実装): `src-tauri/src/lib.rs:2381-2385` の `tool_now` は `guard::allowed(&name, &args)` と `may(&app, &cwd, RD)` だけを見て、`args` をそのまま `process::run` に渡す。`src-tauri/src/guard.rs:222-238` の `allowed` は、`golem explain` のほかは初めの語が一覧 (`guard.rs:173-185`、`build`、`new` などを含む) にあるかだけを見る。
- 根拠 (golem): `golem build --help` の出力に次の行がある。
  ```
  --check-font-licenses    出力するフォントの許諾を ktav で確認する
  --ktav PATH              許諾確認に使う ktav の実行ファイル
  --staging-dir DIR        フォントの許可を受けた成果物の作業先
  ```
- 根拠 (実行): `$TMPDIR` に `golem new ./proj --no-fonts` で作ったプロジェクトに、フォント 1 つと、実行ビットの無い `license` というファイル (`-rw-r--r--`、中身は `echo "RAN-BY-SH: $0 $*" > …/ran.log`) を置き、プロジェクトの中で `golem build --target pdf --check-font-licenses --ktav /bin/sh` を実行した。`ran.log` に次の行が書かれた。
  ```
  RAN-BY-SH: license check --json --format pdf --font-use embedded --project /private/tmp/claude-501/aud1208/proj --font-path fonts/NotoSerifJP-Regular.otf --face 0 --sha256 2c9a12db…
  ```
  golem は `<PATH> license check …` をプロジェクトのルートを cwd にして起動する。`/bin/sh` を渡すと、cwd の `license` がシェルスクリプトとして走る。`--target html` では走らなかった (フォントを出力する計画があるターゲットで走る)。
- 根拠 (ADR): `docs/adr/0050-*.md:7,27` は、実行ファイルのパスを IPC の引数から外し、変えるときは Rust がネイティブの確認を出すと決めている。`docs/adr/0042-ipc-trust-boundary.md:65` は「サブコマンド以外の引数の検査」を実装しないこととし、`docs/adr/0048-*.md` に委ねるが、[ADR 0048](../adr/0048-paths-in-arguments-and-data-files.md) が扱うのは `-` で始まるファイル名だけで、それも TypeScript の側 (`app/preview/pdf.ts:18` の `argPath`) で行う。
- 何が問題か: webview でスクリプトが走れば、`write_text` (`lib.rs:951-960`) でワークスペースに `license` を書き、`invoke("tool", {name:"golem", cwd:<プロジェクト>, args:["build","--target","pdf","--check-font-licenses","--ktav","/bin/sh"]})` で、書き手の権限の任意のコマンドに届く。[ADR 0042](../adr/0042-ipc-trust-boundary.md) と 0050 が守るとした「実行ファイルは Rust だけが決める」が、golem のオプションを経て破れる。同じ理由で、`golem new <範囲の外の絶対パス>`、`--staging-dir`、`--ktav-state-dir`、`shem render <任意の PDF> <任意の出力先>` も範囲 (`Reach`) の外を読み書きできる。アプリ自身は `--ktav` を golem に渡していない (`rg -n -e '--ktav|--check-font-licenses|--staging-dir|--font-approval' app src-tauri/src` はテストを除いて 0 件)。
- 前提と未確認: 前提は webview でのスクリプトの実行で、前回の監査はその経路を見つけていない。Tauri の `invoke` を通した実行は、アプリを起動していないので未確認 (Rust の側はコードを読んだだけ)。同梱の golem (`tools.versions` の `golem v0.1.0-rc4`) は取得しておらず、手元の同じ版の表示のバイナリで確かめた。

**2. 観点: 権限 (書ける範囲)。ワークスペースの `.git/` に webview から書ける。**

- 根拠 (実装): `src-tauri/src/guard.rs:137-168` の `Reach::check` は、ルートの下かどうかだけを見て、`.git` を除かない (`rg -c '\.git' src-tauri/src/guard.rs` は 0 件)。`write_text`、`move_path`、`copy_file`、`remove_path` (`lib.rs:951-1090`) は `may(…, WR)` だけを通る。
- 根拠 (実行): `$TMPDIR` で `git init` したリポジトリの `.git/config` に `[core] fsmonitor = "echo FSMONITOR-RAN > …/ran.log; false"` を足して `git status` を実行すると、`ran.log` に `FSMONITOR-RAN` が書かれた (`git version 2.56.0`)。
- 何が問題か: webview でスクリプトが走れば、`.git/config` に `core.fsmonitor` などを書ける。Aleph の libgit2 は実行しないが、書き手が後でそのフォルダで git の CLI (プロンプトの `git status` を含む) を使うと、書かれたコマンドが走る。remote の URL を書き換えてから `git_operation` の push を呼び、原稿を別の接続先へ送る経路にもなる (SSH はエージェントの鍵で認証する、`src-tauri/src/git/remote.rs:92-95`)。指摘 1 と同じく、前提は webview でのスクリプトの実行である。
- 未確認: アプリを通した書き込みは動かしていない。

### 重大度: 低

**3. 観点: 権限 (Tauri の capability)。アプリのコマンドは、capability の `windows` で限られていない。**

- 根拠: `src-tauri/build.rs` は `tauri_build::build()` だけで、`AppManifest::commands` を使っていない。`src-tauri/capabilities/*.json` の 3 つは `core:*` の権限だけを並べる。Tauri 2 では、`invoke_handler` に登録したコマンドは、こうしない限りアプリのオリジンのすべての webview から呼べる (Tauri の仕様の理解にもとづく。実機では未確認)。コマンドは `lib.rs` に 105、ほかに 19 ある (`rg -c "tauri::command" src-tauri/src`)。
- 何が問題か: `plain-*`、`pages-*`、`imelog-*`、`library` など、どのウィンドウでスクリプトが走っても、`tool`、`write_text`、`git_operation` に届く。ウィンドウごとに確かめているのは `tab_ipc.rs:207` と `plugin_approval.rs:349`、`library_window` を呼ぶコマンドだけである。`docs/adr/0042-ipc-trust-boundary.md:59` が capability を「使うウィンドウの名前に限る」とした効果は、core のコマンドにしか及ばない。

**4. 観点: 権限 (範囲の外への書き込み)。グローバルの Git 設定を、確認なしで webview から書ける。**

- 根拠: `src-tauri/src/lib.rs:1650-1656` の `git_save_global_identity` は `may()` もネイティブの確認も通らない。`src-tauri/src/git/identity.rs:109-121,134-137,155-160` で、書く先は Rust が求めたグローバルの設定 (`~/.gitconfig` か XDG) と一致するものに限られ、書くのは `user.name` と `user.email` だけで、改行と NUL は拒む (`identity.rs:174`)。
- 何が問題か: webview でスクリプトが走れば、書き手のすべてのリポジトリの署名の名前とメールアドレスを、黙って変えられる。書ける鍵は二つに限られるので「低」。`docs/adr/0050-*.md` の「範囲の外は書き手が選んだときだけ」と揃っていない。

**5. 観点: 依存の取り込みと固定。同梱する golem、shem、ktav、sofel は、リポジトリの中のハッシュで固定されていない。**

- 根拠: `scripts/bundle-tools.sh:99-111` の `released` は、配布物と `SHA256SUMS` (ktav は `<archive>.sha256`) を同じリリースの URL から取って照合する。`tools.versions:6-10` はタグだけを持つ。llama.cpp とモデルは `tools.versions:14,19` の SHA-256 と照合する (`bundle-tools.sh:69-70,132-141,251-255`)。
- 何が問題か: 4 つの道具は、タグの付け替えやリリースの差し替えを見つけられない。照合が守るのは転送の壊れだけである。4 つとも同じ持ち主 (`tett23`) のリポジトリである。

**6. 観点: 依存の取り込みと固定 (CI)。`tett23/adr-guard` だけタグで参照している。**

- 根拠: `.github/workflows/ci.yml:26` は `uses: tett23/adr-guard@v0.13.1`。ほかの action はすべてコミットの SHA で固定している (`actions/checkout@3d3c42e…` など)。`assistant-bench.yml` の `tett23/dotfiles` は `ref: c4afd3b2…` で固定している。
- 何が問題か: タグは付け替えられる。このジョブの権限は `contents: read` で、`persist-credentials: false` なので、届く範囲は狭い。

**7. 観点: 依存の取り込みと固定 (CI の道具)。Node と Rust の版が固定されていない。**

- 根拠: 3 つのワークフローの `node-version: lts/*`、`ci.yml:133-135` の `rustup toolchain install stable`。依存そのものは lock で固定している (`npm ci`、`cargo … --locked`、`scripts/build-canvas.sh:5` の `--locked`、`cargo install cargo-audit --version 0.22.2 --locked`)。
- 何が問題か: 同じコミットでも、動かす日によって道具の版が変わる。メンテナーの決まり (Node は常に最新 LTS) に沿う選択で、再現性との引き換えである。

**8. 観点: 外から来る入力の扱い (CI)。ビルドとテストを省くかの判定を、プルリクエストの側のスクリプトが決める。**

- 根拠: `.github/workflows/ci.yml:66-87` の `changes` は、`pull_request` で checkout した (プルリクエストの変更を含む) `scripts/docs-only.sh` に変更の一覧を渡し、その出力が `true` なら `app` のジョブを省く (`ci.yml:95`)。
- 何が問題か: `scripts/docs-only.sh` を書き換えるプルリクエストは、自分の `app` のジョブを省ける。権限は `contents: read` で秘密は渡らないので、害は「緑に見える」ことに限られる。`scripts/check-translations.sh` の検査も同じ形である。

**9. 前回の指摘で今も残るもの (コードの該当行が残っているかだけを確かめた)。**

- 前回の 1 (`app/diag/mount.ts:50` の `class="dgi ${d.severity}"`)、2 (`app/ui/notices.ts:76`、`app/problemsmount.ts:85` の `lv-${n.level}`)、3 (`app/preview/render.ts:48` の `${s.html}`)、4 (`app/preview/svgimages.ts:7` の `ATTR`)、6 (`app/md.ts:40` の `safeUrl`)、7 (`src-tauri/tauri.conf.json:17` の `frame-src blob:`) は残っている。5 の `app/links.ts` は前回のコミットから変わっていない (`git diff --stat c06717e HEAD -- app/links.ts` に出ない)。
- 前回の 1 に関わる `app/diag/parse.ts` は 3 行変わっているが、読んでいない。
- 前回の 8 (golem と shem の引数) は、この報告の指摘 1 で届く範囲を確かめた。

## 未確認

1. `open_pdf` のシンボリックリンク (前回の未確認 4)。`src-tauri/src/lib.rs:1345-1367` は、範囲を canonical なパスで、拡張子と `is_file` を元のパスで見て `/usr/bin/open` に渡す形のままである。ワークスペースの中の `x.pdf` というリンクが `.command` などを指すときに何が開くかは、sandbox で `open` を動かせず確かめていない。
2. `may()` の後に元のパスで読み書きする間の差し替え (TOCTOU、前回の未確認 5)。webview からシンボリックリンクを作るコマンドは無い (`rg -n "symlink\(" src-tauri/src` はテストの中だけ)。
3. 既知の脆弱性の照合。`npm audit` と `cargo audit` は、依存の一覧を外へ送るかネットワークが要るので動かしていない。lock の版は tauri 2.12.5、wry 0.57.1、git2 0.21.0、libgit2-sys 0.18.8+1.9.7、openssl-src 300.6.1+3.6.3、zip 9.9.0。CI の `audit.yml` が同じ照合をしている。
4. 配布物の署名と公証。`src-tauri/tauri.conf.json` と `tauri.macos.conf.json` に署名、entitlements、updater の設定が無く、リリースを作るワークフローも無い。配布のしかたはリポジトリから読み取れなかった。
5. 読んでいない Rust のファイル: `lsp.rs`、`watchfs.rs`、`fsevents.rs`、`tree_move.rs`、`dropcopy.rs`、`zipout.rs`、`ktav_library.rs`、`ktav_compose.rs`、`font_import.rs`、`resource_library/`、`project_init.rs`、`assistant_manual.rs`、`assistant_project.rs`、`mdconvert/`、`handout.rs` の中身。`plugin_approval.rs` と `tab_ipc.rs` は頭だけ読んだ。
6. `bench/assistant/` の取得元 (`sources.json`) と、`scripts/` の `check-*-webkit.sh`、`dev-canvas.sh`。
7. Codex のコネクタ (`--sandbox read-only`) が、原稿の中の指示で作業フォルダの外のファイルを読んで答えに入れるか。

## 問題が見つからなかった項目

- 秘密の情報の混入: 作業ツリーに鍵の形の文字列は無い (`rg` で `ghp_`、`github_pat_`、`sk-`、`AKIA`、`PRIVATE KEY`、`hf_`、`xox?-` を探して 0 件)。履歴も同じ (`git log --all -p -G'…'` で 0 件)。`.env`、`.pem`、`.key`、`credentials` の名前の追跡ファイルは無い (`git ls-files | rg -i …` で 0 件)。
- Git の認証情報: HTTPS のユーザー名とパスワードは IPC の引数で渡すだけで、保存しない (`app/git-settings.ts:183-187`、`rg -n "localStorage|sessionStorage|indexedDB" app` は 0 件)。`remote.rs:224-241` が接続先のハッシュに結び付け、`remote.rs:39-47` が URL の中の `user:pass@` を拒み、リダイレクトを追わない (`remote.rs:255,292`)。証明書と SSH のホスト鍵の検証は libgit2 に任せ、コールバックで緩めていない (`remote.rs:115-116`)。
- Git のリモートの URL: HTTPS と SSH だけを通す (`remote.rs:35-67`)。初期化は外部のテンプレートを使わない (`git.rs:321-325`)。
- 設定の保護: `guard::merge` (`guard.rs:313-347`) は、ワークスペースを足すこと、6 つの実行ファイルのパスと `libraryDir` を変えること、`assistantModel` と `assistantApproved` を変えることを捨て、`gitPath` を消す。`set_binary` と `choose_binary` はネイティブのダイアログを通る (`lib.rs:1568-1603`)。
- 外部プロセスの起動: すべて引数の配列で起動し、シェルを通さない (`process.rs:18-20`、`connectors.rs:277-283`、`models.rs:104-108`、`lib.rs:1356,1482,1492,1510`)。ログインシェルを使うのは `command -v <固定の名前>` だけである (`connectors.rs:192-194`)。`open_url` は http と https だけを通す (`lib.rs:1479-1487`、`nav.rs:18-22`)。
- アシスタントのコネクタ: Claude Code は `--tools ""`、Codex は `--sandbox read-only --ephemeral` と空の作業フォルダで起動する (`connectors.rs:72-103`)。作業フォルダは 0700 にする (`connectors.rs:350-364`)。
- ローカルのモデル: 一覧はバイナリに埋め込み (`models.rs:28-32`)、取得はリビジョン固定の URL からで、SHA-256 が合わなければ消す (`models.rs:40-42,75-125`)。llama-server は 0700 のディレクトリの UNIX ソケットで待つ (`llama.rs:447-458`)。
- npm の lock: 192 件すべて `registry.npmjs.org` からで、`integrity` の無いものは無い (node で集計して `none`)。
- Cargo の lock: 447 件すべて crates.io で、git の取得元は無い (`rg '^source = ' src-tauri/Cargo.lock | sort | uniq -c`)。
- CI の権限: `ci.yml` と `audit.yml` は `contents: read`、`pull_request_target` を使わず、checkout はすべて `persist-credentials: false`。`assistant-bench.yml` は既定を `permissions: {}` にし、リポジトリのコードを動かすジョブにトークンを渡さず、issue を書くジョブは値の形を検査する (`assistant-bench.yml:212-214`)。
- hook: `.githooks/commit-msg` と `pre-commit` は、リポジトリのスクリプトと `adr-guard` を呼ぶだけである。
- Tauri の設定: リリースのビルドに devtools の feature は無い (`src-tauri/Cargo.toml:15` の `features = []`)。ウィンドウの遷移は自分のページ、`blob:`、`about:blank`、`about:srcdoc` に限る (`lib.rs:2734-2747`、`nav.rs:5-15`)。

## 関係するファイル

- `/private/tmp/claude-501/s/020389780792/scratchpad/audit-1208/src-tauri/src/lib.rs`
- `/private/tmp/claude-501/s/020389780792/scratchpad/audit-1208/src-tauri/src/guard.rs`
- `/private/tmp/claude-501/s/020389780792/scratchpad/audit-1208/src-tauri/src/git/identity.rs`
- `/private/tmp/claude-501/s/020389780792/scratchpad/audit-1208/src-tauri/src/git/remote.rs`
- `/private/tmp/claude-501/s/020389780792/scratchpad/audit-1208/src-tauri/build.rs`
- `/private/tmp/claude-501/s/020389780792/scratchpad/audit-1208/src-tauri/capabilities/default.json`
- `/private/tmp/claude-501/s/020389780792/scratchpad/audit-1208/scripts/bundle-tools.sh`
- `/private/tmp/claude-501/s/020389780792/scratchpad/audit-1208/tools.versions`
- `/private/tmp/claude-501/s/020389780792/scratchpad/audit-1208/.github/workflows/ci.yml`
- `/private/tmp/claude-501/s/020389780792/scratchpad/audit-1208/docs/adr/0042-ipc-trust-boundary.md`
- `/private/tmp/claude-501/s/020389780792/scratchpad/audit-1208/docs/adr/0048-paths-in-arguments-and-data-files.md`
- `/private/tmp/claude-501/s/020389780792/scratchpad/audit-1208/docs/adr/0050-writer-chosen-paths-only.md` (ファイル名の後ろの部分は確かめていない。`docs/adr/0050-*.md` で引いた)
