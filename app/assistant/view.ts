// The history of the assistant's tab (docs/adr/0081, 下部パネルのタブ): the HTML of a request and its
// answer (the explanation, the changed lines, 「適用」 and 「捨てる」, and the connector, the model and the
// time it took), and the clicks on its buttons. No Tauri here, so that a WebKit fixture can draw it.
import { withCause } from "../messages.ts";
import type { Answered, ConnectorId } from "../api.ts";
import { addedErrorHtml } from "../diag/item.ts";
import { esc } from "../esc.ts";
import { icon } from "../icons.ts";
import type { Scope } from "./edits.ts";
import type { Outcome } from "./request.ts";
import { lineDiff, seconds, type DiffLine } from "./tab.ts";

export type Entry = {
  id: number;
  request: string;
  path: string;
  file: string;
  target: string;
  scope: Scope;
  /** The sheet's text at the request: the diff is shown against it. */
  sheet: string;
  connector: ConnectorId;
  state: "asking" | "failed" | "answered" | "applying" | "applied" | "discarded";
  error: string;
  outcome: Outcome<Answered> | null;
  /** Why 「適用」 did not apply, shown under the buttons. */
  note: string;
  preparing?: boolean;
  requireVersion?: boolean;
};

type ConnectorName = (id: ConnectorId) => string;

const diffHtml = (lines: DiffLine[]) =>
  `<pre class="as-diff" data-response-text>${lines.map((l) => (l.op === "…" ? `<span class="d-gap">…</span>` : `<span class="${l.op === "+" ? "d-add" : l.op === "-" ? "d-del" : ""}">${esc(l.op + l.text)}</span>`)).join("\n")}</pre>`;

// a span, not a <button>: WebKit does not select the text of a <button> (docs/adr/0124)
const copyAnswerButton = '<span class="btn small copy-text" role="button" tabindex="0" data-copy-answer>応答をコピー</span>';
export const manualNoteOf = (answer: Answered) =>
  answer.manualNote ?? (answer.manualFull === false ? "コンテキストに収まるマニュアルの節を使いました。" : "");

const checkHtml = (o: Outcome<Answered>) => {
  const c = o.check;
  if (!c) return "";
  if ("failed" in c) return `<div class="as-note muted" data-response-text>${esc(c.failed)}</div>`;
  if (c.after > c.before)
    return `<div class="as-note as-warn" data-response-text>${icon("triangle-alert", 12)}golem check のエラーが ${c.before} から ${c.after} に増えます${c.retried ? "（一度頼み直した後）" : ""}。<ul>${c.added
      .map(addedErrorHtml)
      .join("")}</ul></div>`;
  return c.retried ? `<div class="as-note muted" data-response-text>golem check のエラーが増えたので、一度頼み直しました。</div>` : "";
};

const answerHtml = (e: Entry, connectorName: ConnectorName) => {
  const o = e.outcome!;
  const a = o.answered;
  const fallback = a.fallbackReason ? `<div class="as-note muted" data-response-text>${esc(connectorName(a.fallbackReason.from))} で答えられなかったので、ローカルで頼み直しました（${esc(a.fallbackReason.message)}）。</div>` : "";
  const explanation = o.answer?.explanation.trim() ? `<div class="as-expl" data-response-text>${esc(o.answer.explanation)}</div>` : "";
  const reason = o.reason ? `<div class="as-note as-warn" data-response-text>${icon("triangle-alert", 12)}${esc(withCause("error[A06133]: この案は、今のシートに当てられません。範囲を選びなおすか頼みを変えてから、もう一度「送る」を押してください", o.reason))}</div>` : "";
  const diff = o.after !== null && e.state !== "discarded" ? diffHtml(lineDiff(e.sheet, o.after)) : "";
  const buttons =
    o.after !== null && (e.state === "answered" || e.state === "applying")
      ? `<div class="row as-btns"><span class="btn pri${e.state === "applying" ? " off" : ""}" role="button" tabindex="0" data-apply="${e.id}">適用</span><span class="btn" role="button" tabindex="0" data-discard="${e.id}">捨てる</span></div>`
      : "";
  const done = e.state === "applied" ? `<div class="as-note muted">適用しました。</div>` : e.state === "discarded" ? `<div class="as-note muted">捨てました。</div>` : "";
  const note = e.note ? `<div class="as-note as-warn" data-response-text>${esc(e.note)}</div>` : "";
  const meta = `<small class="as-meta">${esc(connectorName(a.connector))}${a.model ? ` · ${esc(a.model)}` : ""} · ${seconds(a.ms)}</small>`;
  const manualNote = manualNoteOf(a);
  const manual = manualNote ? `<div class="as-note muted" data-response-text>${esc(manualNote)}</div>` : "";
  const references = a.references?.length ? `<div class="as-note muted" data-response-text>参照したファイル ${a.references.map(esc).join("、")}</div>` : "";
  const referenceNotes = a.referenceNotes?.map((note) => `<div class="as-note muted" data-response-text>${esc(note)}</div>`).join("") ?? "";
  const content = explanation + fallback + manual + references + referenceNotes + reason + checkHtml(o) + diff;
  return content + buttons + done + note + meta + (content || note ? `<div class="as-btns">${copyAnswerButton}</div>` : "");
};

