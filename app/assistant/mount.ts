// The assistant's tab of the bottom panel (docs/adr/0081, 下部パネルのタブ): the request field (⌘↩
// sends), the target (the selection of the focused sheet, or the whole sheet), the connector and the
// send button, and the history of requests and answers, kept until Aleph quits and never written to
// files. An answer shows its explanation, the changed lines, 「適用」 and 「捨てる」, and the connector,
// the model and the time it took. 「適用」 runs the step of docs/adr/0088 before changing the editor;
// nothing touches the sheet or its file before it (I4).
import { api, type Answered, type AssistantReference, type ConnectorId, type ConnectorInfo } from "../api.ts";
import { addCommands } from "../commands.ts";
import { TEXT_KINDS } from "../workspace.ts";
import type { Ctx } from "../ctx.ts";
import { prepareApply } from "../difftab/mount.ts";
import { mountSelectMenus, selectMenuHtml, setSelectOptions, type SelectTriggerElement } from "../ui/select-menu.ts";
import { openSettingsDialog } from "../ui/settings.ts";
import { allDocs, focused, type Doc } from "../store.ts";
import { gitOperation } from "../git-ipc.ts";
import { displayedSections } from "../ui/copy-displayed-text.ts";
import { copyText } from "../ui/notices.ts";
import { applyAnswer, assistantChange } from "./applyflow.ts";
import { applyEdits } from "./edits.ts";
import { withCause } from "../messages.ts";
import { rel, within } from "../path.ts";
import { askInParts, explainRun, overContext, parseManuscriptAnswer, runManuscript, type Finding, type ManuscriptRange } from "./manuscript.ts";
import { chapterFor, rankSections, splitSections, terms, type Section } from "./material.ts";
import {
  assistantBannerHtml,
  cancelModelDownload,
  connectorsRevoked,
  currentDownloadError,
  currentDownloadProgress,
  ensureActiveModelDownloaded,
  ensureDownloadListener,
  onDownloadStateChange,
  startModelDownload,
} from "./models.ts";
import { commandList, messages } from "./prompt.ts";
import { askChecked, checkDiagnostics, checkedFile, type Outcome } from "./request.ts";
import { connectorChoices, isSendKey, promptFile, requestToSend, targetLabel, targetOf, targetText } from "./tab.ts";
import { entryHtml, listenActions, manualNoteOf, type Entry } from "./view.ts";


/** The history of this run of Aleph; not written to files. */
const history: Entry[] = [];
let seq = 1;
let chosen: ConnectorId = "local";
let wholeManuscript = false;
let connectors: ConnectorInfo[] = [];
let root: HTMLElement | null = null;
let missingModel: { id: string; name: string } | null = null;

/** The chapters of the manual, split into sections once; none when the chapter is not bundled. */
const chapters = new Map<string, Promise<Section[]>>();
const sectionsOf = (chapter: string) => {
  const hit = chapters.get(chapter);
  if (hit) return hit;
  const p = api.assistantManual(chapter).then(splitSections, () => []);
  chapters.set(chapter, p);
  return p;
};

const materialOf = async (ctx: Ctx, request: string, file: string, target: string) => {
  const chapter = chapterFor(file);
  const sections = chapter ? await sectionsOf(chapter) : [];
  const commands = ctx.commands.map((c) => ({ id: c.id, label: c.label }));
  return [commandList(commands), ...rankSections(sections, terms(request, target)).map((section) => section.text)];
};

const connectorName = (id: ConnectorId) =>
  connectors.find((c) => c.id === id)?.name ??
  (id === "local"
    ? "ローカル"
    : id === "claude"
      ? "Claude Code"
      : id === "codex"
        ? "Codex"
        : id === "gemini"
          ? "Gemini"
          : "Grok");

const loadConnectors = async () => {
  connectors = await api.assistantConnectors().catch(() => []);
  if (!connectorChoices(connectors).some((c) => c.id === chosen)) chosen = "local";
  drawForm();
};

/** The focused sheet of the selected tab, its editor and the target now; null when it is not a text sheet. */
const current = (ctx: Ctx) => {
  const doc = focused(ctx.store.get());
  const ed = doc && ctx.editors.get(doc.path);
  if (!doc || !ed || !TEXT_KINDS.includes(doc.kind)) return null;
  const sheet = ed.text();
  return { doc, sheet, target: targetOf(doc.path, sheet, ed.range()) };
};

