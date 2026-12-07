// The all-fonts specimen tab of a project (docs/adr/0130-preview-all-project-fonts-in-one-tab.md).
import { createSpecimenSamples, specimenLanguage } from "./font-specimens.ts";

export type AllFontsFrame = { kind: "loading" | "failed" | "empty" } | { kind: "rows"; paths: string[] };
export type FontRowView = { draw(text: string, language: string): void; destroy(): void };
type Inventory = { language: string | null; files: string[] };

/**
 * Lists a project's fonts first, then gives each its own specimen so each draws, or fails, on its own.
 * After destroy, neither the list nor any render reaches the view.
 */
export const mountAllFontSpecimens = (
  project: string,
  inventory: () => Promise<Inventory>,
  samples: ReturnType<typeof createSpecimenSamples>,
  present: (frame: AllFontsFrame) => void,
  mountRow: (path: string, index: number) => FontRowView,
) => {
  let closed = false;
  let release = () => {};
  present({ kind: "loading" });
  const ready = inventory().then(
    found => {
      if (closed) return;
      samples.ensure(project, specimenLanguage(found.language));
      if (!found.files.length) {
        present({ kind: "empty" });
        return;
      }
      present({ kind: "rows", paths: found.files });
      const rows = found.files.map(mountRow);
      const off = samples.watch(project, sample => rows.forEach(row => row.draw(sample.text, sample.language)));
      release = () => {
        off();
        rows.forEach(row => row.destroy());
      };
    },
    () => {
      if (!closed) present({ kind: "failed" });
    },
  );
  return {
    ready,
    destroy() {
      closed = true;
      release();
    },
  };
};
