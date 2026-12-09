// The three sections of the settings' group 「実験的な機能」 (docs/adr/0225).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Ctx, SettingsSection } from "./ctx.ts";
import { mountAssistantSettings } from "./assistant/models.ts";
import { mountPanini } from "./paninimount.ts";
import { pluginsSection } from "./plugins/section.ts";

const fakeCtx = () => ({ settings: [] as SettingsSection[], editorPlugins: [], sheetChecks: [], config: { experimentalPanini: false, paniniPath: "" } }) as unknown as Ctx;

test("ADR 0225 I3, I4: mountPanini and mountAssistantSettings register their sections in the experimental group, panini's named panini", () => {
  const ctx = fakeCtx();
  mountPanini(ctx);
  mountAssistantSettings(ctx);
  const panini = ctx.settings.find((x) => x.id === "experimental");
  const assistant = ctx.settings.find((x) => x.id === "assistant");
  assert.equal(panini?.group, "実験的な機能");
  assert.equal(panini?.label, "panini");
  assert.equal(assistant?.group, "実験的な機能");
  assert.equal(assistant?.label, "アシスタント");
});

test("ADR 0225 I3: the plugins' section that mountPlugins registers is in the experimental group", () => {
  const section = pluginsSection({ render: () => "" });
  assert.equal(section.id, "plugins");
  assert.equal(section.label, "Aleph プラグイン");
  assert.equal(section.group, "実験的な機能");
});
