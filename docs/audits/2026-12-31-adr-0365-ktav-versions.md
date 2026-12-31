# フォントの許可の画面を確かめた ktav の版（2026-12-31）

[ADR 0365](../adr/0365-permit-fonts-after-reading-their-terms.md) は、A6 を rc7 ではなく rc9 で確かめた結果で `accepted` にする。
メンテナーが 2026-12-31 に、rc7 での確かめを求めないと決めた。
この記録は、条件ごとに使った ktav の版をまとめる。
新しい確かめは行っていない。

| 条件 | 確かめた ktav | 結果 | 記録 |
| --- | --- | --- | --- |
| A1 から A4 | [2027bc7c](https://github.com/tett23/ktav/tree/2027bc7c) | 通った | [A1 から A4 と A6 の確認](2026-12-31-adr-0364-0365-manual-checks.md) |
| A5 | [2027bc7c](https://github.com/tett23/ktav/tree/2027bc7c) | 通った | [A5 の確認](2026-12-31-adr-0364-a5-and-0365-a5-checks.md) |
| A6 | [v1.0.0-rc9](https://github.com/tett23/ktav/tree/v1.0.0-rc9) | rc9 では、条件に書かれた動きになった | [A1 から A4 と A6 の確認](2026-12-31-adr-0364-0365-manual-checks.md) |

A6 の条件には rc7 と書いてあるが、rc7 では条件に書かれた動きにならなかった。
rc7 は、[ADR 0317](../adr/0317-share-default-ktav-catalog-state.md) から Aleph が求める `--catalog-dir` を持たない。
そのため Aleph は、規約を確かめる前に、新しい版の ktav を選ぶよう求めて止まる。
rc9 は `--catalog-dir` を持ち、規約の確認には対応していないので、A6 が見ようとした古い ktav の動きを確かめられた。
