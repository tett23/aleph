# ADR 0272: README に仕様書の内容を書かない

Status: accepted

## 文脈

`ed06512` の README.md は 314 行あり、そのうち Overview の節の約 210 行が、ファイルツリー、ライブラリ、プレビュー、エディタ、アシスタント、Git など、画面の各部の振る舞いを書いていた。
Status の節も、実装した機能の一覧とプラグインの API を書いていた。
これらは [docs/specifications.md](../specifications.md) と重なる。
README.ja.md は README.md の機械翻訳なので、同じ内容がさらにもう一か所にある。

重なりが増え続けるのは、手順がそう求めているからである。
CONTRIBUTING.md の「How a change is made」の 5 は、同じプルリクエストで docs/specifications.md と README を更新すると定めている。
そのため、振る舞いを変える ADR を実装するたびに、同じ振る舞いが仕様書と README と README.ja.md の三か所に書かれる。
片方だけを直せば食い違い、どちらが正しいかを README から判断できない。

メンテナーは 2026-12-13 に、README に仕様書が書く内容を書かないと決めた。

## 実装すること

1. README.md と README.ja.md に書くものを、次の四つに限る。
   - Aleph が何かの短い説明と、仕様書、ADR、用語集への案内。
   - 開発の段階と、まず対象にする環境（Apple Silicon の macOS）と、実験的な機能であることの注意。
   - 動かし方（必要なもの、`npx tauri dev`、同梱の道具を入れたビルド）。
   - 開発の手順（CI が走らせる検査、Git のフック、手で走らせる受けいれ試験）。
2. 扱う形式、画面の各部の振る舞い、操作、設定、エラーと警告の文は、docs/specifications.md にだけ書く。
   README は仕様書へリンクする。
3. CONTRIBUTING.md の「How a change is made」の 5 を、次の形に直す。
   同じプルリクエストで docs/specifications.md を更新する。
   README は、1 の範囲（説明、段階、動かし方、開発の手順）が変わったときに更新する。
   README は仕様書の内容を書かない。
   CONTRIBUTING.ja.md は同じコミットで訳し直す。
4. README.md と README.ja.md から、仕様書と重なる記述を削る。

## 実装しないこと

- README の内容をスクリプトで検査すること。
  仕様書と重なるかは文の意味で決まり、行や語の一致では判定できない。
  レビューで確かめる。
- 仕様書の構成を変えること。
  README から消した記述は、どれも仕様書にすでにある。

## テスト設計

自動のテストは足さない。
次のことを、実装のプルリクエストで確かめる。

- T1: README.md の Overview の節から削った段落が参照していた ADR（53 件）が、どれも docs/specifications.md から参照されている。
- T2: CONTRIBUTING.md と CONTRIBUTING.ja.md に、仕様が変わったら README を更新するという記述が残っていない。
- T3: README.md と CONTRIBUTING.md を変えたコミットが、同じコミットで README.ja.md と CONTRIBUTING.ja.md を変えている（`scripts/check-translations.sh` の commit-msg hook と CI の `translations` のジョブ）。

## トレードオフ

README だけを読む人は、Aleph でできることを知るために仕様書を開く必要がある。
仕様書は 2000 行あり、README の Overview の節より探しにくい。
README から仕様書と用語集へリンクすることで補う。

自動の検査を置かないので、レビューで見落とせば、仕様が README に戻る。
README を更新させていた手順のほうを直すことで、戻す理由をなくす。