export const entryHtml = (e: Entry, connectorName: ConnectorName) =>
  `<div class="as-entry" data-e="${e.id}"><div class="as-req"><div class="as-text">${esc(e.request)}</div><small>${esc(e.file)} · ${esc(e.target)} · ${esc(connectorName(e.connector))}</small></div><div class="as-ans">${
    e.state === "asking"
      ? `<div class="muted" role="status">${esc(e.preparing ? "Golem の資料を読み込み中…" : e.note || "答えを待っています…")}</div>`
      : e.state === "failed"
        ? `<div class="as-note as-warn" data-response-text>${icon("circle-x", 12)}${esc(e.error)}</div>${e.error.trim() ? `<div class="as-btns">${copyAnswerButton}</div>` : ""}`
        : answerHtml(e, connectorName)
  }</div></div>`;

export type Actions = {
  /** 「応答をコピー」 of the answer `response`. */
  copy: (response: Element) => void;
  send: () => void;
  apply: (id: number) => void;
  discard: (id: number) => void;
};

/** Whether the click on `button` ended a drag that selected its text (docs/adr/0124 I2). */
const selectedBy = (k: MouseEvent, button: Element) => {
  if (k.detail === 0) return false;
  const sel = getSelection();
  return !!sel && !sel.isCollapsed && sel.rangeCount > 0 && sel.getRangeAt(0).intersectsNode(button);
};

/**
 * Runs the buttons of the tab inside `el`, by a click, or by Return and Space on the buttons of an answer. The
 * text of the answers can be selected, the buttons' too, so a drag that selects a button's text does
 * not press it (docs/adr/0124 I2).
 */
export const listenActions = (el: HTMLElement, on: Actions) => {
  const press = (t: HTMLElement) => {
    if (t.dataset.send !== undefined) return void on.send();
    if (t.dataset.apply !== undefined) return void on.apply(Number(t.dataset.apply));
    on.discard(Number(t.dataset.discard));
  };
  el.addEventListener("click", (k) => {
    const copy = (k.target as Element).closest("[data-copy-answer]");
    const response = copy?.closest(".as-ans");
    if (copy && response) return void (selectedBy(k, copy) || on.copy(response));
    const t = (k.target as HTMLElement).closest<HTMLElement>("[data-send],[data-apply],[data-discard]");
    if (t && !selectedBy(k, t)) press(t);
  });
  el.addEventListener("keydown", (k) => {
    if (k.key !== "Enter" && k.key !== " ") return;
    const t = (k.target as HTMLElement).closest<HTMLElement>("[role=button][data-apply],[role=button][data-discard],[role=button][data-copy-answer]");
    const response = t?.closest(".as-ans");
    if (!t || !response) return;
    k.preventDefault();
    if (t.dataset.copyAnswer !== undefined) on.copy(response);
    else press(t);
  });
};
