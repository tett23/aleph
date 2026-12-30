import assert from "node:assert/strict";
import { test } from "node:test";
import type { FontTermsItem, OutputFontPermission, OutputFontReview, OutputFontState, OutputFontUse } from "./api.ts";
import { formHtml, keepText, listHtml, permissionsHtml } from "./fontpermission.ts";
import {
  basisDay, basisText, blocked, canPermit, decodeText, faceLabel, fontRows, keptPermissions, leftOver, MAX_BASIS, MAX_QUOTE, permissionInputs,
  quoteOf, rowTerms, scopeText, type PurposeAnswer, type Quote,
} from "./fontpermission-model.ts";

const DAY = "2026-12-30";
const STATES: OutputFontState[] = ["terms-changed", "eligible", "denied", "ktav-too-old", "edition-missing", "usable"];
const use = (more: Partial<OutputFontUse> = {}): OutputFontUse => ({
  purpose: "pdf-subset", family: "ほしぞら明朝", version: "1.0", state: "eligible", why: "理由", next: "次の一手", detail: "a_code: text",
  terms: null, nearby_documents: [], permissions: [], documents: [], ...more,
});
const font = (path: string, uses: OutputFontUse[], more: Partial<OutputFontReview> = {}): OutputFontReview => ({
  path, sha256: `sha-${path}`, face: 0, documents: [], candidates: [], selected: null, uses, texts: [], ...more,
});
const permission = (more: Partial<OutputFontPermission> = {}): OutputFontPermission => ({
  id: "p1", path: "fonts/A-Regular.ttf", face: 0, sha256: "sha-fonts/A-Regular.ttf", purpose: "pdf-subset", basis: `読んだ\n${DAY} に確認`, documents: [], ...more,
});
const embedded = (text: string, name_id = 13): FontTermsItem => ({ source: "embedded", name_id, language_id: 1041, text });
const document = (path: string, text: string | null, applied = false): FontTermsItem => ({ source: "document", path, sha256: `sha-${path}`, applied, text });
const quote: Quote = { text: "使えます", source: "利用規約.txt" };
const answer = (more: Partial<PurposeAnswer> = {}): PurposeAnswer => ({ purpose: "pdf-subset", answer: "allowed", quotes: [quote], note: "", ...more });
const SJIS = [0x8b, 0x4b, 0x96, 0xf1]; // 規約

test("a row has the faces of one family, folder and state, with the writer's work first", () => {
  const rows = fontRows([
    font("fonts/B.ttf", [use({ family: "B", state: "usable", why: "" })]),
    font("fonts/A-Regular.ttf", [use(), use({ purpose: "html-bundle", state: "denied" })]),
    font("fonts/A-Bold.ttf", [use()]),
    font("other/A-Light.ttf", [use()]),
    font("fonts/C.ttf", [use({ family: null, state: "terms-changed" })]),
  ]);
  assert.deepEqual(rows.map(({ state, name, folder, faces }) => [state, name, folder, faces.map((face) => face.label)]), [
    ["terms-changed", "C.ttf", "fonts", ["C"]],
    ["eligible", "ほしぞら明朝", "fonts", ["Regular", "Bold"]],
    ["eligible", "ほしぞら明朝", "other", ["Light"]],
    ["denied", "ほしぞら明朝", "fonts", ["Regular"]],
    ["usable", "B", "fonts", ["B"]],
  ]);
});

test("a face is named by the style in its file's name, and each file of one style by its whole name", () => {
  assert.equal(faceLabel({ path: "fonts/Noto-SemiBoldItalic.otf", face: 0 }, false), "SemiBoldItalic");
  assert.equal(faceLabel({ path: "fonts/Noto-3.otf", face: 0 }, false), "Noto-3");
  assert.equal(faceLabel({ path: "fonts/Noto.ttc", face: 2 }, true), "Noto（フェイス 2）");
  const [row] = fontRows([font("fonts/A-Bold.ttf", [use()]), font("fonts/A-Bold.otf", [use()])]);
  assert.deepEqual(row.faces.map((face) => face.label), ["A-Bold.ttf", "A-Bold.otf"]);
});

