import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { Entry } from "./api.ts";
import { OPEN_KINDS, TEXT_KINDS, collectProjects, flatProjectRows, opensOnClick, projectsIn, workspaceRows, kindOf, projectFamily, projectOf, readGrid, titleOf, treeRows, workspaceOf } from "./workspace.ts";

const f = (path: string): Entry => ({ path, name: path.slice(path.lastIndexOf("/") + 1), dir: false, children: [] });
const d = (path: string, children: Entry[]): Entry => ({ path, name: path.slice(path.lastIndexOf("/") + 1), dir: true, children });

const tree: Entry[] = [
  d("/w/notes", [f("/w/notes/a.md"), f("/w/notes/x.bin")]),
  d("/w/novel", [
    d("/w/novel/chapters", [f("/w/novel/chapters/01.gm"), f("/w/novel/chapters/02.gm"), f("/w/novel/chapters/99.gm")]),
    d("/w/novel/inner", [f("/w/novel/inner/manifest.toml")]),
    f("/w/novel/manifest.toml"),
    f("/w/novel/plot.csv"),
    f("/w/novel/style.toml"),
  ]),
  d("/w/group", [d("/w/group/short", [f("/w/group/short/manifest.toml")])]),
];

test("ADR 0355 I1: projects at any depth, inside a project too", () => {
  assert.deepEqual(collectProjects(tree), ["/w/novel", "/w/novel/inner", "/w/group/short"]);
});

test("project and workspace of a path", () => {
  assert.equal(projectOf("/w/novel/chapters/01.gm", ["/w/novel"]), "/w/novel");
  assert.equal(projectOf("/w/novelx/a.gm", ["/w/novel"]), null);
  assert.equal(workspaceOf("/w/a/b.gm", ["/w", "/w/a"]), "/w/a");
  assert.equal(workspaceOf("/x/b.gm", ["/w"]), null);
});

test("kinds", () => {
  assert.equal(kindOf("/a/b.mermaid"), "mmd");
  assert.equal(kindOf("/a/b.GM"), "gm");
});

test("tree rows: chapters first in the manifest's order, then the plot, then the rest", () => {
  const rows = treeRows(tree, new Set(["/w/novel", "/w/novel/chapters", "/w/notes"]), () => ["/w/novel/chapters/02.gm", "/w/novel/chapters/01.gm"]);
  const names = rows.map((r) => (r.t === "dir" ? `${r.entry.name}/` : r.entry.name) + (r.t === "file" && r.plot ? "*" : ""));
  assert.deepEqual(names, ["notes/", "a.md", "novel/", "plot.csv*", "chapters/", "02.gm", "01.gm", "99.gm", "inner/", "manifest.toml", "style.toml", "group/"]);
  const novel = rows.find((r) => r.t === "dir" && r.entry.name === "novel");
  assert.equal(novel?.t === "dir" && novel.project, true);
});

test("a chapters folder remains visible when it contains only registered chapters", () => {
  const t = [d("/w/p", [d("/w/p/chapters", [f("/w/p/chapters/01.gm")]), f("/w/p/manifest.toml")])];
  const rows = treeRows(t, new Set(["/w/p", "/w/p/chapters"]), () => ["/w/p/chapters/01.gm"]);
  assert.deepEqual(rows.map((r) => r.entry.name), ["p", "chapters", "01.gm", "manifest.toml"]);
});

test("files Aleph does not open are not shown", () => {
  const rows = treeRows(tree, new Set(["/w/notes"]), () => []);
  assert.ok(!rows.some((r) => r.entry.name === "x.bin"));
});

test("titles: the first heading, without commands, outside code blocks", () => {
  assert.equal(titleOf("gm", "@import a.emet as a\n\n# [ruby: 霧笛|むてき] の [= a.x(1)]夜\n"), "霧笛 の 夜");
  assert.equal(titleOf("gm", "```\n# not\n```\n## 本当\n"), "本当");
  assert.equal(titleOf("md", "text\n# あとがき #\n"), "あとがき");
  assert.equal(titleOf("gm", "本文だけ\n"), null);
  assert.equal(titleOf("toml", "# comment\n"), null);
});

