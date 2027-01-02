// What the screens of a conversion (docs/adr/0061) and of an import again (docs/adr/0368) both show.
import type { AddedStyle, ImportDiagnostic, ImportFormat, StyleAddition } from "./api.ts";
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
      return `<li><strong>${esc(d.severity)}[${esc(d.code)}]</strong>${tag} 入力 ${d.file ? `${esc(d.file)} ` : ""}${d.line}:${d.column}${outPos}: ${esc(d.message)}${snip}</li>`;
    }).join("")}</ul>`
    : `<p class="mdconv-diags-empty">診断はありません。</p>`;

const numbering = (a: AddedStyle): string => (!a.numbered ? "なし" : a.shares === null ? "章ごと" : `「${a.shares}」と続き番号`);

/** The settings that style.toml lacks, as Golem gave them, and the mark to add them or why it cannot (docs/adr/0369). */
export const styleAdditionHtml = (style: StyleAddition, unsaved: boolean): string => {
  if (style.status === "none") return "";
  const append = style.status === "append";
  const rows = style.added.map((a) => `<tr>${[a.environment, a.example, numbering(a), a.style].map((x) => `<td>${esc(x)}</td>`).join("")}</tr>`).join("");
  return `<section class="mdconv-style"><div class="mdconv-style-body"><div class="mdconv-sub">定理などの設定（${style.added.length}）</div>
    <p>この原稿を組むには、次の設定が要ります。${append ? "<br>保存するときに、本の style.toml の末尾に足します。今ある設定は変えません。" : ""}</p>
    <div class="mdconv-style-row"><table><tr><th>原稿での名前</th><th>本での見え方</th><th>番号</th><th>スタイルの名前</th></tr>${rows}</table>
    <details open><summary>足す内容</summary><pre>\n${esc(style.toml)}</pre></details></div></div>
    ${append
    ? `${unsaved ? "<p>style.toml には、保存していない変更があります。その変更も一緒に保存します</p>" : ""}
    <label class="mdconv-opt"><input type="checkbox" data-style checked> 保存するときに style.toml に足す</label>
    <p class="mdconv-style-off" data-style-off hidden>足すまで、この原稿は組めません</p>`
    : `<p>style.toml には足せません：${esc(style.reason)}</p>
    <div><span class="btn" data-copy-style>足す内容をコピー</span></div>`}
  </section>`;
};

/** The manuscripts whose Markdown is gone, for the writer to look at (docs/adr/0368). */
export const orphansHtml = (orphans: string[]): string =>
  orphans.length ? `<p class="mdconv-orphans">元の Markdown が無い原稿：${orphans.map((p) => esc(basename(p))).join("、")}</p>` : "";
