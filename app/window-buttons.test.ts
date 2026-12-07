import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mountFullscreenMark } from "./window-buttons.ts";

test("ADR 0188 I3: the main window in tauri.conf.json fixes trafficLightPosition", () => {
  const config = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  const main = config.app.windows.find((w: { label: string }) => w.label === "main");
  assert.equal(typeof main.trafficLightPosition?.x, "number");
  assert.equal(typeof main.trafficLightPosition?.y, "number");
});

test("ADR 0188 I2: the root gets the fullscreen mark from isFullscreen at start and on every resize", async () => {
  const classes = new Set<string>();
  const root = { classList: { toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name), on) } };
  let full = false;
  let resized = () => {};
  const win = {
    isFullscreen: async () => full,
    onResized: async (f: () => void) => {
      resized = f;
      return () => {};
    },
  };
  await mountFullscreenMark(win, root);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(classes.has("fullscreen"), false);
  full = true;
  resized();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(classes.has("fullscreen"), true);
  full = false;
  resized();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(classes.has("fullscreen"), false);
});
