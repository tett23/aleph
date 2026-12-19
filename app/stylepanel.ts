// The style panel of the right sidebar (docs/adr/0254): the book, a paragraph style, a
// character style or a frame, following the caret of a .gm sheet unless pinned; their size,
// line pitch, tracking and kinsoku as written and as Golem resolved them; and the frame
// chains. The panel's changes stay a draft until applied: each change makes a new revision,
// given with the unsaved files to `golem kinsoku --schema 2 --snapshot-stdin` and to the trial
// build (Golem root ADR 0675, Golem root ADR 0674), and what both answered for that revision is
// shown. Applying is one undoable edit of the editor's buffer; discarding leaves the buffer as
// it was. A Golem without those options (rc4) shows why instead of the trial.
import { api, type Out } from "./api.ts";
import { withBuildDir } from "./buildlock.ts";
import type { Ctx } from "./ctx.ts";
import { esc } from "./esc.ts";
import { overflowSummary, withFirstAt } from "./frame-overflow.ts";
import { missingFontReruns } from "./libpanel.ts";
import { fromGolem, type Problem } from "./problems.ts";
import { allDocs, focused } from "./store.ts";
import { ask } from "./ui/dom.ts";
import { mountSelectMenus, selectMenuHtml, type SelectOption, type SelectTriggerElement } from "./ui/select-menu.ts";
import {
  candidates,
  chainOf,
  choiceOps,
  frameGraph,
  keyRows,
  kinsokuView,
  linkOps,
  runTrial,
  settles,
  showable,
  SIDES,
  styleAt,
  tableOf,
  type Choice,
  type Result,
  type Scope,
  type Side,
  type StyleAt,
} from "./style-panel-model.ts";
import { headerLine, readStrings, replay, tableNames, tomlArray, tomlString, type Op } from "./style-toml-patch.ts";

type PanelState = {
  project: string | null;
  /** The text the changes are made on: the editor's buffer, else the file. */
  base: string | null;
  ops: Op[];
  revision: number;
  result: Result | null;
  running: boolean;
  scope: Scope;
  pinned: boolean;
  caret: (StyleAt & { path: string }) | null;
  trialProblems: Problem[];
};

const st: PanelState = { project: null, base: null, ops: [], revision: 0, result: null, running: false, scope: { kind: "book" }, pinned: false, caret: null, trialProblems: [] };

/** The trial's G07139 for the problems tab, whose rows show its frames (docs/adr/0239). */
export const stylePanelProblems = (project: string): Problem[] => (st.project === project ? st.trialProblems : []);

const stylePath = (project: string) => `${project}/style.toml`;
const SIDE_LABEL: Record<Side, string> = { "start-add": "行頭禁則に追加", "start-remove": "行頭禁則から解除", "end-add": "行末禁則に追加", "end-remove": "行末禁則から解除" };
const SCOPES: [Scope["kind"], string][] = [["book", "本全体"], ["paragraph", "段落"], ["character", "文字"], ["frame", "フレーム"]];

const bufferOf = async (ctx: Ctx, project: string): Promise<string | null> =>
  ctx.editors.get(stylePath(project))?.text() ?? (await api.readText(stylePath(project)).catch(() => null));

const draftText = () => (st.base === null ? null : replay(st.base, st.ops).text);

/** The unsaved texts of the project's open sheets, by their paths in the project, with the draft of style.toml. */
const draftFiles = (ctx: Ctx, project: string, style: string): Record<string, string> => {
  const files: Record<string, string> = {};
  for (const d of allDocs(ctx.store.get())) {
    if (d.project !== project || !d.path.startsWith(project + "/")) continue;
    const text = ctx.editors.get(d.path)?.text() ?? d.text;
    if (text !== d.saved) files[d.path.slice(project.length + 1)] = text;
  }
  files["style.toml"] = style;
  return files;
};

let timer: ReturnType<typeof setTimeout> | null = null;
let lastHost: HTMLElement | null = null;

