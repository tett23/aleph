// The left list of the settings dialog: its groups and their sections (docs/adr/0225).
import { test } from "node:test";
import assert from "node:assert/strict";
import { EXPERIMENTAL_GROUP, settingsNav } from "./settings-nav.ts";

const s = (id: string, group: string) => ({ id, label: id, group });
const groups = (list: ReturnType<typeof s>[]) => settingsNav(list).map((g) => g.group);
const ids = (list: ReturnType<typeof s>[], group: string) => settingsNav(list).find((g) => g.group === group)?.sections.map((x) => x.id);

// the sections in the order app/main.ts registers them
const now = [
  s("general", "オプション"),
  s("tree-visibility", "オプション"),
  s("workspaces", "オプション"),
  s("editor", "オプション"),
  s("tools", "Golem"),
  s("assistant", EXPERIMENTAL_GROUP),
  s("lsp", "Golem"),
  s("preview", "Golem"),
  s("saving", "オプション"),
  s("counting", "オプション"),
  s("library", "Golem"),
  s("proofread", "オプション"),
  s("experimental", EXPERIMENTAL_GROUP),
  s("keybind", "オプション"),
  s("toolbar", "オプション"),
  s("plugins", EXPERIMENTAL_GROUP),
];

test("ADR 0225 I1, I2: the sections registered as app/main.ts does end with the experimental group of panini, the assistant and the plugins", () => {
  assert.equal(EXPERIMENTAL_GROUP, "実験的な機能");
  assert.deepEqual(groups(now), ["オプション", "Golem", EXPERIMENTAL_GROUP]);
  assert.deepEqual(ids(now, EXPERIMENTAL_GROUP), ["experimental", "assistant", "plugins"]);
});

test("ADR 0225 I1, I2: registering the plugins' section first changes neither the groups nor the experimental group's order", () => {
  const first = [now.find((x) => x.id === "plugins")!, ...now.filter((x) => x.id !== "plugins")];
  assert.deepEqual(groups(first), ["オプション", "Golem", EXPERIMENTAL_GROUP]);
  assert.deepEqual(ids(first, EXPERIMENTAL_GROUP), ["experimental", "assistant", "plugins"]);
});

test("ADR 0225 I1: without experimental sections only the groups オプション and Golem are listed", () => {
  const list = now.filter((x) => x.group !== EXPERIMENTAL_GROUP);
  assert.deepEqual(groups(list), ["オプション", "Golem"]);
});

test("ADR 0225 I5: the sections of a group other than the experimental one keep the order of registration", () => {
  assert.deepEqual(ids([s("A", "オプション"), s("B", "オプション")], "オプション"), ["A", "B"]);
  assert.deepEqual(ids([s("B", "オプション"), s("tools", "Golem"), s("A", "オプション")], "オプション"), ["B", "A"]);
});

test("ADR 0225 I1, I6: a group registered first that is none of the three comes after the experimental group", () => {
  const list = [s("x", "X"), ...now, s("y", "Y")];
  assert.deepEqual(groups(list), ["オプション", "Golem", EXPERIMENTAL_GROUP, "X", "Y"]);
});

test("ADR 0225 I2, I6: another experimental section registered first comes after the three", () => {
  assert.deepEqual(ids([s("z", EXPERIMENTAL_GROUP), ...now], EXPERIMENTAL_GROUP), ["experimental", "assistant", "plugins", "z"]);
  const two = [s("z", EXPERIMENTAL_GROUP), s("plugins", EXPERIMENTAL_GROUP), s("w", EXPERIMENTAL_GROUP), s("experimental", EXPERIMENTAL_GROUP)];
  assert.deepEqual(ids(two, EXPERIMENTAL_GROUP), ["experimental", "plugins", "z", "w"]);
});

test("ADR 0225 I1, I2: the list keeps each section's group and label", () => {
  const list = [s("experimental", EXPERIMENTAL_GROUP), s("general", "オプション")];
  assert.deepEqual(settingsNav(list), [
    { group: "オプション", sections: [list[1]] },
    { group: EXPERIMENTAL_GROUP, sections: [list[0]] },
  ]);
});
