import assert from "node:assert/strict";
import test from "node:test";
import { HEARTBEAT_MS, startHeartbeat } from "./heartbeat.ts";

// The page's heartbeat (docs/adr/0226): a browser replaced by one whose timer
// and visibility the test drives.
const fakeHost = () => {
  const timers: { beat: () => void; ms: number }[] = [];
  const listeners: (() => void)[] = [];
  const state = { visibility: "visible" };
  return {
    timers,
    state,
    change: (visibility: string) => {
      state.visibility = visibility;
      listeners.forEach((l) => l());
    },
    host: {
      every: (beat: () => void, ms: number) => void timers.push({ beat, ms }),
      onVisibilityChange: (changed: () => void) => void listeners.push(changed),
      visibility: () => state.visibility,
    },
  };
};

test("heartbeat: one at once, then one every five seconds", () => {
  const fake = fakeHost();
  let sent = 0;
  startHeartbeat(async () => void sent++, fake.host);
  assert.equal(sent, 1);
  assert.deepEqual(fake.timers.map((t) => t.ms), [HEARTBEAT_MS]);
  assert.equal(HEARTBEAT_MS, 5000);
  fake.timers[0].beat();
  fake.timers[0].beat();
  assert.equal(sent, 3);
});

test("heartbeat: one more when the page becomes visible, none when it is hidden", () => {
  const fake = fakeHost();
  let sent = 0;
  startHeartbeat(async () => void sent++, fake.host);
  fake.change("hidden");
  assert.equal(sent, 1);
  fake.change("visible");
  assert.equal(sent, 2);
});

test("heartbeat: a beat that fails does not stop the next", async () => {
  const fake = fakeHost();
  let tried = 0;
  startHeartbeat(async () => {
    tried++;
    throw new Error("no such command");
  }, fake.host);
  fake.timers[0].beat();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(tried, 2);
});