test("grid: characters and lines in [page.grid], writing-mode in [page]", () => {
  const style = `[page]\nsize = "A6"\nwriting-mode = "vertical"\n\n[page.grid]\nfont-size = "12.5Q"\ncharacters = 38\nlines = 16\n\n[fonts.body]\nlines = 99\n`;
  assert.deepEqual(readGrid(style), { chars: 38, lines: 16, vertical: true });
  assert.deepEqual(readGrid(`[page]\nwriting-mode = "horizontal"\n`), { chars: 40, lines: 16, vertical: false });
  assert.deepEqual(readGrid(`[page.grid]\ncharacters = 30\n[other]\nwriting-mode = "vertical"\n`), { chars: 30, lines: 16, vertical: false });
});

import { selectChapters } from "./workspace.ts";

test("shift selects the range from the anchor in the tree's order", () => {
  const rows = ["/a.gm", "/b.gm", "/c.gm", "/d.gm"];
  assert.deepEqual(selectChapters(rows, [], "/b.gm", "/d.gm", "range"), ["/b.gm", "/c.gm", "/d.gm"]);
  assert.deepEqual(selectChapters(rows, [], "/d.gm", "/b.gm", "range"), ["/b.gm", "/c.gm", "/d.gm"]);
});

test("cmd adds and removes one, keeping the tree's order", () => {
  const rows = ["/a.gm", "/b.gm", "/c.gm"];
  assert.deepEqual(selectChapters(rows, [], "/c.gm", "/a.gm", "toggle"), ["/a.gm", "/c.gm"]);
  assert.deepEqual(selectChapters(rows, ["/a.gm", "/c.gm"], "/c.gm", "/a.gm", "toggle"), ["/c.gm"]);
});

test("without an anchor among the rows, the click alone", () => {
  assert.deepEqual(selectChapters(["/a.gm"], [], null, "/a.gm", "range"), ["/a.gm"]);
  assert.deepEqual(selectChapters(["/a.gm", "/b.gm"], [], "/x.md", "/b.gm", "range"), ["/b.gm"]);
});

// ADR 0021
test("JSON, JSONC, JSON5 and JSON Lines open as text, are shown in the tree and searched", () => {
  for (const k of ["json", "jsonc", "json5", "jsonl"]) {
    assert.equal(kindOf(`/w/a.${k}`), k);
    assert.equal(TEXT_KINDS.includes(k), true, k);
    assert.equal(OPEN_KINDS.includes(k), true, k);
  }
  assert.equal(kindOf("/w/A.JSON"), "json");
});

// a workspace whose root is itself a Golem project (the manifest at the top)
const rootTree: Entry[] = [
  d("/r/chapters", [f("/r/chapters/01.gm")]),
  d("/r/inner", [f("/r/inner/manifest.toml")]),
  f("/r/manifest.toml"),
  f("/r/style.toml"),
];

test("ADR 0355 I1: a workspace whose root holds manifest.toml is a project, and so are those inside it", () => {
  assert.deepEqual(projectsIn("/r", rootTree), ["/r", "/r/inner"]);
  assert.deepEqual(projectsIn("/w", tree), ["/w/novel", "/w/novel/inner", "/w/group/short"]);
});

/** Every folder at `path` with or without manifest.toml, a folder `a` and a folder `build`, down to `depth` more levels. */
const folders = (path: string, depth: number): Entry[] => {
  const inside = (name: string) => [null, ...(depth ? folders(`${path}/${name}`, depth - 1) : [])];
  const builds = inside("build");
  return inside("a").flatMap((a) => builds.flatMap((build) => [false, true].map((manifest) =>
    d(path, [...(a ? [a] : []), ...(build ? [build] : []), ...(manifest ? [f(`${path}/manifest.toml`)] : []), f(`${path}/x.gm`)]))));
};

test("ADR 0355 I1, I2: in every small tree each project is listed once, and a sheet belongs to the innermost", () => {
  /** The projects by the rule itself, from the top: `owner` is the innermost project above. */
  const byRule = (e: Entry, owner: string | null, projects: string[], owners: Map<string, string | null>) => {
    const inBuild = owner !== null && `${e.path}/`.startsWith(`${owner}/build/`);
    const own = !inBuild && e.children.some((c) => c.name === "manifest.toml") ? e.path : owner;
    if (own === e.path) projects.push(e.path);
    for (const c of e.children) {
      if (c.dir) byRule(c, own, projects, owners);
      else owners.set(c.path, own);
    }
  };
  const trees = folders("/r", 2);
  assert.equal(trees.length, 722);
  for (const top of trees) {
    const projects: string[] = [];
    const owners = new Map<string, string | null>();
    byRule(top, null, projects, owners);
    const listed = projectsIn("/r", top.children);
    assert.deepEqual([...listed].sort(), [...projects].sort());
    for (const [sheet, owner] of owners) assert.equal(projectOf(sheet, listed), owner, `${sheet} in ${projects}`);
    // the tree has one project row for each of them, whether the projects are given or read from the entries
    const open = new Set(["/r", ...["", "/a", "/build"].flatMap((x) => ["/a", "/build"].map((y) => `/r${x}${y}`))]);
    for (const known of [undefined, new Set(listed)]) {
      const rows = workspaceRows("/r", top.children, open, () => [], known);
      assert.deepEqual(rows.flatMap((r) => (r.t === "dir" && r.project ? [r.entry.path] : [])).sort(), [...projects].sort());
      for (const r of rows) if (r.t === "file") assert.equal(r.project, owners.get(r.entry.path) ?? projectOf(r.entry.path, listed));
    }
  }
});

