import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { addPluginDecl, copyFonts, figureInsert, fontsWanted, freeName, imagePreviewMime, installItem, libraryFiles, libSubdir, stateOf, type Fs } from "./library.ts";

/** A path as Rust gives it to the screen (docs/adr/0334): with / on Windows too. */
const web = (p: string) => p.replaceAll(path.sep, "/");

/** The app's file operations over node:fs, for tests in a temporary directory. */
const nodeFs: Fs = {
  exists: async (p) => fs.existsSync(p),
  readBytes: async (p) => {
    const b = fs.readFileSync(p);
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  },
  readText: async (p) => fs.readFileSync(p, "utf8"),
  writeText: async (p, t) => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, t)),
  copyFile: async (a, b) => (fs.mkdirSync(path.dirname(b), { recursive: true }), fs.copyFileSync(a, b)),
  listDir: async (p) => (fs.existsSync(p) ? fs.readdirSync(p).map((n) => web(path.join(p, n))).sort() : []),
};

const tmp = () => web(fs.mkdtempSync(path.join(os.tmpdir(), "aleph-lib-")));
const put = (p: string, t: string) => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, t));

test("state: the same bytes, different bytes, absent", async () => {
  const d = tmp();
  put(`${d}/lib/plugins/x.wasm`, "abc");
  put(`${d}/p1/plugins/x.wasm`, "abc");
  put(`${d}/p2/plugins/x.wasm`, "abd");
  assert.equal(await stateOf(nodeFs, `${d}/lib/plugins/x.wasm`, `${d}/p1/plugins/x.wasm`), "same");
  assert.equal(await stateOf(nodeFs, `${d}/lib/plugins/x.wasm`, `${d}/p2/plugins/x.wasm`), "changed");
  assert.equal(await stateOf(nodeFs, `${d}/lib/plugins/x.wasm`, `${d}/p3/plugins/x.wasm`), "absent");
});

test("the library's files by kind", async () => {
  const d = tmp();
  put(`${d}/fonts/A.otf`, "f");
  put(`${d}/fonts/LICENSE-A.txt`, "l");
  put(`${d}/plugins/ruby.wasm`, "w");
  put(`${d}/plugins/readme.md`, "r");
  put(`${d}/functions/book.emet`, "e");
  assert.deepEqual(
    (await libraryFiles(nodeFs, d)).map((f) => [f.kind, f.name]),
    [["font", "A.otf"], ["plugin", "ruby.wasm"], ["function", "book.emet"]],
  );
});

test("ADR 0149 I2: image files belong to images and can be listed", async () => {
  const d = tmp();
  for (const name of ["logo.png", "photo.JPEG", "mark.svg", "page.pdf"]) put(`${d}/images/${name}`, "image");
  assert.deepEqual((await libraryFiles(nodeFs, d)).map(f => [f.kind, f.name]), [
    ["image", "logo.png"], ["image", "mark.svg"], ["image", "page.pdf"], ["image", "photo.JPEG"],
  ]);
  for (const name of ["logo.png", "photo.JPEG", "mark.svg", "page.pdf"]) assert.equal(libSubdir(`/tmp/${name}`), "images");
  assert.equal(libSubdir("/tmp/LICENSE.svg"), "images");
});

test("ADR 0149 I3: raster and SVG previews use image MIME types, while PDF opens in Finder", () => {
  assert.equal(imagePreviewMime("logo.PNG"), "image/png");
  assert.equal(imagePreviewMime("photo.jpeg"), "image/jpeg");
  assert.equal(imagePreviewMime("mark.svg"), "image/svg+xml");
  assert.equal(imagePreviewMime("page.pdf"), null);
});

test("a plugin's declaration is added once, also to a manifest without a final newline", () => {
  assert.equal(addPluginDecl('chapters = ["a.gm"]\n', "ruby"), 'chapters = ["a.gm"]\n\n[plugins.ruby]\npath = "plugins/ruby.wasm"\n');
  assert.equal(addPluginDecl('chapters = ["a.gm"]', "ruby"), 'chapters = ["a.gm"]\n\n[plugins.ruby]\npath = "plugins/ruby.wasm"\n');
  const has = 'chapters = []\n\n[plugins.ruby]\npath = "plugins/ruby.wasm"\n';
  assert.equal(addPluginDecl(has, "ruby"), has);
});

test("installing copies the file; a plugin is declared in manifest.toml", async () => {
  const d = tmp();
  put(`${d}/lib/plugins/ruby.wasm`, "w");
  put(`${d}/p/manifest.toml`, 'chapters = ["a.gm"]\n');
  const [f] = await libraryFiles(nodeFs, `${d}/lib`);
  await installItem(nodeFs, `${d}/p`, f);
  assert.equal(fs.readFileSync(`${d}/p/plugins/ruby.wasm`, "utf8"), "w");
  assert.match(fs.readFileSync(`${d}/p/manifest.toml`, "utf8"), /\[plugins\.ruby\]\npath = "plugins\/ruby\.wasm"/);
});

