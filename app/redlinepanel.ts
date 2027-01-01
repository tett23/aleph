// Redlines sidebar panel ("校閲・赤字"), commands, and ticket I/O (docs/adr/0246).
import { api } from "./api.ts";
import { addCommands } from "./commands.ts";
import type { Ctx } from "./ctx.ts";
import { esc } from "./esc.ts";
import { gitOperation, type GitRedlineHistory } from "./git-ipc.ts";
import { withCause } from "./messages.ts";
import { basename, rel } from "./path.ts";
import { byteToLineCol, createAnchor, utf16ToUtf8Range, utf8ToUtf16Range } from "./redlines/anchor.ts";
import { parseTicketJson, createTicket } from "./redlines/events.ts";
import { sha256TextHexSync } from "./redlines/jcs.ts";
import { createSidebarIndex } from "./redlines/sidebar.ts";
import type {
  Person,
  PersonRoleFilter,
  QuarantinedTicket,
  RecoveryJournal,
  RedlineKind,
  RedlineTicket,
  SidebarBucket,
  SidebarScope,
  SidebarSort,
} from "./redlines/types.ts";
import {
  applySuggestionAtomic,
  authorColor,
  buildRedlineDecorations,
  confirmAnchor,
  recoverPendingJournal,
  rejectTicket,
  replyTicket,
  resolveTicket,
} from "./redlines/workflow.ts";
import { focused } from "./store.ts";
import { projectOf } from "./workspace.ts";

type PanelUiState = {
  scope: SidebarScope;
  statuses: SidebarBucket[];
  personRole: PersonRoleFilter;
  personId: string | null;
  sort: SidebarSort;
  suggestMode: boolean;
  selectedId: string | null;
};

const uiState: PanelUiState = {
  scope: "book",
  statuses: ["unhandled", "pending"],
  personRole: "author",
  personId: null,
  sort: "location",
  suggestMode: false,
  selectedId: null,
};

const index = createSidebarIndex();
const quarantined = new Map<string, QuarantinedTicket>();
const gitHistoryCache = new Map<string, GitRedlineHistory>();
let loadedProject: string | null = null;

const nowRfc3339 = (): string => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const abs = Math.abs(off);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
};

const currentActor = (): Person => ({ id: "local-user", name: "編集者", role_label: null });

const redlinesDirOf = (project: string) => `${project}/.golem/redlines`;

export const isSuggestMode = () => uiState.suggestMode;

export const loadProjectRedlines = async (project: string): Promise<void> => {
  loadedProject = project;
  quarantined.clear();
  for (const entry of index.all()) index.remove(entry.ticket.redline_id);
  const dir = redlinesDirOf(project);
  const files = await api.listDir(dir).catch(() => [] as string[]);

  // Recover any pending journals before loading tickets
  for (const name of files) {
    if (!name.endsWith(".pending.json")) continue;
    const rawJournal = await api.readText(`${dir}/${name}`).catch(() => "");
    if (!rawJournal) continue;
    try {
      const journal = JSON.parse(rawJournal) as RecoveryJournal;
      const gmPath = `${project}/${journal.target_file}`;
      const ticketPath = `${dir}/${journal.redline_id}.json`;
      const gmText = await api.readText(gmPath).catch(() => "");
      const ticketText = await api.readText(ticketPath).catch(() => "");
      const outcome = recoverPendingJournal(journal, gmText, ticketText);
      if (outcome.status === "complete_ticket" || outcome.status === "complete_both") {
        await api.writeText(ticketPath, journal.ticket_after_json);
      }
      if (outcome.status === "complete_gm" || outcome.status === "complete_both") {
        await api.writeText(gmPath, journal.gm_after_text);
      }
      if (outcome.status !== "conflict") {
        await api.removePath(`${dir}/${name}`).catch(() => {});
      }
    } catch {
      // Leave unreadable journal for preflight/manual inspection
    }
  }

  for (const name of files) {
    if (!name.endsWith(".json") || name.endsWith(".pending.json")) continue;
    const raw = await api.readText(`${dir}/${name}`).catch(() => "");
    const parsed = parseTicketJson(name, raw);
    if (parsed.ok) {
      index.upsert(parsed.ticket, parsed.conflicted);
    } else {
      quarantined.set(name, parsed.quarantined);
    }
  }
};

const saveTicket = async (project: string, ticket: RedlineTicket): Promise<void> => {
  const dir = redlinesDirOf(project);
  await api.makeDir(dir).catch(() => {});
  await api.writeText(`${dir}/${ticket.redline_id}.json`, JSON.stringify(ticket, null, 2) + "\n");
  index.upsert(ticket, false);
};