/** A new revision of the draft, tried after a short pause; only its own answers are shown. */
const retry = (ctx: Ctx, el: HTMLElement) => {
  st.revision++;
  st.running = true;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void trial(ctx, el, st.revision), 250);
};

const trial = async (ctx: Ctx, el: HTMLElement | null, revision: number) => {
  const project = st.project;
  const text = draftText();
  if (!project || text === null) return;
  const files = draftFiles(ctx, project, text);
  const run = (args: string[], input: string | null): Promise<Out> =>
    input === null ? api.tool("golem", project, args) : args[0] === "build" ? withBuildDir(project, () => api.toolInput(project, args, input)) : api.toolInput(project, args, input);
  const r = await runTrial(run, project, { revision, files });
  if (revision !== st.revision || project !== st.project || !showable(r, st.revision)) return;
  st.result = r;
  st.running = false;
  const overflows = r.trial.kind === "ok" ? r.trial.items.filter((d) => d.overflow) : [];
  const located = await Promise.all(overflows.map(async (d) => {
    const source = d.span ? files[d.span.file] ?? (await api.readText(`${project}/${d.span.file}`).catch(() => "")) : "";
    return d.overflow?.first ? { ...d, overflow: withFirstAt(source, d.overflow) } : d;
  }));
  st.trialProblems = fromGolem(project, "試し組み", located);
  ctx.refresh(["bottomPanel"]);
  if (el?.isConnected) draw(ctx, el);
};

const option = (value: string, label: string, selected: boolean): SelectOption => ({ value, label, selected });
const choiceValue = (c: Choice | null) => (c === null ? "" : c.kind === "named" ? `named:${c.name}` : c.kind);

const namesOf = (text: string, scope: Scope): string[] => {
  if (scope.kind === "paragraph") {
    const golem = st.result?.kinsoku.kind === "ok" && st.result.kinsoku.value.schema === 2 ? Object.keys(st.result.kinsoku.value.paragraphs) : [];
    return [...new Set(["body", ...tableNames(text, "paragraph-styles"), ...golem])].sort();
  }
  if (scope.kind === "character") return tableNames(text, "character-styles");
  if (scope.kind === "frame") return tableNames(text, "frames");
  return [];
};

const keysHtml = (text: string): string => {
  const rows = keyRows(text, st.scope);
  if (!rows.length) return "";
  return `<div class="sec"><h5>文字サイズ・行送り・トラッキング</h5><table class="style-keys"><tr><th></th><th>指定値</th><th>継承元</th><th>解決値</th><th></th></tr>${rows
    .map((r) => `<tr><td>${esc(r.label)}</td><td><input data-key="${esc(r.key)}" value="${esc(r.specified ?? "")}" placeholder="未指定"></td><td>${r.from ? `${esc(r.from.style)}：${esc(r.from.value)}` : r.specified === null ? "既定" : "—"}</td><td class="muted">Golem はこの値を返しません</td><td>${r.specified === null ? "" : `<span class="btn" data-reset-key="${esc(r.key)}">既定に戻す</span>`}</td></tr>`)
    .join("")}</table></div>`;
};

