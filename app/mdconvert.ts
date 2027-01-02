// "原稿に変換" for Markdown (.md) and TeX (.tex) sheets via `golem import` (docs/adr/0061).
import { addCommands } from "./commands.ts";
import { api, type ImportDiagnostic, type ImportFormat, type ImportRoute, type StyleAddition } from "./api.ts";
import type { Ctx } from "./ctx.ts";
import { runDiag, showDiag } from "./diag/mount.ts";
import { esc } from "./esc.ts";
import { icon } from "./icons.ts";
import { converted, oneImport, sayCancelled, stopEarlierLoad, waited, type ImportAsks } from "./import-run.ts";
import { diagnosticsHtml, formatLabel, orphansHtml, styleAdditionHtml } from "./import-html.ts";
import { withCause } from "./messages.ts";
import { basename, rel } from "./path.ts";
import { allDocs, focused } from "./store.ts";
import { importSheets, savingStyle, stylePath } from "./theorem-style.ts";
import { choiceDialog, onPress } from "./ui/dom.ts";
import { copyText } from "./ui/notices.ts";
import { hasUnsaved, notifyReimport } from "./reimport-notice.ts";
import { settleReimport } from "./ui/reimportdialog.ts";
import { reloadTree, treeMenus } from "./ui/tree.ts";
import { followOwnWrite } from "./watchmount.ts";
import { waitClock } from "./waiting.ts";
import { projectOf } from "./workspace.ts";

export type { ImportDiagnostic, ImportFormat };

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
  /** The manuscripts whose Markdown is gone (docs/adr/0368). */
  orphans?: string[];
  /** What style.toml lacks for the theorems of a LaTeX source (docs/adr/0369). */
  style?: StyleAddition;
  /** The sheet of style.toml has changes that are saved with the settings. */
  styleUnsaved?: boolean;
};

