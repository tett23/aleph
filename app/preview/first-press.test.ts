// The first press on a button of the preview tab (docs/adr/0371): it selects the pane before the click comes,
// and the button pressed must still be there for the click.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { initialState, reduce, shown, shownDoc, type Action, type Doc, type State, type Tab } from "../store.ts";
import { redrawsPreviewTab } from "./tab.ts";
import { fakeNode, startViews, type FakeNode, type Views } from "./view-fixture.ts";

let views: Views;
before(async () => { views = await startViews(); });
after(() => views.close());

const doc = (path: string): Doc => ({ path, kind: "gm", text: "", saved: "", project: "/w", workspace: "/w", grid: { chars: 40, lines: 16, vertical: false } });
const tab = (id: number, over: Partial<Tab> = {}): Tab => ({ id, open: [], focus: 0, plot: null, preview: false, diff: false, ...over });
const sheet = (id: number) => tab(id, { open: [doc(`/w/${id}.gm`)] });

/** The panes with these tabs, their first ones selected; the pane `pane` selected through the reducer. */
const stateOf = (panes: Tab[][], pane: number): State => {
  const s: State = { ...initialState(), workspace: "/w", workspaces: ["/w"], seq: 100, panes: panes.map((tabs) => ({ tabs, active: 0 })) };
  return [1 - pane, pane].reduce((at, k) => reduce(at, { type: "selectPane", pane: k }), s);
};
const step = (s: State, a: Action) => ({ prev: s, next: reduce(s, a) });

test("ADR 0371 I1: selecting the preview's pane from the followed sheet's pane does not draw the preview again", () => {
  const { prev, next } = step(stateOf([[sheet(1)], [tab(2, { preview: true })]], 0), { type: "selectPane", pane: 1 });
  assert.equal(next.pane, 1);
  assert.equal(next.followed, 1);
  assert.equal(redrawsPreviewTab(prev, next, []), false);
});

test("ADR 0371 I1: going back to the followed sheet's pane does not draw the preview again", () => {
  const { prev, next } = step(stateOf([[sheet(1)], [tab(2, { preview: true })]], 1), { type: "selectPane", pane: 0 });
  assert.equal(next.pane, 0);
  assert.equal(redrawsPreviewTab(prev, next, []), false);
});

test("ADR 0371 I1: with no sheet open, selecting the preview's pane does not draw the preview again", () => {
  const { prev, next } = step(stateOf([[tab(1, { diff: true })], [tab(2, { preview: true })]], 0), { type: "selectPane", pane: 1 });
  assert.equal(next.followed, null);
  assert.equal(redrawsPreviewTab(prev, next, []), false);
});

test("ADR 0371 I2: selecting a pane whose sheet becomes the followed one draws the preview again", () => {
  const selected = [1, 0].reduce((s, index) => reduce(s, { type: "selectTab", pane: 0, index }), stateOf([[tab(2, { preview: true }), sheet(1)], [sheet(3)]], 0));
  const { prev, next } = step(selected, { type: "selectPane", pane: 1 });
  assert.equal(prev.followed, 1);
  assert.equal(next.followed, 3);
  assert.equal(redrawsPreviewTab(prev, next, []), true);
});

test("ADR 0371 I2: the first drawing, a request, the mode, the panes, the followed tab and the direction draw the preview again", () => {
  const s = stateOf([[sheet(1)], [tab(2, { preview: true })]], 0);
  assert.equal(redrawsPreviewTab(null, s, []), true);
  assert.equal(redrawsPreviewTab(s, s, ["previewTab"]), true);
  assert.equal(redrawsPreviewTab(s, { ...s, previewMode: s.previewMode === "pages" ? "plain" : "pages" }, []), true);
  assert.equal(redrawsPreviewTab(s, { ...s, panes: [...s.panes] }, []), true);
  assert.equal(redrawsPreviewTab(s, { ...s, followed: 9 }, []), true);
  assert.equal(redrawsPreviewTab(s, { ...s, vertical: !s.vertical }, []), true);
  assert.equal(redrawsPreviewTab(s, { ...s }, ["status"]), false, "nothing of the preview changed");
});

test("ADR 0371 I3: a selected pane that leaves the panes and the followed tab leaves the shown sheets", () => {
  const kinds: Record<string, (id: number) => Tab[]> = {
    empty: () => [],
    sheet: (id) => [sheet(id)],
    chapters: (id) => [tab(id, { open: [doc(`/w/${id}.gm`), doc(`/w/${id}b.gm`)], focus: 1 })],
    preview: (id) => [tab(id, { preview: true })],
    "preview before a sheet": (id) => [tab(id, { preview: true }), sheet(id + 1)],
    diff: (id) => [tab(id, { diff: true })],
    plot: (id) => [tab(id, { plot: "/w" })],
    "sheet in a window": (id) => [{ ...sheet(id), window: "w1" }],
  };
  let same = 0;
  let moved = 0;
  for (const [left, l] of Object.entries(kinds)) for (const [right, r] of Object.entries(kinds)) for (const pane of [0, 1]) {
    const { prev, next } = step(stateOf([l(1), r(11)], pane), { type: "selectPane", pane: 1 - pane });
    const name = `${left} | ${right}, from pane ${pane}`;
    assert.equal(next.pane, 1 - pane, name);
    assert.equal(next.panes, prev.panes, `${name}: the panes are the same`);
    if (next.followed !== prev.followed) {
      moved++;
      assert.equal(redrawsPreviewTab(prev, next, []), true, name);
      continue;
    }
    same++;
    assert.equal(shownDoc(next), shownDoc(prev), name);
    assert.deepEqual(shown(next), shown(prev), name);
  }
  assert.ok(same > 0 && moved > 0, "both kinds of selection were made");
});

/** Draws the preview tab as app/main.ts does after `a`. */
const dispatch = (b: Awaited<ReturnType<Views["openBook"]>>, a: Action) => {
  const s = (b.ctx.store as { get: () => State }).get();
  const prev = { ...s };
  Object.assign(s, reduce(prev, a));
  if (redrawsPreviewTab(prev, s, [])) b.ctx.refresh(["previewTab"]);
  return s;
};

test("ADR 0371 I1, I4: the button pressed in the sheet's pane stays in the head, and its click turns 「インキ量」 on", async () => {
  // the readout reads the plates in a worker
  const Worker = function () { return { postMessage() {}, terminate() {} }; };
  Object.assign(globalThis, { Worker });
  views.commands.proof_wasm = () => new ArrayBuffer(8);
  const b = await views.openBook(600);
  const pressed = (head: FakeNode) => /data-act="ink" aria-pressed="(true|false)"/.exec(head.innerHTML)?.[1];
  assert.equal(pressed(b.head), "false");
  // stands for the button: writing the head's HTML drops the elements in it
  const button = fakeNode();
  b.head.children.push(button);
  const s = dispatch(b, { type: "selectPane", pane: 1 });
  assert.equal(s.pane, 1);
  assert.ok(b.head.children.includes(button), "the head was not written between the press and the release");
  b.click("act", "ink");
  assert.equal(pressed(b.head), "true");
});
