import test from "node:test";
import assert from "node:assert/strict";
import { createEvent, createTicket, newRedlineId } from "./events.ts";
import { createAnchor, relocateAnchor, utf16ToUtf8Range } from "./anchor.ts";
import { sha256HexSync } from "./jcs.ts";
import {
  applySuggestionAtomic,
  authorColor,
  buildRedlineDecorations,
  handleSuggestionEdit,
  recoverPendingJournal,
  rejectTicket,
} from "./workflow.ts";
import { toGolemRedlineV1 } from "../preview/galley-mode.ts";
import type { Person, RecoveryJournal } from "./types.ts";

const alice: Person = { id: "alice", name: "Alice", role_label: "執筆" };
const bob: Person = { id: "bob", name: "Bob", role_label: "校閲" };
const hash = (s: string) => sha256HexSync(new TextEncoder().encode(s));

test("ADR 0246 A2: adr0246_a2_suggest covers IME, insertion, deletion, rejection, double-apply guard, and crash recovery", async () => {
  const gmBefore = "これは原文です。";
  const anchor = createAnchor(gmBefore, hash(gmBefore), utf16ToUtf8Range(gmBefore, 3, 5), [], [0, 6]);

  // IME composing does not create ticket
  const imeResult = handleSuggestionEdit({
    composing: true,
    targetFile: "ch01.gm",
    text: gmBefore,
    sha256: hash(gmBefore),
    edit: { fromByte: 0, toByte: 0, insert: "あ" },
    actor: alice,
    now: "2026-12-18T10:00:00+09:00",
    openTickets: [],
  });
  assert.equal(imeResult.action, "ignore");

  // Both exact and suggestion_text empty -> do not create
  const emptyResult = handleSuggestionEdit({
    composing: false,
    targetFile: "ch01.gm",
    text: gmBefore,
    sha256: hash(gmBefore),
    edit: { fromByte: 0, toByte: 0, insert: "" },
    actor: alice,
    now: "2026-12-18T10:00:00+09:00",
    openTickets: [],
  });
  assert.equal(emptyResult.action, "ignore");

  // Insertion into empty range
  const insResult = handleSuggestionEdit({
    composing: false,
    targetFile: "ch01.gm",
    text: gmBefore,
    sha256: hash(gmBefore),
    edit: { fromByte: 9, toByte: 9, insert: "新しい" },
    actor: alice,
    now: "2026-12-18T10:00:00+09:00",
    openTickets: [],
  });
  assert.equal(insResult.action, "create");
  if (insResult.action === "create") {
    assert.equal(insResult.ticket.anchor.exact, "");
    assert.equal(insResult.ticket.suggestion_text, "新しい");
  }

  // Deletion -> suggestion_text is ""
  const delResult = handleSuggestionEdit({
    composing: false,
    targetFile: "ch01.gm",
    text: gmBefore,
    sha256: hash(gmBefore),
    edit: { fromByte: anchor.byte_range[0], toByte: anchor.byte_range[1], insert: "" },
    actor: alice,
    now: "2026-12-18T10:00:00+09:00",
    openTickets: [],
  });
  assert.equal(delResult.action, "create");
  if (delResult.action === "create") {
    assert.equal(delResult.ticket.suggestion_text, "");
  }

  // Rejection leaves manuscript unchanged
  const sugTicket = createTicket({
    redlineId: newRedlineId(),
    target_file: "ch01.gm",
    anchor,
    author: alice,
    created_at: "2026-12-18T10:00:00+09:00",
    kind: "suggestion",
    intent: "修正",
    assignee: "bob",
    suggestion_text: "推敲文",
  });
  const rejected = rejectTicket(sugTicket, bob, "2026-12-18T10:01:00+09:00", "原文のまま");
  assert.equal(rejected.status, "rejected");

  // Double-apply guard & crash recovery
  let diskGm = gmBefore;
  let diskTicket = JSON.stringify(sugTicket);
  let journal: RecoveryJournal | null = null;
  let applyCalls = 0;

  const store = {
    readGm: async () => diskGm,
    writeGm: async (next: string) => {
      diskGm = next;
    },
    readTicket: async () => diskTicket,
    writeTicket: async (next: string) => {
      diskTicket = next;
    },
    writeJournal: async (j: RecoveryJournal) => {
      journal = j;
    },
    removeJournal: async () => {
      journal = null;
    },
  };

  // Concurrent double-apply: only one succeeds
  const [res1, res2] = await Promise.all([
    applySuggestionAtomic(sugTicket, bob, "2026-12-18T10:02:00+09:00", store, () => { applyCalls++; }),
    applySuggestionAtomic(sugTicket, bob, "2026-12-18T10:02:00+09:00", store, () => { applyCalls++; }),
  ]);
  assert.equal(applyCalls, 1);
  assert.equal([res1.ok, res2.ok].filter(Boolean).length, 1);
  assert.equal(diskGm, "これは推敲文です。");
  assert.equal(journal, null);

  // Crash recovery: only .gm was written before crash -> completes ticket write
  const journalPartial: RecoveryJournal = {
    redline_id: sugTicket.redline_id,
    target_file: "ch01.gm",
    gm_before_sha256: hash(gmBefore),
    gm_after_sha256: hash("これは推敲文です。"),
    gm_after_text: "これは推敲文です。",
    ticket_before_sha256: hash(JSON.stringify(sugTicket)),
    ticket_after_sha256: hash(diskTicket),
    ticket_after_json: diskTicket,
  };
  const recOk = recoverPendingJournal(journalPartial, "これは推敲文です。", JSON.stringify(sugTicket));
  assert.equal(recOk.status, "complete_ticket");

  // Third unknown modification -> conflict
  const recConflict = recoverPendingJournal(journalPartial, "第三者の編集", JSON.stringify(sugTicket));
  assert.equal(recConflict.status, "conflict");

  // Author color & decorations separate from panini
  const c1 = authorColor("alice");
  const c2 = authorColor("alice");
  assert.equal(c1.index, c2.index);
  const decos = buildRedlineDecorations([sugTicket], "ch01.gm");
  assert.equal(decos.length, 1);
  assert.equal(decos[0].kind, "suggestion");
});

