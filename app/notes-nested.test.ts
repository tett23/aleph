// The notes and goals of a sheet in a project inside another (docs/adr/0355): the panel and the tree
// are mounted with stand-ins for the elements and the disk.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer, type ViteDevServer } from "vite";
import type { Ctx } from "./ctx.ts";
import { shownRecords, type Root } from "./keywords.ts";
import { planMoveMetadata, moveMetadataRoots } from "./notes-move.ts";
import { parseMeta, writeMeta } from "./notes.ts";

const BOOK = "/w/book";
const JACKET = `${BOOK}/cover/jacket`;
const SHEET = `${JACKET}/jacket.gm`;
const notesOf = (root: string) => `${root}/.aleph/notes.json`;
const wait = (ms: number) => new Promise((next) => setTimeout(next, ms));

let server: ViteDevServer;
const previousWindow = globalThis.window;
before(async () => {
  Object.assign(globalThis, { window: globalThis });
  server = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false, watch: null } });
});
after(async () => {
  await server.close();
  Object.assign(globalThis, { window: previousWindow });
});

type Event = { target: object };
type Panel = { innerHTML: string; oninput: (e: Event) => void; onclick: (e: Event) => void };

/** The panel and the tree of the jacket's sheet, or another, over these files. */
const opened = async (disk: Map<string, string>, sheet = SHEET, project = JACKET) => {
  const { api } = await server.ssrLoadModule("/app/api.ts");
  const { forgetMeta, mountAttach } = await server.ssrLoadModule("/app/attach.ts");
  const { createStore, initialState } = await server.ssrLoadModule("/app/store.ts");
  const { normalize } = await server.ssrLoadModule("/app/config.ts");
  [BOOK, JACKET].forEach(forgetMeta);
  api.readText = async (path: string) => {
    if (!disk.has(path)) throw new Error("not found");
    return disk.get(path)!;
  };
  api.makeDir = async () => {};
  api.writeText = async (path: string, text: string) => { disk.set(path, text); };
  api.manifestSettings = async () => ({ chapters: [], separators: [], fallback: "blank-line" });
  api.plotTargets = async () => ({});
  const store = createStore({ ...initialState(), workspace: "/w", workspaces: ["/w"] });
  store.dispatch({ type: "open", docs: [{ path: sheet, workspace: "/w", project, text: "本文", saved: "本文", kind: "gm", grid: { chars: 40, lines: 16, vertical: false } }] });
  const ctx = {
    store, config: normalize({}), projects: [BOOK, JACKET], beforeRename: [], onRename: [],
    rightSidebar: {}, status: [], decor: [], settings: [], editors: new Map(), toast() {}, refresh() {},
  } as unknown as Ctx;
  mountAttach(ctx);
  const panel = { innerHTML: "" } as Panel;
  const draw = () => ctx.rightSidebar.attach!.render(panel as unknown as HTMLElement, ctx);
  await draw();
  ctx.decor[0](sheet, ctx);
  await wait(20);
  return {
    note: () => /data-note[^>]*>([^<]*)</.exec(panel.innerHTML)![1],
    goal: () => Number(/data-goal[^>]*value="(\d*)"/.exec(panel.innerHTML)![1]),
    ring: () => /\/ ([\d,]+) 字/.exec(ctx.decor[0](sheet, ctx))?.[1] ?? null,
    write: async (note: string) => {
      panel.oninput({ target: { dataset: { note: "" }, value: note } });
      await wait(460);
      await draw();
    },
    writeGoal: async (goal: string) => {
      panel.oninput({ target: { dataset: { goal: "" }, value: goal } });
      await wait(460);
      await draw();
    },
  };
};
const text = (records: object) => JSON.stringify(records);

