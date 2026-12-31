import { test } from "node:test";
import assert from "node:assert/strict";
import { addGrammar, grammarButtonHtml, planMessage, rowLanguage, withLanguages, type AddGrammarDeps, type GrammarPlan } from "./colouring-grammars.ts";
import type { Diagnostic } from "./diag/parse.ts";
import { editorDiagnostics } from "./editor/canvas-trial/check-diagnostics.ts";
import { textOf } from "./ed/text.ts";
import { fromEditor, fromGolem, type Problem } from "./problems.ts";

const BUTTON = `<button type="button" class="btn small" data-add-grammar>文法を本に足す</button>`;
const utf8 = (s: string) => new TextEncoder().encode(s).length;

/** golem's diagnostic at the first `at` of `source`, as its JSON gives it: offsets in bytes. */
const diagnostic = (code: string, file: string, source: string, at: string): Diagnostic => {
  const from = source.indexOf(at);
  return {
    code, severity: code === "G04109" ? "warning" : "error", message: code,
    span: { file, line: 1, column: 1, start: utf8(source.slice(0, from)), end: utf8(source.slice(0, from + at.length)) },
  };
};

/** The rows' buttons of golem's diagnostics for a book of `files`, with the bundled `names`. */
const buttons = async (files: Record<string, string>, items: Diagnostic[], names = ["nim", "zig"]) => {
  const located = await withLanguages(async (path) => {
    const text = files[path];
    if (text === undefined) throw new Error("gone");
    return text;
  }, "/book", items);
  return fromGolem("/book", "lint", located).map((p) => grammarButtonHtml("/book", p, names));
};

test("ADR 0373 I3: a language without colours whose grammar is bundled has the button", async () => {
  const source = "霧笛𠀋\n\n``` Nim\necho 1\n```\n";
  assert.deepEqual(await buttons({ "/book/a.gm": source }, [diagnostic("G04109", "a.gm", source, "Nim")]), [BUTTON]);
});

test("ADR 0373 I3: a language that is not bundled, a path and a block that a function made have no button", async () => {
  const source = "``` ada\n```\n``` ../x\n```\n@made(nim)\n";
  const at = (text: string) => diagnostic("G04109", "a.gm", source, text);
  assert.deepEqual(await buttons({ "/book/a.gm": source }, [at("ada"), at("../x"), at("@made(nim)")]), ["", "", ""]);
});

test("ADR 0373 I3: another golem, a file that is gone and another diagnostic have no button", async () => {
  const source = "``` nim\n```\n";
  const files = { "/book/a.gm": source };
  const nim = diagnostic("G04109", "a.gm", source, "nim");
  assert.deepEqual(await buttons(files, [nim], []), [""]);
  assert.deepEqual(await buttons({}, [nim]), [""]);
  assert.deepEqual(await buttons(files, [{ ...nim, code: "G04110" }, { ...nim, span: undefined }]), ["", ""]);
  const [located] = fromGolem("/book", "lint", await withLanguages(async () => source, "/book", [nim]));
  assert.equal(grammarButtonHtml(null, located!, ["nim"]), "");
});

test("ADR 0373 I3: a grammar file that is gone has the button of its key in style.toml", async () => {
  const value = `"g/x.hpeg"`;
  for (const [style, expected] of [
    [`[code.grammars]\nnim = ${value}\n`, BUTTON],
    [`[code.grammars]\n"Nim"=${value}\n`, BUTTON],
    [`[code.grammars]\n'nim' = ${value}\n`, BUTTON],
    [`code.grammars.nim = ${value}\n`, BUTTON],
    [`[code]\ngrammars = { zig = ${value} }\n`, BUTTON],
    [`[code.grammars]\nada = ${value}\n`, ""],
    [`[code.grammars]\n"../x" = ${value}\n`, ""],
  ] as const) {
    assert.deepEqual(await buttons({ "/book/style.toml": style }, [diagnostic("G03448", "style.toml", style, value)]), [expected], style);
  }
});

test("ADR 0373 I3: the language server's diagnostics have the button as golem's own do", () => {
  const row = (text: string, code: string, at: string) => {
    const from = text.indexOf(at);
    const checks = new Map([["lsp", [{ from, to: from + at.length, severity: "warning" as const, message: "m", source: "golem", code }]]]);
    return grammarButtonHtml("/book", fromEditor("/book/a", editorDiagnostics(textOf(text), checks))[0]!, ["nim"]);
  };
  assert.equal(row("霧\n``` nim\n```\n", "G04109", "nim"), BUTTON);
  assert.equal(row("霧\n``` ada\n```\n", "G04109", "ada"), "");
  assert.equal(row("[code.grammars]\nnim = \"g/nim.hpeg\"\n", "G03448", "\"g/nim.hpeg\""), BUTTON);
  assert.equal(row("nim", "G03010", "nim"), "");
});

