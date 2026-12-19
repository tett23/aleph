# ADR 0312: Qwen4 の分割 GGUF モデルに対応し、llama.cpp を b13507 に上げる

Status: accepted-pending

## 文脈

Aleph のローカルアシスタントは、仮の既定モデルとして `Qwen3.5-4B-Q4_K_M.gguf`（単一ファイル、2,740,937,888 バイト）を使っている（[ADR 0086](0086-qwen3-5-4b-as-provisional-default-model.md)、[ADR 0298](0298-download-qwen-model-on-enable-with-progress.md)）。
しかし、2026-12-19 時点で公式の Qwen 組織が公開している Qwen4 系モデルは `Qwen/Qwen4-35B-A3B` と `Qwen/Qwen4-35B-A3B-FP8` の二つだけであり、0.8B、2B、4B といった小型の Qwen4 は存在しない。
そのため、Qwen4 を Aleph から利用するには、35B クラスの複数シャードに分割された GGUF モデルを扱う仕組みが必要である。

一方で、Qwen4-35B-A3B は容量とメモリ消費が大きく、Q4_K_M で 32.90 GB、Q2_K でも 27.86 GB に達する。
すべての利用者に Qwen4 を無条件に既定化すると、メモリやストレージが小さい Mac ではダウンロードに失敗するか、推論時にメモリ不足で動作しない。
加えて、GitHub Actions の標準 macOS arm64 ランナーはメモリ 7 GB、ストレージ 14 GB であるため（[ADR 0081](0081-assistant-with-local-llm-and-connectors.md)）、CI の予算計測でも Qwen4 を動かせない。

したがって、この ADR では三つの変更をまとめて設計する。
第一に、`bench/assistant/models.json`、`tools.versions`、および Rust と TypeScript のモデル管理処理を拡張し、単一ファイルとの後方互換を保ったまま複数シャードの GGUF モデルに対応する。
第二に、同梱およびベンチマーク用の `llama.cpp` を `b12466` から `b13507` に更新する。
第三に、`qwen3.5-4b` を小型環境向けおよびフォールバック用の既定として残しつつ、システムメモリと空きディスク容量に応じた 3 段階の推奨モデル（`qwen4-35b-a3b-q4_k_m`、`qwen4-35b-a3b-q2_k`、`qwen3.5-4b`）を選び、設定画面に検出した環境情報と「推奨」バッジを表示する方針を導入する。

## 調査した事項

この節には、2026-12-19 時点で Hugging Face API、GitHub API、および現在のワークツリー（コミット `100ce7127949cf7a05c8b66cad556d3ce50c3587`）から確認した事実だけを書く。

### 公式 Qwen4 モデルと GGUF 配布物

Hugging Face の公式 `Qwen` 組織が公開している Qwen4 モデルは、`Qwen/Qwen4-35B-A3B` と `Qwen/Qwen4-35B-A3B-FP8` の二つだけである。
0.8B、2B、4B といった小型の Qwen4 モデルは公開されていない。

