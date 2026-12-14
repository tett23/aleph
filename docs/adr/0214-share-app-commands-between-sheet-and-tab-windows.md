# ADR 0214: シートとタブのウィンドウで、アプリのコマンドの組を共有する

Status: superseded [{"part":"I2 のタイムライン計算への適用","by":["docs/adr/0266-limit-plot-timeline-calculations-to-plot-windows.md"],"kind":"replace"},{"part":"I2 のコマンドの集合への png_sizes の追加","by":["docs/adr/0274-draw-direct-pdfs-first-pages-first-and-read-them-in-view.md"],"kind":"supplement"}]

## 文脈

[ADR 0196](0196-move-sheet-tabs-to-a-separate-window.md) は、シートのタブを別のウィンドウ (`sheet-*`) に移せると決めた。
その I8 は「`sheet-*` のウィンドウの権限は、`tab-*` のウィンドウの権限と同じである」と定め、テスト設計は、`sheet-*` と `tab-*` が同じ capability にあることを確かめると定めた。

[ADR 0205](0205-limit-app-commands-per-window.md) は、ウィンドウごとに呼べるアプリのコマンドを限ると決めた。
その「ウィンドウごとの permission の組を作る」の節は、`window-sheet` と `window-tab` を別の組にし、I2 は、各ウィンドウの capability が許すコマンドの集合を、表の行と共通のコマンドの和集合に等しいと定めた。
表では、`sheet-*` と `tab-*` の行が違うコマンドを持つ。
そのため、[ADR 0205](0205-limit-app-commands-per-window.md) をそのまま実装すると、`sheet-*` と `tab-*` は別の capability になり、[ADR 0196](0196-move-sheet-tabs-to-a-separate-window.md) I8 が成り立たない。

どちらも採択した ADR なので、片方を新しい ADR で直す。
この ADR は、[ADR 0196](0196-move-sheet-tabs-to-a-separate-window.md) I8 を残し、[ADR 0205](0205-limit-app-commands-per-window.md) の `sheet-*` と `tab-*` の組を一つにまとめる。

## 調査した事項

