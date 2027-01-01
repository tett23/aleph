import { test } from "node:test";
import assert from "node:assert/strict";
import { mdImageInsert, pasteAndTell, pasteAtLine, pasteKind, pastedName, pastePlace, toPng } from "./pasteimage.ts";
import { freeName } from "./library.ts";

test("what a paste is: text wins; images only without text; otherwise nothing", () => {
  assert.equal(pasteKind("文", []), "text");
  assert.equal(pasteKind("", ["image/png"]), "image");
  assert.equal(pasteKind("文と画像", ["image/png"]), "text");
  assert.equal(pasteKind("", ["application/pdf"]), "none");
  assert.equal(pasteKind("", []), "none");
});

test("names from the time, zero-padded; .jpg for JPEG, .png for the rest", () => {
  const d = new Date(2026, 0, 2, 3, 4, 5);
  assert.equal(pastedName(d, "image/png"), "pasted-20260102-030405.png");
  assert.equal(pastedName(d, "image/jpeg"), "pasted-20260102-030405.jpg");
  assert.equal(pastedName(d, "image/tiff"), "pasted-20260102-030405.png");
  assert.deepEqual(["image/png", "image/jpeg", "image/tiff", "image/gif", "image/webp"].map(toPng), [false, false, true, true, true]);
});

test("several images at once do not share a name", async () => {
  const taken = new Set(["/p/images/pasted-20260102-030405.png"]);
  const fs = { exists: async (p: string) => taken.has(p) };
  const a = await freeName(fs as never, "/p/images", "pasted-20260102-030405.png");
  taken.add(`/p/images/${a}`);
  const b = await freeName(fs as never, "/p/images", "pasted-20260102-030405.png");
  assert.deepEqual([a, b], ["pasted-20260102-030405-2.png", "pasted-20260102-030405-3.png"]);
});

test("where the images go: a project's images/ for its .gm, the sheet's folder's images/ for .md; none for .gm outside projects", () => {
  const projects = ["/w/p"];
  assert.deepEqual(pastePlace("/w/p/chapters/01.gm", "gm", projects), { dir: "/w/p/images", ref: "images" });
  assert.equal(pastePlace("/w/notes/a.gm", "gm", projects), null);
  assert.deepEqual(pastePlace("/w/p/notes/a.md", "md", projects), { dir: "/w/p/notes/images", ref: "images" });
  assert.deepEqual(pastePlace("/w/a.md", "md", projects), { dir: "/w/images", ref: "images" });
  assert.equal(pastePlace("/w/a.txt", "txt", projects), null);
});

test("Markdown: image lines after the caret's line, with blank lines around", () => {
  assert.deepEqual(mdImageInsert("一\n二", 1, ["images/a.png"]), { at: 2, insert: "\n![a.png](images/a.png)\n\n" });
  assert.deepEqual(mdImageInsert("一\n\n二", 2, ["images/a.png"]), { at: 3, insert: "![a.png](images/a.png)\n\n" });
  assert.deepEqual(mdImageInsert("一", 1, ["images/a.png", "images/b.png"]), { at: 1, insert: "\n\n![a.png](images/a.png)\n\n![b.png](images/b.png)\n" });
});

/** What the paste told: the toasts and the notifications. */
const teller = () => {
  const toasts: string[] = [];
  const notes: { message: string; level?: string; sticky?: boolean }[] = [];
  return { toasts, notes, tell: { toast: (m: string) => void toasts.push(m), notify: (o: { message: string; level?: string; sticky?: boolean }) => void notes.push(o) } };
};
const NOT_INSERTED = "error[A01069]: 貼り付けた画像を保存しましたが、シートに参照を差し込めませんでした。シートを開き、次の画像への参照を書いてください：";

test("ADR 0233 I1: one image written but not inserted is told once, sticky, with its reference, and no toast", async () => {
  const t = teller();
  await pasteAndTell(t.tell, "md", 1, async () => ["images/a.png"], () => false);
  assert.deepEqual(t.notes, [{ message: `${NOT_INSERTED}images/a.png`, level: "error", sticky: true }]);
  assert.deepEqual(t.toasts, []);
});

test("ADR 0233 I1: two images not inserted are told once, their references joined with 、", async () => {
  const t = teller();
  await pasteAndTell(t.tell, "gm", 1, async () => ["images/a.png", "images/b.png"], async () => false);
  assert.equal(t.notes.length, 1);
  assert.equal(t.notes[0].message, `${NOT_INSERTED}images/a.png、images/b.png`);
  assert.deepEqual(t.toasts, []);
});

test("ADR 0233 I2: an inserted image is not told as not inserted, and gets the toast once", async () => {
  const t = teller();
  await pasteAndTell(t.tell, "md", 1, async () => ["images/a.png"], () => true);
  assert.deepEqual(t.notes, []);
  assert.deepEqual(t.toasts, ["画像を差し込みました"]);
});

test("ADR 0233 I1: the references come back from pasteAtLine with whether they were inserted", async () => {
  assert.deepEqual(await pasteAtLine("md", 1, async () => ["images/a.png"], () => false), { refs: ["images/a.png"], inserted: false });
});
