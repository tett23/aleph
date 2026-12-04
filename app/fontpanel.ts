import { api } from "./api.ts";
import type { Ctx } from "./ctx.ts";
import { esc } from "./esc.ts";
import { defaultSample, specimenLanguage, specimenLanguages, specimenProject, type SpecimenLanguage } from "./font-specimens.ts";
import { basename } from "./path.ts";
import { shownDoc } from "./store.ts";

export const mountFontPanel = (ctx: Ctx) => {
  let workspace: string | null = null;
  let project: string | null = null;
  let view: HTMLElement | null = null;
  let loading: AbortController | null = null;
  let faces: FontFace[] = [];
  let nextFace = 0;

  const clearFonts = () => {
    loading?.abort();
    loading = null;
    for (const face of faces) document.fonts.delete(face);
    faces = [];
  };

  ctx.store.subscribe(s => {
    if (s.showSidebar && s.sidebarPanel === "fonts" && s.workspace === workspace) return;
    clearFonts();
    view?.remove();
    view = null;
    project = workspace = null;
  });

  ctx.sidebar.fonts = {
    icon: "type",
    title: "フォント見本",
    render(root) {
      const s = ctx.store.get();
      if (!s.showSidebar) return;
      const projects = ctx.projects.filter(p => p === s.workspace || p.startsWith(s.workspace + "/"));
      if (view && root.contains(view)) {
        if (project && !projects.includes(project)) project = null;
        const choices = view.querySelector<HTMLSelectElement>("[data-project]");
        if (choices && Array.from(choices.options).slice(1).map(option => option.value).join("\0") === projects.join("\0")) return;
      }
      workspace = s.workspace;
      project = project && projects.includes(project) ? project : specimenProject(projects, shownDoc(s)?.project ?? null);
      root.innerHTML = `<section class="font-specimens">
        <h2>フォント見本</h2>
        <label>プロジェクト
          <select data-project aria-label="プロジェクト" ${projects.length < 2 ? "disabled" : ""}>
            <option value="">選択してください</option>
            ${projects.map(p => `<option value="${esc(p)}">${esc(basename(p))}</option>`).join("")}
          </select>
        </label>
        <div data-specimens></div>
      </section>`;
      view = root.firstElementChild as HTMLElement;
      const select = view.querySelector<HTMLSelectElement>("[data-project]")!;
      const body = view.querySelector<HTMLElement>("[data-specimens]")!;
      const renderProject = async (target: string | null) => {
        clearFonts();
        if (!target) {
          body.textContent = projects.length ? "プロジェクトを選択してください。" : "このワークスペースにプロジェクトがありません。";
          return;
        }
        const controller = new AbortController();
        loading = controller;
        const { signal } = controller;
        body.textContent = "フォントを探しています…";
        try {
          const inventory = await api.projectFontSpecimens(target);
          if (signal.aborted) return;
          body.innerHTML = `
            <div class="font-specimen-controls">
              <select data-language aria-label="見本文の言語">
                ${Object.entries(specimenLanguages).map(([id, [name]]) => `<option value="${id}">${esc(name)}</option>`).join("")}
              </select>
              <button type="button" data-reset>既定に戻す</button>
            </div>
            <label>見本文字列<textarea rows="4" spellcheck="false"></textarea></label>
            <div data-font-list></div>`;
          const language = body.querySelector<HTMLSelectElement>("[data-language]")!;
          const input = body.querySelector<HTMLTextAreaElement>("textarea")!;
          const list = body.querySelector<HTMLElement>("[data-font-list]")!;
          language.value = specimenLanguage(inventory.language);
          const update = () => {
            for (const row of list.querySelectorAll<HTMLElement>("[data-ready]")) {
              row.textContent = input.value;
              row.lang = language.value;
            }
          };
          const reset = () => {
            input.value = defaultSample(language.value as SpecimenLanguage);
            update();
          };
          language.onchange = reset;
          body.querySelector<HTMLButtonElement>("[data-reset]")!.onclick = reset;
          input.oninput = update;
          reset();
          if (!inventory.files.length) {
            list.textContent = "このプロジェクトに対応するフォントがありません。";
            return;
          }
          for (const path of inventory.files) {
            const row = document.createElement("div");
            row.className = "font-specimen-row";
            const label = document.createElement("div");
            label.className = "font-specimen-path";
            label.textContent = path;
            const sample = document.createElement("div");
            sample.className = "font-specimen-text";
            sample.dir = "auto";
            sample.textContent = "読み込み中…";
            row.append(label, sample);
            list.append(row);
            try {
              const bytes = await api.readBytes(target + "/" + path);
              if (signal.aborted) return;
              const family = "aleph-specimen-" + nextFace++;
              const face = await new FontFace(family, bytes).load();
              if (signal.aborted) return;
              document.fonts.add(face);
              faces.push(face);
              sample.style.fontFamily = family;
              sample.dataset.ready = "";
              sample.textContent = input.value;
              sample.lang = language.value;
            } catch {
              if (signal.aborted) return;
              sample.textContent = "このフォントを読み込めませんでした。";
              sample.classList.add("font-specimen-error");
            }
          }
          const note = document.createElement("small");
          note.textContent = "収録されていない文字は代替フォントで表示されることがあります。";
          list.append(note);
        } catch {
          if (!signal.aborted) body.textContent = "プロジェクトのフォント一覧を読み込めませんでした。";
        }
      };
      select.value = project ?? "";
      select.onchange = () => {
        project = select.value || null;
        void renderProject(project);
      };
      void renderProject(project);
    },
  };
};
