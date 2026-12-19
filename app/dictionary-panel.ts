// The selection dictionary's menu group and panel (docs/adr/0256): the
// editors' context menu offers 「辞書を引く」 with the bundled dictionary,
// 辞書 by 物書堂 and the dictionary of the OS; the bundled one answers in a
// panel near the selection, which gives the focus back when it closes.
import { invoke } from "@tauri-apps/api/core";
import { createExternalConfirm, dictionaryEntries, languageName, runProvider, type Calls, type External, type Lookup, type Panel, type Status, type Target } from "./dictionary.ts";
import { esc } from "./esc.ts";
import { h } from "./icons.ts";
import { confirmDialog, toast, type MenuItem } from "./ui/dom.ts";
import { dismissOnOutside } from "./ui/dismiss.ts";
import { drillGroup, type DrillGroup } from "./ui/drill-menu-model.ts";

/** Whether this window offers the dictionaries (the main window, whose capability allows them). */
let offered = false;
let status: Status = {};

/** Asks Rust whether the external dictionaries can be called; the menus use the last answer. */
const refreshStatus = () => invoke<Status>("dictionary_external_status")
  .then(next => { status = next; return next; })
  .catch(() => status);

/** Where a lookup shows: the selection's start, in CSS pixels of the window. */
export type DictionaryTarget = Target & { at: { x: number; y: number }; restore: () => void };

let activePanelClose: (() => void) | undefined;

const openPanel = (panel: Panel, target: DictionaryTarget, pick: (language: string) => void) => {
  activePanelClose?.();
  const rows = panel.rows.map(r => `<li class="dictionary-sense"><div><span class="dictionary-lemma">${esc(r.lemma)}</span> <span class="dictionary-part">${esc(r.part)}</span></div>
    <div class="dictionary-gloss">${esc(r.gloss)}</div>${r.synonyms ? `<div class="dictionary-synonyms">類語: ${esc(r.synonyms)}</div>` : ""}</li>`).join("");
  const languages = (panel.languages ?? []).map(l => `<span class="btn" data-language="${esc(l)}">${esc(languageName(l))}</span>`).join("");
  const box = h(`<div class="dictionary-panel" role="dialog" aria-label="${esc(panel.title)}の辞書">
    <div class="mtitle">${esc(panel.title)}</div>
    ${panel.message ? `<div class="mmsg">${esc(panel.message)}</div>` : ""}
    ${rows ? `<ol class="dictionary-senses">${rows}</ol>` : ""}
    ${languages ? `<div class="mbuttons">${languages}</div>` : ""}
    ${panel.source ? `<div class="dictionary-source">${esc(panel.source)}</div>` : ""}
    <div class="mbuttons"><span class="btn" data-x>閉じる</span></div></div>`);
  let closed = false;
  let stopDismiss: () => void = () => {};
  const close = () => {
    if (closed) return;
    closed = true;
    stopDismiss();
    box.remove();
    if (activePanelClose === close) activePanelClose = undefined;
    target.restore();
  };
  activePanelClose = close;
  box.addEventListener("click", e => {
    const t = e.target as HTMLElement;
    if (t.closest("[data-x]")) return close();
    const language = t.closest<HTMLElement>("[data-language]")?.dataset.language;
    if (language) { close(); pick(language); }
  });
  stopDismiss = dismissOnOutside({ inside: box, onDismiss: close, onEscape: close });
  document.body.append(box);
  const width = box.offsetWidth, height = box.offsetHeight;
  box.style.left = `${Math.max(8, Math.min(target.at.x, innerWidth - width - 8))}px`;
  box.style.top = `${target.at.y + height + 8 > innerHeight ? Math.max(8, target.at.y - height - 8) : target.at.y + 8}px`;
  box.querySelector<HTMLElement>("[data-x]")?.focus();
};

const confirmExternal = createExternalConfirm(message => confirmDialog(message, "渡す"));

const calls = (target: DictionaryTarget): Calls => ({
  lookup: (word, manual) => invoke<Lookup>("dictionary_lookup", { word, manual, selectionLanguage: null, documentLanguage: null }),
  open: (external: External, word) => invoke<void>("dictionary_open_external", { external, word, at: target.at }),
  confirm: (message, provider) => provider ? confirmExternal(provider, message) : confirmDialog(message, "渡す"),
  show: (_word, panel, pick) => openPanel(panel, target, pick),
  say: toast,
});

const items = (target: DictionaryTarget, now: Status): MenuItem[] =>
  dictionaryEntries(target.selected, now, target.ranges).map(entry => ({
    id: `dictionary:${entry.provider}`, label: entry.label, disabled: entry.disabled, hint: entry.hint,
    run: () => void runProvider(entry.provider, target, calls(target)),
  }));

/** 「辞書を引く」 for the editors' drill menu; `update` puts in the availability Rust reports. */
export const dictionaryGroup = (target: DictionaryTarget, update: (group: DrillGroup, children: MenuItem[]) => void): DrillGroup | null => {
  if (!offered) return null;
  const group = drillGroup("editor:dictionary", "辞書を引く", items(target, status));
  void refreshStatus().then(next => update(group, items(target, next)));
  return group;
};

/** The same three items for a text field's flat menu, by the last availability Rust reported. */
export const dictionaryFieldItems = (target: DictionaryTarget): MenuItem[] => {
  if (!offered) return [];
  void refreshStatus();
  return items(target, status).map(item => item === "-" ? item : { ...item, label: `辞書を引く: ${item.label}` });
};

export const mountDictionary = () => {
  offered = true;
  void refreshStatus();
};
