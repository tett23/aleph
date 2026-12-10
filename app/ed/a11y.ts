// The keyboard and screen reader commands of both editors (docs/adr/0197): going to
// the next problem or change, describing the caret's line, and telling the result
// through a live region. Pure but for the region, so that it is tested with node --test.
import type { LineComparison, LineMark } from "../diff.ts";

/** The command ids, in the order of the ADR's table. */
export const A11Y_COMMANDS = [
  "editor.nextProblem", "editor.previousProblem", "editor.nextChange", "editor.previousChange",
  "editor.showHover", "editor.showChange", "editor.openChangeInDiffTab",
] as const;
export type A11yCommand = (typeof A11Y_COMMANDS)[number];
export const isA11yCommand = (id: string): id is A11yCommand => (A11Y_COMMANDS as readonly string[]).includes(id);

export type SeverityName = "error" | "warning" | "notice" | "info" | "hint";
export const SEVERITY_LABEL: Record<SeverityName, string> = { error: "エラー", warning: "警告", notice: "注意", info: "情報", hint: "ヒント" };

/**
 * A diagnostic the editor marks a line with. `line` and `column` count from 1;
 * `rank` is the editor's own order of weight, smaller being heavier.
 */
export type Problem = {
  from: number; line: number; column: number; severity: SeverityName; message: string; rank: number;
  /** A check's diagnostic: its end and panini's rule, for the 係り受け section (docs/adr/0235). */
  to?: number; rule?: string;
};

const CHANGE_LABEL: Record<LineMark, string> = { add: "追加した行", mod: "変更した行", del: "この前で削除" };
export const changeLabel = (mark: LineMark, atEnd: boolean) => (mark === "del" && atEnd ? "この後ろで削除" : CHANGE_LABEL[mark]);

export const NO_TARGET: Record<"editor.nextProblem" | "editor.previousProblem" | "editor.nextChange" | "editor.previousChange", string> = {
  "editor.nextProblem": "次の問題はありません",
  "editor.previousProblem": "前の問題はありません",
  "editor.nextChange": "次の変更はありません",
  "editor.previousChange": "前の変更はありません",
};
export const NO_CHANGE_HERE = "この行に変更はありません";
export const NO_HOVER_HERE = "この位置に説明はありません";

/** Heavier first; the earlier start at the same weight. */
export const byWeight = (a: Problem, b: Problem) => a.rank - b.rank || a.from - b.from;

/** Whether the deletion mark on a 0-based line stands for lines removed at the end of the document. */
export const deletedAtEnd = (comparison: LineComparison | undefined, line: number) =>
  comparison?.marks.get(line) === "del"
  && (comparison.byLine.get(line) ?? []).some((run) => !run.after.length && run.afterStart > line);

/** The description of a line's marks (docs/adr/0197 I8): the change, then the problems' count and the heaviest; "" without marks. */
export const describeLine = (mark: LineMark | undefined, atEnd: boolean, problems: readonly Problem[]) => {
  const parts: string[] = [];
  if (mark) parts.push(changeLabel(mark, atEnd));
  const heaviest = [...problems].sort(byWeight)[0];
  if (heaviest) parts.push(`問題 ${problems.length} 件`, `${SEVERITY_LABEL[heaviest.severity]}、${heaviest.message}`);
  return parts.join("。");
};

/** Whether the description element is to be written: the caret moved to another line or its marks changed. */
export const descriptionChanged = (previous: { line: number; text: string } | null, line: number, text: string) =>
  !previous || previous.line !== line || previous.text !== text;

/** The nearest problem starting after (dir 1) or before (dir -1) the caret, the heaviest of those at one place (I9). */
export const nextProblem = (problems: readonly Problem[], caret: number, dir: 1 | -1): Problem | null =>
  problems.filter((p) => (dir > 0 ? p.from > caret : p.from < caret))
    .sort((a, b) => (dir > 0 ? a.from - b.from : b.from - a.from) || a.rank - b.rank)[0] ?? null;

