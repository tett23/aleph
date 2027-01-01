import { mountAllFontSpecimens } from "./all-font-specimens.ts";
import { api } from "./api.ts";
import type { Ctx } from "./ctx.ts";
import { esc } from "./esc.ts";
import { mountSofelSpecimen } from "./font-specimen-canvas.ts";
import "./font-specimen-canvas.css";
import {
  createSpecimenSamples, defaultSample, specimenLanguage, specimenLanguages, specimenProject,
  type SpecimenLanguage,
} from "./font-specimens.ts";
import { basename } from "./path.ts";
import { shownDoc, type FontSpecimen } from "./store.ts";
import { mountSelectMenus, selectMenuHtml, type SelectTriggerElement } from "./ui/select-menu.ts";

type Samples = ReturnType<typeof createSpecimenSamples>;

const allFontsView = (root: HTMLElement, project: string, samples: Samples) => {
  root.classList.add("font-specimen-tab", "font-specimen-all");
  root.innerHTML = `<header><h2>${esc(basename(project))}</h2><p>全フォント</p></header>
    <p data-font-status role="status" hidden></p>
    <div data-font-rows></div>`;
  const status = root.querySelector<HTMLElement>("[data-font-status]")!;
  const list = root.querySelector<HTMLElement>("[data-font-rows]")!;
  const messages = {
    loading: "フォントを探しています…",
    failed: "error[A09109]: プロジェクトのフォント一覧を読み込めませんでした。この画面を開きなおしてください",
    empty: "このプロジェクトに対応するフォントがありません。",
  };
  const view = mountAllFontSpecimens(project, () => api.projectFontSpecimens(project), samples, frame => {
    status.hidden = frame.kind === "rows";
    if (frame.kind !== "rows") {
      status.textContent = messages[frame.kind];
      return;
    }
    list.innerHTML = frame.paths.map(path => `<section class="font-specimen-row">
      <h3>${esc(path)}</h3>
      <p data-font-status role="status" hidden></p>
      <div class="font-specimen-text"></div>
    </section>`).join("");
  }, (path, index) => {
    const row = list.children[index] as HTMLElement;
    const text = row.querySelector<HTMLElement>(".font-specimen-text")!;
    return mountSofelSpecimen(text, row.querySelector<HTMLElement>("[data-font-status]")!, project + "/" + path, 28);
  });
  return view.destroy;
};

/**
 * A font specimen tab's view: one font, or every font of the project, drawn with the project's sample text from
 * `samples`. The main window's tab and a tab window (docs/adr/0196) both use it. Returns the release.
 */
export const fontSpecimenView = (root: HTMLElement, font: FontSpecimen, samples: Samples) => {
  if (font.path === null) return allFontsView(root, font.project, samples);
  root.classList.add("font-specimen-tab");
  root.innerHTML = `<header><h2>${esc(basename(font.project))}</h2><p>${esc(font.path)}</p></header>
    <p data-font-status role="status" hidden></p>
    <div class="font-specimen-text"></div>`;
  const status = root.querySelector<HTMLElement>("[data-font-status]")!;
  const sample = root.querySelector<HTMLElement>(".font-specimen-text")!;
  const specimen = mountSofelSpecimen(sample, status, font.project + "/" + font.path, 28);
  const off = samples.watch(font.project, value => specimen.draw(value.text, value.language));
  return () => {
    off();
    specimen.destroy();
  };
};

export const mountFontPanel = (ctx: Ctx) => {
  const samples = createSpecimenSamples();
  ctx.view.updateLibraryFont = (font) => samples.set(font.origin, {
    language: specimenLanguage(font.language),
    text: font.text,
  });
  // a font specimen moved to a window of its own gets the sample text whenever it changes (docs/adr/0196)
  ctx.view.watchFontSample = (project, f) => samples.watch(project, f);
  ctx.view.openLibraryFont = (font) => {
    ctx.view.updateLibraryFont?.(font);
    ctx.store.dispatch({ type: "showFontSpecimen", font: { project: font.origin, path: font.path } });
  };
  let workspace: string | null = null;
  let project: string | null = null;
  let view: HTMLElement | null = null;
  let loading: AbortController | null = null;

  ctx.store.subscribe(s => {
    if (s.showSidebar && s.sidebarPanel === "fonts" && s.workspace === workspace) return;
    loading?.abort();
    view?.remove();
    view = null;
    if (s.workspace !== workspace) project = null;
    workspace = s.workspace;
  });

  ctx.view.fontSpecimenTab = (root, font) => fontSpecimenView(root, font, samples);

  ctx.sidebar.fonts = {
    icon: "type",
    title: "フォント見本",
    render(root) {
      const s = ctx.store.get();
      if (!s.showSidebar) return;
      const projects = ctx.projects.filter(p => p === s.workspace || p.startsWith(s.workspace + "/"));
      if (view && root.contains(view)) {
        const choices = view.querySelector<SelectTriggerElement>("[data-project]");
        if (choices && choices.dataset.projects === projects.join("\0")) return;
      }
      workspace = s.workspace;
      project = project && projects.includes(project) ? project : specimenProject(projects, shownDoc(s)?.project ?? null);
      root.innerHTML = `<section class="font-specimens">
        <h2>フォント見本</h2>
        <label>プロジェクト
          ${selectMenuHtml({
            attrs: `data-project data-projects="${esc(projects.join("\0"))}"`,
            ariaLabel: "プロジェクト",
            disabled: projects.length < 2,
            value: project ?? "",
            options: [
              { value: "", label: "選択してください" },
              ...projects.map((p) => ({ value: p, label: basename(p), selected: p === project })),
            ],
          })}
        </label>
        <div data-specimens></div>
      </section>`;
      mountSelectMenus(root);
      view = root.firstElementChild as HTMLElement;
      const select = view.querySelector<SelectTriggerElement>("[data-project]")!;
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
              ${selectMenuHtml({
                attrs: "data-language",
                ariaLabel: "見本文の言語",
                value: sample.language,
                options: Object.entries(specimenLanguages).map(([id, [name]]) => ({ value: id, label: name, selected: id === sample.language })),
              })}
              <button type="button" data-reset>既定に戻す</button>
            </div>
            <button type="button" data-all-fonts>全フォントを並べる</button>
            <label>見本文字列<textarea rows="4" spellcheck="false"></textarea></label>
            <div data-font-list class="font-specimen-list"></div>`;
          mountSelectMenus(body);
          const language = body.querySelector<SelectTriggerElement>("[data-language]")!;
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
          body.querySelector<HTMLButtonElement>("[data-all-fonts]")!.onclick = () =>
            ctx.store.dispatch({ type: "showFontSpecimen", font: { project: target, path: null } });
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
          if (!signal.aborted) body.textContent = "error[A09109]: プロジェクトのフォント一覧を読み込めませんでした。この画面を開きなおしてください";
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
