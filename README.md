# Aleph

[![CI](https://github.com/tett23/aleph/actions/workflows/ci.yml/badge.svg)](https://github.com/tett23/aleph/actions/workflows/ci.yml)

Aleph is an editor and preview environment for [Golem](https://github.com/tett23/golem), a typesetting system, under development.

[日本語の README](README.ja.md)

This English version is canonical.
README.ja.md is a machine translation of it.

## Overview

Aleph is a desktop application built with [Tauri](https://tauri.app/).
It is for writing the manuscripts of Golem, seeing how they are typeset, and managing the plot of a work.

It edits these formats:

- Markdown (`.md`)
- Golem documents (`.gm`) and Emet (`.emet`)
- CSV (`.csv`) and TSV (`.tsv`)
- TOML (`.toml`)
- JSON (`.json`), JSON with Comments (`.jsonc`), JSON5 (`.json5`) and JSON Lines (`.jsonl`)
- SVG (`.svg`)
- PDF (`.pdf`)
- Mermaid
- Images (PNG, JPEG, GIF, WebP), for viewing

Open an EPUB 3.3 file from the workspace tree or choose “EPUB を確認” from its context menu.
The main window opens a read-only tab with the book's SHA-256 and Megillah reader controls for the contents, chapter links, text size, and writing direction. [ADR 0249](docs/adr/0249-epub-reader-checks.md)

Open LaTeX source (`.tex`) as plain text and `plugins.lock` and `suite.lock.toml` as TOML. In the file tree, click a row or press Enter on it to open these files. Quick Open (⌘P) shows each file's path from the workspace root. [ADR 0255](docs/adr/0255-show-tex-in-file-tree.md)

The file-tree rename command requires a plan that covers every reference in the workspace. Aleph currently reports the missing plan and leaves the workspace as it is. [ADR 0265](docs/adr/0265-require-a-complete-rename-plan-and-persistent-recovery.md)
Click a row in the file tree to give it the keyboard focus. Then ↑ and ↓ move between rows, → and ← open and close folders, and Space opens the row. ⌘C, ⌘X, ⌘V, and ⌘⌫ copy, cut, paste, and move to the trash, as the right-click menu does. Enter normally invokes the rename command. ⌘V on a file pastes into its folder. ⌘A selects every row shown. [ADR 0184](docs/adr/0184-keyboard-and-fonts-in-the-file-tree.md)
Drag a sheet, file, folder, or project to another folder in the same workspace to move it. A drop on a file uses its parent folder, and a drop on the empty part of the tree uses the workspace root.
A translucent copy of the item's name and icon follows the pointer while dragging. It stays inside the window, marks unavailable destinations, and disappears when the drag ends or passes to another application. Images use the same display when dragged into a Golem chapter.
When the move crosses a project boundary, Aleph confirms the change and shows any chapter registrations that will move. Every move requires a Golem LSP with workspace move plan version 1. The bundled Golem 0.1.0-rc4 does not support this feature. Use a compatible Golem executable in settings. Open sheets, notes, goals, and references follow the move.
You can also move an item with “切り取り” (cut) and “貼り付け” (paste) under “ファイル操作” (File operations) in the right-click menu. Cut keeps the item where it is, drawn faint, until you paste it into a folder or project; the paste then moves it as a drag does. Cutting another item, choosing “コピー” (copy), switching workspaces, or copying in another application before you paste cancels the cut; the cut ends when you paste. Without a cut, “貼り付け” copies the files on the clipboard, such as files copied with “コピー” or in Finder, into the folder.
Right-click a project or folder and open “新規作成” (New) to add a folder or an empty sheet of a chosen type. Right-click a Markdown sheet to convert that sheet to gm.
Right-click a folder that is neither a project nor inside one and choose “新規作成” → “このフォルダに新しいプロジェクト（golem new）…” (new project in this folder) to create a Golem project inside that folder. The button above the tree still creates projects at the workspace root. [ADR 0217](docs/adr/0217-create-a-project-in-a-folder-from-the-tree-menu.md)

Choose “Golem プロジェクトに初期化” (initialize as a Golem project) from the workspace menu or command palette to make the current workspace folder itself a project. Aleph keeps existing files and stops if generated paths collide or the workspace already contains a project.


With New Sheet, a name without an extension prompts you to choose Markdown (.md) or Golem (.gm).
Inside a project, New Sheet registers Golem documents as chapters.

To reorder projects in the same folder, right-click a project, open “並べ替え” (Reorder), and choose “一つ上へ” (move up) or “一つ下へ” (move down). Aleph remembers the order for each workspace.
The file tree shows chapters in their actual folders. The settings can show hidden files or hide files matched by `.gitignore`.
When you launch Aleph or switch workspaces, the window appears without waiting for the file tree. If reading the tree takes longer than half a second, the tree shows “読み込んでいます…” (loading). Rows show file names first and switch to the headings of Golem and Markdown documents as they are read. [ADR 0186](docs/adr/0186-open-large-workspaces-without-waiting.md)
Right-click a Golem document and open “章” (Chapters) to add or remove it from the project chapters. Selected Golem documents can be exported as one file in tree order.

Right-click menus stay within the window, including when you open them near an edge. If the items do not all fit, scroll within the menu to reach the rest.

If the screen of the main window goes wrong, choose “画面を再読み込み” (reload the screen) from the “ウインドウ” (Window) menu to reload it without quitting Aleph. Aleph asks before saving any unsaved edits, then reloads only the main window and reopens its tabs and the selected pane. The Library and other separate windows stay open. In a development build, ⌘R does the same. [ADR 0135](docs/adr/0135-reload-the-main-window.md)

The ribbon at the left edge shows every item you can use in the normal text color, whether or not it is selected. The selected item also gets a gray background and a bar at the ribbon's edge. An item you cannot use is faint, is not highlighted under the pointer, and does nothing when you click it or press a key on it.
The plot (“プロット”) can be used only when the project of the sheet you are working on, or of the open plot, has a `plot.csv` that Aleph can read. A `plot.csv` with only its header row counts. To start a plot, create `plot.csv` in the project's folder first. Point at a faint plot item to see why it is unavailable, such as a missing `plot.csv` or one that cannot be read. Aleph checks again when you switch projects or create, delete, or rename files, and once more just before opening the plot. The command palette and keyboard shortcuts follow the same rule.

The Rust backend totals each sheet’s planned character count from its project’s plot. [ADR 0116](docs/adr/0116-own-domain-logic-in-rust.md)

The main window, the plot’s own window, and a plot tab moved to its own window use the same calculation for the calendar and Gantt chart. [ADR 0266](docs/adr/0266-limit-plot-timeline-calculations-to-plot-windows.md)

Open the Library from the ribbon or the app menu to find Emet files, plugins, fonts, images, and project templates across Aleph. Files registered in the shared library are assets.

The first time you open the Library after launching Aleph, it asks you to choose a folder if the shared library has no usable folder configured. You can cancel and keep using the Library. To set up the shared library later, choose “フォルダを選ぶ…” or “フォルダを作る…” in the Library header. [ADR 0152](docs/adr/0152-prompt-for-a-missing-shared-library.md)

Choose “Golem 用 Wasm を追加…” to copy a local Wasm plugin into the shared library. To install a JavaScript plugin in Aleph, choose “Aleph プラグインを追加…”.
Filter the list to the shared library or a workspace or project. Select a file to see where it is installed and review the changes before copying it to another project.
Add a reusable image by dropping it into the Library. To copy an asset from the file tree, right-click it and choose “書き出し” → “共有ライブラリにコピー”. Open “プロジェクトテンプレート” to save a Golem project as a template and create a project from it in another workspace. [ADR 0149](docs/adr/0149-manage-image-assets-in-the-library.md), [ADR 0150](docs/adr/0150-manage-project-template-assets.md)

Choose “テンプレートワークスペースを開く” to edit your templates in the regular file tree and editor. Saved changes apply to projects you create from the template after the edit. [ADR 0151](docs/adr/0151-edit-templates-in-a-workspace.md)

Select a font and type your own sample text to preview it. Sofel draws the sample in the Library and the project’s font specimen tabs. Choose “別ウィンドウで開く” to work alongside the editor, and “タブに戻す” to bring the library back with its search and sample text. [ADR 0136](docs/adr/0136-manage-resources-across-workspaces.md), [ADR 0137](docs/adr/0137-detach-the-library-window.md)

Open “検索” in the Library’s Fonts section and choose a search scope. Choose “すべて” to search across sources. Each result shows its source. [ADR 0181](docs/adr/0181-select-font-search-sources.md) When a result’s edition and face are already on this Mac, its family name is drawn in that typeface. Icons mark results that are installed on the system, added to Shared Assets, or downloaded for preview. Results whose font file ktav cannot read are greyed out and cannot be selected. [ADR 0167](docs/adr/0167-show-local-fonts-in-the-catalog.md)

In “検索” and “取り込み”, the font list and the detail on the right scroll separately, so the detail stays in place while you scroll the list. In a window 660 px wide or narrower, the list sits above the detail, and each still scrolls on its own. [ADR 0215](docs/adr/0215-scroll-font-results-and-detail-separately.md)

In the details of “検索” and “取り込み”, the buttons for the selected font, such as “共有アセットに追加”, sit to the right of the family name, and the face and edition appear on the line below. When the details are too narrow, the buttons wrap below the name. The sample text field grows and shrinks with its wrapped lines and is never shorter than two lines. [ADR 0234](docs/adr/0234-put-the-font-detail-actions-beside-the-family-name.md)

Selecting a catalog result whose edition is already downloaded for preview or added to Shared Assets shows its specimen right away; for any other edition, download it for preview from the details. [ADR 0220](docs/adr/0220-cache-library-family-names-and-specimens.md) Edit the labeled sample field above the preview to see Sofel render your own text. [ADR 0164](docs/adr/0164-refine-the-catalog-font-specimen-panel.md) The “スタイル” menu switches to the family’s real Bold and Italic faces when the results include them. [ADR 0169](docs/adr/0169-organize-the-font-specimen-and-expose-type-controls.md) Once the specimen file is there, the folded “機能と可変軸” section lists the face’s OpenType features and variable axes, read with `ktav font inspect`. Set each feature to default, on, or off, and move each axis with its slider or number field; the specimen redraws about one second after the last change. When the family has no real Bold or Italic face, the style menu can make it with the `wght` and `ital` axes of the selected face. [ADR 0198](docs/adr/0198-list-font-features-and-axes-with-ktav-inspect.md) The search preview redraws about one second after you stop typing or commit an IME conversion, and keeps the previous sample on screen until then. [ADR 0166](docs/adr/0166-debounce-catalog-font-specimens.md) Opening the same edition again reuses the verified download, and while the app runs it checks the contents only once unless the file changes. The Shared Assets header shows the size of the specimen cache, and “キャッシュを削除” removes it without touching shared assets, imports, or the catalog. [ADR 0171](docs/adr/0171-manage-the-font-specimen-cache.md) Choose Add to Shared Assets to copy it with its license. The Shared Assets font list shows fonts in the shared library. Drop font files and ZIP archives onto the drop area at the bottom of the Library or select them together in the file picker. The imported fonts appear under “取り込み”. A toast explains import failures and names the affected files when available.

Select a readable font in “検索” or “取り込み” and choose “字形” to view its outlines, metrics, and glyph pairs. This viewer requires a ktav build with `font batch inspect`. [ADR 0269](docs/adr/0269-apply-font-editor-batches-through-ktav.md)

Select an imported font under “取り込み” to preview it with Sofel in the details pane. Edit the sample text and switch fonts to compare them with the same text. [ADR 0180](docs/adr/0180-preview-imported-fonts.md)

The “絵文字” section of the composite-font form lets you choose a compatible monochrome emoji font. On macOS, expand “この Mac でプレビュー” to draw a sample from Apple Color Emoji with a compatible ktav. Previewing an emoji leaves the composite recipe unchanged. [ADR 0268](docs/adr/0268-preview-local-emoji-separately-from-composition.md)

Select a composite font in Shared Assets and expand “レシピ” to see the source font IDs and adjustments. New composite fonts are saved under the shared library’s `fonts/composites/` folder.

To remove an asset from the shared library, right-click its row in the Library and choose “ゴミ箱に移す”. Only that row is moved, together with the license documents or recipe kept in its folder. Projects that use the asset may no longer find it. Choose “戻す” in the notification or in the sidebar’s trash to put it back in the same place. If the shared library has changed or the place is taken, Aleph tells you why and keeps the item in the trash. A template whose sheets are open stays until you close their tabs. [ADR 0173](docs/adr/0173-trash-shared-assets-from-the-library.md)

With page refresh on save enabled, ⌘S refreshes the PDF preview immediately when the saved content changes. Autosave waits for five seconds of idle time and skips rendering if the pages already match.

Changes to a project's Emet files or its root `manifest.toml` and `style.toml` refresh its text and page previews. Aleph also picks up changes saved by another editor, even when the changed file is closed in Aleph. Page refresh follows the same setting and waits for the end of the idle period on external changes.

Scroll inside a PDF or image tab when its contents extend below the visible area.

Choose “見開き” (Facing pages) in the page or PDF preview to see the trim pages in left- or right-bound order. “ノドの警告” (Gutter warnings) overlays a guide of the width you enter in millimetres. The check reads “未検査” (Not checked) while element positions are unavailable. [ADR 0271](docs/adr/0271-show-facing-pages-and-gutter-warnings.md)

Right-click the library, preview, plot, diff or font specimen tab and choose “移動と表示” → “別ウィンドウで開く” (Open in a separate window) to move it into a window of its own. Choose “タブに戻す” (Return to tab) or close that window to put the tab back where it was. A diff in its own window still opens files in the main window, and a font specimen there follows the sample text you type in the main window.

A tab of text sheets, such as a manuscript, or of a PDF or an image can move to a window of its own in the same way. Write in that window while the main window shows a preview or other sheets. Diagnostics, completion and hover work there through the main window's Golem LSP connection. Edits made in both windows at the same time are merged without losing what you typed, and ⌘S in that window saves the sheet. The window stays open when the main window is reloaded. [ADR 0196](docs/adr/0196-move-sheet-tabs-to-a-separate-window.md)

Switch sheets to read from the start of the selected chapter in the text preview. This also works in a separate window. Scrolling the preview while it loads cancels the move. [ADR 0238](docs/adr/0238-scroll-preview-to-the-selected-source-file.md)

The text and page previews keep your scroll position when the same content target refreshes, both in the tab and in a separate window. The position is measured in pixels from the reading start.
If the preview shows an error message in place of the content, drag to select the message and press ⌘C to copy it.

The preview of Golem's typeset pages loads only the pages in view and the two pages before and after them, and unloads pages that are ten or more pages away, so long manuscripts stay light. While a page is loading it shows as a blank page of the right size, so the scroll position does not jump. If a page outside the view cannot be loaded, that page says so and the others stay. [ADR 0187](docs/adr/0187-light-page-previews-and-recover-from-webview-crashes.md)

On macOS, if a window's web view stops (for example, under the memory load of a very long page preview), Aleph reloads that window and shows one error notification in it. Unsaved changes may go back to the last autosave.

On macOS, a window can also stay blank when the system's graphics process for web views stops answering under heavy load. If a visible window's page has not answered for 30 seconds, Aleph ends the stuck graphics process, which often brings the window back without reloading it. If that does not help, Aleph ends the window's web view process, so the window reloads and shows the notification above; after a few tries it gives up and only writes to the log. [ADR 0226](docs/adr/0226-recover-webviews-stuck-on-a-lost-gpu-process.md)

Select text and press ⌘C to copy individual passages from Problems, the text preview, or an assistant response. The copy buttons copy the filtered Problems list, the displayed preview text, or a single assistant response as plain text.

The writing checks for `.gm`, `.md`, and `.txt` skip absolute HTTP and HTTPS URLs with a host, including URLs enclosed in angle brackets.
In `.gm`, the writing checks skip Golem number shorthand such as `##1##` and `##3:tcy##`. Prose slots are still checked.
As an experiment, Settings → “実験的な機能” (Experimental features) → “panini” can also check `.gm`, `.md`, and `.txt` sheets with [panini](https://github.com/tett23/panini-lint). The hover of panini’s P02005 (a long distance between a modifier and the word it modifies) also shows the dependency structure of that sentence. It is off by default and needs a `panini` executable in `~/.local/bin`, Homebrew, or your login shell’s `PATH`, or one chosen in the same section. It may change or be removed in a future release.

When panini checks are enabled, click a line number or run “カーソルの行の係り受けを表示” (Show dependencies for the caret’s line, ⇧⌘U on macOS) to read the dependency trees for that source line. The hover uses the current text, including unsaved edits. [ADR 0240](docs/adr/0240-show-panini-dependencies-from-line-numbers.md)

After a manual build, click the build status to read its command and output. The success notification can reveal the project’s output folder in Finder.
The file tree shows each project’s `build/` folder with every file in it, so outputs such as PDFs can be handed to other applications: drag rows out of the window, choose “コピー” (copy) under “ファイル操作” in the right-click menu and paste in Finder, or choose “書き出し” → “zip で書き出す…” (export as zip) on a folder or a project. The zip writes its file names in UTF-8, normalized to NFC and flagged as UTF-8, and leaves out `.DS_Store` and `.git`.

Run “見た目の回帰” (Visual regression) from the command palette to open a local Golem `visual-diff` folder or compare two PDFs with shem. Switch between side-by-side, overlay, and difference views. Zoom and scroll together to examine the same point in both pages. [ADR 0253](docs/adr/0253-visual-regression-viewer.md)

A Golem report keeps the CI verdict when a page image is missing and marks the image comparison as incomplete. Fields the report did not record are labeled “記録なし” (not recorded). When you compare two PDFs directly, Aleph shows the shem version, rendering conditions, and both PDFs’ SHA-256 hashes for that comparison. [ADR 0261](docs/adr/0261-distinguish-visual-report-metadata-from-pdf-comparisons.md)

Press the error, warning or other count beside the “問題” (Problems) tab in the bottom panel to show only diagnostics of that severity; press the same count again to show them all.
Click a diagnostic row once in Problems to open its location in the editor. You can also focus the row’s Open button with Tab and press Enter. Drag or double-click the diagnostic text to select it for copying. [ADR 0239](docs/adr/0239-open-editor-locations-from-problem-rows.md)

The Problems panel currently shows font and frame diagnostics with the usual location navigation. Actions such as retrieving a font or highlighting overflow frames require tool support and the corresponding diagnostic data, including pinned font details or positions from the current layout. [ADR 0262](docs/adr/0262-stage-problem-row-navigation-and-tool-diagnostics.md)

A problem row that has a Golem diagnostic code starts with ▸; press it to show `golem explain` for that code under the row, and press ▾ to hide it again.

Closing a notification that stays on screen marks it as seen and updates the unread count on the “通知” (Notifications) tab in the bottom panel.
This also works in separate page preview and plot windows.
Closed notifications stay in the main window’s history.
When two or more notifications are on screen, “すべて閉じる” (close all) above them closes them all at once, as their close buttons would.
The same notification given again while it is on screen stacks onto it and shows how many times it was given, such as “3 件” (3 times).

A notification with a long message shows its first six lines with “すべて表示” (show all) below them. When opened, a message too tall for the window scrolls inside the notification, and the notifications scroll together when they do not fit the window, so the close button stays on screen.

As an experiment, the assistant in the bottom panel takes a request in plain words, such as "widen the line pitch a little", and proposes edits to the focused sheet (or the selection) with an explanation and a diff. Nothing changes until you press “適用” (apply). If the workspace has uncommitted changes, Aleph first offers to commit them, then applies, saves, and opens the diff tab. The ribbon's “差分” (diff) button shows the workspace's changes against the last commit at any time.
Choose “原稿全体” (Whole manuscript) to review the chapters in manifest order. Aleph splits manuscripts that exceed the available context and reports any passages it could not process; a sheet or selection too long for one request is split by paragraphs in the same way. The local connector selects its context length automatically, within the limit you set. When the model handles less than that limit, the settings show the shorter limit and why.
By default the assistant runs Qwen3.5-4B on your Mac with the bundled `llama-server`, and sends nothing outside. The other three models of the list can be downloaded from the settings. Claude Code and Codex can also be chosen when they are installed; they send the request, the target text and the manual excerpts to Anthropic or OpenAI with your own account, so Aleph asks once before using each. If they fail, Aleph asks the local model instead and says so.

The local model starts only when you send a request to the local connector. For Golem files, that request also loads the bundled Golem material, including Emet and the diagnostic-code index. The model stops sixty seconds after the last request to free its memory, and the next request starts it again. Local Qwen can reference text files in the project of the selected sheet. The response shows the relative paths and line ranges it used.

Select text in the editor to highlight up to 10,000 other exact, case-sensitive matches in the same sheet. Matches can occur inside words, and selections can include spaces and line breaks. The match outlines update without moving or rewrapping the text.

Golem, Markdown, and plain-text sheets default to 40 characters per line when neither the editor settings nor the project specifies a line length. Emet uses an editing width of up to 100 monospaced columns. Open the page preview to check where pages break. [ADR 0165](docs/adr/0165-size-the-editor-by-document-kind.md)

In a project's `.gm` sheets, the editor wraps lines with the kinsoku (line-breaking) and hanging punctuation settings that Golem resolves from the project's `style.toml`, and it reads them again when you save `style.toml`. `.gm` sheets outside a project, `.md`, and `.txt` use Golem's defaults. This needs a Golem with the `kinsoku` command. The bundled Golem 0.1.0-rc4 does not have it, so choose a newer Golem in the settings; until then the editor uses the defaults.

In the project's root `style.toml`, press Ctrl+Space or start typing a key or value to see suggestions from Golem. With a compatible Golem, the editor shows composite font display names beside their role names. The editor inserts the role name when you choose a font.

In the settings, each of the Golem, shem, ktav, and Sofel rows has “選択” (choose), “再読み込み” (reload) and “デフォルトに戻す” (back to default). After installing a new Golem at the same path, press “再読み込み” to use it without restarting Aleph: the language server connections start again with the new binary. “デフォルトに戻す” clears the path, so Aleph searches the bundled copy, `~/.local/bin`, Homebrew and PATH again.

Choose the app's appearance under “一般” (General) → “外観” (Appearance) in the settings: “OS に合わせる” (match the OS, the default), “ライト” (light), or “ダーク” (dark). Light and dark stay fixed when the OS appearance changes. The saved choice applies to the main window and to the separate text preview, page preview, and plot windows. Windows opened later use it too, and it is kept after a restart. It changes only the app's colors, not the manuscript, the typesetting colors, or exported PDFs.

In the text editor, press Escape or Control-E to dismiss suggestions. With suggestions closed, Control-E moves to the end of the logical line. Each shortcut’s context can be changed in the key binding settings.

Above a pane that shows a Golem sheet, the formatting toolbar inserts Golem's notation: ruby, emphasis dots (kenten), strong, bold, tate-chu-yoko, paragraph alignment, and character styles from the project's `style.toml`. Each item wraps the selected text, or inserts an empty frame at the caret, as one undoable step. Alignment wraps the paragraphs in a fenced `@style … align="…"`, and “揃えを外す” (remove alignment) takes that wrapper off. Strikethrough and underline are character styles; when `style.toml` has none, the toolbar offers to add one and changes `style.toml` only after you confirm. Hide the toolbar under Settings → Editor, and bind keys to the `format.*` commands in the key binding settings. [ADR 0191](docs/adr/0191-editor-formatting-toolbar.md)

Open sheets in the same project share one Golem language server for editing. Aleph waits for the old process to exit before starting its replacement. [ADR 0177](docs/adr/0177-prevent-duplicate-golem-language-servers.md)

In a Golem manuscript or an Emet file, right-click a command or selection and open “コードアクション” (Code actions) to see the edits offered by Golem LSP. Press Shift+F10 to open the menu at the caret. Where Golem supports the operation, you can open “シンボル” (Symbols) to go to a definition or type definition, show references, or rename a symbol. Hover over a name to see the type or kind reported by Golem.

Golem also provides completion, hover, and symbol operations for supported names in the project’s top-level `style.toml` and `manifest.toml`.

Text sheets open in the Canvas editor, whether a tab holds one sheet or several chapters, and in a separate sheet window too. CSV and TSV sheets open as an editable table, where “行を足す” (Add row) appends an empty row. [ADR 0236](docs/adr/0236-make-the-canvas-editor-the-only-editor.md)

The plot and ordinary CSV and TSV sheets share the same converter. A cell edit updates the sheet’s text as you type. [ADR 0264](docs/adr/0264-share-the-rust-delimited-text-codec-in-the-webview.md)

URLs in Golem, Markdown, and plain text use a monospace font at the surrounding text size. [ADR 0241](docs/adr/0241-use-monospace-for-url-text-in-the-editor.md)

In Settings, drop-down selectors and numeric fields use the same control height.

In Canvas, horizontal text and line numbers share one left margin.
Selecting text outlines its other exact matches in the same sheet, up to 10,000.
Japanese conversion appears inline and uses the system candidate controls. In horizontal writing, the rest of the line keeps its own fonts and colors while you convert, and the unconverted text takes the font and color of the characters on both sides of the caret when they match, or the editor font otherwise. [ADR 0218](docs/adr/0218-keep-glyph-styles-while-composing-and-editing-tokens.md)
Canvas accepts the standard macOS editing keys: Command-A, Control-A and Control-E, Control-F, Control-B, Control-N and Control-P, Control-D, Control-H and Control-K, Option-Delete, and Command-Delete. Add Shift to a movement key to extend the selection.
Command-F opens the find-and-replace panel, and Command-C copies the whole selection, even across lines.
Click outside a context menu to close it and continue at the clicked position.
Fenced code blocks use the bundled IBM Plex Mono Regular and keep the text editor’s font size.

To format the open Golem or Emet sheet in Canvas, choose “整形” (Format) from the toolbar’s “…” menu or the command palette, or press Option-Shift-F.
If the status bar shows “LSP 停止” (LSP stopped), hover over it for the steps to reload Golem.

Settings → Editor has “読み上げに合わせる” (Follow the screen reader) for screen readers such as VoiceOver. When it is on, the screen reader can read up to ten lines before and after the caret in Canvas, and it describes the caret’s line: whether lines were added, changed, or deleted there, and how many problems it has. Command-Option-Period and Command-Option-Comma move to the next and previous problem, Command-Option-] and Command-Option-[ move to the next and previous changed line, and Command-Shift-I opens the hover at the caret. The screen reader announces where each command moved, or that there is nothing to move to. A hover opened from the keyboard takes the focus, so Tab reaches its buttons, and Escape returns to the text with the caret where it was. “変更内容を表示” (Show changes) and “差分タブで開く” (Open in diff tab) in the command palette act on the caret’s line. [ADR 0197](docs/adr/0197-canvas-editor-accessibility.md)

Use “ピン止め” (Pin) on a diagnostic, LSP explanation, or change hover to keep it open while you scroll the editor. Drag the heading or focus it and use the arrow keys to move the hover. Scroll the contents to read a long explanation, then press Escape or click “閉じる” (Close). [ADR 0237](docs/adr/0237-pin-move-and-scroll-editor-hovers.md)

When the Japanese input method uses Escape to cancel conversion, that press cancels only the conversion.
For example, you can continue typing the name of a new sheet in the same dialog.
A separate press of Escape after conversion ends performs the usual action.

The diff tab and Git panel mark changed characters inline, including in Japanese text. Removed text has a strikethrough, and added text is underlined.

When the tabs of a pane do not fit, the tab bar scrolls sideways instead of shrinking the tabs. Scroll it with the mouse wheel or a sideways trackpad swipe; a shadow shows on the side where tabs are hidden, and the selected tab is always scrolled into view. The “+” button stays at the right end.

Hover over a change marker next to the editor's line numbers to see the before and after text. Click the marker or its “詳細” (details) button to open that sheet's diff, including unsaved edits at the moment of the click. The diff tab's “ワークスペース全体の差分” button returns to the saved workspace changes.

Aleph bundles Git support through libgit2. Its Git panel initializes repositories, shows changes and history, and commits, pushes, and pulls without requiring a Git executable. The Git section of the app settings edits your global author name and email; because this changes every repository, Aleph asks for confirmation in a native dialog before it saves. [ADR 0204](docs/adr/0204-keep-git-metadata-and-global-identity-out-of-webview-writes.md) Use a project's gear button or the Git panel to edit the identity of a particular repository.

For push and pull, configure a tracking branch on an SSH or HTTPS remote. SSH uses your agent and verifies the server against your known hosts. HTTPS verifies the server certificate and asks for a username and password or token when the server requires them.

The **Font specimens** ribbon panel lists a project’s font files.
Open a font from the list to see its specimen in an editor tab. Press “全フォントを並べる” (show all fonts) to compare every font of the project in one tab with the same sample; pressing it again returns to that tab. [ADR 0130](docs/adr/0130-preview-all-project-fonts-in-one-tab.md)
The file tree also shows font files. Click a font in a project to open its specimen tab. [ADR 0184](docs/adr/0184-keyboard-and-fonts-in-the-file-tree.md)
Edit the sample in the sidebar to update every open specimen of that project.

To find the variants of a character, select that one character in the editor. Then choose “異体字を探す” (find variants) under “文字と組版” (Type and layout) in the right-click menu or from the command palette. The panel lists the variation sequences that the Unicode IVD registers for the character and the variant characters that Unihan relates to it. Sofel draws them in the `ja` font of `[fonts.body]` in the project’s `style.toml`, and the candidates that font cannot set are faint. Choose a candidate to replace the character. An IVD candidate writes the variation selector right after the character, and a Unihan candidate writes the other character. Outside a project, or without that font, the panel shows the candidates in the screen font and makes none of them faint. Aleph bundles the table of variants with the licenses of its sources. [ADR 0192](docs/adr/0192-find-variant-characters.md)

Right-click a sheet, tab, or selection to see the actions available for that target.
Control-click does the same on macOS. In the editor, file tree, and tabs, click a group or press Right Arrow to show its actions in the same menu. Choose “戻る” (Back) or press Left Arrow to return. Escape closes the whole menu. [ADR 0257](docs/adr/0257-drill-down-context-menus.md)

Under Settings → “ツールバーとメニュー” (Toolbar and menus), you can add any command to the toolbar, remove or reorder the toolbar's items, and put separators between them. The title always stays and takes the width the other items leave. In the same place, choose commands to add at the end of the right-click menus of the editor, the file tree, and the tabs. Reorder an item by dragging it, or by focusing it and pressing Option-↑ or Option-↓. A command chosen from the toolbar or a menu runs as it does from the command palette, on the sheet or selection you have at that moment. When a command cannot run, its toolbar item is greyed out and the menus leave it out. “既定に戻す” (Reset) restores a list. [ADR 0199](docs/adr/0199-customize-the-toolbar-and-context-menus.md)

Choose “グループを追加” (Add group) to group related commands at the end of a context menu. Drag an item onto the group or use Option-Right Arrow on an item next to it. “グループを解除” (Dissolve group) returns the group’s commands to its parent. [ADR 0257](docs/adr/0257-drill-down-context-menus.md)

## Status

The first version is implemented: one editor for horizontal and vertical writing, golem lsp, previews of the text and the pages, saving and Git, goals and notes, the plot and its Gantt chart, the shared library, diagnostics and search, building the project, and the conversion from Markdown.

Aleph plugins are **experimental** and may be removed in a future release. Each Aleph plugin runs in a sandboxed frame and uses messages to register commands, a status display, and save notifications. With API 2, a plugin can also add items to the status bar and to the right-click menus of sheets and files, and show more file extensions in the file tree. Aleph draws these items as plain text. A plugin can also add a tab to the bottom panel, which the plugin draws in a sandboxed frame of its own. A right-click menu item can open the chosen file in another app; you choose that app in the settings, for each plugin and extension. Aleph asks before sharing sheet information with a plugin and remembers the decision until Aleph quits.

Each decision is an ADR (Architecture Decision Record) under [docs/adr/](docs/adr/), and the current behaviour is in [docs/specifications.md](docs/specifications.md). The names of the elements of the screen, such as the sidebar, the right sidebar and the bottom panel, are in [docs/glossary.md](docs/glossary.md).
It targets macOS on Apple Silicon first.

## Running

Install Node.js (the latest LTS), Rust, and [Golem](https://github.com/tett23/golem) and [shem](https://github.com/tett23/shem) (or let Aleph use the copies bundled by `scripts/bundle-tools.sh`).
`rust-toolchain.toml` at the root of the repository fixes the Rust version, and rustup installs that version with rustfmt, clippy, and the `wasm32-unknown-unknown` target.

```sh
npm ci
npx tauri dev
```

When packaging Aleph for macOS on Apple Silicon, Tauri fetches and verifies ktav. The app includes the ktav and Sofel executables and their license documents.

To build the app with golem, shem, llama-server, the default assistant model (Qwen3.5-4B, about 2.7 GB to download), and the Golem manual inside it:

```sh
sh scripts/bundle-tools.sh
npx tauri build
```

When updating the bundled Golem on Apple Silicon, run `sh scripts/check-golem-specimen.sh /tmp/aleph-specimen-report` with a new report directory. The command records the pinned Golem’s exit codes, diagnostics, and text outputs. The Golem manuscript mode requires a successful font-shaping check and an isolated build. [ADR 0267](docs/adr/0267-probe-golem-capabilities-for-font-specimens.md)

A debug build (`npx tauri dev` or `npx tauri build --debug`) shows a `dev` mark at the left of the toolbar.
All builds read the same settings.

## Development

The checks CI runs:

```sh
npx tsc --noEmit
npm test
(cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test)
```

CI also runs, on macOS, the fixture pages in a WKWebView and the ignored Rust tests that need the Git transport servers or the bundled Golem:

```sh
sh scripts/check-fixtures-webkit.sh
sh scripts/run-ignored-adr-tests.sh
```

CI skips these checks when a change touches only documentation (README, CONTRIBUTING, the ADRs, the specification and the other files under `docs/` that `scripts/docs-only.sh` lists). The ADR and translation checks run on every change.

Install [adr-guard](https://github.com/tett23/adr-guard) v0.14.0 or later, and enable the git hooks in each clone.

```sh
cargo install --git https://github.com/tett23/adr-guard --tag v0.14.0
git config core.hooksPath .githooks
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for how changes are made.

`npm run dev` and `npm run build` build the Canvas engine's Wasm first with
`sh scripts/build-canvas.sh`, so every build carries the editor.

To compare Canvas with the prototype on macOS, build both engines with
`sh scripts/build-canvas.sh` and `sh scripts/build-canvas-prototype.sh`.
Then run `sh scripts/bench-editor-webkit.sh` to get the WKWebView measurements as JSON.
The macOS CI job publishes the same report. [ADR 0260](docs/adr/0260-compare-prototype-against-the-production-canvas.md)

### Font library acceptance on macOS

Run the font acceptance tab from the repository root with a test library and a
ktav build that supports emoji preview, font composition, and `font batch inspect`.
The library catalog must contain a compatible monochrome emoji face and a
managed face with a known glyph ID.

```sh
npm run qa:fonts -- /path/to/test-library /path/to/ktav
```

The launcher copies the catalog into a temporary library and creates a new Aleph
profile for the run. It prints both paths so you can inspect composition output
and remove the profile and library after the test.
[ADR 0270](docs/adr/0270-isolate-the-font-library-acceptance-fixture.md)

## License

[MIT](LICENSE)