test("ADR 0355 I6: the projects and the sheets' projects are those of the table that Rust reads too", async () => {
  const table = JSON.parse(await readFile(new URL("./nested-projects-fixture.json", import.meta.url), "utf8")) as
    { files: string[]; projects: string[]; sheets: Record<string, string | null> };
  const entries = (dir: string, files: string[]): Entry[] => [...new Set(files.map((file) => file.split("/")[0]))].map((name) => {
    const below = files.filter((file) => file.startsWith(`${name}/`)).map((file) => file.slice(name.length + 1));
    return below.length ? d(`${dir}/${name}`, entries(`${dir}/${name}`, below)) : f(`${dir}/${name}`);
  });
  const all = entries("/w", table.files);
  const listed = projectsIn("/w", all);
  assert.deepEqual([...listed].sort(), table.projects.map((p) => `/w/${p}`));
  for (const [sheet, project] of Object.entries(table.sheets)) assert.equal(projectOf(`/w/${sheet}`, listed), project && `/w/${project}`, sheet);
  // the book as the workspace itself
  const book = all.find((e) => e.name === "book")!;
  assert.deepEqual([...projectsIn(book.path, book.children)].sort(), table.projects.filter((p) => /^book(\/|$)/.test(p)).map((p) => `/w/${p}`));
});

test("ADR 0355 I1: a project inside a book has its row, its chapters' order and its build in place, and none at the top of the flat view", () => {
  const book = d("/w/book", [
    d("/w/book/cover", [d("/w/book/cover/jacket", [
      d("/w/book/cover/jacket/build", [f("/w/book/cover/jacket/build/out.bin")]),
      f("/w/book/cover/jacket/a.gm"), f("/w/book/cover/jacket/b.gm"), f("/w/book/cover/jacket/manifest.toml"), f("/w/book/cover/jacket/plot.csv"),
    ])]),
    f("/w/book/01.gm"),
    f("/w/book/manifest.toml"),
  ]);
  const open = new Set(["/w/book", "/w/book/cover", "/w/book/cover/jacket", "/w/book/cover/jacket/build"]);
  const chapters: Record<string, string[]> = { "/w/book": ["/w/book/01.gm"], "/w/book/cover/jacket": ["/w/book/cover/jacket/b.gm", "/w/book/cover/jacket/a.gm"] };
  const jacket = "/w/book/cover/jacket";
  for (const known of [undefined, new Set(["/w/book", jacket])]) {
    const rows = workspaceRows("/w", [book], open, (p) => chapters[p] ?? [], known);
    assert.deepEqual(rows.map((r) => [r.entry.path.slice("/w/".length), r.depth, r.t === "dir" ? r.project : r.project]), [
      ["book", 0, true],
      ["book/01.gm", 1, "/w/book"],
      ["book/cover", 1, false],
      ["book/cover/jacket", 2, true],
      ["book/cover/jacket/b.gm", 3, jacket],
      ["book/cover/jacket/a.gm", 3, jacket],
      ["book/cover/jacket/plot.csv", 3, jacket],
      ["book/cover/jacket/build", 3, false],
      ["book/cover/jacket/build/out.bin", 4, jacket],
      ["book/cover/jacket/manifest.toml", 3, jacket],
      ["book/manifest.toml", 1, "/w/book"],
    ]);
    assert.deepEqual(flatProjectRows("/w", [book], open, (p) => chapters[p] ?? [], known), rows);
  }
});

