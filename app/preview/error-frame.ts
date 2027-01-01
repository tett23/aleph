import { esc } from "../esc.ts";
import { internalError } from "../messages.ts";
import type { Action } from "../notify.ts";

const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const colorOf = (value: string, fallback: string) => COLOR.test(value) ? value : fallback;

/**
 * A separate, scriptless document keeps error-text selection inside the preview tab.
 * It says what happened and what to do next, then the reason, as the notifications do (docs/adr/0189).
 */
export const errorFrameHtml = (what: string, reason: string, colors: { failure?: string; text?: string } = {}) => `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">
<style>html,body{margin:0;min-height:100%;background:transparent}body{box-sizing:border-box;padding:16px;color:${colorOf(colors.text ?? "", "#222222")};font:12.5px/1.7 -apple-system,"Hiragino Sans","Helvetica Neue",sans-serif;user-select: text;-webkit-user-select: text}strong{color:${colorOf(colors.failure ?? "", "#d25544")};font-weight:600}p{margin:8px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}</style>
<strong>${esc(what)}</strong>
<p>${esc(reason)}</p>`;

export const mountIsolatedError = (
  pane: HTMLElement,
  what: string,
  reason: string,
  actions?: readonly Action[],
): (() => void) => {
  const frame = document.createElement("iframe");
  if (!frame.sandbox?.supports("allow-scripts")) throw new Error(internalError("error[A03042]: プレビューを隔離する iframe を作れません"));
  frame.setAttribute("sandbox", "");
  frame.setAttribute("title", "プレビューのエラー");
  frame.style.cssText = "display:block;width:100%;height:100%;min-height:320px;border:0;background:transparent;flex:1 1 auto";
  const style = getComputedStyle(pane);
  frame.srcdoc = errorFrameHtml(what, reason, { failure: style.getPropertyValue("--del").trim(), text: style.getPropertyValue("--text").trim() });
  pane.classList.remove("from-right");
  if (actions?.length) {
    const wrap = document.createElement("div");
    wrap.className = "preview-error-wrap";
    wrap.style.cssText = "display:flex;flex-direction:column;width:100%;height:100%;min-height:320px";
    const bar = document.createElement("div");
    bar.className = "preview-error-actions";
    for (const action of actions) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = action.primary ? "btn small pri" : "btn small";
      btn.textContent = action.label;
      btn.addEventListener("click", () => action.run());
      bar.append(btn);
    }
    wrap.append(bar, frame);
    pane.replaceChildren(wrap);
    return () => {
      wrap.remove();
    };
  }
  pane.replaceChildren(frame);
  return () => {
    frame.remove();
  };
};
