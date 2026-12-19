import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";
import { normalize } from "./config.ts";
import type { Ctx } from "./ctx.ts";

test("ADR 0317 A5, I5: library settings section renders ktav catalog status and handles pick and reset", async (t) => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
  try {
    const { api } = await server.ssrLoadModule("/app/api.ts") as typeof import("./api.ts");
    const { librarySettingsSection } = await server.ssrLoadModule("/app/libpanel.ts") as typeof import("./libpanel.ts");
    const section = librarySettingsSection();
    assert.equal(section.id, "library");
    assert.equal(section.label, "共有ライブラリ");

    await t.test("ADR 0317 A5: renders default catalog status with disabled reset button", async () => {
      t.mock.method(api, "ktavCatalogStatus", async () => ({
        path: "/Users/example/Library/Application Support/ktav/catalog",
        is_default: true,
        catalog_available: true,
        catalog_bytes: 1024,
      }));
      const ctx = { config: normalize({}) } as unknown as Ctx;
      const html = await section.render(ctx);
      assert.match(html, /ktav のカタログフォルダ/);
      assert.match(html, /Library\/Application Support\/ktav\/catalog（OS 既定）/);
      assert.match(html, /current\.zip あり（1\.0 KB、1,024 バイト）/);
      assert.match(html, /data-ktav-catalog="pick"/);
      assert.match(html, /class="btn disabled" data-ktav-catalog="reset" aria-disabled="true"/);
    });

    await t.test("ADR 0317 A5, I5: pick adopts ktavCatalogDir and reset clears it to empty string", async () => {
      const pick = t.mock.method(api, "chooseKtavCatalogDir", async () =>
        JSON.stringify({ ktavCatalogDir: "/Volumes/Fonts/ktav-catalog" }));
      let saves = 0;
      let refreshes = 0;
      const ctx = {
        config: normalize({}),
        saveConfig: async () => { saves++; },
        refresh: () => { refreshes++; },
        notify: () => {},
      } as unknown as Ctx;
      const element = (action: string) =>
        ({ closest: (selector: string) => selector === "[data-ktav-catalog]" ? { dataset: { ktavCatalog: action } } : null }) as unknown as HTMLElement;

      assert.equal(await section.onClick?.(element("reset"), ctx), false, "reset is ignored while ktavCatalogDir is empty");
      assert.equal(await section.onClick?.(element("pick"), ctx), true);
      assert.equal(pick.mock.calls.length, 1);
      assert.equal(ctx.config.ktavCatalogDir, "/Volumes/Fonts/ktav-catalog");
      assert.equal(saves, 1);
      assert.equal(refreshes, 1);

      t.mock.method(api, "ktavCatalogStatus", async () => ({
        path: "/Volumes/Fonts/ktav-catalog",
        is_default: false,
        catalog_available: false,
        catalog_bytes: null,
      }));
      const customHtml = await section.render(ctx);
      assert.match(customHtml, /\/Volumes\/Fonts\/ktav-catalog（明示設定）/);
      assert.match(customHtml, /current\.zip なし/);
      assert.match(customHtml, /class="btn" data-ktav-catalog="reset">/);

      assert.equal(await section.onClick?.(element("reset"), ctx), true);
      assert.equal(ctx.config.ktavCatalogDir, "");
      assert.equal(saves, 2);
      assert.equal(refreshes, 2);
    });

    await t.test("ADR 0317 I7: status errors display inside the row without hiding reset", async () => {
      t.mock.method(api, "ktavCatalogStatus", async () => {
        throw new Error("ktav のカタログフォルダ /missing を開けませんでした");
      });
      const ctx = { config: normalize({ ktavCatalogDir: "/missing" }) } as unknown as Ctx;
      const html = await section.render(ctx);
      assert.match(html, /class="ng"/);
      assert.match(html, /\/missing（明示設定）/);
      assert.match(html, /class="btn" data-ktav-catalog="reset">/);
    });
  } finally {
    await server.close();
  }
});
