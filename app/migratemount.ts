// UI mount for `golem migrate` (docs/adr/0289): command palette entry,
// unsaved-edit check, rule selection with `--check` preview, approval, and problem panel reporting.
import { api } from "./api.ts";
import { withBuildDir } from "./buildlock.ts";
import { addCommands } from "./commands.ts";
import type { Ctx } from "./ctx.ts";
import type { Diagnostic } from "./diag/parse.ts";
import { esc } from "./esc.ts";
import { h } from "./icons.ts";
import { missingFontReruns } from "./libpanel.ts";
import { withCause } from "./messages.ts";
import {
  applyMigration,
  checkMigration,
  parseMigrateList,
  unsavedProjectDocs,
  type MigrateRule,
} from "./migrate.ts";
import { fromGolem, type Problem } from "./problems.ts";
import { allDocs, focused } from "./store.ts";
import { golem } from "./tools.ts";
import { choiceDialog } from "./ui/dom.ts";
import { reloadTree } from "./ui/tree.ts";

const results = new Map<string, Diagnostic[]>();
const lastRules = new Map<string, string[]>();

/** Diagnostics from the last `golem migrate` run or `--check` for a project. */
export const migrateProblems = (project: string): Problem[] =>
  fromGolem(project, "migrate", results.get(project) ?? []);

const setProblems = (ctx: Ctx, project: string, items: Diagnostic[]) => {
  results.set(project, items);
  ctx.refresh(["bottomPanel"]);
};

const promptSaveUnsaved = async (ctx: Ctx, project: string): Promise<boolean> => {
  const unsaved = unsavedProjectDocs(allDocs(ctx.store.get()), project);
  if (unsaved.length === 0) return true;
  const choice = await choiceDialog(
    "未保存の変更があります",
    "ディスク上のファイルを書き換える前に、開いているファイルの変更を保存してください。",
    ["保存して続ける"],
    { escape: true },
  );
  if (choice !== 0) return false;
  await ctx.save(unsaved.map((d) => d.path), { explicit: true });
  return unsavedProjectDocs(allDocs(ctx.store.get()), project).length === 0;
};

const openMigrateDialog = (
  ctx: Ctx,
  project: string,
  rules: MigrateRule[],
): Promise<string[] | null> =>
  new Promise((resolve) => {
    const rowsHtml = rules
      .map(
        (r) => `<label style="display:flex;gap:8px;align-items:flex-start;margin:6px 0;cursor:pointer">
          <input type="checkbox" data-rule="${esc(r.name)}"${r.byDefault ? " checked" : ""}>
          <span><strong>${esc(r.name)}</strong> <span style="opacity:.7">(${esc(r.adr)})</span><br><span style="opacity:.85;font-size:12px">${esc(r.description)}</span></span>
        </label>`,
      )
      .join("");
    const dim = h(`<div class="dim"><div class="dialog"><div class="mtitle">旧記法を移行…</div>
      <div style="max-height:220px;overflow:auto;margin-bottom:10px">${rowsHtml}</div>
      <div data-status style="font-size:12px;margin:8px 0;max-height:140px;overflow:auto">対象を確認しています…</div>
      <div class="mbuttons">
        <span class="btn" data-x>やめる</span>
        <span class="btn" data-check>対象を確認</span>
        <span class="btn pri disabled" data-apply aria-disabled="true">移行を実行</span>
      </div>
    </div></div>`);

    const statusEl = dim.querySelector<HTMLElement>("[data-status]")!;
    const applyBtn = dim.querySelector<HTMLElement>("[data-apply]")!;
    let approvedRules: string[] | null = null;
    let checking = false;
    let closed = false;

    const selectedRules = () =>
      [...dim.querySelectorAll<HTMLInputElement>("input[data-rule]:checked")].map((el) => el.dataset.rule!);

    const setApplyReady = (ready: boolean, selected: string[]) => {
      approvedRules = ready ? selected : null;
      applyBtn.classList.toggle("disabled", !ready);
      applyBtn.setAttribute("aria-disabled", ready ? "false" : "true");
    };

    const done = (v: string[] | null) => {
      if (closed) return;
      closed = true;
      window.removeEventListener("keydown", onKey);
      dim.remove();
      resolve(v);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") done(null);
    };
    window.addEventListener("keydown", onKey);

    const runCheck = async () => {
      if (checking || closed) return;
      const selected = selectedRules();
      setApplyReady(false, []);
      if (selected.length === 0) {
        statusEl.textContent = "規則を一つ以上選んでください。";
        return;
      }
      checking = true;
      statusEl.textContent = "対象を確認しています…";
      try {
        lastRules.set(project, selected);
        const res = await checkMigration(
          (args) =>
            withBuildDir(project, () => golem(ctx, project, args)).catch((e) => ({
              code: -1,
              stdout: "",
              stderr: String(e),
            })),
          selected,
          [],
          project,
        );
        if (closed) return;
        if (res.kind === "clean") {
          setProblems(ctx, project, []);
          statusEl.textContent = "選択した規則では、書き換え対象の旧記法はありませんでした。"; // ADR 0189: not an error text
        } else if (res.kind === "error") {
          setProblems(ctx, project, res.diagnostics);
          ctx.statusActions.problems?.(ctx);
          ctx.notify({
            message: "error[A03215]: 移行できない旧記法または構文エラーがあります。下部パネルの「問題」タブを確認してください。",
            level: "error",
            sticky: true,
          });
          done(null);
        } else {
          setProblems(ctx, project, []);
          statusEl.innerHTML = `<div>書き換え対象（${res.files.length} 件）:</div><ul style="margin:4px 0 0 16px;padding:0">${res.files.map((f) => `<li><code>${esc(f)}</code></li>`).join("")}</ul>`;
          setApplyReady(true, selected);
        }
      } finally {
        checking = false;
      }
    };

    dim.addEventListener("change", (e) => {
      if ((e.target as HTMLElement).matches("input[data-rule]")) setApplyReady(false, []);
    });
    dim.addEventListener("click", (e) => {
      const t = e.target as HTMLElement;
      if (t === dim || t.closest("[data-x]")) return done(null);
      if (t.closest("[data-check]")) return void runCheck();
      if (t.closest("[data-apply]") && approvedRules) return done(approvedRules);
    });
    document.body.append(dim);
    void runCheck();
  });

