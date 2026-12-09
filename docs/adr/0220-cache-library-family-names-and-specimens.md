# ADR 0220: ライブラリのファミリー名と見本をキャッシュする

Status: accepted-pending

## 文脈

ライブラリの「検索」と「取り込み」は、開くたびに結果が出るまで十秒ほど待たされる。
メンテナーは、フォントまわりの読みこみをキャッシュして速くすることと、「見本をダウンロード」もキャッシュすることを求めた。

遅さの主な原因は、ktav がシステムフォントを検索のたびにすべて読むことである。
メンテナーは、検索のキャッシュを ktav に持たせると決めた。
カタログの検索には、ktav の [tett23/ktav ADR 0028](https://github.com/tett23/ktav/blob/728d4e9/docs/adr/0028-index-active-catalog-search.md) が、カタログの ZIP から作る検索用の索引を決めている。
システムフォントの索引は、ktav の ADR で別に決める。
Aleph は、それらを含む ktav の版に上げる ADR で取り入れ、検索の結果を自分では覚えない。
カタログの検索は今でも 11ms ほどなので、待ちを減らすのはシステムフォントの索引である。

この ADR は、検索の結果のほかで Aleph の側だけで減らせる待ちと、「見本をダウンロード」の押し直しを決める。

## 調査した事項

この節には、コードと計測で確かめたことだけを書く。
Aleph は main のコミット `1343fa3`、ktav は v1.0.0-rc7 と main のコミット `728d4e9` で読んだ。

### 検索の待ち

- Rust の `search` は、選んだ検索対象の `ktav search` を動かす。
  対象がシステムフォントを含まないときも、取得の状態を照らすために、同じ検索語で `ktav search --source system` を動かす ([src-tauri/src/ktav_library.rs:107-137](https://github.com/tett23/aleph/blob/1343fa3/src-tauri/src/ktav_library.rs#L107-L137))。
- 結果の行の取得の状態は、`annotate_rows` と `locate` が決める ([src-tauri/src/ktav_library.rs:200-250](https://github.com/tett23/aleph/blob/1343fa3/src-tauri/src/ktav_library.rs#L200-L250)、[287-306](https://github.com/tett23/aleph/blob/1343fa3/src-tauri/src/ktav_library.rs#L287-L306))。
  - 「追加済み」と「見本取得済み」は、共有ライブラリのファイルを見て決める。
  - 「インストール済み」は、システムフォントの検索の結果に、同じ中身とフェイスの行があり、そのファイルがあるときに決まる。
- Aleph の ktav の呼び出しは、一つの `STATE_ACCESS` のロックで順に動く。
  ロックは ktav を一回動かす間だけ持つので、対象の検索とシステムフォントの検索のあいだでは離れる ([src-tauri/src/ktav_library.rs:16](https://github.com/tett23/aleph/blob/1343fa3/src-tauri/src/ktav_library.rs#L16)、[80](https://github.com/tett23/aleph/blob/1343fa3/src-tauri/src/ktav_library.rs#L80))。

共有ライブラリの写しで、`ktav --state-dir <写し>/.ktav --json search` を動かして時間を計った。
マシンが混んでいたので、数値は数回の中央値の目安である。

| 検索 | 時間 |
| --- | --- |
| `--source catalog`、空の語 | 11ms |
| `--source system`、空の語 | 12019ms |
| 対象の指定なし (すべて)、空の語 | 11152ms |

手元のシステムフォントは 263 ファイル、合わせて約 1.9GB で、検索の結果は 689 行だった。
ktav v1.0.0-rc7 は、システムフォントのファイルを検索のたびに読み ([src/system.rs:69](https://github.com/tett23/ktav/blob/183950f7aefb89305452824c6b8e10ae04ae6272/src/system.rs#L69))、語に一致したフェイスのファイルを SHA-256 にかける ([96](https://github.com/tett23/ktav/blob/183950f7aefb89305452824c6b8e10ae04ae6272/src/system.rs#L96))。
そのため、空の語で開くたびに、どの検索対象でも十秒ほどかかる。

[tett23/ktav ADR 0028](https://github.com/tett23/ktav/blob/728d4e9/docs/adr/0028-index-active-catalog-search.md) の索引 (`catalog/search-index.v1`) は、v1.0.0-rc7 の仕様書に無く (`git show v1.0.0-rc7:docs/specifications.md | grep search-index` は 0 件)、メンテナーの共有ライブラリの `.ktav/catalog/` にも無かった (`ls ~/Documents/AlephShare/Library/.ktav/catalog/` の出力は `current.zip` だけ)。

### ファミリー名の画像

- 画面は、検索の結果を出した後、描ける行ごとに、先頭から一行ずつ `library_ktav_family_name` を呼ぶ ([app/library-ktav.ts:427](https://github.com/tett23/aleph/blob/1343fa3/app/library-ktav.ts#L427))。
- Rust の `family_name` は、毎回フォントのファイルを読んで `cmap` を調べ、`sofel render` を一回動かす ([src-tauri/src/ktav_library.rs:262-285](https://github.com/tett23/aleph/blob/1343fa3/src-tauri/src/ktav_library.rs#L262-L285))。
- 結果はどこにも残さない。
- `sofel render` は一行で 18〜31ms かかった。

### 「見本をダウンロード」

- カタログの行を選んでも、見本は出さず、「見本をダウンロード」のボタンを出す ([app/library-ktav.ts:281-288](https://github.com/tett23/aleph/blob/1343fa3/app/library-ktav.ts#L281-L288)、[306](https://github.com/tett23/aleph/blob/1343fa3/app/library-ktav.ts#L306))。
- 押すと `library_ktav_specimen` を呼ぶ ([app/library-ktav.ts:489-490](https://github.com/tett23/aleph/blob/1343fa3/app/library-ktav.ts#L489-L490))。
- 取り込んだフォントの行は、選ぶと見本をすぐに出す。
- 行が「見本取得済み」か「追加済み」でも、カタログの行は選ぶたびにボタンを押させる。
- 見本を出している間に「スタイル」で同じファミリーの別のフェイスに替えると、カタログの版でもボタンを待たずに見本を取得する ([app/library-ktav.ts:280-285](https://github.com/tett23/aleph/blob/1343fa3/app/library-ktav.ts#L280-L285)、[ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md))。
- 行の取得の状態は検索の時点の値で、見本の取得や共有アセットへの追加が成功しても、画面は検索し直さないので変わらない ([app/library-ktav.ts:489-508](https://github.com/tett23/aleph/blob/1343fa3/app/library-ktav.ts#L489-L508))。
- Rust の `catalog_specimen` は、毎回 `ktav show` で版の記録を読み、共有アセットか `.ktav/specimens/` に同じ版のファイルがあれば、ファイル全体の SHA-256 を記録と照らしてから使う ([src-tauri/src/ktav_library.rs:576-597](https://github.com/tett23/aleph/blob/1343fa3/src-tauri/src/ktav_library.rs#L576-L597))。
  - 無いときだけ `ktav copy` で取り出す。
  - 取り出しは 50ms に満たなかった (カタログの 3 書体で計測)。
- 見本のキャッシュの削除は、`CACHE_EPOCH` を進め、削除の前に始まった要求が後でキャッシュを書かないようにしている ([src-tauri/src/ktav_library.rs:558](https://github.com/tett23/aleph/blob/1343fa3/src-tauri/src/ktav_library.rs#L558)、[ADR 0171](0171-manage-the-font-specimen-cache.md) I4)。
- 見本をボタンで取得する形は、[ADR 0162](0162-preview-fonts-from-the-catalog.md) の「実装すること」が決めた。
  [ADR 0198](0198-list-font-features-and-axes-with-ktav-inspect.md) の「調査した事項」も、この形を前提にしている。

### 関係する決まり

- [ADR 0171](0171-manage-the-font-specimen-cache.md) の「見本を使い回す」は、同じ版とフェイスのファイルの中身が ktav の記録と一致すれば、取り出さずに使うとしている。
  不変条件 I1 は、中身を確かめた見本を取り出し直さないことである。
- 仕様書の「Aleph のライブラリ」の節は、「一覧を出すためにフォントを取得しない」としている ([docs/specifications.md](../specifications.md))。

## 実装すること

### ファミリー名の画像を覚える

- Rust の側に、`family_name` の結果を覚える場所を、メモリの中に持つ。
  - 鍵は、描くファイルのパス、フェイスの番号、ファイルの大きさと更新時刻、ファミリー名、`ppem` である。
  - 値は、描いた画像か、描けないこと (`None`) である。
- 鍵が同じなら、ファイルを読まず、`sofel render` を動かさずに、覚えた値を返す。
- 覚える数は 4096 件までとし、超えたら全部を捨てて覚え直す。

### 見本を自動で出す

- カタログの行を選んだとき、その行の取得の状態に「見本取得済み」か「追加済み」があれば、ボタンを待たずに見本を読む。
  このとき、取り込んだフォントの行と同じく、見本の節に読みこみの状態を出す。
- 「見本をダウンロード」が成功したら、画面はその行の取得の状態に「見本取得済み」を足す。
  共有アセットへの追加が成功したら、その行に「追加済み」を足す。
  行のアイコンも、同じときに描き直す。
- 「見本をダウンロード」のボタンは、どちらの状態も無いカタログの行にだけ出す。
- 自動で読んだ見本の取得に失敗したときは、今の失敗の表示を出し、ボタンも出す。
- 見本を出している間に「スタイル」でフェイスを替えたときに取得する今の振る舞い ([ADR 0169](0169-organize-the-font-specimen-and-expose-type-controls.md)) は変えない。

### 確かめた見本を覚える

- Rust の側に、`catalog_specimen` が中身を確かめて返した見本を、メモリの中に覚える。
  - 鍵は、共有ライブラリのパスとフォントの ID である。
  - 値は、見本のパス、フェイスの番号、ファイルの大きさと更新時刻、そのときの `CACHE_EPOCH` の値である。
- 同じ鍵の見本を求められたとき、次の三つがすべて成り立てば、`ktav show` と SHA-256 の照合を省いて、覚えた見本を返す。
  - ファイルがあり、普通のファイルである。
  - ファイルの大きさと更新時刻が覚えた値と同じである。
  - `CACHE_EPOCH` の値が覚えた値と同じである。
- 一つでも成り立たなければ、覚えた値を捨て、今の手順 (版の記録を読み、照合し、無ければ取り出す) に戻る。

### 仕様書と README

- 仕様書の「Aleph のライブラリ」の節の、次の段落を直す。
  - 見本のキャッシュの段落 (「SHA-256 が ktav の記録と一致すれば」を含む段落) に、一度照合した見本は大きさと更新時刻で使い回すことを書く。
  - カタログの見本の段落に、取得済みの版は選ぶと見本を出すことを書く。
  - 取得の状態の段落 (「状態は検索のたびに保存先と照らして決める。」を含む段落) に、見本の取得と追加が成功したときは、検索し直さずにその行の状態を足すことを書く。
  - 書体で描いたファミリー名の段落に、描いた画像を覚えることを書く。
- README.md の 73 行の「Select a catalog result to download a font for preview.」と「Opening the same edition again reuses the verified download.」を、取得済みの版は選ぶと見本が出ること、取得していない版は詳細から見本用にダウンロードすることに直す。
  README.ja.md の 73 行の「カタログの検索結果を選ぶと、右側の詳細から公開フォントを見本用にダウンロードできます。」と「同じ版の見本を開き直すと、中身を確かめた取得済みのファイルを使います。」を、同じ変更で訳し直す。

### ほかの ADR の変更

採択するときは、次の三つの ADR のステータスに、この ADR による変更を記録する。

- [ADR 0162](0162-preview-fonts-from-the-catalog.md): `kind` は `replace`、`part` は「実装すること の、見本を詳細でダウンロードする操作」とする。
  [ADR 0162](0162-preview-fonts-from-the-catalog.md) はすでに `superseded` なので、変更の配列に足す。
- [ADR 0167](0167-show-local-fonts-in-the-catalog.md): `kind` は `supplement`、`part` は「取得の状態のアイコン」とする。
  検索で照らした状態に、見本の取得と追加が成功したときに画面が状態を足すことを補うためである。
- [ADR 0171](0171-manage-the-font-specimen-cache.md): `kind` は `replace`、`part` は「見本を使い回す」と、境界の表の「キャッシュのファイルの中身が壊れている」の行とする。
  同じアプリの中で一度照合した見本は、大きさと更新時刻が同じなら中身を照らさなくなるためである。

## 実装しないこと

- `ktav search` の結果を Aleph の側で覚えること。
  カタログの索引とシステムフォントの索引は ktav が持ち、ktav の版を上げる ADR で Aleph に取り入れる。
- 覚えた画像と見本を、ディスクに書いてアプリの再起動の後まで残すこと。
- `STATE_ACCESS` のロックを細かくすること。
  `ktav search --source system` が状態のディレクトリに書くかどうかは、ktav の側で確かめてから決める。
- 見本の描画 (`render_font_specimen`) と `ktav font inspect` の結果を覚えること。
  どちらも一回 20ms ほどで、待ちの主な原因ではない。
- 見本を、取得していない版について自動で取り出すこと。
- 見本の取得や追加の後に、検索し直さずにその行のファミリー名を書体で描き直すこと。
  描くファイルは検索のときに決めるので、ファミリー名は次の検索まで今の描き方のままにする。

## 不変条件

- I1: 同じ鍵の `family_name` は、覚えた値を返すとき、ファイルを読まず、`sofel` を動かさない。
  ファイルの大きさか更新時刻が変われば、描き直す。
- I2: 「見本取得済み」か「追加済み」のカタログの行を選ぶと、ボタンを押さずに見本を読む。
  どちらも無い行は、選んだだけでは見本を取得しない。
- I3: 覚えた見本を返すのは、ファイルの大きさと更新時刻と `CACHE_EPOCH` が覚えた値と同じときだけである。
  見本のキャッシュを削除した後は、覚えた見本を返さない。

境界の入力は次のとおりである。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 同じ行のファミリー名を二度求める | 二度目はファイルを読まず `sofel` を動かさない | I1 |
| 描くファイルを同じ大きさで書き換え、更新時刻が変わる | 描き直す | I1 |
| 覚える数が 4096 件を超える | 全部を捨てて覚え直し、画像は今と同じに描く | I1 |
| 「見本取得済み」のカタログの行を選ぶ | 見本を読み、ボタンを出さない | I2 |
| 「追加済み」のカタログの行を選ぶ | 見本を読み、ボタンを出さない | I2 |
| どちらも無いカタログの行を選ぶ | ボタンを出し、見本を取得しない | I2 |
| 見本をダウンロードした後、別の行を選んでから元の行を選び直す | 検索し直さずに、見本を読む | I2 |
| 見本を出している間に「スタイル」で未取得のフェイスに替える | 今と同じく、その版を取得する | I2 |
| 覚えた見本の大きさが変わった | 照合からやり直す | I3 |
| 見本のキャッシュを削除した後に同じ行を選ぶ | 覚えた見本を返さない | I3 |

## 受けいれ条件

- A1: ビルドしたアプリで、「見本取得済み」のカタログの行を選ぶと、ボタンを押さずに見本が出る。

## テスト設計

- I1 は、Rust の単体テストで、`sofel` の代わりに、呼ばれた回数を記録するスクリプトを置いて数える。
  ファイルを書き換えたときは、更新時刻を進めてから求め直す。
- I2 は、`node --test` で、カタログの行を選んだときに `specimen` が呼ばれるかを、取得の状態ごとに確かめる。
  見本の取得と追加の後に、選び直した行で `specimen` が呼ばれることも確かめる。
- I3 は、Rust の単体テストで、ktav の代わりに `show` の回数を記録するスクリプトを置き、大きさを変えたとき、`CACHE_EPOCH` を進めたときに照合へ戻ることを確かめる。
- A1 は、Tauri のビルドしたアプリで手で確かめる。
  - A1-1: カタログの行で「見本をダウンロード」を押して見本を出す。
  - A1-2: 別の行を選んでから、最初の行を選び直し、ボタンを押さずに見本が出ることを見る。
- テストの名前には、この ADR と番号を入れる。

## トレードオフ

- 検索の待ちは、この ADR では減らない。
  システムフォントの索引を含む ktav の版に上げるまで、検索のペインを開くたびに十秒ほどかかる。
  検索の結果を Aleph の側で覚えると、取得の状態の照らし方と覚えた結果を捨てる決まりを Aleph と ktav の両方に持つことになるので、ktav に任せるほうを選んだ。
- 一度照合した見本は、アプリを終えるまで、大きさと更新時刻が同じなら中身を照らさない。
  大きさと更新時刻を保ったまま中身だけを書き換えられると、気付かない。
  見本のファイルは Aleph と ktav だけが書く場所にあるので、そのほうを選んだ。
- 取得済みの見本を自動で読むので、行を選ぶたびに見本の描画が動く。
  描画はデバウンスしていて、一回 20ms ほどである。

## 参考文献

- [tett23/ktav ADR 0028: 使用中のカタログに検索用インデックスを作る](https://github.com/tett23/ktav/blob/728d4e9/docs/adr/0028-index-active-catalog-search.md)
- [tett23/ktav v1.0.0-rc7 の `src/system.rs`](https://github.com/tett23/ktav/blob/183950f7aefb89305452824c6b8e10ae04ae6272/src/system.rs)