test("ADR 0355 I1: the family of a project is its book, then the projects inside in the order of their paths", () => {
  const projects = ["/w/book/exam/b", "/w/book", "/w/book/cover/jacket", "/w/bookish", "/w/book/cover/jacket/band", "/w/book/cover/case", "/w/other"];
  const family = ["/w/book", "/w/book/cover/case", "/w/book/cover/jacket", "/w/book/cover/jacket/band", "/w/book/exam/b"];
  for (const one of family) assert.deepEqual(projectFamily(one, projects), family);
  assert.deepEqual(projectFamily("/w/other", projects), ["/w/other"]);
  // before the tree is read
  assert.deepEqual(projectFamily("/w/book", []), ["/w/book"]);
});

test("the tree of a root project: its row first, then its chapters in order", () => {
  const rows = workspaceRows("/r", rootTree, new Set(), () => ["/r/chapters/01.gm"]);
  assert.equal(rows[0].t, "dir");
  assert.equal(rows[0].entry.path, "/r");
  assert.equal(rows[1].entry.path, "/r/chapters");
  assert.equal(rows[2].entry.path, "/r/inner");
  assert.equal(rows[0].project, true);
  assert.ok(rows.slice(1).every((r) => r.depth === 1));
  assert.deepEqual(workspaceRows("/w", tree, new Set(), () => []), treeRows(tree, new Set(), () => []));
});

test("ADR 0067 I1: registered chapters stay under their actual parent once", () => {
  const nested = [d("/w/p", [d("/w/p/chapters", [d("/w/p/chapters/part", [f("/w/p/chapters/part/a.gm")])]), f("/w/p/manifest.toml")])];
  const rows = treeRows(nested, new Set(["/w/p", "/w/p/chapters", "/w/p/chapters/part"]), () => ["/w/p/chapters/part/a.gm"]);
  assert.deepEqual(rows.map((r) => [r.entry.path, r.depth]), [
    ["/w/p", 0], ["/w/p/chapters", 1], ["/w/p/chapters/part", 2],
    ["/w/p/chapters/part/a.gm", 3], ["/w/p/manifest.toml", 1],
  ]);
  assert.equal(rows.filter((r) => r.entry.path.endsWith("a.gm")).length, 1);
  const collapsed = treeRows(nested, new Set(["/w/p"]), () => ["/w/p/chapters/part/a.gm"]);
  assert.deepEqual(collapsed.map((r) => r.entry.path), ["/w/p", "/w/p/chapters", "/w/p/manifest.toml"]);
});

test("ADR 0067 I1: registered siblings follow manifest order, then plot", () => {
  const nested = [d("/w/p", [f("/w/p/b.gm"), f("/w/p/plot.csv"), f("/w/p/a.gm"), f("/w/p/manifest.toml")])];
  const rows = treeRows(nested, new Set(["/w/p"]), () => ["/w/p/a.gm", "/w/p/b.gm"]);
  assert.deepEqual(rows.map((r) => r.entry.name), ["p", "a.gm", "b.gm", "plot.csv", "manifest.toml"]);
});

test("ADR 0067 I1: a known project stays a project when its manifest is hidden by display settings", () => {
  const visible = [d("/w/book", [f("/w/book/plot.csv"), d("/w/book/chapters", [f("/w/book/chapters/a.gm")])])];
  const rows = workspaceRows("/w", visible, new Set(["/w/book", "/w/book/chapters"]), () => ["/w/book/chapters/a.gm"], new Set(["/w/book"]));
  assert.equal(rows[0].t, "dir");
  assert.equal(rows[0].project, true);
  assert.equal(rows[1].t, "file");
  assert.equal(rows[1].plot, true);
  assert.equal(rows[3].project, "/w/book");
});

test("ADR 0077 I1: a project's build/ shows files of every kind", () => {
  const book = [
    d("/w/novel", [
      d("/w/novel/build", [d("/w/novel/build/pdf", [f("/w/novel/build/pdf/x.pdf")]), d("/w/novel/build/html", [f("/w/novel/build/html/index.html")])]),
      f("/w/novel/manifest.toml"),
      f("/w/novel/notes.bin"),
    ]),
  ];
  const rows = treeRows(book, new Set(["/w/novel", "/w/novel/build", "/w/novel/build/pdf", "/w/novel/build/html"]), () => []);
  const paths = rows.map((r) => r.entry.path);
  assert.ok(paths.includes("/w/novel/build/pdf/x.pdf"));
  assert.ok(paths.includes("/w/novel/build/html/index.html"));
  assert.ok(!paths.includes("/w/novel/notes.bin"), "outside build/, a kind Aleph cannot open stays hidden");
});

