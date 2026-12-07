import { test } from "node:test";
import assert from "node:assert/strict";
import type { Entry } from "./api.ts";
import { FONT_KINDS, OPEN_KINDS, kindOf, opensOnClick, shownFile, treeRows } from "./workspace.ts";
import {
  clipKindOf, createClipboardGate, fontRowClick, menuTarget, navigate, rovingFocus, runMenuOp, selectAllPaths,
  type NavRow, type TreeMenuItem,
} from "./tree-keys.ts";

const f = (path: string): Entry => ({ path, name: path.slice(path.lastIndexOf("/") + 1), dir: false, children: [] });
const d = (path: string, children: Entry[]): Entry => ({ path, name: path.slice(path.lastIndexOf("/") + 1), dir: true, children });

const rows: NavRow[] = [
  { path: "/w/p", dir: true, open: true, depth: 0 },
  { path: "/w/p/chapters", dir: true, open: true, depth: 1 },
  { path: "/w/p/chapters/01.gm", dir: false, open: false, depth: 2 },
  { path: "/w/p/notes", dir: true, open: false, depth: 1 },
  { path: "/w/a.md", dir: false, open: false, depth: 0 },
];
const paths = rows.map((r) => r.path);

test("ADR 0184 I1: an empty workspace has no row that takes the focus", () => {
  assert.equal(rovingFocus([], null), null);
  assert.equal(rovingFocus([], "/w/a.md"), null);
});

test("ADR 0184 I1: exactly one row holds the focus: the current one while shown, else the first", () => {
  assert.equal(rovingFocus(paths, null), "/w/p");
  assert.equal(rovingFocus(paths, "/w/p/notes"), "/w/p/notes");
  assert.equal(rovingFocus(paths, "/w/gone.md"), "/w/p");
});

test("ADR 0184 I1: the arrows move the focus to the row before and after, and stop at the ends", () => {
  assert.deepEqual(navigate(rows, "/w/p/chapters", "ArrowDown"), { focus: "/w/p/chapters/01.gm" });
  assert.deepEqual(navigate(rows, "/w/p/chapters", "ArrowUp"), { focus: "/w/p" });
  assert.equal(navigate(rows, "/w/p", "ArrowUp"), null);
  assert.equal(navigate(rows, "/w/a.md", "ArrowDown"), null);
  assert.equal(navigate(rows, "/w/gone.md", "ArrowDown"), null);
});

test("ADR 0184 I1: → opens a closed folder and goes to an open folder's first child; ← closes an open folder and goes to the parent", () => {
  assert.deepEqual(navigate(rows, "/w/p/notes", "ArrowRight"), { expand: "/w/p/notes", on: true });
  assert.deepEqual(navigate(rows, "/w/p/chapters", "ArrowRight"), { focus: "/w/p/chapters/01.gm" });
  assert.equal(navigate(rows, "/w/p/chapters/01.gm", "ArrowRight"), null);
  assert.deepEqual(navigate(rows, "/w/p/chapters", "ArrowLeft"), { expand: "/w/p/chapters", on: false });
  assert.deepEqual(navigate(rows, "/w/p/chapters/01.gm", "ArrowLeft"), { focus: "/w/p/chapters" });
  assert.deepEqual(navigate(rows, "/w/p/notes", "ArrowLeft"), { focus: "/w/p" });
  assert.equal(navigate(rows, "/w/a.md", "ArrowLeft"), null);
});

const menus = (calls: string[]) => [
  (path: string, dir: boolean): TreeMenuItem[] => [
    { label: "切り取り", run: () => void calls.push(`cut ${path}`) },
    { label: "コピー", run: () => void calls.push(`copy ${path}`) },
    ...(dir && path !== "/w" ? [{ label: "貼り付け", run: () => void calls.push(`paste ${path}`) }] : []),
    { label: "名前を変える", run: () => void calls.push(`rename ${path}`) },
  ],
  (path: string): TreeMenuItem[] => [{ label: "ゴミ箱に移す", run: () => void calls.push(`trash ${path}`) }],
];

test("ADR 0184 I2: ⌘C, ⌘X, Enter and ⌘⌫ run the focused row's own menu item", () => {
  const calls: string[] = [];
  const focus = { path: "/w/p/chapters/01.gm", dir: false };
  for (const op of ["copy", "cut", "rename", "trash"] as const) assert.equal(runMenuOp(menus(calls), menuTarget(op, focus, ["/w"])), true);
  assert.deepEqual(calls, ["copy /w/p/chapters/01.gm", "cut /w/p/chapters/01.gm", "rename /w/p/chapters/01.gm", "trash /w/p/chapters/01.gm"]);
});

test("ADR 0184 I2: ⌘V on a folder pastes into it, on a file into its parent folder", () => {
  assert.deepEqual(menuTarget("paste", { path: "/w/p/notes", dir: true }, ["/w"]), { path: "/w/p/notes", dir: true, op: "paste" });
  assert.deepEqual(menuTarget("paste", { path: "/w/p/chapters/01.gm", dir: false }, ["/w"]), { path: "/w/p/chapters", dir: true, op: "paste" });
  const calls: string[] = [];
  runMenuOp(menus(calls), menuTarget("paste", { path: "/w/p/chapters/01.gm", dir: false }, ["/w"]));
  assert.deepEqual(calls, ["paste /w/p/chapters"]);
});

