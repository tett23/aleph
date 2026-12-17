// For tests that run the screen without Rust: answers of the project-settings commands
// (src-tauri/src/project_settings.rs, docs/adr/0116) for the one-line manifests of the
// tests, whose `chapters` hold only quoted paths. Not used by the application.
import type { ManifestSettings } from "./api.ts";

type SettingsApi = { manifestSettings: (manifest: string) => Promise<ManifestSettings> };

export const fakeProjectSettings = (api: SettingsApi) => {
  api.manifestSettings = async (manifest) => ({
    chapters: [.../^[ \t]*chapters[ \t]*=[ \t]*\[([^\]]*)\]/m.exec(manifest)?.[1].matchAll(/"([^"]*)"/g) ?? []].map((m) => m[1]),
    separators: [],
    fallback: "blank-line",
    pdfOutputs: [],
  });
};
