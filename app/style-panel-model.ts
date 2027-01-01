// The style panel's model (docs/adr/0254): the trial of an unsaved style.toml through
// `golem kinsoku --schema 2 --snapshot-stdin` and `golem build --snapshot-stdin --no-output`
// (Golem root ADR 0675, Golem root ADR 0674, Golem root ADR 0776), the same revision and files to both; what Golem answered,
// shown as it is (docs/adr/0254 I2); the chains of text frames and the next frame's
// candidates; and the styles at the caret of a .gm sheet. Aleph does not judge kinsoku itself.
import type { Out } from "./api.ts";
import { parseDiagnostics, type Diagnostic } from "./diag/parse.ts";
import type { Overflow } from "./frame-overflow.ts";
import { readRaw, readString, readStrings, tableNames, tomlString, type Op } from "./style-toml-patch.ts";

/** What the panel gives Golem: the revision of the edit and the unsaved texts by their paths in the project. */
export type Draft = { revision: number; files: Record<string, string> };

export type Side = "start-add" | "start-remove" | "end-add" | "end-remove";
export const SIDES: Side[] = ["start-add", "start-remove", "end-add", "end-remove"];
export type SetDelta = Record<Side, string[]>;
export type Choice = { kind: "inherit" } | { kind: "none" } | { kind: "named"; name: string };
type Composition = { strength: "strict" | "loose"; hanging: boolean };
export type Kinsoku =
  | (Composition & { schema: 1 })
  | (Composition & { schema: 2; revision: number | null; book: Choice; effective: SetDelta; sets: Record<string, SetDelta>; paragraphs: Record<string, { choice: Choice; effective: SetDelta }> });
/** A diagnostic golem kinsoku wrote on standard error: `path:line:col: error[CODE]: message`. */
export type StyleDiag = { code: string; line: number; message: string };
export type KinsokuAnswer =
  | { kind: "ok"; value: Kinsoku }
  | { kind: "unsupported"; reason: string }
  | { kind: "error"; diagnostics: StyleDiag[]; message: string };
export type TrialAnswer =
  | { kind: "ok"; code: number; revision: number | null; items: Diagnostic[]; overflows: Overflow[]; settingErrors: Diagnostic[] }
  | { kind: "unsupported"; reason: string }
  | { kind: "failed"; message: string };
/** Both answers of one revision. */
export type Result = { revision: number; kinsoku: KinsokuAnswer; trial: TrialAnswer };

// a Golem before root ADR 0674, root ADR 0675 and root ADR 0776 refuses the options (docs/adr/0189)
const UNKNOWN_OPTION = /(未知のオプションです|Invalid option)[^\n]*--(schema|snapshot-stdin|no-output)/;
export const KINSOKU_UNSUPPORTED =
  "error[A03240]: この Golem の golem kinsoku は --schema 2 と --snapshot-stdin に対応しないので、禁則の集合を試せません。設定の「Golem・shem・ktav・Sofel」で、Golem root ADR 0675 を含む Golem を選んでください";
export const TRIAL_UNSUPPORTED =
  "error[A03241]: この Golem の golem build は、--snapshot-stdin と --no-output を使う試し組みに対応しないので、保存前の設定で試し組みできません。設定の「Golem・shem・ktav・Sofel」で、Golem root ADR 0674、0675、0776 を含む Golem を選んでください";
const SCHEMA1_SETS =
  "error[A03242]: この Golem の golem kinsoku は --schema 2 に対応しないので、集合ごとの追加と解除を編集できません。設定の「Golem・shem・ktav・Sofel」で、Golem root ADR 0675 を含む Golem を選んでください";

export const KINSOKU_ARGS = (project: string): string[] => ["kinsoku", "--schema", "2", "--snapshot-stdin", project];
export const TRIAL_ARGS: string[] = ["build", "--target", "pdf", "--profile", "dev", "--format", "json", "--snapshot-stdin", "--no-output"];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const deltaOf = (v: unknown): SetDelta => {
  const o = isObject(v) ? v : {};
  return { "start-add": strings(o["start-add"]), "start-remove": strings(o["start-remove"]), "end-add": strings(o["end-add"]), "end-remove": strings(o["end-remove"]) };
};
const choiceOf = (v: unknown): Choice =>
  isObject(v) && v.kind === "none" ? { kind: "none" } : isObject(v) && v.kind === "named" && typeof v.name === "string" ? { kind: "named", name: v.name } : { kind: "inherit" };

