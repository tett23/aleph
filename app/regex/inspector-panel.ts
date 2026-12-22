// Right sidebar panel "正規表現スタイル" (docs/adr/0244).
import { api } from "../api.ts";
import type { Ctx } from "../ctx.ts";
import { esc } from "../esc.ts";
import { allDocs, focused } from "../store.ts";
import { tableNames } from "../style-toml-patch.ts";
import { mountSelectMenus, selectMenuHtml, type SelectTriggerElement } from "../ui/select-menu.ts";
import {
  findNodeById,
  findSmallestNodeForRange,
  firstChildOf,
  nextSiblingOf,
  parentOf,
  parseGolemRegex,
  prevSiblingOf,
  type Node as RegexNode,
} from "./golem-regex.ts";
import { renderDiagramModel, renderDiagramSvg, renderDiagramTreeHtml } from "./diagram.ts";
import {
  buildApplyPatch,
  createEvalQueue,
  highlightsForFile,
  lineOfUtf16Offset,
  orderedCandidateIndices,
  parseManuscriptRegexRules,
  parseRegexMatchesJson,
  parseStyleTomlRegexRules,
  REGEX_MATCHES_ARGS,
  snippetAround,
  utf8SpanToUtf16Range,
  type MatchCandidate,
  type RegexDraft,
  type RegexRule,
} from "./inspector-model.ts";
import type { Diagnostic } from "../diag/parse.ts";

type PanelState = {
  project: string | null;
  baseStyleToml: string;
  rules: RegexRule[];
  selectedRuleId: string | null;
  draft: RegexDraft;
  composing: boolean;
  zoom: number;
  collapsedIds: Set<string>;
  selectedNodeId: string | null;
  showA11yTree: boolean;
  sequence: number;
  activeTab: string;
  candidates: MatchCandidate[];
  diagnostics: Diagnostic[];
  evalMessage: string | null;
  unsupportedReason: string | null;
  selectedCandidateIdx: number;
  pendingDiff: { nextText: string; diffText: string; externalChanged: boolean } | null;
};

const st: PanelState = {
  project: null,
  baseStyleToml: "",
  rules: [],
  selectedRuleId: null,
  draft: { pattern: "", style: "", box: "", boxWidth: "" },
  composing: false,
  zoom: 1,
  collapsedIds: new Set(),
  selectedNodeId: null,
  showA11yTree: false,
  sequence: 0,
  activeTab: "",
  candidates: [],
  diagnostics: [],
  evalMessage: null,
  unsupportedReason: null,
  selectedCandidateIdx: -1,
  pendingDiff: null,
};

const evalQueue = createEvalQueue<{ project: string; tab: string; sequence: number; files: Record<string, string> }>();

const stylePath = (project: string) => `${project}/style.toml`;

const readStyleToml = async (ctx: Ctx, project: string): Promise<string> =>
  ctx.editors.get(stylePath(project))?.text() ?? (await api.readText(stylePath(project)).catch(() => ""));

const collectDraftFiles = (ctx: Ctx, project: string, styleToml: string): Record<string, string> => {
  const files: Record<string, string> = {};
  for (const d of allDocs(ctx.store.get())) {
    if (d.project !== project || !d.path.startsWith(project + "/")) continue;
    const text = ctx.editors.get(d.path)?.text() ?? d.text;
    if (text !== d.saved) files[d.path.slice(project.length + 1)] = text;
  }
  files["style.toml"] = styleToml;
  return files;
};

const selectedRule = (): RegexRule | null =>
  st.rules.find((r) => r.id === st.selectedRuleId) ?? null;

const applyHighlights = (ctx: Ctx) => {
  const doc = focused(ctx.store.get());
  if (!doc || !st.project || doc.project !== st.project) return;
  const editor = ctx.editors.get(doc.path);
  if (!editor) return;
  const rel = doc.path.startsWith(st.project + "/") ? doc.path.slice(st.project.length + 1) : doc.path;
  const ranges = highlightsForFile(st.candidates, st.diagnostics, rel, editor.text());
  editor.setLayer("regex-style", ranges);
};

const clearHighlights = (ctx: Ctx) => {
  for (const ed of ctx.editors.values()) ed.setLayer("regex-style", []);
};

