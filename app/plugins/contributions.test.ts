import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHost, type Spawn, type SpawnPanel } from "./host.ts";
import { matchesExtension, parseContribution, PERMISSION_IDS } from "./contributions.ts";
import { setPluginTreeKinds, shownFile } from "../workspace.ts";

const SECRET = "原稿の本文はプラグインに渡らない";
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

/** Frames whose plugin side registers the items in `source` (JSON) and records what Aleph sends. */
const frames = () => {
  const sides = new Map<string, MessagePort>();
  const received = new Map<string, unknown[]>();
  const bridges = new Map<string, MessagePort[]>();
  const spawn: Spawn = async (source, receive) => {
    const { name, items } = JSON.parse(source) as { name: string; items: unknown[] };
    const channel = new MessageChannel();
    channel.port1.onmessage = ({ data }) => receive(data);
    const log: unknown[] = [];
    received.set(name, log);
    channel.port2.onmessage = ({ data, ports }) => {
      log.push(data);
      if (ports.length) bridges.set(name, [...bridges.get(name) ?? [], ...ports]);
    };
    sides.set(name, channel.port2);
    for (const item of items) channel.port2.postMessage({ type: "register-contribution", item });
    channel.port2.postMessage({ type: "ready" });
    return { port: channel.port1, close: () => { channel.port1.close(); channel.port2.close(); } };
  };
  // panel frames: the plugin and item each was started for, and whether it is closed
  const panels: { plugin: string; id: string; place: unknown; closed: boolean; side: MessagePort }[] = [];
  const spawnPanel: SpawnPanel = (source, id, place) => {
    const bridge = new MessageChannel();
    const panel = { plugin: (JSON.parse(source) as { name: string }).name, id, place, closed: false, side: bridge.port1 };
    panels.push(panel);
    return { bridge: bridge.port2, close: () => { panel.closed = true; bridge.port1.close(); } };
  };
  return { spawn, spawnPanel, sides, received, bridges, panels };
};

const plugin = (name: string, items: unknown[]) => ({
  name, open: async () => ({ channel: name, source: JSON.stringify({ name, items }) }),
});

const setup = (t: { after: (f: () => void) => void }, authorize = async () => true) => {
  const f = frames();
  const failures: string[] = [];
  const asked: string[] = [];
  const targets: [string, string][] = [];
  const opened: [string, string][] = [];
  const host = createHost(() => {}, (text) => failures.push(text), f.spawn, {
    authorize: async (_channel, path) => { asked.push(path); return authorize(); },
    close: async () => {},
    target: async (channel, path) => { targets.push([channel, path]); return `ref-${targets.length}`; },
    openExternal: async (channel, reference) => { opened.push([channel, reference]); },
  }, () => {}, f.spawnPanel);
  t.after(() => host.close());
  return { ...f, host, failures, asked, targets, opened };
};

const menu = { kind: "context-menu", id: "open", label: "Obsidian で開く", permissions: [], places: ["tree"], extensions: [".gm"] };
const status = { kind: "status", id: "count", label: "字数", permissions: ["sheet.read"], text: "0 字", button: true };
const tree = { kind: "file-tree", id: "canvas", label: "キャンバス", permissions: [], extensions: [".canvas"] };
const panel = { kind: "panel", id: "notes", label: "メモ", permissions: [] };

test("ADR 0119 I1: an operation reaches only the plugin whose item the writer chose", async (t) => {
  const s = setup(t);
  await s.host.load([plugin("a.js", [menu, status]), plugin("b.js", [menu, status])], []);
  await tick();
  const items = s.host.contributions().filter((item) => item.id === "open");
  assert.deepEqual(items.map((item) => item.plugin), ["a.js", "b.js"]);
  await s.host.choose("b.js", "open", "/w/p/01.gm", () => true);
  await s.host.press("a.js", "count");
  await tick();
  assert.deepEqual(s.received.get("a.js"), [{ type: "contribution", id: "count", event: { type: "press" } }]);
  assert.deepEqual(s.received.get("b.js"), [{ type: "contribution", id: "open", event: { type: "menu", target: null } }]);
});