const styleDiags = (stderr: string): StyleDiag[] =>
  stderr.split("\n").flatMap((l) => {
    const m = /^.*:(\d+):\d+: (?:error|warning|notice)\[(G\d+)\]: (.*)$/.exec(l);
    return m ? [{ code: m[2], line: Number(m[1]), message: m[3] }] : [];
  });

/** golem kinsoku's answer: schema 1 or 2, a Golem without the options, or an error of style.toml. */
export const readKinsoku = (out: Out): KinsokuAnswer => {
  if (out.code === 2 && UNKNOWN_OPTION.test(out.stderr)) return { kind: "unsupported", reason: KINSOKU_UNSUPPORTED };
  const failed = (message: string): KinsokuAnswer => ({ kind: "error", diagnostics: styleDiags(out.stderr), message });
  if (out.code !== 0) return failed(out.stderr.trim() || `error[A03243]: Golem が理由を出さずに終わったため、禁則の集合を試せませんでした（golem kinsoku、終了コード ${out.code}）。設定を変えると、もう一度試します`);
  try {
    const j: unknown = JSON.parse(out.stdout);
    const c = isObject(j) && isObject(j.composition) ? j.composition : null;
    if (!isObject(j) || !c || (c.kinsoku !== "strict" && c.kinsoku !== "loose")) return failed("error[A03244]: golem kinsoku の答えの形が違うため、禁則の集合を試せませんでした。設定の「Golem・shem・ktav・Sofel」で Golem の版を確かめてください");
    const base: Composition = { strength: c.kinsoku, hanging: c.hangingPunctuation === true };
    if (j.schema !== 2) return { kind: "ok", value: { ...base, schema: 1 } };
    const paragraphs = isObject(j.paragraphs) ? j.paragraphs : {};
    return {
      kind: "ok",
      value: {
        ...base,
        schema: 2,
        revision: Number.isSafeInteger(j.revision) ? (j.revision as number) : null,
        book: choiceOf(c.kinsokuSet),
        effective: deltaOf(c.effective),
        sets: Object.fromEntries(Object.entries(isObject(j.sets) ? j.sets : {}).map(([k, v]) => [k, deltaOf(v)])),
        paragraphs: Object.fromEntries(Object.entries(paragraphs).map(([k, v]) => [k, { choice: choiceOf(isObject(v) ? v.choice : null), effective: deltaOf(isObject(v) ? v.effective : null) }])),
      },
    };
  } catch {
    return failed("error[A03244]: golem kinsoku の答えの形が違うため、禁則の集合を試せませんでした。設定の「Golem・shem・ktav・Sofel」で Golem の版を確かめてください");
  }
};

/** The revision the trial's diagnostics carry: the one they share, null when none has it, -1 when they disagree. */
const factRevision = (stderr: string): number | null => {
  try {
    const v: unknown = JSON.parse(stderr.trim());
    const rs = new Set((Array.isArray(v) ? v : []).flatMap((d) => (isObject(d) && isObject(d.facts) && Number.isSafeInteger(d.facts.revision) ? [d.facts.revision as number] : [])));
    return rs.size === 0 ? null : rs.size === 1 ? [...rs][0] : -1;
  } catch {
    return null;
  }
};

/** The trial build's answer: its diagnostics and G07139's frames, a Golem without the option, or a build that wrote no diagnostics. */
export const readTrial = (out: Out, root = ""): TrialAnswer => {
  if (out.code === 2 && UNKNOWN_OPTION.test(out.stderr)) return { kind: "unsupported", reason: TRIAL_UNSUPPORTED };
  const r = parseDiagnostics(out.stderr, root);
  if (r.raw !== null) return { kind: "failed", message: r.raw || `error[A03245]: Golem が理由を出さずに終わったため、試し組みできませんでした（golem build、終了コード ${out.code}）。設定を変えると、もう一度試します` };
  return {
    kind: "ok",
    code: out.code,
    revision: factRevision(out.stderr),
    items: r.items,
    overflows: r.items.flatMap((d) => (d.overflow ? [d.overflow] : [])),
    settingErrors: r.items.filter((d) => d.severity === "error" && d.span?.file === "style.toml"),
  };
};

