// 「表示するもの」 of the page preview: which project of a book its pages are of (docs/adr/0355).
// Pure: no DOM and no Tauri here, so that node --test can run it.
import { rel } from "../path.ts";
import { projectFamily } from "../workspace.ts";
import { previewShows } from "./tab.ts";

/** The project chosen, with the project of the sheet that was shown then; null shows the sheet's own project. */
export type ProjectChoice = { sheetProject: string; shownProject: string } | null;
type Sheet = { kind: string; project: string | null } | null;

/** Whether the pages are what the preview shows of a sheet: another file leaves the choice as it is. */
const hasPages = (doc: Sheet): boolean => previewShows(doc, "pages") === "pages" && !!doc?.project;

export const chooseProject = (sheetProject: string, shownProject: string): ProjectChoice =>
  shownProject === sheetProject ? null : { sheetProject, shownProject };

/** The choice that is left once `doc` is the sheet shown and `projects` are those in the tree. */
export const keptChoice = (choice: ProjectChoice, doc: Sheet, projects: string[]): ProjectChoice =>
  choice && (!hasPages(doc) || doc!.project === choice.sheetProject) && projectFamily(choice.sheetProject, projects).includes(choice.shownProject)
    ? choice
    : null;

/** The project whose pages the preview shows for a sheet. */
export const projectShown = (choice: ProjectChoice, doc: Sheet): string | null =>
  (hasPages(doc) && choice?.shownProject) || (doc?.project ?? null);

/** The options of the choice; none for a book with no project inside. */
export const projectOptions = (project: string, projects: string[]): { value: string; label: string }[] => {
  const [book, ...inside] = projectFamily(project, projects);
  return inside.length ? [{ value: book, label: "本" }, ...inside.map((p) => ({ value: p, label: rel(book, p) }))] : [];
};
