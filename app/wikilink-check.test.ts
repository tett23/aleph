import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { Diag } from "./ed/diag.ts";
import { editorPath, type CheckPort } from "./sheet-checks.ts";
import type { Doc } from "./store.ts";
import { createWikilinkChecks } from "./wikilink-check.ts";
import { followLinkAt, type Wikilink } from "./wikilink.ts";

const docOf = (path: string, kind: string) => ({ path, kind, text: "" }) as Doc;

/** A port whose path and text can be changed, with its listeners and the diagnostics set. */
const fakePort = (path: string, text: string) => {
  const s = { path, text, listeners: new Set<() => void>(), set: [] as { list: Diag[]; source: string }[] };
  const port: CheckPort = {
    path: () => s.path,
    text: () => s.text,
    listen: (f) => (s.listeners.add(f), () => void s.listeners.delete(f)),
    setDiagnostics: (list, source) => void s.set.push({ list, source }),
  };
  return { s, port };
};

test("ADR 0231 I1: the wikilink check is given for an md sheet and null for others", () => {
  const checks = createWikilinkChecks({ diagnose: () => [], changed: () => {} });
  assert.equal(typeof checks.register(docOf("/w/a.md", "md")), "function");
  assert.equal(checks.register(docOf("/w/a.gm", "gm")), null);
  assert.equal(checks.register(docOf("/w/a.txt", "txt")), null);
});

test("ADR 0231 I1: the check sets the diagnostics of source wikilink and stops on cleanup", async () => {
  const diag: Diag = { from: 0, to: 5, severity: "warning", message: "m", source: "wikilink" };
  const checks = createWikilinkChecks({ diagnose: () => [diag], changed: () => {} });
  const { s, port } = fakePort("/w/a.md", "[[z]]");
  const stop = checks.register(docOf("/w/a.md", "md"))!(port);
  await Promise.resolve();
  assert.deepEqual(s.set, [{ list: [diag], source: "wikilink" }]);
  checks.markAll();
  assert.equal(s.set.length, 2);
  stop();
  checks.markAll();
  assert.equal(s.set.length, 2);
  assert.equal(s.listeners.size, 0);
});

test("ADR 0231 I2: editorPath gives the key of ctx.editors that holds the editor, the new one after a rename", () => {
  const self = { name: "editor" };
  const editors = new Map<string, unknown>([["/w/a.md", self], ["/w/c.md", { name: "other" }]]);
  assert.equal(editorPath(editors, self, "/w/a.md"), "/w/a.md");
  editors.delete("/w/a.md");
  editors.set("/w/b.md", self);
  assert.equal(editorPath(editors, self, "/w/a.md"), "/w/b.md");
  assert.equal(editorPath(new Map(), self, "/w/a.md"), "/w/a.md");
});

test("ADR 0231 I2: a change after a rename is read with the new path", async () => {
  const seen: string[] = [];
  const checks = createWikilinkChecks({ diagnose: (path) => (seen.push(`diagnose ${path}`), []), changed: (path) => void seen.push(`changed ${path}`) }, 0);
  const { s, port } = fakePort("/w/a.md", "[[x]]");
  const stop = checks.register(docOf("/w/a.md", "md"))!(port);
  await Promise.resolve();
  s.path = "/w/b.md";
  s.listeners.forEach((f) => f());
  await new Promise((r) => setTimeout(r, 5));
  checks.markAll();
  stop();
  assert.deepEqual(seen, ["diagnose /w/a.md", "changed /w/b.md", "diagnose /w/b.md"]);
});

test("ADR 0231 I2: the Canvas editor gives the check port the path of editorPath", () => {
  // the Canvas editor is the only editor (docs/adr/0236)
  for (const file of ["app/editor/canvas-trial/host.ts"]) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    const start = source.indexOf("startSheetChecks(ctx.sheetChecks, doc,");
    assert.ok(start >= 0, `${file} starts the sheet checks`);
    assert.match(source.slice(start, start + 400), /path: \(\) => editorPath\(ctx\.editors, /, `${file} gives path()`);
  }
});

/** followLinkAt with a counting follow. */
const followIn = (text: string, pos: number) => {
  const followed: Pick<Wikilink, "target">[] = [];
  const taken = followLinkAt(text, pos, (l) => void followed.push(l));
  return { taken, targets: followed.map((l) => l.target) };
};

test("ADR 0231 I4: a position before the target of [[a]] follows it once", () => {
  assert.deepEqual(followIn("[[a]]", 2), { taken: true, targets: ["a"] });
});

test("ADR 0231 I4: the position right after [[a]] follows it once (both ends included)", () => {
  assert.deepEqual(followIn("[[a]]", 5), { taken: true, targets: ["a"] });
  assert.deepEqual(followIn("[[a]]", 0), { taken: true, targets: ["a"] });
});

test("ADR 0231 I4: the position one character after the link does not follow and is not taken", () => {
  assert.deepEqual(followIn("[[a]] x", 6), { taken: false, targets: [] });
});

test("ADR 0231 I4: a link to a missing sheet follows once (follow asks to make it)", () => {
  assert.deepEqual(followIn("見て [[z]]", 5), { taken: true, targets: ["z"] });
});