test("ADR 0355 I7: a sheet of a cover shows its own record, else the one in the book's notes.json, else none", async () => {
  const outer = { "cover/jacket/jacket.gm": { goal: 900, note: "外", done: [] } };
  const inner = { "jacket.gm": { goal: 300, note: "内", done: [] } };
  const cases: [string, object | null, object | null, string, number, string | null][] = [
    ["neither", null, null, "", 0, null],
    ["the book only", outer, null, "外", 900, "900"],
    ["the cover only", null, inner, "内", 300, "300"],
    ["both", outer, inner, "内", 300, "300"],
  ];
  for (const [name, book, jacket, note, goal, ring] of cases) {
    const disk = new Map<string, string>();
    if (book) disk.set(notesOf(BOOK), text(book));
    if (jacket) disk.set(notesOf(JACKET), text(jacket));
    const before = new Map(disk);
    const panel = await opened(disk);
    assert.deepEqual([panel.note(), panel.goal(), panel.ring()], [note, goal, ring], name);
    // looking changes nothing, and a change goes to the cover with the rest of the record
    assert.deepEqual(disk, before, name);
    await panel.write("書きなおし");
    assert.deepEqual([panel.note(), panel.goal()], ["書きなおし", goal], name);
    assert.equal(disk.get(notesOf(BOOK)), before.get(notesOf(BOOK)), name);
    assert.deepEqual(parseMeta(disk.get(notesOf(JACKET))!), { "jacket.gm": { ...(goal ? { goal } : {}), note: "書きなおし", done: [] } }, name);
  }
});

test("ADR 0355 I7: a note emptied in a cover stays empty, though the book's notes.json has one", async () => {
  const disk = new Map([[notesOf(BOOK), text({ "cover/jacket/jacket.gm": { note: "外", done: [] } })]]);
  const panel = await opened(disk);
  await panel.write("");
  assert.equal(panel.note(), "");
  // read again from the disk, and after another sheet of the cover is written
  assert.equal((await opened(disk)).note(), "");
  await (await opened(disk, `${JACKET}/flap.gm`)).write("袖");
  assert.equal((await opened(disk)).note(), "");
  assert.deepEqual(Object.keys(JSON.parse(disk.get(notesOf(JACKET))!)).sort(), ["flap.gm", "jacket.gm"]);
});

test("ADR 0355 I3, I7: a sheet of the book keeps its record in the book, and an emptied one is left out", async () => {
  const disk = new Map([[notesOf(BOOK), text({ "01.gm": { note: "章", done: [] } })]]);
  const panel = await opened(disk, `${BOOK}/01.gm`, BOOK);
  assert.equal(panel.note(), "章");
  await panel.write("");
  assert.equal(disk.get(notesOf(BOOK)), "{}\n");
  assert.equal(disk.has(notesOf(JACKET)), false);
});

test("ADR 0355 I7: the keywords count a sheet's record once, and a change of it is the cover's", () => {
  const record = (keywords: string[]) => ({ note: "", done: [], keywords });
  const roots: Root[] = [
    { root: "/w", meta: { "loose.gm": record(["海"]) } },
    { root: BOOK, meta: { "01.gm": record(["海"]), "cover/jacket/jacket.gm": record(["帯"]), "cover/jacket/flap.gm": record(["袖"]) } },
    { root: JACKET, meta: { "jacket.gm": record(["海"]) } },
  ];
  const sheets = new Set([SHEET, `${JACKET}/flap.gm`]);
  assert.deepEqual(shownRecords(roots, [BOOK, JACKET], sheets), [
    roots[0],
    { root: BOOK, meta: { "01.gm": record(["海"]) } },
    { root: JACKET, meta: { "jacket.gm": record(["海"]), "flap.gm": { ...record(["袖"]), shadows: true } } },
  ]);
  // what is left in the book of a cover's sheet that the tree no longer has counts nowhere
  assert.deepEqual(shownRecords(roots, [BOOK, JACKET], new Set([SHEET]))[2], roots[2]);
  assert.deepEqual(shownRecords(roots.slice(0, 2), [BOOK], new Set()), roots.slice(0, 2));
});

test("ADR 0355 I7: a record that hides an outer one is written though it is empty, in the form of the others", () => {
  assert.equal(writeMeta({ "a.gm": { note: "", done: [] }, "b.gm": { note: "", done: [], shadows: true } }), '{\n  "b.gm": {\n    "note": "",\n    "done": []\n  }\n}\n');
  assert.deepEqual(parseMeta('{"b.gm":{"note":"","done":[]}}'), { "b.gm": { note: "", done: [], shadows: true } });
});

