import assert from "node:assert/strict";
import test from "node:test";
import { mdImageInsert, pasteAtLine, pasteDecision } from "../../pasteimage.ts";
import { compositionWaits, insertOnce, type PasteTarget } from "./paste-image.ts";

const projects = ["/w/p"];
const ONLY_GM_MD = "画像を貼り付けられるのは .gm と .md のシートです";

test("ADR 0232 I1: the default paste stops only for an image without text, on any kind of sheet", () => {
  assert.deepEqual(pasteDecision("", ["image/png"], "/w/p/a.md", "md", projects), { action: "paste", place: { dir: "/w/p/images", ref: "images" } });
  assert.deepEqual(pasteDecision("文", ["image/png"], "/w/p/a.md", "md", projects), { action: "default" });
  assert.deepEqual(pasteDecision("", ["image/png"], "/w/p/a.txt", "txt", projects), { action: "toast", message: ONLY_GM_MD });
  assert.deepEqual(pasteDecision("", ["image/png"], "/w/notes/a.gm", "gm", projects), { action: "toast", message: "Golem のプロジェクトの章に貼り付けられます" });
  assert.deepEqual(pasteDecision("文", [], "/w/p/a.txt", "txt", projects), { action: "default" });
  assert.deepEqual(pasteDecision("", [], "/w/p/a.md", "md", projects), { action: "default" });
});

/** The Canvas editor as the paste sees it: the engine refuses an edit of another revision or during a composition. */
const fakeCanvas = (initial: string) => {
  const state = { text: initial, revision: 0, composing: false };
  const edits: { from: number; to: number; insert: string; revision: number }[] = [];
  const waiting: (() => void)[] = [];
  const target: PasteTarget = {
    text: () => state.text,
    revision: () => state.revision,
    composing: () => state.composing,
    applyEdit(edit, revision) {
      edits.push({ ...edit, revision });
      if (state.composing || revision !== state.revision) return;
      state.text = state.text.slice(0, edit.from) + edit.insert + state.text.slice(edit.to);
      state.revision++;
    },
    afterComposition: (f) => void waiting.push(f),
  };
  const type = (at: number, s: string) => {
    state.text = state.text.slice(0, at) + s + state.text.slice(at);
    state.revision++;
  };
  /** Ends the composition; `next` starts another before the waiting paste runs. */
  const endComposition = (next = false) => {
    state.composing = next;
    waiting.splice(0).forEach((f) => f());
  };
  return { state, edits, target, type, endComposition };
};

const deferred = <T>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
};

test("ADR 0232 I2: unchanged while the image is written, the reference goes after the remembered line in one edit", async () => {
  const canvas = fakeCanvas("一\n二\n三");
  const { inserted: ok } = await pasteAtLine("md", 2, async () => ["images/a.png"], (placed) => insertOnce(canvas.target, placed));
  assert.equal(ok, true);
  assert.equal(canvas.edits.length, 1);
  assert.deepEqual(canvas.edits[0], { from: 4, to: 4, insert: "\n![a.png](images/a.png)\n\n", revision: 0 });
  assert.equal(canvas.state.text, "一\n二\n\n![a.png](images/a.png)\n\n三");
});

test("ADR 0232 I2: a line added before while the image is written, the place is found in the text and revision of that time", async () => {
  const canvas = fakeCanvas("一\n二\n三");
  const written = deferred<string[]>();
  const pasting = pasteAtLine("md", 2, () => written.promise, (placed) => insertOnce(canvas.target, placed));
  canvas.type(0, "零\n");
  const now = canvas.state.text;
  written.resolve(["images/a.png"]);
  assert.equal((await pasting).inserted, true);
  const expected = mdImageInsert(now, 2, ["images/a.png"]);
  assert.equal(canvas.edits.length, 1);
  assert.deepEqual(canvas.edits[0], { from: expected.at, to: expected.at, insert: expected.insert, revision: 1 });
  assert.equal(canvas.state.revision, 2);
});

test("ADR 0232 I3: refused during a composition, it is inserted once after the composition ends", async () => {
  const canvas = fakeCanvas("一\n二");
  canvas.state.composing = true;
  let settled: boolean | undefined;
  const pasting = pasteAtLine("gm", 1, async () => ["images/a.png"], (placed) => insertOnce(canvas.target, placed)).then(({ inserted }) => { settled = inserted; return inserted; });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(canvas.edits.length, 1, "tried once during the composition");
  assert.equal(canvas.state.revision, 0, "the engine refused it");
  assert.equal(settled, undefined, "waits for the composition to end");
  canvas.endComposition();
  assert.equal(await pasting, true);
  assert.equal(canvas.edits.length, 2);
  assert.match(canvas.state.text, /@figure images\/a\.png/);
  canvas.state.composing = true;
  canvas.endComposition();
  assert.equal(canvas.edits.length, 2, "not again after the next composition");
});

test("ADR 0232 I3: a retry that fails again is not retried, and the paste reports it", async () => {
  const canvas = fakeCanvas("一");
  canvas.state.composing = true;
  const pasting = insertOnce(canvas.target, (text) => ({ at: text.length, insert: "\n参照\n" }));
  canvas.endComposition(true);
  assert.equal(await pasting, false);
  canvas.endComposition();
  assert.equal(canvas.edits.length, 2);
});

test("ADR 0232 I3: refused outside a composition, it is not retried", async () => {
  const canvas = fakeCanvas("一");
  const target: PasteTarget = { ...canvas.target, applyEdit: () => {} };
  assert.equal(await insertOnce(target, () => ({ at: 0, insert: "x" })), false);
  canvas.endComposition();
});

test("ADR 0233 I3: a paste waiting when the editor closes ends false without inserting, and the composition's end does not run it", async () => {
  const canvas = fakeCanvas("一");
  const waiting = compositionWaits();
  const target: PasteTarget = { ...canvas.target, afterComposition: waiting.register };
  canvas.state.composing = true;
  const pasting = insertOnce(target, (text) => ({ at: text.length, insert: "\n参照\n" }));
  waiting.destroy();
  canvas.state.composing = false;
  waiting.compositionEnd();
  assert.equal(await pasting, false);
  assert.equal(canvas.edits.length, 1, "only the refused try");
  assert.equal(canvas.state.text, "一");
});

test("ADR 0233 I3: a paste waiting for the composition runs once when it ends", async () => {
  const canvas = fakeCanvas("一");
  const waiting = compositionWaits();
  const target: PasteTarget = { ...canvas.target, afterComposition: waiting.register };
  canvas.state.composing = true;
  const pasting = insertOnce(target, (text) => ({ at: text.length, insert: "\n参照\n" }));
  canvas.state.composing = false;
  waiting.compositionEnd();
  waiting.compositionEnd();
  waiting.destroy();
  assert.equal(await pasting, true);
  assert.equal(canvas.edits.length, 2);
});
