// Incremental sidebar index, classification, filtering, and sorting (docs/adr/0246).
import type {
  PersonRoleFilter,
  RedlineTicket,
  SidebarBucket,
  SidebarCounts,
  SidebarScope,
  SidebarSort,
} from "./types.ts";

export type HeadingSpan = {
  byteStart: number;
  level: number;
  title: string;
  sectionKey: number[];
};

export type IndexedTicket = {
  ticket: RedlineTicket;
  conflicted: boolean;
  bucket: SidebarBucket;
  chapterRank: number;
  sectionKey: number[];
};

export type SidebarQuery = {
  scope: SidebarScope;
  currentFile: string | null;
  statuses: readonly SidebarBucket[];
  personRole: PersonRoleFilter;
  personId: string | null;
  sort: SidebarSort;
};

/**
 * Classifies a ticket into `pending` (確認待ち), `unhandled` (未対応), or `resolved` (解決済み).
 * Priority: conflicts, unconfirmed open, accepted needing re-verification, and unanswered open queries go to `pending` first.
 */
export const classifyTicket = (ticket: RedlineTicket, conflicted = false): SidebarBucket => {
  if (conflicted) return "pending";
  if (ticket.status === "open") {
    if (ticket.anchor.state !== "confirmed") return "pending";
    if (ticket.kind === "query" && ticket.thread.length === 0) return "pending";
    return "unhandled";
  }
  if (ticket.status === "accepted" && ticket.anchor.state !== "confirmed") {
    return "pending";
  }
  return "resolved";
};

const compareSectionKey = (a: number[], b: number[]): number => {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const va = a[i] ?? -1;
    const vb = b[i] ?? -1;
    if (va !== vb) return va - vb;
  }
  return 0;
};

const compareByLocation = (a: IndexedTicket, b: IndexedTicket): number =>
  a.chapterRank - b.chapterRank ||
  compareSectionKey(a.sectionKey, b.sectionKey) ||
  a.ticket.anchor.byte_range[0] - b.ticket.anchor.byte_range[0] ||
  (a.ticket.redline_id < b.ticket.redline_id ? -1 : a.ticket.redline_id > b.ticket.redline_id ? 1 : 0);

const findSectionKey = (headings: readonly HeadingSpan[], byteStart: number): number[] => {
  let best: HeadingSpan | null = null;
  for (const h of headings) {
    if (h.byteStart <= byteStart) best = h;
    else break;
  }
  return best ? best.sectionKey : [];
};

export const createSidebarIndex = (initialChapters: readonly string[] = []) => {
  let chapterOrder = new Map<string, number>();
  const setChapterOrder = (chapters: readonly string[]) => {
    chapterOrder = new Map(chapters.map((c, idx) => [c, idx]));
  };
  setChapterOrder(initialChapters);

  const headingsByFile = new Map<string, HeadingSpan[]>();
  const entries = new Map<string, IndexedTicket>();
  const buckets: Record<SidebarBucket, Set<string>> = {
    unhandled: new Set(),
    pending: new Set(),
    resolved: new Set(),
  };

  const chapterRankOf = (file: string): number => chapterOrder.get(file) ?? Number.MAX_SAFE_INTEGER;

  const sectionKeyOf = (file: string, byteStart: number): number[] =>
    findSectionKey(headingsByFile.get(file) ?? [], byteStart);

  const remove = (redlineId: string) => {
    const prev = entries.get(redlineId);
    if (!prev) return;
    buckets[prev.bucket].delete(redlineId);
    entries.delete(redlineId);
  };

  const upsert = (ticket: RedlineTicket, conflicted = false) => {
    const prev = entries.get(ticket.redline_id);
    if (prev) buckets[prev.bucket].delete(ticket.redline_id);

    const bucket = classifyTicket(ticket, conflicted);
    const entry: IndexedTicket = {
      ticket,
      conflicted,
      bucket,
      chapterRank: chapterRankOf(ticket.target_file),
      sectionKey: sectionKeyOf(ticket.target_file, ticket.anchor.byte_range[0]),
    };
    entries.set(ticket.redline_id, entry);
    buckets[bucket].add(ticket.redline_id);
  };

  const setHeadings = (file: string, headings: HeadingSpan[]) => {
    headingsByFile.set(file, headings);
    for (const entry of entries.values()) {
      if (entry.ticket.target_file === file) {
        entry.sectionKey = findSectionKey(headings, entry.ticket.anchor.byte_range[0]);
      }
    }
  };

  const inScope = (entry: IndexedTicket, scope: SidebarScope, currentFile: string | null): boolean =>
    scope === "book" || (currentFile !== null && entry.ticket.target_file === currentFile);

  const counts = ({ scope, currentFile }: { scope: SidebarScope; currentFile: string | null }): SidebarCounts => {
    if (scope === "book") {
      const unhandled = buckets.unhandled.size;
      const pending = buckets.pending.size;
      const resolved = buckets.resolved.size;
      return { unhandled, pending, resolved, initial: unhandled + pending };
    }
    let unhandled = 0;
    let pending = 0;
    let resolved = 0;
    for (const entry of entries.values()) {
      if (!inScope(entry, scope, currentFile)) continue;
      if (entry.bucket === "unhandled") unhandled++;
      else if (entry.bucket === "pending") pending++;
      else resolved++;
    }
    return { unhandled, pending, resolved, initial: unhandled + pending };
  };

  const personOf = (ticket: RedlineTicket, role: PersonRoleFilter): string =>
    role === "author" ? ticket.author.id : (ticket.assignee ?? "__unassigned__");

  const query = (q: SidebarQuery) => {
    const statusSet = new Set(q.statuses);
    const prePerson: IndexedTicket[] = [];
    const personCounts = new Map<string, number>();

    for (const entry of entries.values()) {
      if (!inScope(entry, q.scope, q.currentFile)) continue;
      if (!statusSet.has(entry.bucket)) continue;
      prePerson.push(entry);
      const pid = personOf(entry.ticket, q.personRole);
      personCounts.set(pid, (personCounts.get(pid) ?? 0) + 1);
    }

    const filtered = q.personId === null
      ? prePerson
      : prePerson.filter((e) => personOf(e.ticket, q.personRole) === q.personId);

    const items = [...filtered].sort((a, b) => {
      if (q.sort === "person") {
        const pa = personOf(a.ticket, q.personRole);
        const pb = personOf(b.ticket, q.personRole);
        if (pa !== pb) return pa < pb ? -1 : 1;
      }
      return compareByLocation(a, b);
    });

    return {
      items,
      personCounts,
      counts: counts({ scope: q.scope, currentFile: q.currentFile }),
    };
  };

  /** Verifies that incremental bucket sets match a fresh full recomputation (ADR 0246 I2). */
  const verifyIncrementalMatchesFull = (): boolean => {
    const full: Record<SidebarBucket, Set<string>> = {
      unhandled: new Set(),
      pending: new Set(),
      resolved: new Set(),
    };
    for (const entry of entries.values()) {
      full[classifyTicket(entry.ticket, entry.conflicted)].add(entry.ticket.redline_id);
    }
    for (const b of ["unhandled", "pending", "resolved"] as const) {
      if (full[b].size !== buckets[b].size) return false;
      for (const id of full[b]) if (!buckets[b].has(id)) return false;
    }
    return true;
  };

  return {
    upsert,
    remove,
    setChapterOrder,
    setHeadings,
    counts,
    query,
    verifyIncrementalMatchesFull,
    get: (id: string) => entries.get(id),
    all: () => [...entries.values()],
  };
};
