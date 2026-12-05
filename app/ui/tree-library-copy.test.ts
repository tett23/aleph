import assert from "node:assert/strict";
import test from "node:test";
import { copyTreeAsset, offersSharedCopy } from "./tree-library-copy.ts";

test("Aleph ADR 0163 A1: right-click offers shared copy for supported files outside the library", () => {
  for (const name of ["chapter.emet", "plugin.wasm", "face.OTC", "font.woff2", "photo.jpg", "mark.svg", "page.pdf"])
    assert.equal(offersSharedCopy(`/w/book/${name}`, false, "/shared"), true, name);
  for (const name of ["notes.md", "LICENSE.txt", "folder"])
    assert.equal(offersSharedCopy(`/w/book/${name}`, false, "/shared"), false, name);
  assert.equal(offersSharedCopy("/w/book/a.emet", true, "/shared"), false);
  assert.equal(offersSharedCopy("/shared/functions/a.emet", false, "/shared"), false);
  assert.equal(offersSharedCopy("/shared2/a.emet", false, "/shared"), true);
});

test("Aleph ADR 0163 I1, I2: plan revision is applied without overwrite and source is retained", async () => {
  const calls: [string, Record<string, unknown>][] = [];
  const notices: string[] = [];
  const invoke = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
    calls.push([name, args]);
    if (name === "library_plan") return {target: "/shared", revision: "rev1", overwrite: false, changes: [{path: "/shared/functions/a.emet", state: "absent"}]};
    return undefined;
  };
  await copyTreeAsset("/w/book/a.emet", "/shared", invoke, message => notices.push(message));
  assert.deepEqual(calls, [
    ["library_plan", {source: "/w/book/a.emet", target: "/shared"}],
    ["library_apply", {source: "/w/book/a.emet", target: "/shared", revision: "rev1", overwrite: false}],
  ]);
  assert.match(notices[0], /共有ライブラリにコピー/);
});

test("Aleph ADR 0163 I2: changed destination and missing library do not apply", async () => {
  const calls: string[] = [];
  const notices: string[] = [];
  const invoke = async (name: string): Promise<unknown> => {
    calls.push(name);
    return {target: "/shared", revision: "rev1", overwrite: true, changes: [{path: "/shared/functions/a.emet", state: "changed"}]};
  };
  await copyTreeAsset("/w/book/a.emet", "", invoke, message => notices.push(message));
  assert.deepEqual(calls, []);
  assert.match(notices[0], /共有ライブラリを設定/);
  await copyTreeAsset("/w/book/a.emet", "/shared", invoke, message => notices.push(message));
  assert.deepEqual(calls, ["library_plan"]);
  assert.match(notices[1], /同名.*異なる/);
});
