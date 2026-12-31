import { test } from "node:test";
import assert from "node:assert/strict";
import { outputPdfs } from "./output-pdfs.ts";

const folder = (names: string[], texts: Record<string, string> = {}) => ({
  listDir: async (dir: string) => names.map((n) => `${dir}/${n}`),
  readText: async (path: string) => {
    const text = texts[path.slice(path.lastIndexOf("/") + 1)];
    if (text === undefined) throw new Error("no such file");
    return text;
  },
});

const plates = JSON.stringify({ version: 1, printPdfSha256: "0", plates: [
  { name: "Foil", role: "foil", file: "novel.01-foil.pdf" }, { name: "Unpainted", role: "foil", file: null },
] });
const production = JSON.stringify({ version: 1, pdf: "novel.pdf", die: { pdf: "die.pdf" }, inserts: [{ pdf: "insert-1.pdf" }, { pdf: null }] });

test("the book's PDF alone", async () => {
  assert.deepEqual(await outputPdfs(folder(["novel.pdf", "pages.json"]), "/b"), { book: "/b/novel.pdf", others: [] });
});

test("the plates of finishing are not the book, though they sort before it", async () => {
  assert.deepEqual(await outputPdfs(folder(["novel.01-foil.pdf", "novel.pdf"], { "finishing-plates.json": plates }), "/b"),
    { book: "/b/novel.pdf", others: [] });
});

test("the lines of the die and the inserts are not the book", async () => {
  assert.deepEqual(await outputPdfs(folder(["die.pdf", "insert-1.pdf", "novel.pdf"], { "production.json": production }), "/b"),
    { book: "/b/novel.pdf", others: [] });
  const noDie = JSON.stringify({ version: 1, pdf: "novel.pdf", die: null, inserts: [{ pdf: "insert-1.pdf" }] });
  assert.equal((await outputPdfs(folder(["insert-1.pdf", "novel.pdf"], { "production.json": noDie }), "/b")).book, "/b/novel.pdf");
});

test("any other PDF stays one to choose", async () => {
  assert.deepEqual(await outputPdfs(folder(["a.pdf", "cover.pdf"]), "/b"), { book: "/b/a.pdf", others: ["/b/cover.pdf"] });
  assert.deepEqual(await outputPdfs(folder(["a.pdf", "cover.pdf"], { "production.json": "{", "finishing-plates.json": "[]" }), "/b"),
    { book: "/b/a.pdf", others: ["/b/cover.pdf"] });
});

test("no folder, or no PDF in it", async () => {
  assert.equal((await outputPdfs(folder(["pages.json"]), "/b")).book, undefined);
  const none = { listDir: async () => { throw new Error("no such folder"); }, readText: async () => "" };
  assert.deepEqual(await outputPdfs(none, "/b"), { book: undefined, others: [] });
});
