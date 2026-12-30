// What the screens of a conversion (docs/adr/0061) and of an import again (docs/adr/0368) both show.
import type { ImportDiagnostic, ImportFormat } from "./api.ts";
import { esc } from "./esc.ts";
import { basename } from "./path.ts";

export const formatLabel = (format: ImportFormat): string => {
  switch (format) {
    case "gfm": return "GFM";
    case "zenn": return "Zenn Markdown";
    case "latex": return "LaTeX 本文";
    case "tikz": return "TikZ";
  }
};

export const diagnosticsHtml = (diagnostics: ImportDiagnostic[]): string =>
  diagnostics.length
    ? `<ul class="mdconv-diags">${diagnostics.map((d) => {
      const tag = d.isPreamble ? " [プリアンブル]" : d.isUnsupported ? " [未対応]" : "";
      const outPos = d.outputLine !== null ? ` → 出力 ${d.outputLine} 行目` : "";
      const snip = d.snippet ? ` <code>${esc(d.snippet)}</code>` : "";
      return `<li><strong>${esc(d.severity)}[${esc(d.code)}]</strong>${tag} 入力 ${d.line}:${d.column}${outPos}: ${esc(d.message)}${snip}</li>`;
    }).join("")}</ul>`
    : `<p class="mdconv-diags-empty">診断はありません。</p>`;

/** The manuscripts whose Markdown is gone, for the writer to look at (docs/adr/0368). */
export const orphansHtml = (orphans: string[]): string =>
  orphans.length ? `<p class="mdconv-orphans">元の Markdown が無い原稿：${orphans.map((p) => esc(basename(p))).join("、")}</p>` : "";
