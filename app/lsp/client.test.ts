import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import { startClient } from "./client.ts";

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
};

type Handler = (event: { payload: string }) => void;
const bridge = (t: TestContext, capabilities: (params: Record<string, unknown>) => object = () => ({})) => {
  const listeners = new Map<number, { event: string; handle: Handler }>();
  const late = new Map<string, Handler>();
  const calls: { command: string; id?: string }[] = [];
  let serial = 0;
  let waitForListen: Promise<unknown> | undefined;
  let waitForStart: Promise<unknown> | undefined;
  let waitForStop: Promise<unknown> | undefined;
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    __TAURI_INTERNALS__: {
      transformCallback(handle: Handler) {
        const id = ++serial;
        listeners.set(id, { event: "", handle });
        return id;
      },
      async invoke(command: string, args: { event?: string; handler?: number; id?: string; message?: string }) {
        calls.push({ command, id: args.id });
        if (command === "plugin:event|listen") {
          await waitForListen;
          const listener = listeners.get(args.handler!)!;
          listener.event = args.event!;
          late.set(listener.event, listener.handle);
          return args.handler;
        }
        if (command === "lsp_start") await waitForStart;
        if (command === "lsp_stop") await waitForStop;
        if (command === "lsp_send") {
          const request = JSON.parse(args.message!);
          if (request.method === "initialize") {
            late.get("lsp-" + args.id)?.({ payload: JSON.stringify({ id: request.id, result: { capabilities: capabilities(request.params) } }) });
          }
        }
      },
    },
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener(_event: string, id: number) { listeners.delete(id); } },
  } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  });
  return {
    calls, listeners, late,
    delayListen: (promise: Promise<unknown>) => { waitForListen = promise; },
    delayStart: (promise: Promise<unknown>) => { waitForStart = promise; },
    delayStop: (promise: Promise<unknown>) => { waitForStop = promise; },
  };
};
const handlers = { onDiagnostics() {}, onExit() {} };

test("ADR 0177 I2: stopping during registration cancels startup and removes late listeners", async t => {
  const ipc = bridge(t);
  const listen = deferred<void>();
  ipc.delayListen(listen.promise);
  const client = startClient("/project", handlers);
  client.stop();
  listen.resolve();
  assert.equal(await client.ready, false);
  assert.equal(client.state(), "stopped");
  assert.equal(ipc.listeners.size, 0);
  assert.equal(ipc.calls.filter(call => call.command === "lsp_start").length, 0);
});

test("ADR 0177 I2, I3: a replacement waits for old startup and stop, while stale events are ignored", async t => {
  const ipc = bridge(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const spawn = deferred<void>();
  const stop = deferred<void>();
  ipc.delayStart(spawn.promise);
  ipc.delayStop(stop.promise);
  let events = 0;
  const previous = startClient("/project", { onDiagnostics: () => events++, onExit: () => events++ });
  await setImmediate();
  const previousId = ipc.calls.find(call => call.command === "lsp_start")?.id;
  assert.ok(previousId);
  previous.stop();
  const next = startClient("/project", handlers);
  await setImmediate();
  const startsBeforeRelease = ipc.calls.filter(call => call.command === "lsp_start").length;
  const stopsBeforeRelease = ipc.calls.filter(call => call.command === "lsp_stop").length;
  ipc.late.get("lsp-" + previousId)?.({
    payload: JSON.stringify({ method: "textDocument/publishDiagnostics", params: { uri: "file:///old", diagnostics: [] } }),
  });
  ipc.late.get("lsp-" + previousId + "-exit")?.({ payload: "" });
  spawn.resolve();
  await setImmediate();
  const startsBeforeStop = ipc.calls.filter(call => call.command === "lsp_start").length;
  stop.resolve();
  assert.equal(await next.ready, true);
  next.stop();
  assert.equal(await previous.ready, false);
  assert.equal(previous.state(), "stopped");
  assert.equal(startsBeforeRelease, 1);
  assert.equal(stopsBeforeRelease, 0);
  assert.equal(startsBeforeStop, 1);
  assert.equal(events, 0);
  assert.equal(ipc.listeners.size, 0);
});

test("ADR 0265 I1: a rename client asks for contract 2 and accepts only a server that announces 2", async t => {
  const asked: unknown[] = [];
  bridge(t, (params) => {
    const golem = (params.initializationOptions as { golem?: { fileMove?: { version: number } } } | undefined)?.golem;
    asked.push(golem?.fileMove?.version);
    // a server of contract 1 announces 1 whatever the client asks for
    return { experimental: { golem: { planFileMove: asked.length === 1 ? 2 : 1 } } };
  });
  const complete = startClient("/w", handlers, undefined, "/w", 2);
  assert.equal(await complete.ready, true);
  assert.equal(complete.supportsFileMove(), true);
  const older = startClient("/w", handlers, undefined, "/w", 2);
  assert.equal(await older.ready, true);
  assert.equal(older.supportsFileMove(), false);
  assert.deepEqual(asked, [2, 2]);
  await Promise.all([complete.stop(), older.stop()]);
});
