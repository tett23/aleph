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
    await t.test("ADR 0153 A1, I1: the three settings rows show the binary actually found and its version", async t => {
      const read = t.mock.method(api, "toolInfo", async (name: string) => ({
        path: "/bin/" + name, version: name + " 1.2.3", bundled: "",
      }));
      const ctx = { settings: [], config: normalize({}) } as unknown as Ctx;
      mountTools(ctx);
      const section = ctx.settings[0];
      const html = await section.render(ctx);
      assert.equal(section.label, "Golem・shem・ktav");
      assert.deepEqual(read.mock.calls.map(call => call.arguments[0]), ["golem", "shem", "ktav"]);
      assert.match(html, /ktav 1\.2\.3（\/bin\/ktav）/);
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
  } finally {
    await server.close();
  }
});
