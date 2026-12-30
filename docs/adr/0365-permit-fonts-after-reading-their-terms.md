# ADR 0365: フォントの規約を Aleph の画面で読み、読んだ規約に対して出力を許可する

Status: accepted-pending

## 文脈

フリーフォントには、OFL などの既知のライセンスではなく、作者が独自に書いた規約で配られるものが多い。
[tett23/ktav ADR 0090: 汎用名のライセンス文書を別のフォントに当てず、規約を読んだうえでの個別許可を認める](https://github.com/tett23/ktav/blob/main/docs/adr/0090-require-specific-license-documents-and-permit-reviewed-terms.md) は、こうしたフォントにも個別許可を登録できるようにした。
登録には、ktav が返す規約の一覧（`terms`）を読み、その SHA-256（`terms.digest`）を渡すことを求める。

しかし、今の Aleph は `terms` を表示せず、`terms.digest` も渡さない。
そのため、新しく対象になったフォントを Aleph から許可しようとすると、必ず失敗する。
Aleph を使う出版社の編集者は、CLI や設定ファイルに触れないので、ほかに許可する方法が無い。

この ADR は、規約を読んで許可するまでを Aleph の画面だけで済ませる方法を決める。
合わせて、規約が後で変わったとき、許可を取り消すとき、許可できないとき、古い ktav と組み合わせたときの動きを決める。

## 調査した事項

Aleph のコードはコミット `627661a`、ktav のコードは PR #121 をマージした `2027bc7` で読んだ。
ktav の動きは、同梱している v1.0.0-rc7 と `2027bc7` と同じ内容のビルドを Linux で動かして確かめた。
試したフォントは、`name` テーブルに規約文を持つ Lato である。

### 今の画面で起きること

- 「出力フォントを確認…」は、フォントと用途の組ごとに「個別許可を追加…」のボタンを一つずつ並べる（[`app/projectbuildmount.ts#L59-L92`](https://github.com/tett23/aleph/blob/627661ac7f76b2ccc8d7e4de0efd1fed21776bf7/app/projectbuildmount.ts#L59-L92)）。許可できないフォントは、この一覧に出ない。
- 許可の画面は、ktav の判定理由を `embedded_license_incomplete` のような英語のコードのまま出す（[`app/fontpermission.ts#L23`](https://github.com/tett23/aleph/blob/627661ac7f76b2ccc8d7e4de0efd1fed21776bf7/app/fontpermission.ts#L23)）。
- 同じファイルへの許可がすでにあると、「個別許可を追加…」を出さない（[`app/projectbuildmount.ts#L63`](https://github.com/tett23/aleph/blob/627661ac7f76b2ccc8d7e4de0efd1fed21776bf7/app/projectbuildmount.ts#L63)）。規約が変わって許可が効かなくなっても記録は残るので、利用者は許可を取り消してからでないと登録し直せない。
- 許可を一つ保存するたびに、Golem を起動してフォントの計画を作り直す（[`src-tauri/src/font_output.rs#L1261-L1308`](https://github.com/tett23/aleph/blob/627661ac7f76b2ccc8d7e4de0efd1fed21776bf7/src-tauri/src/font_output.rs#L1261-L1308)）。四つの太さを一つずつ許可すると、Golem も四回動く。
- ktav が操作を断ったとき、Aleph は誤りの `code` を捨て、`message` をそのまま通知に出す（[`src-tauri/src/ktav_library.rs#L479-L541`](https://github.com/tett23/aleph/blob/627661ac7f76b2ccc8d7e4de0efd1fed21776bf7/src-tauri/src/ktav_library.rs#L479-L541)）。`terms_not_reviewed` の `message` には規約の全文が入るので、通知に規約の全文が出る。

### ktav が返すもの

- 規約文を持つフォントでは、`manual_confirmation_eligible` が真になり、`terms` が付く。rc7 では同じフォントが偽になり、`terms` も付かない。
- `terms.digest` は、同じファミリーでも太さごとに違うことがある。Lato の Regular と Light は、説明の中の著作権の年（2010-2013 と 2013-2013）だけが違い、digest も違った。
- `terms` には、Macintosh 用と Windows 用の記録が両方入り、同じ文が二度ずつ現れる。
- 用途が PDF でも HTML でも、`terms.digest` は同じだった。
- 許可した後でフォルダに `LICENSE.txt` を足すと、`permission_terms_changed` で止まる。このとき `manual_confirmation_eligible` は真のままで、新しい `terms` が付く。
- UTF-8 でない `LICENSE.txt` の `text` は `null` になる。Shift_JIS の文書がこれに当たる。
- `利用規約.txt` のような名前の文書は `terms` に入らず、`nearby_documents` にパスだけが載る。この文書は `terms.digest` に影響しない。
- 許可した後でフォントのファイルを替えると `font_changed` になり、`manual_confirmation_eligible` は偽になる。前の許可の記録が残っているためである。
- フォントの設定（`fsType`）が埋め込みを禁じると、`embedding_restricted` で止まる。`manual_confirmation_eligible` は偽で、`terms` は付かない。

### 古い ktav と混ざったとき

- rc7 に `--reviewed-terms` を渡すと、`unexpected argument` で終了コード 2 になる。
- rc7 は、新しい ktav が書いた許可のファイルを読める。ただし `reviewed_terms` を知らないので、一覧からは消える。[tett23/ktav ADR 0090](https://github.com/tett23/ktav/blob/main/docs/adr/0090-require-specific-license-documents-and-permit-reviewed-terms.md) は、rc7 がこのファイルを書き直すと `reviewed_terms` が失われると定めている。

## 実装すること

### 1. 出力フォントを一覧で見せる

「出力フォントを確認…」を開くと、今回の出力に使うフォントを一覧にする。
ファミリーとフォルダが同じフォントは、一行にまとめる。
今のボタンの列は、この一覧に置き換える。
図は配置を示すもので、書体と規約は架空である。

```text
┌ 出力フォントを確認　　　『星の測り方』／ PDF ───────────────┐
│                                                                  │
│ 1 件の書体は、規約を読むまで出力に使えません                     │
│                                                                  │
│ ▲ ほしぞら明朝　Regular、Bold               [規約を読む…]     │
│    ライセンスを自動では確かめられません。規約を読めば許可できます│
│ ✕ みほん角ゴ　Medium                                            │
│    フォントの設定が埋め込みを禁じています。別の書体に替えるか、  │
│    埋め込みのできる版を配布元に求めてください　　　　　[詳細]     │
│ ✓ BIZ UDP明朝　Regular                                          │
│    ライセンスを確かめました                                      │
│ ✓ まるもじ手書き　Regular                   [許可の内容…]     │
│    個別許可で使っています（2026-12-30）                          │
│                                                                  │
│ [版を選ぶ…]                                          [閉じる]  │
└──────────────────────────────────────────────────────────────────┘
```

行の状態は次の五つとし、利用者の操作が要る順に並べる。
条件は表の上から順に調べ、最初に当てはまったものを使う。

| 状態 | 条件 | ボタン |
| --- | --- | --- |
| 規約が変わった | 理由コードが `permission_terms_changed` | 「規約を読み直す…」 |
| 規約を読めば許可できる | ビルドの検査が止め、`manual_confirmation_eligible` が真 | 「規約を読む…」 |
| 使えない | ktav が使用を認めず、許可の対象にもならない。ktav が古くて確かめられない場合（項目 6）も含む | 「詳細」。同じファイルへの許可の記録が残っていれば「許可の内容…」も出す |
| 版が決まっていない | ktav は使用を認めたが、版を選んでいない | 「版を選ぶ…」 |
| 使える | ビルドの検査を通る | 個別許可を使っているときだけ「許可の内容…」 |

規約を読めば許可できる行には、許可が要る理由を次の三つから出す。

- ライセンスを自動では確かめられない（`embedded_license_incomplete`、`embedded_license_unverified`、`license_document_unverified`）
- 隣のライセンス文書が、この書体のものか確かめられない（`license_document_not_specific`）
- ライセンスの条文を PDF への埋め込みにどう当てはめるか、利用者の確認が要る（`license_review_required`）

一行の中で状態が分かれるときは、状態ごとに行を分ける。
「使える」かどうかは、ビルドと同じ検査の関数で決める。
一覧で使えると出たフォントが、直後のビルドで止まることを防ぐためである。
「版を選ぶ…」は、[ADR 0178](0178-check-font-licenses-and-digests-before-output.md) と [ADR 0275](0275-accept-fonts-without-a-source-as-output-candidates.md) が決めた今の操作をそのまま開く。

### 2. 規約を読んで許可する画面

「規約を読む…」は、規約の全文と許可の入力を一つの画面に出す。
確認の画面を続けて出すことはせず、保存まで一画面で終える。

```text
┌ ほしぞら明朝を、この本の出力に使う ─────────────────────────┐
│ ┌ 規約 ───────────────────┐ この規約は、この本を配布・販売する │
│ │ 利用規約.txt              │ ために次のことを許していますか     │
│ │ フォントと同じフォルダに  │                                    │
│ │ ある文書                  │ PDF に埋め込む                     │
│ │ ┌───────────────────────┐ │  ○ 許している                     │
│ │ │第3条 商用の印刷物及び │ │  ○ この文だけでは分からない       │
│ │ │電子書籍に使用できます。│ │     （ほかの方法で確かめた）       │
│ │ │PDF への埋め込みも…   │ │  ○ 禁じている                     │
│ │ └───────────────────────┘ │                                    │
│ │ フォントに書かれた説明    │ 根拠                               │
│ │ ┌───────────────────────┐ │ 「PDF への埋め込みもできます」     │
│ │ │Free for personal and… │ │  利用規約.txt　　　　　　[外す]    │
│ │ └───────────────────────┘ │ [選んだ文を根拠にする]             │
│ │ 配布元 https://… [開く]  │ 補足 [________________________]    │
│ └───────────────────────────┘                                    │
│ 許可の範囲                                                       │
│  この本『星の測り方』の PDF で、Regular と Bold を使うこと       │
│  別の本、HTML や EPUB、更新後のフォントには効きません            │
│  共同で編集する人にも、変更を共有したときに同じ許可が届きます    │
│ ▸ 詳細（ファイル、SHA-256、ktav の判定）                         │
│                                       [やめる]  [許可を保存]     │
└──────────────────────────────────────────────────────────────────┘
```

#### 規約の見せ方

規約は、フォントの隣の文書、フォントに書かれた説明、配布元の URL、著作権表示、ktav に同梱した標準の全文の順に並べる。
出所を各項目の見出しに書く。
ktav がこのフォントのものと確かめていない文書には、「このフォントの文書か確かめられていません」と添える。

同じ文は一度だけ出す。
一部の太さだけにある文には、「Light だけ」のように、当てはまる太さを添える。
省略や要約はせず、長い文は欄の中でスクロールさせる。

`nearby_documents` の文書も、拡張子が `txt` か `md` で 1 MiB 以下なら、同じ欄に本文を出す。
日本語のフリーフォントの規約は `利用規約.txt` のような名前で置かれるので、パスだけを見せても利用者は規約を読めないためである。
ほかの文書は、名前と「Finder で表示」のボタンを出す。

`terms` の `text` が `null` の文書と `nearby_documents` の本文は、Aleph が読む。
BOM のある UTF-8 と UTF-16、BOM の無い UTF-8、Shift_JIS の順に試し、不正なバイト列があれば次へ進む。
Shift_JIS で読んだときは、そのことを見出しに書き、文字化けしていれば Finder で開くよう示す。
どれでも読めない文書は、「この画面では表示できません」と「Finder で表示」のボタンを出す。
`terms` の文書では、読んだバイト列の SHA-256 が ktav の返した値と違えば、本文を出さずに一覧から読み直す。

#### 読まずに押せないようにする

許可の入力は、用途ごとの三択の問いにする。
初期状態ではどれも選ばない。
今の「許可する」のチェックボックスは、この問いに置き換えるので、確認の画面は増えない。

| 答え | 保存に要るもの |
| --- | --- |
| 許している | 規約から選んだ文が一つ以上 |
| この文だけでは分からない（ほかの方法で確かめた） | 補足の欄に、確かめた先と内容 |
| 禁じている | その用途は保存できない。別の書体に替えるよう案内する |

「許している」を選んだ利用者は、規約の中のその文を範囲選択し、「選んだ文を根拠にする」を押す。
Aleph は、選んだ文と出所を根拠に写す。
文を一つ選ばないと保存できないので、規約の欄を見ずにボタンを続けて押すだけでは終わらない。
規約の欄は読み取り専用の複数行の入力欄とし、キーボードだけでも文を選べるようにする。

答えと引用が正しいかを、Aleph は判定しない。
この限界は「トレードオフ」に書く。

#### まとめて許可する範囲

一つの画面で、一覧の一行に入るすべての太さと、今回の出力の用途をまとめて扱う。
太さごとに同じ規約を何度も開かせると、二度目からは読まずに押すようになるためである。

太さは、すべて選んだ状態で見せ、外せるようにする。
用途は問いが別なので、一つだけ許可することもできる。
ktav への記録は、これまでどおりフェイスと用途ごとに分け、それぞれの `terms.digest` を渡す。
許可の単位は [ADR 0179](0179-confirm-output-permission-for-one-font-edition.md) から変わらない。

Golem の計画の確認は、保存の操作ごとに一回だけ行う。
途中の一件を ktav が断ったら、そこで止める。
保存できた許可は残し、どの太さと用途が残ったかを一覧に出す。

#### 根拠として残すもの

ktav の根拠の欄（`basis`）には、用途への答え、引用した文と出所、補足、確かめた日付を、Aleph が次の形の文にして渡す。

```text
規約が許している
「PDF への埋め込みもできます」（fonts/利用規約.txt、SHA-256 3f2a…）
補足: 作者のサイトの FAQ も同じ内容
2026-12-30 に確認
```

引用は一つ 2,000 文字、根拠の全体は 8,000 文字までとし、超えるときは保存する前に知らせる。
実際の値では SHA-256 を省略しない。
利用者の名前は入れない。
誰が保存したかは Git の履歴で分かる。

### 3. 規約が後で変わったとき

規約の一覧が変わると ktav が `permission_terms_changed` を返すので、Aleph はビルドを止め、以前の成果物を残す。
一覧では「規約が変わりました。読み直すまで出力に使えません」と示し、「規約を読み直す…」を出す。
読み直す画面には、今の規約と、前に保存した根拠を並べる。
前の答えと引用は入力欄に写さない。
写すと、変わった規約を読まずに保存できるためである。
保存すると、ktav が古い許可を新しい許可に置き換えるので、先に取り消す必要は無い。

表示してから保存するまでに規約が変わると、ktav は `terms_not_reviewed` を返す。
Aleph はこのコードを見分け、「規約が、表示した後に変わりました。もう一度読んでください」と示して画面を作り直す。
ktav の `message` は通知に出さない。

次の変化は、Aleph も ktav も見つけられない。
許可の範囲の欄に「配布元のサイトで規約が変わっても、Aleph は気付きません」と書く。

- 配布元のサイトに載っている規約の変更
- `nearby_documents` の文書の変更。`terms.digest` に入らないためである。根拠に残した SHA-256 で、後から照合できる

フォントのファイルが変わったときは、これまでどおり許可が効かなくなる。
前のファイルへの許可が残っているあいだ、ktav は `font_changed` を返し、許可の対象にしない。
この行では「許可の内容…」から前の許可を取り消すと、新しいファイルの規約を読んで登録できる。

### 4. 許可の確認と取り消し

「許可の内容…」は、対象の太さ、用途、根拠、確かめた日付、いまの規約を見せる。
取り消しは用途ごとの「許可を取り消す」で行い、その行のすべての太さに効く。
ボタンの隣に、「次のビルドから、この書体を使う出力が止まります。書き出し済みのファイルは変わりません」と書く。
取り消しは登録し直せば戻せるので、確認の画面を重ねない。

### 5. 許可できない理由の出し方

ktav の理由コードは、日本語の理由と次の一手に置き換えて出す。
コードと ktav の英文は「詳細」に入れる。
ビルドが止まったときの通知にも同じ文を使い、[ADR 0189](0189-say-what-to-do-next-in-error-messages.md) に従って、コードと英文は末尾の括弧に入れる。

| 理由コード | 許可できないときの理由 | 次の一手 |
| --- | --- | --- |
| `embedding_restricted` | フォントの設定が、この出力への埋め込みか同梱を禁じている | 別の書体に替えるか、使える版を配布元に求める |
| `embedding_no_subsetting` | フォントの設定が、使う文字だけの埋め込みを禁じている | 同上 |
| `embedding_bitmaps_only` | フォントの設定が、輪郭の埋め込みを禁じている | 同上 |
| `embedding_unverified` | 埋め込みの設定を読み取れない | 配布元から入手し直すか、別の書体に替える |
| `license_conflict` | フォントの中のライセンスと、隣の文書のライセンスが食い違う | 配布元で正しい文書を確かめ、置き換える |
| `license_review_required` | 分かったライセンスを、この用途で扱う決まりが無い | 別の書体に替える |
| `font_changed` | フォントのファイルが、確かめたときから変わった | 元のファイルに戻すか、許可を取り消してから登録し直す |
| `font_unavailable`、`invalid_font` | フォントのファイルを読めない | ファイルを入れ直す |
| そのほか | この書体を出力に使えるか確かめられない | 別の書体に替える。詳細を添えて報告できるようにする |

許可の操作を、理由の無い灰色のボタンでは出さない。
許可できないフォントでは、許可のボタンを置かずに理由を書く。

### 6. 古い ktav と組み合わせたとき

`terms` の無いフォントは、古い ktav でも新しい ktav でも、規約の文だけを省いた同じ画面で許可できる。
`nearby_documents` の文書があれば、その文を引用できる。
引用できる文が無ければ、「この文だけでは分からない（ほかの方法で確かめた）」を選び、確かめた先を補足に書く。
`--reviewed-terms` は、ktav が `terms` を返したときだけ渡す。

古い ktav は、規約文を持つフォントを「許可できない」と返す。
本当に許可できないフォントと区別するため、理由コードが `embedded_license_incomplete` か `embedded_license_unverified` で、許可の対象にならず、`terms` も無いときは、ktav が `--reviewed-terms` に対応しているかを調べる。
調べ方は、`ktav license permission add --help` の出力にこのオプションがあるかどうかとし、同じ実行ファイルには一度だけ行う。
対応していなければ、理由を「この Aleph が使っている ktav は、規約を読んで許可する操作に対応していません」とし、次の一手を「Aleph を更新するか、設定の「Golem・shem・ktav・Sofel」で新しい ktav を選んでください」とする。

共同で編集する人が古い ktav で許可のファイルを書き直すと、`reviewed_terms` が消える。
その許可は新しい ktav で「規約が変わった」と判定されるので、読み直しの画面から登録し直す。

### 7. 使う ktav の版

開発と受けいれの確認では、ktav の main のコミット `2027bc7cedebe266221d8a58db5e74b1babf07f0` から作った ktav を使う。
ktav のリリースは待たない。

`tools.versions` の行は、この ADR では変えない。
[ADR 0206](0206-pin-bundled-tools-by-sha256.md) が、リリースの配布物と SHA-256 の照合を求めているためである。
この操作を含む Aleph は、`2027bc7` を含む ktav のリリースに同梱の行を上げてから配布する。
先に配布すると、利用者には項目 6 の案内だけが出て、許可はできない。

### 8. 既存の ADR との関係

- [ADR 0178](0178-check-font-licenses-and-digests-before-output.md)：変えない。出力前の検査、停止、成果物の保持はそのまま使う。
- [ADR 0179](0179-confirm-output-permission-for-one-font-edition.md)：一部を変える。許可の単位、保存先、空の根拠を拒むことは保つ。一件ずつ開く画面、用途のチェックボックス、常に出している SHA-256 とフェイス番号を、この ADR の画面に置き換える。採択するとき、0179 のステータスに `{"part":"許可を追加、確認、取り消す画面と、根拠の入力の形","by":["docs/adr/0365-permit-fonts-after-reading-their-terms.md"]}` を記録する。
- [ADR 0275](0275-accept-fonts-without-a-source-as-output-candidates.md)：変えない。「版を選ぶ…」の中で使う。
- [ADR 0320](0320-accept-fonts-verified-by-project-license-documents.md)：変えない。隣の文書で ktav が認めたフォントは、版も許可も求めずに「使える」と出す。[tett23/ktav ADR 0090](https://github.com/tett23/ktav/blob/main/docs/adr/0090-require-specific-license-documents-and-permit-reviewed-terms.md) で通らなくなった組は、「規約を読めば許可できる」に移る。
- [ADR 0189](0189-say-what-to-do-next-in-error-messages.md)：理由の文の形に従う。

仕様書は、「ビルド」の節の出力フォントの項と、「エラーと警告の文」の表を同じ変更で直す。

## 実装しないこと

- 規約の意味を Aleph やアシスタントが判定すること、規約を要約すること。
- 商用利用できるかを ktav の判定に加えること。問いの文に「配布・販売するために」と入れ、利用者が確かめる。
- 許可できないフォントを、利用者の判断で押し通す操作。
- 許可を別のプロジェクトへ写すこと、更新後のフォントへ引き継ぐこと。
- `nearby_documents` の変更を見つけること。要るなら ktav の ADR で決める。
- 規約をスクロールし終えるまで保存させない仕掛け、待ち時間、続けて出す確認の画面。
- 配布元の規約を Aleph が取りに行くこと。
- ktav のリリースと、`tools.versions` の更新。

## 型とデータ構造

`Review` の用途ごとの項目に、次を加える。

```rust
struct UseReview {
    // 既存の項目は変えない
    state: UseState,
    /// ktav の英文の理由。「詳細」に出す
    detail: Option<String>,
    terms: Option<Terms>,
    nearby_documents: Vec<PathBuf>,
}

enum UseState { TermsChanged, Eligible, Denied, KtavTooOld, EditionMissing, Usable }

/// ktav の JSON の形のまま読み、digest は計算し直さない
struct Terms { digest: String, items: Vec<TermsItem> }

enum TermsItem {
    Embedded { name_id: u16, language_id: u16, text: String },
    Document { path: PathBuf, sha256: String, applied: bool, text: Option<String> },
    Standard { kind: String, sha256: String, text: String },
}
```

保存の入力は、一件から一覧に変える。

```rust
struct PermissionInput {
    // 既存の項目は変えない
    /// 画面に出した terms の digest。terms が無ければ None
    reviewed_terms: Option<String>,
}

fn add_permissions(.., inputs: Vec<PermissionInput>, ..) -> Result<AddOutcome>;

enum AddOutcome {
    Saved,
    /// 保存できた件数と、止まった一件の理由
    Stopped { saved: usize, reason: StopReason },
}
```

`ktav_library::Failure::Refused` には、ktav の誤りの `code` を加える。

## 不変条件

- I1: `--reviewed-terms` に渡す値は、その画面に出した `terms` の `digest` と等しい。`terms` が無いときは、オプションを渡さない。
- I2: 保存するどのフェイスについても、その `terms.items` のすべての項目が、本文か「表示できない」の表示として画面に出ている。
- I3: 「許している」と答えた用途は引用が一つ以上あるとき、「この文だけでは分からない」と答えた用途は補足が空でないときに限って保存できる。未回答の用途と「禁じている」と答えた用途は保存しない。
- I4: 引用は、画面に出した一つの項目の本文に含まれる文字列である。
- I5: 一覧で「使える」と出すのは、同じ入力でビルドのフォントの検査が通る場合に限る。
- I6: 許可できない用途には、許可の操作を出さず、日本語の理由と次の一手を出す。
- I7: `permission_terms_changed` の用途では、許可の記録が残っていても登録し直せる。開いた画面の答え、引用、補足は空である。
- I8: `terms_not_reviewed` を受けたときは、その許可を保存せず、規約を読み直した画面を出す。規約の本文を通知に出さない。
- I9: 一回の保存で Golem の計画を作るのは一回である。
- I10: `terms` を返さない ktav でも、その ktav が許可の対象とするフォントの許可を登録できる。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `terms` の無い、許可の対象のフォント | オプションを付けずに登録する | I1, I10 |
| digest の違う二つの太さを一画面で保存 | それぞれの digest を渡す | I1, I2 |
| 一方の太さだけにある文 | 当てはまる太さを添えて出す | I2 |
| `text` が `null` の Shift_JIS の `LICENSE.txt` | 本文を出す | I2 |
| `text` が `null` で、どの文字コードでも読めない文書 | 「表示できません」と Finder のボタンを出す | I2 |
| 「許している」で引用が 0 件 | 保存できない | I3 |
| 「許している」で引用が 1 件 | 保存できる | I3, I4 |
| 「この文だけでは分からない」で補足が空白だけ | 保存できない | I3 |
| PDF は「許している」、HTML は「禁じている」 | PDF だけを保存する | I3 |
| 引用が 2,000 文字ちょうど、2,001 文字 | 前者は入り、後者は長さを知らせて入れない | I4 |
| ktav は `enabled`、版の選択なし | 「版が決まっていない」と出す | I5 |
| `embedding_restricted` | 理由と次の一手を出し、許可のボタンを出さない | I6 |
| 許可した後にフォントのファイルを替える | 前の許可を取り消す操作を出す | I6 |
| 表に無い理由コード | 「そのほか」の文を出し、コードを詳細に入れる | I6 |
| 許可した後に `LICENSE.txt` を足す | 読み直しの画面を開け、入力は空 | I7 |
| 表示してから保存するまでに規約が変わる | 保存せず、読み直した画面を出す | I8 |
| 四つの太さを一度に保存 | Golem の計画は一回 | I9 |
| 三件のうち二件目を ktav が断る | 一件目を残し、二件目と三件目が残ったと示す | I8, I9 |
| rc7 と、規約文を持つフォント | ktav が古いことを示す | I6, I10 |

## 受けいれ条件

macOS の Aleph に `2027bc7` から作った ktav を設定し、手で確かめる。

- A1: 規約文を持つフォントと Shift_JIS の `利用規約.txt` を置いたプロジェクトで、CLI と設定ファイルに触れずに、ビルドの停止から許可、PDF の書き出しまで終えられる。
- A2: A1 の後で `LICENSE.txt` を足すとビルドが止まり、前の PDF が残る。読み直して登録すると、また書き出せる。
- A3: 許可を取り消すと、次のビルドが止まる。
- A4: 埋め込みを禁じたフォントで、理由と次の一手が日本語で出て、許可のボタンが出ない。
- A5: 同じ操作を、マウスを使わずに終えられる。
- A6: ktav を rc7 に替えると、規約文を持つフォントで ktav が古いことを示し、URL だけを持つフォントはこれまでどおり許可できる。

## テスト設計

- 画面の部品（`app/fontpermission.test.ts`）で、項目の並べ替えと重複のまとめ、三択ごとの保存の可否、引用の出所と長さ、読み直しで入力が空になることを確かめる（I2、I3、I4、I7）。
- 理由コードの表は、ktav の `src/purpose.rs` と `src/project_license.rs` が返すコードの一覧を固定データにし、どのコードにも理由と次の一手があることを確かめる（I6）。
- Rust（`src-tauri/src/font_output/tests.rs`）では、ktav を差し替えて引数を記録する。digest の渡し方、`terms` の無い場合、途中で断られた場合、Golem の起動の回数を確かめる（I1、I8、I9、I10）。
- 一覧の状態は、同じ ktav の答えを一覧とビルドの検査の両方に渡し、結果が一致することを、理由コードと版の選択の組をすべて並べて確かめる（I5）。
- 文字コードの判定は、BOM の有無、UTF-8、UTF-16、Shift_JIS、どれでもないバイト列、空のファイルで確かめる（I2）。
- A1 から A6 は手で確かめ、結果を PR に書く。

## トレードオフ

文を引用する手間が、チェックを一つ付けるだけの画面より増える。
代わりに、許可の根拠になった文が残り、後から共同編集者や権利者に説明できる。

引用を求めても、利用者が関係の無い文を選べば保存できる。
Aleph は規約の意味を判定しないので、これは防げない。
保存を止める力より、許している文を探す動作と、後から読み返せる記録を取った。

`利用規約.txt` が書き換わっても、許可は止まらない。
ktav がこの文書を判定に使わないためである。
フォントを更新すればファイルの SHA-256 が変わって許可が切れるので、影響は、フォントを替えずに規約の文書だけを差し替えた場合に限られる。

ktav のリリースまでは、配布した Aleph でこの操作を使えない。

## 参考文献

- [ADR 0178](0178-check-font-licenses-and-digests-before-output.md)、[ADR 0179](0179-confirm-output-permission-for-one-font-edition.md)、[ADR 0189](0189-say-what-to-do-next-in-error-messages.md)、[ADR 0206](0206-pin-bundled-tools-by-sha256.md)、[ADR 0275](0275-accept-fonts-without-a-source-as-output-candidates.md)、[ADR 0320](0320-accept-fonts-verified-by-project-license-documents.md)
- [tett23/ktav ADR 0090](https://github.com/tett23/ktav/blob/main/docs/adr/0090-require-specific-license-documents-and-permit-reviewed-terms.md)
- [tett23/ktav PR #121](https://github.com/tett23/ktav/pull/121)
