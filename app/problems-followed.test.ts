// The bottom panel while a tab without a sheet is selected (docs/adr/0363): a press on 「インキ量」 or
// anything else of the preview selects its pane, and the panel stays on the followed sheet's project.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { diagFixture } from "./diag/mount-fixture.ts";
import { redrawsBottomPanel } from "./problems.ts";
import { initialState } from "./store.ts";

let fixture: Awaited<ReturnType<typeof diagFixture>>;
before(async () => { fixture = await diagFixture(); });
after(() => fixture.close());

type Mounted = ReturnType<typeof fixture.mount>;

const BUILD_LOG = /data-tab="build-log"/;
const item = (message: string, line: number) => ({ code: "G1", severity: "warning", message, span: { file: "a.gm", line, column: 1 } });
/** The messages of the fixture's diagnostics in the panel, such as "lint of /one". */
const messages = (html: string) => [...new Set(html.match(/(?:editor|lint|preflight) of \/[a-z-]+/g) ?? [])].sort();
const all = (project: string) => [`editor of ${project}`, `lint of ${project}`, `preflight of ${project}`];

/** Opens a sheet of the project in a new tab, with a diagnostic of the editor, of lint and of preflight. */
const openSheet = async (a: Mounted, project: string) => {
  fixture.finds(project, [item(`lint of ${project}`, 2)]);
  a.editor(`${project}/a.gm`, [{ line: 1, col: 1, severity: "warning", message: `editor of ${project}`, source: "panini" }]);
  a.open(`${project}/a.gm`, project);
  await fixture.settle();
  a.press();
  await fixture.settle();
  await fixture.answer(project, [item(`preflight of ${project}`, 3)]);
};

/** One sheet of the project, selected. */
const opened = async (project: string) => {
  const a = fixture.mount([project]);
  await openSheet(a, project);
  return a;
};

const selectsNoSheet = (a: Mounted) => assert.deepEqual(a.state().open, [], "the selected tab holds no sheet");

/** Opens the preview tab in the right pane and presses it there, as a click on 「インキ量」 does. */
const pressPreview = (a: Mounted) => {
  a.showPreview();
  a.selectPane(1);
  selectsNoSheet(a);
};

test("ADR 0363 I1, I3: without a tab, no project's problems and no build log are shown", async () => {
  await fixture.built("/no-tab");
  const a = fixture.mount(["/no-tab"]);
  const html = a.bottomPanel();
  assert.deepEqual(messages(html), []);
  assert.match(html, /問題はありません/);
  assert.doesNotMatch(html, BUILD_LOG);
});

test("ADR 0363 I1: a selected sheet lists its project's problems", async () => {
  const a = await opened("/sheet");
  assert.deepEqual(messages(a.bottomPanel()), all("/sheet"));
});

test("ADR 0363 I1, I2: selecting the preview tab after a sheet keeps the problems", async () => {
  const a = await opened("/preview");
  const sheet = a.bottomPanel();
  pressPreview(a);
  assert.deepEqual(messages(sheet), all("/preview"));
  assert.equal(a.bottomPanel(), sheet);
});

test("ADR 0363 I1, I2: selecting the plot tab after a sheet keeps the problems", async () => {
  const a = await opened("/plot");
  const sheet = a.bottomPanel();
  a.dispatch({ type: "plot", project: "/plot", newTab: true });
  selectsNoSheet(a);
  assert.equal(a.state().plot, "/plot");
  assert.deepEqual(messages(sheet), all("/plot"));
  assert.equal(a.bottomPanel(), sheet);
});

test("ADR 0363 I1, I2: selecting the diff tab after a sheet keeps the problems", async () => {
  const a = await opened("/diff");
  const sheet = a.bottomPanel();
  a.dispatch({ type: "showDiff" });
  selectsNoSheet(a);
  const { panes, pane } = a.state();
  assert.ok(panes[pane].tabs[panes[pane].active].diff, "the diff tab is selected");
  assert.deepEqual(messages(sheet), all("/diff"));
  assert.equal(a.bottomPanel(), sheet);
});

test("ADR 0363 I1: the preview tab without a followed tab lists no project's problems", async () => {
  const a = await opened("/unfollowed");
  pressPreview(a);
  a.dispatch({ type: "closeTab", pane: 0, index: 0 });
  selectsNoSheet(a);
  assert.equal(a.state().followed, null);
  assert.ok(a.state().panes.some((p) => p.tabs.some((t) => t.preview)), "the preview tab is still there");
  assert.deepEqual(messages(a.bottomPanel()), []);
});

test("ADR 0363 I1: the preview of a sheet outside projects lists no project's problems", async () => {
  const a = await opened("/inside");
  a.open("/note.md", null);
  pressPreview(a);
  assert.deepEqual(messages(a.bottomPanel()), ["editor of /inside"], "the open sheets' own diagnostics stay");
});

test("ADR 0363 I1, I4: closing the followed tab draws the next followed sheet's project", async () => {
  const a = fixture.mount(["/closed", "/next"]);
  await openSheet(a, "/closed");
  await openSheet(a, "/next");
  a.focus("/closed");
  pressPreview(a);
  assert.deepEqual(messages(a.bottomPanel()), [...all("/closed"), "editor of /next"].sort());
  const prev = a.state();
  a.dispatch({ type: "closeTab", pane: 0, index: 0 });
  selectsNoSheet(a);
  assert.notEqual(a.state().followed, prev.followed);
  assert.deepEqual(messages(a.bottomPanel()), all("/next"));
  assert.ok(redrawsBottomPanel(prev, a.state(), []), "the panel is drawn again");
});

test("ADR 0363 I3: the build log tab stays when the preview tab is selected after a build", async () => {
  await fixture.built("/built");
  const a = await opened("/built");
  assert.match(a.bottomPanel(), BUILD_LOG);
  pressPreview(a);
  assert.match(a.bottomPanel(), BUILD_LOG);
});

test("ADR 0363 I4: a change of the followed tab alone draws the bottom panel again", () => {
  const s = { ...initialState(), followed: 1 };
  assert.equal(redrawsBottomPanel(s, { ...s, followed: 2 }, []), true);
  assert.equal(redrawsBottomPanel(s, { ...s }, []), false, "nothing changed");
});

// What drew the bottom panel again before docs/adr/0363.
test("the bottom panel is drawn first, when asked, and when the selected sheet changes", () => {
  const s = initialState();
  assert.equal(redrawsBottomPanel(null, s, []), true);
  assert.equal(redrawsBottomPanel(s, s, ["bottomPanel"]), true);
  assert.equal(redrawsBottomPanel(s, s, ["status"]), false);
  assert.equal(redrawsBottomPanel(s, { ...s, focus: s.focus + 1 }, []), true);
  assert.equal(redrawsBottomPanel(s, { ...s, open: [] }, []), true);
});
