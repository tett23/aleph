// The glossary's invariants (docs/adr/0082): the names of docs/glossary.md against the UI
// strings of app/, the specification, and the code of app/ and src-tauri/src.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { codeNames, cssSelectors, parseTable, quoted, stripComments, uiStrings, usesOf } from "./glossary-check.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (p: string) => readFileSync(root + p, "utf8");
const ADR = "docs/adr/0082-ui-names-and-glossary.md";
const ADR_0087 = "docs/adr/0087-preview-in-a-tab.md";
const ADR_0088 = "docs/adr/0088-diff-tab-and-commit-before-applying.md";
/** The one module that may hold the old names: the table that reads them as the new ones. */
const LEGACY = "app/legacy-names.ts";

const glossary = () => parseTable(read("docs/glossary.md"));

const files = (dir: string, ext: RegExp): string[] =>
  readdirSync(root + dir).flatMap((f) => {
    const p = `${dir}/${f}`;
    if (statSync(root + p).isDirectory()) return f === "fixtures" ? [] : files(p, ext);
    return ext.test(p) && !/\.test\.ts$/.test(p) ? [p] : [];
  });

/** The UI strings of every source of app/, with the file each came from. */
const appStrings = () => files("app", /\.ts$/).flatMap((p) => uiStrings(read(p)).map((s) => ({ p, s })));

// ---- the extractor

test("ADR 0082 I1, I2: titles, labels and placeholders are UI strings, with their template parts dropped", () => {
  const src = 'const a = `<span class="iconbtn ${on ? "on" : ""}" data-tb="right" title="右サイドバー">${icon("x")}</span>`;\n' +
    'add({ id: "view.bottomPanel", label: "下部パネル" });\n' +
    "add({ label: `右サイドバー：${label}` });\n" +
    '<input placeholder="検索">';
  assert.deepEqual(uiStrings(src).sort(), ["右サイドバー", "下部パネル", "右サイドバー：", "検索"].sort());
});

test("ADR 0082 I1, I2: the text outside the tags of an HTML template is a UI string", () => {
  assert.deepEqual(uiStrings('h(`<div class="phead2"><span class="tab" data-tab="problems">問題</span><span>通知${badge}</span></div>`)'), ["問題", "通知"]);
});

test("ADR 0082 I2: comments are not UI strings", () => {
  const src = '// the 問題のパネル\n/* 右のパネル */\nconst x = 1; // label: "問題のパネル"\nh(`<!-- 右のパネル --><b>本文</b>`)';
  assert.deepEqual(uiStrings(src), ["本文"]);
});

test("ADR 0082 I2: class names and attribute names are not UI strings", () => {
  const src = '`<div class="問題のパネル" data-右のパネル="1" aria-label="x"><span>文</span></div>`';
  assert.deepEqual(uiStrings(src), ["文"]);
});

test("ADR 0082 I2: a URL in a string is not taken for a comment", () => {
  assert.deepEqual(uiStrings('const u = "https://example.com"; add({ label: "開く" })'), ["開く"]);
});

// ---- the tables

test("ADR 0088 I9: the glossary's names are ADR 0087 I7's (ADR 0082's table without the preview area, with the preview tab and the followed tab), with the diff tab after the followed tab, ADR 0081's assistant tab after the build log tab, and ADR 0089's connector row and revoke button after the settings dialog", () => {
  const adr = parseTable(read(ADR), "決める名前").map((r) => r["正式な名前"]);
  const added = parseTable(read(ADR_0087), "テストと文書");
  assert.deepEqual(added.map((r) => r["正式な名前"]), ["プレビューのタブ", "映すタブ"]);
  const diff = parseTable(read(ADR_0088), "文書");
  assert.deepEqual(diff.map((r) => r["正式な名前"]), ["差分のタブ"]);
  const at = adr.indexOf("プレビューの領域");
  assert.ok(at >= 0);
  const pinned = [...adr.slice(0, at), ...added.map((r) => r["正式な名前"]), ...diff.map((r) => r["正式な名前"]), ...adr.slice(at + 1)];
  // ADR 0081 (下部パネルのタブ): its implementation adds the assistant tab to the glossary, after the bottom panel's last tab
  const log = pinned.indexOf("ビルドログのタブ");
  assert.ok(log >= 0);
  const withAssistant = [...pinned.slice(0, log + 1), "アシスタントのタブ", ...pinned.slice(log + 1)];
  // ADR 0089 (文書): its implementation adds the connector row and its button, after the settings dialog that holds them
  const settings = withAssistant.indexOf("設定のダイアログ");
  assert.ok(settings >= 0);
  const withConnectors = [...withAssistant.slice(0, settings + 1), "コネクタの行", "承認を取り消す", ...withAssistant.slice(settings + 1)];
  // ADR 0191 (置く場所): its implementation adds the formatting toolbar, after the pane it sits on
  const pane = withConnectors.indexOf("ペイン");
  assert.ok(pane >= 0);
  const withToolbar = [...withConnectors.slice(0, pane + 1), "書式のツールバー", ...withConnectors.slice(pane + 1)];
  // ADR 0322 (実装すること): its implementation adds the sample books item of the library, after the revoke button
  const revoke = withToolbar.indexOf("承認を取り消す");
  assert.ok(revoke >= 0);
  const want = [...withToolbar.slice(0, revoke + 1), "見本の本", ...withToolbar.slice(revoke + 1)];
  assert.deepEqual(glossary().map((r) => r["正式な名前"]), want);
  // the three rows are the ADRs', cell by cell (the glossary's columns in the same order, by position)
  const rows = glossary().filter((r) => [...added, ...diff].some((x) => x["正式な名前"] === r["正式な名前"]));
  assert.deepEqual(rows.map((r) => Object.values(r)), [...added, ...diff].map((r) => Object.values(r)));
});