test("ADR 0119 I1: each extension point keeps its own message type and owner", async (t) => {
  const s = setup(t);
  await s.host.load([plugin("a.js", [menu, status, tree])], []);
  await tick();
  assert.deepEqual(
    s.host.contributions().map((item) => [item.plugin, item.kind, item.id]),
    [["a.js", "context-menu", "open"], ["a.js", "status", "count"], ["a.js", "file-tree", "canvas"]],
  );
  // an item of another kind under the same ID does not answer
  await s.host.press("a.js", "open");
  await s.host.choose("a.js", "count", "/w/p/01.gm", () => true);
  await s.host.press("c.js", "count");
  await tick();
  assert.deepEqual(s.received.get("a.js"), []);
});

test("ADR 0119 I2: registering extensions and showing items sends no file contents", async (t) => {
  const s = setup(t);
  const reading = { ...menu, id: "read", permissions: ["sheet.read"] };
  await s.host.load([plugin("a.js", [menu, reading, tree, { ...status, permissions: [] }])], []);
  await tick();
  assert.deepEqual([...s.host.treeKinds()], [["canvas", "キャンバス"]]);
  s.host.contributions();
  await s.host.choose("a.js", "open", "/w/p/01.gm", () => true);
  await s.host.choose("a.js", "read", "/w/p/01.gm", () => true);
  s.host.status({ path: "/w/p/01.gm", kind: "gm", text: SECRET, project: "/w/p" });
  await tick();
  const sent = JSON.stringify(s.received.get("a.js"));
  assert.ok(!sent.includes(SECRET), sent);
  assert.deepEqual(s.asked, ["/w/p/01.gm"]);
  assert.deepEqual(s.received.get("a.js")?.at(-1), { type: "contribution", id: "read", event: { type: "menu", target: { path: "/w/p/01.gm" } } });
});

test("ADR 0119 I2: a status item gets the sheet only when it declares and is granted sheet.read", async (t) => {
  let allowed = false;
  const s = setup(t, async () => allowed);
  const quiet = { ...status, id: "quiet", permissions: [] };
  await s.host.load([plugin("a.js", [status, quiet])], []);
  await tick();
  const sheet = { path: "/w/p/01.gm", kind: "gm", text: "本文", project: "/w/p" };
  s.host.status(sheet);
  await tick();
  assert.deepEqual(s.received.get("a.js"), []);
  allowed = true;
  s.host.status({ ...sheet, text: "本文二" });
  await tick();
  assert.deepEqual(s.received.get("a.js"), [{ type: "contribution", id: "count", event: { type: "current", current: { ...sheet, text: "本文二" } } }]);
});

test("ADR 0119 I3: after a plugin is disabled, its old channel changes no item", async (t) => {
  const s = setup(t);
  const files = [plugin("a.js", [status])];
  await s.host.load(files, []);
  await tick();
  const old = s.sides.get("a.js")!;
  await s.host.load(files, ["a.js"]);
  old.postMessage({ type: "register-contribution", item: { ...status, text: "書き換え" } });
  old.postMessage({ type: "register-contribution", item: { ...menu, id: "late" } });
  await tick();
  assert.deepEqual(s.host.contributions(), []);
  assert.deepEqual(s.host.statusItems(), []);
});

test("ADR 0119 I3: a live plugin replaces its own item by registering the same ID again", async (t) => {
  const s = setup(t);
  await s.host.load([plugin("a.js", [status]), plugin("b.js", [status])], []);
  await tick();
  s.sides.get("a.js")!.postMessage({ type: "register-contribution", item: { ...status, text: "12 字" } });
  await tick();
  assert.deepEqual(s.host.statusItems().map((item) => [item.plugin, item.text]), [["a.js", "12 字"], ["b.js", "0 字"]]);
  s.sides.get("a.js")!.postMessage({ type: "register-contribution", item: { ...menu, id: "count" } });
  await tick();
  assert.deepEqual(s.host.statusItems().map((item) => [item.plugin, item.text]), [["a.js", "12 字"], ["b.js", "0 字"]]);
  assert.equal(s.failures.length, 1);
});

test("ADR 0119 I3: a menu choice on a target that changed meanwhile is refused", async (t) => {
  const s = setup(t);
  const reading = { ...menu, permissions: ["sheet.read"] };
  await s.host.load([plugin("a.js", [reading])], []);
  await tick();
  await s.host.choose("a.js", "open", "/w/p/01.gm", () => false);
  await tick();
  assert.deepEqual(s.received.get("a.js"), []);
  assert.deepEqual(s.asked, []);
});

