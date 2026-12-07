# Rust と Wasm のエディタのエンジン: 一段めの結果

[ADR 0194](../adr/0194-evaluate-a-rust-wasm-editor-engine.md) の「一段め: できるかの確かめ」の結果を記録する。
確かめたのは、tree-sitter を `wasm32-unknown-unknown` 向けにビルドできるか、文法を JavaScript から試作のエンジンに渡せるか、ベンチマークを CI のランナーで動かす手段、メモリの使用量の測り方、の四つである。
結論は、tree-sitter は ADR の基準で「動かない」に当たり、試作は Markdown と Golem の構文解析を Rust で自作する、である。

## 確かめた環境

手元の Mac (Apple clang 21.0.0、rustc 1.100.0、Node v26.13.1) で確かめた。
試した crate は tree-sitter 0.27.2 と tree-sitter-md 0.5.4 で、確かめに使った crate を [2026-12-07-tree-sitter-wasm-probe/](2026-12-07-tree-sitter-wasm-probe/) に置く。
この crate は、Markdown の文法を読み込み、`"# a\n\nb\n"` を構文解析して、根の子の数を返す関数 `probe` を一つだけ書き出す。

## tree-sitter の実行部と文法のビルド

実行部と Markdown の文法は、`wasm32-unknown-unknown` 向けにビルドでき、Wasm の中で構文解析が動いた。
ただし、macOS の `ar` で作ったアーカイブでは、リンクに失敗する。

- 最初のビルドは、`rust-lld` が `tree_sitter_markdown`、`ts_parser_new` などを未定義の記号として報告して失敗した。Apple clang は C の源を Wasm のオブジェクトにできていた (`file` が `WebAssembly (wasm) binary module` と出す) が、`ranlib` が `archive member '...-lib.o' not a mach-o file` と警告し、アーカイブに記号の索引が付かなかった。
- `AR_wasm32_unknown_unknown` に LLVM 21.1.8 の `llvm-ar` を指定すると、ビルドが通った。できた Wasm は 557,554 バイトで、読み込むもの (`WebAssembly.Module.imports`) は無かった。
- Node で読み込み、`probe()` を呼ぶと `1` を返した。

確かめのコマンドは次のとおりである。

```sh
cd docs/research/2026-12-07-tree-sitter-wasm-probe
AR_wasm32_unknown_unknown=/path/to/llvm-ar cargo build --target wasm32-unknown-unknown --release
node -e 'const m = new WebAssembly.Module(require("fs").readFileSync("target/wasm32-unknown-unknown/release/tree_sitter_wasm_probe.wasm")); console.log(WebAssembly.Module.imports(m), new WebAssembly.Instance(m, {}).exports.probe())'
```

## 文法を JavaScript から渡せるか

この確かめでは、文法を JavaScript からエンジンに渡せなかった。
そのため、[ADR 0194](../adr/0194-evaluate-a-rust-wasm-editor-engine.md) の二つめの基準「文法を JavaScript から試作のエンジンに渡せない」に当たると判断した。

- 上のビルドでは、文法は Rust の crate (`tree-sitter-md`) として、エンジンと同じ Wasm に静的に組み込まれる。tree-sitter の Rust の API が受け取る文法 (`Language`) は、組み込まれた C の関数から作る。起動のときに別の文法を受け取る形ではない。
- tree-sitter の Rust の crate で、文法を実行時に読み込む口は、feature `wasm` (`WasmStore`) である。この feature を付けて `wasm32-unknown-unknown` 向けにビルドすると、依存の `wasmtime-c-api-impl` のビルドスクリプトが `failed to spawn cmake` で止まった。手元に cmake が無いためで、この結果だけでは、feature `wasm` が Wasm の中で動くかは決まらない。
- 推測: feature `wasm` は、文法の Wasm を wasmtime で動かす。wasmtime は Wasm を機械語に変えて動かすので、`wasm32-unknown-unknown` の Wasm の中では動かないと考える。この推測は確かめていない。

三つめの基準 (大の原稿で一文字を打ってからハイライトを更新するまでの 95 パーセンタイル) は、二つめの基準で決まったので測っていない。

この判断は、文法を静的に組み込むなら tree-sitter が Wasm で動く、という事実と並べて読む必要がある。
置き換えを決める ADR で、tree-sitter を静的に組み込む形 (起動のときに渡すのはクエリだけにする形) を認めるかを、あらためて決める。

## 自作の構文解析

tree-sitter が動かないと決めたので、試作は Markdown と Golem のハイライトのための構文解析を Rust で自作した (`canvas-engine/src/prototype/highlight.rs`)。
行ごとに、行の始まりの状態 (コードのブロックの中、Golem の行をまたぐ注釈の中など) から字句を読む。
編集のたびに、変わった最初の行から読み直し、変わった範囲の後で、行の始まりの状態が編集の前と同じになった行で止まる。
ハイライトの区分の名前は、tree-sitter-markdown と Golem の `tools/editors/tree-sitter-golem/queries/highlights.scm` の捕捉の名前 (`markup.heading`、`keyword`、`function`、`comment` など) に合わせた。

## ベンチマークを CI のランナーで動かす手段

試作のエンジンの時間は、CI の `app` ジョブ (macos-15 のランナー) で、Node から `engine-prototype.wasm` を直接動かして測る。
手順は `scripts/build-canvas-prototype.sh` でビルドし、`node scripts/bench-prototype-engine.ts` を動かすだけで、結果の JSON をジョブのログとジョブの要約に出す。
この測り方は、エンジンの要求と応答 (組版、ハイライト、描く行の JSON) の時間であり、Canvas に描く時間を含まない。

通常のエディタと今の Canvas のエディタは、ブラウザの DOM と Canvas が無いと動かない。
三つのエディタを同じ手順で測るには、ランナーでブラウザを動かす手段が要る。
その手段 (ブラウザの自動操作の道具を依存に入れるか、`benchmark.ts` の結果を受ける開発サーバーを CI で動かすか) は、この段では決めていない。

## メモリの使用量の測り方

試作のエンジンのメモリの使用量は、Wasm の線形メモリの大きさ (`memory.size` × 65,536 バイト) で測る。
エンジンは要求 `memory` でこの値を返す。
原稿ごとに新しいインスタンスを作り、開いて、打って、ページを送った後の値を記録する。
線形メモリは縮まないので、この値はその原稿での最大の使用量に当たる。
JavaScript の側のヒープ (応答の JSON など) は含まない。

## フォントの渡し方

[ADR 0194](../adr/0194-evaluate-a-rust-wasm-editor-engine.md) は、フォントを書体のファイルのバイト列で渡すか、書体の名前と測った幅の表で渡すかを、二段めの初めに両方を測って決めるとしている。
この試作では、幅の表 (文字ごとの送りの幅と、表に無い文字の幅) だけを作った。
バイト列で渡す形は作っておらず、両方を比べる計測も残っている。
