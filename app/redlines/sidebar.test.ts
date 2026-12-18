import test from "node:test";
import assert from "node:assert/strict";
import { computeFingerprint, createEvent, createTicket, newRedlineId } from "./events.ts";
import { createSidebarIndex } from "./sidebar.ts";
import type { Anchor, Person, RedlineKind, RedlineStatus, RedlineTicket } from "./types.ts";

const alice: Person = { id: "alice", name: "Alice" };
const bob: Person = { id: "bob", name: "Bob" };

const makeAnchor = (byteStart: number, state: Anchor["state"] = "confirmed"): Anchor => ({
  sha256: "a".repeat(64),
  byte_range: [byteStart, byteStart + 6],
  cst_path: [{ kind: "Paragraph", index: 0 }],
  relative: [0, 6],
  prefix: "p",
  exact: "引用",
  suffix: "s",
  fingerprint: computeFingerprint("p", "引用", "s"),
  state,
});

const makeTicket = (opts: {
  file: string;
  byteStart: number;
  kind?: RedlineKind;
  status?: RedlineStatus;
  anchorState?: Anchor["state"];
  author?: Person;
  assignee?: string | null;
  replied?: boolean;
}): RedlineTicket => {
  const id = newRedlineId();
  const author = opts.author ?? alice;
  const ticket = createTicket({
    redlineId: id,
    target_file: opts.file,
    anchor: makeAnchor(opts.byteStart, opts.anchorState ?? "confirmed"),
    author,
    created_at: "2026-12-18T10:00:00+09:00",
    kind: opts.kind ?? "comment",
    intent: "intent",
    assignee: opts.assignee ?? null,
    suggestion_text: opts.kind === "suggestion" ? "new" : undefined,
  });
  let head = ticket.events[0].id;
  if (opts.replied) {
    const ev = createEvent(id, bob, "2026-12-18T10:01:00+09:00", [head], "respond", {
      reply: { author: bob, created_at: "2026-12-18T10:01:00+09:00", body: "ok", parent: head },
    });
    ticket.events.push(ev);
    ticket.thread.push(ev.change.reply as never);
    head = ev.id;
  }
  if (opts.status === "accepted") {
    const ev = createEvent(id, bob, "2026-12-18T10:02:00+09:00", [head], "resolve", { reason: "done" });
    ticket.events.push(ev);
    ticket.status = "accepted";
  } else if (opts.status === "rejected") {
    const ev = createEvent(id, bob, "2026-12-18T10:02:00+09:00", [head], "reject", { reason: "no" });
    ticket.events.push(ev);
    ticket.status = "rejected";
  }
  return ticket;
};

test("ADR 0246 I2: adr0246_i2_sidebar counts 12 unhandled, 3 pending, 28 resolved, initial 15, and matches full recompute", () => {
  const index = createSidebarIndex(["ch01.gm", "ch02.gm"]);

  // 12 unhandled (open, confirmed, not unanswered query)
  for (let i = 0; i < 12; i++) {
    index.upsert(makeTicket({
      file: i < 6 ? "ch01.gm" : "ch02.gm",
      byteStart: i * 10,
      kind: "comment",
      status: "open",
      author: i % 2 === 0 ? alice : bob,
      assignee: i % 3 === 0 ? "bob" : "alice",
    }));
  }
  // 3 pending: 1 unconfirmed open, 1 unanswered open query, 1 accepted needing re-verification
  const p1 = makeTicket({ file: "ch01.gm", byteStart: 200, kind: "comment", status: "open", anchorState: "pending", assignee: "bob" });
  const p2 = makeTicket({ file: "ch01.gm", byteStart: 210, kind: "query", status: "open", anchorState: "confirmed", replied: false, assignee: "bob" });
  const p3 = makeTicket({ file: "ch02.gm", byteStart: 220, kind: "suggestion", status: "accepted", anchorState: "pending", assignee: "alice" });
  index.upsert(p1);
  index.upsert(p2);
  index.upsert(p3);

  // 28 resolved (accepted confirmed or rejected)
  for (let i = 0; i < 28; i++) {
    index.upsert(makeTicket({
      file: i < 14 ? "ch01.gm" : "ch02.gm",
      byteStart: 300 + i * 10,
      kind: "comment",
      status: i % 2 === 0 ? "accepted" : "rejected",
      anchorState: "confirmed",
    }));
  }

  const counts = index.counts({ scope: "book", currentFile: "ch01.gm" });
  assert.equal(counts.unhandled, 12);
  assert.equal(counts.pending, 3);
  assert.equal(counts.resolved, 28);
  assert.equal(counts.initial, 15);

  // Initial view shows unhandled + pending = 15
  const initialList = index.query({
    scope: "book",
    currentFile: "ch01.gm",
    statuses: ["unhandled", "pending"],
    personRole: "assignee",
    personId: null,
    sort: "location",
  });
  assert.equal(initialList.items.length, 15);

  // Pre-person-filter counts preserved on person buttons
  assert.equal(initialList.personCounts.get("bob")! + initialList.personCounts.get("alice")!, 15);

  // Location sort places ch01.gm before ch02.gm
  const ch2Idx = initialList.items.findIndex((x) => x.ticket.target_file === "ch02.gm");
  const lastCh1Idx = initialList.items.map((x) => x.ticket.target_file).lastIndexOf("ch01.gm");
  assert.ok(lastCh1Idx < ch2Idx);

  // Incremental update matches full recompute after resolving p2 and reopening one resolved
  index.upsert({ ...p2, status: "accepted" });
  const afterCounts = index.counts({ scope: "book", currentFile: "ch01.gm" });
  assert.equal(afterCounts.pending, 2);
  assert.equal(afterCounts.resolved, 29);
  assert.equal(afterCounts.unhandled, 12);
  assert.equal(index.verifyIncrementalMatchesFull(), true);
});
