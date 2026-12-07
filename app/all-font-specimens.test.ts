import assert from "node:assert/strict";
import test from "node:test";
import { mountAllFontSpecimens, type AllFontsFrame } from "./all-font-specimens.ts";
import { createSpecimenRenderer, type SpecimenFrame } from "./font-specimen-canvas.ts";
import { createSpecimenSamples } from "./font-specimens.ts";

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
};
const inventory = (files: string[]) => async () => ({ language: "ja", files });

test("ADR 0130 I1: the tab lists every font by its relative path, and says when there is none", async () => {
  const samples = createSpecimenSamples();
  const frames: AllFontsFrame[] = [];
  const mounted: string[] = [];
  const view = mountAllFontSpecimens("/w/a", inventory(["a/Test.otf", "b/Test.otf"]), samples, frame => frames.push(frame), path => {
    mounted.push(path);
    return { draw() {}, destroy() {} };
  });
  await view.ready;
  assert.deepEqual(frames, [{ kind: "loading" }, { kind: "rows", paths: ["a/Test.otf", "b/Test.otf"] }]);
  assert.deepEqual(mounted, ["a/Test.otf", "b/Test.otf"]);
  view.destroy();

  const empty: AllFontsFrame[] = [];
  const none = mountAllFontSpecimens("/w/b", inventory([]), samples, frame => empty.push(frame), () => assert.fail("no row"));
  await none.ready;
  assert.deepEqual(empty, [{ kind: "loading" }, { kind: "empty" }]);
  none.destroy();

  const failed: AllFontsFrame[] = [];
  const broken = mountAllFontSpecimens("/w/c", async () => { throw Error("io"); }, samples, frame => failed.push(frame), () => assert.fail("no row"));
  await broken.ready;
  assert.deepEqual(failed, [{ kind: "loading" }, { kind: "failed" }]);
});

test("ADR 0130 I2: a project's sample text, with line breaks and then blank, reaches all its fonts and no other project", async () => {
  const samples = createSpecimenSamples();
  const drawn = new Map<string, string[]>();
  const open = (project: string) => mountAllFontSpecimens(project, inventory(["x.otf", "y.otf"]), samples, () => {}, path => {
    const key = project + "/" + path;
    drawn.set(key, []);
    return { draw: text => drawn.get(key)!.push(text), destroy() {} };
  });
  const a = open("/w/a");
  const b = open("/w/b");
  await Promise.all([a.ready, b.ready]);
  const before = drawn.get("/w/b/x.otf")!.slice();
  samples.set("/w/a", { language: "ja", text: "雪\n\n朝" });
  samples.set("/w/a", { language: "ja", text: "" });
  assert.deepEqual(drawn.get("/w/a/x.otf")!.slice(-2), ["雪\n\n朝", ""]);
  assert.deepEqual(drawn.get("/w/a/y.otf")!.slice(-2), ["雪\n\n朝", ""]);
  assert.deepEqual(drawn.get("/w/b/x.otf"), before);
  assert.deepEqual(drawn.get("/w/b/y.otf"), before);
  a.destroy();
  b.destroy();
});

test("ADR 0130 I3: a broken font fails only its own row, and a fast font does not wait for a slow one", async () => {
  const samples = createSpecimenSamples();
  const rows = new Map<string, SpecimenFrame[]>();
  const requests = new Map<string, ReturnType<typeof deferred<(string | null)[]>>>();
  const view = mountAllFontSpecimens("/w/a", inventory(["slow.otf", "broken.otf", "fast.otf"]), samples, () => {}, path => {
    rows.set(path, []);
    const renderer = createSpecimenRenderer(() => {
      const request = deferred<(string | null)[]>();
      requests.set(path, request);
      return request.promise;
    }, frame => rows.get(path)!.push(frame), 0);
    return { draw: text => void renderer.draw(text), destroy: renderer.destroy };
  });
  await view.ready;
  requests.get("broken.otf")!.reject(Error("not a font"));
  await new Promise(setImmediate);
  assert.deepEqual(rows.get("broken.otf"), [{ kind: "busy" }, { kind: "failed", message: "not a font" }]);
  requests.get("fast.otf")!.resolve([null]);
  await new Promise(setImmediate);
  assert.deepEqual(rows.get("fast.otf"), [{ kind: "busy" }, { kind: "ready", lines: [null] }]);
  assert.deepEqual(rows.get("slow.otf"), [{ kind: "busy" }]);
  requests.get("slow.otf")!.resolve([null]);
  await new Promise(setImmediate);
  assert.deepEqual(rows.get("slow.otf"), [{ kind: "busy" }, { kind: "ready", lines: [null] }]);
  view.destroy();
});

test("ADR 0130 I4: results of a closed tab do not reach the tab opened after it", async () => {
  const samples = createSpecimenSamples();
  const requests: ReturnType<typeof deferred<(string | null)[]>>[] = [];
  const open = (log: SpecimenFrame[], list: () => Promise<{ language: string; files: string[] }>) =>
    mountAllFontSpecimens("/w/a", list, samples, () => {}, () => {
      const renderer = createSpecimenRenderer(() => {
        const request = deferred<(string | null)[]>();
        requests.push(request);
        return request.promise;
      }, frame => log.push(frame), 0);
      return { draw: text => void renderer.draw(text), destroy: renderer.destroy };
    });
  const oldLog: SpecimenFrame[] = [];
  const old = open(oldLog, inventory(["x.otf"]));
  await old.ready;
  old.destroy();

  const pendingList = deferred<{ language: string; files: string[] }>();
  const unlisted = open(oldLog, () => pendingList.promise);
  unlisted.destroy();
  pendingList.resolve({ language: "ja", files: ["x.otf"] });
  await unlisted.ready;

  const newLog: SpecimenFrame[] = [];
  const fresh = open(newLog, inventory(["x.otf"]));
  await fresh.ready;
  requests[0].resolve([null, null]);
  await new Promise(setImmediate);
  assert.deepEqual(oldLog, [{ kind: "busy" }]);
  assert.deepEqual(newLog, [{ kind: "busy" }]);
  assert.equal(requests.length, 2);
  requests[1].resolve([null]);
  await new Promise(setImmediate);
  assert.deepEqual(newLog, [{ kind: "busy" }, { kind: "ready", lines: [null] }]);
  fresh.destroy();
});
