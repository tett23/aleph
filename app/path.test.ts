import { test } from "node:test";
import assert from "node:assert/strict";
import { argPath, underRoot, within, basename, dirname, ext, fromTool, isAbsolute, rel, resolve, stem } from "./path.ts";

test("path parts", () => {
  assert.equal(basename("/w/p/chapters/01.gm"), "01.gm");
  assert.equal(dirname("/w/p/chapters/01.gm"), "/w/p/chapters");
  assert.equal(ext("/w/p/a.GM"), "gm");
  assert.equal(ext("/w/p/.aleph"), "");
  assert.equal(ext("/w/p/README"), "");
  assert.equal(stem("/w/p/人物相関.mmd"), "人物相関");
  assert.equal(stem("/w/p/.gitignore"), ".gitignore");
});

test("relative paths stay whole outside the root", () => {
  assert.equal(rel("/w", "/w/p/a.gm"), "p/a.gm");
  assert.equal(rel("/w", "/wx/a.gm"), "/wx/a.gm");
  assert.equal(rel("/w", "/w"), "/w");
});

test("resolving a relative path against a directory", () => {
  assert.equal(resolve("/w/p/build/html/chapters", "../images/a.png"), "/w/p/build/html/images/a.png");
  assert.equal(resolve("/w/p", "./a/./b.png"), "/w/p/a/b.png");
  assert.equal(resolve("/w/p", "/abs/x.png"), "/abs/x.png");
  assert.equal(resolve("/w", "../../x"), "/x");
});

// ADR 0048
test("underRoot: a path that stays under its root, normalized; climbing out, absolute and ~ are refused", () => {
  assert.equal(underRoot("/w", "a/b.md"), "a/b.md");
  assert.equal(underRoot("/w", "./a/./b.md"), "a/b.md");
  assert.equal(underRoot("/w", "a/../b.md"), "b.md");
  assert.equal(underRoot("/w", "a//b.md"), "a/b.md");
  for (const bad of ["../x.md", "../../../etc/passwd", "../w/a.md", "a/../../w/a.md", "/etc/passwd", "~/x.md", "~", "", ".", "a/.."]) {
    assert.equal(underRoot("/w", bad), null, bad);
  }
});

// ADR 0048
test("argPath: a relative path never reads as an option", () => {
  assert.equal(argPath("-x.gm"), "./-x.gm");
  assert.equal(argPath("chapters/01.gm"), "./chapters/01.gm");
  assert.equal(argPath("/w/p/a.pdf"), "/w/p/a.pdf");
});

test("within: a path read from a folder, kept under the root", () => {
  assert.equal(within("/w", "/w/notes", "img/a.png"), "/w/notes/img/a.png");
  assert.equal(within("/w", "/w/notes", "../img/a.png"), "/w/img/a.png");
  assert.equal(within("/w", "/w", "a.png"), "/w/a.png");
  assert.equal(within("/w", "/w/notes", "../../a.png"), null);
  assert.equal(within("/w", "/w/notes", "/w/a.png"), null);
  assert.equal(within("/w", "/x", "a.png"), null);
});

// ADR 0334: the paths the screen handles are `C:/a` or `//server/share/a` on Windows

test("ADR 0334 I1: a folder that starts with one / reads \\, : and .. as before", () => {
  assert.equal(resolve("/w", "a\\b.png"), "/w/a\\b.png");
  assert.equal(resolve("/w", "../../x"), "/x");
  assert.equal(resolve("/w", "C:/x"), "/w/C:/x");
  assert.equal(resolve("/w", "//srv/share/x"), "/srv/share/x");
  assert.equal(underRoot("/w", "a\\b:c.png"), "a\\b:c.png");
  assert.equal(underRoot("/w", "..\\x"), "..\\x");
  assert.equal(within("/w", "/w/n", "C:/a\\b.png"), "/w/n/C:/a\\b.png");
  assert.equal(fromTool("/w", "a\\b.gm"), "a\\b.gm");
  assert.equal(isAbsolute("/w", "C:/x"), false);
  assert.equal(argPath("a\\b.gm"), "./a\\b.gm");
});

test("ADR 0334 I4: a path resolved in a Windows folder keeps its drive or share as the root", () => {
  assert.equal(resolve("C:/w", "../../x"), "C:/x");
  assert.equal(resolve("//srv/share/w", "../../x"), "//srv/share/x");
  assert.equal(resolve("//srv/share", "../../../x"), "//srv/share/x");
  assert.equal(resolve("C:/w/p", "./a/./b.png"), "C:/w/p/a/b.png");
  assert.equal(resolve("C:/w", ".."), "C:/");
  assert.equal(resolve("C:/w", "D:/a/../../b"), "D:/b");
  assert.equal(resolve("C:/w", "//srv/share/a/../../../b"), "//srv/share/b");
  // a path from the root of the drive the folder is on
  assert.equal(resolve("C:/w", "/x"), "C:/x");
  assert.equal(argPath("C:/w/a.pdf"), "C:/w/a.pdf");
  assert.equal(argPath("//srv/share/a.pdf"), "//srv/share/a.pdf");
});

test("ADR 0334 I5: under a Windows root, a path with \\ or : and an absolute path are refused", () => {
  for (const root of ["C:/w", "//srv/share/w"]) {
    for (const bad of ["..\\x", "a\\..\\..\\x", "D:/x", "C:/w/a", "a:b", "/x", "//srv/share/w/a", "~/x", "../x"]) {
      assert.equal(underRoot(root, bad), null, `${root} ${bad}`);
      if (/[\\:]/.test(bad)) assert.equal(within(root, `${root}/n`, bad), null, `${root}/n ${bad}`);
      assert.equal(within(root, root, bad), null, `${root} ${bad}`);
    }
    assert.equal(underRoot(root, "a/../b.md"), "b.md");
    assert.equal(within(root, `${root}/n`, "../img/a.png"), `${root}/img/a.png`);
  }
});

// ADR 0334
test("a path a tool wrote is read with / only in a Windows folder", () => {
  assert.equal(fromTool("C:/w", "chapters\\01.gm"), "chapters/01.gm");
  assert.equal(fromTool("//srv/share/w", "C:\\w\\a.gm"), "C:/w/a.gm");
  assert.equal(isAbsolute("C:/w", "D:/a"), true);
  assert.equal(isAbsolute("C:/w", "a/b"), false);
});