/** Whether both answers are of the revision shown now (docs/adr/0254: an old answer is not shown). */
export const showable = (r: Result, current: number): boolean => {
  if (r.revision !== current) return false;
  const k = r.kinsoku.kind === "ok" && r.kinsoku.value.schema === 2 ? r.kinsoku.value.revision : null;
  const t = r.trial.kind === "ok" ? r.trial.revision : null;
  return (k === null || k === current) && (t === null || t === current);
};

const reasonOf = (line: number, d: { message: string; code: string }) => `${line} 行：${d.message}（${d.code}）`;
/** Why an answer keeps the changes from being applied, each reason once; empty when it does not (docs/adr/0346). */
export const blockReasons = ({ kinsoku: k, trial: t }: Result): string[] => [
  ...new Set([
    ...(t.kind === "unsupported" ? [t.reason] : t.kind === "failed" ? [t.message] : t.settingErrors.map((d) => reasonOf(d.span!.line, d))),
    ...(k.kind === "unsupported" ? [k.reason] : k.kind === "ok" ? [] : k.diagnostics.length ? k.diagnostics.map((d) => reasonOf(d.line, d)) : [k.message]),
  ]),
];

/** Whether the panel's changes may be applied: both answers of this revision, without an error of the settings. */
export const settles = (r: Result, current: number): boolean =>
  showable(r, current) && blockReasons(r).length === 0;

/** Runs both commands on the same revision and files; a Golem without schema 2 is asked for schema 1 instead. */
export const runTrial = async (run: (args: string[], input: string | null) => Promise<Out>, project: string, draft: Draft): Promise<Result> => {
  const input = JSON.stringify({ revision: draft.revision, files: draft.files });
  const fail = (e: unknown): Out => ({ code: -1, stdout: "", stderr: String(e) });
  const [k, t] = await Promise.all([run(KINSOKU_ARGS(project), input).catch(fail), run(TRIAL_ARGS, input).catch(fail)]);
  const first = readKinsoku(k);
  const kinsoku = first.kind === "unsupported" ? readKinsoku(await run(["kinsoku", project], null).catch(fail)) : first;
  return { revision: draft.revision, kinsoku, trial: readTrial(t, project) };
};

// ---- the kinsoku of a scope ----

export type Scope = { kind: "book" } | { kind: "paragraph"; name: string } | { kind: "character"; name: string } | { kind: "frame"; name: string };
export type Item = { text: string; codes: string };
export type KinsokuView = {
  strength: "strict" | "loose" | null;
  hanging: boolean | null;
  choice: Choice | null;
  /** Where an unchosen set comes from. */
  inheritedFrom: string | null;
  effective: Record<Side, Item[]>;
  /** Why the sets cannot be edited, or null. */
  setsDisabled: string | null;
  conflicts: { side: "start" | "end"; text: string; codes: string; line: number }[];
};