test("ADR 0355 I7: a record in the book's notes.json follows a cover's sheet that was moved outside Aleph", () => {
  const projects = [BOOK, JACKET];
  const note = { note: "外", done: [] };
  const from = SHEET;
  const to = `${JACKET}/front.gm`;
  const roots = moveMetadataRoots("/w", from, to, projects);
  assert.deepEqual(roots, ["/w", JACKET, BOOK]);
  const planned = (book: object, jacket: object | null) => planMoveMetadata("/w", from, to, projects, new Map([
    ["/w", null], [JACKET, jacket && text(jacket)], [BOOK, text(book)],
  ])).map(({ path, after }) => [path, JSON.parse(after)]);
  assert.deepEqual(planned({ "cover/jacket/jacket.gm": note }, null), [[notesOf(BOOK), { "cover/jacket/front.gm": note }]]);
  assert.deepEqual(planned({ "01.gm": note }, { "jacket.gm": note }), [[notesOf(JACKET), { "front.gm": note }]]);
});

test("ADR 0355 I7: a sheet moved out of the book outside Aleph takes a copy of the note it showed, and the book keeps its own", () => {
  const projects = [BOOK, JACKET, "/w/other"];
  const outer = { "cover/jacket/jacket.gm": { note: "外", done: [] }, "01.gm": { note: "章", done: [] } };
  const mine = { note: "内", done: [] };
  const planned = (to: string, stores: Record<string, object>) => {
    const roots = moveMetadataRoots("/w", SHEET, to, projects);
    return Object.fromEntries(planMoveMetadata("/w", SHEET, to, projects, new Map(roots.map((r) => [r, stores[r] ? text(stores[r]) : null])))
      .map(({ path, after }) => [path, JSON.parse(after)]));
  };
  assert.deepEqual(planned("/w/other/x.gm", { [BOOK]: outer }), { [notesOf("/w/other")]: { "x.gm": outer["cover/jacket/jacket.gm"] } });
  assert.deepEqual(planned("/w/x.gm", { [BOOK]: outer }), { [notesOf("/w")]: { "x.gm": outer["cover/jacket/jacket.gm"] } });
  // the cover's own record is the one that goes, and one already there stays
  assert.deepEqual(planned("/w/other/x.gm", { [BOOK]: outer, [JACKET]: { "jacket.gm": mine } }), { [notesOf(JACKET)]: {}, [notesOf("/w/other")]: { "x.gm": mine } });
  assert.deepEqual(planned("/w/other/x.gm", { [BOOK]: outer, "/w/other": { "x.gm": mine } }), {});
});

test("ADR 0355 I7: a cover moved out of the book outside Aleph takes copies into its own file, at the new place", () => {
  const projects = [BOOK, JACKET];
  const outer = { "cover/jacket/jacket.gm": { note: "外", done: [] }, "cover/jacket/flap.gm": { note: "袖", done: [] } };
  const roots = moveMetadataRoots("/w", JACKET, "/w/jacket", projects, true);
  assert.ok(roots.includes("/w/jacket"));
  const own = { "jacket.gm": { note: "内", done: [] } };
  const plan = planMoveMetadata("/w", JACKET, "/w/jacket", projects, new Map(roots.map((r) => [r, r === BOOK ? text(outer) : r === "/w/jacket" ? text(own) : null])));
  assert.deepEqual(plan.map(({ path, after }) => [path, JSON.parse(after)]), [[notesOf("/w/jacket"), { ...own, "flap.gm": outer["cover/jacket/flap.gm"] }]]);
});

test("ADR 0355 I7: a move reads no notes outside its workspace, though the book around the cover is another workspace", () => {
  const roots = moveMetadataRoots(JACKET, SHEET, `${JACKET}/front.gm`, [BOOK, JACKET]);
  assert.deepEqual(roots, [JACKET]);
  const plan = planMoveMetadata(JACKET, SHEET, `${JACKET}/front.gm`, [BOOK, JACKET], new Map([[JACKET, text({ "jacket.gm": { note: "内", done: [] } })]]));
  assert.deepEqual(plan.map(({ path, after }) => [path, JSON.parse(after)]), [[notesOf(JACKET), { "front.gm": { note: "内", done: [] } }]]);
});
