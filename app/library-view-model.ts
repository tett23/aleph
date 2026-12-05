import type { SpecimenSample } from "./font-specimens.ts";

export type LibraryEntry = {
  kind: "emet" | "font" | "golem" | "aleph" | "image";
  name: string;
  path: string;
  relative: string;
  workspace: string | null;
  project: string | null;
  shared: boolean;
  declaration: { manifest: string; name: string; reference: string; local: boolean; placed: boolean } | null;
  copyable: boolean;
  disabled: boolean;
};

export type LibraryCatalog = {
  items: LibraryEntry[];
  templates: { name: string; path: string }[];
  errors: string[];
  projects: { path: string; workspace: string; language: string | null }[];
  workspaces: string[];
  shared: string | null;
};

export type LibraryViewState = {
  scope: string;
  query: string;
  kind: "emet" | "font" | "plugin" | "template" | "image";
  fontMode?: "assets" | "catalog" | "local" | "compose";
  pluginKind: "all" | "golem" | "aleph";
  selected: string | null;
  targets: string[];
  samples: Record<string, SpecimenSample>;
};

export const initialLibraryViewState = (scope = "all"): LibraryViewState => ({
  scope, query: "", kind: "emet", pluginKind: "all", selected: null, targets: [], samples: {},
});

export const libraryEntryKey = (entry: LibraryEntry) => JSON.stringify([entry.kind, entry.path, entry.declaration?.name ?? ""]);

export const matchesLibraryEntry = (entry: LibraryEntry, state: LibraryViewState): boolean => {
  if (state.kind === "plugin") {
    if (entry.kind !== "aleph" && entry.kind !== "golem") return false;
    if (state.pluginKind !== "all" && entry.kind !== state.pluginKind) return false;
  } else if (state.kind !== entry.kind) return false;
  const scope = state.kind === "font" ? "common" : state.scope;
  if (scope === "common" && !entry.shared && entry.kind !== "aleph") return false;
  if (scope.startsWith("workspace:") && "workspace:" + entry.workspace !== scope) return false;
  if (scope.startsWith("project:") && "project:" + entry.project !== scope) return false;
  const query = state.query.trim().toLocaleLowerCase();
  return !query || [entry.name, entry.relative, entry.workspace, entry.project].some(value => value?.toLocaleLowerCase().includes(query));
};