test("ADR 0365 I2: the terms are in order, each text once, with the faces that have only some", () => {
  const [row] = fontRows([
    font("fonts/A-Regular.ttf", [use({
      terms: { digest: "r", items: [embedded("(c) A", 0), { source: "standard", kind: "MIT", sha256: "m", text: "MIT text" }, embedded("https://a.example/", 14), embedded("説明\r\n二行"), document("fonts/LICENSE.txt", null)] },
      nearby_documents: ["fonts/利用規約.txt", "fonts/manual.pdf"],
    })], { texts: [
      { path: "fonts/LICENSE.txt", sha256: "s", bytes: SJIS },
      { path: "fonts/利用規約.txt", sha256: "n", bytes: [...new TextEncoder().encode("商用可")] },
    ] }),
    font("fonts/A-Light.ttf", [use({ terms: { digest: "l", items: [embedded("説明\n二行"), embedded("Light の説明")] } })]),
  ]);
  const items = rowTerms(row);
  assert.deepEqual(items.map((item) => [item.heading, item.text, item.faces]), [
    ["LICENSE.txt", "規約", ["Regular"]],
    ["利用規約.txt", "商用可", ["Regular"]],
    ["manual.pdf", null, ["Regular"]],
    ["フォントに書かれた説明", "説明\n二行", []],
    ["フォントに書かれた説明", "Light の説明", ["Light"]],
    ["配布元の URL", "https://a.example/", ["Regular"]],
    ["著作権表示", "(c) A", ["Regular"]],
    ["MIT の標準の全文", "MIT text", ["Regular"]],
  ]);
  assert.match(items[0].note, /Shift_JIS/);
  assert.match(items[0].note, /確かめられていません/);
  assert.equal(items[5].url, "https://a.example/");
  const html = formHtml(row, items, "星の測り方", "");
  for (const { heading, text } of items) {
    assert.ok(html.includes(heading));
    if (text !== null) assert.ok(html.includes(text), text);
  }
  assert.equal(html.match(/この画面では表示できません/g)?.length, 1);
  assert.equal(html.match(/data-reveal=/g)?.length, 3);
  assert.equal(html.match(/data-url=/g)?.length, 1);
  assert.match(html, /Light だけ/);
});

test("ADR 0365 I2: a document next to the font that ktav already gave is shown once, and an applied one is confirmed", () => {
  const [row] = fontRows([font("fonts/A.ttf", [use({
    terms: { digest: "d", items: [document("fonts/OFL.txt", "OFL", true)] }, nearby_documents: ["fonts/OFL.txt"],
  })])]);
  const items = rowTerms(row);
  assert.equal(items.length, 1);
  assert.doesNotMatch(items[0].note, /確かめられていません/);
});

test("ADR 0365 I2: one text in two documents names both", () => {
  const [row] = fontRows([font("fonts/A.ttf", [use({ terms: { digest: "d", items: [document("fonts/a.txt", "同じ"), document("fonts/b.txt", "同じ")] } })])]);
  assert.deepEqual(rowTerms(row).map((item) => item.heading), ["a.txt、b.txt"]);
});

const DECODED: [string, number[], { text: string; shiftJis: boolean } | null][] = [
  ["UTF-8", [...new TextEncoder().encode("規約")], { text: "規約", shiftJis: false }],
  ["UTF-8 with a BOM", [0xef, 0xbb, 0xbf, ...new TextEncoder().encode("規約")], { text: "規約", shiftJis: false }],
  ["UTF-16LE with a BOM", [0xff, 0xfe, 0x8f, 0x89, 0x04, 0x7d], { text: "規約", shiftJis: false }],
  ["UTF-16BE with a BOM", [0xfe, 0xff, 0x89, 0x8f, 0x7d, 0x04], { text: "規約", shiftJis: false }],
  ["Shift_JIS", SJIS, { text: "規約", shiftJis: true }],
  ["no encoding", [0x81, 0xff, 0xfe, 0x00], null],
  ["a UTF-8 BOM before other bytes", [0xef, 0xbb, 0xbf, 0x8b, 0x4b], null],
  ["an empty file", [], { text: "", shiftJis: false }],
];
for (const [name, bytes, expected] of DECODED) {
  test(`ADR 0365 I2: the text of ${name}`, () => assert.deepEqual(decodeText(Uint8Array.from(bytes)), expected));
}

const [row] = fontRows([
  font("fonts/A-Regular.ttf", [use({ terms: { digest: "r", items: [] }, documents: ["fonts/OFL.txt"] }), use({ purpose: "html-bundle" })]),
  font("fonts/A-Bold.ttf", [use({ terms: { digest: "b", items: [] } })]),
]);