test("ADR 0119 I5: extensions match without regard to case", () => {
  assert.ok(matchesExtension("/w/p/A.GM", [".gm"]));
  assert.ok(matchesExtension("/w/p/a.Gm", [".gm"]));
  assert.ok(matchesExtension("/w/p/a.gm", [".GM"]));
  assert.ok(!matchesExtension("/w/p/a.gmx", [".gm"]));
  assert.ok(!matchesExtension("/w/p/gm", [".gm"]));
  setPluginTreeKinds(new Map([["canvas", "キャンバス"]]));
  try {
    assert.ok(shownFile({ path: "/w/p/Board.CANVAS", name: "Board.CANVAS", dir: false, children: [] }));
  } finally {
    setPluginTreeKinds(new Map());
  }
  assert.ok(!shownFile({ path: "/w/p/Board.canvas", name: "Board.canvas", dir: false, children: [] }));
});

test("ADR 0119 I1: a registration is checked before Aleph shows it", () => {
  const ok = (value: unknown) => "item" in parseContribution(value);
  assert.ok(ok(menu));
  assert.ok(ok(status));
  assert.ok(ok(tree));
  assert.ok(ok(panel));
  assert.deepEqual(parseContribution({ ...tree, extensions: [".CANVAS"] }), { item: { ...tree, extensions: [".canvas"] } });
  for (const bad of [
    null,
    { ...menu, kind: "toolbar" },
    { ...menu, id: "" },
    { ...menu, label: "" },
    { ...menu, permissions: ["Sheet.read"] },
    { ...menu, permissions: ["file.delete"] },
    { ...menu, permissions: "sheet.read" },
    { ...menu, places: [] },
    { ...menu, places: ["toolbar"] },
    { ...menu, extensions: [] },
    { ...menu, extensions: ["gm"] },
    { ...menu, extensions: [".g m"] },
    { ...menu, extensions: [".gm/"] },
    { ...tree, extensions: ["."] },
    { ...status, text: 1 },
    { ...status, button: "yes" },
    { ...panel, label: "" },
    { ...panel, permissions: ["file.delete"] },
  ]) assert.ok("error" in parseContribution(bad), JSON.stringify(bad));
  assert.deepEqual(parseContribution({ ...panel, extra: 1 }), { item: panel });
  assert.deepEqual(parseContribution({ ...menu, permissions: ["file.open-external"] }), { item: { ...menu, permissions: ["file.open-external"] } });
});

test("ADR 0119 I1: a panel's opening and closing reach only the plugin whose tab the writer chose", async (t) => {
  const s = setup(t);
  await s.host.load([plugin("a.js", [panel]), plugin("b.js", [panel])], []);
  await tick();
  assert.deepEqual(s.host.contributions().filter((item) => item.kind === "panel").map((item) => item.plugin), ["a.js", "b.js"]);
  const place = {};
  const close = s.host.openPanel("b.js", "notes", place);
  await tick();
  // the panel frame runs b's source in its own frame, and only b hears of it with the other end of its port
  assert.deepEqual(s.panels.map((p) => [p.plugin, p.id, p.place === place, p.closed]), [["b.js", "notes", true, false]]);
  assert.deepEqual(s.received.get("a.js"), []);
  assert.deepEqual(s.received.get("b.js"), [{ type: "contribution", id: "notes", event: { type: "open" } }]);
  assert.equal(s.bridges.get("b.js")?.length, 1);
  close?.();
  await tick();
  assert.equal(s.panels[0].closed, true);
  assert.deepEqual(s.received.get("b.js")?.at(-1), { type: "contribution", id: "notes", event: { type: "close" } });
  assert.deepEqual(s.received.get("a.js"), []);
  // an item of another kind, or of no plugin, opens nothing
  assert.equal(s.host.openPanel("a.js", "missing", place), null);
  assert.equal(s.host.openPanel("c.js", "notes", place), null);
  assert.equal(s.panels.length, 1);
});