`ggml-org/Qwen4-35B-A3B-GGUF`（リビジョン `3491e7cd686ae33d406931faf76db98fc6cb9c06`）は、リポジトリ直下に分割 GGUF ファイルをフラットに配置している。
ファイル名に `/` を含まないため、既存のファイル名検証（[`src-tauri/src/models.rs`](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/models.rs#L49-L58)）と整合する。
確認した量子化セットは次の二種類である。

| 量子化 | 合計サイズ（バイト） | ファイル名 | サイズ（バイト） | SHA-256 |
| --- | --- | --- | --- | --- |
| `Q4_K_M` | 32,897,838,496（32.90 GB） | `Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf` | 10,948,032 | `3541f3a49fa532033534566924d059f408365636fb0bb7e43743e3a1868e972c` |
| `Q4_K_M` | 同上 | `Qwen4-35B-A3B-Q4_K_M-00002-of-00003.gguf` | 27,989,660,224 | `5adee87dac6970b651dae0221d822f8ffbe99f3dbd49b9f654c750ae091a0634` |
| `Q4_K_M` | 同上 | `Qwen4-35B-A3B-Q4_K_M-00003-of-00003.gguf` | 4,897,230,240 | `70d8ede707bb6c36bdd91c3d728b76378e61a991177cdcc7b65bee70dde5f5e7` |
| `Q2_K` | 27,864,673,920（27.86 GB） | `Qwen4-35B-A3B-Q2_K-00001-of-00003.gguf` | 10,948,256 | `6461af7b5ba3b888925e85cfbd15834705e30e69234c528963170b1ee051efd1` |
| `Q2_K` | 同上 | `Qwen4-35B-A3B-Q2_K-00002-of-00003.gguf` | 23,459,811,904 | `71b83f6501e5356adffa7ae5c4dbb485018e2c47b9c1784b44d903cc31af174f` |
| `Q2_K` | 同上 | `Qwen4-35B-A3B-Q2_K-00003-of-00003.gguf` | 4,393,913,760 | `92caba995e51efe9f9ccca4752f14d4cf753d893e7ed57d5d171483f66a86f8f` |

別案として `unsloth/Qwen4-35B-A3B-GGUF`（リビジョン `3260a77d6f04ad2a5b227b1915b6a1d148140fad`）には `UD-Q4_K_M`（2 シャード、合計 35.18 GB）があるが、リポジトリ内の `UD-Q4_K_M/` サブディレクトリに置かれている。
`ggml-org/Qwen4-35B-A3B-GGUF` のライセンス識別子は今回の API 確認情報に含まれていないため未確認である。
実装時に Hugging Face API でライセンスを確認して `bench/assistant/models.json` に記録する。

### llama.cpp の現在版と更新先

現在ピン留めされている `llama.cpp` は [`tools.versions`](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/tools.versions#L17) と [`bench/assistant/sources.json`](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/bench/assistant/sources.json#L2-L7) のどちらも `b12466`（2026-11-17）である。
`b12466` には `src/models/qwen4exp.cpp` が含まれている。

更新先の候補は `b13507`（2026-12-19）である。
macOS arm64 向けアーカイブ `llama-b13507-bin-macos-arm64.tar.gz` は 17,854,582 バイトで、GitHub Release API が返す digest は `sha256:b3bd554e745f7549698cdb0bcc70e6bc337641cbf379d46c1f404ba181b70018` である。
ただし、[`tools.versions`](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/tools.versions#L5-L7) の規定により、更新コミット時にはリリース API の値ではなく、実際にダウンロードしたアーカイブに `shasum -a 256` を実行して算出した SHA-256 を記入する必要がある。
また、`llama-b13507-bin-macos-arm64.tar.gz` の中に含まれる `.dylib` ファイル名の一覧が `b12466` と同一かどうかは未確認である。

### 既存のモデル管理とテスト構造

現在の [`src-tauri/src/models.rs`](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/models.rs#L13-L24) の `Model` 構造体は、`file`、`size`、`sha256` を単数だけ持つ。
`validate_filename`（[`src-tauri/src/models.rs`](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/models.rs#L49-L58)）は空文字列、`.`、`..`、`/`、`\` を拒否し、保存先が `models_dir` 直下の単一通常ファイル名であることを保証している。
`downloaded`、`dest_of`、`download_with_progress`、`delete` はすべて単一ファイルを前提としている。

[`src-tauri/src/lib.rs`](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/lib.rs#L2480-L2625) は `model_path` が返したパスを `llama::Local::with_server` および `stop_model` に渡している。
`stop_model`（[`src-tauri/src/llama.rs`](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/llama.rs#L682-L689)）は起動中プロセスの `r.model` パスとの一致で停止対象を判定する。
[`src-tauri/Cargo.toml`](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/Cargo.toml#L28) はすでに `libc = "0.2"` に依存している一方、システムメモリ量や空きディスク容量を調べる関数は `src-tauri/src/` に存在しない。

[`scripts/bundle-tools.sh`](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/scripts/bundle-tools.sh#L277-L278) は `tools.versions` 内の `model` で始まる行をすべてスキップし、アプリへのモデル同梱を行わない（[ADR 0298](0298-download-qwen-model-on-enable-with-progress.md)）。
`pinned` 関数（[`scripts/bundle-tools.sh`](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/scripts/bundle-tools.sh#L153-L176)）は `llama.cpp` 行に列挙されたファイルを展開先から `resources/llama.cpp/` と `resources/licenses/llama.cpp/` へコピーする。

既存の単体テストには、現在の 4 候補と単一ファイル前提に固定された検査がある。
[`src-tauri/src/models.rs`](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/src-tauri/src/models.rs#L493-L530) の `the_list_has_the_four_candidates_with_qwen3_5_4b_as_the_default` および `the_bundled_default_is_the_model_row_of_tools_versions`、[`scripts/bundle-tools.test.ts`](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/scripts/bundle-tools.test.ts#L491-L501) の `the model row of tools.versions is the default model of the list`、[`bench/assistant/lib/set.test.ts`](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/bench/assistant/lib/set.test.ts#L93-L108) の `the model list has the four candidates, pinned, with the fields the app will need` が該当する。
加えて、[`bench/assistant/run.ts`](https://github.com/tett23/aleph/blob/100ce7127949cf7a05c8b66cad556d3ce50c3587/bench/assistant/run.ts#L153) の `modelFile` も単一ファイル前提で取得している。

## 実装すること

### 複数シャードのモデル定義と台帳

`bench/assistant/models.json` の各モデル定義に、任意の `files` 配列と任意の `recommended` 真偽値を追加する。
単一ファイルの既存 4 モデル（`qwen3-0.6b`、`qwen3.5-0.8b`、`qwen3.5-2b`、`qwen3.5-4b`）は `files` を省略したまま後方互換を保ち、`qwen3.5-4b` は引き続き `default: true`（フォールバック既定）とする。

複数シャードのモデル（`qwen4-35b-a3b-q4_k_m` と `qwen4-35b-a3b-q2_k`）は `ggml-org/Qwen4-35B-A3B-GGUF` のリビジョン `3491e7cd686ae33d406931faf76db98fc6cb9c06` から登録する。
`files` には先頭シャード（`00001-of-00003`）から順に各シャードの `file`、`size`、`sha256` を並べ、トップレベルの `file` と `sha256` は先頭シャードと一致させ、トップレベルの `size` は全シャードの `size` の合計と一致させる。
`qwen4-35b-a3b-q4_k_m` と `qwen4-35b-a3b-q2_k` の両方にも `recommended: true` を付け、後述の 3 段階の環境しきい値（`minRamBytes`、`minFreeDiskBytes`）で対象 Mac に合うモデルを一つ選ぶ。

`tools.versions` には、`model <file> <repo> <revision> <sha256>` の既存の 5 列形式を変えずに、複数行を置ける台帳として運用する。
具体的には、`qwen3.5-4b` の 1 行を残したまま、`qwen4-35b-a3b-q4_k_m` の 3 シャード分と `qwen4-35b-a3b-q2_k` の 3 シャード分の計 6 行を追加し、合計 7 行の `model` 行で全推奨候補とフォールバック既定を固定する。
`scripts/bundle-tools.sh` はすでに `model ` で始まるすべての行をスキップするため、シェルスクリプト本体を変更する必要はない。

`src-tauri/src/models.rs` の `validate_model` は、`files` が指定されているときに空配列、重複するファイル名、`/` や `\` や `..` や `.` や空文字列を含むファイル名、ならびにトップレベルの `file`、`size`、`sha256` との不整合を拒否する。
`dest_of` と `model_path` は常に先頭シャード（`m.shards()[0].file`）のパスを返し、これを `llama-server --model` と `llama::Local::stop_model` に渡す。

### llama.cpp b13507 への更新

`tools.versions` と `bench/assistant/sources.json` の `llama.cpp` のタグを `b12466` から `b13507` に更新し、アーカイブ名を `llama-b13507-bin-macos-arm64.tar.gz` とする。
実装時は、ダウンロードしたアーカイブに対して `shasum -a 256` を実行して SHA-256 を確定し、`tar -tzf` で含まれる `.dylib` ファイル名の一覧を確かめてから `tools.versions` を更新する。
あわせて `bench/assistant/run.ts` の `modelFile` を複数シャード対応に拡張し、全シャードを取得して SHA-256 を検証したうえで先頭シャードのパスを `llama-server` に渡す。

### 複数シャードのダウンロード、検証、配置、削除

`download_with_progress` は、開始前に全シャードのファイル名と HTTPS の固定リビジョン URL を検証し、純粋関数 `check_disk_space(free_bytes, m.size)` で全シャードの合計サイズと保存先ディスクの空き容量を照合する。
ディスク空き容量がモデルの合計サイズ `m.size` 未満であれば、ダウンロードを開始せず、[ADR 0189](0189-say-what-to-do-next-in-error-messages.md) に従って何が起きたかと次の一手を示すエラーを返す。

各シャードは先頭から順に 1 ファイルずつ `/usr/bin/curl -fsSL --retry 3 -o <shard>.part <url>` で取得する。
進捗通知（`aleph:model-download-progress`）は、完了済みシャードのバイト数と現在の `<shard>.part` のバイト数の合計を `receivedBytes`、`m.size` を `totalBytes` として合算し、`shardIndex`（1 始まり）と `shardCount` を添えて 100 ms 間隔で送る。
`receivedBytes` は `totalBytes` 以下にクランプし、`downloading` 中の `percent` は単調非減少を保つ。

各シャードの取得完了後は、そのシャードの SHA-256 を検証し、一致すれば `<shard>.staged` へリネームする。
すべてのシャードの検証が通った後、最終シャードから逆順に `<shard>.staged` を `<shard>` へリネームし、先頭シャードを最後に配置する。
途中でリネームが失敗した場合は残った `.staged` を削除してエラーを返す（先頭シャードが最後に配置されるため、新規導入時に不完全な状態が `downloaded` に現れない）。
途中で失敗、SHA-256 不一致、またはキャンセルが発生したときは、実行中の `curl` を停止し、そのモデルに関するすべての `.part` と `.staged` ファイルを削除して、すでに配置済みの完全なモデルには触れない。

`downloaded(dir, list)` は、モデルの全シャードが `dir` 直下の通常ファイルとして揃っているときだけそのモデル ID を返す。
一部のシャードだけが存在する状態は未配置として扱う。
`delete(dir, list, id)` はモデルの全シャードを削除する。
存在しないシャード（`ErrorKind::NotFound`）はスキップして残りを削除し、一つも存在しなかった場合および `NotFound` 以外の削除エラーが起きた場合はエラーを返す。

### 環境に応じた 3 段階の既定モデル選択と推奨表示

システムメモリ量と `models_dir` の空きディスク容量は、新規依存を足さずに既存の `libc`（`sysctlbyname` の `hw.memsize` および `statvfs`）で取得する。
`models_dir` が未作成のときは、存在する最も近い親ディレクトリに対して `statvfs` を実行する。
取得に失敗した場合はエラーで画面全体を止めず、`Option<u64>` の `None` として扱う。

macOS ではユニファイドメモリを OS、Metal の作業領域、KV キャッシュ、Aleph と WKWebView、Golem などのプロセスとモデル重みで共有する。
`Q4_K_M` はファイル本体だけで 32.90 GB あるため、48 GiB 環境では OS や作業中のアプリ、推論時の作業領域を含めた余裕が乏しくなり、メモリ圧迫やスワップが起きやすい。
そのため、`Q4_K_M` の推奨しきい値は 64 GiB に引き上げ、48 GiB 以上 64 GiB 未満（および空き容量が 35 GB 以上 40 GB 未満の 64 GiB 以上環境）には本体 27.86 GB の `Q2_K` を中間帯として割り当てる。

| 段 | 推奨モデル ID | システムメモリ | 空きディスク容量 | 備考 |
| --- | --- | --- | --- | --- |
| 1 | `qwen4-35b-a3b-q4_k_m`（32.90 GB） | 64 GiB 以上（`68_719_476_736` B） | 40 GB 以上（`40_000_000_000` B） | 本体に対して約 7.1 GB の空き余裕 |
| 2 | `qwen4-35b-a3b-q2_k`（27.86 GB） | 48 GiB 以上（`51_539_607_552` B） | 35 GB 以上（`35_000_000_000` B） | 段 1 を満たさない中間帯（本体に対して約 7.1 GB の空き余裕） |
| 3 | `qwen3.5-4b`（2.74 GB） | 上記以外または検出不能 | 上記以外または検出不能 | フォールバック既定モデル |

`min_ram_bytes` と `min_free_disk_bytes` が省略された（`None`）モデルでは追加しきい値を `0` として扱う。
純粋関数 `recommended_for_environment(list, ram_bytes, free_disk_bytes)` は、`ram_bytes` と `free_disk_bytes` の両方が `Some` であるときに、`recommended: true` かつ両しきい値を満たすモデルのうち `min_ram_bytes` が最大のもの（同値なら `size` が最大のもの）を返す。
いずれかの条件を満たさない場合、または `ram_bytes` か `free_disk_bytes` が `None` の場合は、フォールバック既定モデル（`qwen3.5-4b`）を返す。

`choose_for_environment(list, chosen, downloaded, ram_bytes, free_disk_bytes)` の優先順位を次のとおり定める。

1. 利用者が明示的に選んだモデルが一覧にあり、全シャードが導入済みであれば、そのモデルを選ぶ。
2. 推奨対象モデル（`recommended: true`）のいずれかの全シャードがすでに導入済みであれば、空きディスク容量にかかわらず導入済みのうち `min_ram_bytes` が最大のモデルを選ぶ。
3. 上記のいずれも満たさない場合は、`recommended_for_environment(list, ram_bytes, free_disk_bytes)` の結果を選ぶ。

`assistant_models` コマンドは、モデル一覧に加えて検出した `systemRamBytes`、`freeDiskBytes`、`recommendedId`、および利用者の明示選択の有無 `hasExplicitChoice` を含む `AssistantModelsSnapshot` を返す。
各 `ModelInfo` には `recommended`、`isRecommendedForHardware`（`m.id == recommendedId`）、`meetsRequirements`、`shardCount`、`requirementNote` を含める。

設定画面の「アシスタント」節では、この Mac で検出した RAM と空きディスク容量の概要行を表示する（いずれかが `None` のときは「取得できませんでした」と表示する）。
モデル一覧では、`isRecommendedForHardware` が真のちょうど一つのモデルに **「推奨」** バッジを表示し、`meetsRequirements` が偽のモデルには要件を超えている旨の警告バッジと簡潔な理由（`requirementNote`）を表示する。
しきい値を満たさない環境で利用者が `qwen4-35b-a3b-q4_k_m` または `qwen4-35b-a3b-q2_k` を手動でダウンロードしようとした場合、画面上の警告に加えて Rust 側のネイティブ確認ダイアログ（[ADR 0042](0042-ipc-trust-boundary.md)）で続行を確認する。
ただし、空きディスク容量が判明していてモデル本体サイズ `m.size` を下回る場合は確認ダイアログでも続行させず、拒否して理由と次の一手を示す。

### 既存テスト、ベンチマーク予算、文書との整合

`bench/assistant/sources.json` の `budget`（`qwen3.5-4b`、コンテキスト `4096`）および `docs/budgets.md` の予算値は変更しない。
GitHub Actions の標準 macOS arm64 ランナーでは Qwen4-35B-A3B を実行できないためである。

次の既存テストは、複数シャードと新しいモデル一覧に合わせて更新する。

- `src-tauri/src/models.rs` の `the_list_has_the_four_candidates_with_qwen3_5_4b_as_the_default` と `the_bundled_default_is_the_model_row_of_tools_versions`
- `scripts/bundle-tools.test.ts` の `the model row of tools.versions is the default model of the list`
- `bench/assistant/lib/set.test.ts` の `the model list has the four candidates, pinned, with the fields the app will need`

採択後の実装では `docs/specifications.md` を更新し、複数シャード対応、3 段階の環境別既定モデル選択、検出結果と「推奨」バッジの表示、しきい値未満での警告、および `llama.cpp` `b13507` への更新を記載する。
`README.md` と `README.ja.md` は仕様の詳細を置かない方針（[ADR 0272](0272-keep-the-specification-out-of-the-readme.md)）に従い、この ADR の実装では変更しない。
また、採択時には [ADR 0086](0086-qwen3-5-4b-as-provisional-default-model.md) および [ADR 0298](0298-download-qwen-model-on-enable-with-progress.md) のステータス行に、環境条件付き既定モデル選択に関する補足と置き換えを記録する。

## 実装しないこと

- リポジトリ内のサブディレクトリにある GGUF ファイル（`unsloth/Qwen4-35B-A3B-GGUF` の `UD-Q4_K_M/` など）への対応。ファイル名検証を緩める必要があるため見送る。
- シャードの並列ダウンロードおよび HTTP Range による途中再開（単一フライトかつ順次取得のみ）。
- 複数のシャードをアプリバンドルに同梱すること（[ADR 0298](0298-download-qwen-model-on-enable-with-progress.md) のオンデマンド方式を維持する）。
- CI の標準 macOS ランナーでの Qwen4-35B-A3B ベンチマークと予算計測の実行。
- macOS 以外の OS 向けのメモリ容量とディスク容量の検出。

## 型とデータ構造

`src-tauri/src/models.rs` に追加および変更する型を次のように定める。

```rust
#[derive(serde::Deserialize, serde::Serialize, Clone, Debug, PartialEq)]
pub struct ModelFile {
    pub file: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(serde::Deserialize, serde::Serialize, Clone, Debug, PartialEq)]
pub struct Model {
    pub id: String,
    pub name: String,
    pub repo: String,
    pub revision: String,
    pub file: String,
    pub size: u64,
    pub sha256: String,
    #[serde(default)]
    pub files: Vec<ModelFile>,
    pub license: String,
    pub default: bool,
    #[serde(default)]
    pub recommended: bool,
    #[serde(default)]
    pub min_ram_bytes: Option<u64>,
    #[serde(default)]
    pub min_free_disk_bytes: Option<u64>,
}

#[derive(serde::Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelDownloadProgress {
    pub id: String,
    pub state: DownloadState,
    pub received_bytes: u64,
    pub total_bytes: u64,
    pub percent: f64,
    pub shard_index: Option<usize>,
    pub shard_count: Option<usize>,
    pub error: Option<String>,
}
```

フロントエンドの `app/assistant/models.ts` と `src-tauri/src/lib.rs` の応答型および `ModelInfo` を次のように定める。

```typescript
export type ModelInfo = {
  id: string;
  name: string;
  size: number;
  license: string;
  default: boolean;
  recommended: boolean;
  isRecommendedForHardware: boolean;
  installed: boolean;
  inUse: boolean;
  downloading: boolean;
  shardCount: number;
  meetsRequirements: boolean;
  requirementNote?: string | null;
};

export type AssistantModelsSnapshot = {
  models: ModelInfo[];
  systemRamBytes?: number | null;
  freeDiskBytes?: number | null;
  recommendedId: string;
  hasExplicitChoice: boolean;
};

export type ModelDownloadProgress = {
  id: string;
  state: ModelDownloadState;
  receivedBytes: number;
  totalBytes: number;
  percent: number;
  shardIndex?: number | null;
  shardCount?: number | null;
  error?: string | null;
};
```

`bench/assistant/models.json` における `qwen4-35b-a3b-q4_k_m` と `qwen4-35b-a3b-q2_k` の定義は次のとおりである。
ライセンスは未確認のため、プレースホルダーではなく実装時に確認した値を記入する。

```json
[
  {
    "id": "qwen4-35b-a3b-q4_k_m",
    "name": "Qwen4-35B-A3B (Q4_K_M)",
    "repo": "ggml-org/Qwen4-35B-A3B-GGUF",
    "revision": "3491e7cd686ae33d406931faf76db98fc6cb9c06",
    "file": "Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf",
    "size": 32897838496,
    "sha256": "3541f3a49fa532033534566924d059f408365636fb0bb7e43743e3a1868e972c",
    "files": [
      {
        "file": "Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf",
        "size": 10948032,
        "sha256": "3541f3a49fa532033534566924d059f408365636fb0bb7e43743e3a1868e972c"
      },
      {
        "file": "Qwen4-35B-A3B-Q4_K_M-00002-of-00003.gguf",
        "size": 27989660224,
        "sha256": "5adee87dac6970b651dae0221d822f8ffbe99f3dbd49b9f654c750ae091a0634"
      },
      {
        "file": "Qwen4-35B-A3B-Q4_K_M-00003-of-00003.gguf",
        "size": 4897230240,
        "sha256": "70d8ede707bb6c36bdd91c3d728b76378e61a991177cdcc7b65bee70dde5f5e7"
      }
    ],
    "license": "<実装時に Hugging Face API で確認>",
    "default": false,
    "recommended": true,
    "minRamBytes": 68719476736,
    "minFreeDiskBytes": 40000000000
  },
  {
    "id": "qwen4-35b-a3b-q2_k",
    "name": "Qwen4-35B-A3B (Q2_K)",
    "repo": "ggml-org/Qwen4-35B-A3B-GGUF",
    "revision": "3491e7cd686ae33d406931faf76db98fc6cb9c06",
    "file": "Qwen4-35B-A3B-Q2_K-00001-of-00003.gguf",
    "size": 27864673920,
    "sha256": "6461af7b5ba3b888925e85cfbd15834705e30e69234c528963170b1ee051efd1",
    "files": [
      {
        "file": "Qwen4-35B-A3B-Q2_K-00001-of-00003.gguf",
        "size": 10948256,
        "sha256": "6461af7b5ba3b888925e85cfbd15834705e30e69234c528963170b1ee051efd1"
      },
      {
        "file": "Qwen4-35B-A3B-Q2_K-00002-of-00003.gguf",
        "size": 23459811904,
        "sha256": "71b83f6501e5356adffa7ae5c4dbb485018e2c47b9c1784b44d903cc31af174f"
      },
      {
        "file": "Qwen4-35B-A3B-Q2_K-00003-of-00003.gguf",
        "size": 4393913760,
        "sha256": "92caba995e51efe9f9ccca4752f14d4cf753d893e7ed57d5d171483f66a86f8f"
      }
    ],
    "license": "<実装時に Hugging Face API で確認>",
    "default": false,
    "recommended": true,
    "minRamBytes": 51539607552,
    "minFreeDiskBytes": 35000000000
  }
]
```

## 不変条件

- I1: 単一ファイルモデル（`files` 省略または空）の解決結果は既存の `file`、`size`、`sha256` の 1 要素と一致し、複数シャードモデルの `files` は空でなく、重複や不正なファイル名（`/`、`\`、`..`、`.`、空文字列）を含まず、先頭シャードの `file` と `sha256` および全シャードの `size` 合計がトップレベル項目と一致する。
- I2: `downloaded(dir, list)` は、モデルのすべてのシャードが `dir` 直下に通常ファイルとして存在するときに限りそのモデル ID を返す。
- I3: 複数シャードモデルのダウンロード進捗は、完了済みシャードの合計バイト数に現在取得中の `.part` バイト数を足した値として `0 <= receivedBytes <= totalBytes` を満たし、`downloading` 中の `percent` は単調非減少で `0.0 <= percent <= 100.0` に収まり、`shardIndex` は `1 <= shardIndex <= shardCount` を満たす。
- I4: いずれかのシャードでダウンロード失敗、SHA-256 不一致、またはキャンセルが発生したとき、終了後に `models_dir` へ該当モデルの `.part` ファイルおよび `.staged` ファイルが残らず、すでに配置済みの完全なモデルは変更されない。
- I5: `dest_of(dir, m)` および `llama-server --model` に渡されるパスは、常に先頭シャード（`00001-of-0000N` または単一ファイル）のパスである。
- I6: `delete(dir, list, id)` はモデルの全シャードを削除し、終了後に該当モデルのシャードファイルは `models_dir` に一つも残らない。
- I7: 利用者がモデルを明示選択していないとき、`choose_for_environment` は推奨対象モデルの全シャードがすでに導入済みであれば空きディスク容量にかかわらずそのうち `min_ram_bytes` が最大のモデルを返し、未導入のときは両方のハードウェア値が判明していれば RAM ≥ 64 GiB かつ空き ≥ 40 GB で `qwen4-35b-a3b-q4_k_m`、それ以外で RAM ≥ 48 GiB かつ空き ≥ 35 GB であれば `qwen4-35b-a3b-q2_k`、いずれにも該当しないかハードウェア値が `None` のときは `qwen3.5-4b` を返す。
- I8: 空きディスク容量がダウンロード対象モデルの合計サイズ `m.size` を下回る場合、ダウンロードは開始されず、理由と次の一手を含むエラーが返る。
- I9: `tools.versions` の `model` 行の集合は、`qwen3.5-4b` の 1 行、`qwen4-35b-a3b-q4_k_m` の全 3 シャードの 3 行、および `qwen4-35b-a3b-q2_k` の全 3 シャードの 3 行（計 7 行）からなる `(file, repo, revision, sha256)` の集合と完全一致し、`bench/assistant/models.json` の内容と食い違わない。
- I10: `AssistantModelsSnapshot.recommendedId` は `recommended_for_environment` の戻り値（ハードウェア値が `None` のときは `qwen3.5-4b`）と一致し、`models` のうち `isRecommendedForHardware` が真の要素は `m.id == recommendedId` のちょうど 1 件だけであり、UI は検出した環境概要（または取得不能の旨）、該当モデルの「推奨」バッジ、および `meetsRequirements == false` のモデルの警告バッジを表示する。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `files` を省略した単一ファイルモデル | `shards()` が長さ 1 で `file`、`size`、`sha256` が一致する | I1 |
| `files` のいずれかに `sub/a.gguf` または `../a.gguf` を含む | `validate_model` と `https_url` が拒否する | I1 |
| `files` の合計サイズとトップレベル `size` が 1 バイト異なる | `validate_model` が拒否する | I1 |
| `files` に同じファイル名が 2 回現れる | `validate_model` が拒否する | I1 |
| 3 シャードのうち 2 シャードだけ `models_dir` に存在する | `downloaded` はそのモデル ID を含めない | I2 |
| 3 シャードすべてが `models_dir` に存在する | `downloaded` はそのモデル ID を含める | I2 |
| シャード 1（100 B）完了後、シャード 2（200 B）を 50 B 受信（総量 300 B） | `receivedBytes: 150`、`totalBytes: 300`、`percent: 50.0`、`shardIndex: 2`、`shardCount: 3` | I3 |
| シャード 2 受信中に一時的にバイト数が減ったように見えた | `percent` は前回値未満に下がらない | I3 |
| シャード 2 の SHA-256 が不一致 | シャード 1 の `.staged` とシャード 2 の `.part` がすべて削除され、配置先に残らない | I4 |
| シャード 2 ダウンロード中にキャンセル | `curl` が終了し、`.part` と `.staged` がすべて削除され、`cancelled` を返す | I4 |
| 既存の 3 シャード導入済み状態で再取得のシャード 3 が失敗 | 既存 3 シャードの内容は変わらない | I4 |
| 3 シャードモデルの `dest_of` | `dir/<00001-of-00003.gguf>` を返す | I5 |
| 3 シャードすべて導入済みで `delete` | 3 ファイルすべて削除され、`Ok(())` を返す | I6 |
| 3 シャードのうち 1 ファイルが欠けた状態で `delete` | 残り 2 ファイルが削除され、`Ok(())` を返す | I6 |
| 0 ファイル存在の状態で `delete` | `Err` を返す | I6 |
| 未導入、RAM ちょうど 64 GiB、空きちょうど 40 GB | `qwen4-35b-a3b-q4_k_m` を選ぶ | I7, I10 |
| 未導入、RAM 64 GiB、空き 39.99 GB（35 GB 以上 40 GB 未満） | `qwen4-35b-a3b-q2_k` を選ぶ | I7, I10 |
| 未導入、RAM ちょうど 48 GiB、空きちょうど 35 GB | `qwen4-35b-a3b-q2_k` を選ぶ | I7, I10 |
| 未導入、RAM 48 GiB − 1 バイト、空き 100 GB | `qwen3.5-4b` を選ぶ | I7, I10 |
| 未導入、RAM 64 GiB、空き 35 GB − 1 バイト | `qwen3.5-4b` を選ぶ | I7, I10 |
| 未導入、RAM または空き容量が `None` | `qwen3.5-4b` を選ぶ | I7, I10 |
| `qwen4-35b-a3b-q4_k_m` 全シャード導入済み、RAM 64 GiB、空き 1 GB | `qwen4-35b-a3b-q4_k_m` を選ぶ | I7 |
| 空きディスク容量が `m.size - 1` バイト | ダウンロードを開始せず、[ADR 0189](0189-say-what-to-do-next-in-error-messages.md) 形式のエラーを返す | I8 |
| `tools.versions` と `models.json` の照合 | `qwen3.5-4b` の 1 行、`qwen4-35b-a3b-q4_k_m` の 3 行、`qwen4-35b-a3b-q2_k` の 3 行（計 7 行）が一致する | I9 |
| `AssistantModelsSnapshot` を描画（RAM 48 GiB、空き 50 GB） | 環境概要を表示し、`qwen4-35b-a3b-q2_k` のみに「推奨」バッジ、`qwen4-35b-a3b-q4_k_m` に警告バッジを表示する | I10 |
| `AssistantModelsSnapshot` を描画（RAM が `None`） | 取得不能の旨を表示し、`qwen3.5-4b` のみに「推奨」バッジを表示する | I10 |

## 受けいれ条件

- A1: `scripts/bundle-tools.sh` が `llama.cpp` `b13507` を取得して SHA-256 検証に通し、`resources/llama.cpp/llama-server` と必要な動的ライブラリを配置し、モデルファイルを同梱しない。
- A2: RAM 64 GiB 以上かつ空きディスク 40 GB 以上の Mac でアシスタントを有効にすると、`qwen4-35b-a3b-q4_k_m` に「推奨」バッジが付き、全 3 シャードが合算進捗表示付きで順にダウンロードされ、SHA-256 検証を通って配置され、`llama-server` が先頭シャードパスで推論に成功する。
- A3: RAM 48 GiB 以上 64 GiB 未満かつ空きディスク 35 GB 以上（または RAM 64 GiB 以上で空き 35 GB 以上 40 GB 未満）の Mac では `qwen4-35b-a3b-q2_k` が、それ未満の Mac では `qwen3.5-4b` が自動選択され「推奨」バッジが付く。要件未満の Qwen4 モデルを手動選択したときは警告バッジと確認ダイアログが出る。
- A4: ダウンロード中に「中止」を押すと進行中のシャード取得が停止し、取得済みの `.staged` および `.part` ファイルがすべて消える。
- A5: 設定画面で `qwen4-35b-a3b-q4_k_m` を「消す」と、`models_dir` から 3 シャードすべてが削除される。

## テスト設計

テスト名は [ADR 0209](0209-name-invariants-and-tests-by-the-shared-rule.md) の規則に従う。

- Rust 単体テスト（`src-tauri/src/models.rs`）
  - `adr0312_i1_validate_model_accepts_single_and_multishard_and_rejects_bad_entries`: 単一ファイル互換、`files` の空配列、トラバーサル、重複、サイズおよび先頭シャード不整合を検証する。
  - `adr0312_i2_downloaded_requires_all_shards`: 0 個、2/3 個、3/3 個の各境界で `downloaded` の結果を検証する。
  - `adr0312_i3_multishard_progress_aggregates_and_is_monotonic`: 偽 `curl` を用いた複数シャード取得で、合算バイト数、単調非減少性、`shardIndex`/`shardCount` を検証する。
  - `adr0312_i4_failure_mismatch_and_cancel_clean_all_temp_files`: シャード 2 の失敗、SHA-256 不一致、キャンセルで全 `.part` と `.staged` が消え、既存完全モデルが残ることを検証する。
  - `adr0312_i5_dest_of_returns_first_shard`: `dest_of` が先頭シャードを返すことを検証する。
  - `adr0312_i6_delete_removes_all_present_shards`: 全存在、一部欠損、全欠損の各境界で `delete` を検証する。
  - `adr0312_i7_i10_choose_for_environment_three_tiers_and_fallback`: 64 GiB/40 GB、48 GiB/35 GB、境界 − 1 バイト、`None` フォールバック、導入済み推奨モデルの各境界、および `recommendedId` と `isRecommendedForHardware` の一致を検証する。
  - `adr0312_i8_insufficient_disk_rejects_before_spawning`: `check_disk_space` で空き容量が `m.size - 1` バイトのときにエラーを返し、ダウンロードを起動しないことを検証する。
  - `adr0312_i9_tools_versions_matches_default_and_recommended_shards`: `tools.versions` の 7 行の `model` 行集合と `models.json` の一致を検証する（あわせて既存の `the_list_has_the_four_candidates_with_qwen3_5_4b_as_the_default` と `the_bundled_default_is_the_model_row_of_tools_versions` を更新する）。
- TypeScript 単体テスト
  - `scripts/bundle-tools.test.ts`: 複数 `model` 行と `models.json` の一致検査を更新する。
  - `bench/assistant/lib/set.test.ts`: 複数シャード定義の妥当性検査および `sources.json` との整合検査を更新する。
  - `app/assistant/models.test.ts`: `ADR 0312 I3: 合算進捗とシャード番号を表示する` と `ADR 0312 I10: 環境概要、推奨バッジ、要件未満の警告バッジを表示し取得不能時は qwen3.5-4b を推奨表示する` を追加する。
- 手動受けいれ確認（`A1` から `A5`）
  - `llama-b13507-bin-macos-arm64.tar.gz` を取得して `shasum -a 256` と `tar -tzf` の結果を記録し、`scripts/bundle-tools.sh` で配置を確認する（`A1`）。
  - macOS 実機で、しきい値以上または未満の環境でそれぞれ有効化、ダウンロード進捗、中止クリーンアップ、確認ダイアログ、推論、削除を確認する（`A2` から `A5`）。

## トレードオフ

`ggml-org/Qwen4-35B-A3B-GGUF` は 3 シャードで合計 32.90 GB（`Q4_K_M`）または 27.86 GB（`Q2_K`）になるが、リポジトリ直下に配置されているため `validate_filename` の厳格な検証を緩めずに済む。
一方、`unsloth/Qwen4-35B-A3B-GGUF` の `UD-Q4_K_M` は 2 シャードで 35.18 GB とやや大きいうえ、`UD-Q4_K_M/` サブディレクトリ対応が必要でパストラバーサル検証が複雑になるため見送る。

検証済みシャードを `<shard>.staged` に保って全シャード検証後にリネームする方式は、全シャードが揃うまで配置先を汚染しない安全性がある。
一方で、既存モデルを上書き再取得する最中は一時的にモデル本体サイズの最大 2 倍に近いディスク容量が必要になる。
また、レジューム機能を持たないため、シャード 2 や 3 の途中で失敗した場合は最初から再取得する必要があるが、実装の単純さと整合性を優先する。

システムメモリと空き容量の 3 段階しきい値で既定モデルを切り替える方式は、64 GiB 以上の Mac では `Q4_K_M`、48 GiB 以上の中間帯では `Q2_K`、それ未満では軽い `qwen3.5-4b` を自動的に使える利点がある。
48 GiB 環境で `Q4_K_M`（32.90 GB）を推奨しないのは、macOS のユニファイドメモリ上で Metal 作業領域、KV キャッシュ、Aleph と WKWebView、Golem のメモリと重なり余裕が乏しくなるためである。
ただし、実機での `Q4_K_M` および `Q2_K` の推論速度とピーク RSS は未計測であるため、しきい値は暫定値である。

## 未決事項（レビューで確認する点）

- 実機で `qwen4-35b-a3b-q4_k_m` と `qwen4-35b-a3b-q2_k` のピーク RSS と推論速度を計測した後に、64 GiB / 40 GB と 48 GiB / 35 GB のしきい値を見直すか判断する。
- `ggml-org/Qwen4-35B-A3B-GGUF` のライセンス識別子は実装前に Hugging Face API で確認して記入する。
- `llama-b13507-bin-macos-arm64.tar.gz` の SHA-256（`shasum -a 256` 算出値）と同梱 `.dylib` のファイル名一覧は、実装時にアーカイブを取得して確定する。

## 参考文献

- [ADR 0042: IPC の信頼の境界と CSP](0042-ipc-trust-boundary.md)
- [ADR 0081: 下部パネルに、ローカル LLM で動くアシスタントを置く](0081-assistant-with-local-llm-and-connectors.md)
- [ADR 0086: Qwen3.5-4B を、アシスタントの仮の既定のモデルにする](0086-qwen3-5-4b-as-provisional-default-model.md)
- [ADR 0189: エラーと警告の文に、何が起きたかと、次に何をすればよいかを書く](0189-say-what-to-do-next-in-error-messages.md)
- [ADR 0209: 不変条件の番号とテストの名前を共通の決まりの形にそろえる](0209-name-invariants-and-tests-by-the-shared-rule.md)
- [ADR 0272: README に仕様書の内容を書かない](0272-keep-the-specification-out-of-the-readme.md)
- [ADR 0298: Qwen モデルを同梱せず、アシスタント有効化時に進捗表示付きでダウンロードする](0298-download-qwen-model-on-enable-with-progress.md)
- Hugging Face, `ggml-org/Qwen4-35B-A3B-GGUF` (revision `3491e7cd686ae33d406931faf76db98fc6cb9c06`). https://huggingface.co/ggml-org/Qwen4-35B-A3B-GGUF
- Hugging Face, `unsloth/Qwen4-35B-A3B-GGUF` (revision `3260a77d6f04ad2a5b227b1915b6a1d148140fad`). https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF
- GitHub, `ggml-org/llama.cpp` release `b13507`. https://github.com/ggml-org/llama.cpp/releases/tag/b13507