// ADR 0081
test("the assistant tab's row names the bottom panel tab of app/assistant/mount.ts and its command", () => {
  const row = glossary().find((r) => r["正式な名前"] === "アシスタントのタブ");
  assert.ok(row);
  assert.deepEqual(quoted(row["画面の文言"]), ["アシスタント"]);
  assert.match(row["コードの名前"], /data-tab="assistant"/);
  assert.match(row["コードの名前"], /assistant\.open/);
  assert.ok(read("app/problemsmount.ts").includes('data-tab="assistant"'));
  assert.ok(read("app/assistant/mount.ts").includes('"assistant.open"'));
});

// ADR 0089
test("the connector row and its button name the code of app/assistant/models.ts", () => {
  const row = glossary().find((r) => r["正式な名前"] === "コネクタの行");
  assert.ok(row);
  assert.deepEqual(quoted(row["画面の文言"]), []);
  assert.match(row["コードの名前"], /connectorRowHtml/);
  const revoke = glossary().find((r) => r["正式な名前"] === "承認を取り消す");
  assert.ok(revoke);
  assert.deepEqual(quoted(revoke["画面の文言"]), ["承認を取り消す"]);
  assert.match(revoke["コードの名前"], /data-revoke/);
  assert.match(revoke["コードの名前"], /assistant_revoke/);
  const src = read("app/assistant/models.ts");
  assert.ok(src.includes("export const connectorRowHtml"));
  assert.ok(src.includes("data-revoke="));
  assert.ok(read("src-tauri/src/lib.rs").includes("fn assistant_revoke("));
});

// ADR 0191
test("the formatting toolbar's row names the code of app/editor/format-toolbar.ts", () => {
  const row = glossary().find((r) => r["正式な名前"] === "書式のツールバー");
  assert.ok(row);
  assert.match(row["コードの名前"], /\.format-toolbar/);
  const src = read("app/editor/format-toolbar.ts");
  assert.ok(src.includes("data-format="));
  assert.ok(src.includes('"format.ruby"'));
  assert.ok(read("app/editor/panes.ts").includes('class="format-toolbar"'));
});

// Reads through file URLs, which resolve on Windows as well as on macOS and Linux.
const urlFiles = (dir: URL): URL[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return e.name === "fixtures" ? [] : urlFiles(new URL(`${e.name}/`, dir));
    return e.name.endsWith(".ts") && !e.name.endsWith(".test.ts") ? [new URL(e.name, dir)] : [];
  });

test("ADR 0322 I1: the glossary rejects 用途別 for the sample books item, and no UI string of app/ uses it", () => {
  const row = parseTable(readFileSync(new URL("../docs/glossary.md", import.meta.url), "utf8")).find((r) => r["正式な名前"] === "見本の本");
  assert.ok(row);
  assert.deepEqual(quoted(row["画面の文言"]), ["見本の本"]);
  assert.deepEqual(quoted(row["使わない名前"]), ["用途別"]);
  const sources = urlFiles(new URL("./", import.meta.url));
  assert.ok(sources.length > 0);
  const strings = sources.flatMap((u) => uiStrings(readFileSync(u, "utf8")).map((s) => ({ u: u.href, s })));
  assert.deepEqual(strings.filter((x) => x.s.includes("用途別")), []);
});

test("ADR 0082 I1: every UI wording of the glossary appears among the UI strings of app/", () => {
  const strings = appStrings().map((x) => x.s);
  const missing = glossary().flatMap((r) => quoted(r["画面の文言"]).filter((w) => !strings.some((s) => s.includes(w))));
  assert.deepEqual(missing, []);
});

test("ADR 0082 I1: the bottom panel's wording appears in app/problemsmount.ts", () => {
  assert.ok(uiStrings(read("app/problemsmount.ts")).some((s) => s.includes("下部パネル")));
});

test("ADR 0082 I2: no name the glossary rejects appears among the UI strings of app/", () => {
  const strings = appStrings();
  const banned = glossary().flatMap((r) => quoted(r["使わない名前"]));
  assert.ok(banned.length > 0);
  assert.deepEqual(strings.filter((x) => banned.some((b) => x.s.includes(b))), []);
});

test("ADR 0082 I2, A2: no name the glossary rejects appears in the specification", () => {
  const spec = read("docs/specifications.md");
  const banned = glossary().flatMap((r) => quoted(r["使わない名前"]));
  assert.deepEqual(banned.filter((b) => spec.includes(b)), []);
});

