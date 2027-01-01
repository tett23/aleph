# ADR 0375: Aleph のビルドでも、フォントの一覧を成果物の隣に書く

Status: superseded-pending [{"part":"「古い一覧を残さない」のうちプレビューの部分","by":["docs/adr/0377-keep-previews-out-of-the-build-folder.md"]},{"part":"I9","by":["docs/adr/0377-keep-previews-out-of-the-build-folder.md"]}]

## 文脈

指示者は 2027-01-01 に、ktav のフォントライセンスの通過状況を SBOM のようなものとしてビルド成果物に含めるよう求めた。
SBOM は、ソフトウェアに入っている部品を並べた、プログラムで読める文書である。
この ADR では、一つの成果物に入るフォントと、それぞれについて ktav が確かめた結果を並べた文書を「一覧」と呼ぶ。

一覧の中身と、一覧を書くコマンド `ktav license bom` は [tett23/ktav ADR 0093](https://github.com/tett23/ktav/blob/main/docs/adr/0093-write-a-font-bill-of-materials.md) が、置き場所と名前は [tett23/golem ADR 0895](https://github.com/tett23/golem/blob/main/docs/adr/0895-put-the-font-bill-of-materials-beside-the-output.md) が決める（どちらも同時に出す草案）。
しかし、[tett23/golem ADR 0895](https://github.com/tett23/golem/blob/main/docs/adr/0895-put-the-font-bill-of-materials-beside-the-output.md) は Aleph からのビルドを対象にしない。
Aleph は `golem build --font-approval` を使い、フォントを確かめるのも成果物を置くのも Aleph だからである。

指示者は同じ日に、一覧を書くのは書き出しのときだけでよいと決めた。
この ADR では、画面の「ビルド」で成果物を `build/` に置くことを「書き出し」と呼ぶ。

この ADR は、Aleph の書き出しでも同じ一覧を同じ場所に書き、古い一覧を残さない方法を決める。

## 調査した事項

Aleph は [`1d20197`](https://github.com/tett23/aleph/tree/1d2019719315cc542434e7ee91047cf4870b5f7e)、Golem は [`fb77acd`](https://github.com/tett23/golem/tree/fb77acd705b37881de070bc63f6317cf3fd70dfc)、ktav は [`66b00f5`](https://github.com/tett23/ktav/tree/66b00f52d9d7ccc28f331bf4f105219a427b2816) のコードで読んだ。
動かして確かめたことは無い。

### フォントを確かめるビルド

Aleph が `build/` に成果物を書く経路は、ターゲットが `text` だけのときを除き、[`checked_build`](https://github.com/tett23/aleph/blob/1d2019719315cc542434e7ee91047cf4870b5f7e/src-tauri/src/font_output.rs#L1087-L1201) でフォントを確かめる。
ゲラもここを通る。
「ビルド」のほか、[ページのプレビュー](https://github.com/tett23/aleph/blob/1d2019719315cc542434e7ee91047cf4870b5f7e/app/preview/pages.ts#L181-L185) と [本文のプレビュー](https://github.com/tett23/aleph/blob/1d2019719315cc542434e7ee91047cf4870b5f7e/app/preview/mount.ts#L243) もこの経路を通り、プロジェクトの `build/` を置き換える。
そのため、書き出しの後に原稿を直すと、`build/pdf` はプレビューが組んだ PDF に替わる。
Rust の側には同じ引数が届くので、書き出しとプレビューを引数から見分けられない。

出力形式のプレビュー（[ADR 0330](0330-build-output-previews-in-a-folder-rust-chooses.md)）も同じ検査を通るが、結果をアプリのキャッシュに置く。
エディションを選ぶ引数は、[`build_args`](https://github.com/tett23/aleph/blob/1d2019719315cc542434e7ee91047cf4870b5f7e/src-tauri/src/font_output.rs#L704-L756) が受け付けない。

Aleph は、作業先の成果物を、使った個別許可と文書を確かめ直してから `build/` に置く。
[`outputs`](https://github.com/tett23/aleph/blob/1d2019719315cc542434e7ee91047cf4870b5f7e/src-tauri/src/font_output/publish.rs#L199-L320) は、ビルドしたターゲットのフォルダーだけを新しいものに替え、`build/` のほかの項目は前のものを写す。
したがって、`build/font-bom/html` に前の一覧があると、HTML を組みなおしても残る。

### ktav への問い合わせ

Aleph は ktav をコマンドとして起動し、利用者が選んだ版の ID を渡す。
[`license_args`](https://github.com/tett23/aleph/blob/1d2019719315cc542434e7ee91047cf4870b5f7e/src-tauri/src/font_output.rs#L502-L527) は、「出力フォントを確認…」で選んだ版があれば、その ID を `license check` に足す。
macOS に付属するフォントは、ID を渡したときだけ、macOS の規約を根拠に許可される（[版を探す処理](https://github.com/tett23/ktav/blob/66b00f52d9d7ccc28f331bf4f105219a427b2816/src/library.rs#L1079-L1117) と [規約を判定する処理](https://github.com/tett23/ktav/blob/66b00f52d9d7ccc28f331bf4f105219a427b2816/src/library.rs#L1470-L1490)）。
Golem の単体のビルドは ID を渡さないので、この違いは Aleph だけにある。

### Golem の計画と完了の知らせ

Golem の知らせだけでは、一覧を作る材料が足りない。
[計画](https://github.com/tett23/golem/blob/fb77acd705b37881de070bc63f6317cf3fd70dfc/modules/golem-cli/app/Main.hs#L639) は、フォントを同梱する設定かどうかを持たない。
[完了の知らせ](https://github.com/tett23/golem/blob/fb77acd705b37881de070bc63f6317cf3fd70dfc/modules/golem-cli/app/Main.hs#L650) は書いたファイルの並びだけを持つ。
印刷用 PDF の隣には、[加工の版や抜き型の PDF](https://github.com/tett23/aleph/blob/1d2019719315cc542434e7ee91047cf4870b5f7e/app/preview/output-pdfs.ts#L18-L25) も置かれるので、拡張子では成果物を一つに決められない。

Aleph の [計画と完了の知らせの型](https://github.com/tett23/aleph/blob/1d2019719315cc542434e7ee91047cf4870b5f7e/src-tauri/src/font_output.rs#L39-L78) は、知らない欄を無視する。

### 同梱の版と画面

[同梱している版](https://github.com/tett23/aleph/blob/1d2019719315cc542434e7ee91047cf4870b5f7e/tools.versions#L10-L13) は、Golem が v0.1.0-rc4、ktav が v1.0.0-rc7 で、どちらも一覧に対応していない。
Golem の PDF の控え（[tett23/golem ADR 0800](https://github.com/tett23/golem/blob/main/docs/adr/0800-keep-the-last-good-pdfs-outside-build.md)）は、`--font-approval` のビルドでは足されない。
Aleph も控えを足さない。

ファイルの一覧は、`build/` の中のすべての形式を表示する（[ADR 0355](0355-preview-the-projects-inside-a-book.md)）。
JSON は Aleph で開ける。

## 前提

この ADR は、同時に出す二つの草案が決める次の項目を前提とする。

- [tett23/ktav ADR 0093](https://github.com/tett23/ktav/blob/main/docs/adr/0093-write-a-font-bill-of-materials.md): 入力の `fonts` の要素が省略できる `id` を持ち、`license check` に同じ ID を渡したときと同じ判定をする。根拠の値に `macos-license` を持つ。
- [tett23/golem ADR 0895](https://github.com/tett23/golem/blob/main/docs/adr/0895-put-the-font-bill-of-materials-beside-the-output.md): `--font-approval` の完了の知らせに `fontBoms` を足す。

`fontBoms` は、書くべき一覧の並びである。
要素は、作業先からの相対パス `path` と、`ktav license bom` の標準入力にそのまま渡せる `input` を持つ。
どのターゲットに一覧が要るか、どのファイルが成果物か、図版にどのフォントがあるかは、Golem だけが正しく知っている。
Golem が作れば、Aleph は同じ規則をもう一度書かずに済む。

## 実装すること

### 書くビルド

一覧を書くのは、PDF、HTML、EPUB の書き出しだけである。
ページのプレビューと本文のプレビューは、`build/` に成果物を置くが、一覧を書かず、`ktav license bom` を起動しない。

画面の側は、書き出しであることを Rust の側へ明示して渡す。
渡されなければ、プレビューとして扱う。

一覧の場所と名前は [tett23/golem ADR 0895](https://github.com/tett23/golem/blob/main/docs/adr/0895-put-the-font-bill-of-materials-beside-the-output.md) と同じにする。

| ターゲット | 一覧の場所 |
| --- | --- |
| `pdf` | `build/pdf/fonts.cdx.json` |
| `pdf-screen` | `build/pdf-screen/fonts.cdx.json` |
| `pdf:<名前>` | `build/pdf-outputs/<名前>/fonts.cdx.json` |
| `epub`（フォントを同梱） | `build/epub/fonts.cdx.json` |
| `html`（フォントを同梱） | `build/font-bom/html/fonts.cdx.json` |

### 手順

一覧は、Golem が成果物を書き終えた後、Aleph がプロジェクトをロックする前に、作業先に作る。

1. 完了の知らせの `fontBoms` を、下の「知らせの検査」のとおりに確かめる。
2. 要素ごとに、`input` の `fonts` のうち、利用者が版を選んだものに、その ID を `id` として足す。ほかの値は変えない。
3. `license check` と同じ共有ライブラリ、カタログ、プロジェクトを指定して `ktav --json license bom --require-approved` を起動し、`input` を標準入力に渡す。
4. 標準出力のバイト列を、変えずに作業先の `path` に書く。
5. `path` を、置くファイルの並びに加える。
6. 今までどおり、個別許可と文書を確かめ直し、成果物と一覧を一度に `build/` に置く。

一覧を一つでも作れなければ、成果物も一覧も置かず、前の `build/` を残す。
一覧の無い成果物を置くと、確かめていないビルドの成果物と見分けが付かないからである。

ビルドの中止（[ADR 0353](0353-stop-a-build-that-a-newer-save-replaced.md)）は、ktav を起動する前ごとに調べる。
起動した ktav は終わりまで待つ。

### 知らせの検査

検査するのは、一覧を書く書き出しだけである。
ゲラとすべてのプレビューでは `fontBoms` を読まず、無くても止めない。

`fontBoms` は、確かめた計画と合うときだけ使う。
次のどれかに当たれば、Golem を対応版にするよう求めて止める。

- 計画に PDF、HTML、EPUB のどれかがあるのに、`fontBoms` が無い。
- 計画の PDF のターゲットに、対応する要素が無い。
- 計画に HTML か EPUB のフォントが一つでもあるのに、そのターゲットの要素が無い。
- `path` が、上の表で `input` の `target` に対応する場所でない。または、同じ `path` が二つある。
- `input` の `target` が計画の `targets` に無い。または、`input` の `fonts` が、計画のうちそのターゲットのフォントと等しくない。
- PDF と EPUB で、`input` の `artifact` の名前のファイルが、作業先のそのターゲットのフォルダーに無い。または、SHA-256 が違う。

計画にフォントが一つも無い HTML と EPUB の要素が無いときは、フォントを同梱しない設定と見なし、誤りにしない。

`license bom` が失敗したときは、`ktav license bom --help` を調べる。
これも失敗すれば、ktav が対応していないと判断し、ktav を新しい版にするよう求める。
対応していれば、ktav の誤りの文を示す。

### 古い一覧を残さない

HTML を組むビルドは、書き出しでもプレビューでも、`build/font-bom/html` も替えるフォルダーに加える。
新しい一覧があればそれに替わり、フォントを同梱しない設定なら前の一覧が消える。
PDF と EPUB の一覧は成果物と同じフォルダーにあるので、今の置き換えで前のものが消える。
プレビューは新しい一覧を書かないので、プレビューが成果物を置き換えたターゲットの一覧は消える。
一覧と成果物が食い違ったまま残らないようにするためである。

組まなかったターゲットの一覧は、その成果物と一緒に残す。

### リリースの順

ktav、Golem、Aleph の順に出す。
この ADR の実装は、`license bom` を含む ktav と `fontBoms` を含む Golem に `tools.versions` を上げる変更と、同じリリースに入れる。
先に入れると、同梱の Golem での書き出しがすべて止まる。

### 仕様書

`docs/specifications.md` の出力の検査の項目に、一覧の場所、手順、止まる条件を書く。

## 実装しないこと

次のビルドでは一覧を書かず、`build/` にある一覧も変えない。

- ゲラ。確認のための出力で、渡す成果物ではない。
- ターゲットが `text` と `markdown` だけのビルド。フォントのファイルを含まない。
- 出力形式のプレビュー。アプリのキャッシュに置き、`build/` を変えない。

ページのプレビューと本文のプレビューでも一覧を書かないが、置き換えたターゲットの古い一覧は消す。

一覧のための画面は足さない。
一覧は `build/` の中のファイルとして見え、Aleph で開ける。
使えないフォントは、今の「出力フォントを確認…」が先に示す。

次のことも扱わない。

- PDF の控えに一覧を入れること。Aleph のビルドは控えを足さない。
- エディションのビルド。Aleph に選ぶ手段が無い。
- 古い Golem のために、Aleph が一覧の材料を推測すること。

Windows でも macOS と同じ手順で書く。
Aleph の検査と置き換えは Windows でも動き、一覧の名前に Windows で使えない文字は無い。

## 型とデータ構造

```rust
/// 完了の知らせ。`font_boms` が無ければ、対応していない Golem である。
struct Completed {
    // 今の欄に足す
    font_boms: Option<Vec<FontBom>>,
}

struct FontBom {
    /// 作業先からの相対パス。例: build/pdf/fonts.cdx.json
    path: PathBuf,
    /// ktav の標準入力。Aleph は fonts の要素に id を足すほかは変えない。
    input: serde_json::Value,
}

/// 一覧の場所。`build/` からの相対パス。
fn font_bom_path(target: &str) -> PathBuf
/// 一覧を書くか。画面の「ビルド」だけが Write を渡す。
enum FontBoms { Write, Remove }
/// このビルドが替えるフォルダー。ゲラでなく html があれば "font-bom/html" も含む。
fn output_dirs(targets: &BTreeSet<String>, galley: bool) -> BTreeSet<PathBuf>
```

完了の知らせは次の形になる。

```json
{
  "type": "build-complete",
  "version": 1,
  "planId": "…",
  "files": ["build/pdf/book.pdf"],
  "fontBoms": [
    {
      "path": "build/pdf/fonts.cdx.json",
      "input": {
        "version": 1,
        "target": "pdf",
        "generator": { "name": "golem", "version": "1.0.0" },
        "artifact": { "name": "book.pdf", "sha256": "…" },
        "fonts": [],
        "figureFonts": []
      }
    }
  ]
}
```

## 不変条件

「成果物を置いた」は、`build/` の置き換えまで終わったことを指す。
「プレビュー」は、ページのプレビューと本文のプレビューを指す。

- `I1`: 成果物を置いた書き出しの後、`fontBoms` の各要素の `path` に一覧があり、そのバイト列は ktav の標準出力と等しい。
- `I2`: PDF と EPUB の一覧に渡した成果物の SHA-256 は、`build/` に置いた成果物の SHA-256 と等しい。
- `I3`: 一覧を作れなかった書き出しと、置き換えの前に失敗したか中止したビルドの前後で、`build/` の中身は等しい。
- `I4`: ゲラでなく、成果物を置いた書き出しで、計画の `targets` にあって `fontBoms` に要素が無いターゲットの一覧の場所に、ファイルは無い。
- `I5`: 組まなかったターゲットの一覧は、ビルドの前後で等しい。
- `I6`: ゲラ、`text` と `markdown` だけのビルド、出力形式のプレビューは、`license bom` を起動せず、`build/` の一覧を変えない。
- `I7`: ktav に渡した `input` から `id` を除いたものは、Golem が知らせた `input` と等しい。`id` は、利用者が選んだ版の ID と等しい。
- `I8`: `build/html` の下に、Aleph が書いた一覧は無い。
- `I9`: 成果物を置いたプレビューの後、計画の `targets` の一覧の場所に、ファイルは無い。
- `I10`: プレビューは `license bom` を起動せず、`fontBoms` の有無と中身によって結果が変わらない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 使うフォントが無い PDF | `fonts` が空の一覧を書く | I1, I2 |
| フォントが一つの PDF | 一覧が一つ | I1, I2 |
| すべてのターゲットを組み、HTML と EPUB に同梱する | PDF、HTML、EPUB の成果物ごとに一覧が一つ | I1, I8 |
| 前の一覧がある状態で、同梱する HTML をもう一度組む | 新しい一覧に替わる | I1 |
| 同梱をやめて HTML を組む | HTML の一覧が消える | I4 |
| 同梱をやめて EPUB を組む | EPUB の一覧が消える | I4 |
| `pdf` だけを組む | HTML と EPUB の一覧は元のまま | I5 |
| ゲラを組み、`fontBoms` が空 | ゲラを置き、どの一覧も元のまま | I6 |
| `markdown` だけを組む | どの一覧も元のまま | I6 |
| PDF を書き出した後に、ページのプレビューを組む | PDF の一覧が消える | I9 |
| 同梱する HTML を書き出した後に、本文のプレビューを組む | HTML の一覧が消え、PDF の一覧は元のまま | I5, I9 |
| PDF を書き出した後に、プレビューが失敗する | 前の `build/` のまま | I3 |
| `fontBoms` が無い Golem と `license bom` が無い ktav でプレビューを組む | 今までどおりプレビューを出す | I10 |
| `fontBoms` が無い Golem で出力形式のプレビューを組む | 今までどおりプレビューを出す | I6 |
| 計画に HTML のフォントがあるのに、HTML の要素が無い | Golem を対応版にするよう求め、前の `build/` のまま | I3 |
| 版を選んだフォントと選んでいないフォントが一つずつ | 前者だけに `id` が付く | I7 |
| macOS に付属するフォントの版を選んでいる | `id` を渡し、一覧を書く | I1, I7 |
| `license bom` が無い ktav | ktav を新しくするよう求め、前の `build/` のまま | I3 |
| `fontBoms` が無い Golem で PDF を組む | Golem を対応版にするよう求め、前の `build/` のまま | I3 |
| 二つ目の一覧で ktav が失敗する | 一つ目も置かず、前の `build/` のまま | I3 |
| `path` が `build/html/fonts.cdx.json` | Golem を対応版にするよう求めて止める | I3, I8 |
| `input` の SHA-256 が作業先のファイルと違う | 同上 | I2, I3 |
| 一つ目の一覧の後に中止する | 前の `build/` のまま | I3 |

## 受けいれ条件

- `A1`: 対応した Golem と ktav で、フォントのライセンス文書を持つ本を Aleph の処理で組むと、置き場所の表の五つの一覧がすべてできる。
- `A2`: 版を選んだフォントが無い本で、`A1` の一覧と、同じ Golem の `--check-font-licenses` が同じ状態フォルダーとカタログで書いた一覧が、バイト単位で等しい。
- `A3`: インストールしたアプリ（macOS）で書き出すと、ファイルの一覧に `fonts.cdx.json` が出て、開ける。

A3 は手で確かめる。

## テスト設計

テストの名前には、`adr0375_i1_…` のように条件の番号を入れる。

- I1 から I10 は、決まった知らせを返す偽の Golem と、標準入力を記録して決まった答えを返す偽の ktav を使い、境界の表の行を並べて確かめる。
- I3 では、ktav が誤りを返す、途中で終わる、`license bom` を知らない、の三つと、中止する場所を変えた場合を試す。
- 知らせの検査は、正しい知らせの一か所だけを壊した入力を、検査の項目ごとに作って試す。
- A1 と A2 は、`tools.versions` の Golem と ktav を使うテストで確かめる。

## トレードオフ

書き出しの後に原稿を直してプレビューすると、一覧は消える。
プレビューが成果物を置き換えるからで、一覧が要るときは書き出しなおす。
プレビューのたびに一覧を書けば残せるが、ktav の起動が毎回増える。

書き出しでは、ktav の起動が一覧一つにつき一回増え、PDF と EPUB では SHA-256 も計算する。
手元の小さなカタログでは、一件の判定は 0.018 秒だった。
フォントの多い本と大きいカタログでは計っていない。

古い Golem か古い ktav を設定で選んだ人の書き出しは、この版から止まる。
プレビューは止まらない。
一覧を省いて通すと、一覧が無いことの意味が分からなくなる。

Golem と Aleph の間の契約が一つ増える。
代わりに、一覧が要るターゲットと成果物の決め方は Golem の一か所だけに置ける。

入稿のときに `build/pdf` をフォルダーごと渡すと、使ったフォントの名前が相手に伝わる。
契約の情報とフォルダー名は、[tett23/ktav ADR 0093](https://github.com/tett23/ktav/blob/main/docs/adr/0093-write-a-font-bill-of-materials.md) により一覧に入らない。

## 参考文献

- [tett23/ktav ADR 0093: 出力に使ったフォントの一覧を CycloneDX で書く](https://github.com/tett23/ktav/blob/main/docs/adr/0093-write-a-font-bill-of-materials.md)
- [tett23/golem ADR 0895: ktav で確かめたフォントの一覧を成果物の隣に書く](https://github.com/tett23/golem/blob/main/docs/adr/0895-put-the-font-bill-of-materials-beside-the-output.md)
- [tett23/golem ADR 0591: 外部で検査したフォント入力を Golem の出力に固定する](https://github.com/tett23/golem/blob/main/docs/adr/0591-build-with-externally-approved-font-inputs.md)
- [ADR 0178: PDF、HTML、EPUB の出力前にフォントの許諾と SHA-256 を確認する](0178-check-font-licenses-and-digests-before-output.md)
- [ADR 0332: 名前付き PDF を、フォントの検査を通してから、その名前のフォルダだけに置く](0332-publish-named-pdfs-after-their-font-check.md)
