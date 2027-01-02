// The notifications (docs/adr/0064), apart from the DOM: those shown, their timers, the
// history and the count since it was last seen. The clock is given, so tests move it.
import type { WaitMark } from "./waiting.ts";

export type Level = "info" | "warning" | "error";
/** A button: `keep` leaves the notification open after it runs. */
export type Action = { label: string; run: () => void; primary?: boolean; keep?: boolean };
/** How far some work has gone (docs/adr/0078): `value` from 0 to 1, and a count to show beside the bar. */
export type ProgressOpts = { value: number; text: string };
/**
 * `silent`: into the history only, never on the screen (docs/adr/0185). `wait`: the mark of a long wait, whose text is
 * the message; it stays until the wait ends (docs/adr/0354).
 */
export type NotifyOpts = { message: string; level?: Level; sticky?: boolean; actions?: Action[]; key?: string; progress?: ProgressOpts; wait?: WaitMark; silent?: boolean };

export type Note = {
  id: number;
  message: string;
  level: Level;
  sticky: boolean;
  actions: Action[];
  key: string | null;
  /** When it was given, by the clock. */
  at: number;
  /** How many notifications with its key it stands for. */
  repeats: number;
  /** Still on the screen. */
  live: boolean;
  /** A bar (docs/adr/0078): updated in place by its key, never kept in the history. */
  progress: ProgressOpts | null;
  /** The mark of a long wait (docs/adr/0354): updated in place by its key, never kept in the history. */
  wait: WaitMark | null;
};

/** Shows work under way: neither in the history nor counted. */
const passing = (n: { progress?: ProgressOpts | null; wait?: WaitMark | null }) => !!(n.progress || n.wait);

export type Clock = { now: () => number; set: (fn: () => void, ms: number) => number; clear: (id: number) => void };
export type Handle = { id: number; dismiss: () => void; update: (message: string) => void };

type NotificationIdentity = { origin: string };
type Added = NotificationIdentity & {
  type: "added";
  id: number;
  message: string;
  level: Level;
  sticky: boolean;
  key?: string;
  at?: number;
};
export type NotificationEvent = Added | (NotificationIdentity & { type: "acknowledged"; ids: readonly number[] });
type Forwarding = NotificationIdentity & { send: (event: NotificationEvent) => void };

const LEVELS: readonly Level[] = ["info", "warning", "error"];
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

/**
 * An event from another window in the shape of its type, or null (docs/adr/0208): an added one
 * needs one of the three levels and a non-negative integer id, which keys the duplicates.
 */
export const validEvent = (v: unknown): NotificationEvent | null => {
  if (typeof v !== "object" || v === null) return null;
  const e = v as Record<string, unknown>;
  if (typeof e.origin !== "string") return null;
  if (e.type === "acknowledged")
    return Array.isArray(e.ids) ? { type: "acknowledged", origin: e.origin, ids: e.ids.filter(isCount) } : null;
  if (e.type !== "added" || !isCount(e.id) || !LEVELS.includes(e.level as Level) || typeof e.message !== "string") return null;
  return {
    type: "added", origin: e.origin, id: e.id, message: e.message, level: e.level as Level, sticky: e.sticky === true,
    ...(typeof e.key === "string" ? { key: e.key } : {}),
    ...(typeof e.at === "number" && Number.isFinite(e.at) ? { at: e.at } : {}),
  };
};

/**
 * The key that stacks the same notification (docs/adr/0224): one given by `notify` without a key,
 * buttons, a bar, a wait or `silent`, by its level, whether it stays, and its text. Keys given by callers
 * never begin with `same:`.
 */
const sameKey = (o: NotifyOpts): string | undefined =>
  o.key || o.actions?.length || passing(o) || o.silent ? undefined : `same:${o.level ?? "info"}:${o.sticky ? "sticky" : "timed"}:${o.message}`;
const stacks = (key: string) => key.startsWith("same:");

export const TIMEOUT = 5000;
export const MAX_SHOWN = 4;
export const HISTORY_MAX = 500;

