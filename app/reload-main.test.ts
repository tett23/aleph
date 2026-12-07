import assert from "node:assert/strict";
import test from "node:test";
import { reloadMain, type ReloadSteps } from "./reload-main.ts";

// A sheet held in memory: what the editor has, and what the disk has.
type Sheet = { text: string; saved: string };

const harness = (o: { dirty?: boolean; answer?: boolean | Promise<boolean>; saveFails?: boolean; saveThrows?: boolean; uiFails?: boolean; slowSave?: Promise<void> }) => {
  const sheet: Sheet = { text: o.dirty ? "edited" : "same", saved: "same" };
  const log: string[] = [];
  const steps: ReloadSteps = {
    dirty: () => sheet.text !== sheet.saved,
    ask: async () => (log.push("ask"), o.answer ?? true),
    save: async () => {
      log.push("save");
      if (o.slowSave) await o.slowSave;
      if (o.saveThrows) throw new Error("disk full");
      if (!o.saveFails) sheet.saved = sheet.text;
    },
    writeUi: async () => {
      log.push("writeUi");
      if (o.uiFails) throw new Error("config not written");
    },
    reload: () => void log.push("reload"),
  };
  return { sheet, log, run: reloadMain(steps) };
};

test("ADR 0135 I2: with nothing unsaved, the tabs are written and the main window is reloaded once, without asking", async () => {
  const h = harness({});
  await h.run();
  assert.deepEqual(h.log, ["save", "writeUi", "reload"]);
});

test("ADR 0135 I2: with unsaved edits, it asks, saves, writes the tabs and reloads once", async () => {
  const h = harness({ dirty: true });
  await h.run();
  assert.deepEqual(h.log, ["ask", "save", "writeUi", "reload"]);
  assert.equal(h.sheet.saved, "edited");
});

test("ADR 0135 I3: cancelling does not reload and keeps the edit", async () => {
  const h = harness({ dirty: true, answer: false });
  await h.run();
  assert.deepEqual(h.log, ["ask"]);
  assert.equal(h.sheet.text, "edited");
});

test("ADR 0135 I3: a save that leaves an edit unsaved does not reload, and the edit stays", async () => {
  const h = harness({ dirty: true, saveFails: true });
  await h.run();
  assert.ok(!h.log.includes("reload"));
  assert.ok(!h.log.includes("writeUi"));
  assert.equal(h.sheet.text, "edited");
});

test("ADR 0135 I3: a save that throws does not reload, and the edit stays", async () => {
  const h = harness({ dirty: true, saveThrows: true });
  await h.run();
  assert.ok(!h.log.includes("reload"));
  assert.equal(h.sheet.text, "edited");
});

test("ADR 0135 I2: a failed write of the tabs does not reload", async () => {
  const h = harness({ uiFails: true });
  await h.run();
  assert.deepEqual(h.log, ["save", "writeUi"]);
});

test("ADR 0135 I2: choosing again while saving neither asks again nor reloads twice", async () => {
  let release = () => {};
  const slowSave = new Promise<void>((r) => (release = r));
  const h = harness({ dirty: true, slowSave });
  const first = h.run();
  await new Promise((r) => setTimeout(r, 0));
  const second = h.run();
  release();
  await Promise.all([first, second]);
  assert.deepEqual(h.log, ["ask", "save", "writeUi", "reload"]);
});

test("ADR 0135 I2: choosing again while asking does not open a second question", async () => {
  let answer = (_: boolean) => {};
  const asked = new Promise<boolean>((r) => (answer = r));
  const h = harness({ dirty: true, answer: asked });
  const first = h.run();
  const second = h.run();
  answer(true);
  await Promise.all([first, second]);
  assert.deepEqual(h.log, ["ask", "save", "writeUi", "reload"]);
});

test("ADR 0135 I3: after a cancel, choosing again asks again", async () => {
  const h = harness({ dirty: true, answer: false });
  await h.run();
  await h.run();
  assert.deepEqual(h.log, ["ask", "ask"]);
});

test("ADR 0135 I2: a choice after the reload was asked for, before the page goes, does not reload again", async () => {
  const h = harness({});
  await h.run();
  await h.run();
  assert.deepEqual(h.log, ["save", "writeUi", "reload"]);
});
