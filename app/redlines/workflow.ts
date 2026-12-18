// Redline workflow: suggestion mode, author palette, atomic apply & recovery, decorations (docs/adr/0246).
import { createAnchor } from "./anchor.ts";
import { createEvent, createTicket } from "./events.ts";
import { sha256BytesSync, sha256TextHexSync } from "./jcs.ts";
import type {
  Anchor,
  Person,
  RecoveryJournal,
  RedlineDecoration,
  RedlineTicket,
  Reply,
} from "./types.ts";

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8");

export const AUTHOR_PALETTE = [
  "#2563eb",
  "#dc2626",
  "#059669",
  "#d97706",
  "#7c3aed",
  "#db2777",
  "#0891b2",
  "#65a30d",
] as const;

export const authorColor = (authorId: string): { index: number; hex: string } => {
  const digest = sha256BytesSync(utf8Encoder.encode(authorId));
  const index = digest[0] % AUTHOR_PALETTE.length;
  return { index, hex: AUTHOR_PALETTE[index] };
};

export type SuggestionEditInput = {
  composing: boolean;
  targetFile: string;
  text: string;
  sha256: string;
  edit: { fromByte: number; toByte: number; insert: string };
  actor: Person;
  now: string;
  openTickets: readonly RedlineTicket[];
  intent?: string;
  assignee?: string | null;
};

export type SuggestionEditOutcome =
  | { action: "ignore" }
  | { action: "openCard"; redlineId: string }
  | { action: "revise"; ticket: RedlineTicket }
  | { action: "create"; ticket: RedlineTicket };

/**
 * Handles a committed edit in suggestion mode:
 * - Ignores IME composition and empty no-op edits
 * - Extends own open insertion if continuing at its end
 * - Opens existing card instead of auto-merging when overlapping another open suggestion
 * - Creates a new suggestion ticket otherwise
 */
export const handleSuggestionEdit = (input: SuggestionEditInput): SuggestionEditOutcome => {
  if (input.composing) return { action: "ignore" };
  const { fromByte, toByte, insert } = input.edit;
  const bytes = utf8Encoder.encode(input.text);
  const exact = utf8Decoder.decode(bytes.slice(fromByte, toByte));
  if (exact === "" && insert === "") return { action: "ignore" };

  for (const t of input.openTickets) {
    if (t.target_file !== input.targetFile || t.status !== "open" || t.kind !== "suggestion") continue;
    const [s, e] = t.anchor.byte_range;
    const overlaps = fromByte < e && toByte > s || (s === e && fromByte === s && toByte === s);
    if (overlaps) {
      if (t.author.id === input.actor.id && t.anchor.exact === "" && fromByte === e && toByte === e) {
        const nextText = (t.suggestion_text ?? "") + insert;
        const ev = createEvent(t.redline_id, input.actor, input.now, [t.events[t.events.length - 1].id], "revise", {
          suggestion_text: nextText,
        });
        return {
          action: "revise",
          ticket: { ...t, suggestion_text: nextText, events: [...t.events, ev] },
        };
      }
      return { action: "openCard", redlineId: t.redline_id };
    }
  }

  const anchor = createAnchor(input.text, input.sha256, [fromByte, toByte], [], [fromByte, toByte], "confirmed");
  const ticket = createTicket({
    target_file: input.targetFile,
    anchor,
    author: input.actor,
    created_at: input.now,
    kind: "suggestion",
    intent: input.intent ?? "修正提案",
    assignee: input.assignee ?? null,
    suggestion_text: insert,
  });
  return { action: "create", ticket };
};

export const rejectTicket = (
  ticket: RedlineTicket,
  actor: Person,
  now: string,
  reason: string,
): RedlineTicket => {
  const parent = ticket.events[ticket.events.length - 1].id;
  const ev = createEvent(ticket.redline_id, actor, now, [parent], "reject", { reason });
  return { ...ticket, status: "rejected", events: [...ticket.events, ev] };
};

