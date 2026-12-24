// A sheet's goal, note, checked items and keywords, in .aleph/notes.json of its
// project (or of its workspace, outside projects), keyed by the path from that
// root (docs/adr/0012, keywords in docs/adr/0028). A sheet of a project inside
// another may have its record in the outer one's file instead (docs/adr/0355).

/** `shadows`: the record is kept though it is empty, since a record of an outer project would show without it (docs/adr/0355). */
export type SheetMeta = { goal?: number; note: string; done: string[]; keywords?: string[]; shadows?: true };
export type Meta = Record<string, SheetMeta>;

const empty = (m: SheetMeta) => !m.note && !m.done.length && !m.goal && !m.keywords?.length;

export const parseMeta = (text: string): Meta => {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {};
  }
  if (!raw || typeof raw !== "object") return {};
  const out: Meta = {};
  for (const [k, v] of Object.entries(raw as Record<string, Record<string, unknown>>)) {
    if (!v || typeof v !== "object") continue;
    // the prototype's first form had several notes
    const notes = Array.isArray(v.notes) ? (v.notes as { text?: string }[]).map((n) => n?.text ?? "").filter(Boolean).join("\n\n") : "";
    const m: SheetMeta = {
      note: typeof v.note === "string" ? v.note : notes,
      done: Array.isArray(v.done) ? v.done.filter((d): d is string => typeof d === "string") : [],
    };
    if (typeof v.goal === "number" && v.goal > 0) m.goal = v.goal;
    const kws = Array.isArray(v.keywords) ? v.keywords.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];
    if (kws.length) m.keywords = kws;
    if (!empty(m)) out[k] = m;
    // `{ "note": "", "done": [] }` is written only to hide an outer record
    else if (v.note === "" && Array.isArray(v.done) && Object.keys(v).length === 2) out[k] = { ...m, shadows: true };
  }
  return out;
};

export const writeMeta = (m: Meta): string =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(m)
        .filter(([, v]) => !empty(v) || v.shadows)
        .map(([k, v]) => {
          const { keywords, shadows: _, ...rest } = v;
          return [k, keywords?.length ? { ...rest, keywords } : rest];
        }),
    ),
    null,
    2,
  ) + "\n";

export const metaFor = (m: Meta, key: string): SheetMeta => m[key] ?? { note: "", done: [] };

export const renameKey = (m: Meta, from: string, to: string): Meta => {
  const entries = Object.entries(m);
  if (!entries.some(([key]) => key === from || key.startsWith(`${from}/`))) return m;
  return Object.fromEntries(entries.map(([key, value]) => [
    key === from ? to : key.startsWith(`${from}/`) ? to + key.slice(from.length) : key,
    value,
  ]));
};

/** The goal set by hand wins; else the plot's planned characters of the sheet. */
export const goalOf = (hand: number | undefined, planned: number | null): { goal: number | null; from: "hand" | "plot" | null } =>
  hand ? { goal: hand, from: "hand" } : planned ? { goal: planned, from: "plot" } : { goal: null, from: null };
