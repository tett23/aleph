# EPUB 読書環境の観測記録

このディレクトリには、[root ADR 0263](../adr/0263-reproducible-epub-reader-checks.md) の検査項目に対する観測を保存する。検査項目は `src-tauri/tests/fixtures/adr0263/manifest.json` にあり、EPUB 本体は同じディレクトリにある。記録ツールは、EPUB 本体の SHA-256 がマニフェストと一致した場合だけ、該当する章とアンカーの項目へ観測を追加する。

## 記録する

検査する端末では、同じコミットの EPUB を開き、次のコマンドで項目と SHA-256 を確認する。`items` は EPUB 本体のハッシュも検証する。別の場所の EPUB を開いた場合は、`--epub` に実際に開いたファイルのパスを指定する。

```sh
node scripts/adr0263-record.mjs items --book BOOK_ID --epub /path/to/opened.epub
```

実測した後は、章とアンカー、読書環境の版、OS、実際に見えた結果を記録する。アンカーのない項目では `--anchor` を省く。`--epub` を省くと、マニフェストにある EPUB 本体を検証する。

```sh
node scripts/adr0263-record.mjs record --book BOOK_ID --chapter chapter-1.xhtml --anchor SECTION_ID --reader 'Apple Books' --version VERSION --platform macOS --actual '観測した結果' --epub /path/to/opened.epub
```

実測できない環境には、理由を記録する。版と OS が分からない場合は省いてよい。後日実測した場合は、同じ項目に `--actual` で新しい観測を追加する。

```sh
node scripts/adr0263-record.mjs record --book BOOK_ID --chapter chapter-1.xhtml --anchor SECTION_ID --reader 'Thorium Reader' --pending '端末を利用できない'
```

履歴は SHA-256、章、アンカーで引く。試料を差し替えた後も、以前の SHA-256 を指定すると以前の観測を引ける。

```sh
node scripts/adr0263-record.mjs history --sha SHA256 --chapter chapter-1.xhtml --anchor SECTION_ID
```

記録は `observations/<SHA-256>/<UUID>.json` に一件ずつ追加される。別の端末で作った記録ファイルもリポジトリに取り込み、以前の記録ファイルは保持する。