const kinsokuHtml = (text: string): string => {
  if (st.scope.kind !== "book" && st.scope.kind !== "paragraph") return "";
  if (!st.result) return `<div class="sec"><h5>禁則</h5><div class="empty">試し組みを待っています…</div></div>`;
  const v = kinsokuView(st.result.kinsoku, st.scope);
  const sets = tableNames(text, "kinsoku-sets");
  const book = st.scope.kind === "book";
  const disabled = v.setsDisabled !== null;
  const named = v.choice?.kind === "named" ? v.choice.name : null;
  const setEditor = named && !disabled
    ? SIDES.map((side) => {
        const list = readStrings(text, ["kinsoku-sets", named], side) ?? [];
        return `<div class="kset"><small>${esc(SIDE_LABEL[side])}</small>${list.map((c, i) => `<span class="chip" title="${esc(SIDE_LABEL[side])}">${esc(c)} <small>${esc(v.effective[side].find((x) => x.text === c)?.codes ?? [...c].map((x) => `U+${x.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`).join(" "))}</small><span class="x" data-drop-char="${esc(side)}" data-i="${i}">×</span></span>`).join("")}<input class="addchar" data-add-char="${esc(side)}" maxlength="8" placeholder="字"></div>`;
      }).join("")
    : "";
  return `<div class="sec"><h5>禁則</h5>
    ${v.errors.map((e) => `<div class="ng">${esc(e)}</div>`).join("")}
    ${v.conflicts.map((c) => `<div class="ng">競合：${esc(c.text)}（${esc(c.codes)}）を${c.side === "start" ? "行頭" : "行末"}で追加と解除の両方に書いています（${c.line} 行）</div>`).join("")}
    ${book && v.strength !== null ? `<div>強さ ${["strict", "loose"].map((s) => `<label><input type="radio" name="kstrength" value="${s}"${v.strength === s ? " checked" : ""}>${s}</label>`).join(" ")}　<label><input type="checkbox" data-hanging${v.hanging ? " checked" : ""}>ぶら下げ</label></div>` : ""}
    ${disabled ? `<div class="muted">${esc(v.setsDisabled!)}</div>` : `<div>集合 ${selectMenuHtml({
      attrs: "data-kset",
      options: [
        option("inherit", book ? "なし（強さだけ）" : "本全体に従う", v.choice?.kind === "inherit"),
        option("none", "使わない（none）", v.choice?.kind === "none"),
        ...[...new Set([...sets, ...(named ? [named] : [])])].map((n) => option(`named:${n}`, n, choiceValue(v.choice) === `named:${n}`)),
      ],
    })} <span class="btn" data-new-set>新しい集合…</span></div>`}
    ${v.inheritedFrom ? `<div class="muted">継承元：${esc(v.inheritedFrom)}</div>` : ""}
    ${setEditor}
    ${disabled ? "" : `<div class="keff"><small>解決した追加と解除（Golem の答え）</small>${SIDES.map((s) => `<div>${esc(SIDE_LABEL[s])}：${v.effective[s].map((x) => `${esc(x.text)} <small>${esc(x.codes)}</small>`).join("、") || "なし"}</div>`).join("")}</div>`}
  </div>`;
};

const framesHtml = (text: string): string => {
  if (st.scope.kind !== "frame") return "";
  const name = st.scope.name;
  if (!name) return `<div class="sec"><div class="empty">style.toml に [frames] がありません。</div></div>`;
  const g = frameGraph(text);
  const chain = chainOf(g, name);
  const link = g.links.get(name);
  const cs = candidates(g, name);
  const trial = st.result?.trial;
  const errors = trial?.kind === "ok" ? trial.settingErrors.filter((d) => /^G0339[0-4]$/.test(d.code)) : [];
  const overflows = trial?.kind === "ok" ? trial.overflows.filter((o) => o.origin === name || o.visits.some((v) => v.frame === name)) : [];
  return `<div class="sec"><h5>続き</h5>
    <div class="chain">${chain.frames.map((f, i) => `${i ? (f.offset ? "→（次のページ）" : "→（同じページ）") : ""}${esc(f.name)}`).join("")}${chain.cycle ? "→ …（循環）" : ""}</div>
    <div>次の枠 ${selectMenuHtml({
      attrs: "data-next",
      options: [
        option("", "続きなし", !link),
        ...cs.map((c) => option(c.name, c.name, link?.next === c.name)),
        ...(link && !cs.some((c) => c.name === link.next) ? [option(link.next, `${link.next}（使えない枠）`, true)] : []),
      ],
    })}
    ${selectMenuHtml({
      attrs: "data-offset",
      disabled: !link,
      options: [
        option("0", "同じページ", (link?.offset ?? 0) === 0),
        option("1", "次のページ", link?.offset === 1),
      ],
    })}</div>
    ${errors.map((d) => `<div class="ng">${esc(d.message)}（${esc(d.code)}）</div>`).join("")}
  </div>
  <div class="sec"><h5>試し組み</h5>${trial?.kind === "ok" ? overflows.map((o) => `<div class="warn">あふれ：${esc(overflowSummary(o))}（問題タブに表示）</div>`).join("") || `<div class="ok">この枠の列であふれはありません。</div>` : ""}</div>`;
};