/** The nearest marked line (0-based) after or before the caret's (I10). */
export const nextChange = (lines: Iterable<number>, caretLine: number, dir: 1 | -1): number | null => {
  let best: number | null = null;
  for (const line of lines) {
    if (dir > 0 ? line > caretLine && (best === null || line < best) : line < caretLine && (best === null || line > best)) best = line;
  }
  return best;
};

export const problemAnnouncement = (p: Problem) => `${p.line} 行 ${p.column} 列、${SEVERITY_LABEL[p.severity]}、${p.message}`;
export const changeAnnouncement = (line: number, mark: LineMark, atEnd: boolean) => `${line + 1} 行、${changeLabel(mark, atEnd)}`;

/** What an editor gives the commands. Lines count from 0. */
export type A11yEnv = {
  caret: () => number;
  lineOf: (offset: number) => number;
  lineStart: (line: number) => number;
  problems: () => readonly Problem[];
  marks: () => ReadonlyMap<number, LineMark>;
  deletedAtEnd: (line: number) => boolean;
  /** Puts the caret at an offset and shows it. */
  goTo: (offset: number) => void;
  announce: (text: string) => void;
  /** Opens the LSP hover and the problems at the caret, or tells there is none. */
  showHover: () => void;
  /** Opens the change hover of a line from the keyboard; false when there is none. */
  showChange: (line: number) => boolean;
  /** Opens a line's change in the diff tab; false when there is none. */
  openChange: (line: number) => boolean;
};

/** Runs one of the commands; false for an id that is not one of them. */
export const runA11yCommand = (id: string, env: A11yEnv): boolean => {
  if (!isA11yCommand(id)) return false;
  switch (id) {
    case "editor.nextProblem":
    case "editor.previousProblem": {
      const found = nextProblem(env.problems(), env.caret(), id === "editor.nextProblem" ? 1 : -1);
      if (!found) return env.announce(NO_TARGET[id]), true;
      env.goTo(found.from);
      env.announce(problemAnnouncement(found));
      return true;
    }
    case "editor.nextChange":
    case "editor.previousChange": {
      const marks = env.marks();
      const line = nextChange(marks.keys(), env.lineOf(env.caret()), id === "editor.nextChange" ? 1 : -1);
      if (line === null) return env.announce(NO_TARGET[id]), true;
      env.goTo(env.lineStart(line));
      env.announce(changeAnnouncement(line, marks.get(line)!, env.deletedAtEnd(line)));
      return true;
    }
    case "editor.showHover":
      env.showHover();
      return true;
    case "editor.showChange":
    case "editor.openChangeInDiffTab": {
      const line = env.lineOf(env.caret());
      const done = env.marks().has(line) && (id === "editor.showChange" ? env.showChange(line) : env.openChange(line));
      if (!done) env.announce(NO_CHANGE_HERE);
      return true;
    }
  }
};

/**
 * Tells a text through a live region (I11): empties it now and puts the text in on the
 * next animation frame, so the same text twice is read twice.
 */
export const createAnnouncer = (
  region: { textContent: string | null },
  raf: (f: () => void) => number = requestAnimationFrame,
  cancel: (id: number) => void = cancelAnimationFrame,
) => {
  let pending = 0;
  return (text: string) => {
    if (pending) cancel(pending);
    region.textContent = "";
    pending = raf(() => {
      pending = 0;
      region.textContent = text;
    });
  };
};

let shared: { region: HTMLElement; announce: (text: string) => void } | null = null;

/** Tells a text through the editor area's one hidden status region, made when first needed. */
export const announce = (text: string) => {
  if (!shared || !shared.region.isConnected) {
    const region = document.createElement("div");
    region.className = "ed-announce sr-only";
    region.setAttribute("role", "status");
    region.setAttribute("aria-live", "polite");
    (document.querySelector(".editor-area") ?? document.body).append(region);
    shared = { region, announce: createAnnouncer(region) };
  }
  shared.announce(text);
};
