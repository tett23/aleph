import { deepEqual, equal } from "node:assert/strict";
import test from "node:test";
import { forwardFontAcceptance, type InvokeFontAcceptance } from "./font-acceptance-protocol.ts";

test("ADR 0270 I1: the bridge forwards the preview and glyph arguments and returns the IPC results", async () => {
  const calls: unknown[] = [];
  const png = new Uint8Array([137, 80, 78, 71]).buffer;
  const invoke: InvokeFontAcceptance = async (command, args) => {
    calls.push([command, args]);
    return command === "library_ktav_emoji_render" ? png : { glyphs: [] };
  };
  const preview = await forwardFontAcceptance({
    id: 1, operation: "render", args: { id: "system-face", text: "👩🏽‍💻" },
  }, invoke);
  const glyphs = await forwardFontAcceptance({
    id: 2, operation: "inspect", args: { id: "catalog-fixture" },
  }, invoke);
  deepEqual(calls, [
    ["library_ktav_emoji_render", { id: "system-face", text: "👩🏽‍💻" }],
    ["library_ktav_batch_inspect", { id: "catalog-fixture" }],
  ]);
  deepEqual(preview, {id: 1, ok: true, value: png});
  deepEqual(glyphs, {id: 2, ok: true, value: {glyphs: []}});
});

test("ADR 0270 I3: unknown commands and malformed requests stay out of Tauri", async () => {
  let calls = 0;
  const invoke: InvokeFontAcceptance = async () => { calls++; };
  equal(await forwardFontAcceptance({ id: -1, operation: "search", args: {} }, invoke), null);
  for (const request of [
    { id: 1, operation: "read_text", args: {path: "/etc/hosts"} },
    { id: 2, operation: "search", args: {query: "test", source: "system"} },
    { id: 3, operation: "render", args: {id: 4, text: "😀"} },
    { id: 4, operation: "compose", args: { recipe: { family: "Incomplete" } } },
    { id: 5, operation: "inspect", args: {id: "  "} },
  ]) {
    equal((await forwardFontAcceptance(request, invoke))?.ok, false);
  }
  equal(calls, 0);
});

test("ADR 0273 I4: the bridge rejects the local-preview search and the render operation", async () => {
  let calls = 0;
  const invoke: InvokeFontAcceptance = async () => { calls++; };
  for (const request of [
    { id: 1, operation: "searchEmoji", args: { query: "", source: "local-preview" } },
    { id: 2, operation: "render", args: { id: "system-face", text: "😀" } },
  ]) {
    equal((await forwardFontAcceptance(request, invoke))?.ok, false);
  }
  equal(calls, 0);
});
