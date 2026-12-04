import { api } from "./api.ts";
import type { Ctx } from "./ctx.ts";
import { esc } from "./esc.ts";
import {
  createSpecimenSamples, defaultSample, loadSpecimenFace, specimenLanguage, specimenLanguages, specimenProject,
  type SpecimenLanguage,
} from "./font-specimens.ts";
import { basename } from "./path.ts";
import { shownDoc } from "./store.ts";

export const mountFontPanel = (ctx: Ctx) => {
  const samples = createSpecimenSamples();
  ctx.view.updateLibraryFont = (font) => samples.set(font.origin, {
    language: specimenLanguage(font.language),
    text: font.text,
  });
  ctx.view.openLibraryFont = (font) => {
    ctx.view.updateLibraryFont?.(font);
    ctx.store.dispatch({ type: "showFontSpecimen", font: { project: font.origin, path: font.path } });
  };
  let workspace: string | null = null;
  let project: string | null = null;
  let view: HTMLElement | null = null;
  let loading: AbortController | null = null;
  let nextFace = 0;

  ctx.store.subscribe(s => {
    if (s.showSidebar && s.sidebarPanel === "fonts" && s.workspace === workspace) return;
    loading?.abort();
    view?.remove();
    view = null;
    if (s.workspace !== workspace) project = null;
    workspace = s.workspace;
  });

  ctx.view.fontSpecimenTab = (root, font) => {
    const controller = new AbortController();
    const { signal } = controller;
    let registered: FontFace | undefined;
    root.classList.add("font-specimen-tab");
    root.innerHTML = `<header><h2>${esc(basename(font.project))}</h2><p>${esc(font.path)}</p></header>
      <p data-font-status role="status">フォントを読み込んでいます…</p>
      <div class="font-specimen-text" dir="auto" hidden></div>
      <small data-font-note hidden>収録されていない文字は代替フォントで表示されることがあります。</small>`;
    const status = root.querySelector<HTMLElement>("[data-font-status]")!;
    const sample = root.querySelector<HTMLElement>(".font-specimen-text")!;
    const note = root.querySelector<HTMLElement>("[data-font-note]")!;
    const family = "aleph-specimen-" + nextFace++;
    const off = samples.watch(font.project, value => {
      sample.textContent = value.text;
      sample.lang = value.language;
    });
    void loadSpecimenFace(signal, async () => {
      const bytes = await api.readBytes(font.project + "/" + font.path);
      if (signal.aborted) return;
      return new FontFace(family, bytes).load();
    }).then(face => {
      if (signal.aborted || !face) return;
      document.fonts.add(face);
      registered = face;
      sample.style.fontFamily = family;
      status.hidden = true;
      sample.hidden = note.hidden = false;
    }).catch(() => {
      if (!signal.aborted) status.textContent = "このフォントを読み込めませんでした。";
    });
    return () => {
      controller.abort();
      off();
      if (registered) document.fonts.delete(registered);
    };
  };

  ctx.sidebar.fonts = {
    icon: "type",
    title: "フォント見本",
    render(root) {
      const s = ctx.store.get();
      if (!s.showSidebar) return;
      const projects = ctx.projects.filter(p => p === s.workspace || p.startsWith(s.workspace + "/"));
      if (view && root.contains(view)) {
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
        loading?.abort();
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
          const sample = samples.ensure(target, specimenLanguage(inventory.language));
          body.innerHTML = `
            <div class="font-specimen-controls">
              <select data-language aria-label="見本文の言語">
                ${Object.entries(specimenLanguages).map(([id, [name]]) => `<option value="${id}">${esc(name)}</option>`).join("")}
              </select>
              <button type="button" data-reset>既定に戻す</button>
            </div>
            <label>見本文字列<textarea rows="4" spellcheck="false"></textarea></label>
            <div data-font-list class="font-specimen-list"></div>`;
          const language = body.querySelector<HTMLSelectElement>("[data-language]")!;
          const input = body.querySelector<HTMLTextAreaElement>("textarea")!;
          const list = body.querySelector<HTMLElement>("[data-font-list]")!;
          language.value = sample.language;
          input.value = sample.text;
          const update = () => samples.set(target, { language: language.value as SpecimenLanguage, text: input.value });
          const reset = () => {
            input.value = defaultSample(language.value as SpecimenLanguage);
            update();
          };
          language.onchange = reset;
          body.querySelector<HTMLButtonElement>("[data-reset]")!.onclick = reset;
          input.oninput = update;
          if (!inventory.files.length) {
            list.textContent = "このプロジェクトに対応するフォントがありません。";
            return;
          }
          for (const path of inventory.files) {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = path;
            button.onclick = () => ctx.store.dispatch({ type: "showFontSpecimen", font: { project: target, path } });
            list.append(button);
          }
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