test("ADR 0184 I2: ⌘V on a file directly under the workspace, or on the workspace's own row, does nothing", () => {
  assert.equal(menuTarget("paste", { path: "/w/a.md", dir: false }, ["/w"]), null);
  assert.equal(menuTarget("paste", { path: "/w", dir: true }, ["/w"]), null);
  const calls: string[] = [];
  assert.equal(runMenuOp(menus(calls), null), false);
  assert.deepEqual(calls, []);
});

test("ADR 0184 I2: an item the menu does not offer is not run", () => {
  const calls: string[] = [];
  const none = [(): TreeMenuItem[] => [{ label: "切り取り", disabled: true, run: () => void calls.push("cut") }]];
  assert.equal(runMenuOp(none, menuTarget("cut", { path: "/w/a.md", dir: false }, ["/w"])), false);
  assert.equal(runMenuOp(none, menuTarget("rename", { path: "/w/a.md", dir: false }, ["/w"])), false);
  assert.deepEqual(calls, []);
});

test("ADR 0184 I2: ⌘A selects every row shown", () => {
  assert.deepEqual(selectAllPaths(rows), paths);
});

test("ADR 0184 I3: without the tree's focus there is no row to act on", () => {
  for (const op of ["copy", "cut", "paste", "rename", "trash"] as const) assert.equal(menuTarget(op, null, ["/w"]), null);
});

test("ADR 0184 I4: a keydown and a ClipboardEvent of one press run the operation once, in either order", () => {
  const gate = createClipboardGate();
  assert.equal(gate("copy", "key", 0), true);
  assert.equal(gate("copy", "event", 5), false);
  assert.equal(gate("paste", "event", 100), true);
  assert.equal(gate("paste", "key", 105), false);
});

test("ADR 0184 I4: two presses each run, whichever event they come by", () => {
  const gate = createClipboardGate();
  assert.equal(gate("copy", "key", 0), true);
  assert.equal(gate("copy", "key", 50), true);
  assert.equal(gate("copy", "event", 60), false);
  assert.equal(gate("copy", "event", 1000), true);
  assert.equal(gate("copy", "event", 1100), true);
  assert.equal(gate("cut", "key", 1110), true);
  assert.equal(gate("copy", "event", 1115), true);
});

test("ADR 0184 I4: only ⌘C, ⌘X and ⌘V are clipboard strokes", () => {
  assert.equal(clipKindOf("Mod-c"), "copy");
  assert.equal(clipKindOf("Mod-x"), "cut");
  assert.equal(clipKindOf("Mod-v"), "paste");
  assert.equal(clipKindOf("Mod-a"), null);
  assert.equal(clipKindOf("Mod-Shift-c"), null);
});

test("ADR 0184 I5: the tree shows OPEN_KINDS and the font kinds, and nothing else", () => {
  for (const k of [...OPEN_KINDS, ...FONT_KINDS]) assert.equal(shownFile(f(`/w/x.${k}`)), true, k);
  assert.equal(shownFile(f("/w/fonts/readme.bin")), false);
  assert.equal(shownFile(f("/w/fonts/Body.OTF")), true);
  assert.deepEqual([...FONT_KINDS], ["otf", "ttf", "ttc", "otc", "woff", "woff2"]);
});

test("ADR 0184 I5: fonts are shown but do not open on a click as a sheet", () => {
  for (const k of FONT_KINDS) assert.equal(opensOnClick(`/w/x.${k}`), false, k);
});

test("ADR 0184 I5: the boundary table's files in the tree", () => {
  const tree = [
    d("/w/proj", [
      f("/w/proj/manifest.toml"),
      d("/w/proj/fonts", [f("/w/proj/fonts/Body.otf"), f("/w/proj/fonts/readme.bin")]),
      d("/w/proj/build", [f("/w/proj/build/Body.otf")]),
    ]),
    f("/w/Body.otf"),
    d("/w/fonts", [f("/w/fonts/readme.bin")]),
  ];
  const shown = treeRows(tree, new Set(["/w/proj", "/w/proj/fonts", "/w/proj/build", "/w/fonts"]), () => []).map((r) => r.entry.path);
  assert.ok(shown.includes("/w/proj/fonts/Body.otf"));
  assert.ok(shown.includes("/w/proj/build/Body.otf"));
  assert.ok(shown.includes("/w/Body.otf"));
  assert.ok(!shown.includes("/w/fonts/readme.bin"));
  assert.ok(!shown.includes("/w/proj/fonts/readme.bin"));
});

test("ADR 0184 I6: a font in a project opens its specimen tab by the project and the relative path", () => {
  assert.deepEqual(fontRowClick("/w/proj/fonts/Body.otf", ["/w/proj"]), { project: "/w/proj", path: "fonts/Body.otf" });
  assert.deepEqual(fontRowClick("/w/proj/build/Body.otf", ["/w/proj"]), { project: "/w/proj", path: "build/Body.otf" });
  assert.equal(kindOf("/w/proj/fonts/Body.otf"), "otf");
});

test("ADR 0184 I6: a font outside every project, or a file that is no font, opens no specimen", () => {
  assert.equal(fontRowClick("/w/Body.otf", ["/w/proj"]), null);
  assert.equal(fontRowClick("/w/proj/chapters/01.gm", ["/w/proj"]), null);
});
