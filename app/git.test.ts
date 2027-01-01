import { test } from "node:test";
import assert from "node:assert/strict";
import { autosaveMessage, nestedRepositoryNotice, shouldAutoCommit, ymd } from "./git.ts";

test("the local date as YYYY-MM-DD", () => {
  assert.equal(ymd(new Date(2026, 10, 7, 23, 59)), "2026-11-07");
  assert.equal(ymd(new Date(2026, 0, 2, 0, 0)), "2026-01-02");
  assert.equal(autosaveMessage(new Date(2026, 10, 8, 0, 1)), "Autosave 2026-11-08");
});

test("commit once a day, only with changes", () => {
  // just after the date changed
  assert.equal(shouldAutoCommit({ today: "2026-11-08", last: "2026-11-07", changed: true, enabled: true }), true);
  // the second check of the same day
  assert.equal(shouldAutoCommit({ today: "2026-11-08", last: "2026-11-08", changed: true, enabled: true }), false);
  // a day without changes
  assert.equal(shouldAutoCommit({ today: "2026-11-08", last: "2026-11-07", changed: false, enabled: true }), false);
  // never committed before
  assert.equal(shouldAutoCommit({ today: "2026-11-08", last: undefined, changed: true, enabled: true }), true);
  // turned off
  assert.equal(shouldAutoCommit({ today: "2026-11-08", last: undefined, changed: true, enabled: false }), false);
});

const nestedTail = "は中に別の Git のリポジトリがあるので、コミットに含めませんでした。含めるには、そのフォルダの .git を外すか、サブモジュールとして登録してください。";

test("ADR 0185 I3: no nested repository skipped, no warning", () => {
  assert.equal(nestedRepositoryNotice([], false), null);
  assert.equal(nestedRepositoryNotice([], true), null);
});

test("ADR 0185 I3: one nested repository skipped by hand, one timed warning naming it", () => {
  assert.deepEqual(nestedRepositoryNotice(["v-is-for-virtual/"], false), {
    level: "warning", silent: false, message: `warning[A02063]: v-is-for-virtual ${nestedTail}`,
  });
});

test("ADR 0185 I3: two nested repositories skipped, one warning with the first path and the count", () => {
  assert.deepEqual(nestedRepositoryNotice(["a/", "b/"], false), {
    level: "warning", silent: false, message: `warning[A02063]: a など 2 件のフォルダ${nestedTail}`,
  });
});

test("ADR 0185 I4: an automatic commit records the same text silently", () => {
  assert.deepEqual(nestedRepositoryNotice(["v-is-for-virtual/"], true), {
    level: "warning", silent: true, message: `warning[A02063]: v-is-for-virtual ${nestedTail}`,
  });
});