const runEvalItem = async (
  ctx: Ctx,
  el: HTMLElement,
  item: { project: string; tab: string; sequence: number; files: Record<string, string> },
) => {
  try {
    const input = JSON.stringify({ revision: item.sequence, files: item.files });
    const out = await api.toolInput(item.project, REGEX_MATCHES_ARGS(item.project), input);
    if (item.sequence !== st.sequence || item.tab !== st.activeTab || item.project !== st.project) {
      return;
    }
    const parsed = parseRegexMatchesJson(out.stdout, out.stderr, out.code, item.project);
    if (parsed.kind === "unsupported") {
      st.unsupportedReason = parsed.reason;
      st.candidates = [];
      st.diagnostics = [];
      clearHighlights(ctx);
    } else if (parsed.kind === "failed") {
      st.evalMessage = parsed.message;
      st.candidates = [];
      clearHighlights(ctx);
    } else {
      st.unsupportedReason = null;
      st.evalMessage = null;
      st.diagnostics = parsed.diagnostics;
      st.candidates = parsed.candidates;
      st.selectedCandidateIdx = parsed.candidates.length > 0 ? 0 : -1;
      applyHighlights(ctx);
    }
    draw(ctx, el);
  } finally {
    const next = evalQueue.complete();
    if (next) void runEvalItem(ctx, el, next);
  }
};

const scheduleEval = (ctx: Ctx, el: HTMLElement) => {
  if (st.composing || !st.project) return;
  const project = st.project;
  st.sequence++;
  const sequence = st.sequence;
  const tab = st.activeTab;

  // Apply current draft to snapshot style.toml when editing a style.toml rule
  let snapStyle = st.baseStyleToml;
  const rule = selectedRule();
  if (rule && rule.source.kind === "style.toml") {
    const patched = buildApplyPatch(st.baseStyleToml, st.baseStyleToml, rule, st.draft);
    if (patched.kind === "ok") snapStyle = patched.nextText;
  }
  const files = collectDraftFiles(ctx, project, snapStyle);
  const item = { project, tab, sequence, files };
  if (evalQueue.enqueue(item) === "run") {
    void runEvalItem(ctx, el, item);
  }
};

const loadProject = async (ctx: Ctx, project: string) => {
  st.project = project;
  st.baseStyleToml = await readStyleToml(ctx, project);
  const tomlRules = parseStyleTomlRegexRules(st.baseStyleToml);
  const gmRules: RegexRule[] = [];
  for (const d of allDocs(ctx.store.get())) {
    if (d.project === project && d.path.endsWith(".gm")) {
      const rel = d.path.slice(project.length + 1);
      const text = ctx.editors.get(d.path)?.text() ?? d.text;
      gmRules.push(...parseManuscriptRegexRules(rel, text));
    }
  }
  st.rules = [...tomlRules, ...gmRules];
  if (!st.rules.some((r) => r.id === st.selectedRuleId)) {
    const first = st.rules[0] ?? null;
    st.selectedRuleId = first?.id ?? null;
    st.draft = first
      ? { pattern: first.pattern, style: first.style, box: first.box, boxWidth: first.boxWidth }
      : { pattern: "", style: "", box: "", boxWidth: "" };
  }
  st.pendingDiff = null;
};

const jumpToSpan = (ctx: Ctx, file: string, startByte: number, endByte: number) => {
  if (!st.project) return;
  const fullPath = `${st.project}/${file}`;
  const editor = ctx.editors.get(fullPath);
  const doc = allDocs(ctx.store.get()).find((d) => d.path === fullPath);
  const text = editor?.text() ?? doc?.text ?? "";
  const { from, to } = utf8SpanToUtf16Range(text, startByte, endByte);
  if (editor) {
    editor.focus();
    editor.select?.(from, to);
  } else if (doc) {
    const line = lineOfUtf16Offset(text, from);
    ctx.store.dispatch({ type: "open", docs: [doc] });
    setTimeout(() => {
      const ed = ctx.editors.get(fullPath);
      ed?.focus();
      ed?.select?.(from, to) ?? ed?.goto(line, 1, true);
    }, 50);
  }
};