test("fonts: only those style.toml names and the project lacks, with the licenses", async () => {
  const d = tmp();
  put(`${d}/lib/fonts/NotoSerifJP-Regular.otf`, "a");
  put(`${d}/lib/fonts/Mono.ttf`, "b");
  put(`${d}/lib/fonts/LICENSE-OFL.txt`, "l");
  put(`${d}/p/style.toml`, '[fonts.body]\nja = "fonts/NotoSerifJP-Regular.otf"\n[fonts.code]\nlatin = "fonts/Mono.ttf"\n[fonts.x]\nja = "fonts/Missing.otf"\n');
  put(`${d}/p/fonts/Mono.ttf`, "mine");
  assert.deepEqual(fontsWanted(fs.readFileSync(`${d}/p/style.toml`, "utf8")), ["fonts/NotoSerifJP-Regular.otf", "fonts/Mono.ttf", "fonts/Missing.otf"]);
  assert.deepEqual(await copyFonts(nodeFs, `${d}/lib`, `${d}/p`), ["fonts/NotoSerifJP-Regular.otf"]);
  assert.equal(fs.readFileSync(`${d}/p/fonts/Mono.ttf`, "utf8"), "mine");
  assert.ok(fs.existsSync(`${d}/p/fonts/LICENSE-OFL.txt`));
});

test("names that do not overwrite: -2, -3", async () => {
  const d = tmp();
  assert.equal(await freeName(nodeFs, d, "灯台.png"), "灯台.png");
  put(`${d}/灯台.png`, "");
  assert.equal(await freeName(nodeFs, d, "灯台.png"), "灯台-2.png");
  put(`${d}/灯台-2.png`, "");
  assert.equal(await freeName(nodeFs, d, "灯台.png"), "灯台-3.png");
});

test("dropped files go to the library by extension", () => {
  assert.equal(libSubdir("/x/ruby.wasm"), "plugins");
  assert.equal(libSubdir("/x/book.emet"), "functions");
  assert.equal(libSubdir("/x/A.OTF"), "fonts");
  assert.equal(libSubdir("/x/LICENSE.txt"), "fonts");
  assert.equal(libSubdir("/x/notes.md"), null);
});

test("@figure goes after the dropped line: an empty line, a line with text, the end", () => {
  const fig = (text: string, line: number) => {
    const { at, insert } = figureInsert(text, line, ["images/灯台.png"]);
    return text.slice(0, at) + insert + text.slice(at);
  };
  assert.equal(fig("一\n\n二\n", 2), '一\n\n@figure images/灯台.png alt="灯台"\n  キャプション\n\n二\n');
  assert.equal(fig("一\n二\n", 1), '一\n\n@figure images/灯台.png alt="灯台"\n  キャプション\n\n二\n');
  assert.equal(fig("一", 1), '一\n\n@figure images/灯台.png alt="灯台"\n  キャプション\n');
  // a line with text followed by a blank line: no second blank line after the caption
  assert.equal(fig("一\n\n二\n", 1), '一\n\n@figure images/灯台.png alt="灯台"\n  キャプション\n\n二\n');
});

test("an image dragged from the tree: referenced in place within the chapter's project, copied otherwise", async () => {
  const { figurePlan } = await import("./library.ts");
  const projects = ["/w/novel", "/w/other"];
  assert.deepEqual(figurePlan("/w/novel/images/灯台.png", "/w/novel", projects), { copy: false, path: "images/灯台.png" });
  assert.deepEqual(figurePlan("/w/novel/art/map.svg", "/w/novel", projects), { copy: false, path: "art/map.svg" });
  assert.deepEqual(figurePlan("/w/other/images/a.pdf", "/w/novel", projects), { copy: true });
  assert.deepEqual(figurePlan("/w/notes/b.jpeg", "/w/novel", projects), { copy: true });
  assert.equal(figurePlan("/w/novel/images/anim.gif", "/w/novel", projects), null);
  assert.equal(figurePlan("/w/novel/images/x.webp", "/w/novel", projects), null);
});

/** The characters golem's word (docs/adr/0337) leaves out, listed on their own so that the code's list is checked. */
const NOT_IN_A_WORD = [" ", "\t", "\n", "\r", "]", ":", "|", "=", "[", '"', "\\"];
/** Those, and the % that a newer golem may read as a comment. */
const QUOTED_FOR = [...NOT_IN_A_WORD, "%"];

