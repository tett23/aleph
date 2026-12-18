import test from "node:test";
import assert from "node:assert/strict";
import { canonicalJson, sha256HexSync } from "./jcs.ts";
import {
  computeEventId,
  computeFingerprint,
  createEvent,
  createTicket,
  mergeEventLists,
  newRedlineId,
  parseTicketJson,
  replayEvents,
} from "./events.ts";
import type { Anchor, Person, RedlineEvent, TicketState } from "./types.ts";

const alice: Person = { id: "alice", name: "Alice", role_label: "編集" };
const bob: Person = { id: "bob", name: "Bob", role_label: "校閲" };

const makeAnchor = (exact: string, start = 0): Anchor => ({
  sha256: "a".repeat(64),
  byte_range: [start, start + new TextEncoder().encode(exact).length],
  cst_path: [{ kind: "Paragraph", index: 0 }],
  relative: [0, new TextEncoder().encode(exact).length],
  prefix: "前の文",
  exact,
  suffix: "後の文",
  fingerprint: computeFingerprint("前の文", exact, "後の文"),
  state: "confirmed",
});

test("ADR 0246 I2: adr0246_i2_merge deduplicates events, preserves both replies, and detects conflicts regardless of order", () => {
  const id = newRedlineId();
  assert.match(id, /^rl-[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

  const initial: TicketState = {
    target_file: "ch01.gm",
    anchor: makeAnchor("誤字"),
    author: alice,
    created_at: "2026-12-18T10:00:00+09:00",
    kind: "suggestion",
    intent: "表記統一",
    assignee: "bob",
    status: "open",
    thread: [],
    suggestion_text: "正字",
  };

  const evCreate = createEvent(id, alice, "2026-12-18T10:00:00+09:00", [], "create", initial);
  const evReplyA = createEvent(id, alice, "2026-12-18T10:01:00+09:00", [evCreate.id], "respond", {
    reply: { author: alice, created_at: "2026-12-18T10:01:00+09:00", body: "確認お願いします", parent: evCreate.id },
  });
  const evReplyB = createEvent(id, bob, "2026-12-18T10:02:00+09:00", [evCreate.id], "respond", {
    reply: { author: bob, created_at: "2026-12-18T10:02:00+09:00", body: "承知しました", parent: evCreate.id },
  });

  // Merging in different orders deduplicates identical events and keeps both replies
  const merged1 = mergeEventLists([evCreate, evReplyA], [evCreate, evReplyB]);
  const merged2 = mergeEventLists([evReplyB, evCreate], [evReplyA, evCreate]);
  assert.equal(merged1.length, 3);
  assert.equal(merged2.length, 3);

  const r1 = replayEvents(id, merged1);
  const r2 = replayEvents(id, merged2);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  if (r1.ok && r2.ok) {
    assert.equal(r1.state.thread.length, 2);
    assert.deepEqual(r1.state.thread, r2.state.thread);
    // Concurrent replies do not conflict on state fields, though >1 tip exists
    assert.equal(r1.heads.length, 2);
  }

  // Concurrent revise vs apply requires explicit 2-parent merge
  const evRevise = createEvent(id, alice, "2026-12-18T10:03:00+09:00", [evReplyA.id], "revise", {
    suggestion_text: "別案",
  });
  const evApply = createEvent(id, bob, "2026-12-18T10:04:00+09:00", [evReplyB.id], "apply", {
    before: "a".repeat(64),
    after: "b".repeat(64),
    old: initial.anchor,
    new: makeAnchor("正字"),
  });
  const conflictedReplay = replayEvents(id, [evCreate, evReplyA, evReplyB, evRevise, evApply]);
  assert.equal(conflictedReplay.ok, true);
  if (conflictedReplay.ok) {
    assert.equal(conflictedReplay.conflicted, true);
  }

  // Explicit 2-parent merge with sorted unique parents resolves the conflict
  const parents = [evRevise.id, evApply.id].sort();
  const mergedState: TicketState = { ...initial, status: "accepted", thread: [evReplyA.change.reply as never, evReplyB.change.reply as never], suggestion_text: "別案" };
  const evMerge = createEvent(id, bob, "2026-12-18T10:05:00+09:00", parents, "merge", { state: mergedState });
  const resolvedReplay = replayEvents(id, [evCreate, evReplyA, evReplyB, evRevise, evApply, evMerge]);
  assert.equal(resolvedReplay.ok, true);
  if (resolvedReplay.ok) {
    assert.equal(resolvedReplay.conflicted, false);
    assert.equal(resolvedReplay.state.status, "accepted");
    assert.equal(resolvedReplay.heads.length, 1);
  }
});

test("ADR 0246 I2: RFC 8785 canonical JSON and quarantine of corrupted or tampered tickets", () => {
  assert.equal(canonicalJson({ b: 1, a: [true, null, "x"] }), '{"a":[true,null,"x"],"b":1}');
  assert.equal(sha256HexSync(new TextEncoder().encode("abc")).length, 64);

  const id = newRedlineId();
  const ticket = createTicket({
    redlineId: id,
    target_file: "ch01.gm",
    anchor: makeAnchor("テスト"),
    author: alice,
    created_at: "2026-12-18T10:00:00+09:00",
    kind: "comment",
    intent: "確認",
    assignee: null,
  });

  const validJson = JSON.stringify(ticket, null, 2);
  const parsed = parseTicketJson(`${id}.json`, validJson);
  assert.equal(parsed.ok, true);

  // Tampered event hash -> quarantined
  const tamperedEvent: RedlineEvent = { ...ticket.events[0], id: "0".repeat(64) };
  const tamperedJson = JSON.stringify({ ...ticket, events: [tamperedEvent] });
  const pTampered = parseTicketJson(`${id}.json`, tamperedJson);
  assert.equal(pTampered.ok, false);

  // Conflict markers -> quarantined
  const pConflictMarkers = parseTicketJson(`${id}.json`, `<<<<<<< HEAD\n${validJson}\n=======\n${validJson}\n>>>>>>> branch`);
  assert.equal(pConflictMarkers.ok, false);

  // Filename mismatch -> quarantined
  const pMismatch = parseTicketJson("rl-other.json", validJson);
  assert.equal(pMismatch.ok, false);

  // Recomputed event ID matches
  const { id: _ignored, ...withoutId } = ticket.events[0];
  assert.equal(computeEventId(withoutId), ticket.events[0].id);
});