- [ADR 0205](0205-limit-app-commands-per-window.md) の表で、`sheet-*` の行は `config_load`、`read_bytes`、`temp_dir`、`tool`、`list_dir`、`open_pdf` を、`tab-*` の行は `config_load`、`project_font_specimens`、`render_font_specimen`、`read_text`、`write_text`、`read_bytes` を持つ ([docs/adr/0205-limit-app-commands-per-window.md:56-57](0205-limit-app-commands-per-window.md))。
- 今の main の `app/sheet-window.test.ts:467` の `ADR 0196 I8` のテストは、`src-tauri/capabilities/` のどの JSON でも、`windows` が `sheet-*` を含むことと `tab-*` を含むことが同じであることを確かめる。
- [ADR 0205](0205-limit-app-commands-per-window.md) を実装したブランチ `impl/adr-0205` (PR [tett23/aleph#312](https://github.com/tett23/aleph/pull/312)) は、`src-tauri/capabilities/sheet.json` と `tab.json` を分けており、上のテストを、core の permission だけを比べる形に変えていた。
  この PR はマージしていない。

## 実装すること

### 一つの capability と一つの組

`sheet-*` と `tab-*` は、一つの capability の `windows` に並べる。
その capability は、core の permission に加えて、組 `window-tab` を一つ持つ。

`window-tab` は、[ADR 0205](0205-limit-app-commands-per-window.md) の表の `sheet-*` の行と `tab-*` の行の和集合と、共通の四つ (`allow-open-url`、`allow-webview-crashed`、`allow-paste-text`、`allow-copy-text`) を許す。
和集合は `config_load`、`read_bytes`、`temp_dir`、`tool`、`list_dir`、`open_pdf`、`project_font_specimens`、`render_font_specimen`、`read_text`、`write_text` の十である。

組 `window-sheet` は作らない。
ほかのウィンドウの組と capability は、[ADR 0205](0205-limit-app-commands-per-window.md) のとおりにする。

### テスト

`app/sheet-window.test.ts` の `ADR 0196 I8` のテストは、今の main の形のまま残す。

### [ADR 0205](0205-limit-app-commands-per-window.md) の扱い

この ADR を採択するとき、[ADR 0205](0205-limit-app-commands-per-window.md) のステータスを次にする。

```
superseded-pending [{"part":"ウィンドウごとの permission の組を作る","by":["docs/adr/0214-share-app-commands-between-sheet-and-tab-windows.md"],"kind":"replace"},{"part":"不変条件","by":["docs/adr/0214-share-app-commands-between-sheet-and-tab-windows.md"],"kind":"replace"}]
```

不変条件の置き換えは、[ADR 0205](0205-limit-app-commands-per-window.md) I2 の `sheet-*` と `tab-*` のウィンドウの部分だけである。
[ADR 0205](0205-limit-app-commands-per-window.md) I2 は、ほかのウィンドウについては今のまま効く。
[ADR 0205](0205-limit-app-commands-per-window.md) I1、I3、I4、I5 と受けいれ条件は変えない。

## 実装しないこと

- [ADR 0196](0196-move-sheet-tabs-to-a-separate-window.md) I8 を直すこと。
- `sheet-*` と `tab-*` のほかのウィンドウの組を変えること。
- タブの種類 (差分、フォント、グラフ、プレビュー) やシートで、コマンドの許否を分けること。

## 不変条件

- I1: `src-tauri/capabilities/` のどの capability でも、`windows` が `sheet-*` を含むことと `tab-*` を含むことは同じであり、`sheet-*` を含む capability がちょうど一つある。
- I2: `sheet-*` と `tab-*` の capability が許すアプリのコマンドの集合は、[ADR 0205](0205-limit-app-commands-per-window.md) の表の `sheet-*` の行と `tab-*` の行と共通の四つの和集合に等しい。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `sheet-*` だけを持つ capability を足す | テストが落ちる | I1 |
| `sheet-*` と `tab-*` の capability | 上の十と共通の四つだけを許す | I2 |
| その capability から `allow-tool` を外す | テストが落ちる | I2 |
| その capability に `allow-git-operation` を足す | テストが落ちる | I2 |

## 受けいれ条件

なし。
手で確かめることは、[ADR 0205](0205-limit-app-commands-per-window.md) A1 の「シートの別ウィンドウ」と「タブの別ウィンドウ」の手順が受け持つ。

## テスト設計

I1 は、今の main の `app/sheet-window.test.ts` の `ADR 0196 I8` のテストに、`sheet-*` を含む capability がちょうど一つであることの確かめを足し、名前を `ADR 0196 I8, ADR 0214 I1: …` にする。
I2 は、[ADR 0205](0205-limit-app-commands-per-window.md) I2 を確かめる `src-tauri` の Rust のテストのうち、`sheet-*` と `tab-*` の行を確かめる部分を分け、名前を `adr0214_i2_…` にする。

## トレードオフ

- `tab-*` のウィンドウが、`tool`、`temp_dir`、`list_dir`、`open_pdf` を呼べるようになる。
  `sheet-*` のウィンドウが、`read_text`、`write_text`、`project_font_specimens`、`render_font_specimen` を呼べるようになる。
  [ADR 0205](0205-limit-app-commands-per-window.md) が狙った「ウィンドウごとに使うコマンドだけを許す」は、この二つのウィンドウのあいだでは弱まる。
  ほかのウィンドウ (プレビュー、グラフ、IME のログ、ライブラリ) の限りは変わらない。
- `tab-*` はプレビューのタブも載せるので、プレビューで描いたものからスクリプトが走ると、`tool` に届く。
  [ADR 0205](0205-limit-app-commands-per-window.md) の前は、どのウィンドウからでも、すべてのコマンドに届いていた。
- 代わりに、[ADR 0196](0196-move-sheet-tabs-to-a-separate-window.md) I8 を残せるので、シートとタブのウィンドウの権限を一つの組で読める。
  別の案は、[ADR 0196](0196-move-sheet-tabs-to-a-separate-window.md) I8 を「core の権限が同じ」に置き換え、アプリのコマンドを分けるものであった。

## 参考文献

- [ADR 0196: シート、差分、フォント見本のタブを別ウィンドウに移し、編集を失わずに合わせる](0196-move-sheet-tabs-to-a-separate-window.md)
- [ADR 0205: ウィンドウごとに呼べるアプリのコマンドを限る](0205-limit-app-commands-per-window.md)
- PR [tett23/aleph#312](https://github.com/tett23/aleph/pull/312)
