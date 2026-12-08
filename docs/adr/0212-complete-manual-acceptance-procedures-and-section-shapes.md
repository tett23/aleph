# ADR 0212: 手の受けいれ条件の手順と ADR の節の形を補い、確かめ残しを終える

Status: accepted-pending

## 文脈

Aleph の ADR は、手で確かめる受けいれ条件ごとに、テスト設計に番号を付けた確かめの手順を書く決まりである。
ADR の節は、テンプレートの順に「不変条件」「受けいれ条件」「テスト設計」を分けて置き、不変条件の節は境界の入力の表で終える。

2026-12-08 の ADR 違反の監査 ([docs/audits/2026-12-08-conformance-audit.md](../audits/2026-12-08-conformance-audit.md)) は、この形を欠く ADR と、手の確かめを終えないまま実装済みの状態にした ADR を挙げた。

- 指摘 5: [ADR 0154](0154-manage-shared-fonts-with-ktav.md) A2、0155 A1、A2、0161 A1、A2、0162 A1、0172 A1 は、テスト設計に番号の付いた手順が無い。
- 指摘 12: [ADR 0161](0161-refine-shared-library-layout.md)、[0162](0162-preview-fonts-from-the-catalog.md)、[0163](0163-copy-tree-assets-to-the-shared-library.md)、[0168](0168-import-font-batches-and-zip.md) は、「受けいれ条件」と「テスト設計」を一つの節にしている。[ADR 0125](0125-preview-project-fonts.md) の不変条件の節には、境界の表が無い。
- 指摘 1: [ADR 0081](0081-assistant-with-local-llm-and-connectors.md) A2、A4、A5、0089 A1、0109 A1 から A7、0173 A1、A2 は、手の確かめが残っているのに `accepted` か `superseded` である。

コミットした ADR の本文は変えられないので、手順と表はこの ADR に書き、元の ADR のステータスに補足として記録する。
確かめ残しは、確かめて記録を残すほかに直す道が無い。
`accepted` から `accepted-pending` へ戻す遷移は、adr-guard の決まりに無いためである。

## 調査した事項