export const resolveTicket = (
  ticket: RedlineTicket,
  actor: Person,
  now: string,
  reason: string,
): RedlineTicket => {
  const parent = ticket.events[ticket.events.length - 1].id;
  const ev = createEvent(ticket.redline_id, actor, now, [parent], "resolve", { reason });
  return { ...ticket, status: "accepted", events: [...ticket.events, ev] };
};

export const reopenTicket = (
  ticket: RedlineTicket,
  actor: Person,
  now: string,
  anchor: Anchor,
): RedlineTicket => {
  const parent = ticket.events[ticket.events.length - 1].id;
  const ev = createEvent(ticket.redline_id, actor, now, [parent], "reopen", { anchor });
  return { ...ticket, status: "open", anchor, events: [...ticket.events, ev] };
};

export const replyTicket = (
  ticket: RedlineTicket,
  actor: Person,
  now: string,
  body: string,
  replyParentEventId?: string,
): RedlineTicket => {
  const parent = ticket.events[ticket.events.length - 1].id;
  const reply: Reply = { author: actor, created_at: now, body, parent: replyParentEventId ?? parent };
  const ev = createEvent(ticket.redline_id, actor, now, [parent], "respond", { reply });
  return { ...ticket, thread: [...ticket.thread, reply], events: [...ticket.events, ev] };
};

export const confirmAnchor = (
  ticket: RedlineTicket,
  actor: Person,
  now: string,
  anchor: Anchor,
  reason: string,
): RedlineTicket => {
  const parent = ticket.events[ticket.events.length - 1].id;
  const confirmed: Anchor = { ...anchor, state: "confirmed" };
  const ev = createEvent(ticket.redline_id, actor, now, [parent], "confirm", { anchor: confirmed, reason });
  return { ...ticket, anchor: confirmed, events: [...ticket.events, ev] };
};

export type AtomicApplyStore = {
  readGm: () => Promise<string>;
  writeGm: (text: string) => Promise<void>;
  readTicket: () => Promise<string>;
  writeTicket: (json: string) => Promise<void>;
  writeJournal: (journal: RecoveryJournal) => Promise<void>;
  removeJournal: () => Promise<void>;
};

export type ApplyResult =
  | { ok: true; ticket: RedlineTicket; gmText: string }
  | { ok: false; reason: "locked" | "not_open" | "unconfirmed" | "text_mismatch"; currentExact?: string };

const activeApplies = new Set<string>();

/**
 * Atomically applies a confirmed open suggestion once only, writing a recovery journal first
 * and removing it only after both `.gm` and ticket JSON writes & reloads succeed.
 */
