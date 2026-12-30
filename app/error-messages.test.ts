// ADR 0189 I1: the texts that reach the screen, in each reviewed kind, are those of the list in
// docs/specifications.md, "エラーと警告の文", after both sides' insertions become one mark.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { normalizeCode, normalizeListed, parseKinds, screenTexts } from "./error-messages-check.ts";
import { INTERNAL_REPORT } from "./messages.ts";
import { runProvider } from "./dictionary.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (p: string) => readFileSync(root + p, "utf8");
const kinds = parseKinds(read("docs/specifications.md"));
const listed = (name: string) => kinds.find((k) => k.name === name)?.texts.map(normalizeListed) ?? [];

test("ADR 0189 I1: the reviewed kinds are listed, each with its files and texts", () => {
  assert.deepEqual(kinds.map((k) => k.name), ["ファイル", "Git", "Golem と LSP", "道具の実行ファイル", "範囲の制限", "アシスタント", "ライブラリ", "プラグイン", "フォント", "書き出し", "PDF と EPUB の表示", "合成フォントと見本", "辞書", "Markdown から gm への変換", "見た目の回帰", "ウィンドウ", "設定", "Aleph の不具合"]);
  for (const k of kinds) {
    assert.ok(k.files.length > 0, `${k.name}: no files`);
    assert.ok(k.texts.length > 0, `${k.name}: no texts`);
  }
});

for (const name of ["ファイル", "Git", "Golem と LSP", "道具の実行ファイル", "範囲の制限", "アシスタント", "ライブラリ", "プラグイン", "フォント", "書き出し", "PDF と EPUB の表示", "合成フォントと見本", "辞書", "Markdown から gm への変換", "見た目の回帰", "ウィンドウ", "設定", "Aleph の不具合"])
  test(`ADR 0189 I1: every text of the kind ${name} that reaches the screen is in the list, and every listed text is in the code`, () => {
    const kind = kinds.find((k) => k.name === name);
    assert.ok(kind, `${name}: not in the specification`);
    // a file in two kinds would have to hold the texts of both
    for (const other of kinds) if (other !== kind) assert.deepEqual(kind.files.filter((f) => other.files.includes(f)), [], `${name} and ${other.name} share files`);
    const list = new Set(listed(name));
    const inCode = new Set(kind.files.flatMap((f) => screenTexts(f, read(f))));
    assert.deepEqual([...inCode].filter((t) => !list.has(t)), [], `${name}: texts in the code, not in the list`);
    assert.deepEqual([...list].filter((t) => !inCode.has(t)), [], `${name}: texts in the list, not in the code`);
  });

test("ADR 0189 I1: a push refused by a remote ahead says to pull first", () => {
  assert.ok(listed("Git").includes("リモートの履歴が先に進んでいるため push できません。先に pull して取り込んでから push してください"));
});

test("ADR 0189 I1: a path outside Aleph's reach matches the listed text", () => {
  const outside = listed("範囲の制限").find((t) => t.startsWith("Aleph の扱う範囲の外です：<>。"));
  assert.ok(outside);
  assert.ok(screenTexts("src-tauri/src/guard.rs", read("src-tauri/src/guard.rs")).includes(outside));
});

test("ADR 0189 I1: insertions of the code and names of the list become one mark", () => {
  assert.equal(normalizeCode("{} に未対応の属性 {attr} があります", "rust"), "<> に未対応の属性 <> があります");
  assert.equal(normalizeCode("${path} がありません", "ts"), "<> がありません");
  assert.equal(normalizeListed("<パス> に未対応の属性 <属性> があります"), "<> に未対応の属性 <> があります");
  assert.equal(normalizeListed("<パス> の <<<<<<< から >>>>>>> まで"), "<> の <<<<<<< から >>>>>>> まで");
});

test("ADR 0189 I1: a literal given to a helper is checked as the text it shows", () => {
  const rust = 'fn f() { Err(messages::internal("壊れました")); Err(messages::with_cause("読めません。確かめてください", e)); }\n#[cfg(test)]\nmod tests { const X: &str = "テスト"; }';
  assert.deepEqual(screenTexts("x.rs", rust), [`壊れました。${INTERNAL_REPORT}`, "読めません。確かめてください（<>）"]);
  const ts = 'throw { kind: "read", message: "読めません。確かめてください" }; ctx.toast("完了しました"); withCause(`止まりました。${x}してください`, e);';
  assert.deepEqual(screenTexts("x.ts", ts), ["読めません。確かめてください", "止まりました。<>してください（<>）"]);
});

