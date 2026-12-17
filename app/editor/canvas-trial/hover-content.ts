// The body of a text's hover in the Canvas editor (docs/adr/0277): the LSP's text above, and the
// definitions below, the first with its excerpt. Apart from the view so that it is tested with node --test.
import { esc } from "../../esc.ts";
import type { HighlightSpan, HoverDefinition, SymbolHover } from "../types.ts";

const renderSpans = (spans: readonly HighlightSpan[]): string =>
  spans.map((span) => (span.className ? `<span class="${esc(span.className)}">${esc(span.text)}</span>` : esc(span.text))).join("");

/** The HTML of a hover: a text, or a text and the rows of the definitions, each a button with its index. */
export const hoverHtml = (found: string | SymbolHover): string => {
  if (typeof found === "string") return `<div class="hover">${esc(found)}</div>`;
  const text = found.highlightedText
    ? `<div class="hover">${found.highlightedText.map(renderSpans).join("\n")}</div>`
    : found.text
      ? `<div class="hover">${esc(found.text)}</div>`
      : "";
  if (!found.definitions.length) return text;
  const body = found.excerpt
    ? (found.excerpt.highlightedLines
      ? found.excerpt.highlightedLines.map(renderSpans)
      : found.excerpt.lines.map((line) => esc(line)))
    : null;
  const excerpt = body
    ? `<pre class="hover-excerpt">${[...body, ...(found.excerpt!.truncated ? ["…"] : [])].join("\n")}</pre>`
    : "";
  const rows = found.definitions.map((definition, i) =>
    `<button type="button" class="hover-definition" data-definition="${i}">${esc(definition.label)}</button>${i === 0 ? excerpt : ""}`);
  return `${text}<div class="hover-definitions" role="group" aria-label="定義">${rows.join("")}</div>`;
};

/** The definition of a pressed row of a hover's body, or null when the press was elsewhere. */
export const pressedDefinition = (found: string | SymbolHover, target: EventTarget | null): HoverDefinition | null => {
  if (typeof found === "string" || !target || typeof (target as Element).closest !== "function") return null;
  const row = (target as Element).closest<HTMLElement>("[data-definition]");
  return row ? found.definitions[Number(row.dataset.definition)] ?? null : null;
};
