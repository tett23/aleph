// Keeping a sheet's text the same in the main window and in a sheet window (docs/adr/0196 変更と版, 変更を合わせる).
// The main window owns the text and applies changes in the order it accepts them; the sheet window shifts
// its own changes past the ones accepted first and sends them again, so that no input is lost.
// No DOM and no Tauri here.
import { compareLines } from "./diff.ts";

/** One replacement of the range [from, to) of the text before the change. */
export type Edit = { from: number; to: number; insert: string };
/** A change: replacements in order, not overlapping, all against the text before the change. */
export type Change = Edit[];

/** The text after a change. */
export const applyChange = (text: string, change: Change): string => {
  let out = "";
  let at = 0;
  for (const e of change) {
    out += text.slice(at, e.from) + e.insert;
    at = e.to;
  }
  return out + text.slice(at);
};

/** How much a change makes the text longer (or shorter, below zero). */
export const lengthDelta = (change: Change) => change.reduce((n, e) => n + e.insert.length - (e.to - e.from), 0);

/** The offset where each line of `text` begins, and one past the end. */
const lineStarts = (text: string): number[] => {
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return starts;
};

/**
 * The change that turns `before` into `after`: the lines that differ (by the comparison of compareLines),
 * each run made one replacement without the characters its two sides share at the head and the tail.
 */
export const makeChange = (before: string, after: string): Change => {
  if (before === after) return [];
  const b = lineStarts(before);
  const a = lineStarts(after);
  // a run of lines as a range of characters, its line breaks included; the last line has none
  const span = (starts: number[], text: string, line: number, count: number) => {
    const from = line < starts.length ? starts[line] : text.length;
    const end = line + count < starts.length ? starts[line + count] : text.length;
    return { from: Math.min(from, text.length), to: end };
  };
  const edits: Change = [];
  for (const run of compareLines(before, after).runs) {
    const x = span(b, before, run.beforeStart, run.before.length);
    const y = span(a, after, run.afterStart, run.after.length);
    let from = x.from;
    let to = x.to;
    let insFrom = y.from;
    let insTo = y.to;
    while (from < to && insFrom < insTo && before[from] === after[insFrom]) (from++, insFrom++);
    while (from < to && insFrom < insTo && before[to - 1] === after[insTo - 1]) (to--, insTo--);
    if (from === to && insFrom === insTo) continue;
    edits.push({ from, to, insert: after.slice(insFrom, insTo) });
  }
  const merged = mergeEdits(edits);
  // the comparison works by lines; when its pieces do not give `after` (a text whose lines it reads
  // differently, such as one break at the end), one replacement of the part that differs is used
  if (applyChange(before, merged) === after) return merged;
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  return [{ from: head, to: before.length - tail, insert: after.slice(head, after.length - tail) }];
};

/** Replacements sorted, with touching ones joined. */
const mergeEdits = (edits: Change): Change => {
  const sorted = [...edits].sort((x, y) => x.from - y.from || x.to - y.to);
  const out: Change = [];
  for (const e of sorted) {
    const last = out[out.length - 1];
    if (last && e.from <= last.to) out[out.length - 1] = { from: last.from, to: Math.max(last.to, e.to), insert: last.insert + e.insert };
    else out.push(e);
  }
  return out;
};

// ---- shifting a change past another (operational transformation) ----

type Op = { k: "keep"; n: number } | { k: "del"; n: number } | { k: "ins"; s: string };

const opsOf = (change: Change, length: number): Op[] => {
  const ops: Op[] = [];
  let at = 0;
  for (const e of change) {
    if (e.from > at) ops.push({ k: "keep", n: e.from - at });
    if (e.to > e.from) ops.push({ k: "del", n: e.to - e.from });
    if (e.insert) ops.push({ k: "ins", s: e.insert });
    at = e.to;
  }
  if (length > at) ops.push({ k: "keep", n: length - at });
  return ops;
};

const changeOf = (ops: Op[]): Change => {
  const out: Change = [];
  let at = 0;
  const add = (from: number, to: number, insert: string) => {
    const last = out[out.length - 1];
    if (last && last.to === from) out[out.length - 1] = { from: last.from, to, insert: last.insert + insert };
    else out.push({ from, to, insert });
  };
  for (const op of ops) {
    if (op.k === "keep") at += op.n;
    else if (op.k === "del") (add(at, at + op.n, ""), (at += op.n));
    else add(at, at, op.s);
  }
  return out.filter((e) => e.from !== e.to || e.insert);
};

/**
 * Two changes of the same text (of `length` characters) shifted past each other: `first` is the one accepted
 * first. Returns `first` to apply after `later`, and `later` to apply after `first`; either order gives the
 * same text (docs/adr/0196 変更を合わせる):
 * - positions after `first`'s change move by the characters it added or removed;
 * - at the same position, `first`'s inserted text comes before `later`'s;
 * - what `first` already removed, `later` does not remove again;
 * - what `first` inserted inside a range `later` removes stays.
 */
