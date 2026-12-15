import assert from "node:assert/strict";
import { test } from "node:test";
import { createFontBatchSession, type Batch, type BatchEdit, type SaveFrame } from "./font-batch-session.ts";

const origin = {sha256: "c".repeat(64), face: 2};
const advance: BatchEdit = {op: "setAdvance", glyph: {existing: 1}, value: 480};
const pair: BatchEdit = {op: "setPair", left: {existing: 1}, right: {existing: 2}, value: -40};

function recorder(result: (batch: Batch, to: string) => Promise<{font: string; record: string}>) {
  const applied: [Batch, string][] = [];
  const frames: SaveFrame[] = [];
  const session = createFontBatchSession(origin, (batch, to) => {
    applied.push([batch, to]);
    return result(batch, to);
  }, frame => frames.push(frame));
  return {session, applied, frames};
}

test("ADR 0269 I1: saving passes the last tried batch, with the inspected origin and the edit order", async () => {
  const {session, applied, frames} = recorder(async (_, to) => ({font: `${to}/Edited.otf`, record: `${to}/edit.json`}));
  session.append([advance]);
  session.append([pair]);
  const tried = session.trial();
  assert.deepEqual(tried, {version: 1, sha256: origin.sha256, face: 2, edits: [advance, pair]});
  await session.save("/out/Saved");
  assert.deepEqual(applied, [[tried, "/out/Saved"]]);
  assert.deepEqual(frames, [
    {kind: "saving"},
    {kind: "saved", font: "/out/Saved/Edited.otf", record: "/out/Saved/edit.json"},
  ]);
});

test("ADR 0269 I1: an Emet batch joins the manual edits as one step, and later changes need a new trial", async () => {
  const {session, applied, frames} = recorder(async () => ({font: "f", record: "r"}));
  session.append([advance]);
  session.append([pair, {op: "setName", id: 1, text: "Edited"}]);
  session.undo();
  assert.deepEqual(session.pending().edits, [advance]);
  session.redo();
  session.trial();
  session.append([{op: "mapCharacter", codepoint: 0x41, glyph: {existing: 1}}]);
  await session.save("/out");
  assert.equal(applied.length, 0);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].kind, "failed");
  session.trial();
  await session.save("/out");
  assert.equal(applied[0][0].edits.length, 4);
});

test("ADR 0269 I2: viewing, trying and undoing never apply", async () => {
  const {session, applied, frames} = recorder(async () => ({font: "f", record: "r"}));
  session.pending();
  session.append([advance]);
  session.trial();
  session.undo();
  session.redo();
  session.undo();
  session.trial();
  assert.deepEqual(applied, []);
  assert.deepEqual(frames, []);
  // Saving before any trial is refused without applying.
  const fresh = recorder(async () => ({font: "f", record: "r"}));
  fresh.session.append([advance]);
  await fresh.session.save("/out");
  assert.deepEqual(fresh.applied, []);
  assert.equal(fresh.frames[0].kind, "failed");
});

test("ADR 0269 I3: a refused batch shows ktav's operation number and is not shown as saved", async () => {
  const refusal = "ktav が変更列の操作 2 を拒んだため、別名で保存しませんでした。試し組みで操作 2 を直してから、もう一度保存してください（Operation 2: The advance is set more than once.）";
  const {session, frames} = recorder(async () => { throw refusal; });
  session.append([advance, advance]);
  session.trial();
  await session.save("/out");
  assert.deepEqual(frames, [{kind: "saving"}, {kind: "failed", message: refusal}]);
});