export const createRedlineFromSelection = async (ctx: Ctx, kind: RedlineKind, intent: string): Promise<void> => {
  const s = ctx.store.get();
  const doc = focused(s);
  if (!doc) return;
  const project = doc.project ?? projectOf(doc.path, s.workspaces) ?? s.workspace;
  if (!project) return;
  const editor = ctx.editors.get(doc.path);
  const sel = editor?.range() ?? { from: 0, to: 0 };
  const text = editor?.text() ?? doc.text;
  const byteRange = utf16ToUtf8Range(text, sel.from, sel.to);
  const sha = sha256TextHexSync(text);
  const targetFile = rel(project, doc.path);
  const anchor = createAnchor(text, sha, byteRange, [], byteRange, "confirmed");
  const ticket = createTicket({
    target_file: targetFile,
    anchor,
    author: currentActor(),
    created_at: nowRfc3339(),
    kind,
    intent: intent.trim() || (kind === "query" ? "確認依頼" : "コメント"),
    assignee: null,
  });
  await saveTicket(project, ticket);
  uiState.selectedId = ticket.redline_id;
  ctx.store.dispatch({ type: "sidebarPanel", panel: "redlines" });
  ctx.refresh(["sidebar"]);
};

const KIND_TEXT: Record<RedlineKind, string> = {
  suggestion: "提案",
  comment: "コメント",
  query: "確認依頼",
};

const STATE_TEXT: Record<string, string> = {
  confirmed: "確定",
  pending: "確認待ち",
  orphaned: "削除位置",
  missing: "位置不明",
};

const formatGitSummary = (h: GitRedlineHistory | undefined): string => {
  if (!h || h.status === "no_history") return "履歴なし";
  if (h.status === "uncommitted") return "未コミット";
  return `${h.branch ?? "-"} / ${(h.commitId ?? "").slice(0, 7)} / ${h.author ?? "-"}`;
};

const jumpToTicket = async (ctx: Ctx, project: string, ticket: RedlineTicket) => {
  uiState.selectedId = ticket.redline_id;
  const abs = `${project}/${ticket.target_file}`;
  if (ticket.anchor.state !== "confirmed") {
    ctx.notify({ message: `位置が未確定（${STATE_TEXT[ticket.anchor.state] ?? ticket.anchor.state}）のため確認画面を開きます`, level: "info" });
    ctx.refresh(["sidebar"]);
    return;
  }
  await ctx.open([abs]);
  const ed = ctx.editors.get(abs);
  if (ed) {
    const text = ed.text();
    const [from, to] = utf8ToUtf16Range(text, ticket.anchor.byte_range[0], ticket.anchor.byte_range[1]);
    ed.select?.(from, to);
    ed.focus();
  }
  ctx.refresh(["sidebar"]);
};

