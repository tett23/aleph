// The local model starts only when a request is sent to the local connector (docs/adr/0176): the
// assistant's tab has no other way to start it, and opening the tab, choosing a connector or typing
// calls no IPC that can start it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { requestToSend } from "./tab.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

/** The IPC of app/api.ts that can start llama-server. */
const starting = /\bapi\.(assistantAsk|assistantLocalAsk|assistantLocalCount|assistantLocalTemplateCount|assistantPrepareLocal)\b/g;

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return name.endsWith(".ts") && !name.endsWith(".test.ts") ? [path] : [];
  });

test("ADR 0176 I1: a request of white space alone is not sent", () => {
  for (const value of ["", " ", "\n\t　"]) assert.equal(requestToSend(value), null, JSON.stringify(value));
  assert.equal(requestToSend("  行送りを広げて\n"), "行送りを広げて");
});

test("ADR 0176 I1: the tab has no button or IPC that starts the local model before a request", () => {
  const mount = read("./mount.ts");
  for (const gone of ["data-prepare-local", "ローカルを準備", "assistantPrepareLocal"]) assert.equal(mount.includes(gone), false, gone);
  assert.equal(read("../api.ts").includes("assistant_prepare_local"), false);
  assert.equal(read("../../src-tauri/src/lib.rs").includes("assistant_prepare_local"), false);
});

test("ADR 0176 I1: only sending a request calls the IPC that can start the local model", () => {
  const app = fileURLToPath(new URL("..", import.meta.url));
  const callers = sources(app).filter((path) => basename(path) !== "api.ts" && [...readFileSync(path, "utf8").matchAll(starting)].length > 0);
  assert.deepEqual(callers.map((path) => relative(app, path)), [join("assistant", "mount.ts")]);
  const mount = read("./mount.ts");
  // the bodies of send, of the whole manuscript's request and of the requests for ranges
  // (docs/adr/0117), which only send calls
  const body = (name: string) => {
    const from = mount.indexOf(`\nconst ${name} = `);
    assert.ok(from >= 0, name);
    const to = mount.indexOf("\nconst ", from + 1);
    return [from, to < 0 ? mount.length : to] as const;
  };
  const allowed = [body("send"), body("answerForManuscript"), body("askRanges")];
  const ranges = [...mount.matchAll(/\baskRanges\(/g)].map((m) => m.index!);
  for (const at of ranges) assert.ok([body("send"), body("answerForManuscript")].some(([from, to]) => at > from && at < to), `askRanges at ${at}`);
  for (const m of mount.matchAll(starting)) assert.ok(allowed.some(([from, to]) => m.index! > from && m.index! < to), `${m[0]} at ${m.index}`);
  // send stops before any request when the field holds only white space
  const [from, to] = body("send");
  const send = mount.slice(from, to);
  assert.ok(send.indexOf("requestToSend(") >= 0 && send.indexOf("requestToSend(") < send.search(starting), "send checks the request first");
  const uses = [...mount.matchAll(/\banswerForManuscript\b/g)].map((m) => m.index!);
  assert.equal(uses.length, 2, "answerForManuscript is defined and called once");
  assert.ok(uses[1] > from && uses[1] < to, "answerForManuscript is called in send");
});
