import { invoke } from "@tauri-apps/api/core";
import { api } from "./api.ts";
import { addCommand } from "./commands.ts";
import type { Ctx } from "./ctx.ts";
import { holdModal, modalKey } from "./difftab/modal.ts";
import { mountVisualComparison } from "./visual-regression-view.ts";
import type { Comparison } from "./visual-regression.ts";
import { withCause } from "./messages.ts";

const open = (ctx: Ctx) => {
  const dim = document.createElement("div");
  dim.className = "dim";
  dim.innerHTML = `<div class="dialog visual-dialog" role="dialog" aria-modal="true" aria-label="見た目の回帰">
    <header class="visual-heading"><h2 class="mtitle">見た目の回帰</h2>
    <button type="button" class="btn" data-report>visual-diff フォルダを開く</button>
    <button type="button" class="btn" data-pdf>二つの PDF を比較</button>
    <button type="button" class="btn" data-close>閉じる</button></header>
    <p role="status" data-status></p><div class="visual-body" data-body></div>
  </div>`;
  const pickReport = dim.querySelector<HTMLButtonElement>("[data-report]")!;
  const pickPdf = dim.querySelector<HTMLButtonElement>("[data-pdf]")!;
  const status = dim.querySelector<HTMLElement>("[data-status]")!;
  const body = dim.querySelector<HTMLElement>("[data-body]")!;
  const close = holdModal({
    children: () => [...document.body.children] as HTMLElement[],
    append: el => document.body.append(el as HTMLElement),
    active: () => document.activeElement as HTMLElement | null,
  }, dim, pickReport, on => ctx.store.dispatch({ type: "modal", on }));
  let destroy = () => {};
  let active: number | null = null;
  let loading = false;
  const release = (id: number) => void invoke("visual_regression_close", { id }).catch(() => {});

  const end = () => {
    destroy();
    if (active !== null) release(active);
    close();
  };
  const compare = async (source: "report" | "pdf") => {
    if (loading) return;
    loading = pickReport.disabled = pickPdf.disabled = true;
    status.textContent = source === "pdf" ? "PDF を選び、同じ条件で描画します…" : "visual-diff フォルダを選びます…";
    try {
      const result = await invoke<Comparison | null>("visual_regression_open", { source });
      if (!result) { status.textContent = ""; return; }
      if (!dim.isConnected) { release(result.id); return; }
      destroy();
      active = result.id;
      destroy = mountVisualComparison(body, result, api.readBytes);
      status.textContent = "";
    } catch (error) {
      if (dim.isConnected) status.textContent = withCause("error[A15001]: 見た目を比べられませんでした。括弧の中の理由を確かめてから、もう一度「visual-diff フォルダを開く」か「二つの PDF を比較」を押してください", error);
    } finally {
      loading = pickReport.disabled = pickPdf.disabled = false;
    }
  };
  pickReport.onclick = () => void compare("report");
  pickPdf.onclick = () => void compare("pdf");
  dim.querySelector<HTMLButtonElement>("[data-close]")!.onclick = end;
  dim.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      event.preventDefault();
      end();
    } else if (event.key === "Tab") {
      const controls = [...dim.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), select, summary, [tabindex='0']")]
        .filter(control => control.getClientRects().length > 0);
      const next = modalKey(event.key, event.shiftKey, controls.indexOf(document.activeElement as HTMLElement), controls.length);
      if (next && "focus" in next && controls[next.focus]) {
        event.preventDefault();
        controls[next.focus].focus();
      }
    }
  });
};

export const mountVisualRegression = (ctx: Ctx) =>
  addCommand(ctx.commands, {
    id: "view.visualRegression", label: "見た目の回帰", icon: "eye",
    when: state => !state.modal, run: open,
  });
