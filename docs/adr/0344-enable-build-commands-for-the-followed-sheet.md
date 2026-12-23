# ADR 0344: ビルドのコマンドを使えるかは、映すタブのシートで決める

Status: accepted-pending

## 文脈

出力形式のプレビューは、フォントの検査で拒まれると、理由と「出力フォントを確認…」のボタンを出す（[ADR 0330](0330-build-output-previews-in-a-folder-rust-chooses.md)）。
ところが、プレビューのタブを選んでいると、理由だけが出てボタンが出ない。

この不具合は、2026-12-23 に macOS の試験用ビルドで見つかった。
フォントの許可が無い本の PDF/X-4 で、プレビューのタブの中の更新ボタンを押すと、ボタンが出なかった。
左のシートを選びなおすと、描きなおされてボタンが出た。

更新ボタンはプレビューのタブの中にあるので、押すとこのタブが選ばれる。
そのため、理由を読んだ書き手は、次の操作をその場で見つけられない。

## 調査した事項

Aleph は [8509c59](https://github.com/tett23/aleph/tree/8509c5907598151bb83e8ba0a5353a89ecd284e3) を読んだ。

### 使えるかの判定と、実行の対象が食い違うこと

「開いているシート」を得る関数は二つある。

- [`focused(s)`](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/store.ts#L817) は、選んでいるタブのシートを返す。プレビューのタブを選んでいるあいだは `null` である（[ADR 0087](0087-preview-in-a-tab.md) の I5）。
- [`shownDoc(s)`](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/store.ts#L831-L835) は、選んでいるタブにシートが無ければ、映すタブのシートを返す。

ビルドの三つのコマンドは、[使えるかの判定（`when`）で `focused` を読む](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/projectbuildmount.ts#L291-L299)。
一方、[実行の対象（`projectNow`）は `shownDoc`](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/projectbuildmount.ts#L91-L92) で決める。

| コマンド | 名前 | プレビューのタブを選んでいるとき |
| --- | --- | --- |
| `project.build` | 「ビルド」（⇧⌘B） | 使えない。ツールバーのボタンからはビルドできる |
| `project.reviewOutputFonts` | 「出力フォントを確認…」 | 使えない |
| `project.buildOptions` | 「ビルドの設定」 | 使えない。ツールバーのボタンからは開ける |

プレビューのタブを選んだ状態を作り、三つの `when` を呼ぶと、映すタブにプロジェクトのシートがあっても、どれも偽だった。

[ADR 0087](0087-preview-in-a-tab.md) は、ツールバーのビルドのボタンを映すタブに従うものとし、`focused` を読むものの一覧にビルドのコマンドを挙げていない。
したがって、`when` が `focused` を読むのは決めた振る舞いではなく、直し漏れと考えられる。これは推測である。

### ボタンを出す所

ボタンを出す二か所は、どちらも `project.reviewOutputFonts` の `when` を見る。

- [出力形式のプレビュー](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/preview/publication-view.ts#L325-L330)
- [`reviewFontsActions`](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/preview/mount.ts#L376-L381)。本文とページのプレビューの失敗と、ゲラ PDF の失敗の通知が使う。

どちらも `when` を直せば出るようになり、この二か所を変える必要は無い。

## 実装すること

- `project.build`、`project.reviewOutputFonts`、`project.buildOptions` の `when` を、`!!shownDoc(s)?.project` にする。
- `docs/specifications.md` の「ビルド」の節に、三つのコマンドは映すタブのシートのプロジェクトを対象にし、プレビューのタブを選んでいるあいだも使えることを書く。ADR の一覧にも、この ADR の行を足す。

## 実装しないこと

- ほかのコマンドの `when` を変えること。たとえば `library.copyFonts` は、[判定も実行も `focused` を読む](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/libpanel.ts#L330-L337)ので、食い違わない。
- 通知の「出力フォントを確認…」の対象を変えること。押した時点の映すタブのプロジェクトを開くので、通知が出た後に別の本へ移ると、失敗した本と違う本を開く。この動きはコードから読んだもので、動かしていない。直すには、失敗した本をコマンドに渡す形が要る。

## 不変条件

- I1: どの画面の状態でも、三つのコマンドの `when` は、`shownDoc(s)` がプロジェクトのシートを返すときだけ真である。
- I2: フォントの検査で拒まれた出力形式のプレビューは、プレビューのタブを選んでいても「出力フォントを確認…」を出す。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| タブが無い | 三つとも偽 | I1 |
| プロジェクトのシートのタブを選んでいる | 三つとも真 | I1 |
| プロジェクトに入っていないシートのタブを選んでいる | 三つとも偽 | I1 |
| プレビューのタブを選び、映すタブはプロジェクトのシート | 三つとも真 | I1 |
| プレビューのタブを選び、映すタブが無い | 三つとも偽 | I1 |
| プロットのタブを選び、映すタブはプロジェクトのシート | 三つとも真 | I1 |
| プレビューのタブを選び、理由に「出力フォントを確認…」を含む拒否が返る | ボタンが出る | I2 |
| 同じ状態で、フォントと関係の無い失敗が返る | ボタンは出ない | I2 |

## 受けいれ条件

- A1: `node --test` が成功する。
- A2: macOS の Aleph で、フォントの許可が無い本の PDF/X-4 を、プレビューのタブの更新ボタンで更新する。シートを選びなおさなくても、理由と「出力フォントを確認…」が出て、押すとその本のフォントの確認が開く。

## テスト設計

- I1 は、`app/projectbuildmount.test.ts` を新しく作り、`mountProjectBuild` が足した三つのコマンドの `when` を、表の状態ごとに呼ぶ。モジュールの読み方は [`dismiss-overlays.test.ts`](https://github.com/tett23/aleph/blob/8509c5907598151bb83e8ba0a5353a89ecd284e3/app/ui/dismiss-overlays.test.ts) に合わせる。
- I2 は、同じファイルで、`mountProjectBuild` のコマンドを持つ `ctx` を `drawPublicationOutput` に渡し、本体の中身を確かめる。
- A2 は手で確かめ、監査の記録に残す。

## 案の比較

| 案 | 評価 |
| --- | --- |
| 三つの `when` を `shownDoc` にする（勧め） | 判定と実行の対象がそろい、ツールバーのボタンとも一致する |
| `project.reviewOutputFonts` だけを直す | 見つかった不具合は直る。しかし、⇧⌘B と「ビルドの設定」に同じ食い違いが残る |
| ボタンを出す所で `when` を見ない | 二か所を変えることになり、コマンドパレットには「出力フォントを確認…」が出ないまま残る |

## トレードオフ

- プレビューのタブを選んでいるときの ⇧⌘B は、これまで何も起こさなかったが、映すタブの本をビルドするようになる。

## 参考文献

なし
