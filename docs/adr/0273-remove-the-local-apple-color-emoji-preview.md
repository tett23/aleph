# ADR 0273: 合成の画面から Apple Color Emoji の見本を外す

Status: accepted-pending

## 文脈

[ADR 0268](0268-preview-local-emoji-separately-from-composition.md) は、合成フォントの画面に「この Mac でプレビュー」を置き、Apple Color Emoji の見本を描くと決めた。
同じ ADR は、見本と合成の候補を分け、Apple Color Emoji を合成の候補にしないとも決めた。
見本の表示は合成レシピを変えないので、Apple Color Emoji が合成フォントに入ることはない。

メンテナーは 2026-12-14 に、この見本も外すと決めた。
Apple Color Emoji はライセンスにより合成に使えず、印刷にも使えない。
合成フォントを作る画面に、合成にも印刷にも使えない書体の見本を出すと、その書体を使えると利用者が受け取るおそれがある。
[ADR 0270](0270-isolate-the-font-library-acceptance-fixture.md) の受けいれ条件 A1 も、検証画面で Apple Color Emoji の見本を描くことを求めているので、あわせて改める。

## 調査した事項

コミット `89248fbcff198c9ed50fcb91a955d17c05fc4353` の main で、見本に関わる箇所を確かめた。

- 合成の画面は、単色書体の行の後に「この Mac でプレビュー」の `details` を置き、`searchEmojiPreview` と `renderEmojiPreview` を受け取る（[library-ktav-compose.ts](https://github.com/tett23/aleph/blob/89248fbcff198c9ed50fcb91a955d17c05fc4353/app/library-ktav-compose.ts#L125-L166)、[library-ktav-emoji-preview.ts](https://github.com/tett23/aleph/blob/89248fbcff198c9ed50fcb91a955d17c05fc4353/app/library-ktav-emoji-preview.ts)）。
- `library_ktav_emoji_search` は、`LocalPreview` を受けると、システムの書体から `Apple Color Emoji` を検索する（[lib.rs](https://github.com/tett23/aleph/blob/89248fbcff198c9ed50fcb91a955d17c05fc4353/src-tauri/src/lib.rs#L723-L750)）。
- `library_ktav_emoji_render` は、ktav の `font render --backend core-text` で一時ファイルに PNG を書き、その内容を返す（[ktav_compose.rs](https://github.com/tett23/aleph/blob/89248fbcff198c9ed50fcb91a955d17c05fc4353/src-tauri/src/ktav_compose.rs#L357-L390)）。
- `emoji_candidates` は、合成の候補と、`local_preview_backend` が `core-text` の見本の候補の二つを返す（[ktav_compose.rs](https://github.com/tett23/aleph/blob/89248fbcff198c9ed50fcb91a955d17c05fc4353/src-tauri/src/ktav_compose.rs#L284-L295)）。
- フォント検証の画面も、`local-preview` の検索と `render` を親に中継する（[font-acceptance-panel.ts](https://github.com/tett23/aleph/blob/89248fbcff198c9ed50fcb91a955d17c05fc4353/app/fixtures/font-acceptance-panel.ts#L50-L55)、[font-acceptance-protocol.ts](https://github.com/tett23/aleph/blob/89248fbcff198c9ed50fcb91a955d17c05fc4353/app/fixtures/font-acceptance-protocol.ts)）。
- 仕様書は、「この Mac でプレビュー」の振る舞いを一段落で書いている（[specifications.md](https://github.com/tett23/aleph/blob/89248fbcff198c9ed50fcb91a955d17c05fc4353/docs/specifications.md#L1418)）。

## 実装すること

合成の画面から「この Mac でプレビュー」を取り除く。
`library-ktav-emoji-preview.ts` と、その CSS の規則と、合成の画面が受け取る `searchEmojiPreview` と `renderEmojiPreview` を消す。

バックエンドから見本の経路を取り除く。
`library_ktav_emoji_search` の `LocalPreview` と、`library_ktav_emoji_render` のコマンドと、`render_emoji_preview` を消す。
`emoji_candidates` は合成の候補だけを返す形にし、ktav の `local_preview_backend` を読まない。

フォント検証の画面からも、`local-preview` の検索と `render` の中継を消す。
検証画面は、単色の絵文字書体の選択と字形の閲覧だけを中継する。

仕様書から「この Mac でプレビュー」の段落を消す。
「絵文字」の段落は、[ADR 0268](0268-preview-local-emoji-separately-from-composition.md) と併せてこの ADR へリンクする。

実装を終えたら、[ADR 0268](0268-preview-local-emoji-separately-from-composition.md) のステータスを、見本の部分をこの ADR で置き換えた `superseded` にする。
[ADR 0270](0270-isolate-the-font-library-acceptance-fixture.md) のステータスも、A1 の Apple Color Emoji の見本の部分をこの ADR で置き換えた `superseded` にする。

## 実装しないこと

単色の絵文字書体を合成する条件と、合成の事前検査は変えない。
[ADR 0268](0268-preview-local-emoji-separately-from-composition.md) の I2 と、合成用の候補の判定はそのまま残す。

ktav の Core Text の描画（[tett23/ktav ADR 0057](https://github.com/tett23/ktav/blob/fcb9f5e6d52a2925144058ba17d1b3bdb4a52d56/docs/adr/0057-preview-apple-color-emoji-on-macos.md)）は ktav の機能であり、ここでは扱わない。
Aleph はその機能を呼ばなくなるだけである。

ほかのカラー絵文字書体の見本を代わりに置くことも扱わない。

## 不変条件

- I1: 合成の画面は、カラー絵文字の書体の見本を表示する部品を持たない。
- I2: Aleph のバックエンドは、ktav に `font render --backend core-text` を渡すコマンドを持たない。
- I3: 絵文字の検索は、合成の候補の条件を満たす書体だけを返し、`local_preview_backend` の値によって結果を変えない。
- I4: フォント検証の画面が親に中継できる操作に、カラー絵文字の見本の検索と描画は含まれない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 合成の画面を開く | 単色書体の行はあり、「この Mac でプレビュー」は無い | I1 |
| 登録した Tauri のコマンドの一覧 | `library_ktav_emoji_render` が無い | I2 |
| `local_preview_backend` が `core-text` で、カラーのグリフを持つ書体 | 候補に出ない | I3 |
| `local_preview_backend` が `core-text` で、ほかは合成の条件を満たす単色の書体 | 候補に出る | I3 |
| 検証画面から `local-preview` の検索か `render` を送る | 親が拒む | I4 |

## 受けいれ条件

- A1: macOS で合成の画面を開き、「この Mac でプレビュー」が無く、単色の絵文字書体を合成用に選べる。
- A2: macOS のフォント検証の画面で、単色の絵文字書体を選び、そのレシピで絵文字を含む合成フォントを書き出せる。

## テスト設計

`adr0268_i2_i3_keeps_color_preview_out_of_composition` を、合成の候補だけを確かめる `adr0273_i3_ignores_the_local_preview_backend` に置き換える。
入力は、上の表の二行と、今のテストのカラー、写像なし、拒否の書体である。

合成の画面の TypeScript のテスト `ADR 0273 I1` で、描いた画面に `[data-emoji-preview]` が無く、単色書体の行があることを確かめる。
フォント検証の画面のテスト `ADR 0273 I4` で、`local-preview` の検索と `render` を送ると親が拒むことを確かめる。
I2 は、Node のテスト `ADR 0273 I2` で `src-tauri/src` の Rust のソースを読み、`library_ktav_emoji_render` と `core-text` の文字列が無いことを確かめる。

A1 と A2 は、macOS の実機で手で確かめ、結果を PR に記録する。

## トレードオフ

合成の画面で、この Mac のカラー絵文字の見え方を確かめる手段がなくなる。
合成にも印刷にも使えない書体の見本を出さないことを、その手段より優先する。

見本の経路を消すので、Aleph のコードと IPC のコマンドが減る。

## 参考文献

- [ADR 0268](0268-preview-local-emoji-separately-from-composition.md)
- [ADR 0270](0270-isolate-the-font-library-acceptance-fixture.md)
- [tett23/ktav ADR 0057](https://github.com/tett23/ktav/blob/fcb9f5e6d52a2925144058ba17d1b3bdb4a52d56/docs/adr/0057-preview-apple-color-emoji-on-macos.md)