test("ADR 0189 I1: a notification's message counts when it is an error or a warning, not an info", () => {
  const ts = [
    'ctx.notify({ message: "書き出しました" });',
    'ctx.notify({ message: "書けませんでした。確かめてください", level: "error" });',
    'ctx.notify({ level: "warning", sticky: true, message: `${name} がありません。閉じてください`, actions: [{ label: "閉じる" }] });',
    'ctx.notify({ message: "読み込みました", level: "info" });',
    'return { message: `${t} にコピーできませんでした。もう一度コピーしてください`, level, sticky: true };',
  ].join("\n");
  assert.deepEqual(screenTexts("x.ts", ts), ["書けませんでした。確かめてください", "<> がありません。閉じてください", "<> にコピーできませんでした。もう一度コピーしてください"]);
});

test("ADR 0189 I1: the texts given to notifyError and to a notify of a text count", () => {
  const ts = 'notifyError("書けませんでした。確かめてください"); d.notify(`${p} が見つかりません。確かめてください`); ctx.toast("コピーしました");';
  assert.deepEqual(screenTexts("x.ts", ts), ["書けませんでした。確かめてください", "<> が見つかりません。確かめてください"]);
});

test("ADR 0189 I1: a Rust test item is left out, and the code after it still counts", () => {
  const rust = [
    'fn a() -> R<()> { Err("読めません。確かめてください".into()) }',
    "#[cfg(test)]",
    "#[test]",
    'fn t() { let s = "見出し{"; assert!(s.len() > 0); }',
    'fn b() -> R<()> { Err("書けません。確かめてください".into()) }',
    "#[cfg(test)]",
    'mod tests { const X: &str = "テスト"; }',
  ].join("\n");
  assert.deepEqual(screenTexts("x.rs", rust), ["読めません。確かめてください", "書けません。確かめてください"]);
});

test("ADR 0189 I1: a drop that copies nothing says to try the copy again", () => {
  const failed = listed("ファイル").filter((t) => t.includes("にコピーできなかったものがあります"));
  assert.equal(failed.length, 1);
  assert.match(failed[0], /もう一度コピーしてください/);
});

test("ADR 0189 I1: the texts of thrown errors and of refusal reasons count", () => {
  const ts = 'throw new Error(`${p} が変わりました`); return { kind: "invalid", reason: "移せません。ほかのフォルダに落としてください" }; new Error("plain");';
  assert.deepEqual(screenTexts("x.ts", ts), ["<> が変わりました", "移せません。ほかのフォルダに落としてください"]);
});

test("ADR 0189 I1, I2: a failed golem fmt says what to do and puts golem's output after it", () => {
  const fmt = listed("Golem と LSP").find((t) => t.includes("golem fmt で整形できませんでした"));
  assert.ok(fmt);
  assert.ok(fmt.endsWith("（<>）"), fmt);
});

test("ADR 0189 I1: a notify of a text given the level info does not count", () => {
  const ts = 'd.notify(`${name} を読み込みなおしました`, "info"); d.notify("読み込みなおせません。待ってください", "warning");';
  assert.deepEqual(screenTexts("x.ts", ts), ["読み込みなおせません。待ってください"]);
});

test("ADR 0189 I1: a tool that is not found says where to choose it", () => {
  const missing = listed("道具の実行ファイル").filter((t) => t.startsWith("<> が見つかりません。"));
  assert.equal(missing.length, 1);
  assert.match(missing[0], /「選択」/);
});

test("ADR 0189 I1: a Rust raw string does not end a test item early", () => {
  const rust = [
    "#[cfg(test)]",
    'mod tests { const A: &str = r#"{"a":"}"}"#; const B: &str = "テスト"; }',
    'fn b() -> R<()> { Err("書けません。確かめてください".into()) }',
  ].join("\n");
  assert.deepEqual(screenTexts("x.rs", rust), ["書けません。確かめてください"]);
});

test("ADR 0189 I1: a Rust literal marked as not an error text does not count", () => {
  const rust = [
    "// ADR 0189: not an error text",
    'let prompt = "資料を読んでください";',
    'let heading = "# 見出し"; // ADR 0189: not an error text',
    'Err("読めません。確かめてください".into())',
  ].join("\n");
  assert.deepEqual(screenTexts("x.rs", rust), ["読めません。確かめてください"]);
});

test("ADR 0189 I1, I2: a failed request to the assistant says to send it again and puts the reason after it", () => {
  const failed = listed("アシスタント").filter((t) => t.includes("答えを得られませんでした"));
  assert.equal(failed.length, 1);
  assert.match(failed[0], /「送る」/);
  assert.ok(failed[0].endsWith("（<>）"), failed[0]);
});

test("ADR 0189 I1: a permission a plugin lacks says where to cancel a refusal", () => {
  const denied = listed("プラグイン").filter((t) => t.startsWith("この通信路には操作の許可がありません。"));
  assert.equal(denied.length, 1);
  assert.match(denied[0], /ライブラリの「Aleph プラグイン」/);
  assert.ok(denied[0].endsWith("（権限 ID：<>、対象：<>）"), denied[0]);
});

