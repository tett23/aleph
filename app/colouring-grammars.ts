// The button that copies golem's bundled colouring grammar into the book (docs/adr/0373), apart
// from the DOM and Tauri: which rows have it, what is confirmed, and what follows. Rust makes the
// plan and writes it; the screen sends only the language and the project.
import type { Diagnostic } from "./diag/parse.ts";
import { utf16At } from "./frame-overflow.ts";
import type { Problem } from "./problems.ts";

/** A code block's language without colours, at its name. */
const UNCOLOURED = "G04109";
/** A file of `[code.grammars]` that is not there, at the value in style.toml. */
const GONE = "G03448";

/** The key that `before`, the start of a line of TOML, gives a value to. */
const keyOf = (before: string): string | undefined => {
  const m = /(?:"([^"\\]*)"|'([^']*)'|([A-Za-z0-9_-]+))[ \t]*=[ \t]*$/.exec(before);
  return m ? m[1] ?? m[2] ?? m[3] : undefined;
};

/** The lowercase language that a diagnostic at `from`–`to` (UTF-16) of `source` is about, for the two codes only. */
export const rowLanguage = (code: string | undefined, source: string, from: number, to: number): string | undefined =>
  code === UNCOLOURED ? source.slice(from, to).toLowerCase()
    : code === GONE ? keyOf(source.slice(source.lastIndexOf("\n", from - 1) + 1, from))?.toLowerCase()
      : undefined;

/** golem's diagnostics with the languages they are about, read from the files as they are on disk. */
export const withLanguages = async (
  read: (path: string) => Promise<string>,
  project: string,
  items: Diagnostic[],
): Promise<Diagnostic[]> => {
  const texts = new Map<string, Promise<string>>();
  const textOf = (file: string) => {
    const kept = texts.get(file) ?? read(`${project}/${file}`).catch(() => "");
    texts.set(file, kept);
    return kept;
  };
  return Promise.all(items.map(async (d) => {
    const { file, start, end } = d.span ?? {};
    if ((d.code !== UNCOLOURED && d.code !== GONE) || !file || start === undefined || end === undefined) return d;
    const source = await textOf(file);
    const from = utf16At(source, start);
    const to = utf16At(source, end);
    const language = from === null || to === null ? undefined : rowLanguage(d.code, source, from, to);
    return language ? { ...d, language } : d;
  }));
};

/** The button of a row in a project, for a language of `names`: the bundled grammars, none with another golem (I3). */
export const grammarButtonHtml = (project: string | null | undefined, problem: Problem, names: readonly string[]): string =>
  project && problem.language !== undefined && names.includes(problem.language)
    ? `<button type="button" class="btn small" data-add-grammar>文法を本に足す</button>`
    : "";

/** Rust's plan: the files by their paths in the project, and the lines for style.toml, if any. */
export type GrammarPlan = { revision: string; files: { path: string; present: boolean }[]; lines: string | null };

const indented = (lines: string[]) => lines.map((x) => `　${x}`).join("\n");

export const planMessage = (plan: GrammarPlan): string => [
  `次のファイルを写します。\n${indented(plan.files.map((f) => f.path + (f.present ? "（同じものがあります）" : "")))}`,
  plan.lines === null ? "style.toml は変えません。" : `style.toml に次の行を足します。\n${indented(plan.lines.split("\n"))}`,
].join("\n\n");

export type AddGrammarDeps = {
  plan: (project: string, name: string) => Promise<GrammarPlan>;
  confirm: (title: string, message: string) => Promise<boolean>;
  apply: (project: string, name: string, revision: string) => Promise<void>;
  /** The project's files changed on disk. */
  changed: (project: string) => void;
  reload: () => Promise<void>;
  /** Checks the book again, after a press on a row of `source`. */
  recheck: (project: string, source: string) => Promise<void>;
  toast: (text: string) => void;
  failed: (text: string) => void;
};

/** Plans, asks, applies and checks again; a refusal says Rust's reason and changes nothing (I2). */
export const addGrammar = async (deps: AddGrammarDeps, project: string, name: string, source: string): Promise<void> => {
  try {
    const plan = await deps.plan(project, name);
    if (plan.lines === null && plan.files.every((f) => f.present)) {
      deps.toast(`${name} の文法は、すでに本にあります。検査しなおします`);
    } else {
      if (!(await deps.confirm(`${name} の文法を本に足しますか`, planMessage(plan)))) return;
      await deps.apply(project, name, plan.revision);
      deps.changed(project);
      await deps.reload();
      deps.toast(`${name} の文法を本に足しました`);
    }
  } catch (error) {
    return deps.failed(error instanceof Error ? error.message : String(error));
  }
  await deps.recheck(project, source);
};