const SAVABLE: [string, PurposeAnswer[], boolean][] = [
  ["no answer", [answer({ answer: null })], false],
  ["allowed without a quotation", [answer({ quotes: [], note: "補足" })], false],
  ["allowed with a quotation", [answer()], true],
  ["elsewhere with a blank note", [answer({ answer: "elsewhere", note: " \n" })], false],
  ["elsewhere with a note", [answer({ answer: "elsewhere", quotes: [], note: "作者に確認" })], true],
  ["forbidden", [answer({ answer: "forbidden" })], false],
  ["one allowed, one forbidden", [answer(), answer({ purpose: "html-bundle", answer: "forbidden", quotes: [] })], true],
  ["one allowed, one not answered", [answer(), answer({ purpose: "html-bundle", answer: null })], true],
  ["one allowed, one without its quotation", [answer(), answer({ purpose: "html-bundle", quotes: [] })], false],
];
for (const [name, answers, saves] of SAVABLE) {
  test(`ADR 0365 I3: ${name} ${saves ? "can" : "cannot"} be saved`, () => {
    assert.equal(blocked(answers, row.faces, DAY) === null, saves);
    assert.notEqual(blocked(answers, [], DAY), null);
  });
}

test("ADR 0365 I3: an answer for a use that no chosen face has cannot be saved", () => {
  const answers = [answer({ purpose: "html-bundle" })];
  const [, bold] = row.faces;
  assert.deepEqual(permissionInputs([bold], answers, new Set(), DAY), []);
  assert.match(blocked(answers, [bold], DAY)!, /HTML に同梱する/);
  assert.equal(blocked(answers, row.faces, DAY), null);
});

test("ADR 0365 I3: only the allowed use is saved when the other is forbidden", () => {
  const inputs = permissionInputs(row.faces, [answer(), answer({ purpose: "html-bundle", answer: "forbidden" })], new Set(), DAY);
  assert.deepEqual(inputs.map((input) => [input.path, input.purpose]), [["fonts/A-Regular.ttf", "pdf-subset"], ["fonts/A-Bold.ttf", "pdf-subset"]]);
});

test("ADR 0365 I1: each face is saved with the digest of its own terms, or with none", () => {
  const inputs = permissionInputs(row.faces, [answer(), answer({ purpose: "html-bundle" })], new Set(["fonts/OFL.txt"]), DAY);
  assert.deepEqual(inputs.map((input) => [input.purpose, input.reviewed_terms, input.documents]), [
    ["pdf-subset", "r", ["fonts/OFL.txt"]], ["html-bundle", null, []], ["pdf-subset", "b", []],
  ]);
});

const item = (text: string, faces: string[] = []) => ({ heading: "", note: "", text, path: null, url: null, source: "出所", faces });
test("ADR 0365 I4: a quotation is a part of the shown text, up to its limit", () => {
  const text = `前。使えます。${"長".repeat(MAX_QUOTE + 1)}`;
  assert.deepEqual(quoteOf(item(text), 2, 7), { text: "使えます。", source: "出所" });
  assert.deepEqual(quoteOf(item(text, ["Light"]), 2, 7), { text: "使えます。", source: "出所、Light だけ" });
  assert.equal(typeof quoteOf(item(text), 3, 3), "string");
  assert.equal(typeof quoteOf(item("  \n "), 0, 4), "string");
  assert.equal((quoteOf(item(text), 7, 7 + MAX_QUOTE) as Quote).text.length, MAX_QUOTE);
  assert.match(quoteOf(item(text), 7, 8 + MAX_QUOTE) as string, /2001 文字/);
  assert.equal(typeof quoteOf(item("𠮷".repeat(MAX_QUOTE)), 0, 2 * MAX_QUOTE), "object");
});

test("the basis has the answer, the quotations with their sources, the note and the day, up to its limit", () => {
  const basis = basisText(answer({ note: " FAQ も同じ " }), DAY);
  assert.equal(basis, `規約が許している\n「使えます」（利用規約.txt）\n補足: FAQ も同じ\n${DAY} に確認`);
  assert.equal(basisDay(basis), DAY);
  assert.equal(basisDay("以前の自由な文"), null);
  const room = MAX_BASIS - basisText(answer({ note: "x" }), DAY).length + 1;
  assert.equal(blocked([answer({ note: "あ".repeat(room) })], row.faces, DAY), null);
  assert.match(blocked([answer({ note: "あ".repeat(room + 1) })], row.faces, DAY)!, /8001 文字/);
});

test("ADR 0365 I6: only a font that a permission enables has the button that reads its terms", () => {
  for (const state of STATES) {
    const [shown] = fontRows([font("fonts/A.ttf", [use({ state, why: "理由の文", next: "次の一手の文" })])]);
    const html = listHtml([shown], "");
    assert.equal(/data-terms/.test(html), state === "eligible" || state === "terms-changed", state);
    assert.equal(canPermit(shown), /data-terms/.test(html));
    if (state === "denied" || state === "ktav-too-old") {
      for (const text of ["理由の文", "次の一手の文", "a_code: text"]) assert.ok(html.includes(text), `${state} ${text}`);
    }
  }
});