test("ADR 0077 I1: a root project's build/ shows files of every kind", () => {
  const root = [d("/w/build", [f("/w/build/book.epub")]), f("/w/manifest.toml")];
  const rows = workspaceRows("/w", root, new Set(["/w/build"]), () => []);
  assert.ok(rows.some((r) => r.entry.path === "/w/build/book.epub"));
});

test("ADR 0077 I1: a build/ outside a project does not show kinds Aleph cannot open", () => {
  const plain = [d("/w/notes", [d("/w/notes/build", [f("/w/notes/build/index.html")])])];
  const rows = treeRows(plain, new Set(["/w/notes", "/w/notes/build"]), () => []);
  assert.ok(!rows.some((r) => r.entry.path === "/w/notes/build/index.html"));
});

test("ADR 0077 I1: only kinds Aleph opens are opened by a click", () => {
  assert.equal(opensOnClick("/w/novel/build/pdf/x.pdf"), true);
  assert.equal(opensOnClick("/w/novel/chapters/01.gm"), true);
  assert.equal(opensOnClick("/w/novel/build/html/index.html"), false);
});

test("ADR 0249 I1: an EPUB opens as a visible, read-only file kind", () => {
  const path = "/w/book.EPUB";
  assert.equal(kindOf(path), "epub");
  assert.equal(opensOnClick(path), true);
  assert.equal(TEXT_KINDS.includes("epub"), false);
  assert.deepEqual(treeRows([f(path)], new Set(), () => []).map((r) => r.entry.path), [path]);
});

test("ADR 0255 I1: adr0255_i1_tree keeps TeX files at their parent across a rename and reload", () => {
  const list = (name: string) => [
    d("/w/book", [
      f("/w/book/manifest.toml"),
      d("/w/book/draft", [f("/w/book/draft/a.tex"), f("/w/book/draft/a.tex.bak")]),
      d("/w/book/copy", [f(`/w/book/copy/${name}`)]),
      d("/w/book/build", [f("/w/book/build/output.bin")]),
      f("/w/book/Cargo.lock"),
      f("/w/book/plugins.lock.bak"),
    ]),
  ];
  const rows = (name: string) => treeRows(
    list(name), new Set(["/w/book", "/w/book/draft", "/w/book/copy", "/w/book/build"]), () => [],
  ).flatMap((row) => row.t === "file" ? [row.entry.path] : []);
  const expected = ["/w/book/manifest.toml", "/w/book/draft/a.tex", "/w/book/copy/a.TEX", "/w/book/build/output.bin"];
  assert.deepEqual(rows("a.TEX"), expected);
  assert.deepEqual(rows("a.TEX"), expected);
  assert.deepEqual(rows("renamed.tEx"), expected.map((path) => path.replace("a.TEX", "renamed.tEx")));
  assert.deepEqual(rows("renamed.bin"), expected.filter((path) => !path.endsWith("a.TEX")));
});

