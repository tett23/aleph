// Types for ADR 0246 redline tickets, events, anchors, recovery journals, and sidebar state.

export type Person = {
  id: string;
  name: string;
  role_label?: string | null;
};

export type CstSegment = {
  kind: string;
  index: number;
};

export type AnchorState = "confirmed" | "pending" | "orphaned" | "missing";

export type Anchor = {
  sha256: string;
  byte_range: [number, number];
  cst_path: CstSegment[];
  relative: [number, number];
  prefix: string;
  exact: string;
  suffix: string;
  fingerprint: string;
  state: AnchorState;
};

export type Reply = {
  author: Person;
  created_at: string;
  body: string;
  parent: string;
};

export type RedlineKind = "suggestion" | "comment" | "query";
export type RedlineStatus = "open" | "accepted" | "rejected";

export type TicketState = {
  target_file: string;
  anchor: Anchor;
  author: Person;
  created_at: string;
  kind: RedlineKind;
  intent: string;
  assignee: string | null;
  status: RedlineStatus;
  thread: Reply[];
  suggestion_text?: string | null;
};

export type EventType =
  | "create"
  | "revise"
  | "respond"
  | "assign"
  | "apply"
  | "resolve"
  | "reject"
  | "reopen"
  | "shift"
  | "confirm"
  | "merge";

export type RedlineEvent = {
  id: string;
  redline_id: string;
  type: EventType;
  actor: Person;
  at: string;
  parents: string[];
  change: Record<string, unknown>;
};

export type RedlineTicket = TicketState & {
  version: 1;
  redline_id: string;
  events: RedlineEvent[];
};

export type QuarantinedTicket = {
  filename: string;
  redline_id: string | null;
  reason: string;
  raw: string;
};

export type RecoveryJournal = {
  redline_id: string;
  target_file: string;
  gm_before_sha256: string;
  gm_after_sha256: string;
  gm_after_text: string;
  ticket_before_sha256: string;
  ticket_after_sha256: string;
  ticket_after_json: string;
};

export type GitTicketHistory = {
  status: "ok" | "uncommitted" | "no_history";
  branch: string | null;
  commit_id: string | null;
  author: string | null;
  author_date: string | null;
  commit_date: string | null;
  diff: string | null;
  blame: string | null;
};

export type SidebarBucket = "unhandled" | "pending" | "resolved";
export type SidebarSort = "location" | "person";
export type SidebarScope = "book" | "file";
export type PersonRoleFilter = "author" | "assignee";

export type SidebarCounts = {
  unhandled: number;
  pending: number;
  resolved: number;
  initial: number;
};

export type RedlineDecoration = {
  redline_id: string;
  kind: RedlineKind;
  status: RedlineStatus;
  fromByte: number;
  toByte: number;
  isDeletion: boolean;
  isInsertion: boolean;
  authorId: string;
  authorName: string;
  colorIndex: number;
  colorHex: string;
};
