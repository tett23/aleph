// The frames of an overflowing chain on the page preview (docs/adr/0239): which chain a problem
// row asked to see, the G07139 of the pages' own typesetting, and the outlines on the page images.
import { esc } from "../esc.ts";
import type { FrameFocus, GenerationOverflow, Mark } from "../frame-overflow.ts";
import { parseDiagnostics } from "../diag/parse.ts";

const focuses = new Map<string, FrameFocus>();

/** The chain of a project that the page preview marks, as the last row's "show the frames" chose it. */
export const frameFocus = (project: string): FrameFocus | null => focuses.get(project) ?? null;
export const setFrameFocus = (project: string, focus: FrameFocus) => void focuses.set(project, focus);

/** The PDF build's G07139 with frames, and the message of a build that failed, from its `--format json` output. */
export const readPagesBuild = (code: number, stderr: string, stdout: string, root = ""): { overflows: GenerationOverflow[]; error: string | null } => {
  const r = parseDiagnostics(stderr, root);
  const overflows = r.items.flatMap((d) => (d.overflow && d.span ? [{ file: d.span.file, overflow: d.overflow }] : []));
  if (code === 0) return { overflows, error: null };
  const errors = r.items.filter((d) => d.severity === "error")
    .map((d) => (d.span ? `${d.span.file}:${d.span.line}:${d.span.column}: ` : "") + d.message);
  return { overflows: [], error: errors.join("\n") || (r.raw ?? "") || stdout.trim() || "golem build に失敗しました" };
};

/**
 * Puts the marks on the page images of the typesetting and the trim that `stamp` names, and takes off any others.
 * Pages of another typesetting keep no marks, so an older PDF never shows newer frames (docs/adr/0239 I5).
 */
export const applyFrameMarks = (pane: HTMLElement, stamp: string, marks: Mark[]) => {
  const root = pane.querySelector<HTMLElement>(".pview.pages");
  pane.querySelectorAll(".frame-mark").forEach((el) => el.remove());
  if (!root || root.dataset.generation !== stamp) return;
  for (const m of marks) {
    const figure = root.querySelector<HTMLElement>(`figure.page[data-page="${m.page - 1}"]`);
    if (!figure) continue;
    const label = m.overflow ? `${m.order} ${m.frame}（あふれ）` : `${m.order} ${m.frame}`;
    figure.insertAdjacentHTML("beforeend",
      `<span class="frame-mark${m.overflow ? " overflow" : ""}" aria-hidden="true" title="${esc(label)}" style="left: ${m.left}%; top: ${m.top}%; width: ${m.width}%; height: ${m.height}%"><b>${esc(label)}</b></span>`);
  }
};
