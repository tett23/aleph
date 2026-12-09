// The settings' section of Aleph's plugins, apart from mount.ts so that it can be tested with node --test (docs/adr/0225).
import type { SettingsSection } from "../ctx.ts";
import { EXPERIMENTAL_GROUP } from "../ui/settings-nav.ts";

/** The section of the plugins, with the parts mountPlugins draws and handles. */
export const pluginsSection = (parts: Omit<SettingsSection, "id" | "label" | "group">): SettingsSection => ({
  id: "plugins",
  label: "Aleph プラグイン",
  group: EXPERIMENTAL_GROUP,
  ...parts,
});