const drawHistory = () => {
  const el = root?.querySelector<HTMLElement>(".as-history");
  if (!el) return;
  const stick = el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
  el.innerHTML = history.length ? history.map((e) => entryHtml(e, connectorName)).join("") : `<div class="empty">頼みを書いて送ると、書き換えの案と説明が出ます。</div>`;
  if (stick) el.scrollTop = el.scrollHeight;
};

let currentCtx: Ctx | null = null;

const drawTarget = () => {
  const el = root?.querySelector<HTMLElement>(".as-target");
  if (!el || !currentCtx) return;
  const c = current(currentCtx);
  const text = c ? wholeManuscript ? "対象：原稿全体" : `対象：${promptFile(c.doc.path, c.doc.project, c.doc.workspace)} の${targetLabel(c.target)}` : "対象：テキストのシートを開いてください";
  if (el.textContent !== text) el.textContent = text;
};

const drawBanner = () => {
  const slot = root?.querySelector<HTMLElement>(".as-banner-slot");
  if (!slot) return;
  slot.innerHTML = assistantBannerHtml({
    enabled: currentCtx?.config.assistantEnabled ?? false,
    progress: currentDownloadProgress(),
    error: currentDownloadError(),
    missingModel,
  });
};

const refreshMissingModel = async (ctx: Ctx) => {
  if (!ctx.config.assistantEnabled) {
    missingModel = null;
    drawBanner();
    return;
  }
  const snapshot = await api.assistantModels().catch(() => null);
  const target =
    snapshot?.models.find((m) => m.inUse) ??
    snapshot?.models.find((m) => m.isRecommendedForHardware) ??
    snapshot?.models.find((m) => m.default);
  missingModel = target && !target.installed && !target.downloading ? { id: target.id, name: target.name } : null;
  drawBanner();
};

const drawForm = () => {
  const sel = root?.querySelector<SelectTriggerElement>("[data-connector]");
  if (!sel) return;
  setSelectOptions(
    sel,
    connectorChoices(connectors).map((c) => ({
      value: c.id,
      label: `${c.name}${c.approved ? "" : "（初めて使うときに承認を求めます）"}`,
      selected: c.id === chosen,
    })),
    chosen,
  );
  drawTarget();
};

const projectReference = (ctx: Ctx, target: Doc, connector: ConnectorId): AssistantReference | undefined =>
  connector === "local"
    ? { target: target.path, snapshots: target.project === null ? [] : allDocs(ctx.store.get()).filter((d) => d.project === target.project)
      .map((d) => ({ path: d.path, text: ctx.editors.get(d.path)?.text() ?? d.text })) }
    : undefined;

const preparationOf = (entry: Entry) => (preparing: boolean) => {
  if (entry.state !== "asking" || (entry.preparing ?? false) === preparing) return;
  entry.preparing = preparing;
  drawHistory();
};

const progressOf = (entry: Entry) => (note: string) => { entry.note = note; drawHistory(); };

/**
 * Asks for ranges of chapters, one request each, with the chapters' paths in the prompt (docs/adr/0117);
 * `fallbackFile` names the reconciliation, which has no range; `answered` is the last answer with the references and notes of all of them, and the time from the first.
 */
const askRanges = (ctx: Ctx, entry: Entry, reference: AssistantReference | undefined, fallbackFile: string) => {
  const started = performance.now();
  let last: Answered | undefined;
  const references = new Set<string>();
  const referenceNotes = new Set<string>();
  const manualNotes = new Set<string>();
  const ask = async (ranges: ManuscriptRange[], reconciliation?: Finding[]) => {
    const file = ranges[0]?.file ?? fallbackFile;
    const body = reconciliation
      ? JSON.stringify(reconciliation.map((finding) => ({ ranges: finding.ranges.map(({ file, from, to }) => ({ file, from, to })), explanation: finding.explanation, edits: finding.edits })))
      : ranges.map((chapter) => `章 ${JSON.stringify(chapter.file)}\n${chapter.text}`).join("\n\n");
    const request = reconciliation ? `${entry.request}\n章ごとの結果を照合し、章をまたぐ違いと比較できた範囲を説明してください。元の原稿にあったと確かめられない文字の編集案は出さないでください。` : entry.request;
    const prompt = messages("", request, file, body);
    prompt[0].content += "\n\n原稿の各章は、章のパスと本文で示す。編集案では file、find、replace を返し、file には対象の章のパスをそのまま書く。";
    const answer = await api.assistantAsk(entry.connector, prompt, await materialOf(ctx, request, file, body), true, file, reference, preparationOf(entry));
    answer.references?.forEach((path) => references.add(path));
    answer.referenceNotes?.forEach((note) => referenceNotes.add(note));
    const manualNote = manualNoteOf(answer);
    if (manualNote) manualNotes.add(manualNote);
    const parsed = parseManuscriptAnswer(answer.answer);
    last = answer;
    return parsed;
  };
  const answered = (): Answered | undefined => last && { ...last, references: [...references], referenceNotes: [...referenceNotes], manualNote: [...manualNotes].join(" "), ms: Math.round(performance.now() - started) };
  return { ask, answered };
};

