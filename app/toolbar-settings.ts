// The settings section "ツールバーとメニュー" (docs/adr/0199): the toolbar's list and the
// three places' sections, each added to, given separators, reordered by drag or by ⌥↑ ⌥↓,
// pruned and reset. Keys and drags reorder with the same moveItem; the rules are in toolbar-menus.ts.
import type { Ctx } from "./ctx.ts";
import { esc } from "./esc.ts";
import { icon } from "./icons.ts";
import {
  addCandidates, canAdd, DEFAULT_TOOLBAR, dropIndex, insertSeparator, LIMIT, moveItem, pickOf, settingsRows, SEPARATOR,
  type ListPlace,
} from "./toolbar-menus.ts";

export const SECTION = "toolbarAndMenus";

const LISTS: [ListPlace, string][] = [
  ["toolbar", "ツールバー"],
  ["editor", "本文のメニュー"],
  ["tree", "ファイルツリーのメニュー"],
  ["tabs", "タブのメニュー"],
];

/** A list as the settings show it: the default toolbar when there is none. */
export const listOf = (ctx: Ctx, place: ListPlace): string[] =>
  place === "toolbar" ? (ctx.config.toolbar ?? DEFAULT_TOOLBAR) : (ctx.config.contextMenus[place] ?? []);

/** Saves a list, or removes it (undefined) for the default; the toolbar is drawn again, the menus read it when opened. */
const saveList = async (ctx: Ctx, place: ListPlace, list: string[] | undefined) => {
  if (place === "toolbar") {
    if (list) ctx.config.toolbar = list;
    else delete ctx.config.toolbar;
  } else {
    const next = { ...ctx.config.contextMenus };
    if (list) next[place] = list;
    else delete next[place];
    ctx.config.contextMenus = next;
  }
  await ctx.saveConfig();
  ctx.refresh(["status"]);
};

/** The list whose "追加" is open, and its query. */
let picking: { place: ListPlace; q: string } | null = null;

const candidatesHtml = (ctx: Ctx, place: ListPlace, q: string) => {
  const found = addCandidates(listOf(ctx, place), ctx.commands, place, q);
  return found.length
    ? found.map((c) => `<li data-tm-pick="${esc(c.id)}">${c.icon ? icon(c.icon, 14) : ""}<span>${esc(c.label)}</span><small>${esc(c.id)}</small></li>`).join("")
    : `<li class="empty">一致するコマンドはありません</li>`;
};

const listHtml = (ctx: Ctx, place: ListPlace, title: string) => {
  const list = listOf(ctx, place);
  const rows = settingsRows(list, ctx.commands, place)
    .map((r, i) =>
      `<li class="tmrow${r.id === SEPARATOR ? " sep" : ""}" tabindex="0" data-tm-row="${i}" aria-label="${esc(r.label)}">` +
      `<span class="grip">${icon("grip-vertical", 12)}</span>` +
      (r.id === SEPARATOR ? `<span class="line"></span>` : `${r.icon ? icon(r.icon, 14) : ""}<span>${esc(r.label)}</span><small>${esc(r.registered ? r.id : `${r.id}（登録されていません）`)}</small>`) +
      (r.removable ? `<button type="button" class="btn small" data-tm-rm="${i}">外す</button>` : "") +
      `</li>`)
    .join("");
  const open = picking?.place === place;
  return `<div class="tmlist" data-tm-place="${place}">
    <div class="tmhead"><h3>${esc(title)}</h3>
      <button type="button" class="btn small" data-tm-add${canAdd(list) ? "" : " disabled"}>追加</button>
      <button type="button" class="btn small" data-tm-sep>区切りを追加</button>
      <button type="button" class="btn small" data-tm-reset>既定に戻す</button></div>
    ${open ? `<div class="tmpick"><input class="field" data-tm-q placeholder="コマンドを探す" spellcheck="false" autocomplete="off" value="${esc(picking!.q)}"><ul>${candidatesHtml(ctx, place, picking!.q)}</ul></div>` : ""}
    <ul class="tmrows">${rows}</ul></div>`;
};

export const renderSection = (ctx: Ctx) =>
  `<p class="muted tmnote">ツールバーの項目と、右クリックのメニューの末尾に足すコマンドを選びます。一覧は区切りを除いて ${LIMIT} 個までです。項目はドラッグか、⌥↑ と ⌥↓ で並べ替えます。</p>` +
  LISTS.map(([place, title]) => listHtml(ctx, place, title)).join("");

/** The list and the row an element is in. */
const placeOf = (el: Element) => (el.closest<HTMLElement>("[data-tm-place]")?.dataset.tmPlace as ListPlace | undefined) ?? null;
const rowOf = (el: Element) => {
  const r = el.closest<HTMLElement>("[data-tm-row]");
  return r ? Number(r.dataset.tmRow) : null;
};

