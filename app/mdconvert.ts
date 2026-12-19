// "原稿に変換" for Markdown (.md) and TeX (.tex) sheets via `golem import` (docs/adr/0061).
import { addCommands } from "./commands.ts";
import { api } from "./api.ts";
import type { Ctx } from "./ctx.ts";
import { runDiag, showDiag } from "./diag/mount.ts";
import { esc } from "./esc.ts";
import { icon } from "./icons.ts";
import { withCause } from "./messages.ts";
import { basename, rel } from "./path.ts";
import { allDocs, focused } from "./store.ts";
import { choiceDialog, onPress } from "./ui/dom.ts";
import { reloadTree, treeMenus } from "./ui/tree.ts";
import { projectOf } from "./workspace.ts";

export type ImportFormat = "gfm" | "zenn" | "latex" | "tikz";

export type ImportDiagnostic = {
  line: number;
  column: number;
  severity: string;
  code: string;
  message: string;
  snippet: string | null;
  isPreamble: boolean;
  isUnsupported: boolean;
  outputLine: number | null;
};

export type ConversionPreview = {
  source: string;
  destination: string;
  project: string | null;
  format: ImportFormat;
  overwrite: boolean;
  revision: string;
  sourceText: string;
  existingGm: string | null;
  gm: string;
  diagnostics: ImportDiagnostic[];
  rawStderr: string;
};

export type PreviewChoice = {
  registerChapter: boolean;
  runCheck: boolean;
};

export type DiffLine = {
  kind: "same" | "del" | "add";
  text: string;
};

export const isConvertiblePath = (path: string): boolean => {
  const lower = path.toLowerCase();
  return lower.endsWith(".md") || lower.endsWith(".tex");
};

export const formatOptionsFor = (path: string): { format: ImportFormat; label: string }[] => {
  const lower = path.toLowerCase();
  if (lower.endsWith(".md")) {
    return [
      { format: "gfm", label: "GFM（GitHub Flavored Markdown）" },
      { format: "zenn", label: "Zenn Markdown" },
    ];
  }
  if (lower.endsWith(".tex")) {
    return [
      { format: "latex", label: "LaTeX 本文" },
      { format: "tikz", label: "TikZ（単体の図）" },
    ];
  }
  return [];
};

const formatLabel = (format: ImportFormat): string => {
  switch (format) {
    case "gfm": return "GFM";
    case "zenn": return "Zenn Markdown";
    case "latex": return "LaTeX 本文";
    case "tikz": return "TikZ";
  }
};

export const computeLineDiff = (before: string, after: string): DiffLine[] => {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  const m = a.length;
  const n = b.length;
  // Simple prefix/suffix trimming keeps common edits fast and compact.
  let prefix = 0;
  while (prefix < m && prefix < n && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < m - prefix && suffix < n - prefix && a[m - 1 - suffix] === b[n - 1 - suffix]) suffix++;
  const out: DiffLine[] = [];
  for (let i = 0; i < prefix; i++) out.push({ kind: "same", text: a[i] });
  for (let i = prefix; i < m - suffix; i++) out.push({ kind: "del", text: a[i] });
  for (let i = prefix; i < n - suffix; i++) out.push({ kind: "add", text: b[i] });
  for (let i = m - suffix; i < m; i++) out.push({ kind: "same", text: a[i] });
  return out;
};

const renderMarkedLines = (text: string, marked: Map<number, "preamble" | "unsupported">): string =>
  text.split("\n").map((line, i) => {
    const no = i + 1;
    const tag = marked.get(no);
    const cls = tag ? ` class="mdconv-line mdconv-${tag}"` : ' class="mdconv-line"';
    const note = tag === "preamble" ? ' data-note="preamble"' : tag === "unsupported" ? ' data-note="unsupported"' : "";
    return `<div${cls}${note}><span class="mdconv-no">${no}</span><span>${esc(line)}</span></div>`;
  }).join("");

