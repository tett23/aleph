# ADR 0329: 共有ライブラリのフォルダが無くても、プロジェクトのフォントで組む

Status: accepted-pending

## 文脈

ページのプレビューとビルドは、出力に使うフォントを ktav で確かめてから golem を動かす（[ADR 0320](0320-accept-fonts-verified-by-project-license-documents.md)）。
このとき `output_font_ktav`（`src-tauri/src/lib.rs:3670-3680`）は、設定の `libraryDir` があれば、そのフォルダが Aleph の扱う範囲（`Reach`）の中で読み書きできるかを `reach(app)?.check(shared, WR)` で確かめ、通れば共有ライブラリの状態で ktav を動かす（`src-tauri/src/lib.rs:3674-3678`）。
`guard::shared_library`（`src-tauri/src/guard.rs:55-61`）は、設定の文字列をそのまま返し、フォルダがあるかを見ない。
一方、範囲は、`canon` できたパスだけを根に入れる（`src-tauri/src/guard.rs:143-153`）。
そのため、`libraryDir` が消えたフォルダを指すと、範囲の確かめで止まり、共有ライブラリを使わないプロジェクトのフォントでも組めない。

共有ライブラリが使えないことは、ライブラリの画面ではすでに扱っている。
[ADR 0152](0152-prompt-for-a-missing-shared-library.md) は、未設定、存在しない、フォルダ以外を区別し、初めてライブラリを開いたときにフォルダを選ぶダイアログを出すと決めた。
その判定は、`offer_shared_folder`（`src-tauri/src/resource_library.rs:328-330`）の中で、設定先が `Path::is_dir` であるかを見る式として書かれている。
プレビューとビルドの経路には、この区別が無い。

## 調査した事項

2026-12-22 に、Aleph main 9c02f2a から作った検証用のアプリ（`dev.tett23.aleph.suite-verify`）で確かめた。
設定の `libraryDir` を、存在しない `/Users/tett23/.local/share/golem-suite-staging/no-such-library` にして起動し、golem の samples の monet-catalog の `catalog.gm` を開いた。
ページのプレビューは組めず、次の文を出した。

```
Error: pdf のフォント「fonts/NotoSerifJP-Regular.otf」（body、フェイス 0）：Aleph の扱う範囲の外です：/Users/tett23/.local/share/golem-suite-staging/no-such-library。設定の「ワークスペース」で、このパスを含むフォルダを足してください
```

`libraryDir` を存在するフォルダに戻すと、同じ原稿のプレビューは組めた。
`NotoSerifJP-Regular.otf` はプロジェクトの `fonts/` にあるフォントで、共有ライブラリには無い。
文が指す「ワークスペース」の設定は、この場合の直しかたではない。

## 実装すること

- `output_font_ktav` は、`libraryDir` が設定されていても、フォルダとして使えないときは共有ライブラリを使わず、`ktav_library::run_project` でプロジェクトだけの状態で ktav を動かす。
- 共有ライブラリが使えないことで、承認済みの共有フォントが見つからないときは、その旨と「ライブラリの『管理』でフォルダを選びなおしてください」を出す（[ADR 0189](0189-say-what-to-do-next-in-error-messages.md)）。
- 使えるかの判定は、[ADR 0152](0152-prompt-for-a-missing-shared-library.md) の `offer_shared_folder` の中の判定を一つの関数に分け、`offer_shared_folder` と `output_font_ktav` の両方から使う。

## 実装しないこと

- 範囲（`Reach`）の決まりを変えること。消えたフォルダを範囲に入れない。
- プレビューやビルドの途中で、フォルダを選ぶダイアログを出すこと。

## 不変条件

- I1: `libraryDir` が使えないフォルダを指すとき、プロジェクトの中のフォントだけを使う原稿のビルドは、`libraryDir` が未設定のときと同じ結果になる。
- I2: `libraryDir` が使えないときに出す文は、「ワークスペース」の設定を直しかたとして示さない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `libraryDir` 未設定、プロジェクトのフォントだけ | 組める | I1 |
| `libraryDir` が存在しないフォルダ、プロジェクトのフォントだけ | 組める | I1 |
| `libraryDir` が通常のファイル、プロジェクトのフォントだけ | 組める | I1 |
| `libraryDir` が存在しないフォルダ、共有フォントを使う | ライブラリの「管理」を示す文 | I2 |

## 受けいれ条件

- A1: macOS の Aleph で `libraryDir` を消えたフォルダにし、monet-catalog のページのプレビューが組めることを確かめる。

## テスト設計

- I1 は、`output_font_ktav` の共有ライブラリの選びかたを関数に分け、未設定、存在しない、ファイルの 3 つで `None` を返すことを `cargo test` で確かめる（名前は `adr0329_i1_…`）。
- I2 は、共有フォントが見つからないときの文に「ワークスペース」が無く、「管理」があることを確かめる。

## トレードオフ

共有ライブラリが使えないときに黙ってプロジェクトだけで組むと、共有フォントの承認が効かないことに気づきにくい。
そのため、共有フォントが要る原稿では I2 の文を出して止め、要らない原稿だけを黙って組む。

## 参考文献

なし
