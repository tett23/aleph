// Redline ticket IDs, event creation, topological replay, merge, and quarantine (docs/adr/0246).
import { canonicalJson, sha256TextHexSync } from "./jcs.ts";
import type {
  Anchor,
  EventType,
  Person,
  QuarantinedTicket,
  RedlineEvent,
  RedlineKind,
  RedlineTicket,
  Reply,
  TicketState,
} from "./types.ts";

const VALID_TYPES = new Set<EventType>([
  "create",
  "revise",
  "respond",
  "assign",
  "apply",
  "resolve",
  "reject",
  "reopen",
  "shift",
  "confirm",
  "merge",
]);

/** Generates a `rl-<lowercase UUIDv7>` identifier at ticket creation time. */
export const newRedlineId = (nowMs = Date.now()): string => {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const ts = BigInt(Math.max(0, Math.floor(nowMs)));
  bytes[0] = Number((ts >> 40n) & 0xffn);
  bytes[1] = Number((ts >> 32n) & 0xffn);
  bytes[2] = Number((ts >> 24n) & 0xffn);
  bytes[3] = Number((ts >> 16n) & 0xffn);
  bytes[4] = Number((ts >> 8n) & 0xffn);
  bytes[5] = Number(ts & 0xffn);
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `rl-${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

/** Computes context fingerprint: SHA-256 of RFC 8785 `[prefix, exact, suffix]`. */
export const computeFingerprint = (prefix: string, exact: string, suffix: string): string =>
  sha256TextHexSync(canonicalJson([prefix, exact, suffix]));

/** Computes event ID: SHA-256 of RFC 8785 event object excluding `id`. */
export const computeEventId = (eventWithoutId: Omit<RedlineEvent, "id">): string =>
  sha256TextHexSync(canonicalJson(eventWithoutId));

export const createEvent = (
  redline_id: string,
  actor: Person,
  at: string,
  parents: string[],
  type: EventType,
  change: Record<string, unknown>,
): RedlineEvent => {
  const sortedParents = type === "merge" ? [...new Set(parents)].sort() : [...parents];
  const body: Omit<RedlineEvent, "id"> = {
    redline_id,
    type,
    actor,
    at,
    parents: sortedParents,
    change,
  };
  return { id: computeEventId(body), ...body };
};

export const createTicket = (opts: {
  redlineId?: string;
  target_file: string;
  anchor: Anchor;
  author: Person;
  created_at: string;
  kind: RedlineKind;
  intent: string;
  assignee: string | null;
  suggestion_text?: string | null;
}): RedlineTicket => {
  const redline_id = opts.redlineId ?? newRedlineId();
  const initialState: TicketState = {
    target_file: opts.target_file,
    anchor: opts.anchor,
    author: opts.author,
    created_at: opts.created_at,
    kind: opts.kind,
    intent: opts.intent,
    assignee: opts.assignee,
    status: "open",
    thread: [],
    ...(opts.suggestion_text !== undefined ? { suggestion_text: opts.suggestion_text } : {}),
  };
  const ev = createEvent(redline_id, opts.author, opts.created_at, [], "create", initialState as unknown as Record<string, unknown>);
  return {
    version: 1,
    redline_id,
    ...initialState,
    events: [ev],
  };
};

const cloneState = (s: TicketState): TicketState => structuredClone(s);

const isSortedUnique = (arr: string[]): boolean => {
  for (let i = 1; i < arr.length; i++) {
    if (arr[i - 1] >= arr[i]) return false;
  }
  return true;
};

export const mergeEventLists = (a: readonly RedlineEvent[], b: readonly RedlineEvent[]): RedlineEvent[] => {
  const byId = new Map<string, RedlineEvent>();
  for (const ev of a) byId.set(ev.id, ev);
  for (const ev of b) if (!byId.has(ev.id)) byId.set(ev.id, ev);
  return [...byId.values()];
};

export type ReplayResult =
  | { ok: true; state: TicketState; order: RedlineEvent[]; heads: string[]; conflicted: boolean }
  | { ok: false; reason: string };

const applySingleEvent = (state: TicketState | null, ev: RedlineEvent): TicketState | null => {
  const c = ev.change;
  switch (ev.type) {
    case "create":
      return cloneState(c as unknown as TicketState);
    case "revise":
      if (!state) return null;
      return { ...state, suggestion_text: String(c.suggestion_text ?? "") };
    case "respond":
      if (!state) return null;
      return { ...state, thread: [...state.thread, c.reply as Reply] };
    case "assign":
      if (!state) return null;
      return { ...state, assignee: (c.assignee as string | null) ?? null };
    case "apply":
      if (!state) return null;
      return { ...state, status: "accepted", anchor: cloneState({ ...state, anchor: c.new as Anchor }).anchor };
    case "resolve":
      if (!state) return null;
      return { ...state, status: "accepted" };
    case "reject":
      if (!state) return null;
      return { ...state, status: "rejected" };
    case "reopen":
      if (!state) return null;
      return { ...state, status: "open", anchor: cloneState({ ...state, anchor: c.anchor as Anchor }).anchor };
    case "shift":
    case "confirm":
      if (!state) return null;
      return { ...state, anchor: cloneState({ ...state, anchor: c.anchor as Anchor }).anchor };
    case "merge":
      return cloneState((c.state ?? c) as unknown as TicketState);
  }
};

const touchedAspect = (ev: RedlineEvent): string[] => {
  switch (ev.type) {
    case "create":
    case "merge":
      return [];
    case "respond":
      return [];
    case "revise":
      return ["suggestion_text", "revise_or_apply"];
    case "assign":
      return ["assignee"];
    case "apply":
      return ["status", "anchor", "revise_or_apply"];
    case "resolve":
    case "reject":
      return ["status"];
    case "reopen":
      return ["status", "anchor"];
    case "shift":
    case "confirm":
      return ["anchor"];
  }
};

const ancestorsOf = (id: string, byId: Map<string, RedlineEvent>): Set<string> => {
  const seen = new Set<string>();
  const stack = [id];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (seen.has(cur)) continue;
    seen.add(cur);
    const ev = byId.get(cur);
    if (ev) for (const p of ev.parents) stack.push(p);
  }
  return seen;
};

/**
 * Replays redline events in topological order (parents first, tie-broken by event ID ascending).
 * Detects missing parents, cycles, hash mismatches, invalid parent counts, divergent creates, and conflicts.
 */
export const replayEvents = (redlineId: string, events: readonly RedlineEvent[]): ReplayResult => {
  if (events.length === 0) return { ok: false, reason: "empty events" };

  const byId = new Map<string, RedlineEvent>();
  let createEventObj: RedlineEvent | null = null;

  for (const ev of events) {
    if (!ev || typeof ev !== "object" || typeof ev.id !== "string") {
      return { ok: false, reason: "invalid event object" };
    }
    if (ev.redline_id !== redlineId) {
      return { ok: false, reason: `event ${ev.id} redline_id mismatch` };
    }
    if (!VALID_TYPES.has(ev.type)) {
      return { ok: false, reason: `unknown event type: ${String(ev.type)}` };
    }
    const { id, ...withoutId } = ev;
    if (computeEventId(withoutId) !== id) {
      return { ok: false, reason: `event ${id} hash mismatch` };
    }
    const existing = byId.get(id);
    if (existing) {
      if (canonicalJson(existing) !== canonicalJson(ev)) {
        return { ok: false, reason: `duplicate event id ${id} with different content` };
      }
      continue;
    }
    if (ev.type === "create") {
      if (ev.parents.length !== 0) return { ok: false, reason: "create event must have 0 parents" };
      if (createEventObj && canonicalJson(createEventObj.change) !== canonicalJson(ev.change)) {
        return { ok: false, reason: "divergent create events for same redline_id" };
      }
      createEventObj = ev;
    } else if (ev.type === "merge") {
      if (ev.parents.length < 2 || !isSortedUnique(ev.parents)) {
        return { ok: false, reason: "merge event must have >=2 sorted unique parents" };
      }
    } else if (ev.parents.length !== 1) {
      return { ok: false, reason: `${ev.type} event must have 1 parent` };
    }
    byId.set(id, ev);
  }

  if (!createEventObj) return { ok: false, reason: "missing create event" };

  // Validate all parents exist and build adjacency
  const children = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  for (const id of byId.keys()) {
    children.set(id, []);
    inDegree.set(id, 0);
  }
  for (const ev of byId.values()) {
    for (const p of ev.parents) {
      if (!byId.has(p)) return { ok: false, reason: `missing parent ${p}` };
      children.get(p)!.push(ev.id);
      inDegree.set(ev.id, (inDegree.get(ev.id) ?? 0) + 1);
    }
  }

  // Kahn's topological sort with deterministic ID ascending order
  const ready = [...inDegree.entries()].filter(([, deg]) => deg === 0).map(([id]) => id).sort();
  const order: RedlineEvent[] = [];
  while (ready.length > 0) {
    const id = ready.shift()!;
    const ev = byId.get(id)!;
    order.push(ev);
    for (const ch of children.get(id)!) {
      const nextDeg = inDegree.get(ch)! - 1;
      inDegree.set(ch, nextDeg);
      if (nextDeg === 0) {
        ready.push(ch);
        ready.sort();
      }
    }
  }

  if (order.length !== byId.size) {
    return { ok: false, reason: "cycle detected in event graph" };
  }

  let state: TicketState | null = null;
  for (const ev of order) {
    state = applySingleEvent(state, ev);
    if (!state) return { ok: false, reason: `failed to apply event ${ev.id}` };
  }
  if (!state) return { ok: false, reason: "no events replayed" };

  const heads = [...children.entries()].filter(([, ch]) => ch.length === 0).map(([id]) => id).sort();
  let conflicted = false;

  if (heads.length > 1) {
    const ancByHead = heads.map((h) => ancestorsOf(h, byId));
    for (let i = 0; i < heads.length && !conflicted; i++) {
      for (let j = i + 1; j < heads.length && !conflicted; j++) {
        const onlyI = [...ancByHead[i]].filter((id) => !ancByHead[j].has(id)).map((id) => byId.get(id)!);
        const onlyJ = [...ancByHead[j]].filter((id) => !ancByHead[i].has(id)).map((id) => byId.get(id)!);
        const aspectsI = new Map<string, RedlineEvent[]>();
        for (const ev of onlyI) {
          for (const a of touchedAspect(ev)) {
            aspectsI.set(a, [...(aspectsI.get(a) ?? []), ev]);
          }
        }
        for (const evJ of onlyJ) {
          for (const a of touchedAspect(evJ)) {
            const listI = aspectsI.get(a);
            if (!listI) continue;
            for (const evI of listI) {
              if (evI.type !== evJ.type || canonicalJson(evI.change) !== canonicalJson(evJ.change)) {
                conflicted = true;
              }
            }
          }
        }
      }
    }
  }

  return { ok: true, state, order, heads, conflicted };
};

const hasConflictMarker = (raw: string): boolean =>
  /^(<{7}|={7}|>{7})(?: |$)/m.test(raw);

export type ParsedTicketResult =
  | { ok: true; ticket: RedlineTicket; conflicted: boolean; heads: string[] }
  | { ok: false; quarantined: QuarantinedTicket };

/** Parses and verifies a `.golem/redlines/<redline_id>.json` file, quarantining any invalid or tampered ticket. */
export const parseTicketJson = (filename: string, raw: string): ParsedTicketResult => {
  const quarantine = (reason: string, redline_id: string | null = null): ParsedTicketResult => ({
    ok: false,
    quarantined: { filename, redline_id, reason, raw },
  });

  if (hasConflictMarker(raw)) return quarantine("conflict markers present");

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw) as Record<string, unknown>;
  } catch (err) {
    return quarantine(`invalid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (!data || typeof data !== "object" || data.version !== 1) {
    return quarantine("unsupported or missing version");
  }
  if (typeof data.redline_id !== "string" || !data.redline_id.startsWith("rl-")) {
    return quarantine("invalid redline_id");
  }
  if (filename !== `${data.redline_id}.json`) {
    return quarantine(`filename ${filename} does not match redline_id ${data.redline_id}`, data.redline_id);
  }
  if (!Array.isArray(data.events)) {
    return quarantine("missing events array", data.redline_id);
  }

  const replayed = replayEvents(data.redline_id, data.events as RedlineEvent[]);
  if (!replayed.ok) {
    return quarantine(replayed.reason, data.redline_id);
  }

  const outerState: TicketState = {
    target_file: data.target_file as TicketState["target_file"],
    anchor: data.anchor as TicketState["anchor"],
    author: data.author as TicketState["author"],
    created_at: data.created_at as TicketState["created_at"],
    kind: data.kind as TicketState["kind"],
    intent: data.intent as TicketState["intent"],
    assignee: (data.assignee ?? null) as TicketState["assignee"],
    status: data.status as TicketState["status"],
    thread: data.thread as TicketState["thread"],
    ...(data.suggestion_text !== undefined ? { suggestion_text: data.suggestion_text as string | null } : {}),
  };

  if (canonicalJson(outerState) !== canonicalJson(replayed.state)) {
    return quarantine("outer fields do not match replayed events", data.redline_id);
  }

  return {
    ok: true,
    ticket: data as unknown as RedlineTicket,
    conflicted: replayed.conflicted,
    heads: replayed.heads,
  };
};