export const buildPreviewHtml = (preview: ConversionPreview): string => {
  const srcMarked = new Map<number, "preamble" | "unsupported">();
  const outMarked = new Map<number, "preamble" | "unsupported">();
  let hasPreamble = false;
  for (const d of preview.diagnostics) {
    if (d.isPreamble) {
      hasPreamble = true;
      srcMarked.set(d.line, "preamble");
      if (d.outputLine !== null) outMarked.set(d.outputLine, "preamble");
    } else if (d.isUnsupported) {
      if (!srcMarked.has(d.line)) srcMarked.set(d.line, "unsupported");
      if (d.outputLine !== null && !outMarked.has(d.outputLine)) outMarked.set(d.outputLine, "unsupported");
    }
  }
  const preambleNotice = hasPreamble
    ? `<p class="mdconv-preamble-note">プリアンブル（評価せず原文を保持）があります。変換結果を確認してから保存してください。</p>`
    : "";
  const diagHtml = preview.diagnostics.length
    ? `<ul class="mdconv-diags">${preview.diagnostics.map((d) => {
      const tag = d.isPreamble ? " [プリアンブル]" : d.isUnsupported ? " [未対応]" : "";
      const outPos = d.outputLine !== null ? ` → 出力 ${d.outputLine} 行目` : "";
      const snip = d.snippet ? ` <code>${esc(d.snippet)}</code>` : "";
      return `<li><strong>${esc(d.severity)}[${esc(d.code)}]</strong>${tag} 入力 ${d.line}:${d.column}${outPos}: ${esc(d.message)}${snip}</li>`;
    }).join("")}</ul>`
    : `<p class="mdconv-diags-empty">診断はありません。</p>`;
  const diffHtml = preview.overwrite && preview.existingGm !== null
    ? `<section class="mdconv-diff"><div class="mdconv-sub">上書き差分（${esc(basename(preview.destination))}）</div><pre>${
      computeLineDiff(preview.existingGm, preview.gm).map((l) => {
        const prefix = l.kind === "add" ? "+" : l.kind === "del" ? "-" : " ";
        return `<div class="mdconv-diff-${l.kind}">${esc(prefix + l.text)}</div>`;
      }).join("")
    }</pre></section>`
    : "";
  const projectOpts = preview.project !== null
    ? `<label class="mdconv-opt"><input type="checkbox" data-register> 保存後に manifest.toml の chapters に登録する</label>
       <label class="mdconv-opt"><input type="checkbox" data-check> 保存後に golem check を実行する</label>`
    : "";
  const saveLabel = preview.overwrite ? "上書き保存する" : "保存する";
  return `<div class="dim"><div class="dialog mdconv-dialog">
    <div class="mtitle">原稿に変換：${esc(basename(preview.source))} → ${esc(basename(preview.destination))}（${esc(formatLabel(preview.format))}）</div>
    ${preambleNotice}
    <div class="mdconv-panes">
      <section><div class="mdconv-sub">変換前（${esc(basename(preview.source))}）</div><div class="mdconv-code">${renderMarkedLines(preview.sourceText, srcMarked)}</div></section>
      <section><div class="mdconv-sub">変換後（${esc(basename(preview.destination))}）</div><div class="mdconv-code">${renderMarkedLines(preview.gm, outMarked)}</div></section>
    </div>
    ${diagHtml}
    ${diffHtml}
    <div class="mdconv-opts">${projectOpts}</div>
    <div class="mbuttons"><span class="btn" data-x>やめる</span><span class="btn pri" data-ok>${esc(saveLabel)}</span></div>
  </div></div>`;
};

const showPreviewDialog = (preview: ConversionPreview): Promise<PreviewChoice | null> =>
  new Promise((resolve) => {
    const wrapper = document.createElement("template");
    wrapper.innerHTML = buildPreviewHtml(preview);
    const dim = wrapper.content.firstElementChild as HTMLElement;
    const done = (choice: PreviewChoice | null) => {
      dim.remove();
      resolve(choice);
    };
    onPress(dim, (e) => {
      const t = e.target as HTMLElement;
      if (t === dim || t.closest("[data-x]")) return done(null);
      if (t.closest("[data-ok]")) {
        const reg = Boolean(dim.querySelector<HTMLInputElement>("[data-register]")?.checked);
        const chk = Boolean(dim.querySelector<HTMLInputElement>("[data-check]")?.checked);
        done({ registerChapter: reg, runCheck: chk });
      }
    });
    document.body.append(dim);
  });

export type ConvertHooks = {
  pickFormat?: (source: string, options: { format: ImportFormat; label: string }[]) => Promise<ImportFormat | null>;
  confirmPreview?: (preview: ConversionPreview) => Promise<PreviewChoice | null>;
};

export const convertToGm = async (ctx: Ctx, sourcePath?: string, hooks: ConvertHooks = {}) => {
  try {
    const path = sourcePath ?? focused(ctx.store.get())?.path;
    if (!path || !isConvertiblePath(path)) return;
    const options = formatOptionsFor(path);
    if (!options.length) return;
    const pickFormat = hooks.pickFormat ?? (async (src, opts) => {
      const idx = await choiceDialog(
        "原稿に変換",
        `${basename(src)} の入力形式を選んでください。`,
        opts.map((o) => o.label),
        { escape: true },
      );
      return idx === null ? null : opts[idx]?.format ?? null;
    });
    const format = await pickFormat(path, options);
    if (!format) return;
    const d = allDocs(ctx.store.get()).find((doc) => doc.path === path);
    const projectHint = d?.project ?? projectOf(path, ctx.projects);
    const live = d ? ctx.editors.get(path)?.text() ?? d.text : null;
    const preview = await api.previewManuscriptConversion(path, projectHint, format, live);
    const confirmPreview = hooks.confirmPreview ?? showPreviewDialog;
    const choice = await confirmPreview(preview);
    if (!choice) return;
    const { destination: to, project, chapterRegistered } = await api.saveManuscriptConversion(
      path,
      projectHint,
      format,
      preview.revision,
      preview.overwrite,
      choice.registerChapter,
      live,
    );
    await reloadTree(ctx);
    await ctx.open([to]);
    ctx.toast(`${basename(to)} を保存しました${chapterRegistered ? "（manifest.toml の chapters に登録しました）" : ""}`);
    if (!choice.runCheck || !project) return;
    const result = await runDiag(ctx, project, "check");
    if (result && (result.raw !== null || result.items.some((x) => x.severity === "error" && x.span?.file === rel(project, to)))) showDiag(ctx, project, "check");
  } catch (error) {
    ctx.notify({ message: withCause("原稿に変換できませんでした。括弧の中の理由を確かめてから、もう一度「原稿に変換」を選んでください", error), level: "error", sticky: true });
  }
};

export const mountMdConvert = (ctx: Ctx) => {
  addCommands(ctx.commands, {
    id: "md.convertToGm",
    menu: true,
    label: "原稿に変換",
    icon: "arrow-right-left",
    when: (s) => {
      const doc = focused(s);
      return doc !== null && (doc.kind === "md" || isConvertiblePath(doc.path));
    },
    run: (c) => convertToGm(c),
  });
  treeMenus.push((path, dir) => !dir && isConvertiblePath(path)
    ? [{ label: "原稿に変換", icon: icon("arrow-right-left", 14), run: () => void convertToGm(ctx, path) }]
    : []);
};
