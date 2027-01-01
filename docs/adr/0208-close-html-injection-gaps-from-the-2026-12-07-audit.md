# ADR 0208: 2026-12-07 の監査が見つけた HTML の差し込みの穴をふさぐ

Status: superseded [{"part":"I4 と I5 の、画像を許す範囲","by":["docs/adr/0377-keep-previews-out-of-the-build-folder.md"]}]

## 文脈

Aleph の画面は、文字列を組み立てて `innerHTML` に入れる箇所を多く持つ。
外から来る値は `esc` を通すか、許した要素と属性だけを残す検査 (`app/preview/xhtml.ts` の `sanitize`) を通す決まりである。
そのうえで、CSP がスクリプトの実行を止める ([ADR 0042](0042-ipc-trust-boundary.md))。

2026-12-07 のセキュリティの監査 ([docs/audits/2026-12-07-security-audit.md](../audits/2026-12-07-security-audit.md)) は、この一段目の防御が抜けている箇所を七つ挙げた (指摘 1 から 7)。
どれも CSP が二段目で止めるので、重大度は低である。
2026-12-08 の監査 ([docs/audits/2026-12-08-security-audit.md](../audits/2026-12-08-security-audit.md) の指摘 9) は、七つがすべて残っていることを確かめた。

一段目が抜けていると、CSP の設定の誤りや WebKit の不具合が一つあるだけで、差し込みがスクリプトの実行に届く。
この ADR は、七つの箇所の一段目をふさぎ、使っていない CSP と遷移の許可を外す。

## 調査した事項

