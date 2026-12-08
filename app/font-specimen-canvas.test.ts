import assert from "node:assert/strict";
import test from "node:test";
import { createSpecimenRenderer, decodeSpecimenLine, mountSofelSpecimen, type SpecimenFrame } from "./font-specimen-canvas.ts";

const p5 = (header: string, pixels: number[]) => Buffer.concat([Buffer.from(header), Buffer.from(pixels)]).toString("base64");
const sample = p5("P5\n2 1\n255\n", [255, 0]);
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
};

test("ADR 0159 I1: decode binary P5 without consuming whitespace or # pixels", () => {
  const decoded = decodeSpecimenLine(p5("P5\r\n# metadata\n2 2\n255\r\n", [32, 35, 255, 0]));
  assert.deepEqual(decoded, { width: 2, height: 2, gray: Uint8Array.of(32, 35, 255, 0) });
  assert.throws(() => decodeSpecimenLine(p5("P5\n4 1\n255\n", [255])), /P5/);
});

test("ADR 0159 I1, I2: send the complete input and preserve empty lines", async () => {
  const frames: SpecimenFrame[] = [];
  const renderer = createSpecimenRenderer(async text => {
    assert.equal(text, "AV\n\n文字");
    return [sample, null, sample];
  }, frame => frames.push(frame), 0);
  await renderer.draw("AV\n\n文字");
  assert.deepEqual(frames, [{ kind: "busy" }, {
    kind: "ready",
    lines: [decodeSpecimenLine(sample), null, decodeSpecimenLine(sample)],
  }]);
});

test("ADR 0159 I2: a stale render or error cannot replace the current result", async () => {
  const frames: SpecimenFrame[] = [];
  const requests = new Map<string, ReturnType<typeof deferred<Array<string | null>>>>();
  const renderer = createSpecimenRenderer(text => {
    const request = deferred<Array<string | null>>();
    requests.set(text, request);
    return request.promise;
  }, frame => frames.push(frame), 0);
  const first = renderer.draw("old");
  const second = renderer.draw("new");
  requests.get("new")!.resolve([sample]);
  await second;
  requests.get("old")!.reject(Error("old error"));
  await first;
  assert.deepEqual(frames, [{ kind: "busy" }, { kind: "busy" }, { kind: "ready", lines: [decodeSpecimenLine(sample)] }]);
});

test("ADR 0159 I2: blank input clears immediately and disposal ignores a pending response", async () => {
  const frames: SpecimenFrame[] = [];
  const pending = deferred<Array<string | null>>();
  const renderer = createSpecimenRenderer(() => pending.promise, frame => frames.push(frame), 0);
  const drawn = renderer.draw("before blank");
  await renderer.draw("");
  const closing = renderer.draw("before close");
  renderer.destroy();
  pending.resolve([sample]);
  await drawn;
  await closing;
  assert.deepEqual(frames, [{ kind: "busy" }, { kind: "empty" }, { kind: "busy" }]);
});

test("ADR 0159 I2, ADR 0125 I3: the latest rendering failure is visible", async () => {
  const frames: SpecimenFrame[] = [];
  const renderer = createSpecimenRenderer(async () => { throw "Sofel failed"; }, frame => frames.push(frame), 0);
  await renderer.draw("AV");
  assert.deepEqual(frames, [{ kind: "busy" }, { kind: "failed", message: "Sofel failed" }]);
});

