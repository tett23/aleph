# ADR 0213: ロードマップ、仕様書、予算の一覧の食い違いを直す

Status: accepted-pending

## 文脈

Aleph の文書は、役ごとに置き場所が決まっている。
ロードマップ (`docs/roadmap.md`) はまだ無いものだけを書き、採択したら項目を消して仕様書に移す。
仕様書 (`docs/specifications.md`) は今の振る舞いを書き、ADR を示すときはリンクを付ける。
予算の一覧 (`docs/budgets.md`) は、予算を決めた ADR を `ADR NNNN A1` のように番号つきで示す。

2026-12-08 の ADR 違反の監査 ([docs/audits/2026-12-08-conformance-audit.md](../audits/2026-12-08-conformance-audit.md)) は、この三つの文書に一つずつ食い違いを見つけた (指摘 13、14、15)。
どれも振る舞いは変えず、文書を ADR と今の実装に合わせれば直る。
予算の一覧は ADR と同じ変更でしか変えない決まりなので、三つをこの ADR にまとめる。

## 調査した事項

確かめたのは、コミット [626bca1](https://github.com/tett23/aleph/tree/626bca1) である。

- [docs/roadmap.md:21-33](https://github.com/tett23/aleph/blob/626bca1/docs/roadmap.md#L21-L33) に、節「⌘R とメニューからの画面の再読み込み」がある。
  節は「決めることは、次のとおりである。」の後に、メニューの置き場所など四つの未決の事柄を並べる。
- [ADR 0135](0135-reload-the-main-window.md) は `accepted` で、四つの事柄を決めた。
  仕様書は、「ウインドウ」のメニューの「画面を再読み込み」と、開発版の ⌘R を今の振る舞いとして書く ([docs/specifications.md:211-212](https://github.com/tett23/aleph/blob/626bca1/docs/specifications.md#L211-L212))。
- [docs/roadmap.md:4](https://github.com/tett23/aleph/blob/626bca1/docs/roadmap.md#L4) は、採択したら項目をロードマップから消すと定める。
- 次の節「右クリックでネイティブのメニューを出さない」の未決の事柄の一つは、「上の「⌘R とメニューからの画面の再読み込み」とあわせて決める。」と、消す節を指す ([docs/roadmap.md:43](https://github.com/tett23/aleph/blob/626bca1/docs/roadmap.md#L43))。
- 仕様書のコンテキストメニューの記述は、「選択内で開くと、選択範囲全体を LSP に渡す。」と書き、ADR へのリンクを付けていない ([docs/specifications.md:243](https://github.com/tett23/aleph/blob/626bca1/docs/specifications.md#L243))。
- 仕様書に [ADR 0131](0131-use-group-ruby-for-multi-character-selection.md) へのリンクは無い (`rg -n 0131 docs/specifications.md` は 0 件)。
  [ADR 0131](0131-use-group-ruby-for-multi-character-selection.md) は `accepted` で、右クリックのルビは選択の全体を一つの `range` で Golem LSP に渡し、ツールバーのルビは選んだ文字の全体を一つの親文字にすると決めた ([docs/adr/0131-use-group-ruby-for-multi-character-selection.md:48-50](https://github.com/tett23/aleph/blob/626bca1/docs/adr/0131-use-group-ruby-for-multi-character-selection.md#L48-L50))。
- 仕様書の書式のツールバーのルビの項は、「ルビは、選んだ語を `[ruby 読み: 語]` で包んで…」と書く ([docs/specifications.md:715](https://github.com/tett23/aleph/blob/626bca1/docs/specifications.md#L715))。
- [docs/budgets.md:9-11](https://github.com/tett23/aleph/blob/626bca1/docs/budgets.md#L9-L11) の三つの行の「ADR」の列は、`[ADR 0081](…) A7、[ADR 0086](…)` で、[ADR 0086](0086-qwen3-5-4b-as-provisional-default-model.md) に番号が無い。
- 三つの予算の値は、[ADR 0086](0086-qwen3-5-4b-as-provisional-default-model.md) の「予算」の節の表にある ([docs/adr/0086-qwen3-5-4b-as-provisional-default-model.md:113-117](https://github.com/tett23/aleph/blob/626bca1/docs/adr/0086-qwen3-5-4b-as-provisional-default-model.md#L113-L117))。
  同じ ADR の I5 は、`docs/budgets.md` の三つの値がこの表の値に等しいと定める (`:147`)。
  [ADR 0086](0086-qwen3-5-4b-as-provisional-default-model.md) の置き換えは「利用時のコンテキスト長と資料上限」だけで (`:3`)、予算の節は置き換えられていない。

## 実装すること

- `docs/roadmap.md` から、節「⌘R とメニューからの画面の再読み込み」を消す。
- [docs/roadmap.md:43](https://github.com/tett23/aleph/blob/626bca1/docs/roadmap.md#L43) の未決の事柄から、「上の「⌘R とメニューからの画面の再読み込み」とあわせて決める。」の文を消す。
  画面の再読み込みは [ADR 0135](0135-reload-the-main-window.md) で決まったので、あわせて決める相手が無い。
- 仕様書の書式のツールバーのルビの項に、二字以上を選んだときも選んだ全体を一つの親文字にすることを書き、[ADR 0131](0131-use-group-ruby-for-multi-character-selection.md) へのリンクを付ける。
- 仕様書の [docs/specifications.md:243](https://github.com/tett23/aleph/blob/626bca1/docs/specifications.md#L243) の「選択内で開くと、選択範囲全体を LSP に渡す。」に、ルビのコードアクションも選択の全体を一つの `range` で頼むことを書き足し、[ADR 0131](0131-use-group-ruby-for-multi-character-selection.md) へのリンクを付ける。
- `docs/budgets.md` の三つの行の「ADR」の列を、`[ADR 0081](…) A7、[ADR 0086](…) I5` にする。

## 実装しないこと

- 予算の値を変えること。
- [ADR 0135](0135-reload-the-main-window.md) と [ADR 0131](0131-use-group-ruby-for-multi-character-selection.md) の振る舞いを変えること。
- ロードマップと仕様書の、監査が挙げていない食い違いを洗い直すこと。

## 不変条件

なし。
この ADR は三つの文書の記述を直すもので、どの入力でも成り立つ性質を持たない。

## 受けいれ条件

- A1: `docs/roadmap.md` に「⌘R」の節が無く、消した節を指す文も無い。
- A2: `docs/specifications.md` に、[ADR 0131](0131-use-group-ruby-for-multi-character-selection.md) へのリンクがある。
- A3: `docs/budgets.md` の「ADR」の列のどの ADR にも、`A` か `I` の番号が付いている。

## テスト設計

A1 から A3 は、変更の後に次のコマンドで確かめる。

1. `rg -n "^## ⌘R" docs/roadmap.md` と `rg -n "⌘R とメニューからの画面の再読み込み" docs/roadmap.md` が、どちらも 0 件であることを確かめる (A1)。
2. `rg -n "adr/0131-" docs/specifications.md` が 1 件以上であることを確かめる (A2)。
3. `rg -n "\[ADR [0-9]{4}\]\([^)]*\)(、|$| \|)" docs/budgets.md` が 0 件であることを確かめる (A3)。

## トレードオフ

- 三つの小さな直しを一つの ADR にまとめるので、ADR の題が中身を一つに絞らない。
  予算の一覧の直しだけが ADR を要し、ほかの二つは同じ監査の指摘なので、分けるより一度に直す方が手間が少ない。

## 参考文献

- [docs/audits/2026-12-08-conformance-audit.md](../audits/2026-12-08-conformance-audit.md)
- [ADR 0086: Qwen3.5-4B を、アシスタントの仮の既定のモデルにする](0086-qwen3-5-4b-as-provisional-default-model.md)
- [ADR 0131: 二字以上を選んで付けるルビを一つのグループルビにする](0131-use-group-ruby-for-multi-character-selection.md)
- [ADR 0135: メインウィンドウの画面を再読み込みする](0135-reload-the-main-window.md)