const answerForManuscript = async (ctx: Ctx, entry: Entry, doc: Doc) => {
  const loaded = new Map(allDocs(ctx.store.get()).map((sheet) => [sheet.path, ctx.editors.get(sheet.path)?.text() ?? sheet.text]));
  const reference = projectReference(ctx, doc, entry.connector);
  const read = (path: string) => reference && doc.project
    ? api.assistantProjectSource(reference.target, rel(doc.project, path), reference.snapshots.filter((snapshot) => snapshot.path === path))
    : loaded.has(path) ? Promise.resolve(loaded.get(path)!) : api.readText(path);
  let paths = [doc.path];
  if (doc.project) {
    const project = doc.project;
    const chapterNames = (await api.manifestSettings(await read(`${project}/manifest.toml`))).chapters;
    paths = [...new Set(chapterNames.map((name) => {
      const path = within(project, project, name);
      if (!path) throw new Error(`error[A06012]: プロジェクト内の章を指定してください。 ${name}`);
      return path;
    }))];
    if (!paths.length) throw new Error("error[A06013]: マニフェストに章がありません");
  }
  const fileToPath = new Map(paths.map((path) => [doc.project ? rel(doc.project, path) : entry.file, path]));
  const unavailable: string[] = [];
  const candidates = await Promise.all([...fileToPath].map(async ([file, path]) => {
    try { return { file, text: await read(path) }; }
    catch (error) { return { file, error: String(error) }; }
  }));
  const chapters = candidates.flatMap((chapter) => {
    if (chapter.text !== undefined) return [{ file: chapter.file, text: chapter.text }];
    unavailable.push(withCause(`error[A06132]: ${chapter.file} を読めないため、頼みに入れませんでした。ファイルを確かめてから、もう一度「送る」を押してください`, chapter.error));
    return [];
  });
  if (!chapters.length) throw new Error(unavailable.join("\n"));
  const parts = askRanges(ctx, entry, reference, chapters[0].file);
  const result = await runManuscript(chapters, parts.ask, progressOf(entry));
  const explanation = explainRun(result, unavailable);
  const base = parts.answered();
  if (!base) throw new Error(explanation);
  entry.outcome = { answered: base, answer: { explanation, edits: [] }, after: null, reason: null, check: null };
  entry.note = "";
  const childEntries = result.chapters.flatMap((chapter): Entry[] => {
    if (!chapter.edits.length) return [];
    const after = applyEdits(chapter.text, chapter.edits);
    const path = fileToPath.get(chapter.file);
    if (!after.ok || !path || after.text === chapter.text) return [];
    const outcome: Outcome<Answered> = { answered: base, answer: { explanation: "", edits: chapter.edits }, after: after.text, reason: null, check: null };
    return [{ ...entry, id: seq++, path, file: chapter.file, target: "原稿全体からの編集案", scope: { kind: "sheet" }, sheet: chapter.text, state: "answered", outcome, requireVersion: true }];
  });
  history.splice(history.indexOf(entry) + 1, 0, ...childEntries);
};