// ADR 0373
test("only the diagnostics about a grammar read their files, each file once", async () => {
  const source = "``` nim\n```\n``` zig\n```\n";
  const read: string[] = [];
  const items = [diagnostic("G04109", "a.gm", source, "nim"), diagnostic("G04109", "a.gm", source, "zig"), diagnostic("G07139", "b.gm", source, "nim")];
  const located = await withLanguages(async (path) => (read.push(path), source), "/book", items);
  assert.deepEqual(read, ["/book/a.gm"]);
  assert.deepEqual(located.map((d) => d.language), ["nim", "zig", undefined]);
  assert.equal(located[2], items[2]);
});

// ADR 0373
test("the language of a row is lowercase, and none without a key before the value", () => {
  assert.equal(rowLanguage("G04109", "NIM", 0, 3), "nim");
  assert.equal(rowLanguage("G03448", "\"g/nim.hpeg\"", 0, 12), undefined);
  assert.equal(rowLanguage("G03448", "nim =\n\"x\"", 6, 9), undefined);
});

const PLAN: GrammarPlan = {
  revision: "r1",
  files: [{ path: "grammars/nim.hpeg", present: false }, { path: "grammars/LICENSE-golem", present: true }],
  lines: "[code.grammars]\nnim = \"grammars/nim.hpeg\"",
};

const run = async (over: Partial<AddGrammarDeps> = {}, plan = PLAN) => {
  const calls: string[] = [];
  const deps: AddGrammarDeps = {
    plan: async (project, name) => (calls.push(`plan ${project} ${name}`), plan),
    confirm: async (title, message) => (calls.push(`confirm ${title}\n${message}`), true),
    apply: async (project, name, revision) => void calls.push(`apply ${project} ${name} ${revision}`),
    changed: (project) => void calls.push(`changed ${project}`),
    reload: async () => void calls.push("reload"),
    recheck: async (project, source) => void calls.push(`recheck ${project} ${source}`),
    toast: (text) => void calls.push(`toast ${text}`),
    failed: (text) => void calls.push(`failed ${text}`),
    ...over,
  };
  await addGrammar(deps, "/book", "nim", "lint");
  return calls;
};

// ADR 0373
test("the files and the lines are shown, then applied as planned, and the book is checked again", async () => {
  assert.equal(planMessage(PLAN), "次のファイルを写します。\n　grammars/nim.hpeg\n　grammars/LICENSE-golem（同じものがあります）\n\nstyle.toml に次の行を足します。\n　[code.grammars]\n　nim = \"grammars/nim.hpeg\"");
  assert.equal(planMessage({ ...PLAN, lines: null }).includes("style.toml は変えません。"), true);
  assert.deepEqual(await run(), [
    "plan /book nim",
    `confirm nim の文法を本に足しますか\n${planMessage(PLAN)}`,
    "apply /book nim r1",
    "changed /book",
    "reload",
    "toast nim の文法を本に足しました",
    "recheck /book lint",
  ]);
});

test("ADR 0373 I2: nothing is applied without the confirmation, and a reason is shown", async () => {
  const names = (calls: string[]) => calls.map((c) => c.split(/[ \n]/)[0]);
  assert.deepEqual(names(await run({ confirm: async () => false })), ["plan"]);
  assert.deepEqual(await run({ plan: async () => { throw "理由"; } }), ["failed 理由"]);
  const refused = await run({ apply: async () => { throw new Error("変わった"); } });
  assert.deepEqual(names(refused), ["plan", "confirm", "failed"]);
  assert.equal(refused.at(-1), "failed 変わった");
});

// ADR 0373
test("a book that has everything is only checked again", async () => {
  const calls = await run({}, { revision: "r", files: [{ path: "grammars/nim.hpeg", present: true }], lines: null });
  assert.deepEqual(calls, ["plan /book nim", "toast nim の文法は、すでに本にあります。検査しなおします", "recheck /book lint"]);
});

// ADR 0373
test("a row without the language keeps its problem as it was", () => {
  const [p] = fromEditor("/book/a.gm", [{ line: 1, col: 1, severity: "warning", message: "m" }]) as [Problem];
  assert.equal("language" in p, false);
});
