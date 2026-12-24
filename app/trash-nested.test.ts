// The notes of a sheet in a project inside another through the trash (docs/adr/0355): the trash runs over a
// disk held in memory, and the notes seen after it are what the panel would show.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer, type ViteDevServer } from "vite";
import { projectsAround } from "./workspace.ts";

const BOOK = "/w/book";
const JACKET = `${BOOK}/cover/jacket`;
const notesOf = (root: string) => `${root}/.aleph/notes.json`;
const text = (records: object) => JSON.stringify(records);
const note = (words: string) => ({ note: words, done: [] });

let server: ViteDevServer;
const previous = { window: globalThis.window, document: globalThis.document };
before(async () => {
  const button = { addEventListener() {} };
  const element = () => ({ innerHTML: "", querySelector: () => button, remove() {} });
  Object.assign(globalThis, {
    window: globalThis,
    document: { createElement: () => ({ content: { firstElementChild: element() } }), body: { append() {} } },
  });
  server = await createServer({
    configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false, watch: null },
    // every question is answered yes
    plugins: [{ name: "yes", enforce: "pre", transform: (code, id) => id.endsWith("/app/ui/dom.ts") ? code.replace("export const confirmDialog =", "export const confirmDialog = async () => true;\nconst _asked =") : undefined }],
  });
});
after(async () => {
  await server.close();
  Object.assign(globalThis, previous);
});

type Entry = { path: string; name: string; dir: boolean; children: Entry[] };

// the trash keeps the functions of the disk that it was loaded with, so the disk is one variable
let disk = new Map<string, string>();

/** A book with a jacket inside and these notes, and what trashes and restores in it. */
const opened = async (notes: Record<string, object>) => {
  const files = new Map<string, string>([
    ...[`${BOOK}/manifest.toml`, `${BOOK}/01.gm`, `${JACKET}/manifest.toml`, `${JACKET}/jacket.gm`, `${JACKET}/flap.gm`].map((p) => [p, ""] as const),
    ...Object.entries(notes).map(([root, records]) => [notesOf(root), text(records)] as const),
  ]);
  disk = files;
  const { api } = await server.ssrLoadModule("/app/api.ts");
  const { forgetMeta } = await server.ssrLoadModule("/app/attach.ts");
  const { createStore, initialState } = await server.ssrLoadModule("/app/store.ts");
  const { parseMeta } = await server.ssrLoadModule("/app/notes.ts");
  const { parseEntry } = await server.ssrLoadModule("/app/trash.ts");
  [BOOK, JACKET, `${JACKET}-2`, "/w"].forEach(forgetMeta);
  const list = (dir: string, hidden: boolean): Entry[] =>
    [...new Set([...disk.keys()].filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1).split("/")[0]))]
      .filter((name) => hidden || !name.startsWith("."))
      .map((name) => ({ path: `${dir}/${name}`, name, dir: !disk.has(`${dir}/${name}`), children: list(`${dir}/${name}`, hidden) }));
  const under = (p: string, root: string) => p === root || p.startsWith(`${root}/`);
  Object.assign(api, {
    listTree: async (dir: string, opts?: { showHidden?: boolean }) => list(dir, !!opts?.showHidden),
    readText: async (p: string) => {
      if (!disk.has(p)) throw new Error("not found");
      return disk.get(p)!;
    },
    writeText: async (p: string, t: string) => void disk.set(p, t),
    makeDir: async () => {},
    exists: async (p: string) => [...disk.keys()].some((q) => under(q, p)),
    trashDir: async () => "/t",
    listDir: async () => [],
    treeTitle: async () => null,
    manifestSettings: async () => ({ chapters: [], separators: [], fallback: "blank-line" }),
    removeManifestChapters: async (src: string) => ({ src, removed: [] }),
    movePath: async (from: string, to: string) => {
      for (const [p, t] of [...disk]) if (under(p, from)) disk.delete(p), disk.set(to + p.slice(from.length), t);
    },
    removePath: async (path: string) => {
      for (const p of [...disk.keys()]) if (under(p, path)) disk.delete(p);
    },
  });
  const { moveToTrash, restore } = await server.ssrLoadModule("/app/trashpanel.ts");
  const { reloadTree } = await server.ssrLoadModule("/app/ui/tree.ts");
  const ctx = {
    store: createStore({ ...initialState(), workspace: "/w", workspaces: ["/w"] }),
    projects: [], titles: new Map(), decor: [], refresh() {}, toast() {}, notify: (n: { message: string }) => assert.fail(n.message),
  } as { projects: string[] };
  await reloadTree(ctx);
  assert.deepEqual(ctx.projects, [BOOK, JACKET]);
  return {
    disk: files, ctx,
    /** What the sheet shows, by the files. */
    shown: (path: string): string | undefined =>
      projectsAround(path, ctx.projects).map((root) => parseMeta(disk.get(notesOf(root)) ?? "")[path.slice(root.length + 1)]?.note).find((n) => n !== undefined),
    /** Trashes it, puts something else in its place if `taken`, and restores it from what the trash wrote. */
    roundTrip: async (path: string, taken: boolean) => {
      assert.equal(await moveToTrash(ctx, path), true);
      const entry = parseEntry([...disk].find(([p]) => p.startsWith("/t/") && p.endsWith("/entry.json"))![1]);
      if (taken) disk.set(path, "");
      await restore(ctx, entry);
      return entry;
    },
  };
};