const renderPanel = async (el: HTMLElement, ctx: Ctx) => {
  const s = ctx.store.get();
  const doc = focused(s);
  const project = doc?.project ?? s.workspace;
  if (!project) {
    el.innerHTML = `<div class="empty-state">プロジェクトを開くと赤字が表示されます</div>`;
    return;
  }
  if (loadedProject !== project) {
    await loadProjectRedlines(project);
  }

  const currentFile = doc ? rel(project, doc.path) : null;
  const result = index.query({
    scope: uiState.scope,
    currentFile,
    statuses: uiState.statuses,
    personRole: uiState.personRole,
    personId: uiState.personId,
    sort: uiState.sort,
  });

  const statusActive = (b: SidebarBucket) => uiState.statuses.includes(b);

  const cardsHtml = result.items
    .map(({ ticket, conflicted }) => {
      const color = authorColor(ticket.author.id);
      const docText = doc && rel(project, doc.path) === ticket.target_file ? doc.text : "";
      const lineNum = docText ? byteToLineCol(docText, ticket.anchor.byte_range[0]).line + 1 : 1;
      const gitHist = gitHistoryCache.get(ticket.redline_id);
      const isSelected = uiState.selectedId === ticket.redline_id;

      return `<div class="redline-card${isSelected ? " selected" : ""}" data-rl="${esc(ticket.redline_id)}" tabindex="0">
        <div class="redline-card-head">
          <span class="redline-author-dot" style="background:${color.hex}"></span>
          <strong>${esc(ticket.author.name)}</strong>
          ${ticket.author.role_label ? `<span class="redline-role">${esc(ticket.author.role_label)}</span>` : ""}
          <span class="redline-kind">${esc(KIND_TEXT[ticket.kind])}</span>
          <span class="redline-state">${esc(conflicted ? "競合" : STATE_TEXT[ticket.anchor.state] ?? ticket.anchor.state)}</span>
        </div>
        <div class="redline-meta">${esc(basename(ticket.target_file))}:${lineNum} · ${esc(ticket.created_at)}</div>
        <div class="redline-intent">${esc(ticket.intent)}</div>
        <div class="redline-quote">「${esc(ticket.anchor.exact)}」${ticket.kind === "suggestion" ? ` → 「${esc(ticket.suggestion_text ?? "")}」` : ""}</div>
        <div class="redline-git">Git: ${esc(formatGitSummary(gitHist))}</div>
        <div class="redline-actions">
          ${ticket.status === "open" && ticket.kind === "suggestion" ? `<button type="button" data-rl-act="apply" data-rl="${esc(ticket.redline_id)}">反映</button>` : ""}
          ${ticket.status === "open" && ticket.kind !== "suggestion" ? `<button type="button" data-rl-act="resolve" data-rl="${esc(ticket.redline_id)}">解決</button>` : ""}
          ${ticket.status === "open" ? `<button type="button" data-rl-act="reject" data-rl="${esc(ticket.redline_id)}">却下</button>` : ""}
          ${ticket.anchor.state !== "confirmed" ? `<button type="button" data-rl-act="confirm" data-rl="${esc(ticket.redline_id)}">再指定</button>` : ""}
          <button type="button" data-rl-act="reply" data-rl="${esc(ticket.redline_id)}">返信</button>
          <button type="button" data-rl-act="git" data-rl="${esc(ticket.redline_id)}">履歴</button>
        </div>
      </div>`;
    })
    .join("");

  const personButtonsHtml = [...result.personCounts.entries()]
    .map(([pid, count]) => `<button type="button" class="seg-btn${uiState.personId === pid ? " on" : ""}" data-rl-person="${esc(pid)}">${esc(pid === "__unassigned__" ? "未割当" : pid)} (${count})</button>`)
    .join("");

  el.innerHTML = `<div class="redline-panel">
    <div class="redline-toolbar">
      <button type="button" class="seg-btn${uiState.scope === "book" ? " on" : ""}" data-rl-scope="book">本全体</button>
      <button type="button" class="seg-btn${uiState.scope === "file" ? " on" : ""}" data-rl-scope="file">現在のファイル</button>
      <button type="button" class="seg-btn${uiState.suggestMode ? " on" : ""}" data-rl-suggest>提案モード: ${uiState.suggestMode ? "オン" : "オフ"}</button>
    </div>
    <div class="redline-counts">
      <button type="button" class="seg-btn${statusActive("unhandled") ? " on" : ""}" data-rl-status="unhandled">未対応 (${result.counts.unhandled})</button>
      <button type="button" class="seg-btn${statusActive("pending") ? " on" : ""}" data-rl-status="pending">確認待ち (${result.counts.pending})</button>
      <button type="button" class="seg-btn${statusActive("resolved") ? " on" : ""}" data-rl-status="resolved">解決済み (${result.counts.resolved})</button>
    </div>
    <div class="redline-filters">
      <button type="button" class="seg-btn${uiState.personRole === "author" ? " on" : ""}" data-rl-role="author">起票者</button>
      <button type="button" class="seg-btn${uiState.personRole === "assignee" ? " on" : ""}" data-rl-role="assignee">対応担当者</button>
      <button type="button" class="seg-btn${uiState.sort === "location" ? " on" : ""}" data-rl-sort="location">場所</button>
      <button type="button" class="seg-btn${uiState.sort === "person" ? " on" : ""}" data-rl-sort="person">人</button>
    </div>
    <div class="redline-persons">
      <button type="button" class="seg-btn${uiState.personId === null ? " on" : ""}" data-rl-person="">全員 (${result.counts.initial})</button>
      ${personButtonsHtml}
    </div>
    ${quarantined.size > 0 ? `<div class="redline-quarantine">隔離中のチケット: ${quarantined.size} 件</div>` : ""}
    <div class="redline-list">${cardsHtml || `<div class="empty-state">該当する赤字はありません</div>`}</div>
  </div>`;

  el.onclick = async (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (btn) {
      if (btn.dataset.rlScope) {
        uiState.scope = btn.dataset.rlScope as SidebarScope;
        return ctx.refresh(["sidebar"]);
      }
      if (btn.dataset.rlSuggest !== undefined) {
        uiState.suggestMode = !uiState.suggestMode;
        return ctx.refresh(["sidebar"]);
      }
      if (btn.dataset.rlStatus) {
        const b = btn.dataset.rlStatus as SidebarBucket;
        uiState.statuses = uiState.statuses.includes(b)
          ? uiState.statuses.filter((x) => x !== b)
          : [...uiState.statuses, b];
        return ctx.refresh(["sidebar"]);
      }
      if (btn.dataset.rlRole) {
        uiState.personRole = btn.dataset.rlRole as PersonRoleFilter;
        uiState.personId = null;
        return ctx.refresh(["sidebar"]);
      }
      if (btn.dataset.rlSort) {
        uiState.sort = btn.dataset.rlSort as SidebarSort;
        return ctx.refresh(["sidebar"]);
      }
      if (btn.dataset.rlPerson !== undefined) {
        uiState.personId = btn.dataset.rlPerson || null;
        return ctx.refresh(["sidebar"]);
      }
      const act = btn.dataset.rlAct;
      const rlId = btn.dataset.rl;
      if (act && rlId) {
        const entry = index.get(rlId);
        if (!entry) return;
        const ticket = entry.ticket;
        const dir = redlinesDirOf(project);
        const gmPath = `${project}/${ticket.target_file}`;
        const ticketPath = `${dir}/${ticket.redline_id}.json`;
        const journalPath = `${dir}/${ticket.redline_id}.pending.json`;

        if (act === "apply") {
          await applySuggestionAtomic(ticket, currentActor(), nowRfc3339(), {
            readGm: () => api.readText(gmPath),
            writeGm: (txt) => api.writeText(gmPath, txt),
            readTicket: () => api.readText(ticketPath),
            writeTicket: (json) => api.writeText(ticketPath, json),
            writeJournal: (j) => api.writeText(journalPath, JSON.stringify(j)),
            removeJournal: () => api.removePath(journalPath),
          }).then(async (res) => {
            if (res.ok) {
              index.upsert(res.ticket, false);
              ctx.editors.get(gmPath)?.fromOutside?.(res.gmText);
            } else {
              ctx.notify({ message: withCause("error[A01081]: 赤字の案を原稿に反映できませんでした。原稿の今の文と赤字の状態を確かめてから、もう一度「反映」を押してください", res.reason), level: "error" });
            }
          });
        } else if (act === "resolve") {
          await saveTicket(project, resolveTicket(ticket, currentActor(), nowRfc3339(), "解決"));
        } else if (act === "reject") {
          await saveTicket(project, rejectTicket(ticket, currentActor(), nowRfc3339(), "却下"));
        } else if (act === "reply") {
          await saveTicket(project, replyTicket(ticket, currentActor(), nowRfc3339(), "確認しました"));
        } else if (act === "confirm") {
          const gmText = ctx.editors.get(gmPath)?.text() ?? (await api.readText(gmPath).catch(() => ""));
          const edRange = ctx.editors.get(gmPath)?.range() ?? { from: 0, to: 0 };
          const br = utf16ToUtf8Range(gmText, edRange.from, edRange.to);
          const nextAnchor = createAnchor(gmText, sha256TextHexSync(gmText), br, ticket.anchor.cst_path, ticket.anchor.relative, "confirmed");
          await saveTicket(project, confirmAnchor(ticket, currentActor(), nowRfc3339(), nextAnchor, "再指定"));
        } else if (act === "git") {
          const hist = await gitOperation(project, "redlineHistory", { path: ticket.target_file }).catch(() => ({
            status: "no_history" as const,
            branch: null,
            commitId: null,
            author: null,
            authorDate: null,
            commitDate: null,
            diff: null,
            blame: null,
          }));
          gitHistoryCache.set(ticket.redline_id, hist);
        }
        return ctx.refresh(["sidebar"]);
      }
    }

    const card = (e.target as HTMLElement).closest<HTMLElement>(".redline-card");
    if (card?.dataset.rl) {
      const entry = index.get(card.dataset.rl);
      if (entry) await jumpToTicket(ctx, project, entry.ticket);
    }
  };
};

