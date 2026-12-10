import assert from "node:assert/strict";
import test from "node:test";
import { canvasCommands, joinHovers, layerSegments } from "./plugins.ts";

test("a plugin's command by id runs before the Canvas editor's own, and its id counts as the editor's", () => {
  const ran: string[] = [];
  const commands = canvasCommands(
    [{ keys: [{ id: "file.save", key: "Mod-s", run: () => (ran.push("plugin"), true) }] }, { keys: [{ id: "editor.undo", key: "Mod-z", run: () => false }] }],
    { has: (id) => id === "editor.undo", run: (id) => (ran.push(id), true) },
  );
  assert.equal(commands.hasCommand("file.save"), true);
  assert.equal(commands.hasCommand("editor.undo"), true);
  assert.equal(commands.hasCommand("editor.unknown"), false);
  assert.equal(commands.command("file.save"), true);
  // a plugin key that does not take it leaves it to the editor
  assert.equal(commands.command("editor.undo"), true);
  assert.deepEqual(ran, ["plugin", "editor.undo"]);
});

test("the plugins' hovers are joined, the empty ones left out", async () => {
  assert.equal(await joinHovers([{ hover: async () => "a" }, {}, { hover: async () => null }, { hover: async () => "b" }], 3), "a\n\nb");
  assert.equal(await joinHovers([{ hover: async () => { throw new Error("x"); } }], 0), null);
});

test("a layer's range is drawn on each visual line it covers, from its first stop to its last", () => {
  const line = (offsets: number[]) => offsets.map((offset, i) => ({ x: i * 10, y: 0, offset }));
  assert.deepEqual(layerSegments(line([0, 1, 2, 3, 4]), 1, 3), { from: { x: 10, y: 0, offset: 1 }, to: { x: 30, y: 0, offset: 3 } });
  // a range that goes past the line ends at its last stop
  assert.deepEqual(layerSegments(line([0, 1, 2]), 1, 9), { from: { x: 10, y: 0, offset: 1 }, to: { x: 20, y: 0, offset: 2 } });
  assert.equal(layerSegments(line([0, 1, 2]), 5, 7), null);
  assert.equal(layerSegments(line([3, 4]), 0, 3), null);
});