確かめたのは、コミット [626bca1](https://github.com/tett23/aleph/tree/626bca1) である。

- [ADR 0154](0154-manage-shared-fonts-with-ktav.md) のテスト設計は「一時の共有ライブラリと rc1 を使って、検索、追加、取り込み、保存先、ライセンス文書、失敗時の表示を確認する。…」の一段落で、A の番号を持たない ([docs/adr/0154-manage-shared-fonts-with-ktav.md:44](https://github.com/tett23/aleph/blob/626bca1/docs/adr/0154-manage-shared-fonts-with-ktav.md#L44))。
- [ADR 0155](0155-compose-fonts-from-the-library.md) のテスト設計は「…一時領域と rc1 で生成し、フォント、出典情報、ライセンス文書を照合する。」で、A の番号を持たない ([docs/adr/0155-compose-fonts-from-the-library.md:40](https://github.com/tett23/aleph/blob/626bca1/docs/adr/0155-compose-fonts-from-the-library.md#L40))。
- [ADR 0161](0161-refine-shared-library-layout.md) と [ADR 0162](0162-preview-fonts-from-the-catalog.md) は、節「受けいれ条件とテスト設計」に A の行と一段落の確かめを置く ([docs/adr/0161-refine-shared-library-layout.md:27-32](https://github.com/tett23/aleph/blob/626bca1/docs/adr/0161-refine-shared-library-layout.md#L27-L32)、[docs/adr/0162-preview-fonts-from-the-catalog.md:23-27](https://github.com/tett23/aleph/blob/626bca1/docs/adr/0162-preview-fonts-from-the-catalog.md#L23-L27))。
  [ADR 0163](0163-copy-tree-assets-to-the-shared-library.md) と [ADR 0168](0168-import-font-batches-and-zip.md) も同じ形の節を持つ (監査の指摘 12)。
- [ADR 0172](0172-report-library-import-failures-in-a-toast.md) のテスト設計は「タブと独立ウィンドウの両方で取り込みを失敗させ、操作したウィンドウに通知が出ることを確かめる。」で、A の番号を持たない ([docs/adr/0172-report-library-import-failures-in-a-toast.md:41-42](https://github.com/tett23/aleph/blob/626bca1/docs/adr/0172-report-library-import-failures-in-a-toast.md#L41-L42))。
- [ADR 0125](0125-preview-project-fonts.md) の不変条件は I1 から I4 で、表が無いまま「受けいれ条件」の節が続く ([docs/adr/0125-preview-project-fonts.md:65-72](https://github.com/tett23/aleph/blob/626bca1/docs/adr/0125-preview-project-fonts.md#L65-L72))。
- `docs/roadmap.md` の「手で確かめる項目」に、[ADR 0081](0081-assistant-with-local-llm-and-connectors.md) A2、A4、A5 (`:49`)、[ADR 0089](0089-revoke-connector-approval.md) A1 (`:50`)、[ADR 0109](0109-cut-and-paste-in-the-tree.md) A1 から A7 (`:62`)、[ADR 0173](0173-trash-shared-assets-from-the-library.md) A1、A2 (`:65`) が残る。
  [ADR 0081](0081-assistant-with-local-llm-and-connectors.md) と 0109 は `superseded`、0089 と 0173 は `accepted` である。
- [docs/roadmap.md:5](https://github.com/tett23/aleph/blob/626bca1/docs/roadmap.md#L5) は、確かめた結果をプルリクエストか `docs/audits/` に書いたら項目を消すと定める。

## 実装すること

### 手の受けいれ条件の手順

次の手順を、元の ADR のテスト設計に足す手順として決める。
どれも、macOS の Tauri のデバッグ版と、使い捨ての共有ライブラリで行う。
共有ライブラリは、設定の「共有ライブラリ」で一時のフォルダを選んで作り、終えたら設定を元に戻す。

[ADR 0154](0154-manage-shared-fonts-with-ktav.md) A2:

1. 共有ライブラリの外の一時のフォルダに、フォントのファイルを一つ置き、SHA-256 を控える。
2. ライブラリのフォントの取り込みの欄に、そのファイルを Finder からドロップする。
3. 取り込みの一覧にそのフォントが出ること、元のファイルが同じ場所に残り、SHA-256 が変わらないことを確かめる ([ADR 0154](0154-manage-shared-fonts-with-ktav.md) A2)。

[ADR 0155](0155-compose-fonts-from-the-library.md) A1、A2:

1. 共有ライブラリに、ktav の rc1 で使えるフォントを六つ取り込む。
2. ライブラリの合成フォームで、六つの役にそれぞれ書体を選び、作成を押す。
3. 合成が誤りなく終わることを確かめる ([ADR 0155](0155-compose-fonts-from-the-library.md) A1)。
4. 生成したフォントが共有ライブラリのフォントの一覧に出ることを確かめる ([ADR 0155](0155-compose-fonts-from-the-library.md) A2)。
5. 生成したフォントの出典の情報とライセンスの文書が、生成物と同じ場所にあることを確かめる ([ADR 0155](0155-compose-fonts-from-the-library.md) A1)。

[ADR 0161](0161-refine-shared-library-layout.md) A1、A2:

1. 共有ライブラリに、一覧が画面に収まらない数のアセットを入れ、ライブラリを開く。
2. 一覧をスクロールしないまま、ヘッダーから共有ライブラリのフォルダを選べることと、ドロップの先が画面に見えることを確かめる ([ADR 0161](0161-refine-shared-library-layout.md) A1)。
3. ウィンドウの幅を、最小、中ほど、画面の幅の三つにし、それぞれで合成フォームの入力と作成のボタンを使えることを確かめる ([ADR 0161](0161-refine-shared-library-layout.md) A2)。

[ADR 0162](0162-preview-fonts-from-the-catalog.md) A1:

1. フォントのカタログで Andika を探し、詳細を開いて取得する。
2. 例文を書き換え、見本がその例文で描き直されることを確かめる ([ADR 0162](0162-preview-fonts-from-the-catalog.md) A1)。

[ADR 0172](0172-report-library-import-failures-in-a-toast.md) A1:

1. ライブラリをタブで開き、壊れたフォントのファイルを取り込んで失敗させる。タブのウィンドウに失敗の通知が出ることを確かめる ([ADR 0172](0172-report-library-import-failures-in-a-toast.md) A1)。
2. ライブラリを独立ウィンドウで開き、同じく失敗させる。独立ウィンドウに失敗の通知が出ることを確かめる ([ADR 0172](0172-report-library-import-failures-in-a-toast.md) A1)。

### 節の形の読み替え

[ADR 0161](0161-refine-shared-library-layout.md)、[0162](0162-preview-fonts-from-the-catalog.md)、[0163](0163-copy-tree-assets-to-the-shared-library.md)、[0168](0168-import-font-batches-and-zip.md) の節「受けいれ条件とテスト設計」は、A の番号の行を受けいれ条件、そのほかの段落をテスト設計として読む。
本文は書き換えない。

### [ADR 0125](0125-preview-project-fonts.md) の境界の表

[ADR 0125](0125-preview-project-fonts.md) の不変条件の節の終わりに置く表として、次を決める。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| フォントの無いプロジェクト | 一覧は空 | I1 |
| プロジェクトの外を指すシンボリックリンクの先のフォント | 一覧に載らない | I1 |
| プロジェクトの中を指すシンボリックリンクを経由したフォント | リンクを経由したパスでは載らない | I1 |
| 別のディレクトリにある同じ名前の二つのフォント | 二つとも、それぞれのパスで載る | I1 |
| 壊れたフォントのファイル | その行は失敗を示し、代わりのフォントで描いた見本を出さない | I3 |

表は I1 と I3 だけを扱う。
[ADR 0125](0125-preview-project-fonts.md) の I2 と I4 は、[ADR 0127](0127-font-specimen-editor-tabs.md) が置き換えた二つの部分 (見本文の反映先とプロジェクト切り替え時の初期化、描画先と読み込み時期) の性質なので、効力のある不変条件に数えない ([ADR 0210](0210-test-every-remaining-invariant.md) と同じ読み方)。

### 確かめ残しを終える

[ADR 0081](0081-assistant-with-local-llm-and-connectors.md) A2、A4、A5、[ADR 0089](0089-revoke-connector-approval.md) A1、[ADR 0109](0109-cut-and-paste-in-the-tree.md) A1 から A7、[ADR 0173](0173-trash-shared-assets-from-the-library.md) A1、A2 を、それぞれの ADR のテスト設計と `docs/roadmap.md` の項目の手順で確かめる。
上の「手の受けいれ条件の手順」の五つの ADR も、同じく確かめる。
[ADR 0109](0109-cut-and-paste-in-the-tree.md) A3、A4、A7 はペーストボードを書き換えるので、メンテナーの許しを得てから行う。
[ADR 0081](0081-assistant-with-local-llm-and-connectors.md) A2、A4 は、ネットワークを切った Mac で行う。
[ADR 0081](0081-assistant-with-local-llm-and-connectors.md) A2 は「アシスタントを使ったことの無い Mac」を求めるので、アシスタントのモデルとキャッシュを持たない、使い捨てのアプリのデータのディレクトリで起動して行う。

確かめた結果は、`docs/audits/<日付>-adr-<NNNN>-…-manual-checks.md` (`<NNNN>` は確かめた ADR の番号を `-` でつないだもの) に、ADR と番号ごとに書く。
書いた変更で、`docs/roadmap.md` の該当の項目を消す。
確かめて合わなかった条件は、その結果を記録に書き、直す ADR を別に作る。

### これからの決まり

手で確かめる受けいれ条件を持つ ADR は、すべての手の確かめの結果を記録するまで `accepted-pending` のままにし、記録を書く変更で `accepted` にする。
この決まりを CONTRIBUTING.md の ADR の節に書き、同じコミットで CONTRIBUTING.ja.md も訳し直す。

### 元の ADR の扱い

この ADR を採択するとき、次の ADR のステータスに補足を足す。

| ADR | 足す変更 |
| --- | --- |
| 0154、0155、0172 | `{"part":"テスト設計","by":["docs/adr/0212-complete-manual-acceptance-procedures-and-section-shapes.md"],"kind":"supplement"}` |
| 0161、0162 | `{"part":"受けいれ条件とテスト設計","by":["docs/adr/0212-…"],"kind":"supplement"}` |
| 0163、0168 | `{"part":"受けいれ条件とテスト設計","by":["docs/adr/0212-…"],"kind":"supplement"}` |
| 0125 | `{"part":"不変条件","by":["docs/adr/0212-…"],"kind":"supplement"}` |

`accepted` の ADR は `superseded [...]` に、`superseded` の ADR は配列に一つ足す。
`docs/adr/0212-…` は、この ADR のファイルのパスを略さずに書く。

## 実装しないこと

- [ADR 0081](0081-assistant-with-local-llm-and-connectors.md)、[0089](0089-revoke-connector-approval.md)、[0109](0109-cut-and-paste-in-the-tree.md)、[0173](0173-trash-shared-assets-from-the-library.md) のステータスを `accepted-pending` に戻すこと。
  adr-guard の決まりに、その遷移が無い。
- [ADR 0161](0161-refine-shared-library-layout.md) から 0168 の本文の節を分け直すこと。
  コミットした本文は変えない。
- 確かめに合わなかった条件を、この ADR で直すこと。

## 不変条件

なし。
この ADR は、手の確かめの手順と記録のしかた、ADR の読み替えを決めるもので、どの入力でも成り立つ性質を持たない。
境界の表は、[ADR 0125](0125-preview-project-fonts.md) のために上に書いた。

## 受けいれ条件

- A1: `docs/audits/` に、[ADR 0081](0081-assistant-with-local-llm-and-connectors.md) A2、A4、A5、[ADR 0089](0089-revoke-connector-approval.md) A1、[ADR 0109](0109-cut-and-paste-in-the-tree.md) A1 から A7、[ADR 0173](0173-trash-shared-assets-from-the-library.md) A1、A2、[ADR 0154](0154-manage-shared-fonts-with-ktav.md) A2、[ADR 0155](0155-compose-fonts-from-the-library.md) A1、A2、[ADR 0161](0161-refine-shared-library-layout.md) A1、A2、[ADR 0162](0162-preview-fonts-from-the-catalog.md) A1、[ADR 0172](0172-report-library-import-failures-in-a-toast.md) A1 の確かめの結果が、番号ごとに記録されている。
- A2: `docs/roadmap.md` の「手で確かめる項目」に、A1 で記録した番号の項目が残っていない。
- A3: 上の表の ADR のステータスに、この ADR を指す補足がある。

## テスト設計

A1 から A3 は手で確かめる。

1. `docs/audits/` の記録を開き、A1 の番号がすべて、結果とともに書かれていることを確かめる (A1)。
2. `rg -n "ADR 0081|ADR 0089|ADR 0109|ADR 0173|ADR 0154|ADR 0155|ADR 0161|ADR 0162|ADR 0172" docs/roadmap.md` を動かし、「手で確かめる項目」の節に該当の項目が出ないことを確かめる (A2)。
3. 上の表の ADR ごとに `adr-guard trace docs/adr/<その ADR のファイル>` を動かし、どの出力にもこの ADR のパスが出ることを確かめる (A3)。

## トレードオフ

- 手順を元の ADR から離れた場所に書くので、読み手は二つの ADR を読む。
  `adr-guard trace` で補足をたどれるので、見落としは減らせる。
- 確かめ残しを終えるには、メンテナーの手で数時間かかる。
  [ADR 0109](0109-cut-and-paste-in-the-tree.md) のペーストボードと [ADR 0081](0081-assistant-with-local-llm-and-connectors.md) のネットワークの切断は、メンテナーの許しと手元の Mac が要る。

## 参考文献

- [docs/audits/2026-12-08-conformance-audit.md](../audits/2026-12-08-conformance-audit.md)
- [ADR 0081: 下部パネルに、ローカル LLM で動くアシスタントを置く](0081-assistant-with-local-llm-and-connectors.md)
- [ADR 0089: Claude Code と Codex の承認を、設定から取り消す](0089-revoke-connector-approval.md)
- [ADR 0109: ファイルツリーの右クリックのメニューで切り取りと貼り付けをする](0109-cut-and-paste-in-the-tree.md)
- [ADR 0125: プロジェクト内のフォントを見本パネルで比べる](0125-preview-project-fonts.md)
- [ADR 0127: フォント見本をエディタ領域のタブに表示する](0127-font-specimen-editor-tabs.md)
- [ADR 0173: ライブラリの右クリックからアセットをゴミ箱に移す](0173-trash-shared-assets-from-the-library.md)
