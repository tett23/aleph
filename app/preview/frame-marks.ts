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
    .map((d) => (d.span ? `${d.span.file}:${d.span.line}:${d.span.column}: ` : "") + (d.code && d.code !== "undefined" ? `error[${d.code}]: ` : "") + d.message);
  return { overflows: [], error: errors.join("\n") || (r.raw ?? "") || stdout.trim() || "error[A03198]: Golem が理由を出さずに終わったため、ページを組めませんでした。シートを保存して、組みなおしてください" };
};

/** The marks of the pages under each root, for the frames made later (docs/adr/0351). */
const held = new WeakMap<HTMLElement, Mark[]>();

/** Puts a page's marks on its frame. */
export const markPage = (root: HTMLElement, figure: HTMLElement, page: number) => {
  for (const m of held.get(root) ?? []) {
    if (m.page - 1 !== page) continue;
    const label = m.overflow ? `${m.order} ${m.frame}（あふれ）` : `${m.order} ${m.frame}`;
    figure.insertAdjacentHTML("beforeend",
      `<span class="frame-mark${m.overflow ? " overflow" : ""}" aria-hidden="true" title="${esc(label)}" style="left: ${m.left}%; top: ${m.top}%; width: ${m.width}%; height: ${m.height}%"><b>${esc(label)}</b></span>`);
  }
};

/**
 * Puts the marks on the page images of the typesetting and the trim that `stamp` names, and takes off any others.
 * Pages of another typesetting keep no marks, so an older PDF never shows newer frames (docs/adr/0239 I5).
 */
export const applyFrameMarks = (pane: HTMLElement, stamp: string, marks: Mark[]) => {
  const root = pane.querySelector<HTMLElement>(".pview.pages");
  pane.querySelectorAll(".frame-mark").forEach((el) => el.remove());
  if (!root) return;
  held.delete(root);
  if (root.dataset.generation !== stamp) return;
  held.set(root, marks);
  root.querySelectorAll<HTMLElement>("figure.page[data-page]").forEach((figure) => markPage(root, figure, Number(figure.dataset.page)));
};