export const transform = (first: Change, later: Change, length: number): [Change, Change] => {
  const a = opsOf(first, length);
  const b = opsOf(later, length);
  const a2: Op[] = [];
  const b2: Op[] = [];
  let i = 0;
  let j = 0;
  let x: Op | undefined = a[0];
  let y: Op | undefined = b[0];
  const nextA = () => (x = a[++i]);
  const nextB = () => (y = b[++j]);
  while (x || y) {
    if (x?.k === "ins") {
      a2.push(x);
      b2.push({ k: "keep", n: x.s.length });
      nextA();
      continue;
    }
    if (y?.k === "ins") {
      a2.push({ k: "keep", n: y.s.length });
      b2.push(y);
      nextB();
      continue;
    }
    if (!x || !y) throw new RangeError("changes of texts of different lengths");
    const n = Math.min(x.n, y.n);
    if (x.k === "keep" && y.k === "keep") (a2.push({ k: "keep", n }), b2.push({ k: "keep", n }));
    else if (x.k === "del" && y.k === "keep") a2.push({ k: "del", n });
    else if (x.k === "keep" && y.k === "del") b2.push({ k: "del", n });
    // both removed it: neither removes it again
    x = x.n === n ? nextA() : { ...x, n: x.n - n };
    y = y.n === n ? nextB() : { ...y, n: y.n - n };
  }
  return [changeOf(a2), changeOf(b2)];
};

/** `later` shifted past each of `firsts` in turn, starting from a text of `length` characters. */
export const shiftPast = (firsts: { change: Change; length: number }[], later: Change): Change =>
  firsts.reduce((c, f) => transform(f.change, c, f.length)[1], later);

/** A position (a caret, an end of the selection) moved by a change; text inserted at it goes before it. */
export const mapPosition = (change: Change, pos: number): number => {
  let delta = 0;
  for (const e of change) {
    if (e.from > pos) break;
    if (e.to > pos) return e.from + delta + e.insert.length;
    delta += e.insert.length - (e.to - e.from);
  }
  return pos + delta;
};

// ---- the messages ----

/** From the main window to a sheet window: a change with its version, accepted from the window (ack) or from elsewhere; or a refusal. */
export type ToSheet =
  | { kind: "change"; version: number; ack: true }
  | { kind: "change"; version: number; ack: false; change: Change }
  | { kind: "reject"; version: number };

/** From a sheet window: its pending changes, against the version it confirmed. */
export type Batch = { base: number; changes: Change[] };

// ---- the main window's side ----

/** A sheet moved to a window, as the main window keeps it: its text, its version, and the changes reads are waiting on. */
export type MainSync = {
  text: string;
  version: number;
  /** The changes applied after the oldest read still waiting, with the length of the text each applied to. */
  log: { version: number; change: Change; length: number }[];
  /** The reads waiting (a dialog's answer), by id: the version they read. */
  reads: Map<number, { version: number; text: string }>;
  nextRead: number;
};

export const mainSync = (text: string): MainSync => ({ text, version: 0, log: [], reads: new Map(), nextRead: 1 });

const record = (m: MainSync, change: Change): MainSync => {
  const version = m.version + 1;
  const log = m.reads.size ? [...m.log, { version, change, length: m.text.length }] : m.log;
  return { ...m, text: applyChange(m.text, change), version, log };
};

/** A batch from the sheet window: applied in order when it is against the current version; else refused. */
export const mainReceive = (m: MainSync, batch: Batch): { sync: MainSync; out: ToSheet[] } => {
  if (batch.base !== m.version) return { sync: m, out: [{ kind: "reject", version: m.version }] };
  let sync = m;
  const out: ToSheet[] = [];
  for (const change of batch.changes) {
    sync = record(sync, change);
    out.push({ kind: "change", version: sync.version, ack: true });
  }
  return { sync, out };
};

/** The text changed in the main window (outside, a save, a replace, the LSP): a change from elsewhere. */
export const mainLocal = (m: MainSync, text: string): { sync: MainSync; out: ToSheet[] } => {
  if (text === m.text) return { sync: m, out: [] };
  const change = makeChange(m.text, text);
  const sync = record(m, change);
  return { sync, out: [{ kind: "change", version: sync.version, ack: false, change }] };
};

/** A read of the text by a step that waits (the dialog of a change outside): its id, the version and the text. */
export const mainBeginRead = (m: MainSync): { sync: MainSync; id: number } => {
  const id = m.nextRead;
  return { sync: { ...m, reads: new Map(m.reads).set(id, { version: m.version, text: m.text }), nextRead: id + 1 }, id };
};

