// Which press a release belongs to (docs/adr/0115 入力の扱い).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPresses, releaseMatches, tabStripAction } from "./press.ts";

/** A DOM node stand-in: `contains` is true for itself and for the nodes under it. */
type Node = { name: string; parent: Node | null; contains(other: unknown): boolean };
const node = (name: string, parent: Node | null = null): Node => {
  const n: Node = {
    name,
    parent,
    contains: (other) => {
      for (let at = other as Node | null; at; at = at.parent) if (at === n) return true;
      return false;
    },
  };
  return n;
};
const strip = node("tabstrip");
const close = node("close", strip);
const closeIcon = node("close-icon", close);
const add = node("add", strip);
const errorPane = node("error");

test("ADR 0115 I2: a release on the control that was pressed acts", () => {
  const presses = createPresses();
  presses.down(closeIcon, 0);
  assert.equal(presses.began(close), true);
  assert.equal(releaseMatches(presses, { detail: 1 }, close), true);
});

test("ADR 0115 I2: a release on a control after a press elsewhere acts on nothing", () => {
  const presses = createPresses();
  assert.equal(presses.began(close), false, "no press at all");
  presses.down(errorPane, 0);
  assert.equal(releaseMatches(presses, { detail: 1 }, close), false);
  presses.down(add, 0);
  assert.equal(releaseMatches(presses, { detail: 1 }, close), false, "pressed another control of the same strip");
  assert.equal(releaseMatches(presses, { detail: 1 }, null), false);
});

test("ADR 0115 I2: a press ended by hiding the tab, losing the focus or a cancel is not continued by its release", () => {
  const presses = createPresses();
  presses.down(close, 0);
  presses.cancel();
  assert.equal(releaseMatches(presses, { detail: 1 }, close), false);
  // a press of another button is no primary press
  presses.down(close, 2);
  assert.equal(releaseMatches(presses, { detail: 1 }, close), false);
  // a release ends the press: a later release without a press of its own acts on nothing
  presses.down(close, 0);
  presses.released();
  assert.equal(releaseMatches(presses, { detail: 1 }, close), false);
});

test("ADR 0115 I2: an activation from the keyboard is no release and still acts", () => {
  const presses = createPresses();
  assert.equal(releaseMatches(presses, { detail: 0 }, add), true);
  assert.equal(releaseMatches(presses, { detail: 0 }, null), false);
});

test("ADR 0115 I2: the tab strip closes or adds a tab only on a release that ends a press of the same button", () => {
  const presses = createPresses();
  const at = (control: Node | null, kind: "close" | "add") => ({
    closest: (selector: string) => (kind === "close" && selector === "[data-tab-x]") || (kind === "add" && selector === "[data-tab-add]") ? control : null,
  });
  const closeEvent = { button: 0, detail: 1, target: at(close, "close") };
  const addEvent = { button: 0, detail: 1, target: at(add, "add") };
  assert.equal(tabStripAction(presses, closeEvent), null);
  presses.down(errorPane, 0);
  assert.equal(tabStripAction(presses, closeEvent), null);
  presses.down(close, 0);
  assert.equal(tabStripAction(presses, closeEvent)?.kind, "close");
  assert.equal(tabStripAction(presses, addEvent), null);
  assert.equal(tabStripAction(presses, { ...closeEvent, button: 1 }), null);
  presses.down(add, 0);
  assert.equal(tabStripAction(presses, addEvent)?.kind, "add");
});

test("ADR 0115 I2: the tab strip, the embeds and the preview's links act through the press check", () => {
  const panes = readFileSync(new URL("./editor/panes.ts", import.meta.url), "utf8");
  const clicks = panes.slice(panes.indexOf('root.addEventListener("click"'), panes.indexOf('root.addEventListener("contextmenu"'));
  assert.match(clicks, /tabStripAction\(press, e\)/);
  assert.match(panes, /const press = presses\(\);/, "the presses are followed before the first click");
  assert.doesNotMatch(clicks, /closest<HTMLElement>\("\[data-tab-x\]"\)/);
  assert.match(panes, /cancelPresses\(\)/, "hiding a tab ends the press");
  const links = readFileSync(new URL("./wikilinkmount.ts", import.meta.url), "utf8");
  assert.match(links, /const press = presses\(\);/);
  assert.equal(links.match(/releaseMatches\(press, e, /g)?.length, 2);
});
