import assert from "node:assert/strict";
import test from "node:test";
import { libraryTrashMenu, libraryTrashPrompt, libraryTrashTarget, trashLibraryAsset, type TrashDeps } from "./library-trash.ts";
import type { LibraryEntry } from "./library-view-model.ts";
import { parseEntry } from "./trash.ts";

const entry = (changes: Partial<LibraryEntry> = {}): LibraryEntry => ({
  kind: "image", name: "logo.png", path: "/lib/images/logo.png", relative: "images/logo.png",
  workspace: null, project: null, shared: true, declaration: null, copyable: true, disabled: false, ...changes,
});

const deps = (confirm: boolean, moved: string[] = []): TrashDeps => ({
  openSheets: async () => ["/lib/templates/Novel/one.gm"],
  plan: async ({ asset }) => ({ name: asset.split("/").pop()!, relative: asset, files: 1, revision: "r1" }),
  confirm: async () => confirm,
  trash: async ({ asset }) => { moved.push(asset); return { id: "1-asset-0" }; },
});

test("Aleph ADR 0173 I1: the right-clicked row is the target, not the row already selected", () => {
  const rows = [entry({ name: "a.png", path: "/lib/images/a.png" }), entry({ name: "b.png", path: "/lib/images/b.png" })];
  const selected = rows[0];
  const clicked = rows[1];
  const target = libraryTrashTarget({ entry: clicked }, "/lib");
  assert.notEqual(selected.path, target?.path);
  assert.deepEqual(target, { path: "/lib/images/b.png", name: "b.png", library: "/lib" });
  assert.deepEqual(libraryTrashTarget({ template: { name: "Novel", path: "/lib/templates/Novel" } }, "/lib"),
    { path: "/lib/templates/Novel", name: "Novel", library: "/lib" });
});

test("Aleph ADR 0173 I1: rows that are not shared assets get no menu item", () => {
  const run = () => {};
  const items = libraryTrashMenu(libraryTrashTarget({ entry: entry() }, "/lib"), run);
  assert.deepEqual(items.map(item => item === "-" ? item : item.label), ["ゴミ箱に移す"]);
  for (const row of [
    entry({ shared: false, workspace: "/w", project: "/w/book" }),
    entry({ kind: "aleph", shared: false }),
    entry({ kind: "golem", shared: false, declaration: { manifest: "/w/book/manifest.toml", name: "x", reference: "x.wasm", local: true, placed: false } }),
  ]) assert.deepEqual(libraryTrashMenu(libraryTrashTarget({ entry: row }, "/lib"), run), []);
  assert.equal(libraryTrashTarget({ entry: entry() }, null), null);
  assert.equal(libraryTrashTarget(null, "/lib"), null);
});

test("Aleph ADR 0173 I1: cancelling the confirmation moves nothing", async () => {
  const moved: string[] = [];
  const target = libraryTrashTarget({ entry: entry() }, "/lib")!;
  assert.deepEqual(await trashLibraryAsset(target, deps(false, moved)), { status: "cancelled" });
  assert.deepEqual(moved, []);
  assert.deepEqual(await trashLibraryAsset(target, deps(true, moved)), { status: "moved", id: "1-asset-0" });
  assert.deepEqual(moved, ["/lib/images/logo.png"]);
});

test("Aleph ADR 0173 I1: the confirmation names the asset and the projects that may lose it", () => {
  const text = libraryTrashPrompt("logo.png");
  assert.match(text, /「logo\.png」/);
  assert.match(text, /共有ライブラリから外れ/);
  assert.match(text, /参照するプロジェクト/);
});

test("Aleph ADR 0173 I5: a shared asset's trash record keeps its library and path", () => {
  const record = { id: "1-asset-0", original: "/lib/images/logo.png", deletedAt: 1, workspace: "/lib", kind: "asset", chapters: null, notes: null,
    asset: { library: "/lib", relative: "images/logo.png", name: "logo.png" } };
  assert.deepEqual(parseEntry(JSON.stringify(record)), record);
  assert.equal(parseEntry(JSON.stringify({ ...record, asset: null })), null);
});
