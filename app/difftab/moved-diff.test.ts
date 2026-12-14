// The workspace diff of a diff tab moved to a window of its own (docs/adr/0276): the main window reads it
// from Git and sends it; the window draws it without Git.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createTabGuest, createTabHost, type TabState, type TabToMain, type TabToWindow } from "../tab-window-state.ts";
import { workspaceDiffBodyHtml, type WorkspaceDiffRead } from "./workspace-view.ts";

const read: WorkspaceDiffRead = {
  count: 2,
  noHead: false,
  moreFiles: 0,
  files: [
    { path: "notes.md", kind: "変更", added: 1, removed: 0, body: "lines", lines: [{ kind: "text", spans: [{ kind: "added", text: "追記 <b>\n" }] }], moreLines: 0, openable: true },
    { path: "old.gm", kind: "削除", added: 0, removed: 3, body: "empty", lines: [], moreLines: 0, openable: false },
  ],
};

const host = (state: TabState) => {
  const sent: TabToWindow[] = [];
  const asked: string[] = [];
  const h = createTabHost({
    state,
    send: (m) => void sent.push(m),
    watch: () => () => {},
    source: async () => ({ base: null, text: null }),
    open: () => {},
    diff: async (workspace) => (asked.push(workspace), read),
  });
  return { h, sent, asked };
};

test("ADR 0276 I2: the main window reads the moved tab's workspace, whatever the window's request names", async () => {
  const { h, sent, asked } = host({ kind: "diff", workspace: "/w" });
  await h.receive({ kind: "diff", seq: 3, workspace: "/etc" } as TabToMain);
  assert.deepEqual(asked, ["/w"]);
  assert.deepEqual(sent, [{ kind: "diff", seq: 3, read }]);
});

test("ADR 0276 I2: a request without a workspace to read, or for a font specimen, reads nothing", async () => {
  const none = host({ kind: "diff", workspace: null });
  await none.h.receive({ kind: "diff", seq: 1 });
  assert.deepEqual(none.asked, []);
  assert.deepEqual(none.sent, [{ kind: "diff", seq: 1, read: { issue: "ワークスペースがありません。" } }]);
  const font = host({ kind: "font", font: { project: "/w/p", path: null } });
  await font.h.receive({ kind: "diff", seq: 1 });
  assert.deepEqual(font.asked, []);
  assert.deepEqual(font.sent, []);
});

test("ADR 0276 I1: the window asks the main window for the diff, and takes only the answer to its latest question", async () => {
  const toMain: TabToMain[] = [];
  const guest = createTabGuest((m) => void toMain.push(m), { draw: () => {}, sample: () => {}, note: () => {} });
  const first = guest.diff();
  const second = guest.diff();
  assert.deepEqual(toMain.map((m) => m.kind), ["diff", "diff"]);
  const [a, b] = toMain as Extract<TabToMain, { kind: "diff" }>[];
  guest.receive({ kind: "diff", seq: a.seq, read: { issue: "古い" } });
  guest.receive({ kind: "diff", seq: b.seq, read });
  assert.equal(await first, null, "the older question is dropped");
  assert.deepEqual(await second, read);
});

test("ADR 0276 I1: the window's side draws the diff without calling Git", () => {
  for (const file of ["../tab-window-views.ts", "./workspace-view.ts", "./workspace-draw.ts"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(source, /import\s+\{[^}]*\}\s+from\s+"[./]*git-ipc\.ts"/, file);
    assert.doesNotMatch(source, /gitOperation|git_operation|from "\.\/mount\.ts"|difftab\/mount\.ts"/, file);
  }
  const views = readFileSync(new URL("../tab-window-views.ts", import.meta.url), "utf8");
  assert.match(views, /read: \(\) => guest\.diff\(\)/);
});

test("ADR 0276 I3: the diff sent to the window draws the same HTML as in the main window", () => {
  const sentOver = JSON.parse(JSON.stringify(read)) as WorkspaceDiffRead;
  assert.equal(workspaceDiffBodyHtml(sentOver), workspaceDiffBodyHtml(read));
  assert.match((workspaceDiffBodyHtml(read) ?? ""), /data-open="notes\.md"/);
  assert.doesNotMatch((workspaceDiffBodyHtml(read) ?? ""), /data-open="old\.gm"/);
  assert.doesNotMatch((workspaceDiffBodyHtml(read) ?? ""), /<b>/);
  assert.match((workspaceDiffBodyHtml(read) ?? ""), /追記 &lt;b&gt;/);
  assert.equal(workspaceDiffBodyHtml({ issue: "x" }), null);
});
