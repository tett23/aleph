import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { Diag } from "./ed/diag.ts";
import { startSheetChecks, type CheckPort, type SheetCheckRegistration } from "./sheet-checks.ts";
import type { Doc } from "./store.ts";

const doc = { path: "/p/a.gm", kind: "gm", text: "本文" } as Doc;

const port = (): CheckPort => ({
  path: () => doc.path,
  text: () => "本文",
  listen: () => () => {},
  setDiagnostics: (_list: Diag[], _source: string) => {},
});

/** A registration that counts its runs and its cleanups. */
const counting = () => {
  const n = { runs: 0, cleanups: 0 };
  const registration: SheetCheckRegistration = () => () => {
    n.runs++;
    return () => {
      n.cleanups++;
    };
  };
  return { n, registration };
};

test("ADR 0227 I1: with no sheet checks nothing runs", () => {
  const stop = startSheetChecks([], doc, port());
  assert.doesNotThrow(stop);
});

test("ADR 0227 I1: a check runs once when the editor is made and its cleanup is called once on destroy", () => {
  const { n, registration } = counting();
  const stop = startSheetChecks([registration], doc, port());
  assert.deepEqual(n, { runs: 1, cleanups: 0 });
  stop();
  stop();
  assert.deepEqual(n, { runs: 1, cleanups: 1 });
});

test("ADR 0227 I1: a registration that returns null runs nothing and has no cleanup", () => {
  const { n, registration } = counting();
  let asked = 0;
  const none: SheetCheckRegistration = () => (asked++, null);
  const stop = startSheetChecks([none, registration], doc, port());
  stop();
  assert.equal(asked, 1);
  assert.deepEqual(n, { runs: 1, cleanups: 1 });
});

test("ADR 0227 I1: the Canvas editor starts ctx.sheetChecks when made and stops them in destroy()", () => {
  // the Canvas editor is the only editor (docs/adr/0236)
  for (const file of ["app/editor/canvas-trial/host.ts"]) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    const started = /const (\w+) = startSheetChecks\(ctx\.sheetChecks, doc,/.exec(source);
    assert.ok(started, `${file} starts ctx.sheetChecks`);
    const destroy = source.slice(source.search(/destroy(\(\)|: \(\) =>) \{/));
    assert.match(destroy.slice(0, 400), new RegExp(`\\b${started[1]}\\(\\)`), `${file} stops them in destroy()`);
  }
});