const statusHtml = (): string => {
  const r = st.result;
  const reasons = [r?.trial.kind === "unsupported" ? r.trial.reason : null, r?.kinsoku.kind === "unsupported" ? r.kinsoku.reason : null, r?.trial.kind === "failed" ? r.trial.message : null].filter((x): x is string => !!x);
  const failed = st.base === null ? [] : replay(st.base, st.ops).failed;
  if (failed.length) reasons.push("style.toml のこの表はインラインの表かドットのキーで書いてあるか、TOML として読めないので、パネルからは変えられません。「定義に移動」で直接直してください");
  const ready = !!r && settles(r, st.revision) && !st.running && !failed.length;
  return `${reasons.map((m) => `<div class="ng">${esc(m)}</div>`).join("")}
  <div class="sec style-actions"><span class="muted">${st.running ? "試し組み中…" : r ? `版 ${r.revision}` : ""}${st.ops.length ? `・変更 ${st.ops.length} 件` : ""}</span>
  <span class="btn${ready && st.ops.length ? "" : " disabled"}" data-apply title="${ready ? "エディタに一回の変更として入れます（⌘Z で戻せます）" : "設定のエラーか古い結果のあいだは確定できません"}">適用</span>
  <span class="btn${st.ops.length ? "" : " disabled"}" data-discard>破棄</span></div>`;
};

const draw = (ctx: Ctx, el: HTMLElement) => {
  const text = draftText();
  if (!st.project) return void (el.innerHTML = `<div class="empty">プロジェクトのシートを開いてください。</div>`);
  if (text === null) return void (el.innerHTML = `<div class="empty">このプロジェクトに style.toml がありません。</div>`);
  const names = namesOf(text, st.scope);
  const c = st.caret;
  const head = `<div class="sec"><div class="seg">${SCOPES.map(([k, l]) => `<span data-scope="${k}" class="${st.scope.kind === k ? "on" : ""}">${l}</span>`).join("")}</div>
    ${st.scope.kind === "book" ? "" : selectMenuHtml({
      attrs: "data-name",
      options: names.map((n) => option(n, n, "name" in st.scope && st.scope.name === n)),
    })}
    <label><input type="checkbox" data-pin${st.pinned ? " checked" : ""}>固定</label>
    ${c ? `<div class="muted">カーソル：段落 ${esc(c.paragraph)}${c.character ? `・文字 ${esc(c.character)}` : ""}${c.frame ? `・フレーム ${esc(c.frame)}` : ""}</div>` : ""}
    ${c?.line && c.overrides.length ? `<div>原稿の上書き：<span class="link" data-goto-line="${c.line}">${esc(c.path.split("/").pop() ?? "")} ${c.line} 行　${esc(c.overrides.join(" "))}</span></div>` : ""}
    ${st.scope.kind === "book" ? "" : `<span class="btn" data-goto-def>定義に移動</span>`}</div>`;
  el.innerHTML = `<div class="stylepanel">${head}${keysHtml(text)}${kinsokuHtml(text)}${framesHtml(text)}${statusHtml()}</div>`;
  mountSelectMenus(el);
};

const scopeFor = (kind: Scope["kind"], text: string): Scope => {
  if (kind === "book") return { kind };
  const c = st.caret;
  const want = kind === "paragraph" ? c?.paragraph : kind === "character" ? c?.character : c?.frame;
  const names = namesOf(text, { kind, name: "" } as Scope);
  return { kind, name: want && names.includes(want) ? want : names[0] ?? "" } as Scope;
};