確かめたのは、コミット [626bca1](https://github.com/tett23/aleph/tree/626bca1) のコードである。
監査の番号は、2026-12-07 の記録の指摘の番号である。

### 指摘 1: golem の診断

- `parseDiagnostics` は、`JSON.parse` の結果が配列なら、検査せずに `Diagnostic[]` として返す ([app/diag/parse.ts:18-22](https://github.com/tett23/aleph/blob/626bca1/app/diag/parse.ts#L18-L22))。
- 診断の型は、`severity` を `"error" | "warning" | "notice" | "info"` に、`span` の `line` と `column` を数に決めている ([app/diag/parse.ts:5-13](https://github.com/tett23/aleph/blob/626bca1/app/diag/parse.ts#L5-L13))。
- `esc` は引数に `replace` を呼ぶので、文字列でない値を渡すと例外を投げる ([app/esc.ts:2-3](https://github.com/tett23/aleph/blob/626bca1/app/esc.ts#L2-L3))。
  診断のパネルは、`facts` の値と `related[].message` を `esc` に渡す ([app/diag/mount.ts:52-53](https://github.com/tett23/aleph/blob/626bca1/app/diag/mount.ts#L52-L53))。
- 診断のパネルは、`d.severity` を `class` に、`d.span.line`、`d.span.column`、`r.span.line` を本文に、`esc` なしで入れる ([app/diag/mount.ts:50-53](https://github.com/tett23/aleph/blob/626bca1/app/diag/mount.ts#L50-L53))。
  アシスタントも `d.span.line` を `esc` なしで入れる ([app/assistant/mount.ts:103](https://github.com/tett23/aleph/blob/626bca1/app/assistant/mount.ts#L103))。
- 問題パネルの側は、`severity` を三つの値に正規化している ([app/problems.ts:27](https://github.com/tett23/aleph/blob/626bca1/app/problems.ts#L27))。

### 指摘 2: ウィンドウ間の通知

- メインのウィンドウは、`aleph:notified` のイベントの中身を、検査せずに `receive` に渡す ([app/ui/notices.ts:40](https://github.com/tett23/aleph/blob/626bca1/app/ui/notices.ts#L40))。
  `receive` も `level` と `id` を検査しない ([app/notify.ts:179-195](https://github.com/tett23/aleph/blob/626bca1/app/notify.ts#L179-L195))。
- 通知の `level` の型は `"info" | "warning" | "error"` である ([app/notify.ts:4](https://github.com/tett23/aleph/blob/626bca1/app/notify.ts#L4))。
- `lv-${n.level}` は `esc` なしで入る ([app/ui/notices.ts:76](https://github.com/tett23/aleph/blob/626bca1/app/ui/notices.ts#L76)、[app/problemsmount.ts:85-86](https://github.com/tett23/aleph/blob/626bca1/app/problemsmount.ts#L85-L86))。
- 通知の `id` は受け手が `++seq` で振り ([app/notify.ts:136](https://github.com/tett23/aleph/blob/626bca1/app/notify.ts#L136))、イベントの `id` は `ids` の Map の鍵にだけ使う ([app/notify.ts:180-196](https://github.com/tett23/aleph/blob/626bca1/app/notify.ts#L180-L196))。
  そのため、イベントの `id` は DOM に届かないが、数でない値が Map の鍵になると、受けた通知の重複を見分けられない。

### 指摘 3: プレビューの別ウィンドウ

- 別ウィンドウのプレビューは、`aleph:plain` のイベントの `sections` を `preparePlain` に渡す ([app/preview/window.ts:60-70](https://github.com/tett23/aleph/blob/626bca1/app/preview/window.ts#L60-L70))。
  `preparePlain` は、`s.html` をそのまま `innerHTML` に入れる ([app/preview/render.ts:48](https://github.com/tett23/aleph/blob/626bca1/app/preview/render.ts#L48))。
- 別ウィンドウは、描いた後に `img` の `data-src` のパスを `api.readBytes` で読み、blob の画像にする ([app/preview/render.ts:117-123](https://github.com/tett23/aleph/blob/626bca1/app/preview/render.ts#L117-L123)、[:18](https://github.com/tett23/aleph/blob/626bca1/app/preview/render.ts#L18))。
- 送り手のメインのウィンドウは、Golem の HTML を `sanitize` に通したものか、`plainHtml` が作ったものを送る ([app/preview/mount.ts:408](https://github.com/tett23/aleph/blob/626bca1/app/preview/mount.ts#L408)、[:490](https://github.com/tett23/aleph/blob/626bca1/app/preview/mount.ts#L490))。
- Tauri のイベントは、受け手の側で送り手のウィンドウを確かめる手段を中身に持たない。
- `sanitize` の出力は、`ATTRS` の属性のほかに、`data-epub-type`、`a` の `href`、`details` の `open`、`img` の `data-src` (`build/html` の下の絶対パス) を持ち、`img` は `src` を持たない ([app/preview/xhtml.ts:31](https://github.com/tett23/aleph/blob/626bca1/app/preview/xhtml.ts#L31)、[:56-68](https://github.com/tett23/aleph/blob/626bca1/app/preview/xhtml.ts#L56-L68))。
- 別ウィンドウは URL の `workspace` を持つ ([app/main.ts:322](https://github.com/tett23/aleph/blob/626bca1/app/main.ts#L322))。
  Markdown の画像の `data-src` はワークスペースの下に、Golem の画像の `data-src` はプロジェクトの `build/html` の下に限られる ([app/md.ts:118-122](https://github.com/tett23/aleph/blob/626bca1/app/md.ts#L118-L122)、[app/preview/xhtml.ts:44](https://github.com/tett23/aleph/blob/626bca1/app/preview/xhtml.ts#L44))。

### 指摘 4: Mermaid の外部画像

- `stripRemoteImages` の属性の正規表現 `ATTR` は、引用符で囲んだ値にだけ合う ([app/preview/svgimages.ts:7](https://github.com/tett23/aleph/blob/626bca1/app/preview/svgimages.ts#L7))。
- 監査は、`<image href=https://e/b.png />` と `<img src=//e/c.png>` が出力に残ることを node で確かめた。

### 指摘 5: SVG のリンク

- リンクのクリックの捕捉は、`closest("a[href], a.wikilink")` で要素を探す ([app/links.ts:32](https://github.com/tett23/aleph/blob/626bca1/app/links.ts#L32))。
- Mermaid の SVG は、`stripRemoteImages` を通した文字列を `innerHTML` に入れる ([app/preview/render.ts:81](https://github.com/tett23/aleph/blob/626bca1/app/preview/render.ts#L81))。
- HTML の解析器は、SVG の中の `xlink:href` を XLink の名前空間の `href` にする ([HTML Standard の「adjust foreign attributes」](https://html.spec.whatwg.org/multipage/parsing.html#adjust-foreign-attributes))。
  CSS の `[href]` は名前空間の無い属性だけに合うので、`<a xlink:href>` は捕捉に掛からない ([Selectors Level 4 の 6.6](https://www.w3.org/TR/selectors-4/#attrnmsp))。
  WebKit で確かめてはいない (未確認)。

### 指摘 6: Markdown の URL

- `safeUrl` ([app/md.ts:40](https://github.com/tett23/aleph/blob/626bca1/app/md.ts#L40)) は、Markdown のリンクと画像の URL に当たる ([:61](https://github.com/tett23/aleph/blob/626bca1/app/md.ts#L61)、[:63](https://github.com/tett23/aleph/blob/626bca1/app/md.ts#L63)、[:156](https://github.com/tett23/aleph/blob/626bca1/app/md.ts#L156))。
  画像は、最後に `imageHtml` で `data-src` か注記に組み直されるので、`src` は出力に残らない ([app/md.ts:163](https://github.com/tett23/aleph/blob/626bca1/app/md.ts#L163)、[:118-122](https://github.com/tett23/aleph/blob/626bca1/app/md.ts#L118-L122))。
  `safeUrl` は `/^\s*(javascript|vbscript|data):/i` に合うものだけを `#` にする。
- Golem の HTML の検査は、制御文字と空白を除いてからスキームを読み、http、https、相対、`#` だけを通す ([app/preview/xhtml.ts:34-41](https://github.com/tett23/aleph/blob/626bca1/app/preview/xhtml.ts#L34-L41))。
- 監査は、`java\tscript:` などのリンクを押しても `linkAction` が何もしないことを node で確かめた。

### 指摘 7: CSP と遷移の許可

- CSP は `frame-src blob:` を持つ ([src-tauri/tauri.conf.json:17](https://github.com/tett23/aleph/blob/626bca1/src-tauri/tauri.conf.json#L17))。
  [ADR 0042](0042-ipc-trust-boundary.md) は、これを PDF のためとした ([docs/adr/0042-ipc-trust-boundary.md:21](0042-ipc-trust-boundary.md))。
- いまの iframe は、[app/plugins/sandbox.ts:9](https://github.com/tett23/aleph/blob/626bca1/app/plugins/sandbox.ts#L9)、[app/preview/error-frame.ts:11](https://github.com/tett23/aleph/blob/626bca1/app/preview/error-frame.ts#L11)、[app/difftab/frame.ts:71](https://github.com/tett23/aleph/blob/626bca1/app/difftab/frame.ts#L71) の三つで、どれも `srcdoc` を使う (監査の指摘 7)。
  `URL.createObjectURL` は、プラグインのフレームの `import` ([app/plugins/frame.js:60](https://github.com/tett23/aleph/blob/626bca1/app/plugins/frame.js#L60))、画像 ([app/preview/render.ts:18](https://github.com/tett23/aleph/blob/626bca1/app/preview/render.ts#L18)、[:69](https://github.com/tett23/aleph/blob/626bca1/app/preview/render.ts#L69)、[app/library-view.ts:413](https://github.com/tett23/aleph/blob/626bca1/app/library-view.ts#L413)) にだけ使う。
- ウィンドウの遷移の許可は、`blob:` で始まる URL をすべて通す ([src-tauri/src/nav.rs:13](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/nav.rs#L13))。
  `app/` に、`location` や `window.open` で blob の URL へ移るコードは無い (`rg -n "location\.(href|assign|replace)|window\.open\(" app` は 0 件)。
  仕様書は、`blob:` と `about:srcdoc` を許すと書く ([docs/specifications.md:123](https://github.com/tett23/aleph/blob/626bca1/docs/specifications.md#L123))。
  `about:srcdoc` の許可は、テスト `adr0115_i3_allows_srcdoc_but_no_other_about_url` が確かめる ([src-tauri/src/nav.rs:29](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/nav.rs#L29))。
- CSP の二つのハッシュは、`srcdoc` のフレームの起動コードのためにある。
  どちらも親からの `init` とポートが無ければ何もしない (監査の指摘 7)。

## 実装すること

### 診断の値を確かめてから使う (指摘 1)

`parseDiagnostics` は、配列の要素ごとに値を確かめ、型に合う形に直して返す。

- 要素がオブジェクトでなければ、その要素を除く。
- `severity` は、四つの値のどれでもなければ `"info"` にする。
- `code` と `message` は、文字列でなければ `String()` で文字列にする。
- `span` と `related[].span` は、`line` と `column` が 0 以上の整数で、`file` が文字列のときだけ残す。そうでなければ `span` を除く。
- `related[].message` は、文字列でなければ除く。
- `facts` は、値が文字列の項目だけを残す。

### 通知のイベントを確かめてから受ける (指摘 2)

`receive` は、`level` が三つの値のどれでもないイベントと、`id` が 0 以上の整数でないイベントを捨てる。
`id` を確かめるのは、受けた通知の重複を Map の鍵で見分けるためである。
加えて、`app/ui/notices.ts` と `app/problemsmount.ts` の `lv-${n.level}` を `esc` に通す。

### 別ウィンドウのプレビューで HTML を検査し直す (指摘 3)

別ウィンドウのプレビューは、受けた `sections` の `html` を検査し直してから入れる。
検査は、`XNode` の木を受ける純関数 `resanitize(nodes, workspace)` とする。
アプリの側は、`xhtmldom.ts` と同じく `DOMParser` で HTML を `XNode` の木にしてから渡す。

`resanitize` が残すのは、`sanitize` の出力の形だけである。

- 要素は、`sanitize` の `KEPT` の要素だけを残す。`DROPPED` の要素は中身ごと除き、ほかの要素は中身だけを残す。
- 属性は、`ATTRS` の属性、`data-epub-type`、`hrefOk` に合う `a` の `href`、`details` の `open` だけを残す。
- `img` は `data-src` だけを画像の参照として持てる。`data-src` は、正規化した絶対パスがウィンドウの `workspace` の下にあるときだけ残す。そうでなければ `img` を `<span class="img-alt">` にする。
- `src` 属性は、どの要素でも除く。

Markdown の画像の `data-src` はワークスペースの下に、Golem の画像の `data-src` はプロジェクトの `build/html` の下にあるので、メインのウィンドウが送る HTML は検査し直しても変わらない。
`data-src` を読む `read_bytes` は、Rust の側でも範囲 (`Reach`) を確かめる。

### 外部画像の属性をすべて見る (指摘 4)

`stripRemoteImages` は、`image` と `img` の要素の中の `href`、`xlink:href`、`src` の属性を、一つめだけでなくすべて見る。
一つでも外部を指せば、その要素を除く。
属性の値は、二重引用符、一重引用符、引用符なしの三つの形に合わせる。
引用符なしの値は、HTML の解析器と同じく、空白か `>` の前までとする。

### SVG のリンクも捕捉する (指摘 5)

リンクのクリックの捕捉は、`a[href], a[*|href], a.wikilink` で要素を探す。
`href` は、名前空間の無い属性が無ければ XLink の名前空間の `href` から読む。
`auxclick` の捕捉も同じセレクタにする。

### Markdown のリンクを Golem の HTML と同じ規則で確かめる (指摘 6)

`xhtml.ts` の `hrefOk` を公開し、`safeUrl` はそれに合わない URL を `#` にする。
画像は `imageHtml` が組み直すので、`safeUrl` の変更は画像の出力を変えない。

### 使っていない CSP と遷移の許可を外す (指摘 7)

CSP の `frame-src blob:` を `frame-src 'none'` にする。
`srcdoc` のフレームは取ってくる URL を持たないので、`frame-src` の対象にならない見込みである (未確認)。
WebKit が `srcdoc` のフレームにも `frame-src` を当てるなら、`frame-src blob:` のまま残し、この段だけを見送る。
`'self'` は `about:srcdoc` に合わないので、代わりにならない。

`navigation_allowed` から `blob:` の許可を外す。
`about:srcdoc` の許可は残す。
仕様書の遷移の記述 ([docs/specifications.md:123](https://github.com/tett23/aleph/blob/626bca1/docs/specifications.md#L123)) も同じ変更で直す。

### [ADR 0042](0042-ipc-trust-boundary.md) の扱い

この ADR を採択するとき、[ADR 0042](0042-ipc-trust-boundary.md) のステータスに `{"part":"実装すること の CSP の frame-src","by":["docs/adr/0208-close-html-injection-gaps-from-the-2026-12-07-audit.md"],"kind":"replace"}` を足す。
`navigation_allowed` の blob の許可を決めた ADR は見つからなかった (`rg -n "blob:" docs/adr/0044-navigation-from-the-preview.md` は 0 件)。

## 実装しないこと

- CSP の二つのハッシュを外すこと。
  `srcdoc` のフレームは親の CSP を受け継ぐので、ハッシュが無いとフレームの起動コードが走らない。
  起動コードは親からの `init` とポートが無ければ何もしないので、メインの文書で走っても害が無い。
- `style-src 'unsafe-inline'` を外すこと。
  エディタと Mermaid が要素の `style` を使うためで、[ADR 0042](0042-ipc-trust-boundary.md) の決めたとおりである。
- `innerHTML` の使い方を、DOM の API に組み直すこと。
  七つの箇所のほかの sink は、2026-12-07 の監査が問題なしとした。
- Tauri のイベントの送り手を確かめる仕組みを作ること。
  受け手で値を確かめれば、送り手によらず一段目の防御になる。
  イベントを出せるウィンドウを限ることは、[ADR 0205](0205-limit-app-commands-per-window.md) で扱う。

## 不変条件

- I1: `parseDiagnostics` の返す要素の `severity` は四つの値のどれかで、`span` があれば `line` と `column` は 0 以上の整数で、`facts` の値と `related[].message` は文字列である。
- I2: 診断の JSON の値に `<`、`>`、`"` を含む文字列や、文字列でない値を入れても、診断のパネルとアシスタントは例外を投げず、作る HTML の要素と属性の名前の集合は、同じ形の無害な値のときと同じである。
- I3: `receive` は、`level` が三つの値のどれでもないイベント、または `id` が 0 以上の整数でないイベントで、通知を増やさない。
- I4: `resanitize` の出力は、`KEPT` のほかの要素、許した属性のほかの属性、`src` 属性、`workspace` の外を指す `data-src` を含まず、`href` はどれも `hrefOk` に合う。
- I5: メインのウィンドウが送る HTML (`sanitize` の出力と `plainHtml` の出力) を `resanitize` に通した結果は、元の HTML と同じである。
- I6: `stripRemoteImages` の出力に、外部を指す `href`、`xlink:href`、`src` を一つでも持つ `image` と `img` は残らない。値の引用符の有無と、属性の順によらない。
- I7: `xlink:href` だけを持つ SVG の `<a>` を押すと、`linkAction` を通り、既定の動きは止まる。
- I8: `safeUrl` は、`hrefOk` に合わない URL を `#` にする。
- I9: `navigation_allowed` は、`blob:` で始まる URL を拒む。`about:srcdoc` と自分のページは、いまのとおり許す。
- I10: CSP の `frame-src` を `'none'` にしたとき、プラグイン、エラーの表示、差分の三つの `srcdoc` のフレームは、いまのとおり描かれる。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| 空の配列の診断 | 空の一覧 | I1 |
| `severity` が `"x\" onmouseover=\"y"` の診断 | `severity` は `"info"`、HTML に `onmouseover` が無い | I1, I2 |
| `span.line` が `"<b>1</b>"` の診断 | `span` が除かれ、HTML に `b` の要素が無い | I1, I2 |
| `span.line` が `-1` の診断 | `span` が除かれる | I1 |
| `span.line` が `0` の診断 | `span` が残る | I1 |
| `facts` の値が数の `3` | その項目が除かれ、例外を投げない | I1, I2 |
| `related[].message` が `null` | `message` が除かれ、例外を投げない | I1, I2 |
| `level` が `"info x"` の通知のイベント | 通知は増えない | I3 |
| `id` が `"1"` の通知のイベント | 通知は増えない | I3 |
| `level` が `"error"`、`id` が `3` の通知のイベント | いまのとおり増える | I3 |
| `script`、`onclick`、`href="javascript:x"` を含む木 | 三つとも除かれる | I4 |
| `src="https://e/a.png"` を持つ `img` | `src` が除かれ、`img-alt` になる | I4 |
| `data-src` が `workspace` の外の `/etc/passwd` の `img` | `img-alt` になる | I4 |
| `data-src` が `workspace/../x.png` の `img` | `img-alt` になる | I4 |
| `data-src` が `workspace/p/build/html/a.png` の `img` | 残る | I4, I5 |
| `data-epub-type` と `open=""` を持つ `sanitize` の出力 | 検査し直しても同じ | I5 |
| `plainHtml` が作った見出しと段落 | 検査し直しても同じ | I5 |
| `<image href=https://e/b.png />` | `image` が除かれる | I6 |
| `<img src=//e/c.png>` | `img` が除かれる | I6 |
| `<image href="data:image/png;base64,AA" xlink:href="https://e/">` | `image` が除かれる | I6 |
| `<image href="data:image/png;base64,AA"/>` | 残る | I6 |
| `<a xlink:href="https://e/">` を押す | 既定の動きが止まり、`linkAction` を通る | I7 |
| `java\tscript:alert(1)` のリンク | `#` | I8 |
| `\x01javascript:1` のリンク | `#` | I8 |
| `https://e/` のリンク | そのまま | I8 |
| `blob:tauri://localhost/1234` への遷移 | 拒む | I9 |
| `about:srcdoc` への遷移 | 許す | I9 |
| プラグインのフレームを開く | 描かれる | I10 |
| golem のエラーの表示のフレームを開く | 描かれる | I10 |
| 差分のフレームを開く | 描かれる | I10 |

## 受けいれ条件

- A1: macOS のデバッグ版で、プラグイン、golem のエラーの表示、差分のタブ、Mermaid の図、画像を含む別ウィンドウのプレビューが、いまのとおり描かれる。

## テスト設計

I1 と I2 は、`app/diag/parse.test.ts` と、新しく作る `app/diag/mount.test.ts` で、境界の表の診断を渡して確かめる。
I2 の HTML の要素と属性の名前は、`app/preview/xhtml.test.ts` のテスト用のタグの読み手で集める。
I3 は `app/notify.test.ts` で、`receive` に境界の表のイベントを渡して確かめる。
I4 と I5 は、`resanitize` に `XNode` の木を渡すテストで確かめる。
木は、`app/preview/xhtml.test.ts` のテスト用のタグの読み手で作る。
I5 には、`sanitize` と `plainHtml` の既存のテストの入力を使う。
I6 は `app/preview/svgimages.test.ts`、I8 は `app/md.test.ts` で確かめる。
I7 は、node のテストには DOM が無いので、WebKit の確かめのページ (`app/fixtures/`) に SVG のリンクを置き、押したときに既定の動きが止まることを確かめる。
I9 は `src-tauri/src/nav.rs` のテストで確かめる。
いまの `blob:` を許すテストの行 ([src-tauri/src/nav.rs:44](https://github.com/tett23/aleph/blob/626bca1/src-tauri/src/nav.rs#L44)) は、拒む向きに直す。
I10 は、WebKit の確かめのページに `<meta http-equiv="Content-Security-Policy">` で `frame-src 'none'` を含む CSP を置き、三つの `srcdoc` のフレームが読み込まれることを確かめる。
I7 と I10 の確かめのページは、[ADR 0211](0211-run-every-numbered-check-in-ci.md) が CI で動かす。
テストの名前は `ADR 0208 I1: …`、`adr0208_i9_…` の形にする。

A1 は手で確かめる。

1. macOS のデバッグ版で、プラグインを一つ入れて開き、描かれることを確かめる (A1)。
2. 誤りのある原稿で golem のビルドを走らせ、エラーの表示が描かれることを確かめる (A1)。
3. 変更のあるファイルの差分のタブを開き、描かれることを確かめる (A1)。
4. Mermaid の図を含む原稿をプレビューし、図が描かれることを確かめる (A1)。
5. 画像を含む原稿のプレビューを別ウィンドウで開き、本文と画像が描かれることを確かめる (A1)。

## トレードオフ

- 別ウィンドウのプレビューは、受けた HTML を解析し直す手間が増える。
  章ごとの HTML は数十 KB ほどで、描き直しの回数も入力ごとではなくビルドごとなので、手間は小さい (推測。計測していない)。
- `frame-src 'none'` は、`srcdoc` のフレームに CSP の `frame-src` が当たらないことに頼る。
  WebKit がこれを当てるなら、I10 のテストが落ちるので、`frame-src blob:` のまま残す。
  そのときは、使っていない `blob:` の許可が CSP に残る。

## 参考文献

- [docs/audits/2026-12-07-security-audit.md](../audits/2026-12-07-security-audit.md)
- [docs/audits/2026-12-08-security-audit.md](../audits/2026-12-08-security-audit.md)
- [ADR 0042: IPC の信頼の境界と CSP](0042-ipc-trust-boundary.md)
- [ADR 0044: プレビューのリンクからウィンドウを遷移させない](0044-navigation-from-the-preview.md)
- [ADR 0047: プレビューで外部の画像を読み込まない](0047-no-remote-images-in-previews.md)
- [ADR 0115: タブを隔離し、Rust のコマンドを権限で制限する](0115-isolate-tabs-and-authorize-ipc.md)
- [HTML Standard: adjust foreign attributes](https://html.spec.whatwg.org/multipage/parsing.html#adjust-foreign-attributes)
- [Selectors Level 4: Attribute selectors and namespaces](https://www.w3.org/TR/selectors-4/#attrnmsp)
- [CSP Level 3: frame-src](https://www.w3.org/TR/CSP3/#directive-frame-src)