test("ADR 0159 A1: the shared view sends text to Sofel and paints the returned pixels at the screen scale", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const puts: Uint8ClampedArray[] = [];
  type TestNode = { children: TestNode[]; style: Record<string, string> };
  const fakeElement = (tag: string) => ({
    tag, hidden: false, textContent: "", width: 0, height: 0, style: {} as Record<string, string>,
    classList: { add: () => {} }, children: [] as TestNode[], setAttribute: () => {},
    append(this: TestNode, child: TestNode) { this.children.push(child); },
    replaceChildren(this: TestNode) { this.children.length = 0; },
    getContext: () => ({
      createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: ({ data }: { data: Uint8ClampedArray }) => puts.push(data),
    }),
  });
  const doc = { defaultView: { devicePixelRatio: 2 }, createElement: fakeElement, createDocumentFragment: () => fakeElement("fragment") };
  const root = { ...fakeElement("root"), ownerDocument: doc };
  const status = fakeElement("status");
  const calls: unknown[] = [];
  const windowBefore = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    __TAURI_INTERNALS__: { invoke: async (command: string, args: object) => {
      calls.push({ command, args });
      return [sample, null];
    } },
  } });
  t.after(() => {
    if (windowBefore) Object.defineProperty(globalThis, "window", windowBefore);
    else Reflect.deleteProperty(globalThis, "window");
  });
  const view = mountSofelSpecimen(root as unknown as HTMLElement, status as unknown as HTMLElement, "/fonts/Test.otf", 24);
  t.after(view.destroy);
  view.draw("AV\n", "ja");
  t.mock.timers.tick(120);
  await new Promise(setImmediate);
  assert.deepEqual(calls, [{ command: "render_font_specimen", args: { path: "/fonts/Test.otf", text: "AV\n", ppem: 48 } }]);
  assert.deepEqual(puts, [Uint8ClampedArray.of(0, 0, 0, 0, 0, 0, 0, 255)]);
  const [ink, blank] = root.children[0].children;
  assert.equal(ink.children[0].style.width, "1px");
  assert.equal(blank.children.length, 0);
  assert.equal(status.hidden, true);

  const catalogView = mountSofelSpecimen(root as unknown as HTMLElement, status as unknown as HTMLElement, "/cache/Collection.ttc", 24, 2);
  t.after(catalogView.destroy);
  catalogView.draw("AV", "en");
  t.mock.timers.tick(120);
  await new Promise(setImmediate);
  assert.deepEqual(calls.at(-1), { command: "render_font_specimen", args: { path: "/cache/Collection.ttc", text: "AV", ppem: 48, face: 2 } });
});

test("ADR 0159 I2: concurrent tabs limit CLI requests and skip a superseded queued render", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = new Map<string, ReturnType<typeof deferred<Array<string | null>>>>();
  const request = (text: string) => {
    const call = deferred<Array<string | null>>();
    calls.set(text, call);
    return call.promise;
  };
  const viewers = Array.from({ length: 3 }, () => createSpecimenRenderer(request, () => {}));
  t.after(() => viewers.forEach(view => view.destroy()));
  viewers[0].draw("first");
  viewers[1].draw("second");
  viewers[2].draw("old");
  t.mock.timers.tick(120);
  assert.deepEqual([...calls.keys()], ["first", "second"]);
  viewers[2].draw("latest");
  t.mock.timers.tick(120);
  calls.get("second")!.resolve([]);
  await new Promise(setImmediate);
  assert.deepEqual([...calls.keys()], ["first", "second", "latest"]);
  calls.get("first")!.resolve([]);
  calls.get("latest")!.resolve([]);
});

test("ADR 0166 I2: with keepPrevious the last drawing stays while the next one waits and draws", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  type TestNode = { children: TestNode[]; style: Record<string, string> };
  const fakeElement = () => ({
    hidden: false, textContent: "", width: 0, height: 0, style: {} as Record<string, string>,
    classList: { add: () => {} }, children: [] as TestNode[], setAttribute: () => {},
    append(this: TestNode, child: TestNode) { this.children.push(child); },
    replaceChildren(this: TestNode) { this.children.length = 0; },
    getContext: () => ({
      createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: () => {},
    }),
  });
  const doc = { defaultView: { devicePixelRatio: 1 }, createElement: fakeElement, createDocumentFragment: fakeElement };
  const root = { ...fakeElement(), ownerDocument: doc };
  const status = fakeElement();
  const pending: ((rows: string[]) => void)[] = [];
  const windowBefore = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    __TAURI_INTERNALS__: { invoke: () => new Promise(resolve => { pending.push(resolve); }) },
  } });
  t.after(() => {
    if (windowBefore) Object.defineProperty(globalThis, "window", windowBefore);
    else Reflect.deleteProperty(globalThis, "window");
  });
  const view = mountSofelSpecimen(root as unknown as HTMLElement, status as unknown as HTMLElement, "/f.otf", 24, 0,
    { delayMs: 1000, keepPrevious: true });
  t.after(view.destroy);
  view.draw("first", "en", true);
  await new Promise(setImmediate);
  pending[0]([sample]);
  await new Promise(setImmediate);
  assert.equal(root.children.length, 1);
  view.draw("second", "en");
  assert.equal(root.children.length, 1, "waiting keeps the drawing");
  t.mock.timers.tick(1000);
  await new Promise(setImmediate);
  assert.equal(pending.length, 2);
  assert.equal(root.children.length, 1, "drawing keeps the drawing");
  assert.equal(status.hidden, true);
  view.cancel();
  pending[1]([sample, sample]);
  await new Promise(setImmediate);
  assert.equal(root.children[0].children.length, 1, "a cancelled result is not shown");
});