test("ADR 0082 I3: the official names differ from each other, and so do the English names", () => {
  const rows = glossary();
  const dup = (xs: string[]) => xs.filter((x, k) => xs.indexOf(x) !== k);
  assert.deepEqual(dup(rows.map((r) => r["正式な名前"])), []);
  assert.deepEqual(dup(rows.map((r) => r["英語の名前"])), []);
});

test("ADR 0082 I3: a repeated name is found", () => {
  const md = "| 正式な名前 | 英語の名前 |\n| --- | --- |\n| パネル | Panel |\n| パネル | Panel |\n";
  const names = parseTable(md).map((r) => r["正式な名前"]);
  assert.notEqual(new Set(names).size, names.length);
});

// ---- the old code names

/** The old names: the glossary's column and the ADR's renaming table. */
const oldNames = () => [
  ...glossary().flatMap((r) => codeNames(r["今のコードの名前"])),
  ...parseTable(read(ADR), "コードの名前を直す").flatMap((r) => codeNames(r["今の名前"])),
];

test("ADR 0082 I4: the old names are read from both tables", () => {
  const names = oldNames();
  for (const n of ["ctx.left", ".problems-panel", "LeftPanel", "showLeft", "view.problems", "view.right.<パネル>", "notes"]) assert.ok(names.includes(n), n);
});

test("ADR 0082 I4: no old name is used in app/ or src-tauri/src outside the module that reads them", () => {
  const names = oldNames();
  assert.ok(existsSync(root + LEGACY));
  const sources = [
    ...files("app", /\.ts$/).filter((p) => p !== LEGACY && p !== "app/glossary-check.ts").map((p) => ({ p, kind: "ts" as const, src: read(p) })),
    { p: "app/style.css", kind: "css" as const, src: read("app/style.css") },
    { p: "index.html", kind: "ts" as const, src: read("index.html") },
    // Rust: the code before its tests
    ...files("src-tauri/src", /\.rs$/).map((p) => ({ p, kind: "rs" as const, src: read(p).split("#[cfg(test)]")[0] })),
  ];
  const left = sources.flatMap(({ p, kind, src }) => names.flatMap((n) => usesOf(n, src, kind).map((u) => `${p}: ${n}: ${u}`)));
  assert.deepEqual(left, []);
});

test("ADR 0082 I4: old names are found in classes, selectors, ctx keys, types and command ids", () => {
  assert.ok(usesOf(".problems-panel", '`<div class="problems-panel" hidden></div>`', "ts").length);
  assert.ok(usesOf(".side", 'root.querySelector(".side")', "ts").length);
  assert.ok(usesOf(".side", ".side.hidden, .x { color: red }", "css").length);
  assert.ok(usesOf("ctx.left", "ctx.left.files = {}", "ts").length);
  assert.ok(usesOf("LeftPanel", "type X = LeftPanel;", "ts").length);
  assert.ok(usesOf("view.right.<パネル>", "id: `view.right.${panel}`", "ts").length);
  assert.ok(usesOf("view.problems", 'id: "view.problems"', "ts").length);
  assert.ok(usesOf("data-tb=\"more\"", 't.dataset.tb === "more"', "ts").length);
  assert.ok(usesOf("left", 'dispatch({ type: "left", panel })', "ts").length);
  assert.ok(usesOf("notes", '<span data-tab="notes">', "ts").length);
});

test("ADR 0082 I4: new names and look-alikes are not taken for old names", () => {
  assert.deepEqual(usesOf(".side", '`<div class="sidebar">` .sidebar el.style.side', "ts"), []);
  assert.deepEqual(usesOf(".right", "rect.right; style.right = 0", "ts"), []);
  assert.deepEqual(usesOf(".status", "ctx.status.push(f)", "ts"), []);
  assert.deepEqual(usesOf(".tree", ".file-tree .r { padding: 0.5px }", "css"), []);
  assert.deepEqual(usesOf("openSettings", "openSettingsDialog(ctx)", "ts"), []);
  assert.deepEqual(usesOf("view.problems", "ctx.view.bottomPanel", "ts"), []);
  assert.deepEqual(usesOf("ctx.left", "// ctx.left was the old name", "ts"), []);
  assert.deepEqual(usesOf("left", "el.style.left = 0; text-align: left", "ts"), []);
  assert.deepEqual(usesOf("ctx.left", "const r = { left: c.left, top: c.top };", "ts"), []);
  assert.deepEqual(usesOf(".status", "Command::new(x)\n    .status()", "rs"), []);
  assert.ok(usesOf(".status", 'format!("<div class=\"status\">")', "rs").length);
});

test("ADR 0082 I4: a style sheet's selectors are read without its blocks and comments", () => {
  assert.equal(cssSelectors("/* .x */ .a { color: red } @media (x) { .b { y: 0 } }").replace(/\s+/g, " ").trim(), ".a ; @media (x) ;");
  assert.equal(stripComments("a // b\nc"), "a \nc");
});
