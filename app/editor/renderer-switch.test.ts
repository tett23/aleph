import assert from "node:assert/strict";
import test from "node:test";
import type { Editor } from "./types.ts";
import { createStore, type Doc, type State } from "../store.ts";
import { switchRenderer } from "./renderer-switch.ts";

const sheet = (path: string, kind: string, text: string): Doc => ({
  path, kind, text, saved: text, project: "/w/p", workspace: "/w", grid: { chars: 38, lines: 16, vertical: false },
});

/** An editor that shows `text`; `gotos` hears where its caret is put. */
const editor = (text: string, gotos: unknown[] = []) =>
  ({ text: () => text, caret: () => ({ line: 2, col: 3 }), goto: (...at: unknown[]) => gotos.push(at) }) as unknown as Editor;

test("ADR 0133 I2: the editor made after the switch gets the text being edited, and the caret", () => {
  const store = createStore();
  store.dispatch({ type: "workspace", path: "/w" });
  store.dispatch({ type: "open", docs: [sheet("/w/p/a.gm", "gm", "開いた本文")] });
  const tab = store.get().panes[0].tabs[0];
  // the old editor holds an edit that the store has not heard of yet
  const old = editor("編集中の本文");
  const destroyed: string[] = [];
  const made: string[] = [];
  const gotos: unknown[] = [];
  const remade = new Map<string, Editor>();
  const remake = (state: State) => {
    for (const doc of state.panes.flatMap(pane => pane.tabs).flatMap(t => t.open)) {
      made.push(doc.text);
      remade.set(doc.path, editor(doc.text, gotos));
    }
  };
  switchRenderer(store, (t, path) => (t.id === tab.id && path === "/w/p/a.gm" ? old : undefined),
    t => destroyed.push(t.open[0].path), remake, path => remade.get(path));
  assert.deepEqual(destroyed, ["/w/p/a.gm"]);
  assert.deepEqual(made, ["編集中の本文"], "the new editor is made from the old editor's text");
  assert.equal(remade.get("/w/p/a.gm")!.text(), "編集中の本文");
  assert.deepEqual(gotos, [[2, 3, false]]);
});

test("ADR 0133 I2: a sheet the setting does not cover keeps its editor", () => {
  const store = createStore();
  store.dispatch({ type: "workspace", path: "/w" });
  // csv opens in the table, which the setting does not cover (docs/adr/0236)
  store.dispatch({ type: "open", docs: [sheet("/w/p/data.csv", "csv", "a,b\n")] });
  const destroyed: string[] = [];
  switchRenderer(store, () => editor("a,c\n"), t => destroyed.push(t.open[0].path), () => {}, () => undefined);
  assert.deepEqual(destroyed, []);
  assert.equal(store.get().panes[0].tabs[0].open[0].text, "a,b\n");
});
