import assert from "node:assert/strict";
import test from "node:test";
import { menuBounds, menuPosition, submenuPosition } from "./menu-position.ts";

const bounds = menuBounds({ left: 0, top: 0, width: 300, height: 200 });
const menu = { width: 80, height: 25 };

test("ADR 0095 I1: a one-item menu opens underneath an anchor in the middle", () => {
  assert.deepEqual(menuPosition({ left: 120, top: 80, bottom: 100 }, menu, bounds), { left: 120, top: 104 });
});

test("ADR 0095 I1: the bottom-right edge shifts the menu left and above the anchor", () => {
  assert.deepEqual(menuPosition({ left: 285, top: 178, bottom: 194 }, menu, bounds), { left: 216, top: 149 });
});

test("ADR 0095 I1: exact fit stays below and one extra pixel flips it above", () => {
  const anchor = { left: 216, top: 150, bottom: 167 };
  assert.deepEqual(menuPosition(anchor, menu, bounds), { left: 216, top: 171 });
  assert.deepEqual(menuPosition(anchor, { width: 81, height: 26 }, bounds), { left: 215, top: 120 });
});

test("ADR 0095 I1: an anchor offscreen and a menu taller than either side are clamped", () => {
  const tall = { width: 80, height: 150 };
  assert.deepEqual(menuPosition({ left: -50, top: -90, bottom: -70 }, tall, bounds), { left: 4, top: 4 });
  assert.deepEqual(menuPosition({ left: 350, top: 270, bottom: 290 }, tall, bounds), { left: 216, top: 46 });
  assert.deepEqual(menuPosition({ left: 120, top: 80, bottom: 100 }, tall, bounds), { left: 120, top: 46 });
});

test("ADR 0095 I1: an oversized menu is placed at the bounds origin", () => {
  const panned = menuBounds({ left: 50, top: 100, width: 300, height: 200 });
  assert.deepEqual(menuPosition({ left: 120, top: 150, bottom: 170 }, { width: 1000, height: 400 }, panned), { left: 54, top: 104 });
});

test("ADR 0095 I1: each viewport axis below eight pixels uses no margin", () => {
  assert.deepEqual(menuBounds({ left: 50, top: 100, width: 7, height: 9 }), { left: 50, top: 104, width: 7, height: 1 });
  assert.deepEqual(menuBounds({ left: 50, top: 100, width: 8, height: 7 }), { left: 54, top: 100, width: 0, height: 7 });
});

test("ADR 0300 I1: a submenu opens to the right of its parent row by default", () => {
  const anchor = { left: 20, right: 120, top: 40 };
  assert.deepEqual(submenuPosition(anchor, { width: 100, height: 60 }, bounds), { left: 120, top: 40 });
});

test("ADR 0300 I1: a submenu flips to the left when it overflows the right edge", () => {
  const anchor = { left: 160, right: 260, top: 40 };
  assert.deepEqual(submenuPosition(anchor, { width: 100, height: 60 }, bounds), { left: 60, top: 40 });
});

test("ADR 0300 I1: a submenu shifts up when it overflows the bottom edge and clamps in narrow viewports", () => {
  const bottomAnchor = { left: 20, right: 120, top: 170 };
  assert.deepEqual(submenuPosition(bottomAnchor, { width: 100, height: 60 }, bounds), { left: 120, top: 136 });

  const narrow = menuBounds({ left: 0, top: 0, width: 140, height: 100 });
  const centerAnchor = { left: 40, right: 110, top: 20 };
  assert.deepEqual(submenuPosition(centerAnchor, { width: 90, height: 40 }, narrow), { left: 46, top: 20 });

  const tiny = menuBounds({ left: 10, top: 20, width: 60, height: 50 });
  assert.deepEqual(submenuPosition({ left: 20, right: 50, top: 30 }, { width: 200, height: 200 }, tiny), { left: 14, top: 24 });
});
