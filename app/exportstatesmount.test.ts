import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import type { Ctx } from "./ctx.ts";
import { exportLinesHtml, EXPORT_STATES_PLACE, type ExportRow } from "./exportstates.ts";
import { renderBuildLog } from "./buildlog.ts";
import { outputFixture, settle } from "./preview/output-fixture.ts";
import type { Action, Doc, State } from "./store.ts";

type Call = { args: { project: string; unsaved: string[] }; answer: (rows: ExportRow[]) => void };
const calls: Call[] = [];
let fixture: Awaited<ReturnType<typeof outputFixture>>;
let mount: typeof import("./exportstatesmount.ts");

before(async () => {
  fixture = await outputFixture();
  const made = { createElement: () => {
    const template = { html: "", set innerHTML(html: string) { template.html = html; }, get content() { return { firstElementChild: { made: template.html, innerHTML: "" } }; } };
    return template;
  } };
  Object.assign(globalThis.document, made);
  (globalThis as unknown as { __TAURI_INTERNALS__: { invoke: unknown } }).__TAURI_INTERNALS__.invoke = (name: string, args: Call["args"]) =>
    name === "export_states" ? new Promise((answer) => { calls.push({ args, answer }); }) : Promise.reject(new Error(`no command ${name}`));
  (globalThis as unknown as { window: { __TAURI_INTERNALS__: unknown } }).window.__TAURI_INTERNALS__ = (globalThis as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__;
  mount = await fixture.load("/app/exportstatesmount.ts") as typeof mount;
});
after(() => fixture.close());

const doc = (path: string, text: string, kind = "gm") => ({ path, text, saved: "saved", kind }) as Doc;
const stateOf = (docs: Doc[]) => ({ panes: [{ active: 0, tabs: [{ open: docs }] }] }) as unknown as State;

test("ADR 0378 I1, I4: the popup shows the lines in a status region, with the edits that are not saved, and an edit takes them back at once", async () => {
  let state = stateOf([doc("/w/book/03.gm", "edited"), doc("/w/book/04.gm", "saved"), doc("/w/book/map.png", "x", "image"), doc("/w/other/a.gm", "edited")]);
  let told: (s: State, prev: State, action: Action) => void = () => {};
  const dispatch = (next: State, action: Action) => { const prev = state; state = next; told(next, prev, action); };
  mount.mountExportStates({
    store: { get: () => state, subscribe: (f: typeof told) => { told = f; } }, editors: new Map([["/w/book/04.gm", { text: () => "typed" }]]),
  } as unknown as Ctx);

  let region: { made: string; innerHTML: string } | undefined;
  const host = { querySelector: (s: string) => (s === "[data-export-states]" ? { replaceWith: (e: typeof region) => { region = e; } } : null) } as unknown as HTMLElement;
  mount.placeExportStates("popup", host, "/w/book");
  assert.match(region!.made, /role="status"/);
  assert.equal(region!.innerHTML, exportLinesHtml(null, new Date()));
  assert.deepEqual(calls.at(-1)!.args, { project: "/w/book", unsaved: ["03.gm", "04.gm"] });
  const rows: ExportRow[] = [{ target: "pdf", profile: "prod", marks: null, startedAt: 1_800_000_000, state: { kind: "same" } }];
  calls.at(-1)!.answer(rows);
  await settle();
  assert.equal(region!.innerHTML, exportLinesHtml(rows, new Date()));

  dispatch(state, { type: "edit", path: "/w/book/03.gm", text: "more" });
  assert.equal(region!.innerHTML, exportLinesHtml(null, new Date()));
  assert.equal(calls.length, 2);
  calls[1].answer(rows);
  await settle();

  // another tab is selected, and then the sheet is closed with its edits
  dispatch(stateOf(state.panes[0].tabs[0].open), { type: "focus", index: 0 });
  calls.at(-1)!.answer(rows);
  await settle();
  const asked = calls.length;
  dispatch(stateOf(state.panes[0].tabs[0].open), { type: "focus", index: 0 });
  assert.equal(calls.length, asked);
  dispatch(stateOf([doc("/w/book/04.gm", "saved")]), { type: "close" });
  assert.equal(calls.length, asked + 1);
  assert.equal(region!.innerHTML, exportLinesHtml(null, new Date()));
  mount.exportStates.show("popup", null);
});

test("ADR 0378 I6: the build log has a place for the lines with the files of a build, and a view without the place asks for nothing", () => {
  const log = { args: ["build"], result: { state: "finished" as const, out: { code: 0, stdout: "", stderr: "" } } };
  assert.ok(!renderBuildLog(log).includes(EXPORT_STATES_PLACE));
  assert.ok(renderBuildLog({ ...log, outputs: [{ path: "/w/book/build/pdf/a.pdf", format: "PdfX4", label: "build/pdf/a.pdf" }] }).includes(EXPORT_STATES_PLACE));
  const asked = calls.length;
  mount.placeExportStates("log", { querySelector: () => null } as unknown as HTMLElement, "/w/book");
  assert.equal(calls.length, asked);
});