export const applySuggestionAtomic = async (
  ticket: RedlineTicket,
  actor: Person,
  now: string,
  store: AtomicApplyStore,
  onBeforeApply?: () => void,
): Promise<ApplyResult> => {
  if (activeApplies.has(ticket.redline_id)) return { ok: false, reason: "locked" };
  if (ticket.status !== "open") return { ok: false, reason: "not_open" };
  if (ticket.anchor.state !== "confirmed") return { ok: false, reason: "unconfirmed" };

  activeApplies.add(ticket.redline_id);
  try {
    const gmBefore = await store.readGm();
    const gmBeforeSha = sha256TextHexSync(gmBefore);
    const bytes = utf8Encoder.encode(gmBefore);
    const [s, e] = ticket.anchor.byte_range;
    const currentExact = utf8Decoder.decode(bytes.slice(s, e));

    if (gmBeforeSha !== ticket.anchor.sha256 || currentExact !== ticket.anchor.exact) {
      return { ok: false, reason: "text_mismatch", currentExact };
    }

    onBeforeApply?.();

    const suggestion = ticket.suggestion_text ?? "";
    const insertBytes = utf8Encoder.encode(suggestion);
    const nextBytes = new Uint8Array(bytes.length - (e - s) + insertBytes.length);
    nextBytes.set(bytes.slice(0, s), 0);
    nextBytes.set(insertBytes, s);
    nextBytes.set(bytes.slice(e), s + insertBytes.length);
    const gmAfter = utf8Decoder.decode(nextBytes);
    const gmAfterSha = sha256TextHexSync(gmAfter);

    const newAnchor = createAnchor(gmAfter, gmAfterSha, [s, s + insertBytes.length], ticket.anchor.cst_path, ticket.anchor.relative, "confirmed");
    const parent = ticket.events[ticket.events.length - 1].id;
    const ev = createEvent(ticket.redline_id, actor, now, [parent], "apply", {
      before: gmBeforeSha,
      after: gmAfterSha,
      old: ticket.anchor,
      new: newAnchor,
    });
    const nextTicket: RedlineTicket = {
      ...ticket,
      status: "accepted",
      anchor: newAnchor,
      events: [...ticket.events, ev],
    };

    const ticketBefore = await store.readTicket();
    const ticketAfter = JSON.stringify(nextTicket, null, 2) + "\n";

    const journal: RecoveryJournal = {
      redline_id: ticket.redline_id,
      target_file: ticket.target_file,
      gm_before_sha256: gmBeforeSha,
      gm_after_sha256: gmAfterSha,
      gm_after_text: gmAfter,
      ticket_before_sha256: sha256TextHexSync(ticketBefore),
      ticket_after_sha256: sha256TextHexSync(ticketAfter),
      ticket_after_json: ticketAfter,
    };

    await store.writeJournal(journal);
    await store.writeGm(gmAfter);
    await store.writeTicket(ticketAfter);

    // Reload verify before removing journal
    const reloadedGm = await store.readGm();
    const reloadedTicket = await store.readTicket();
    if (sha256TextHexSync(reloadedGm) === gmAfterSha && sha256TextHexSync(reloadedTicket) === journal.ticket_after_sha256) {
      await store.removeJournal();
    }

    return { ok: true, ticket: nextTicket, gmText: gmAfter };
  } finally {
    activeApplies.delete(ticket.redline_id);
  }
};

export type JournalRecoveryOutcome =
  | { status: "already_complete" }
  | { status: "complete_ticket" }
  | { status: "complete_gm" }
  | { status: "complete_both" }
  | { status: "conflict" };

/** Checks current `.gm` and ticket hashes against a pending recovery journal on startup. */
export const recoverPendingJournal = (
  journal: RecoveryJournal,
  currentGm: string,
  currentTicketJson: string,
): JournalRecoveryOutcome => {
  const gmHash = sha256TextHexSync(currentGm);
  const ticketHash = sha256TextHexSync(currentTicketJson);
  const gmKnown = gmHash === journal.gm_before_sha256 || gmHash === journal.gm_after_sha256;
  const ticketKnown = ticketHash === journal.ticket_before_sha256 || ticketHash === journal.ticket_after_sha256;

  if (!gmKnown || !ticketKnown) return { status: "conflict" };
  if (gmHash === journal.gm_after_sha256 && ticketHash === journal.ticket_after_sha256) return { status: "already_complete" };
  if (gmHash === journal.gm_after_sha256) return { status: "complete_ticket" };
  if (ticketHash === journal.ticket_after_sha256) return { status: "complete_gm" };
  return { status: "complete_both" };
};

/** Builds editor decoration descriptors separate from panini diagnostics. */
export const buildRedlineDecorations = (
  tickets: readonly RedlineTicket[],
  currentFile: string,
): RedlineDecoration[] => {
  const out: RedlineDecoration[] = [];
  for (const t of tickets) {
    if (t.target_file !== currentFile || t.status !== "open") continue;
    if (t.anchor.state === "missing") continue;
    const color = authorColor(t.author.id);
    const isDeletion = t.kind === "suggestion" && (t.suggestion_text ?? "") === "";
    const isInsertion = t.kind === "suggestion" && t.anchor.exact === "";
    out.push({
      redline_id: t.redline_id,
      kind: t.kind,
      status: t.status,
      fromByte: t.anchor.byte_range[0],
      toByte: t.anchor.byte_range[1],
      isDeletion,
      isInsertion,
      authorId: t.author.id,
      authorName: t.author.name,
      colorIndex: color.index,
      colorHex: color.hex,
    });
  }
  return out;
};
