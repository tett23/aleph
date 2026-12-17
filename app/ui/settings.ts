// The settings dialog: sections registered by each part of the app (docs/adr/0004, docs/adr/0005).
import { getVersion } from "@tauri-apps/api/app";
import { versionLabel } from "../build.ts";
import type { Ctx } from "../ctx.ts";
import { esc } from "../esc.ts";
import { h, icon } from "../icons.ts";
import { mountSelectMenus } from "./select-menu.ts";
import { settingsNav } from "./settings-nav.ts";

export const openSettingsDialog = async (ctx: Ctx, sectionId?: string, focus?: string, opener = document.activeElement as HTMLElement | null) => {
  // the version of the build (tauri.conf.json), not a number written here
  const version = await getVersion().catch(() => "");
  let current = sectionId ?? ctx.settings[0]?.id ?? "";
  const dim = h(`<div class="dim"></div>`);
  const close = () => {
    dim.remove();
    ctx.refresh();
    opener?.focus();
  };
  dim.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.isComposing) { e.stopPropagation(); close(); }
  });
  // the groups and their sections in the fixed order (docs/adr/0225)
  const nav = settingsNav(ctx.settings);
  const render = async () => {
    const sec = ctx.settings.find((s) => s.id === current);
    dim.innerHTML = `<div class="dialog">
      <div class="mnav">${nav
        .map((g) => `<h6>${esc(g.group)}</h6>${g.sections.map((s) => `<div data-sec="${s.id}" class="${s.id === current ? "on" : ""}">${esc(s.label)}</div>`).join("")}`)
        .join("")}</div>
      <div class="mbody"><span class="iconbtn close" data-close>${icon("x")}</span>
        <div class="mhead"><img class="app-ico" src="/icon.svg" alt=""><div><h2>Aleph</h2><small class="muted">${esc(versionLabel(version, ctx.debug))}</small></div></div>
        <div class="msec">${sec ? await sec.render(ctx) : ""}</div>
      </div></div>`;
    const msec = dim.querySelector<HTMLElement>(".msec")!;
    mountSelectMenus(msec);
    sec?.mount?.(msec, ctx);
  };
  dim.addEventListener("click", async (e) => {
    const t = e.target as HTMLElement;
    if (t === dim || t.closest("[data-close]")) {
      close();
      return;
    }
    const s = t.closest<HTMLElement>("[data-sec]")?.dataset.sec;
    if (s) {
      current = s;
      return render();
    }
    const sec = ctx.settings.find((x) => x.id === current);
    if (sec?.onClick && (await sec.onClick(t, ctx))) await render();
  });
  dim.addEventListener("change", async (e) => {
    const sec = ctx.settings.find((x) => x.id === current);
    if (sec?.onChange && (await sec.onChange(e.target as HTMLInputElement, ctx))) await render();
  });
  document.body.append(dim);
  await render();
  if (focus) dim.querySelector<HTMLElement>(focus)?.focus();
};

export { item, toggle } from "./item.ts";
export { EXPERIMENTAL_GROUP, EXPERIMENTAL_NOTE, settingsNav } from "./settings-nav.ts";