export type PreviewChoice = {
  registerChapter: boolean;
  runCheck: boolean;
  appendStyle?: boolean;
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
      if (!d.file) srcMarked.set(d.line, "preamble");
      if (d.outputLine !== null) outMarked.set(d.outputLine, "preamble");
    } else if (d.isUnsupported) {
      if (!d.file && !srcMarked.has(d.line)) srcMarked.set(d.line, "unsupported");
      if (d.outputLine !== null && !outMarked.has(d.outputLine)) outMarked.set(d.outputLine, "unsupported");
    }
  }
  const preambleNotice = hasPreamble
    ? `<p class="mdconv-preamble-note">プリアンブル（評価せず原文を保持）があります。変換結果を確認してから保存してください。</p>`
    : "";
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
    ${diagnosticsHtml(preview.diagnostics)}
    ${styleAdditionHtml(preview.style ?? { status: "none" }, !!preview.styleUnsaved)}
    ${orphansHtml(preview.orphans ?? [])}
    ${diffHtml}
    <div class="mdconv-opts">${projectOpts}</div>
    <div class="mbuttons"><span class="btn" data-x>やめる</span><span class="btn pri" data-ok>${esc(saveLabel)}</span></div>
  </div></div>`;
};

export const showPreviewDialog = (preview: ConversionPreview): Promise<PreviewChoice | null> =>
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
        const style = Boolean(dim.querySelector<HTMLInputElement>("[data-style]")?.checked);
        return done({ registerChapter: reg, runCheck: chk, appendStyle: style });
      }
      if (t.closest("[data-copy-style]") && preview.style?.status === "blocked") void copyText(preview.style.toml);
    });
    dim.addEventListener("change", (e) => {
      const mark = (e.target as HTMLElement).closest<HTMLInputElement>("[data-style]");
      if (mark) dim.querySelector<HTMLElement>("[data-style-off]")!.hidden = mark.checked;
    });
    document.body.append(dim);
  });

export type ConvertHooks = {
  pickFormat?: (source: string, options: { format: ImportFormat; label: string }[]) => Promise<ImportFormat | null>;
  confirmPreview?: (preview: ConversionPreview) => Promise<PreviewChoice | null>;
  settle?: typeof settleReimport;
} & Partial<ImportAsks>;

type Asks = Required<ConvertHooks>;
type Source = { path: string; project: string | null; text: () => string | null };

const TITLE = "原稿に変換";
const askChoice: Asks["ask"] = (title, message, options) => choiceDialog(title, message, options, { escape: true });

/** Runs golem check after a save and shows what it found in the manuscript. */
const checkAfter = async (ctx: Ctx, project: string, to: string) => {
  const result = await runDiag(ctx, project, "check");
  if (result && (result.raw !== null || result.items.some((x) => x.severity === "error" && x.span?.file === rel(project, to)))) showDiag(ctx, project, "check");
};

/** Converts into a new manuscript, or over the whole of one that is there. */
const convertWhole = async (ctx: Ctx, asks: Asks, source: Source, destination?: string) => {
  const format = await asks.pickFormat(source.path, formatOptionsFor(source.path));
  if (!format) return;
  const live = source.text();
  const latex = format === "latex";
  const sheets = latex ? importSheets(ctx, source.path, source.project) : undefined;
  const made = await converted(ctx, asks, source.path, (run) =>
    api.previewManuscriptConversion(source.path, source.project, format, live, destination, sheets, run));
  if (!made) return;
  const { value: preview, noLimits } = made;
  const book = source.project ?? preview.project;
  const style = preview.style?.status === "append" && book !== null ? { path: stylePath(book), toml: preview.style.toml } : null;
  const choice = await asks.confirmPreview({ ...preview, styleUnsaved: style !== null && sheets?.drafts[style.path] !== undefined });
  if (!choice) return;
  const appendStyle = style !== null && !!choice.appendStyle;
  const save = () => {
    // the sheets as they are now: Rust stops when they are not those of the preview (docs/adr/0369)
    const now = { text: latex ? source.text() : live, sheets: sheets && importSheets(ctx, source.path, source.project, Object.keys(sheets.drafts)) };
    return waited(asks.clock, "importSave", (stop) => api.saveManuscriptConversion(
      source.path,
      source.project,
      format,
      preview.revision,
      preview.overwrite,
      choice.registerChapter,
      now.text,
      destination,
      now.sheets,
      appendStyle,
      { stop, noLimits },
    ));
  };
  const saved = appendStyle ? await savingStyle(ctx, style.path, style.toml, save) : await save();
  if (saved.kind !== "done") return sayCancelled(ctx, source.path, noLimits);
  const { destination: to, project, chapterRegistered } = saved.value;
  await reloadTree(ctx);
  await ctx.open([to]);
  const also = [...(appendStyle ? ["style.toml に定理などの設定を足しました"] : []), ...(chapterRegistered ? ["manifest.toml の chapters に登録しました"] : [])];
  const added = also.length ? `（${also.join("、")}）` : "";
  if (style && !appendStyle)
    ctx.notify({ level: "warning", sticky: true, message: `warning[A14044]: ${basename(to)} を保存しました${added}。定理などの設定が足りないので、まだ組めません。もう一度「原稿に変換」を選ぶと足せます` });
  else ctx.toast(`${basename(to)} を保存しました${added}`);
  if (choice.runCheck && project) await checkAfter(ctx, project, to);
};

/** A manuscript without a record that can be the base: nothing tells the editor's changes apart (docs/adr/0368). */
const withoutBase = async (ctx: Ctx, asks: Asks, source: Source, destination: string, reason: string | null) => {
  const [md, gm] = [basename(source.path), basename(destination)];
  const way = await asks.ask(
    `${gm} の元の Markdown が分かりません`,
    [
      ...(reason ? [reason] : []),
      `${md} のどこが新しいのかを決められないので、${gm} に自動では合わせません。`,
      "",
      "取り込み済みとして記録すると、原稿は変わらず、次からは、この Markdown との違いだけを合わせます。",
      "この Markdown の中身が、もう原稿に入っているときに選んでください。",
    ].join("\n"),
    ["この Markdown を取り込み済みとして記録する", "上書きする"],
  );
  if (way === null) return;
  if (way === 1) return convertWhole(ctx, asks, source, destination);
  const format = await asks.pickFormat(source.path, formatOptionsFor(source.path));
  if (!format) return;
  await api.recordImport(source.path, source.project, destination, format, source.text());
  await reloadTree(ctx);
  ctx.toast(`${md} を、${gm} に取り込み済みとして記録しました`);
};

/** Saves the unsaved changes of the manuscript, which the import goes into; false when they stay unsaved. */
const saveManuscript = async (ctx: Ctx, path: string): Promise<boolean> => {
  if (ctx.editors.get(path)?.composing()) throw new Error("error[A14018]: 日本語の変換を確定してからやりなおしてください");
  if (!hasUnsaved(ctx, path)) return true;
  const written = await ctx.save([path], { explicit: true });
  return written.has(path);
};

const importAgain = async (ctx: Ctx, asks: Asks, source: Source, destination: string, dialect: ImportFormat) => {
  if (!(await saveManuscript(ctx, destination))) return;
  const options = formatOptionsFor(source.path);
  // the dialect of the last import comes first
  const format = await asks.pickFormat(source.path, [
    ...options.filter((o) => o.format === dialect).map((o) => ({ ...o, label: `${o.label}（前の取り込みと同じ）` })),
    ...options.filter((o) => o.format !== dialect),
  ]);
  if (!format) return;
  const preview = await api.previewReimport(source.path, source.project, destination, format, source.text());
  if (preview.kind === "noBase") return withoutBase(ctx, asks, source, destination, preview.reason);
  if (preview.unchanged) {
    const orphans = preview.orphans.map(basename);
    ctx.toast(`前の取り込みから変わった所はありません${orphans.length ? `。元の Markdown が無い原稿：${orphans.join("、")}` : ""}`);
    return;
  }
  const choice = await asks.settle(preview, asks.ask);
  if (!choice) return;
  if (hasUnsaved(ctx, destination))
    throw new Error(`error[A14019]: 選んでいるあいだに ${basename(destination)} が直されました。もう一度「原稿に変換」から確認してください`);
  const outcome = await api.saveReimport(
    source.path, source.project, destination, format, preview.revision, choice.picks, choice.registerChapter, source.text(),
  );
  await followOwnWrite(ctx, destination);
  await reloadTree(ctx);
  await ctx.open([destination]);
  notifyReimport(ctx, outcome);
  if (choice.runCheck && outcome.project) await checkAfter(ctx, outcome.project, destination);
};

/** Follows the records to the manuscript, asking where they do not settle it (docs/adr/0368). */
const follow = async (ctx: Ctx, asks: Asks, source: Source, route: ImportRoute, asked = false): Promise<void> => {
  const md = basename(source.path);
  const chosen = async (manuscript: string) =>
    follow(ctx, asks, source, await api.locateImport(source.path, source.project, manuscript), true);
  switch (route.kind) {
    case "fresh":
      return convertWhole(ctx, asks, source);
    case "missing": {
      const way = await asks.ask(
        TITLE,
        `前に取り込んだ ${basename(route.manuscript)} が見つかりません。名前を変えたか移したときは、元の名前と場所に戻すと、続きから取り込みなおせます。`,
        ["新しく作る"],
      );
      return way === 0 ? convertWhole(ctx, asks, source) : undefined;
    }
    case "choose": {
      const way = await asks.ask(TITLE, `${md} は、二つ以上の原稿に取り込まれています。どの原稿に取り込みなおしますか。`, route.manuscripts.map((p) => source.project ? rel(source.project, p) : p));
      return way === null ? undefined : chosen(route.manuscripts[way]);
    }
    case "renamed": {
      const names = route.manuscripts.map((p, i) => [basename(p), basename(route.sources[i])]);
      const way = await asks.ask(
        TITLE,
        names.map(([gm, from]) => `${gm} は ${from} から取り込みましたが、${from} が見つかりません。`).join("\n") + `\n${md} を、その新しい版として使いますか。`, // ADR 0189: not an error text
        [...names.map(([gm]) => `${gm} の新しい版として使う`), "新しい原稿を作る"],
      );
      if (way === null) return;
      return way === names.length ? convertWhole(ctx, asks, source) : chosen(route.manuscripts[way]);
    }
    case "noBase":
      return withoutBase(ctx, asks, source, route.destination, route.reason);
    case "again":
      if (route.other && !asked) {
        const way = await asks.ask(TITLE, `この原稿は ${basename(route.other)} から取り込みました。${md} を、その新しい版として使いますか。`, ["使う"]);
        if (way !== 0) return;
      }
      return importAgain(ctx, asks, source, route.destination, route.dialect);
  }
};

const convertOne = async (ctx: Ctx, path: string, hooks: ConvertHooks) => {
  try {
    const asks: Asks = {
      pickFormat: async (src, opts) => {
        const idx = await askChoice(TITLE, `${basename(src)} の入力形式を選んでください。`, opts.map((o) => o.label));
        return idx === null ? null : opts[idx]?.format ?? null;
      },
      confirmPreview: showPreviewDialog,
      ask: askChoice,
      settle: settleReimport,
      clock: waitClock,
      ...hooks,
    };
    const doc = () => allDocs(ctx.store.get()).find((d) => d.path === path);
    const source: Source = {
      path,
      project: doc()?.project ?? projectOf(path, ctx.projects),
      text: () => {
        const d = doc();
        return d ? ctx.editors.get(path)?.text() ?? d.text : null;
      },
    };
    if (!path.toLowerCase().endsWith(".md")) return await convertWhole(ctx, asks, source);
    await follow(ctx, asks, source, await api.locateImport(path, source.project));
  } catch (error) {
    ctx.notify({ message: withCause("error[A14001]: 原稿に変換できませんでした。括弧の中の理由を確かめてから、もう一度「原稿に変換」を選んでください", error), level: "error", sticky: true });
  }
};

/** One import at a time in the whole app (docs/adr/0374). */
export const convertToGm = async (ctx: Ctx, sourcePath?: string, hooks: ConvertHooks = {}): Promise<void> => {
  const path = sourcePath ?? focused(ctx.store.get())?.path;
  if (path && isConvertiblePath(path)) await oneImport(ctx, () => convertOne(ctx, path, hooks));
};

export const mountMdConvert = (ctx: Ctx) => {
  stopEarlierLoad();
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