/** Runs the `golem migrate` workflow for `project` (or the focused/sole project). */
export const runMigrateCommand = async (ctx: Ctx, project?: string): Promise<void> => {
  const targetProject =
    project ?? focused(ctx.store.get())?.project ?? (ctx.projects.length === 1 ? ctx.projects[0] : null);
  if (!targetProject) {
    ctx.toast("移行するプロジェクトを開いてください");
    return;
  }

  if (!(await promptSaveUnsaved(ctx, targetProject))) return;

  const listOut = await withBuildDir(targetProject, () => golem(ctx, targetProject, ["migrate", "--list"]))
    .catch((e) => ({ code: -1, stdout: "", stderr: String(e) }));
  if (listOut.code !== 0) {
    ctx.notify({
      message: withCause("error[A03216]: 移行の規則の一覧を Golem から得られませんでした。設定の「Golem・shem・ktav・Sofel」で Golem を確かめてから、もう一度「旧記法を移行…」を選んでください", listOut.stderr || listOut.stdout),
      level: "error",
      sticky: true,
    });
    return;
  }

  const rules = parseMigrateList(listOut.stdout);
  if (rules.length === 0) {
    ctx.toast("利用可能な移行規則がありません");
    return;
  }

  const selected = await openMigrateDialog(ctx, targetProject, rules);
  if (!selected || selected.length === 0) return;

  lastRules.set(targetProject, selected);
  await applyMigration(
    {
      docs: () => allDocs(ctx.store.get()),
      promptSave: () => promptSaveUnsaved(ctx, targetProject),
      runGolem: (args) =>
        withBuildDir(targetProject, () => golem(ctx, targetProject, args)).catch((e) => ({
          code: -1,
          stdout: "",
          stderr: String(e),
        })),
      readText: (path) => api.readText(path),
      reloadDoc: (path, text) => {
        const ed = ctx.editors.get(path);
        if (ed && ed.text() !== text) (ed.fromOutside ?? ed.setText)?.(text);
        ctx.store.dispatch({ type: "saved", path, text });
      },
      setProblems: (p, items) => setProblems(ctx, p, items),
      openProblems: () => ctx.statusActions.problems?.(ctx),
      notify: (message, level = "info") => void ctx.notify({ message, level, sticky: level === "error" }),
      reloadTree: () => reloadTree(ctx),
    },
    targetProject,
    selected,
  );
};

/** Registers the "旧記法を移行…" command in the command palette. */
export const mountMigrate = (ctx: Ctx) => {
  missingFontReruns.set("migrate", async (c, project) => {
    const rules = lastRules.get(project);
    if (!rules?.length) {
      c.toast("再検査または移行の対象確認を行うと診断が更新されます");
      return;
    }
    const res = await checkMigration(
      (args) =>
        withBuildDir(project, () => golem(c, project, args)).catch((e) => ({
          code: -1,
          stdout: "",
          stderr: String(e),
        })),
      rules,
      [],
      project,
    );
    setProblems(c, project, res.kind === "error" ? res.diagnostics : []);
  });
  addCommands(ctx.commands, {
    id: "project.migrate",
    label: "旧記法を移行…",
    icon: "hammer",
    when: (s) => !!focused(s)?.project || ctx.projects.length === 1,
    run: (c) => void runMigrateCommand(c),
  });
};