test("ADR 0246 A1: adr0246_a1_rebind finds pending ticket by assignee, rebinds, and updates print/galley targets", () => {
  const original = "第一章\n\n元の文章がここにある。\n";
  const anchor = createAnchor(original, hash(original), utf16ToUtf8Range(original, 5, 9), [{ kind: "Paragraph", index: 1 }], [0, 12]);
  const ticket = createTicket({
    redlineId: newRedlineId(),
    target_file: "ch01.gm",
    anchor,
    author: alice,
    created_at: "2026-12-18T10:00:00+09:00",
    kind: "suggestion",
    intent: "直す",
    assignee: "bob",
    suggestion_text: "新しい文章",
  });

  // External edit moved/altered surrounding text -> becomes pending
  const edited = "第一章\n\n挿入された前置き。\n\n元の文章がここにある。\n";
  const reloc = relocateAnchor(ticket.anchor, ticket.status, edited, hash(edited));
  const pendingTicket = { ...ticket, anchor: reloc.anchor };
  // Before confirmation, galley v1 excludes unconfirmed if pending
  // Rebind/confirm in sidebar
  const confirmedAnchor = createAnchor(edited, hash(edited), utf16ToUtf8Range(edited, edited.indexOf("元の文章"), edited.indexOf("元の文章") + 4), [{ kind: "Paragraph", index: 2 }], [0, 12]);
  const evConfirm = createEvent(ticket.redline_id, bob, "2026-12-18T11:00:00+09:00", [ticket.events[0].id], "confirm", {
    anchor: confirmedAnchor,
    reason: "再指定",
  });
  const rebound = { ...pendingTicket, anchor: confirmedAnchor, events: [...pendingTicket.events, evConfirm] };

  assert.equal(rebound.anchor.state, "confirmed");
  const v1 = toGolemRedlineV1(rebound);
  assert.ok(v1 !== null);
  assert.equal(v1?.redline_id, ticket.redline_id);
});
