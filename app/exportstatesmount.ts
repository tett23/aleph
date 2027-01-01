// The lines of docs/adr/0378 on the screen: the elements that the popup of the build and the build
// log take in, and what tells that the files of a project may be others.
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api } from "./api.ts";
import type { Ctx } from "./ctx.ts";
import { createExportStates, exportLinesHtml, type ExportView } from "./exportstates.ts";
import { h } from "./icons.ts";
import { allDocs } from "./store.ts";
import { TEXT_KINDS } from "./workspace.ts";

let mounted: Ctx | null = null;

/** The files of a project, from it, with edits that are not on the disk. */
const unsavedIn = (ctx: Ctx, project: string): string[] => [
  ...new Set(allDocs(ctx.store.get())
    .filter((d) => d.path.startsWith(`${project}/`) && TEXT_KINDS.includes(d.kind) && (ctx.editors.get(d.path)?.text() ?? d.text) !== d.saved)
    .map((d) => d.path.slice(project.length + 1))),
];

/** Each view keeps its element while what is around it is drawn again, so that a screen reader hears only other lines. */
const regions = new Map<ExportView, HTMLElement>();
const regionOf = (view: ExportView): HTMLElement => {
  const kept = regions.get(view) ?? h(`<div class="export-states" role="status"></div>`);
  regions.set(view, kept);
  return kept;
};

export const exportStates = createExportStates({
  ask: (project) => api.exportStates(project, mounted ? unsavedIn(mounted, project) : []),
  drawn: (view, look) => { regionOf(view).innerHTML = exportLinesHtml(look, new Date()); },
});

/** Shows the outputs of a project in a view that was just drawn, in the place that `EXPORT_STATES_PLACE` left. */
export const placeExportStates = (view: ExportView, host: HTMLElement, project: string) => {
  const place = host.querySelector<HTMLElement>("[data-export-states]");
  place?.replaceWith(regionOf(view));
  exportStates.show(view, place ? project : null);
};

export const mountExportStates = (ctx: Ctx) => {
  mounted = ctx;
  let unsaved: string[] = [];
  ctx.store.subscribe((s, prev, action) => {
    if (action.type === "edit" || action.type === "saved") return exportStates.changed([action.path]);
    // a sheet closed without its edits
    if (s.panes === prev.panes) return;
    const now = allDocs(s).filter((d) => d.text !== d.saved).map((d) => d.path);
    if (now.join("\n") === unsaved.join("\n")) return;
    const paths = [...unsaved, ...now];
    unsaved = now;
    exportStates.changed(paths);
  });
  void getCurrentWindow().onFocusChanged(({ payload }) => { if (payload) exportStates.focused(); }).catch(() => {});
};
