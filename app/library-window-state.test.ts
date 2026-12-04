import assert from "node:assert/strict";
import test from "node:test";
import { initialLibraryViewState, type LibraryViewState } from "./library-view-model.ts";
import { createLibraryHandoff } from "./library-window-state.ts";
import { findLibraryTab, initialState, reduce, writeTabs, type Doc } from "./store.ts";

test("ADR 0137 I1, I4: a failed or duplicate request cannot replace a visible library tab", () => {
  const changes: string[] = [];
  const transfer = createLibraryHandoff<string>({
    didDetach: () => changes.push("detach"),
    didReturn: (state) => changes.push(state),
  });
  assert.equal(transfer.begin("first", "original"), true);
  assert.equal(transfer.begin("second", "different"), false);
  assert.equal(transfer.mounted("stale"), false);
  assert.equal(transfer.abort("first"), true);
  assert.deepEqual(changes, []);
  assert.equal(transfer.active, null);
});

test("ADR 0137 I1, I2: only the active detached window returns its last snapshot", () => {
  const changes: Array<"detach" | LibraryViewState> = [];
  const original: LibraryViewState = {
    ...initialLibraryViewState("workspace:/w"),
    kind: "font",
    query: "mincho",
    selected: "/w/fonts/Mincho.otf",
    targets: ["/w/p", "/w/q"],
  };
  const edited: LibraryViewState = { ...original, samples: { "/w": { language: "ja", text: "二行の\n見本文字列" } } };
  const transfer = createLibraryHandoff<LibraryViewState>({
    didDetach: () => changes.push("detach"),
    didReturn: (state) => changes.push(state),
  });
  assert.equal(transfer.begin("first", original), true);
  assert.equal(transfer.mounted("first"), true);
  assert.equal(transfer.mounted("first"), false);
  assert.equal(transfer.update("first", edited), true);
  assert.equal(transfer.update("stale", initialLibraryViewState()), false);
  assert.equal(transfer.closed("stale"), false);
  assert.equal(transfer.closed("first"), true);
  assert.equal(transfer.closed("first"), false);
  assert.deepEqual(changes, ["detach", edited]);
});

test("ADR 0137 I1, I2: opening and detaching the library keeps original tabs and workspace", () => {
  const docs: Doc[] = [{ path: "/w/a.gm", kind: "gm", text: "原稿", saved: "", project: "/w", workspace: "/w", grid: { chars: 25, lines: 20, vertical: false } }];
  const state = reduce({ ...initialState(), workspace: "/w" }, { type: "open", docs });
  const tabbed = reduce(state, { type: "showLibrary" });
  assert.equal(tabbed.panes[0].tabs[0], state.panes[0].tabs[0]);
  assert.equal(tabbed.panes[0].tabs.length, 2);
  assert.equal(reduce(tabbed, { type: "showLibrary" }).panes[0].tabs.length, 2);
  const detached = reduce(tabbed, { type: "hideLibrary" });
  assert.deepEqual(detached.panes, state.panes);
  assert.equal(detached.workspace, state.workspace);
});

test("ADR 0137 I2: an empty split pane stays available for the library to return to", () => {
  const docs: Doc[] = [{ path: "/w/a.em", kind: "em", text: "原稿", saved: "", project: "/w", workspace: "/w", grid: { chars: 25, lines: 20, vertical: false } }];
  const state = reduce(initialState(), { type: "open", docs });
  const tabbed = reduce(reduce(state, { type: "showLibrary" }), { type: "split" });
  const location = findLibraryTab(tabbed);
  assert.deepEqual(location, { pane: 1, index: 0 });
  const detached = reduce(tabbed, { type: "hideLibrary" });
  assert.deepEqual(detached.panes, [state.panes[0], { active: 0, tabs: [] }]);
  assert.deepEqual(writeTabs(tabbed), writeTabs(detached));
  assert.deepEqual(reduce(detached, { type: "showLibrary", location: location! }).panes[0], state.panes[0]);
});