const send = async (ctx: Ctx) => {
  if (!ctx.config.assistantEnabled) {
    return void ctx.toast("アシスタントが無効です。上の「アシスタントを有効にする」を押してください");
  }
  const field = root?.querySelector<HTMLTextAreaElement>("textarea");
  // the local model starts only for a request that is sent (docs/adr/0176)
  const request = requestToSend(field?.value ?? "");
  if (!field || request === null) return;
  const c = current(ctx);
  if (!c) return void ctx.toast("テキストのシートを開いてから頼んでください");
  const { doc, sheet, target } = c;
  const file = promptFile(doc.path, doc.project, doc.workspace);
  const whole = wholeManuscript;
  const e: Entry = { id: seq++, request, path: doc.path, file, target: whole ? "原稿全体" : targetLabel(target), scope: target.scope, sheet, connector: chosen, state: "asking", error: "", outcome: null, note: "" };
  history.push(e);
  field.value = "";
  drawHistory();
  const connector = chosen;
  const project = doc.project;
  try {
    if (whole) await answerForManuscript(ctx, e, doc);
    else {
      const reference = projectReference(ctx, doc, connector);
      e.outcome = await askChecked({
        ask: async (r) => {
          const body = targetText(target, sheet);
          try {
            return await api.assistantAsk(connector, messages("", r, file, body), await materialOf(ctx, r, file, body), false, file, reference, preparationOf(e));
          } catch (error) {
            // a target that does not fit one request even without the material (docs/adr/0117)
            if (!overContext(String(error))) throw error;
            const parts = askRanges(ctx, { ...e, request: r }, reference, file);
            const answer = await askInParts(file, body, parts.ask, progressOf(e));
            const answered = parts.answered();
            if (!answered) throw new Error(answer.explanation);
            e.note = "";
            return { ...answered, answer: JSON.stringify(answer) };
          }
        },
        request,
        sheet,
        target,
        file: checkedFile(doc),
        check: async (texts) => (project ? api.assistantGolemCheck(project, doc.path, texts).then((outs) => outs.map((o) => checkDiagnostics(o, project)), () => texts.map(() => null)) : texts.map(() => null)),
      });
    }
    e.state = "answered";
  } catch (err) {
    e.state = "failed";
    e.error = withCause("error[A06001]: アシスタントから答えを得られませんでした。括弧の中の理由を確かめ、頼みかコネクタを変えてから、もう一度「送る」を押してください", err);
  }
  drawHistory();
  // the approval of Claude Code or Codex may have changed
  void loadConnectors();
};

/** Whether the diff tab can show the edit: Git can be used and the workspace is a repository (docs/adr/0088). */
const repoNow = async (ctx: Ctx) => {
  const ws = ctx.store.get().workspace;
  return !!ws && !!(await gitOperation(ws, "repository", {}).catch(() => null));
};

const apply = async (ctx: Ctx, e: Entry) => {
  const edits = e.outcome?.answer?.edits ?? [];
  const doc = (): Doc | undefined => allDocs(ctx.store.get()).find((d) => d.path === e.path);
  const editor = () => ctx.editors.get(e.path);
  if (e.requireVersion && !editor()) {
    try { await ctx.open([e.path]); }
    catch (error) { e.note = withCause("error[A06002]: このシートを開けませんでした。ツリーからシートを開いてから、もう一度「適用」を押してください", error); return drawHistory(); }
  }
  if (!doc() || !editor()) {
    e.note = "このシートは開いていません。開いてから「適用」を押してください。";
    return drawHistory();
  }
  e.state = "applying";
  e.note = "";
  drawHistory();
  const r = await applyAnswer(
    {
      text: () => editor()?.text() ?? "",
      matchesVersion: e.requireVersion ? (text) => text === e.sheet : undefined,
      prepare: (applicable) => prepareApply(ctx, doc()!, applicable),
      change: (before, after) => editor()?.apply(assistantChange(before, after), "assistant"),
      save: async () => (await ctx.save([e.path])).has(e.path),
      diffAvailable: () => repoNow(ctx),
      showDiff: () => ctx.store.dispatch({ type: "showDiffAfterApply" }),
    },
    e.scope,
    edits,
  ).catch((err) => ({ kind: "unapplicable" as const, reason: String(err) }));
  e.state = r.kind === "applied" ? "applied" : "answered";
  e.note = r.kind === "unapplicable" ? withCause("error[A06003]: この案を当てられません。もう一度頼んで、新しい案を出してください", r.reason) : "";
  drawHistory();
};