test("ADR 0119 I2: a panel hears the shown sheet only while open, and only with sheet.read granted", async (t) => {
  let allowed = false;
  const s = setup(t, async () => allowed);
  const reading = { ...panel, id: "reading", permissions: ["sheet.read"] };
  await s.host.load([plugin("a.js", [panel, reading])], []);
  await tick();
  const sheet = { path: "/w/p/01.gm", kind: "gm", text: SECRET, project: "/w/p" };
  s.host.status(sheet);
  await tick();
  assert.deepEqual(s.received.get("a.js"), []);
  s.host.openPanel("a.js", "notes", {});
  s.host.openPanel("a.js", "reading", {});
  s.host.status(sheet);
  await tick();
  assert.ok(!JSON.stringify(s.received.get("a.js")).includes(SECRET));
  allowed = true;
  s.host.status({ ...sheet, text: `${SECRET}二` });
  await tick();
  const events = s.received.get("a.js")!.filter((m) => (m as { event: { type: string } }).event.type === "current");
  assert.deepEqual(events, [{ type: "contribution", id: "reading", event: { type: "current", current: { ...sheet, text: `${SECRET}二` } } }]);
});

test("ADR 0119 I3: disabling a plugin closes its panel, and its old channel opens no file", async (t) => {
  const s = setup(t);
  const opening = { ...menu, permissions: ["file.open-external"] };
  const files = [plugin("a.js", [panel, opening])];
  await s.host.load(files, []);
  await tick();
  s.host.openPanel("a.js", "notes", {});
  await s.host.choose("a.js", "open", "/w/p/01.gm", () => true);
  await tick();
  const old = s.sides.get("a.js")!;
  await s.host.load(files, ["a.js"]);
  assert.equal(s.panels[0].closed, true);
  assert.deepEqual(s.host.contributions(), []);
  old.postMessage({ type: "open-external", reference: "ref-1" });
  old.postMessage({ type: "register-contribution", item: { ...panel, id: "late" } });
  await tick();
  assert.deepEqual(s.opened, []);
  assert.equal(s.host.openPanel("a.js", "notes", {}), null);
  assert.equal(s.panels.length, 1);
});

test("ADR 0119 I4: a menu item with file.open-external gets a reference to the chosen file, never its path or contents", async (t) => {
  const s = setup(t);
  const opening = { ...menu, permissions: ["file.open-external"] };
  const plain = { ...menu, id: "plain" };
  await s.host.load([plugin("a.js", [opening, plain]), plugin("b.js", [opening])], []);
  await tick();
  await s.host.choose("a.js", "open", "/w/p/01.gm", () => true);
  await s.host.choose("a.js", "plain", "/w/p/01.gm", () => true);
  // a target that changed before the choice gets no reference
  await s.host.choose("a.js", "open", "/w/p/02.gm", () => false);
  await tick();
  assert.deepEqual(s.targets, [["a.js", "/w/p/01.gm"]]);
  assert.deepEqual(s.received.get("a.js"), [
    { type: "contribution", id: "open", event: { type: "menu", target: { reference: "ref-1" } } },
    { type: "contribution", id: "plain", event: { type: "menu", target: null } },
  ]);
  assert.deepEqual(s.asked, []);
  // the plugin asks to open through the reference; Rust checks it against the plugin's own channel
  s.sides.get("a.js")!.postMessage({ type: "open-external", reference: "ref-1" });
  s.sides.get("b.js")!.postMessage({ type: "open-external", reference: "ref-1" });
  s.sides.get("a.js")!.postMessage({ type: "open-external", path: "/w/p/01.gm" });
  await tick();
  assert.deepEqual(s.opened, [["a.js", "ref-1"], ["b.js", "ref-1"]]);
});

test("ADR 0118 A1: the permission IDs a plugin may declare are the specification's", () => {
  const spec = readFileSync(new URL("../../docs/specifications.md", import.meta.url), "utf8");
  const lines = spec.split("\n");
  const start = lines.findIndex((line) => line.startsWith("| 権限 ID |"));
  assert.ok(start >= 0);
  const ids = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith("|")) break;
    const match = /^\| `([^`]+)` \|/.exec(line);
    if (match) ids.push(match[1]);
  }
  assert.deepEqual([...PERMISSION_IDS].sort(), ids.sort());
});