/** The argument of .gm at `i`, read by golem's rules: a string literal, or a word. */
const readArgument = (s: string, i: number): { value: string; next: number } => {
  let value = "";
  if (s[i] !== '"') {
    let j = i;
    while (j < s.length && !NOT_IN_A_WORD.includes(s[j])) value += s[j++];
    assert.notEqual(value, "", `no argument at ${i} of ${JSON.stringify(s)}`);
    return { value, next: j };
  }
  for (let j = i + 1; j < s.length; j++) {
    if (s[j] === '"') return { value, next: j + 1 };
    assert.notEqual(s[j], "\n", `a bare line feed in ${JSON.stringify(s)}`);
    if (s[j] === "\\") j++;
    value += s[j];
  }
  assert.fail(`an open string literal in ${JSON.stringify(s)}`);
};

/** The one figure of `insert`, read back: its path, whether that is quoted, and its alt. */
const readFigure = (insert: string): { path: string; quoted: boolean; alt: string } => {
  const head = "@figure ";
  assert.ok(insert.startsWith(head), insert);
  const p = readArgument(insert, head.length);
  // nothing but alt comes after the path, so the path is the only positional argument
  assert.equal(insert.slice(p.next, p.next + 6), ' alt="', insert);
  const alt = readArgument(insert, p.next + 5);
  assert.equal(insert.slice(alt.next), "\n  キャプション\n", insert);
  return { path: p.value, quoted: insert[head.length] === '"', alt: alt.value };
};

const figureOf = (p: string) => figureInsert("", 1, [p]).insert.replace(/^\n/, "");

test("ADR 0337 I1, I2, I3: paths golem reads as words stay bare", () => {
  for (const [p, alt] of [
    ["images/灯台.png", "灯台"],
    ["images/a#b{c}.png", "a#b{c}"],
    ["images/全角　空白.png", "全角　空白"],
  ]) {
    assert.equal(figureOf(p), `@figure ${p} alt="${alt}"\n  キャプション\n`);
    assert.deepEqual(readFigure(figureOf(p)), { path: p, quoted: false, alt });
  }
});

test("ADR 0337 I1, I2, I3: paths golem cannot read as words are quoted", () => {
  for (const [p, alt] of [
    ["images/図 一.png", "図 一"],
    ["図 版/a.png", "a"],
    ...["=", "[", "]", ":", "|", "%", "%%", "\t"].map((c) => [`images/a${c}b.png`, `a${c}b`]),
  ]) {
    assert.equal(figureOf(p), `@figure "${p}" alt="${alt}"\n  キャプション\n`);
    assert.deepEqual(readFigure(figureOf(p)), { path: p, quoted: true, alt });
  }
});

test("ADR 0337 I1, I2, I3: quotes, backslashes and line feeds are escaped", () => {
  for (const [p, alt, line] of [
    ['images/a"b.png', 'a"b', '@figure "images/a\\"b.png" alt="a\\"b"'],
    ["images/a\\.png", "a\\", '@figure "images/a\\\\.png" alt="a\\\\"'],
    ["images/a\nb.png", "a\nb", '@figure "images/a\\\nb.png" alt="a\\\nb"'],
    ["images/a\n\nb.png", "a\n\nb", '@figure "images/a\\\n\\\nb.png" alt="a\\\n\\\nb"'],
  ]) {
    assert.equal(figureOf(p), `${line}\n  キャプション\n`);
    assert.deepEqual(readFigure(figureOf(p)), { path: p, quoted: true, alt });
  }
});

test("ADR 0337 I1, I3: of two images, only the one with a space is quoted", () => {
  const { insert } = figureInsert("\n", 1, ["images/図 一.png", "images/b.png"]);
  assert.equal(insert, '@figure "images/図 一.png" alt="図 一"\n  キャプション\n\n@figure images/b.png alt="b"\n  キャプション\n');
});

test("ADR 0337 I1, I2, I3: every printable ASCII character reads back at the head, middle and end of a name", () => {
  const ascii = Array.from({ length: 0x7f - 0x20 }, (_, i) => String.fromCharCode(0x20 + i)).filter((c) => c !== "/");
  for (const c of [...ascii, "\t", "\n"])
    for (const name of [`${c}ab`, `a${c}b`, `ab${c}`, `a${c}${c}b`]) {
      const p = `images/${name}.png`;
      assert.deepEqual(readFigure(figureOf(p)), { path: p, quoted: QUOTED_FOR.includes(c), alt: name }, JSON.stringify(p));
    }
});

test("ADR 0337 I3: a path with a carriage return is quoted", () => {
  assert.ok(figureOf("images/a\rb.png").startsWith('@figure "images/a\rb.png" '));
});