test("ADR 0309 I1, I2, I3: flatProjectRows lists visible non-nested projects in relative-path order with parentRel", () => {
  // Empty workspace
  assert.deepEqual(flatProjectRows("/w", [], new Set(), () => []), []);
  // Non-project files and folders only
  assert.deepEqual(
    flatProjectRows("/w", [f("/w/README.md"), d("/w/notes", [f("/w/notes/a.md")])], new Set(), () => []),
    [],
  );
  // Single root-level project
  const single = flatProjectRows("/w", [d("/w/a", [f("/w/a/manifest.toml")])], new Set(), () => []);
  assert.equal(single.length, 1);
  assert.equal(single[0].t, "dir");
  assert.equal(single[0].entry.path, "/w/a");
  assert.equal(single[0].depth, 0);
  assert.equal(single[0].project, true);
  assert.equal(single[0].parentRel, undefined);

  // Mixed root-level, nested under non-project, nested inside project, duplicate basenames, and non-project items
  const mixed: Entry[] = [
    f("/w/README.md"),
    d("/w/book", [
      f("/w/book/manifest.toml"),
      d("/w/book/sub", [f("/w/book/sub/manifest.toml")]),
    ]),
    d("/w/surface-study", [f("/w/surface-study/report.pdf")]),
    d("/w/b", [d("/w/b/book", [f("/w/b/book/manifest.toml")])]),
    d("/w/a", [
      f("/w/a/README.md"),
      d("/w/a/book", [f("/w/a/book/manifest.toml")]),
      d("/w/a/Zeta", [f("/w/a/Zeta/manifest.toml")]),
      d("/w/a/alpha", [f("/w/a/alpha/manifest.toml")]),
    ]),
  ];
  const rows = flatProjectRows("/w", mixed, new Set(), () => []);
  assert.deepEqual(
    rows.map((r) => ({
      path: r.entry.path,
      name: r.entry.name,
      depth: r.depth,
      project: r.t === "dir" ? r.project : false,
      parentRel: r.t === "dir" ? r.parentRel : undefined,
    })),
    // UTF-16 code unit order: "a/Zeta" < "a/alpha" < "a/book" < "b/book" < "book"
    [
      { path: "/w/a/Zeta", name: "Zeta", depth: 0, project: true, parentRel: "a" },
      { path: "/w/a/alpha", name: "alpha", depth: 0, project: true, parentRel: "a" },
      { path: "/w/a/book", name: "book", depth: 0, project: true, parentRel: "a" },
      { path: "/w/b/book", name: "book", depth: 0, project: true, parentRel: "b" },
      { path: "/w/book", name: "book", depth: 0, project: true, parentRel: undefined },
    ],
  );
  // I3: distinct (name, parentRel) pairs
  const labels = rows.map((r) => `${r.t === "dir" ? r.parentRel ?? "" : ""}\0${r.entry.name}`);
  assert.equal(new Set(labels).size, labels.length);

  // Excluded by showGitignoredFiles = false (not present in visible entries)
  const filteredEntries = [d("/w/visible", [f("/w/visible/manifest.toml")])];
  const knownWithIgnored = new Set(["/w/visible", "/w/ignored"]);
  assert.deepEqual(
    flatProjectRows("/w", filteredEntries, new Set(), () => [], knownWithIgnored).map((r) => r.entry.path),
    ["/w/visible"],
  );
  // Hidden manifest.toml still recognized via knownProjects when project dir is visible
  const hiddenManifest = [d("/w/hidden-manifest", [f("/w/hidden-manifest/01.gm")])];
  assert.deepEqual(
    flatProjectRows("/w", hiddenManifest, new Set(), () => [], new Set(["/w/hidden-manifest"])).map((r) => r.entry.path),
    ["/w/hidden-manifest"],
  );
  // Visible dot-directory project when showHiddenFiles = true
  const withDot = [d("/w/.draft-book", [f("/w/.draft-book/manifest.toml")])];
  assert.deepEqual(
    flatProjectRows("/w", withDot, new Set(), () => []).map((r) => r.entry.path),
    ["/w/.draft-book"],
  );
});

test("ADR 0309 I4: flatProjectRows expands a project identically to treeRows", () => {
  const proj = d("/w/group/novel", [
    d("/w/group/novel/chapters", [f("/w/group/novel/chapters/01.gm"), f("/w/group/novel/chapters/02.gm")]),
    d("/w/group/novel/build", [f("/w/group/novel/build/out.html")]),
    f("/w/group/novel/plot.csv"),
    f("/w/group/novel/manifest.toml"),
  ]);
  const entries = [d("/w/group", [proj])];
  const expanded = new Set(["/w/group/novel", "/w/group/novel/chapters", "/w/group/novel/build"]);
  const chaptersOf = (p: string) => p === "/w/group/novel" ? ["/w/group/novel/chapters/02.gm", "/w/group/novel/chapters/01.gm"] : [];
  const flat = flatProjectRows("/w", entries, expanded, chaptersOf);
  const direct = treeRows([proj], expanded, chaptersOf, 0, null);
  assert.equal(flat[0].t, "dir");
  assert.equal(flat[0].parentRel, "group");
  assert.deepEqual(flat.slice(1), direct.slice(1));
  assert.ok(flat.some((r) => r.entry.path === "/w/group/novel/build/out.html"));
  assert.ok(flat.some((r) => r.t === "file" && r.plot));
});

test("ADR 0309 I5: flatProjectRows matches workspaceRows for a root project", () => {
  const chaptersOf = (p: string) => p === "/r" ? ["/r/chapters/01.gm"] : [];
  const expanded = new Set(["/r/chapters"]);
  assert.deepEqual(
    flatProjectRows("/r", rootTree, expanded, chaptersOf),
    workspaceRows("/r", rootTree, expanded, chaptersOf),
  );
  assert.deepEqual(
    flatProjectRows("/r", rootTree, new Set(), chaptersOf, new Set(["/r"])),
    workspaceRows("/r", rootTree, new Set(), chaptersOf, new Set(["/r"])),
  );
});