export const mountRedlines = (ctx: Ctx) => {
  ctx.sidebar.redlines = {
    icon: "square-pen",
    title: "校閲・赤字",
    render: (el, c) => renderPanel(el, c),
  };

  addCommands(
    ctx.commands,
    {
      id: "view.sidebar.redlines",
      label: "校閲・赤字",
      icon: "square-pen",
      when: () => true,
      run: (c) => c.store.dispatch({ type: "sidebarPanel", panel: "redlines" }),
    },
    {
      id: "redline.toggleSuggestMode",
      label: "赤字：提案モードを切り替え",
      icon: "square-pen",
      when: (st) => !!focused(st),
      run: (c) => {
        uiState.suggestMode = !uiState.suggestMode;
        c.refresh(["sidebar"]);
      },
    },
    {
      id: "redline.comment",
      label: "赤字：コメントを付ける",
      icon: "sticky-note",
      when: (st) => !!focused(st),
      run: (c) => createRedlineFromSelection(c, "comment", "コメント"),
    },
    {
      id: "redline.query",
      label: "赤字：確認依頼を付ける",
      icon: "circle-help",
      when: (st) => !!focused(st),
      run: (c) => createRedlineFromSelection(c, "query", "確認依頼"),
    },
  );
};

export { buildRedlineDecorations };