const change = (ctx: Ctx, el: HTMLElement, ops: Op[]) => {
  st.ops = [...st.ops, ...ops];
  draw(ctx, el);
  retry(ctx, el);
};

const tomlValue = (raw: string) => (/^-?\d+(\.\d+)?$/.test(raw.trim()) ? raw.trim() : tomlString(raw.trim()));

const apply = async (ctx: Ctx, el: HTMLElement) => {
  const project = st.project;
  if (!project || !st.result || !settles(st.result, st.revision) || st.running || !st.ops.length) return;
  const path = stylePath(project);
  if (!ctx.editors.get(path)) await ctx.open([path]);
  const editor = ctx.editors.get(path);
  if (!editor) return;
  // the buffer changed since the trial: try the changes on it again first
  if (editor.text() !== st.base) {
    st.base = editor.text();
    return retry(ctx, el);
  }
  const r = replay(st.base, st.ops);
  if (r.failed.length) return draw(ctx, el);
  editor.apply(r.edits, "style-panel");
  st.base = editor.text();
  st.ops = [];
  retry(ctx, el);
};

/** The caret's styles in the focused .gm sheet; the scope follows them unless pinned. */
const follow = (ctx: Ctx): boolean => {
  const d = focused(ctx.store.get());
  const e = d && d.path.endsWith(".gm") ? ctx.editors.get(d.path) : undefined;
  if (!d || !e) return false;
  const at = { ...styleAt(e.text(), e.range().from), path: d.path };
  if (JSON.stringify(at) === JSON.stringify(st.caret)) return false;
  st.caret = at;
  const text = draftText();
  if (!st.pinned && text !== null && st.scope.kind !== "book") {
    const kind = at.frame && st.scope.kind === "frame" ? "frame" : at.character && st.scope.kind === "character" ? "character" : st.scope.kind === "frame" || st.scope.kind === "character" ? st.scope.kind : "paragraph";
    st.scope = scopeFor(kind, text);
  }
  return true;
};