test("ADR 0189 I3: a plugin frame Aleph cannot build carries the URL to report it", () => {
  const embed = listed("プラグイン").find((t) => t.startsWith("プラグインの起動コードを安全に埋め込めません"));
  assert.ok(embed);
  assert.ok(embed.includes(INTERNAL_REPORT), embed);
});

test("ADR 0189 I1: a font without a chosen edition says where to choose it", () => {
  const unchosen = listed("フォント").filter((t) => t.startsWith("出力に使うフォントの版が決まっていません。"));
  assert.equal(unchosen.length, 1);
  assert.match(unchosen[0], /「出力フォントを確認…」/);
});

test("ADR 0189 I1: a ZIP Aleph does not unpack says to import its fonts after unpacking it", () => {
  const refused = listed("フォント").filter((t) => /^(暗号化された ZIP|ZIP64 の ZIP|ZIP の項目数)/.test(t));
  assert.equal(refused.length, 3);
  for (const text of refused) assert.match(text, /ZIP を展開して、フォントファイルを取り込んでください$/);
});

test("ADR 0189 I1, I2: an old Golem's diagnostics follow the text that says to update it", () => {
  const plan = listed("フォント").find((t) => t.startsWith("Golem のフォントの計画を読み取れませんでした。"));
  assert.ok(plan);
  assert.match(plan, /「Golem・shem・ktav・Sofel」/);
  assert.ok(plan.endsWith("（<>）"), plan);
});

test("ADR 0189 I1: an export onto one of its own sheets says to give the destination another name", () => {
  const own = listed("書き出し").filter((t) => t.startsWith("保存先 <> は書き出す原稿の一つのため"));
  assert.equal(own.length, 1);
  assert.match(own[0], /ほかの名前を付けて、もう一度「選択した原稿を書き出す」を選んでください$/);
});

test("ADR 0189 I1, I2: an EPUB that cannot be opened says to open it again and puts the reason after it", () => {
  const opened = listed("PDF と EPUB の表示").filter((t) => t.startsWith("EPUB を開けませんでした。"));
  assert.equal(opened.length, 1);
  assert.match(opened[0], /ファイルツリーでもう一度開いてください（<>）$/);
});

test("ADR 0189 I1: the commands of src-tauri/src/lib.rs are in a reviewed kind", () => {
  assert.ok(kinds.some((k) => k.files.includes("src-tauri/src/lib.rs")));
});

test("ADR 0189 I3: a command asked for by a window it is not for carries the URL to report it", () => {
  const refused = listed("ウィンドウ").filter((t) => t.startsWith("このウィンドウからは使えないコマンドを頼まれました。"));
  assert.equal(refused.length, 1);
  assert.ok(refused[0].includes(INTERNAL_REPORT), refused[0]);
});

test("ADR 0189 I1: a shared library that is not set says which buttons set it", () => {
  const unset = listed("ライブラリ").filter((t) => t.startsWith("共有ライブラリのフォルダが設定されていません。"));
  assert.equal(unset.length, 1);
  assert.match(unset[0], /「フォルダを選ぶ…」か「フォルダを作る…」/);
});

test("ADR 0189 I1, I2: a manuscript that cannot be converted says to choose 「原稿に変換」 again and puts the reason after it", () => {
  const failed = listed("Markdown から gm への変換").filter((t) => t.startsWith("原稿に変換できませんでした。"));
  assert.equal(failed.length, 1);
  assert.match(failed[0], /もう一度「原稿に変換」を選んでください（<>）$/);
});

test("ADR 0189 I1, I2: a dictionary that cannot be called says to look the word up again and puts the reason after it", async () => {
  const said: string[] = [];
  await runProvider("monokakido", { selected: "犬", current: () => true }, {
    lookup: async () => ({ kind: "ask", languages: [] }),
    open: async () => { throw "辞書 by 物書堂を起動できませんでした"; },
    confirm: async () => true,
    show: () => {},
    say: (message) => { said.push(message); },
  });
  assert.deepEqual(said, ["辞書を引けませんでした。もう一度「辞書を引く」から選んでください（辞書 by 物書堂を起動できませんでした）"]);
  assert.ok(listed("辞書").includes("辞書を引けませんでした。もう一度「辞書を引く」から選んでください（<>）"));
});

test("ADR 0189 I1: settings that cannot be saved say where to make room", () => {
  const saved = listed("設定").filter((t) => t.startsWith("設定を保存できませんでした。"));
  assert.equal(saved.length, 1);
  assert.match(saved[0], /~\/Library\/Application Support/);
});