export const codes = (s: string): string => [...s].map((c) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`).join(" ");
const items = (d: SetDelta): Record<Side, Item[]> =>
  Object.fromEntries(SIDES.map((s) => [s, d[s].map((text) => ({ text, codes: codes(text) }))])) as Record<Side, Item[]>;
const NONE: SetDelta = { "start-add": [], "start-remove": [], "end-add": [], "end-remove": [] };
const bookSource = (c: Choice) => (c.kind === "named" ? `本全体の集合 ${c.name}` : "本全体（集合なし）");

/** What Golem resolved for a scope, as Golem answered it (docs/adr/0254 I2). */
export const kinsokuView = (a: KinsokuAnswer, scope: Scope): KinsokuView => {
  const empty: KinsokuView = { strength: null, hanging: null, choice: null, inheritedFrom: null, effective: items(NONE), setsDisabled: null, conflicts: [] };
  if (a.kind === "unsupported") return { ...empty, setsDisabled: a.reason };
  if (a.kind === "error")
    return {
      ...empty,
      conflicts: a.diagnostics.filter((d) => d.code === "G03396").map((d) => {
        const text = d.message.slice(d.message.lastIndexOf(": ") + 2);
        return { side: d.message.startsWith("start") ? "start" : "end", text, codes: codes(text), line: d.line };
      }),
    };
  const v = a.value;
  const base = { ...empty, strength: v.strength, hanging: v.hanging };
  if (v.schema === 1) return { ...base, setsDisabled: SCHEMA1_SETS };
  if (scope.kind === "paragraph") {
    const p = v.paragraphs[scope.name] ?? { choice: { kind: "inherit" } as Choice, effective: v.effective };
    return { ...base, choice: p.choice, inheritedFrom: p.choice.kind === "inherit" ? bookSource(v.book) : null, effective: items(p.effective) };
  }
  return { ...base, choice: v.book, inheritedFrom: v.book.kind === "inherit" ? "既定（kinsoku の強さだけ）" : null, effective: items(v.effective) };
};

/** The changes that choose a scope's set: inherit removes the key. */
export const choiceOps = (scope: Scope, choice: Choice): Op[] => {
  const table = scope.kind === "paragraph" ? ["paragraph-styles", scope.name] : ["composition"];
  return choice.kind === "inherit"
    ? [{ kind: "remove", table, key: "kinsoku-set" }]
    : [{ kind: "set", table, key: "kinsoku-set", value: tomlString(choice.kind === "none" ? "none" : choice.name) }];
};

// ---- size, line pitch and tracking ----

export type KeyRow = { key: string; label: string; specified: string | null; from: { style: string; value: string } | null };
const KEYS: Record<Scope["kind"], [string, string][]> = {
  book: [["font-size", "文字サイズ"], ["line-pitch", "行送り"]],
  paragraph: [["size", "文字サイズ"], ["line-pitch", "行送り"], ["tracking", "トラッキング"]],
  character: [["size", "文字サイズ"], ["tracking", "トラッキング"]],
  frame: [],
};
const groupOf = (scope: Scope) => (scope.kind === "character" ? "character-styles" : "paragraph-styles");

/** The table a scope's keys are written in. */
export const tableOf = (scope: Scope): string[] =>
  scope.kind === "book" ? ["page", "grid"] : scope.kind === "frame" ? ["frames", scope.name] : [groupOf(scope), scope.name];

/** A scope's keys: the value written in its own table, and else the nearest style of its based-on chain that writes one. */
export const keyRows = (text: string, scope: Scope): KeyRow[] =>
  KEYS[scope.kind].map(([key, label]) => {
    const specified = readRaw(text, tableOf(scope), key);
    if (specified !== null || scope.kind === "book" || scope.kind === "frame") return { key, label, specified, from: null };
    const group = groupOf(scope);
    const seen = new Set([scope.name]);
    let name: string | null = readString(text, [group, scope.name], "based-on") ?? (group === "paragraph-styles" && scope.name !== "body" ? "body" : null);
    while (name !== null && !seen.has(name)) {
      seen.add(name);
      const value = readRaw(text, [group, name], key);
      if (value !== null) return { key, label, specified, from: { style: name, value } };
      name = readString(text, [group, name], "based-on") ?? (group === "paragraph-styles" && name !== "body" ? "body" : null);
    }
    return { key, label, specified, from: null };
  });

// ---- text frames ----

export type Link = { next: string; offset: number };
export type FrameGraph = { frames: { name: string; image: boolean }[]; links: Map<string, Link>; placed: Set<string> };

/** The frames, their links and the frames master pages place, as style.toml writes them. */
export const frameGraph = (text: string): FrameGraph => {
  const frames = tableNames(text, "frames").map((name) => ({ name, image: readRaw(text, ["frames", name], "image") !== null }));
  const links = new Map<string, Link>();
  for (const origin of tableNames(text, "frame-links")) {
    const next = readString(text, ["frame-links", origin], "next");
    if (next !== null) links.set(origin, { next, offset: Number(readRaw(text, ["frame-links", origin], "page-offset") ?? 0) });
  }
  const placed = new Set(tableNames(text, "masters").flatMap((m) => [...(readStrings(text, ["masters", m], "frames") ?? []), ...[readString(text, ["masters", m], "body-frame")].filter((x): x is string => x !== null)]));
  return { frames, links, placed };
};

/** The whole chain from a frame, each with its page difference from the one before; cycle when it comes back. */
export const chainOf = (g: FrameGraph, origin: string): { frames: { name: string; offset: number }[]; cycle: boolean } => {
  const frames = [{ name: origin, offset: 0 }];
  for (let link = g.links.get(origin); link; link = g.links.get(link.next)) {
    if (frames.some((f) => f.name === link!.next)) return { frames, cycle: true };
    frames.push({ name: link.next, offset: link.offset });
  }
  return { frames, cycle: false };
};

/** The frames that may follow a frame: not itself, not an image frame or one a master page places, not one another frame flows into, and not one whose chain comes back. */
export const candidates = (g: FrameGraph, origin: string): { name: string }[] => {
  const without: FrameGraph = { ...g, links: new Map([...g.links].filter(([o]) => o !== origin)) };
  return g.frames
    .filter((f) => f.name !== origin && !f.image && !g.placed.has(f.name))
    .filter((f) => ![...g.links].some(([o, l]) => o !== origin && l.next === f.name))
    .filter((f) => !chainOf(without, f.name).frames.some((x) => x.name === origin))
    .map((f) => ({ name: f.name }));
};

/** The changes that set a frame's next (null: no next) and its page difference. */
export const linkOps = (origin: string, next: string | null, offset: 0 | 1): Op[] => {
  const table = ["frame-links", origin];
  if (next === null) return [{ kind: "drop", table }];
  return [
    { kind: "set", table, key: "next", value: tomlString(next) },
    offset === 1 ? { kind: "set", table, key: "page-offset", value: "1" } : { kind: "remove", table, key: "page-offset" },
  ];
};

// ---- the caret of a .gm sheet ----

export type StyleAt = { paragraph: string; character: string | null; frame: string | null; overrides: string[]; line: number | null };

/** The paragraph style (@style), the character style ([style …]) and the frame (@frame) at an offset of a .gm text, with the @style line's own keys. */
export const styleAt = (text: string, offset: number): StyleAt => {
  const lines = text.split("\n");
  const at = text.slice(0, offset).split("\n").length - 1;
  const caretLine = lines[at] ?? "";
  const before = caretLine.slice(0, offset - (text.lastIndexOf("\n", offset - 1) + 1));
  const open: (string | null)[] = [];
  for (let i = 0; i < before.length; i++) {
    if (before[i] === "[") open.push(/^\[style ([a-z][a-z0-9-]*)/.exec(before.slice(i))?.[1] ?? null);
    else if (before[i] === "]") open.pop();
  }
  const character = [...open].reverse().find((x): x is string => x !== null) ?? null;
  const blank = (l: string) => l.trim() === "";
  const indent = (l: string) => l.length - l.trimStart().length;
  let head: number | null = null;
  if (!blank(caretLine)) {
    if (indent(caretLine) > 0) {
      for (let j = at - 1; j >= 0; j--) if (!blank(lines[j]) && indent(lines[j]) < indent(caretLine)) { head = j; break; }
    } else {
      let j = at;
      while (j > 0 && !blank(lines[j - 1])) j--;
      head = j;
    }
  }
  const m = head === null ? null : /^@(style|frame)\s+([a-z][a-z0-9-]*)(.*)$/.exec(lines[head].trim());
  if (m?.[1] === "frame") return { paragraph: "body", character, frame: m[2], overrides: [], line: null };
  if (m?.[1] === "style") return { paragraph: m[2], character, frame: null, overrides: m[3].trim().split(/\s+/).filter(Boolean), line: head! + 1 };
  return { paragraph: "body", character, frame: null, overrides: [], line: null };
};
