import assert from "node:assert/strict";
import test from "node:test";
import { proofreadRegistration, showsTooLong, type Clock } from "./proofread-check.ts";
import type { CheckPort } from "./sheet-checks.ts";
import type { Doc } from "./store.ts";

const docOf = (kind: string) => ({ path: `/p/a.${kind}`, kind, text: "本文" }) as Doc;

/** A clock whose time moves only when told; microtasks run at the next tick() or advance(). */
const fakeClock = () => {
  let now = 0;
  let next = 1;
  const timers = new Map<number, { at: number; f: () => void }>();
  const micro: (() => void)[] = [];
  const clock: Clock = {
    setTimeout: (f, ms) => {
      const id = next++;
      timers.set(id, { at: now + ms, f });
      return id;
    },
    clearTimeout: (id) => void timers.delete(id),
    queueMicrotask: (f) => void micro.push(f),
  };
  const tick = () => micro.splice(0).forEach((f) => f());
  const advance = (ms: number) => {
    tick();
    now += ms;
    for (const [id, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
      if (t.at > now) continue;
      timers.delete(id);
      t.f();
    }
  };
  return { clock, tick, advance };
};

/** A port whose changes are fired by hand. */
const fakePort = () => {
  const listeners = new Set<() => void>();
  const port: CheckPort = {
    path: () => "/p/a.md",
    text: () => "本文",
    listen: (f) => (listeners.add(f), () => void listeners.delete(f)),
    setDiagnostics: () => {},
  };
  return { port, change: () => listeners.forEach((f) => f()) };
};

const setup = () => {
  const c = fakeClock();
  let runs = 0;
  const register = proofreadRegistration({ clock: c.clock, run: () => void runs++, sheets: new Set() });
  const check = register(docOf("gm"));
  assert.ok(check);
  const p = fakePort();
  const stop = check(p.port);
  return { ...c, ...p, stop, runs: () => runs };
};

test("ADR 0228 I1: the registration gives a check for gm, md and txt sheets", () => {
  const register = proofreadRegistration({ clock: fakeClock().clock, run: () => {}, sheets: new Set() });
  for (const kind of ["gm", "md", "txt"]) assert.equal(typeof register(docOf(kind)), "function", kind);
});

test("ADR 0228 I1: the registration gives null for other kinds of sheet", () => {
  const register = proofreadRegistration({ clock: fakeClock().clock, run: () => {}, sheets: new Set() });
  for (const kind of ["toml", "json", "csv", "svg"]) assert.equal(register(docOf(kind)), null, kind);
});

test("ADR 0228 I2: right after the editor is made, the check runs once", () => {
  const s = setup();
  s.tick();
  assert.equal(s.runs(), 1);
  s.advance(10_000);
  assert.equal(s.runs(), 1);
});

test("ADR 0228 I2: three changes in a row run the check once, 700 ms after the last", () => {
  const s = setup();
  s.tick();
  s.change();
  s.advance(300);
  s.change();
  s.advance(300);
  s.change();
  s.advance(699);
  assert.equal(s.runs() - 1, 0);
  s.advance(1);
  assert.equal(s.runs() - 1, 1);
  s.advance(10_000);
  assert.equal(s.runs() - 1, 1);
});

test("ADR 0228 I2: 699 ms after a change the check has not run again", () => {
  const s = setup();
  s.tick();
  s.change();
  s.advance(699);
  assert.equal(s.runs() - 1, 0);
});

test("ADR 0228 I2: after the cleanup, neither a change nor the pending wait runs the check", () => {
  const s = setup();
  s.tick();
  s.change();
  s.stop();
  s.change();
  s.advance(10_000);
  assert.equal(s.runs() - 1, 0);
});

test("ADR 0228 I3: 300,000 characters with the checks on show no notice", () => {
  assert.equal(showsTooLong("あ".repeat(300_000), true), false);
});

test("ADR 0228 I3: 300,001 characters with the checks on show the notice", () => {
  assert.equal(showsTooLong("あ".repeat(300_001), true), true);
});

test("ADR 0228 I3: 300,001 characters with the checks off show no notice", () => {
  assert.equal(showsTooLong("あ".repeat(300_001), false), false);
});
