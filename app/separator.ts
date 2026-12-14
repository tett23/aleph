// Each project's manifest.toml, read once until it is saved, for the paragraph
// separator of its files (Golem's paragraph-separator). Rust reads the manifest
// (docs/adr/0116); a file's own @manifest is read here, on every count of the
// sheet, without a call to Rust.
import { api, type ManifestSettings, type Separator } from "./api.ts";
import { rel } from "./path.ts";

/** What a manifest gives the files of its project: each chapter's separator, and the one of every other file. */
export type Separators = { chapters: ReadonlyMap<string, Separator>; fallback: Separator };

export const separatorsOf = (s: ManifestSettings): Separators => ({
  chapters: new Map(s.separators.map((x) => [x.file, x.separator])),
  fallback: s.fallback,
});

const manifests = new Map<string, Separators>();

export const loadManifest = async (project: string) => {
  if (!manifests.has(project)) manifests.set(project, separatorsOf(await api.manifestSettings(await api.readText(`${project}/manifest.toml`).catch(() => ""))));
  return manifests.get(project)!;
};

export const forgetManifest = (project: string) => manifests.delete(project);

const sep = (v: string | undefined): Separator | null => (v === "line" || v === "blank-line" ? v : null);

/**
 * How paragraphs of a file are separated: the file's own `@manifest` in its first 20 lines,
 * then its item in `chapters`, then `[source]`, then blank-line (also before the manifest is read).
 */
export const separatorFrom = (manifest: Separators | undefined, rel: string, fileText: string): Separator =>
  sep(/^[ \t]*@manifest\b[^\n]*\bparagraph-separator\s*=\s*"?([a-z-]+)"?/m.exec(fileText.split("\n").slice(0, 20).join("\n"))?.[1])
  ?? manifest?.chapters.get(rel)
  ?? manifest?.fallback
  ?? "blank-line";

/** The separator of a file; blank-line outside projects or before the manifest is read. */
export const separatorOf = (project: string | null, path: string, text: string): Separator =>
  project ? separatorFrom(manifests.get(project), rel(project, path), text) : "blank-line";
