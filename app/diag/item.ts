// The HTML of one diagnostic: an item of the diagnostics panel (docs/adr/0015) and
// an added error in the assistant's check (docs/adr/0088). Every value is escaped,
// also those parseDiagnostics already made numbers (docs/adr/0208).
import { esc } from "../esc.ts";
import type { Diagnostic } from "./parse.ts";

type Icon = (name: string, size: number) => string;

const SEV: Record<Diagnostic["severity"], [string, string]> = {
  error: ["circle-x", "エラー"],
  warning: ["triangle-alert", "警告"],
  notice: ["info", "notice"],
  info: ["info", "info"],
};

const n = (v: number) => esc(String(v));

/** An item of the diagnostics panel; `i` is its index in the sorted list. */
export const diagItemHtml = (d: Diagnostic, i: number, icon: Icon) =>
  `<div class="dgi ${esc(d.severity)}" data-i="${i}" title="${esc(SEV[d.severity]?.[1] ?? d.severity)}">${icon(SEV[d.severity]?.[0] ?? "info", 13)}<div class="dgb"><div>${esc(d.message)}</div><small>${esc(d.code)}${
    d.span ? ` · ${n(d.span.line)} 行 ${n(d.span.column)} 列` : ""
  }${d.facts && Object.keys(d.facts).length ? ` · ${Object.entries(d.facts).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join("、")}` : ""}</small>${(d.related ?? [])
    .map((r) => `<small class="rel">${esc(r.message ?? "")}${r.span ? `（${esc(r.span.file)} ${n(r.span.line)} 行）` : ""}</small>`)
    .join("")}</div></div>`;

/** An error the assistant's answer would add, in the check's list. */
export const addedErrorHtml = (d: Diagnostic) => `<li>${d.span ? `${n(d.span.line)} 行：` : ""}${esc(d.message)}<small>${esc(d.code)}</small></li>`;
