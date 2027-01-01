// What changed since each output in a project's build/ was exported (docs/adr/0378): the lines that
// the popup of the build and the build log show, and when they are looked for again.
import { esc } from "./esc.ts";

export type ExportFiles = { count: number; names: string[] };
export type ExportState =
  | { kind: "no-record" | "outputs-changed" | "golem-replaced" | "same" }
  | ({ kind: "changed" | "unsettled" | "unreadable" } & ExportFiles);
/** An output in build/; without a record, nothing is known of how and when it was exported. */
export type ExportRow = {
  target: string;
  profile: "dev" | "prod" | null;
  marks: "japanese" | "western" | null;
  /** Seconds since 1970. */
  startedAt: number | null;
  state: ExportState;
};

const namesOf = ({ count, names }: ExportFiles) => [...names, ...(count > names.length ? [`ほか ${count - names.length} 件`] : [])].join("、");

/** Says only what was made sure of, never that an output is new. */
export const exportStateText = (s: ExportState): string => {
  switch (s.kind) {
    case "no-record": return "分かりません（書き出しの記録がありません）"; // ADR 0189: not an error text
    case "outputs-changed": return "分かりません（書き出しの後に、成果物が替わっています）"; // ADR 0189: not an error text
    case "changed": return `書き出しの後に ${s.count} 件変わりました: ${namesOf(s)}`;
    case "unsettled": return `分かりません（書き出しのあいだに変わりました: ${namesOf(s)}）`; // ADR 0189: not an error text
    case "unreadable": return `分かりません（読めません: ${namesOf(s)}）`; // ADR 0189: not an error text
    case "golem-replaced": return "分かりません（書き出しの後に Golem が替わりました）"; // ADR 0189: not an error text
    case "same": return "書き出しの後に変わったファイルはありません"; // ADR 0189: not an error text
  }
};

/** Month, day and time in the writer's time zone, with the year when it is another one than `now`'s. */
const timeText = (seconds: number, now: Date): string => {
  const at = new Date(seconds * 1000);
  const year = at.getFullYear() === now.getFullYear() ? "" : `${at.getFullYear()}/`;
  return `${year}${at.getMonth() + 1}/${at.getDate()} ${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`;
};

export const exportRowText = (r: ExportRow, now: Date): string => {
  const how = [r.profile, r.marks && `トンボ ${r.marks}`, r.startedAt === null ? null : timeText(r.startedAt, now)].filter(Boolean).join("、");
  return [r.target, how, exportStateText(r.state)].filter(Boolean).join("　");
};

/** The outputs of a project, or why they could not be looked at; null while they are looked at. */
export type ExportLook = ExportRow[] | { reason: string } | null;

export const exportLinesHtml = (look: ExportLook, now: Date): string => {
  const lines = look === null ? ["確かめています"] : "reason" in look ? [`分かりません（${look.reason}）`] : look.map((r) => exportRowText(r, now)); // ADR 0189: not an error text
  return lines.map((line) => `<div>${esc(line)}</div>`).join("");
};

/** Where a view has its lines. */
export const EXPORT_STATES_PLACE = `<div data-export-states></div>`;

export type ExportView = "popup" | "log";

/** Looks at the outputs of the projects that are on the screen, and forgets what it saw with the first sign of a change. */
export const createExportStates = (to: {
  ask: (project: string) => Promise<ExportRow[]>;
  /** The look at a project on the screen is another one now. */
  drawn: (view: ExportView, look: ExportLook) => void;
}) => {
  const shown = new Map<ExportView, string>();
  const looks = new Map<string, ExportLook>();
  const asking = new Map<string, { again: boolean }>();
  const isShown = (project: string) => [...shown.values()].includes(project);
  const draw = (project: string) => {
    for (const [view, p] of shown) if (p === project) to.drawn(view, looks.get(project) ?? null);
  };
  const look = async (project: string): Promise<void> => {
    looks.set(project, null);
    draw(project);
    const running = asking.get(project);
    // one at a time: the answer on its way is of the files before the change
    if (running) return void (running.again = true);
    const turn = { again: true };
    asking.set(project, turn);
    while (turn.again && isShown(project)) {
      turn.again = false;
      const seen: ExportLook = await to.ask(project).catch((error: unknown) => ({ reason: error instanceof Error ? error.message : String(error) }));
      if (turn.again || !isShown(project)) continue;
      looks.set(project, seen);
      draw(project);
    }
    asking.delete(project);
  };
  const lookAgain = (of: (project: string) => boolean) => {
    for (const project of new Set(shown.values())) if (of(project)) void look(project);
  };
  const under = (path: string, dir: string) => path === dir || path.startsWith(`${dir}/`);
  return {
    /** The project whose outputs the view shows from now on; null when it shows none. The same one is not looked at again. */
    show(view: ExportView, project: string | null) {
      if ((shown.get(view) ?? null) === project) return;
      const before = shown.get(view);
      if (project === null) shown.delete(view);
      else shown.set(view, project);
      if (before !== undefined && !isShown(before)) looks.delete(before);
      if (project !== null) void look(project);
    },
    look: (project: string): ExportLook => looks.get(project) ?? null,
    /** Files that were edited, saved or changed on the disk, and folders that have to be read again. */
    changed(paths: readonly string[], folders: readonly string[] = []) {
      lookAgain((project) => paths.some((path) => under(path, project)) || folders.some((dir) => under(dir, project) || under(project, dir)));
    },
    exported(project: string) { lookAgain((p) => p === project); },
    /** The window came to the front: build/ and, on Windows, the other files are not watched. */
    focused() { lookAgain(() => true); },
  };
};