export const createNotifications = (clock: Clock, forwarding?: Forwarding) => {
  let seq = 0;
  /** Every notification, newest first; the live ones are on the screen. */
  let notes: Note[] = [];
  const timers = new Map<number, { handle: number; started: number; left: number }>();
  const hovered = new Set<number>();
  const listeners: (() => void)[] = [];
  const tickers: ((n: Note) => void)[] = [];
  // Occurrences outlive their history rows until they are seen.
  const unseen = new Map<number, Level>();
  let unseenErrors = 0;
  // Replacing a local row transfers its occurrences, including those the receiving window may not have seen.
  const occurrences = new WeakMap<Note, number[]>();
  const remoteRows = new WeakMap<Note, Pick<Added, "origin" | "id">>();
  // A number maps a delivered source ID to its local occurrence. Null is an acknowledgment received first.
  const received = new Map<string, Map<number, number | null>>();
  let expanded = false;

  const changed = () => listeners.forEach((f) => f());

  const count = (id: number, level: Level) => {
    unseen.set(id, level);
    if (level === "error") unseenErrors++;
  };

  const acknowledge = (id: number) => {
    if (unseen.get(id) === "error") unseenErrors--;
    return unseen.delete(id);
  };

  const startTimer = (n: Note, ms: number) => {
    const handle = clock.set(() => close(n.id), ms);
    timers.set(n.id, { handle, started: clock.now(), left: ms });
  };
  const stopTimer = (id: number) => {
    const t = timers.get(id);
    if (t) clock.clear(t.handle);
    timers.delete(id);
  };

  const close = (id: number, byUser = false) => {
    const n = notes.find((x) => x.id === id);
    if (!n) return;
    if (!n.live) {
      if (byUser && n.actions.length) {
        n.actions = [];
        changed();
      }
      return;
    }
    n.live = false;
    if (byUser) n.actions = [];
    if (byUser && n.sticky && !passing(n)) {
      const ids = occurrences.get(n) ?? [id];
      for (const occurrence of ids) acknowledge(occurrence);
      occurrences.delete(n);
      forwarding?.send({ type: "acknowledged", origin: forwarding.origin, ids });
    }
    stopTimer(id);
    hovered.delete(id);
    if (!notes.some((x) => x.live)) expanded = false;
    changed();
  };

  /** The live ones, oldest first. */
  const live = () => notes.filter((x) => x.live).reverse();

  const clamp = (p: ProgressOpts): ProgressOpts => ({ value: Math.min(1, Math.max(0, p.value)), text: p.text });

  const findGroup = (key: string, origin?: string) =>
    notes.find((n) => n.key === key && remoteRows.get(n)?.origin === origin);

  const add = (o: NotifyOpts, show: boolean, remote?: Added, alreadyAcknowledged = false): Note => {
    const key = o.key ?? null;
    let repeats = 1;
    let grouped: number[] | undefined;
    if (key) {
      const found = findGroup(key, remote?.origin);
      // the same notification stacks only on the one still on the screen (docs/adr/0224)
      const before = found && stacks(key) && !remote && !found.live ? undefined : found;
      // a new value of a bar: the same toast, shown again only if it still is (docs/adr/0078)
      if (before?.progress && o.progress) {
        before.message = o.message;
        before.progress = clamp(o.progress);
        changed();
        return before;
      }
      // a wait goes on in the same toast; when only its seconds change, only they are drawn (docs/adr/0354)
      if (before?.wait && o.wait) {
        const spoken = before.message !== o.message;
        before.message = o.message;
        before.wait = o.wait;
        if (spoken) changed();
        else if (before.live) tickers.forEach((f) => f(before));
        return before;
      }
      if (before) {
        repeats = passing(before) ? 1 : before.repeats + 1;
        if (!passing(o)) grouped = occurrences.get(before);
        occurrences.delete(before);
        stopTimer(before.id);
        hovered.delete(before.id);
        notes = notes.filter((x) => x !== before);
      }
    }
    const n: Note = {
      id: ++seq, message: o.message, level: o.level ?? "info", sticky: !!o.sticky || !!o.wait,
      actions: o.actions ?? [], key, at: remote?.at ?? clock.now(), repeats, live: show,
      progress: o.progress ? clamp(o.progress) : null, wait: o.wait ?? null,
    };
    notes.unshift(n);
    if (remote) remoteRows.set(n, { origin: remote.origin, id: remote.id });
    if (notes.length > HISTORY_MAX) {
      // the oldest that are not on the screen go
      const keep = new Set(notes.filter((x) => x.live).map((x) => x.id));
      while (notes.length > HISTORY_MAX) {
        const k = notes.map((x) => keep.has(x.id)).lastIndexOf(false);
        if (k < 0) break;
        notes.splice(k, 1);
      }
    }
    if (!passing(n)) {
      if (!alreadyAcknowledged) count(n.id, n.level);
      if (show && key) {
        const ids = grouped ?? [];
        ids.push(n.id);
        occurrences.set(n, ids);
      }
      if (show) forwarding?.send({
        type: "added", origin: forwarding.origin, id: n.id, message: n.message,
        level: n.level, sticky: n.sticky, key: key ?? undefined, at: n.at,
      });
    }
    if (show) {
      if (!n.sticky) startTimer(n, TIMEOUT);
      // too many on the screen: the oldest timed ones close; sticky ones never close for the count
      for (const old of live()) {
        if (live().length <= MAX_SHOWN) break;
        if (!old.sticky && old !== n) {
          old.live = false;
          stopTimer(old.id);
          hovered.delete(old.id);
        }
      }
    }
    if (!remote) changed();
    return n;
  };

  const receive = (payload: NotificationEvent) => {
    const event = validEvent(payload);
    if (!event) return;
    let ids = received.get(event.origin);
    if (!ids) {
      ids = new Map();
      received.set(event.origin, ids);
    }
    if (event.type === "added") {
      const before = ids.get(event.id);
      if (typeof before === "number") return;
      const group = event.key ? findGroup(event.key, event.origin) : undefined;
      if (group && remoteRows.get(group)!.id > event.id) {
        // Count the delayed occurrence without replacing the latest history row.
        const id = ++seq;
        group.repeats++;
        if (before !== null) count(id, event.level);
        ids.set(event.id, id);
      } else {
        ids.set(event.id, add(event, false, event, before === null).id);
      }
      changed();
      return;
    }
    let updated = false;
    for (const id of event.ids) {
      const local = ids.get(id);
      if (local === undefined) ids.set(id, null);
      if (typeof local === "number" && acknowledge(local)) updated = true;
    }
    if (updated) changed();
  };

  const handle = (n: Note): Handle => ({
    id: n.id,
    dismiss: () => close(n.id),
    update: (message: string) => {
      n.message = message;
      changed();
    },
  });

  return {
    notify: (o: NotifyOpts): Handle => handle(add({ ...o, key: o.key ?? sameKey(o) }, !o.silent)),
    /** Into the history only (a notification another window showed). */
    record: (o: NotifyOpts): void => void add({ ...o, sticky: true, actions: [] }, false),
    receive,
    dismiss: (id: number) => close(id),
    dismissByUser: (id: number) => close(id, true),
    /** Closes every one on the screen, oldest first, as × does, running no button (docs/adr/0224). */
    dismissAllByUser: () => {
      for (const n of live()) close(n.id, true);
    },
    dismissKey: (key: string) => {
      const n = notes.find((x) => x.key === key && x.live);
      if (n) close(n.id);
    },
    /** Takes away the wait with this key, on the screen or closed by the user (docs/adr/0354). */
    endWait: (key: string) => {
      const n = notes.find((x) => x.key === key && x.wait);
      if (!n) return;
      close(n.id);
      notes = notes.filter((x) => x !== n);
    },
    /** Whether one with this key is on the screen. */
    showing: (key: string): boolean => notes.some((x) => x.key === key && x.live),
    /** The pointer on a timed notification stops its clock; off it, the clock starts again from the full time. */
    hover: (id: number, on: boolean) => {
      const n = notes.find((x) => x.id === id);
      if (!n || !n.live || n.sticky) return;
      if (on) {
        hovered.add(id);
        stopTimer(id);
      } else if (hovered.delete(id)) startTimer(n, TIMEOUT);
    },
    press: (id: number, index: number) => {
      const n = notes.find((x) => x.id === id);
      const a = n?.actions[index];
      if (!n || !a) return;
      if (!a.keep) close(id, true);
      a.run();
    },
    /** The ones to draw, oldest first: at most MAX_SHOWN unless expanded, and how many more there are. */
    shown: (): { notes: Note[]; more: number } => {
      const l = live();
      if (expanded || l.length <= MAX_SHOWN) return { notes: l, more: 0 };
      return { notes: l.slice(l.length - MAX_SHOWN), more: l.length - MAX_SHOWN };
    },
    expand: (on: boolean) => {
      expanded = on;
      changed();
    },
    /** Every one given, newest first, but the bars (docs/adr/0078) and the waits (docs/adr/0354). */
    history: (): Note[] => notes.filter((x) => !passing(x)),
    clearHistory: () => {
      // a wait closed by the user is not in the history: it stays until it ends, so that it does not come again
      notes = notes.filter((x) => x.live || x.wait);
      changed();
    },
    unseen: () => ({ count: unseen.size, error: unseenErrors > 0 }),
    seen: () => {
      if (!unseen.size) return;
      unseen.clear();
      unseenErrors = 0;
      if (!forwarding) for (const n of notes) occurrences.delete(n);
      changed();
    },
    subscribe: (f: () => void) => void listeners.push(f),
    /** Called when nothing but the seconds of a wait on the screen changed. */
    onSeconds: (f: (n: Note) => void) => void tickers.push(f),
  };
};

export type Notifications = ReturnType<typeof createNotifications>;

/** The unread badge's text: the count up to 99, then "99+", so the badge stops growing. */
export const badgeText = (count: number): string => (count > 99 ? "99+" : String(count));
