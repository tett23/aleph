import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";
import { normalize } from "./config.ts";
import type { Ctx } from "./ctx.ts";

test("ADR 0153: tools settings", async t => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
  try {
    const { api } = await server.ssrLoadModule("/app/api.ts") as typeof import("./api.ts");
    const { mountTools } = await server.ssrLoadModule("/app/tools.ts") as typeof import("./tools.ts");
    await t.test("ADR 0153 A1, I1; Aleph ADR 0160 I2: tool rows show the binary actually found and its version", async t => {
      const read = t.mock.method(api, "toolInfo", async (name: string) => ({
        path: "/bin/" + name, version: name + " 1.2.3", bundled: "",
      }));
      const ctx = { settings: [], config: normalize({}) } as unknown as Ctx;
      mountTools(ctx);
      const section = ctx.settings[0];
      const html = await section.render(ctx);
      assert.equal(section.label, "Golem・shem・ktav・Sofel");
      assert.deepEqual(read.mock.calls.map(call => call.arguments[0]), ["golem", "shem", "ktav", "sofel"]);
      assert.match(html, /ktav 1\.2\.3（\/bin\/ktav）/);
      assert.match(html, /sofel 1\.2\.3（\/bin\/sofel）/);
    });

    await t.test("ADR 0153 I3: refreshing ktav changes only its row and leaves Golem LSP connected", async t => {
      const read = t.mock.method(api, "toolInfo", async (name: string) => ({
        path: "/bin/" + name, version: name + " 2.0", bundled: "",
      }));
      const ctx = { settings: [], config: normalize({}), notify() {}, stopAllLsp: () => assert.fail("Golem LSP was stopped") } as unknown as Ctx;
      mountTools(ctx);
      const info = { innerHTML: "old" };
      const button = {
        closest: (selector: string) => {
          if (selector === "[data-reload]") return { dataset: { reload: "ktavPath" } };
          if (selector === ".item") return { querySelector: () => info };
          return null;
        },
      } as unknown as HTMLElement;
      assert.equal(await ctx.settings[0].onClick?.(button, ctx), false);
      assert.deepEqual(read.mock.calls.map(call => call.arguments[0]), ["ktav"]);
      assert.match(info.innerHTML, /ktav 2\.0（\/bin\/ktav）/);
    });
    await t.test("ADR 0153 I2: a cancelled path leaves the saved binary in place", async t => {
      const set = t.mock.method(api, "setBinary", async () => null);
      let saves = 0;
      const ctx = {
        settings: [], config: normalize({ ktavPath: "/existing/ktav" }),
        saveConfig: async () => { saves++; },
      } as unknown as Ctx;
      mountTools(ctx);
      const field = { dataset: { path: "ktavPath" }, value: "/new/ktav" } as unknown as HTMLInputElement;
      assert.equal(await ctx.settings[0].onChange?.(field, ctx), true);
      assert.deepEqual(set.mock.calls.map(call => call.arguments), [["ktav", "/new/ktav"]]);
      assert.equal(ctx.config.ktavPath, "/existing/ktav");
      assert.equal(saves, 0);
    });

    await t.test("Aleph ADR 0160 I2: Sofel selection and reset use the same configured tool", async t => {
      const pick = t.mock.method(api, "chooseBinary", async () => JSON.stringify({sofelPath: "/custom/sofel"}));
      const set = t.mock.method(api, "setBinary", async () => JSON.stringify({sofelPath: ""}));
      const read = t.mock.method(api, "toolInfo", async () => ({path: "/custom/sofel", version: "版情報なし", bundled: "v1.0.0-rc1"}));
      let saves = 0;
      const ctx = {settings: [], config: normalize({}), saveConfig: async () => { saves++; }, notify() {}} as unknown as Ctx;
      mountTools(ctx);
      const element = (selector: string, key: string) => ({closest: (s: string) => s === selector ? {dataset: {[key]: "sofelPath"}} : null}) as unknown as HTMLElement;
      assert.equal(await ctx.settings[0].onClick?.(element("[data-pick]", "pick"), ctx), true);
      assert.equal(ctx.config.sofelPath, "/custom/sofel");
      assert.deepEqual(pick.mock.calls.map(call => call.arguments), [["sofel"]]);
      assert.deepEqual(read.mock.calls.map(call => call.arguments), [["sofel"]]);
      assert.equal(await ctx.settings[0].onClick?.(element("[data-reset]", "reset"), ctx), true);
      assert.equal(ctx.config.sofelPath, "");
      assert.deepEqual(set.mock.calls.map(call => call.arguments), [["sofel", ""]]);
      assert.equal(saves, 2);
    });

    await t.test("ADR 0171 A1: settings show and refresh the current font cache size", async t => {
      let bytes = 1536;
      t.mock.method(api, "toolInfo", async () => ({ path: "/bin/tool", version: "1", bundled: "" }));
      t.mock.method(api, "fontCacheSize", async () => bytes);
      const clear = t.mock.method(api, "clearFontCache", async () => (bytes = 0));
      const ctx = { settings: [], config: normalize({}), notify() {} } as unknown as Ctx;
      mountTools(ctx);
      assert.match(await ctx.settings[0].render(ctx), /1\.5 KiB/);
      const button = { disabled: false };
      const target = { closest: (selector: string) => selector === "[data-clear-font-cache]" ? button : null } as unknown as HTMLElement;
      assert.equal(await ctx.settings[0].onClick?.(target, ctx), true);
      assert.equal(clear.mock.calls.length, 1);
      assert.match(await ctx.settings[0].render(ctx), /0 B/);
      assert.match(await ctx.settings[0].render(ctx), /data-clear-font-cache disabled/);
    });
  } finally {
    await server.close();
  }
});
