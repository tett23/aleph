import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseSharedLibrary, createFirstLibraryPrompt } from "./library-first-open.ts";

test("ADR 0152 I1: a valid first open consumes the prompt without opening a dialog", async () => {
  let checks = 0;
  const first = createFirstLibraryPrompt(async () => checks++ > 0);
  assert.equal(await first(), false);
  assert.equal(await first(), false);
  assert.equal(checks, 1);
});

test("ADR 0152 I2, I3: a missing folder is offered once and cancellation leaves the view alone", async () => {
  const first = createFirstLibraryPrompt(async () => true);
  let picks = 0;
  let refreshed = 0;
  const opened = async () => await first()
    ? chooseSharedLibrary(async () => { picks++; return null; }, () => { refreshed++; })
    : Promise.resolve();
  await Promise.all([opened(), opened()]);
  await opened();
  assert.equal(picks, 1);
  assert.equal(refreshed, 0);
});

test("ADR 0152 I4: the open view is refreshed after the chosen folder has been registered", async () => {
  const events: string[] = [];
  await chooseSharedLibrary(async () => {
    events.push("saved");
    return "{}";
  }, async () => {
    events.push("refreshed");
  });
  assert.deepEqual(events, ["saved", "refreshed"]);
});