/**
 * The text to put in after a waiting step answered: the change from what it read to its answer, shifted
 * past the changes accepted after the read (docs/adr/0196 変更を合わせる). The read ends; the log keeps
 * only what the other reads still need.
 */
export const mainFinishRead = (m: MainSync, id: number, answer: string): { sync: MainSync; text: string } => {
  const read = m.reads.get(id);
  const reads = new Map(m.reads);
  reads.delete(id);
  const oldest = Math.min(...[...reads.values()].map((r) => r.version));
  const log = reads.size ? m.log.filter((e) => e.version > oldest) : [];
  if (!read) return { sync: { ...m, reads, log }, text: answer };
  const later = m.log.filter((e) => e.version > read.version);
  const change = shiftPast(later, makeChange(read.text, answer));
  return { sync: { ...m, reads, log }, text: applyChange(m.text, change) };
};

/** The sheet registered again or sent anew: its version back to 0, the reads dropped. */
export const mainReset = (text: string): MainSync => mainSync(text);

// ---- the sheet window's side ----

export type SheetSync = {
  /** The text shown: the confirmed text with the pending changes applied. */
  text: string;
  /** The text of the confirmed version. */
  confirmed: string;
  /** The version last received from the main window. */
  version: number;
  /** Changes applied here and not yet accepted, in the order made; each against the text after the ones before. */
  pending: Change[];
  /** How many of the pending changes were sent and await their answer. */
  sending: number;
  /** A refusal of a batch: the version the main window had; sent again once the version catches up. */
  refused: number | null;
  /** Changes received ahead of a missing version, by version. */
  held: Map<number, ToSheet & { kind: "change" }>;
  /** Registering again: input is kept but not sent until the main window answers. */
  registering: boolean;
};

export const sheetSync = (text: string, version = 0): SheetSync => ({
  text, confirmed: text, version, pending: [], sending: 0, refused: null, held: new Map(), registering: false,
});

/** Sends the pending changes when nothing is on its way and no refusal waits for the version. */
const flush = (s: SheetSync): { sync: SheetSync; send: Batch | null } => {
  if (s.sending || s.registering || !s.pending.length || (s.refused !== null && s.version < s.refused)) return { sync: s, send: null };
  return { sync: { ...s, sending: s.pending.length, refused: null }, send: { base: s.version, changes: s.pending } };
};

/** An input in the sheet window: applied here, added to the pending changes, and sent when it can be. */
export const sheetInput = (s: SheetSync, change: Change): { sync: SheetSync; send: Batch | null } => {
  if (!change.length) return { sync: s, send: null };
  return flush({ ...s, text: applyChange(s.text, change), pending: [...s.pending, change] });
};

/**
 * A message from the main window. Changes are taken in the order of their versions; a missing version is
 * waited for. Returns the changes from elsewhere as shifted for the text shown here (to apply to the editor).
 */
export const sheetReceive = (s0: SheetSync, msg: ToSheet): { sync: SheetSync; send: Batch | null; applied: Change[] } => {
  if (msg.kind === "reject") return { ...flush({ ...s0, sending: 0, refused: msg.version }), applied: [] };
  if (msg.version <= s0.version) return { sync: s0, send: null, applied: [] };
  let s: SheetSync = { ...s0, held: new Map(s0.held).set(msg.version, msg) };
  const applied: Change[] = [];
  for (let m = s.held.get(s.version + 1); m; m = s.held.get(s.version + 1)) {
    s.held.delete(m.version);
    if (m.ack) {
      const [first, ...rest] = s.pending;
      s = { ...s, confirmed: applyChange(s.confirmed, first ?? []), pending: rest, sending: Math.max(0, s.sending - 1), version: m.version };
      continue;
    }
    // the change from elsewhere goes past each pending change, and each pending change past it
    let remote = m.change;
    let length = s.confirmed.length;
    const pending = s.pending.map((p) => {
      const [r2, p2] = transform(remote, p, length);
      length += lengthDelta(p);
      remote = r2;
      return p2;
    });
    applied.push(remote);
    s = { ...s, confirmed: applyChange(s.confirmed, m.change), text: applyChange(s.text, remote), pending, version: m.version };
  }
  return { ...flush(s), applied };
};

/**
 * Registering again (with a reloaded main window, or answering before it closes): the text shown is sent whole,
 * the version starts again from 0, and nothing is pending. Input meanwhile is kept but not sent.
 */
export const sheetRegister = (s: SheetSync): SheetSync => ({ ...s, confirmed: s.text, version: 0, pending: [], sending: 0, refused: null, held: new Map(), registering: true });

/** The main window took the registration: what was typed meanwhile is sent. */
export const sheetRegistered = (s: SheetSync): { sync: SheetSync; send: Batch | null } => flush({ ...s, registering: false });

/** Whether every change made here was accepted. */
export const settled = (s: SheetSync) => !s.pending.length && !s.registering;