const renderDiagramSection = (): string => {
  if (!selectedRule() && st.draft.pattern === "") return "";
  const parsed = parseGolemRegex(st.draft.pattern);
  const zoomPct = Math.round(st.zoom * 100);
  const toolbar = `<div class="regex-diag-bar">
    <span>式の図</span>
    <span class="grow"></span>
    <button type="button" class="btn" data-diag-zoom="-0.2" title="縮小">−</button>
    <span class="muted">${zoomPct}%</span>
    <button type="button" class="btn" data-diag-zoom="0.2" title="拡大">+</button>
    <button type="button" class="btn" data-diag-fit>全体</button>
    <button type="button" class="btn" data-diag-tree>${st.showA11yTree ? "図のみ" : "構造一覧"}</button>
  </div>`;

  if (!parsed.ok) {
    return `<div class="sec regex-diag-sec">
      ${toolbar}
      <div class="ng">位置 ${parsed.offset}: ${esc(parsed.message)}</div>
    </div>`;
  }

  const model = renderDiagramModel(parsed.root, { zoom: st.zoom, collapsedIds: st.collapsedIds });
  const svg = renderDiagramSvg(model, st.selectedNodeId);
  const tree = st.showA11yTree ? renderDiagramTreeHtml(parsed.root, st.selectedNodeId, st.collapsedIds) : "";
  return `<div class="sec regex-diag-sec">
    ${toolbar}
    <div class="regex-diag-scroll" tabindex="0" data-diag-canvas>${svg}</div>
    ${tree}
  </div>`;
};

const renderMatchesSection = (ctx: Ctx): string => {
  if (st.unsupportedReason) {
    return `<div class="sec"><div class="muted">${esc(st.unsupportedReason)}</div></div>`;
  }
  const diagsHtml = st.diagnostics.length > 0
    ? `<div class="regex-diags">${st.diagnostics
        .map((d) => `<div class="ng">[${esc(d.code)}] ${esc(d.span ? `${d.span.file}:${d.span.line} ` : "")}${esc(d.message)}</div>`)
        .join("")}</div>`
    : "";
  if (st.evalMessage) {
    return `<div class="sec">${diagsHtml}<div class="ng">${esc(st.evalMessage)}</div></div>`;
  }

  const count = st.candidates.length;
  const nav = `<div class="regex-match-head">
    <span>一致候補（${count} 件）</span>
    <span class="grow"></span>
    <button type="button" class="btn" data-match-step="-1"${count === 0 ? " disabled" : ""}>前へ</button>
    <button type="button" class="btn" data-match-step="1"${count === 0 ? " disabled" : ""}>次へ</button>
  </div>`;

  const docs = allDocs(ctx.store.get());
  const rows = st.candidates.map((c, i) => {
    const span = c.spans[0];
    let fileLabel = "生成文字";
    let lineLabel = "—";
    let snippetHtml = `<span class="muted">（原稿位置なし）</span>`;
    if (span && st.project) {
      const fullPath = `${st.project}/${span.file}`;
      const text = ctx.editors.get(fullPath)?.text() ?? docs.find((d) => d.path === fullPath)?.text ?? "";
      const { from, to } = utf8SpanToUtf16Range(text, span.start, span.end);
      const line = lineOfUtf16Offset(text, from);
      const snip = snippetAround(text, from, to);
      fileLabel = span.file;
      lineLabel = `${line}`;
      snippetHtml = `${esc(snip.before)}<mark>${esc(snip.match)}</mark>${esc(snip.after)}`;
    }
    const boxBadge = c.boxed
      ? `<span class="badge ok">箱: 採用${c.widthEm !== null ? ` (${c.widthEm} em)` : ""}</span>`
      : c.styled
        ? `<span class="badge warn">文字スタイルのみ${c.reason ? ` / 除外: ${esc(c.reason)}` : ""}</span>`
        : `<span class="badge muted">除外: ${esc(c.reason)}</span>`;
    const activeCls = i === st.selectedCandidateIdx ? " active" : "";
    const disabledAttr = c.spans.length === 0 ? " disabled" : "";
    return `<button type="button" class="regex-match-row${activeCls}" data-match-idx="${i}"${disabledAttr}>
      <div class="regex-match-meta"><span>${esc(fileLabel)}:${lineLabel}</span><span>規則 #${c.rule}</span></div>
      <div class="regex-match-snip">${snippetHtml}</div>
      <div class="regex-match-badges">${c.styled ? `<span class="badge">文字スタイル適用</span>` : ""}${boxBadge}</div>
    </button>`;
  }).join("");

  return `<div class="sec regex-matches-sec">
    ${diagsHtml}
    ${nav}
    <div class="regex-match-list">${rows || `<div class="empty">候補はありません</div>`}</div>
  </div>`;
};

