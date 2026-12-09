// The experiment of checking with panini (docs/adr/0223): the settings' section
// 「panini」 of the group 「実験的な機能」 (the toggle, panini's path with its reload, a note;
// docs/adr/0225, docs/adr/0227) and the sheet check that runs panini_lint at the
// times of the writing checks in both editors (docs/adr/0227). The rules are in panini.ts.
import { api } from "./api.ts";
import { adopt } from "./config.ts";
import type { Ctx } from "./ctx.ts";
import { esc } from "./esc.ts";
import { resetEnabled } from "./golem-reload.ts";
import { changePaniniPath, createPanini, PANINI_KINDS, reloadPanini } from "./panini.ts";
import { item, toggle } from "./ui/item.ts";
import { EXPERIMENTAL_GROUP, EXPERIMENTAL_NOTE } from "./ui/settings-nav.ts";

export const mountPanini = (ctx: Ctx) => {
  // the last failure's text, shown in the section until a run succeeds
  let error: string | null = null;
  let section: HTMLElement | null = null;
  const errorHtml = () => (error ? `<span class="ng">${esc(error)}</span>` : "");
  const failed = (message: string | null) => {
    error = message;
    const slot = section?.isConnected ? section.querySelector<HTMLElement>("[data-panini-error]") : null;
    if (slot) slot.innerHTML = errorHtml();
  };
  const panini = createPanini({
    lint: (text, kind) => api.paniniLint(text, kind),
    enabled: () => ctx.config.experimentalPanini,
    failed,
  });

  // a sheet check, so that the regular editor and the Canvas editor both run it (docs/adr/0227)
  ctx.sheetChecks.push((doc) =>
    PANINI_KINDS.includes(doc.kind)
      ? (port) => {
          const sheet = panini.attach({ text: port.text, setDiagnostics: port.setDiagnostics }, doc.kind);
          let timer = 0;
          const off = port.listen(() => {
            clearTimeout(timer);
            timer = window.setTimeout(sheet.run, 700);
          });
          queueMicrotask(sheet.run);
          return () => {
            clearTimeout(timer);
            off();
            sheet.detach();
          };
        }
      : null,
  );

  // the reload (docs/adr/0227): only a press or a change of the path notifies
  const reload = () =>
    reloadPanini({
      find: () => api.paniniFind(),
      enabled: () => ctx.config.experimentalPanini,
      sheets: panini.sheets,
      failed,
      notify: (note) => void ctx.notify(note),
    });

  const pathRow = (saved: string) =>
    `<div class="binctl"><input class="field" data-panini-path value="${esc(saved)}" placeholder="既定の検索順"><span class="btn" data-panini-pick>選択</span><span class="btn" data-panini-reload>再読み込み</span><span class="btn${resetEnabled(saved) ? "" : " disabled"}" data-panini-reset${resetEnabled(saved) ? "" : ` aria-disabled="true"`}>デフォルトに戻す</span></div>`;

  ctx.settings.push({
    id: "experimental",
    label: "panini",
    group: EXPERIMENTAL_GROUP,
    render: (c) =>
      item(
        "panini で文章を検査する",
        `.gm、.md、.txt の本文を panini で検査し、診断として出す<br><span data-panini-error>${errorHtml()}</span>`,
        toggle("experimentalPanini", c.config.experimentalPanini),
      ) +
      item("panini のバイナリ", "空なら、~/.local/bin、Homebrew、ログインシェルの PATH の順に探す", pathRow(c.config.paniniPath)) +
      `<div class="warn-note">${esc(EXPERIMENTAL_NOTE)}</div>`,
    mount: (el) => {
      section = el;
    },
    onClick: async (el, c) => {
      if (el.closest<HTMLElement>("[data-toggle]")?.dataset.toggle === "experimentalPanini") {
        c.config.experimentalPanini = !c.config.experimentalPanini;
        if (!c.config.experimentalPanini) error = null;
        await c.saveConfig();
        panini.toggled();
        return true;
      }
      const save = async (written: string) => {
        adopt(c.config, written);
        await c.saveConfig();
      };
      if (el.closest("[data-panini-reload]")) {
        await reload();
        return true;
      }
      if (el.closest("[data-panini-reset]")) {
        if (!resetEnabled(c.config.paniniPath)) return false;
        return changePaniniPath(() => api.setBinary("panini", ""), save, reload);
      }
      if (!el.closest("[data-panini-pick]")) return false;
      return changePaniniPath(() => api.chooseBinary("panini"), save, reload);
    },
    onChange: async (el, c) => {
      if (el.dataset.paniniPath === undefined) return false;
      // a typed path is used after a native confirmation; stopped, the field goes back
      await changePaniniPath(
        () => api.setBinary("panini", el.value),
        async (written) => {
          adopt(c.config, written);
          await c.saveConfig();
        },
        reload,
      );
      return true;
    },
  });
};