const render = async (el: HTMLElement, ctx: Ctx) => {
  lastHost = el;
  const project = focused(ctx.store.get())?.project ?? null;
  if (project !== st.project) Object.assign(st, { project, base: null, ops: [], result: null, trialProblems: [], caret: null });
  const base = project ? await bufferOf(ctx, project) : null;
  // the buffer changed (typing, or the file outside): the same changes are tried on it again
  const moved = base !== st.base;
  st.base = base;
  follow(ctx);
  draw(ctx, el);
  if (project && base !== null && (moved || !st.result)) retry(ctx, el);
  el.onclick = (ev) => {
    const t = ev.target as HTMLElement;
    const text = draftText();
    if (!project || text === null) return;
    const scope = t.closest<HTMLElement>("[data-scope]")?.dataset.scope as Scope["kind"] | undefined;
    if (scope) { st.scope = scopeFor(scope, text); return draw(ctx, el); }
    if (t.closest("[data-apply]")) return void apply(ctx, el);
    if (t.closest("[data-discard]")) { st.ops = []; draw(ctx, el); return retry(ctx, el); }
    const reset = t.closest<HTMLElement>("[data-reset-key]")?.dataset.resetKey;
    if (reset) return change(ctx, el, [{ kind: "remove", table: tableOf(st.scope), key: reset }]);
    const drop = t.closest<HTMLElement>("[data-drop-char]");
    if (drop && st.result) {
      const v = kinsokuView(st.result.kinsoku, st.scope);
      if (v.choice?.kind !== "named") return;
      const side = drop.dataset.dropChar as Side;
      const list = readStrings(text, ["kinsoku-sets", v.choice.name], side) ?? [];
      return change(ctx, el, [{ kind: "set", table: ["kinsoku-sets", v.choice.name], key: side, value: tomlArray(list.filter((_, i) => i !== Number(drop.dataset.i))) }]);
    }
    if (t.closest("[data-new-set]")) {
      const scopeNow = st.scope;
      return void ask("新しい集合の名前（英小文字、数字、-。none は使えません）").then((raw) => {
        const name = raw?.trim();
        if (!name || !/^[a-z][a-z0-9-]*$/.test(name) || name === "none") return;
        change(ctx, el, [{ kind: "set", table: ["kinsoku-sets", name], key: "start-add", value: "[]" }, ...choiceOps(scopeNow, { kind: "named", name })]);
      });
    }
    const line = t.closest<HTMLElement>("[data-goto-line]")?.dataset.gotoLine;
    if (line && st.caret) return void ctx.open([st.caret.path], { line: Number(line) });
    if (t.closest("[data-goto-def]")) return void ctx.open([stylePath(project)], { line: headerLine(text, tableOf(st.scope)) ?? 1 });
  };
  el.onchange = (ev) => {
    const t = ev.target as HTMLInputElement | SelectTriggerElement;
    const text = draftText();
    if (!project || text === null) return;
    if (t.matches("[data-pin]")) { st.pinned = (t as HTMLInputElement).checked; return; }
    if (t.matches("[data-name]")) { st.scope = { kind: st.scope.kind, name: t.value } as Scope; return draw(ctx, el); }
    if (t.matches("[data-key]")) {
      const key = t.dataset.key!;
      return change(ctx, el, t.value.trim() ? [{ kind: "set", table: tableOf(st.scope), key, value: tomlValue(t.value) }] : [{ kind: "remove", table: tableOf(st.scope), key }]);
    }
    if (t.matches("[name=kstrength]")) return change(ctx, el, [{ kind: "set", table: ["composition"], key: "kinsoku", value: tomlString(t.value) }]);
    if (t.matches("[data-hanging]")) return change(ctx, el, [{ kind: "set", table: ["composition"], key: "hanging-punctuation", value: String((t as HTMLInputElement).checked) }]);
    if (t.matches("[data-kset]")) {
      const c: Choice = t.value === "inherit" ? { kind: "inherit" } : t.value === "none" ? { kind: "none" } : { kind: "named", name: t.value.slice("named:".length) };
      return change(ctx, el, choiceOps(st.scope, c));
    }
    if (t.matches("[data-add-char]") && st.result) {
      const v = kinsokuView(st.result.kinsoku, st.scope);
      const ch = t.value.replace(/\n/g, "");
      if (v.choice?.kind !== "named" || !ch) return;
      const side = t.dataset.addChar as Side;
      const list = readStrings(text, ["kinsoku-sets", v.choice.name], side) ?? [];
      // each element is one extended grapheme cluster (Golem root ADR 0675)
      const added = [...new Intl.Segmenter().segment(ch)].map((s) => s.segment).filter((s) => !list.includes(s));
      return change(ctx, el, [{ kind: "set", table: ["kinsoku-sets", v.choice.name], key: side, value: tomlArray([...list, ...added]) }]);
    }
    if (st.scope.kind === "frame" && (t.matches("[data-next]") || t.matches("[data-offset]"))) {
      const next = (el.querySelector<SelectTriggerElement>("[data-next]")?.value ?? "") || null;
      const offset = el.querySelector<SelectTriggerElement>("[data-offset]")?.value === "1" ? 1 : 0;
      return change(ctx, el, linkOps(st.scope.name, next, offset));
    }
  };
};

export const mountStylePanel = (ctx: Ctx) => {
  ctx.rightSidebar.style = { icon: "type", title: "スタイル", render };
  missingFontReruns.set("試し組み", async (c, project) => {
    if (st.project !== project || st.base === null) return;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    st.running = true;
    await trial(c, lastHost, ++st.revision);
  });
  // the caret moves without a redraw of the right sidebar: follow it while the panel is shown
  const onCaret = () => {
    const s = ctx.store.get();
    if (!s.showRightSidebar || s.rightSidebarPanel !== "style" || st.pinned) return;
    if (follow(ctx)) ctx.refresh(["rightSidebar"]);
  };
  document.addEventListener("keyup", onCaret);
  document.addEventListener("mouseup", onCaret);
};