const draw = (ctx: Ctx, el: HTMLElement) => {
  if (!st.project) {
    el.innerHTML = `<div class="empty">Golem プロジェクトを開くと、正規表現スタイルを調べられます</div>`;
    return;
  }

  const rule = selectedRule();
  const charStyles = tableNames(st.baseStyleToml, "character-styles");
  if (st.draft.style && !charStyles.includes(st.draft.style)) charStyles.unshift(st.draft.style);

  const rulesHtml = `<div class="sec">
    <h5>正規表現スタイル</h5>
    <div class="regex-rule-list">
      ${st.rules.map((r) => {
        const srcLabel = r.source.kind === "style.toml"
          ? `style.toml:${r.source.line}`
          : `${r.source.file}:${r.source.line}`;
        const active = r.id === st.selectedRuleId ? " active" : "";
        return `<button type="button" class="regex-rule-item${active}" data-rule-id="${esc(r.id)}">
          <span class="regex-rule-pat">${esc(r.pattern || "(空)")}</span>
          <span class="muted">${esc(r.paragraphStyle)} · ${esc(srcLabel)}</span>
        </button>`;
      }).join("") || `<div class="empty">regex-styles または @style-def regex がありません</div>`}
    </div>
  </div>`;

  const isManuscript = rule?.source.kind === "manuscript";
  const styleMenu = selectMenuHtml({
    attrs: 'data-regex-style',
    options: charStyles.map((s) => ({ value: s, label: s, selected: s === st.draft.style })),
    placeholder: "文字スタイル",
  });
  const boxMenu = selectMenuHtml({
    attrs: 'data-regex-box',
    options: [
      { value: "", label: "なし", selected: st.draft.box === "" },
      { value: "fit", label: "fit", selected: st.draft.box === "fit" },
      { value: "tcy", label: "tcy", selected: st.draft.box === "tcy" },
    ],
    placeholder: "なし",
  });
  const formHtml = rule ? `<div class="sec regex-form">
    ${isManuscript && rule.source.kind === "manuscript"
      ? `<div class="muted">原稿定義（${esc(rule.source.file)}:${rule.source.line}） <button type="button" class="btn" data-jump-def>定義へ移動</button></div>`
      : `<div class="muted">style.toml（${esc(rule.paragraphStyle)}）</div>`}
    <label>パターン<input type="text" class="field" data-regex-pattern value="${esc(st.draft.pattern)}"></label>
    <div class="regex-row">
      <label>文字スタイル${styleMenu}</label>
      <label>箱${boxMenu}</label>
      <label>box-width<input type="text" class="field" data-regex-width value="${esc(st.draft.boxWidth)}" placeholder="1"></label>
    </div>
    <div class="regex-actions">
      ${!isManuscript ? `<button type="button" class="btn primary" data-regex-apply>適用</button>` : ""}
      <button type="button" class="btn" data-regex-discard>破棄</button>
    </div>
    ${st.pendingDiff ? `<div class="regex-diff">
      <div class="${st.pendingDiff.externalChanged ? "ng" : "muted"}">${st.pendingDiff.externalChanged ? "外部で style.toml が変更されました。新しい差分を確認してもう一度「適用」を押してください。" : `差分（候補 ${st.candidates.length} 件）`}</div>
      <pre>${esc(st.pendingDiff.diffText || "(変更なし)")}</pre>
      <button type="button" class="btn primary" data-regex-confirm-apply>保存する</button>
    </div>` : ""}
  </div>` : "";

  el.innerHTML = `<div class="regex-panel">${rulesHtml}${formHtml}${renderDiagramSection()}${renderMatchesSection(ctx)}</div>`;
  wireEvents(ctx, el);
};

