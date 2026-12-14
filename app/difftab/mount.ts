import { activeSnapshot, drawSnapshot } from "./snapshot-view.ts";
// The diff tab (docs/adr/0088): the workspace's changes against the last commit (HEAD), read while
// the tab is shown in its pane, and the command view.diff that shows it. Also what runs before the
// assistant's edit is applied: the decision, the modal dialogs and the commit. That function is
// exported for the assistant's tab of docs/adr/0081, which will call it before its "適用".
import { addCommands } from "../commands.ts";
import type { Ctx } from "../ctx.ts";
import { diffDestination, openFromDiff } from "../docs.ts";
import { commit, committed } from "../gitpanel.ts";
import { dispatchKey } from "../keybind.ts";
import { allDocs, diffAvailable, dirty, type Doc } from "../store.ts";
import { gitOperation } from "../git-ipc.ts";
import { applyDecision, commitMessage, hasChanges } from "./apply.ts";
import { commitBeforeApplyDialog, irreversibleApplyDialog } from "./modal.ts";
import { revokeDiffFrame, validDiffKey } from "./frame.ts";
import { drawWorkspaceDiff, nextGeneration } from "./workspace-draw.ts";
import { readWorkspaceDiff } from "./workspace-read.ts";

/** Relay only the live diff frame's keyboard request to the window dispatcher. */
const relayDiffKey = (ctx: Ctx, body: HTMLElement, request: unknown, current: () => boolean): boolean => {
  const owner = body.closest<HTMLElement>(".tabview.diff-tab");
  if (!current() || !body.isConnected || !owner || owner.hidden) return false;
  const sourcePane = Number(owner.dataset.pane);
  const sourceId = Number(owner.dataset.tabId);
  if (!ctx.store.get().panes[sourcePane]?.tabs.some((tab) => tab.id === sourceId && tab.diff)) return false;
  if (request && typeof request === "object" && (request as { type?: unknown }).type === "activate-pane") {
    ctx.store.dispatch({ type: "selectPane", pane: sourcePane });
    return true;
  }
  const key = validDiffKey(request);
  if (!key) return false;
  if (ctx.store.get().pane === sourcePane) dispatchKey(ctx, new KeyboardEvent("keydown", key), false);
  return true;
};

/** The main window's diff tab: the store's workspace, its keys relayed, its links opened in the main window's panes. */
const load = (ctx: Ctx, head: HTMLElement, body: HTMLElement) => {
  const ws = ctx.store.get().workspace;
  const owned = () => {
    const owner = body.closest<HTMLElement>(".tabview.diff-tab");
    return !!owner && !owner.hidden;
  };
  return drawWorkspaceDiff(head, body, ws, {
    read: readWorkspaceDiff,
    current: () => ctx.store.get().workspace === ws,
    relay: (request, current) => relayDiffKey(ctx, body, request, current),
    open: (path, newTab, current) => {
      const owner = body.closest<HTMLElement>(".tabview.diff-tab");
      if (!owner || !owned() || !ws) return;
      const sourcePane = Number(owner.dataset.pane);
      const sourceId = Number(owner.dataset.tabId);
      const plot = path.endsWith("/plot.csv") && ctx.projects.includes(path.slice(0, -"/plot.csv".length));
      const destination = diffDestination(ctx.store.get(), sourcePane, sourceId, path, plot);
      if (destination) void openFromDiff(ctx, path, ws, destination, newTab, () => current() && owned());
    },
  });
};

/** The diff tab shown in its pane, read again; nothing when it is not shown. */
const reloadShown = (ctx: Ctx) => {
  if (activeSnapshot(ctx.store.get())) return;
  const el = document.querySelector<HTMLElement>(".tabview.diff-tab:not([hidden])");
  if (el) ctx.view.diffTab?.(el.querySelector<HTMLElement>(".dhead")!, el.querySelector<HTMLElement>(".dbody")!, ctx);
};

export const mountDiffTab = (ctx: Ctx) => {
  ctx.view.pauseDiffTab = revokeDiffFrame;
  ctx.view.closeDiffTab = revokeDiffFrame;
  ctx.view.diffTab = (head, body) => {
    const snapshot = activeSnapshot(ctx.store.get());
    if (snapshot) {
      nextGeneration(body);
      drawSnapshot(ctx, head, body, snapshot, (request) => { relayDiffKey(ctx, body, request, () => activeSnapshot(ctx.store.get()) === snapshot); });
    } else {
      void load(ctx, head, body);
    }
  };

  addCommands(ctx.commands, { id: "view.diff", label: "差分", icon: "git-compare", when: diffAvailable, run: (c) => c.store.dispatch({ type: "showDiff" }) });

  // read again when Git's state changes while the tab is shown: a save, a commit, FSEvents (docs/adr/0063)
  ctx.gitChanged.push(() => reloadShown(ctx));
  committed.push(() => reloadShown(ctx));
  let timer = 0;
  ctx.store.subscribe((s, prev) => {
    const saved = allDocs(s).some((d) => allDocs(prev).find((x) => x.path === d.path && x.saved !== d.saved));
    if (!saved) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => reloadShown(ctx), 500);
  });
};

/**
 * Run before the assistant's edit is applied, once the edit was found to fit the text (docs/adr/0088):
 * decides which dialog to show, shows it, and commits the workspace's changes when asked. Resolves to
 * "apply" to apply, "cancel" to leave the edit as it is, or "unapplicable" when, after the commit,
 * the edit no longer fits (`applicable` checks that again); the caller then gives the reason as before.
 */
export const prepareApply = async (ctx: Ctx, doc: Doc, applicable: () => boolean): Promise<"apply" | "cancel" | "unapplicable"> => {
  const ws = ctx.store.get().workspace;
  const repo = ws ? await gitOperation(ws, "repository", {}).catch(() => null) : null;
  let changed: boolean | null = null;
  if (ws && repo) {
    const entries = await gitOperation(ws, "status", {}).catch(() => null);
    const unsaved = allDocs(ctx.store.get()).filter((d) => d.workspace === ws && dirty(d)).length;
    if (entries) changed = hasChanges(unsaved, entries.length);
  }
  const decision = applyDecision({ git: true, repo: !!repo, inWorkspace: !!ws && doc.workspace === ws, changed });
  if (decision === "apply") return "apply";
  if (decision === "irreversible") return (await irreversibleApplyDialog(ctx.store)) === "apply" ? "apply" : "cancel";
  const answer = await commitBeforeApplyDialog(ctx.store);
  if (answer !== "commit") return answer;
  // the dialog is closed; the workspace's sheets are saved and its changes alone committed; a failure is notified
  if (!(await commit(ctx, ws!, commitMessage(new Date()), { here: true }))) return "cancel";
  return applicable() ? "apply" : "unapplicable";
};