/** Wires the section drawn in `el`; it draws itself again after each change and puts the focus back. */
export const mountSection = (el: HTMLElement, ctx: Ctx) => {
  // the row with the focus, for "区切りを追加"; kept while the focus moves to that list's button
  let focused: { place: ListPlace; index: number } | null = null;
  const redraw = (focus?: string) => {
    el.innerHTML = renderSection(ctx);
    if (focus) el.querySelector<HTMLElement>(focus)?.focus();
  };
  const rowSelector = (place: ListPlace, index: number) => `[data-tm-place="${place}"] [data-tm-row="${index}"]`;
  const change = async (place: ListPlace, list: string[] | undefined, focus?: string) => {
    await saveList(ctx, place, list);
    redraw(focus);
  };
  const add = (place: ListPlace, id: string) => {
    const list = listOf(ctx, place);
    if (!canAdd(list) || list.includes(id)) return;
    picking = null;
    void change(place, [...list, id], rowSelector(place, list.length));
  };

  el.addEventListener("focusin", (e) => {
    const t = e.target as HTMLElement;
    const place = placeOf(t);
    const index = rowOf(t);
    if (place && index !== null) focused = { place, index };
    else if (!(place && focused?.place === place && t.matches("[data-tm-sep]"))) focused = null;
  });

  el.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const place = placeOf(t);
    if (!place) return;
    const list = listOf(ctx, place);
    const pick = t.closest<HTMLElement>("[data-tm-pick]")?.dataset.tmPick;
    if (pick) return add(place, pick);
    if (t.closest("[data-tm-add]")) {
      if (!canAdd(list)) return;
      picking = picking?.place === place ? null : { place, q: "" };
      return redraw(picking ? `[data-tm-place="${place}"] [data-tm-q]` : `[data-tm-place="${place}"] [data-tm-add]`);
    }
    if (t.closest("[data-tm-sep]")) {
      const after = focused?.place === place ? focused.index : null;
      const at = after === null ? list.length : after + 1;
      return void change(place, insertSeparator(list, after), rowSelector(place, at));
    }
    if (t.closest("[data-tm-reset]")) {
      if (picking?.place === place) picking = null;
      return void change(place, undefined, `[data-tm-place="${place}"] [data-tm-reset]`);
    }
    const rm = t.closest<HTMLElement>("[data-tm-rm]")?.dataset.tmRm;
    if (rm !== undefined) {
      const i = Number(rm);
      if (list[i] === "toolbar.title") return;
      const next = list.filter((_, k) => k !== i);
      return void change(place, next, next.length ? rowSelector(place, Math.min(i, next.length - 1)) : `[data-tm-place="${place}"] [data-tm-add]`);
    }
  });

  el.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    const place = placeOf(t);
    if (!place || !t.matches("[data-tm-q]") || !picking) return;
    picking.q = t.value;
    const ul = t.parentElement?.querySelector("ul");
    if (ul) ul.innerHTML = candidatesHtml(ctx, place, t.value);
  });

  el.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement;
    const place = placeOf(t);
    if (!place || e.isComposing) return;
    if (t.matches("[data-tm-q]")) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        picking = null;
        redraw(`[data-tm-place="${place}"] [data-tm-add]`);
      } else if (e.key === "Enter") {
        e.preventDefault();
        const first = addCandidates(listOf(ctx, place), ctx.commands, place, (t as HTMLInputElement).value)[0];
        if (first) add(place, first.id);
      }
      return;
    }
    const i = rowOf(t);
    if (i === null || !t.matches("[data-tm-row]") || !e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    e.preventDefault();
    const to = e.key === "ArrowUp" ? i - 1 : i + 1;
    const list = listOf(ctx, place);
    if (to < 0 || to >= list.length) return;
    void change(place, moveItem(list, i, to), rowSelector(place, to));
  });

  // a drag by the mouse: the slot before the row under the pointer, or after the last
  el.addEventListener("mousedown", (down) => {
    const t = down.target as HTMLElement;
    const place = placeOf(t);
    const id = pickOf(t, down.button);
    // a candidate is added when pressed down: the window may deliver mouseup before mousedown, so no click follows (docs/adr/0202)
    if (place && id) return add(place, id);
    const from = rowOf(t);
    if (down.button !== 0 || !place || from === null || t.closest("button")) return;
    const ul = t.closest<HTMLElement>(".tmrows")!;
    const rows = [...ul.querySelectorAll<HTMLElement>("[data-tm-row]")];
    let slot: number | null = null;
    const mark = () => {
      rows.forEach((r, k) => r.classList.toggle("drop-before", slot === k && slot !== from && slot !== from + 1));
      ul.classList.toggle("drop-end", slot === rows.length && from !== rows.length - 1);
    };
    const move = (e: MouseEvent) => {
      if (slot === null && Math.abs(e.clientY - down.clientY) < 4) return;
      const k = rows.findIndex((r) => {
        const b = r.getBoundingClientRect();
        return e.clientY < b.top + b.height / 2;
      });
      slot = k < 0 ? rows.length : k;
      mark();
    };
    const up = () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      if (slot === null) return;
      const to = dropIndex(from, slot);
      slot = null;
      mark();
      const list = listOf(ctx, place);
      if (to !== from) void change(place, moveItem(list, from, to), rowSelector(place, to));
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  });
};

/** The section; before mountCommands, which makes it the command settings.toolbarAndMenus. */
export const mountToolbarSettings = (ctx: Ctx) => {
  ctx.settings.push({
    id: SECTION,
    label: "ツールバーとメニュー",
    group: "オプション",
    render: (c) => {
      picking = null;
      return renderSection(c);
    },
    mount: mountSection,
  });
};