const OUTER = { "01.gm": note("章"), "cover/jacket/jacket.gm": note("外"), "cover/jacket/flap.gm": note("袖") };

test("ADR 0355 I7: a cover's sheet restored under another name keeps the note that it showed from the book", async () => {
  const cases: [string, Record<string, object>, string][] = [
    ["the book only", { [BOOK]: OUTER }, "外"],
    ["both", { [BOOK]: OUTER, [JACKET]: { "jacket.gm": note("内") } }, "内"],
    ["emptied in the cover", { [BOOK]: OUTER, [JACKET]: { "jacket.gm": note("") } }, ""],
  ];
  for (const [name, notes, words] of cases) for (const taken of [false, true]) {
    const w = await opened(notes);
    assert.equal(w.shown(`${JACKET}/jacket.gm`), words, name);
    await w.roundTrip(`${JACKET}/jacket.gm`, taken);
    assert.equal(w.shown(`${JACKET}/jacket${taken ? "-2" : ""}.gm`), words, name);
    assert.deepEqual(JSON.parse(w.disk.get(notesOf(BOOK))!), OUTER, name);
  }
});

test("ADR 0355 I7: a cover, or the folder of it, restored under another name keeps the notes that its sheets showed", async () => {
  for (const folder of [JACKET, `${BOOK}/cover`]) for (const taken of [false, true]) {
    const w = await opened({ [BOOK]: OUTER, [JACKET]: { "jacket.gm": note("内") } });
    await w.roundTrip(folder, taken);
    const cover = JACKET.replace(folder, folder + (taken ? "-2" : ""));
    assert.deepEqual([w.shown(`${cover}/jacket.gm`), w.shown(`${cover}/flap.gm`)], ["内", "袖"], folder);
    assert.deepEqual(JSON.parse(w.disk.get(notesOf(BOOK))!), OUTER, folder);
  }
});

test("ADR 0355 I3, I7: a chapter's own note leaves the book's file with it, and comes back", async () => {
  const w = await opened({ [BOOK]: OUTER });
  const entry = await w.roundTrip(`${BOOK}/01.gm`, true);
  assert.deepEqual(entry.notes, { root: BOOK, removed: { "01.gm": note("章") } });
  const { "01.gm": own, ...others } = OUTER;
  assert.deepEqual(JSON.parse(w.disk.get(notesOf(BOOK))!), { ...others, "01-2.gm": own });
});