const wireEvents = (ctx: Ctx, el: HTMLElement) => {
  for (const btn of el.querySelectorAll<HTMLElement>("[data-rule-id]")) {
    btn.addEventListener("click", () => {
      const id = btn.dataset.ruleId!;
      const r = st.rules.find((x) => x.id === id);
      if (!r) return;
      st.selectedRuleId = id;
      st.draft = { pattern: r.pattern, style: r.style, box: r.box, boxWidth: r.boxWidth };
      st.selectedNodeId = null;
      st.pendingDiff = null;
      draw(ctx, el);
      scheduleEval(ctx, el);
    });
  }

  el.querySelector("[data-jump-def]")?.addEventListener("click", () => {
    const r = selectedRule();
    if (r?.source.kind === "manuscript" && st.project) {
      const fullPath = `${st.project}/${r.source.file}`;
      const ed = ctx.editors.get(fullPath);
      if (ed) {
        ed.focus();
        ed.goto(r.source.line, 1, true);
      }
    }
  });

  const patInput = el.querySelector<HTMLInputElement>("[data-regex-pattern]");
  if (patInput) {
    patInput.addEventListener("compositionstart", () => { st.composing = true; });
    patInput.addEventListener("compositionend", () => {
      st.composing = false;
      st.draft.pattern = patInput.value;
      draw(ctx, el);
      scheduleEval(ctx, el);
    });
    patInput.addEventListener("input", () => {
      st.draft.pattern = patInput.value;
      // Update diagram immediately without waiting for Golem; skip Golem during IME composition
      const diagHost = el.querySelector<HTMLElement>(".regex-diag-sec");
      if (diagHost) {
        const wrapper = document.createElement("div");
        wrapper.innerHTML = renderDiagramSection();
        if (wrapper.firstElementChild) diagHost.replaceWith(wrapper.firstElementChild);
        wireDiagramEvents(ctx, el);
      }
      if (!st.composing) scheduleEval(ctx, el);
    });
    const syncCaretToDiagram = () => {
      const parsed = parseGolemRegex(st.draft.pattern);
      if (!parsed.ok) return;
      const from = patInput.selectionStart ?? 0;
      const to = patInput.selectionEnd ?? from;
      const node = findSmallestNodeForRange(parsed.root, from, to);
      if (node && node.id !== st.selectedNodeId) {
        st.selectedNodeId = node.id;
        for (const g of el.querySelectorAll<HTMLElement>("[data-node-id]")) {
          g.classList.toggle("selected", g.dataset.nodeId === node.id);
        }
      }
    };
    patInput.addEventListener("keyup", syncCaretToDiagram);
    patInput.addEventListener("mouseup", syncCaretToDiagram);
  }

  mountSelectMenus(el);

  el.querySelector<SelectTriggerElement>("[data-regex-style]")?.addEventListener("change", (e) => {
    st.draft.style = (e.currentTarget as SelectTriggerElement).value;
    scheduleEval(ctx, el);
  });
  el.querySelector<SelectTriggerElement>("[data-regex-box]")?.addEventListener("change", (e) => {
    const v = (e.currentTarget as SelectTriggerElement).value;
    st.draft.box = v === "fit" || v === "tcy" ? v : "";
    scheduleEval(ctx, el);
  });
  el.querySelector<HTMLInputElement>("[data-regex-width]")?.addEventListener("input", (e) => {
    st.draft.boxWidth = (e.currentTarget as HTMLInputElement).value;
    scheduleEval(ctx, el);
  });

  el.querySelector("[data-regex-discard]")?.addEventListener("click", () => {
    const r = selectedRule();
    st.draft = r
      ? { pattern: r.pattern, style: r.style, box: r.box, boxWidth: r.boxWidth }
      : { pattern: "", style: "", box: "", boxWidth: "" };
    st.pendingDiff = null;
    st.candidates = [];
    clearHighlights(ctx);
    draw(ctx, el);
  });

  el.querySelector("[data-regex-apply]")?.addEventListener("click", async () => {
    const r = selectedRule();
    if (!r || !st.project) return;
    const latest = await readStyleToml(ctx, st.project);
    const res = buildApplyPatch(st.baseStyleToml, latest, r, st.draft);
    if (res.kind === "error") {
      st.evalMessage = res.message;
      draw(ctx, el);
      return;
    }
    st.pendingDiff = { nextText: res.nextText, diffText: res.diffText, externalChanged: res.kind === "external-change" };
    if (res.kind === "external-change") st.baseStyleToml = latest;
    draw(ctx, el);
  });

  el.querySelector("[data-regex-confirm-apply]")?.addEventListener("click", async () => {
    const r = selectedRule();
    if (!r || !st.project || !st.pendingDiff) return;
    const latest = await readStyleToml(ctx, st.project);
    const res = buildApplyPatch(st.baseStyleToml, latest, r, st.draft);
    if (res.kind === "external-change") {
      st.baseStyleToml = latest;
      st.pendingDiff = { nextText: res.nextText, diffText: res.diffText, externalChanged: true };
      draw(ctx, el);
      return;
    }
    if (res.kind === "error") {
      st.evalMessage = res.message;
      draw(ctx, el);
      return;
    }
    const path = stylePath(st.project);
    const ed = ctx.editors.get(path);
    if (ed) {
      ed.setText(res.nextText);
    }
    await api.writeText(path, res.nextText);
    st.baseStyleToml = res.nextText;
    st.pendingDiff = null;
    await loadProject(ctx, st.project);
    draw(ctx, el);
  });

  for (const row of el.querySelectorAll<HTMLButtonElement>("[data-match-idx]")) {
    row.addEventListener("click", () => {
      const idx = Number(row.dataset.matchIdx);
      const c = st.candidates[idx];
      if (!c || c.spans.length === 0) return;
      st.selectedCandidateIdx = idx;
      jumpToSpan(ctx, c.spans[0].file, c.spans[0].start, c.spans[0].end);
      draw(ctx, el);
    });
  }

  for (const stepBtn of el.querySelectorAll<HTMLButtonElement>("[data-match-step]")) {
    stepBtn.addEventListener("click", () => {
      const order = orderedCandidateIndices(st.candidates);
      if (order.length === 0) return;
      const delta = Number(stepBtn.dataset.matchStep);
      const curPos = order.indexOf(st.selectedCandidateIdx);
      const nextPos = curPos < 0 ? 0 : (curPos + delta + order.length) % order.length;
      const nextIdx = order[nextPos];
      st.selectedCandidateIdx = nextIdx;
      const c = st.candidates[nextIdx];
      if (c && c.spans.length > 0) {
        jumpToSpan(ctx, c.spans[0].file, c.spans[0].start, c.spans[0].end);
      }
      draw(ctx, el);
    });
  }

  wireDiagramEvents(ctx, el);
};