const build = (ctx: Ctx) => {
  const el = document.createElement("div");
  el.className = "assistant";
  el.innerHTML = `<div class="as-history"></div>
    <div class="as-form">
      <div class="as-target muted"></div>
      <div class="as-banner-slot"></div>
      <textarea class="field wide" rows="3" placeholder="頼みを書く（⌘↩ で送る）"></textarea>
      <div class="row">${selectMenuHtml({
        attrs: "data-assistant-target",
        ariaLabel: "対象",
        options: [
          { value: "sheet", label: "選択中のシート" },
          { value: "manuscript", label: "原稿全体" },
        ],
      })}<span class="muted">コネクタ</span>${selectMenuHtml({ attrs: "data-connector", title: "コネクタ" })}<span class="grow"></span><span class="btn pri" data-send title="送る（⌘↩）">送る</span></div>
    </div>`;
  mountSelectMenus(el);
  const field = el.querySelector("textarea")!;
  field.addEventListener("keydown", (k) => {
    if (!isSendKey(k)) return;
    k.preventDefault();
    k.stopPropagation();
    void send(ctx);
  });
  field.addEventListener("focus", drawTarget);
  el.addEventListener("change", (k) => {
    const t = k.target as SelectTriggerElement;
    if (t.dataset.connector !== undefined) chosen = t.value as ConnectorId;
    if (t.dataset.assistantTarget !== undefined) {
      wholeManuscript = t.value === "manuscript";
      drawTarget();
    }
  });
  listenActions(el, {
    copy: (response) => {
      const blocks = [...response.querySelectorAll<HTMLElement>("[data-response-text]")];
      void copyText(displayedSections(blocks.map((block) => block.innerText)));
    },
    send: () => void send(ctx),
    apply: (id) => {
      const e = history.find((x) => x.id === id);
      if (e?.state === "answered") void apply(ctx, e);
    },
    discard: (id) => {
      const e = history.find((x) => x.id === id);
      if (e?.state !== "answered") return;
      e.state = "discarded";
      drawHistory();
    },
  });
  el.addEventListener("click", (ev) => {
    const t = ev.target as HTMLElement;
    if (t.closest("[data-enable-assistant]")) {
      ctx.config.assistantEnabled = true;
      void ctx.saveConfig();
      drawBanner();
      void ensureActiveModelDownloaded(ctx).then(() => refreshMissingModel(ctx));
      return;
    }
    if (t.closest("[data-open-assistant-settings]")) {
      void openSettingsDialog(ctx, "assistant");
      return;
    }
    if (t.closest("[data-cancel-download]")) {
      void cancelModelDownload();
      return;
    }
    const retry = t.closest<HTMLElement>("[data-retry-download]")?.dataset.retryDownload;
    if (retry) {
      void startModelDownload(retry).then(() => refreshMissingModel(ctx));
    }
  });
  return el;
};

/** The tab's element, made once and kept, so the field keeps what is typed while the panel redraws. */
export const assistantView = (ctx: Ctx): HTMLElement => {
  ensureDownloadListener();
  if (!root) {
    root = build(ctx);
    drawHistory();
    void loadConnectors();
  }
  drawTarget();
  drawBanner();
  if (ctx.config.assistantEnabled) {
    void ensureActiveModelDownloaded(ctx).then(() => refreshMissingModel(ctx));
  }
  return root;
};

/** Puts the caret in the request field. */
const focusField = () => root?.querySelector<HTMLTextAreaElement>("textarea")?.focus();

/** Opens the bottom panel on the assistant's tab: set by the bottom panel. */
export const assistantTab = { open: (_ctx: Ctx) => {} };

export const mountAssistant = (ctx: Ctx) => {
  currentCtx = ctx;
  ensureDownloadListener();
  onDownloadStateChange(() => {
    drawBanner();
    if (!currentDownloadProgress()) void refreshMissingModel(ctx);
  });
  if (ctx.config.assistantEnabled) {
    void ensureActiveModelDownloaded(ctx);
  }
  // a revoke in the settings changes the choices' wording (docs/adr/0089); read them again once the tab is made
  connectorsRevoked.notify = () => {
    if (root) void loadConnectors();
  };
  // the target follows the caret and the selection: the status bar is drawn again after each move
  ctx.status.push(() => (drawTarget(), ""));
  const open = (c: Ctx) => {
    assistantTab.open(c);
    focusField();
    drawTarget();
  };
  addCommands(
    ctx.commands,
    { id: "assistant.open", label: "アシスタント", icon: "sparkles", when: () => true, run: open },
    {
      id: "assistant.askSelection",
      label: "選択した範囲でアシスタントに頼む",
      icon: "sparkles",
      when: (s) => {
        const d = focused(s);
        const r = d && ctx.editors.get(d.path)?.range();
        return !!r && r.from < r.to;
      },
      run: (c) => {
        wholeManuscript = false;
        open(c);
        const target = root?.querySelector<SelectTriggerElement>("[data-assistant-target]");
        if (target) target.value = "sheet";
      },
    },
  );
};