test("ADR 0365 I6: a font replaced after its permission offers the permission of the earlier file", () => {
  const old = permission({ sha256: "earlier" });
  const [shown] = fontRows([font("fonts/A-Regular.ttf", [use({ state: "denied", permissions: [old] }), use({ state: "denied", purpose: "html-bundle", permissions: [old] })])]);
  assert.match(listHtml([shown], ""), /data-permissions/);
  const kept = keptPermissions(shown);
  assert.deepEqual(kept.map(({ earlier, ids }) => [earlier, ids]), [[true, ["p1"]]]);
  assert.match(permissionsHtml(shown, kept, []), /前のフォントのファイル/);
});

test("the faces of one use and basis are taken back together", () => {
  const [shown] = fontRows([
    font("fonts/A-Regular.ttf", [use({ state: "usable", permissions: [permission()] })]),
    font("fonts/A-Bold.ttf", [use({ state: "usable", permissions: [permission({ id: "p2", sha256: "sha-fonts/A-Bold.ttf" })] })]),
  ]);
  assert.deepEqual(keptPermissions(shown).map(({ faces, ids, day }) => [faces, ids, day]), [[["Regular", "Bold"], ["p1", "p2"], DAY]]);
  assert.match(listHtml([shown], ""), /個別許可で使っています（2026-12-30 に確認）/);
});

test("ADR 0365 I7: the terms that changed are read again with empty answers beside the earlier basis", () => {
  const [changed] = fontRows([font("fonts/A-Regular.ttf", [use({ state: "terms-changed", permissions: [permission({ basis: "前の根拠" })] })])]);
  assert.match(listHtml([changed], ""), /規約を読み直す…/);
  const html = formHtml(changed, [], "本", "");
  assert.ok(html.includes("<pre>前の根拠</pre>"));
  assert.doesNotMatch(html, /type="radio"[^>]*checked/);
  assert.match(html, /data-quotes aria-label="根拠にした文"><\/ul>/);
  assert.match(html, /data-note><\/textarea>/);
});

test("ADR 0365 I8: what a stopped save left is named by its face and use", () => {
  const inputs = permissionInputs(row.faces, [answer(), answer({ purpose: "html-bundle" })], new Set(), DAY);
  assert.equal(leftOver(row, inputs, 1), "Regular（HTML に同梱する）、Bold（PDF に埋め込む）");
});

test("ADR 0365 I10: a font without terms has the same screen without them", () => {
  const html = formHtml(row, rowTerms(row), "本", "");
  assert.match(html, /規約の文がありません/);
  assert.equal(html.match(/<fieldset/g)?.length, 2);
});

test("the scope names the outputs of the row and what a permission does not reach", () => {
  const scope = scopeText(row, "星の測り方");
  assert.equal(scope.use, "「星の測り方」の PDF と HTML で使うこと");
  assert.match(scope.limits, /別の本、EPUB、更新後のフォントには効きません/);
  assert.match(scope.limits, /Aleph は気付きません/);
});

test("ADR 0365 A5: the terms are in a field whose text the arrow keys can select and nothing can change", () => {
  const [shown] = fontRows([font("fonts/a.ttf", [use({ terms: { digest: "d", items: [embedded("使えます")] } })])]);
  const html = formHtml(shown, rowTerms(shown), "本", "");
  assert.match(html, /<textarea[^>]* aria-readonly="true"[^>]*>\n使えます</);
  assert.doesNotMatch(html, / readonly/);

  const field = Object.assign(new EventTarget(), { value: "使えます" });
  keepText(field as unknown as HTMLTextAreaElement);
  assert.equal(field.dispatchEvent(new Event("beforeinput", { cancelable: true })), false);
  field.value = "使えまあす";
  field.dispatchEvent(new Event("input"));
  assert.equal(field.value, "使えます");
});

test("the texts of a font are escaped", () => {
  const [shown] = fontRows([font("fonts/<i>.ttf", [use({ family: "<b>", detail: "<s>", state: "denied", terms: { digest: "d", items: [embedded("</textarea><script>")] } })])]);
  for (const html of [listHtml([shown], "<u>"), formHtml(shown, rowTerms(shown), "<p>", "")]) assert.doesNotMatch(html, /<i>|<b>|<s>|<u>|<script>/);
});