const wireDiagramEvents = (ctx: Ctx, el: HTMLElement) => {
  for (const btn of el.querySelectorAll<HTMLElement>("[data-diag-zoom]")) {
    btn.addEventListener("click", () => {
      const delta = Number(btn.dataset.diagZoom);
      st.zoom = Math.max(0.4, Math.min(2.5, Math.round((st.zoom + delta) * 10) / 10));
      draw(ctx, el);
    });
  }
  el.querySelector("[data-diag-fit]")?.addEventListener("click", () => {
    st.zoom = 1;
    draw(ctx, el);
  });
  el.querySelector("[data-diag-tree]")?.addEventListener("click", () => {
    st.showA11yTree = !st.showA11yTree;
    draw(ctx, el);
  });

  const selectNode = (node: RegexNode) => {
    st.selectedNodeId = node.id;
    const patInput = el.querySelector<HTMLInputElement>("[data-regex-pattern]");
    if (patInput) {
      patInput.focus();
      patInput.setSelectionRange(node.from, node.to);
    }
    for (const g of el.querySelectorAll<HTMLElement>("[data-node-id]")) {
      g.classList.toggle("selected", g.dataset.nodeId === node.id);
    }
  };

  for (const nodeEl of el.querySelectorAll<HTMLElement>("[data-node-id]")) {
    nodeEl.addEventListener("click", (e) => {
      e.stopPropagation();
      const parsed = parseGolemRegex(st.draft.pattern);
      if (!parsed.ok) return;
      const node = findNodeById(parsed.root, nodeEl.dataset.nodeId!);
      if (!node) return;
      if (node.kind.type === "Group" && (e as MouseEvent).altKey) {
        if (st.collapsedIds.has(node.id)) st.collapsedIds.delete(node.id);
        else st.collapsedIds.add(node.id);
        draw(ctx, el);
        return;
      }
      selectNode(node);
    });
  }

  el.querySelector<HTMLElement>("[data-diag-canvas]")?.addEventListener("keydown", (e) => {
    const parsed = parseGolemRegex(st.draft.pattern);
    if (!parsed.ok) return;
    const curId = st.selectedNodeId ?? parsed.root.id;
    let next: RegexNode | null = null;
    if (e.key === "ArrowUp") next = parentOf(parsed.root, curId);
    else if (e.key === "ArrowDown") next = firstChildOf(parsed.root, curId);
    else if (e.key === "ArrowLeft") next = prevSiblingOf(parsed.root, curId);
    else if (e.key === "ArrowRight") next = nextSiblingOf(parsed.root, curId);
    if (next) {
      e.preventDefault();
      selectNode(next);
    }
  });
};

export const mountRegexPanel = (ctx: Ctx) => {
  ctx.rightSidebar.regex = {
    icon: "workflow",
    title: "正規表現スタイル",
    render: async (el) => {
      const doc = focused(ctx.store.get());
      st.activeTab = doc?.path ?? "";
      if (doc?.project && doc.project !== st.project) {
        await loadProject(ctx, doc.project);
      } else if (doc?.project && st.rules.length === 0) {
        await loadProject(ctx, doc.project);
      }
      draw(ctx, el);
    },
  };
};
