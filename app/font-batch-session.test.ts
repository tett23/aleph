import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createFontBatchApplier,
  createFontBatchSession,
  formatTrialComposition,
  previewBatchView,
  trialComposition,
  validateSaveDestination,
  type Batch,
  type BatchEdit,
  type SaveFrame,
} from "./font-batch-session.ts";
import type { FontBatchView } from "./font-glyph-model.ts";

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

const sampleView = (): FontBatchView => ({
  sha256: origin.sha256,
  face: origin.face,
  units_per_em: 1000,
  characters: {"65": 1, "66": 2, "67": 3},
  glyphs: [
    {id: 1, name: "A", advance: 500, left_side_bearing: 20, outline: {kind: "empty"}},
    {id: 2, name: "B", advance: 520, left_side_bearing: 30, outline: {kind: "empty"}},
    {id: 3, name: "C", advance: 480, left_side_bearing: 10, outline: {kind: "empty"}},
  ],
  pairs: [{left: 1, right: 2, x_advance: -20, lookup: 0, subtable: 0, features: ["kern"]}],
  conditional_pairs: [],
  positioning_unavailable: null,
});

test("ADR 0251 I2, ADR 0269 I1: previewBatchView replays advance and pair edits without mutating the source view", () => {
  const base = sampleView();
  const snapshot = JSON.stringify(base);
  const batch: Batch = {
    version: 1,
    sha256: origin.sha256,
    face: origin.face,
    edits: [
      {op: "setAdvance", glyph: {existing: 1}, value: 460},
      {op: "setPair", left: {existing: 1}, right: {existing: 2}, value: -45},
      {op: "setPair", left: {existing: 2}, right: {existing: 3}, value: 15},
    ],
  };
  const preview = previewBatchView(base, batch);
  assert.equal(JSON.stringify(base), snapshot);
  assert.equal(preview.glyphs[0]?.advance, 460);
  assert.equal(preview.glyphs[1]?.advance, 520);
  assert.equal(preview.pairs.length, 2);
  assert.equal(preview.pairs[0]?.x_advance, -45);
  assert.equal(preview.pairs[1]?.left, 2);
  assert.equal(preview.pairs[1]?.right, 3);
  assert.equal(preview.pairs[1]?.x_advance, 15);
});

test("ADR 0269 A1: trialComposition computes glyph sequence, pair delta, and total advance", () => {
  const base = sampleView();
  const preview = previewBatchView(base, {
    version: 1,
    sha256: origin.sha256,
    face: origin.face,
    edits: [
      {op: "setAdvance", glyph: {existing: 1}, value: 480},
      {op: "setPair", left: {existing: 1}, right: {existing: 2}, value: -40},
    ],
  });
  const result = trialComposition(preview, "AB字");
  assert.equal(result.glyphs.length, 3);
  assert.deepEqual(result.glyphs[0], {
    text: "A", codepoint: 65, id: 1, name: "A", advance: 480, pairDelta: -40, effectiveAdvance: 440,
  });
  assert.deepEqual(result.glyphs[1], {
    text: "B", codepoint: 66, id: 2, name: "B", advance: 520, pairDelta: 0, effectiveAdvance: 520,
  });
  assert.deepEqual(result.glyphs[2], {
    text: "字", codepoint: 0x5b57, id: null, name: null, advance: 0, pairDelta: 0, effectiveAdvance: 0,
  });
  assert.equal(result.totalAdvance, 960);
  assert.equal(formatTrialComposition(result), "A (480 → 440, ペア -40) + B (520) + 字 (U+5B57, 字形なし) · 合計 960");
  assert.equal(formatTrialComposition(trialComposition(preview, "")), "試し組み文字列を入力してください。");
});

test("ADR 0269 I1, I2: session helpers track undo, redo, edit count, and whether the current batch was tried", () => {
  const {session} = recorder(async () => ({font: "/out/Edited.otf", record: "/out/edit.json"}));
  assert.equal(session.canUndo(), false);
  assert.equal(session.canRedo(), false);
  assert.equal(session.editCount(), 0);
  assert.equal(session.tried(), false);

  session.append([advance]);
  assert.equal(session.canUndo(), true);
  assert.equal(session.canRedo(), false);
  assert.equal(session.editCount(), 1);
  assert.equal(session.tried(), false);

  session.trial();
  assert.equal(session.tried(), true);

  session.append([pair]);
  assert.equal(session.editCount(), 2);
  assert.equal(session.tried(), false);

  session.undo();
  assert.equal(session.canUndo(), true);
  assert.equal(session.canRedo(), true);
  assert.equal(session.tried(), true);

  session.redo();
  assert.equal(session.canRedo(), false);
  assert.equal(session.tried(), false);
});

test("ADR 0269 I1, I3: createFontBatchApplier invokes library_ktav_batch_apply and rejects relative paths or license refusals", async () => {
  const calls: [string, unknown][] = [];
  const applier = createFontBatchApplier("import-font:2", async (command, args) => {
    calls.push([command, args]);
    return {font: "/out/Saved/Edited.otf", record: "/out/Saved/edit.json"};
  });
  const batch: Batch = {version: 1, sha256: origin.sha256, face: origin.face, edits: [advance, pair]};

  assert.equal(validateSaveDestination(""), "error[A09107]: 保存先のフォルダが空のため、別名で保存しませんでした。保存先フォルダの絶対パスを入力してください。");
  assert.equal(validateSaveDestination("relative/out"), "error[A09108]: 保存先のフォルダが絶対パスでないため、別名で保存しませんでした。保存先フォルダは絶対パスで指定してください（既存のフォルダは上書きしません）。");
  assert.equal(validateSaveDestination("/out/Saved"), null);

  const saved = await applier(batch, "/out/Saved");
  assert.deepEqual(saved, {font: "/out/Saved/Edited.otf", record: "/out/Saved/edit.json"});
  assert.deepEqual(calls, [["library_ktav_batch_apply", {id: "import-font:2", batch, to: "/out/Saved"}]]);

  const licenseError = "ktav が操作を終えられませんでした。括弧の中の ktav の理由を確かめてから、もう一度操作してください（The edit cannot be exported: license_combination_unverified: Only confirmed OFL 1.1 or MIT fonts are edited.）";
  const denied = createFontBatchSession(origin, createFontBatchApplier("no-license", async () => { throw licenseError; }), frame => frames.push(frame));
  const frames: SaveFrame[] = [];
  denied.append([advance]);
  denied.trial();
  await denied.save("/out/NewDir");
  assert.deepEqual(frames, [{kind: "saving"}, {kind: "failed", message: licenseError}]);
});

test("ADR 0269 I2, I3: saving with a relative or empty destination does not invoke ktav", async () => {
  const {session, applied, frames} = recorder(async () => ({font: "f", record: "r"}));
  session.append([advance]);
  session.trial();
  await session.save("relative/dir");
  assert.deepEqual(applied, []);
  assert.equal(frames[0]?.kind, "failed");
  await session.save("   ");
  assert.deepEqual(applied, []);
  assert.equal(frames[1]?.kind, "failed");
});
