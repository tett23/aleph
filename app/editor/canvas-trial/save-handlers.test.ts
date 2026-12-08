import assert from "node:assert/strict";
import test from "node:test";
import type { Ctx } from "../../ctx.ts";
import { saveSheets } from "../../docs.ts";
import { createStore, type Doc } from "../../store.ts";
import { canvasSaveHandlers } from "./save-handlers.ts";

const trial: Doc = {
  path: "/w/p/trial.gm",
  kind: "gm",
  text: "開いた本文",
  saved: "開いた本文",
  project: "/w/p",
  workspace: "/w",
  grid: { chars: 38, lines: 16, vertical: false },
};
const other: Doc = { ...trial, path: "/w/p/other.gm", text: "別の本文", saved: "別の本文" };

test("ADR 0126 I1: what the Canvas editor saves is written to the sheet opened in it", async () => {
  const store = createStore();
  store.dispatch({ type: "workspace", path: "/w" });
  store.dispatch({ type: "open", docs: [trial, other] });
  const written: [string, string][] = [];
  const saves: [string[] | undefined, unknown][] = [];
  // ctx.save replaced: the app's save of the sheets, writing to a list instead of the disk
  const save: Ctx["save"] = (paths, opts) => {
    saves.push([paths, opts]);
    return saveSheets({ store, editors: new Map() }, paths, opts, async (doc, text) => {
      written.push([doc.path, text]);
      return true;
    });
  };
  const heard: string[] = [];
  const handlers = canvasSaveHandlers({ store, save }, trial.path, text => heard.push(text));
  handlers.onChange("書き直した本文");
  assert.deepEqual(heard, ["書き直した本文"]);
  handlers.onSave();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(saves, [[[trial.path], { explicit: true }]]);
  assert.deepEqual(written, [[trial.path, "書き直した本文"]], "the opened sheet with the edited text, and no other");
});
