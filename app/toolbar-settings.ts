// The settings section "ツールバーとメニュー" (docs/adr/0199, docs/adr/0257).
import type { Ctx } from "./ctx.ts";
import { esc } from "./esc.ts";
import { icon } from "./icons.ts";
import { dissolveMenuGroup, moveMenuSetting, replaceSettingLevel, settingLevel } from "./menu-setting-edit.ts";
import {
  addCandidates, canAdd, DEFAULT_TOOLBAR, LIMIT, pickOf, settingsRows, settingCommands, SEPARATOR,
  type ListPlace, type MenuPlace, type MenuSetting,
} from "./toolbar-menus.ts";
import { ask } from "./ui/dom.ts";
import { placeMenuLabels } from "./ui/place-menus.ts";
import { treeMenuGroups } from "./ui/tree-menu-model.ts";

export const SECTION = "toolbarAndMenus";

const LISTS: [ListPlace, string][] = [
  ["toolbar", "ツールバー"],
  ["editor", "本文のメニュー"],
  ["tree", "ファイルツリーのメニュー"],
  ["tabs", "タブのメニュー"],
];

const EMPTY_SETTINGS: MenuSetting[] = [];

export const listOf = (ctx: Ctx, place: ListPlace): MenuSetting[] =>
  place === "toolbar" ? (ctx.config.toolbar ?? DEFAULT_TOOLBAR) : (ctx.config.contextMenus[place] ?? EMPTY_SETTINGS);

/** Current level of the configuration editor for each context-menu place. */
const paths: Partial<Record<ListPlace, number[]>> = {};
const pathOf = (place: ListPlace) => paths[place] ?? [];
const displayed = (ctx: Ctx, place: ListPlace) => settingLevel(listOf(ctx, place), pathOf(place)) ?? EMPTY_SETTINGS;
const commandsOf = (ctx: Ctx, place: ListPlace) => settingCommands(listOf(ctx, place));
const hasRoom = (ctx: Ctx, place: ListPlace) => canAdd(commandsOf(ctx, place));

const saveList = async (ctx: Ctx, place: ListPlace, list: MenuSetting[] | undefined) => {
  if (place === "toolbar") {
    if (list) ctx.config.toolbar = list.filter((item): item is string => typeof item === "string");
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

let picking: { place: ListPlace; q: string } | null = null;

const candidates = (ctx: Ctx, place: ListPlace, q: string) => addCandidates(commandsOf(ctx, place), ctx.commands, place, q);
const candidatesHtml = (ctx: Ctx, place: ListPlace, q: string) => {
  const found = candidates(ctx, place, q);
  return found.length
    ? found.map((c) => `<li data-tm-pick="${esc(c.id)}">${c.icon ? icon(c.icon, 14) : ""}<span>${esc(c.label)}</span><small>${esc(c.id)}</small></li>`).join("")
    : `<li class="empty">一致するコマンドはありません</li>`;
};

type Example = string | { label: string; children: string[] };
const treeExamples: Record<string, string> = {
  "file:cut": "切り取り", "file:cancel-cut": "切り取りをやめる", "file:copy": "コピー", "file:paste": "貼り付け",
  "file:reveal": "Finder で表示", "file:chapter-add": "chapters に追加", "file:chapter-remove": "chapters から削除",
  "file:export": "選択した原稿を書き出す", "file:copy-library": "共有ライブラリにコピー", "folder:zip": "zip で書き出す…",
  "folder:new-sheet": "シートを追加", "folder:new-folder": "フォルダを追加",
  "folder:new-project": "このフォルダに新しいプロジェクト（golem new）…", "folder:up": "一つ上へ", "folder:down": "一つ下へ",
};
const treeExample = (directory: boolean): Example[] => [
  ...(directory ? ["名前を変える"] : ["開く", "別ペインで開く", "名前を変える"]),
  ...treeMenuGroups(directory).map(group => ({ label: group.label, children: group.actions.map(id => treeExamples[id]) })),
];
const examples: Record<MenuPlace, { target?: string; rows: Example[] }[]> = {
  editor: [{ rows: ["切り取り", "コピー", "貼り付け", "すべて選択",
    { label: "文字と組版", children: ["異体字を探す", "ルビ記法を適用（試験用）"] },
    { label: "校正", children: ["lint を実行"] },
    { label: "シンボル", children: ["定義へ移動", "型の定義へ移動", "参照を表示", "名前の変更"] },
    { label: "コードアクション", children: ["LSP の編集"] },
  ] }],
  tree: [{ target: "ファイル", rows: treeExample(false) }, { target: "フォルダとプロジェクト", rows: treeExample(true) }],
  tabs: [{ rows: ["タブを閉じる", { label: "移動と表示", children: ["別ペインへ移動", "別ウィンドウで開く", "Finder で表示"] }] }],
};
const menuExample = (place: MenuPlace) => {
  const plugins = placeMenuLabels.flatMap(labels => labels(place));
  const names = (labels: string[]) => labels.map(label => `<li>${esc(label)}</li>`).join("");
  const builtins = examples[place].map(({ target, rows }) => `${target ? `<p>${esc(target)}</p>` : ""}<ul>${rows.map(row => typeof row === "string"
    ? `<li>${esc(row)}</li>` : `<li>${esc(row.label)}<ul>${names(row.children)}</ul></li>`).join("")}</ul>`).join("");
  return `<details><summary>メニューの見本</summary>${builtins}
    ${plugins.length ? `<p>プラグイン</p><ul>${names(plugins)}</ul>` : ""}</details>`;
};

const listHtml = (ctx: Ctx, place: ListPlace, title: string) => {
  const list = displayed(ctx, place);
  const path = pathOf(place);
  const group = path.length ? settingLevel(listOf(ctx, place), path.slice(0, -1))?.[path.at(-1)!] : undefined;
  const rows = list.map((item, i) => {
    const grip = `<span class="grip">${icon("grip-vertical", 12)}</span>`;
    if (typeof item !== "string") return `<li class="tmrow tmgroup" tabindex="0" data-tm-row="${i}" aria-label="${esc(item.label)}">${grip}
      <button type="button" class="btn small" data-tm-enter="${i}">${esc(item.label)} ›</button>
      <small></small><button type="button" class="btn small" data-tm-rename="${i}">名前を変える</button>
      <button type="button" class="btn small" data-tm-rm="${i}">グループを解除</button></li>`;
    const [r] = settingsRows([item], ctx.commands, place);
    return `<li class="tmrow${r.id === SEPARATOR ? " sep" : ""}" tabindex="0" data-tm-row="${i}" aria-label="${esc(r.label)}">` +
      grip +
      (r.id === SEPARATOR ? `<span class="line"></span>` : `${r.icon ? icon(r.icon, 14) : ""}<span>${esc(r.label)}</span><small>${esc(r.registered ? r.id : `${r.id}（登録されていません）`)}</small>`) +
      (r.removable ? `<button type="button" class="btn small" data-tm-rm="${i}">外す</button>` : "") +
      `</li>`;
  }).join("");
  const open = picking?.place === place;
  return `<div class="tmlist" data-tm-place="${place}">
    <div class="tmhead"><h3>${esc(title)}</h3>
      <button type="button" class="btn small" data-tm-add${hasRoom(ctx, place) ? "" : " disabled"}>追加</button>
      <button type="button" class="btn small" data-tm-sep>区切りを追加</button>
      ${place === "toolbar" ? "" : '<button type="button" class="btn small" data-tm-group>グループを追加</button>'}
      <button type="button" class="btn small" data-tm-reset>既定に戻す</button></div>
    ${group && typeof group !== "string" ? `<button type="button" class="btn small" data-tm-parent>‹ 親へ戻る</button> <span>${esc(group.label)}</span>` : ""}
    ${open ? `<div class="tmpick"><input class="field" data-tm-q placeholder="コマンドを探す" spellcheck="false" autocomplete="off" value="${esc(picking!.q)}"><ul>${candidatesHtml(ctx, place, picking!.q)}</ul></div>` : ""}
    <ul class="tmrows">${rows}</ul>${place === "toolbar" ? "" : menuExample(place)}</div>`;
};

export const renderSection = (ctx: Ctx) =>
  `<p class="muted tmnote">一覧には各メニューの全階層でコマンドを ${LIMIT} 個まで登録できます。⌥↑ と ⌥↓ で並べ替え、⌥← で親へ、⌥→ で隣のグループへ移します。項目は行の間、グループの行、または「親へ戻る」にドラッグできます。</p>` +
  LISTS.map(([place, title]) => listHtml(ctx, place, title)).join("");

const placeOf = (el: Element) => (el.closest<HTMLElement>("[data-tm-place]")?.dataset.tmPlace as ListPlace | undefined) ?? null;
const rowOf = (el: Element) => {
  const row = el.closest<HTMLElement>("[data-tm-row]");
  return row ? Number(row.dataset.tmRow) : null;
};

export const mountSection = (el: HTMLElement, ctx: Ctx) => {
  let focused: { place: ListPlace; index: number } | null = null;
  const scoped = (place: ListPlace, selector: string) => `[data-tm-place="${place}"] ${selector}`;
  const rowSelector = (place: ListPlace, index: number) => scoped(place, `[data-tm-row="${index}"]`);
  const redraw = (focus?: string) => {
    el.innerHTML = renderSection(ctx);
    if (focus) el.querySelector<HTMLElement>(focus)?.focus();
  };
  const change = async (place: ListPlace, list: MenuSetting[] | undefined, focus?: string) => {
    await saveList(ctx, place, list);
    if (el.isConnected) redraw(focus);
  };
  const changeLevel = (place: ListPlace, list: MenuSetting[], focus?: string) =>
    change(place, replaceSettingLevel(listOf(ctx, place), pathOf(place), list), focus);
  const add = (place: ListPlace, id: string) => {
    const list = displayed(ctx, place);
    if (!hasRoom(ctx, place) || commandsOf(ctx, place).includes(id)) return;
    picking = null;
    void changeLevel(place, [...list, id], rowSelector(place, list.length));
  };
  const transfer = (place: ListPlace, row: number, target: readonly number[], slot: number) => {
    const move = moveMenuSetting(listOf(ctx, place), pathOf(place), row, target, slot);
    if (!move) return;
    paths[place] = move.path;
    picking = null;
    void change(place, move.items, rowSelector(place, move.row));
  };

  el.addEventListener("focusin", (e) => {
    const target = e.target as HTMLElement;
    const place = placeOf(target);
    const index = rowOf(target);
    if (place && index !== null) focused = { place, index };
    else if (!(place && focused?.place === place && target.matches("[data-tm-sep]"))) focused = null;
  });

  el.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const place = placeOf(target);
    if (!place) return;
    const list = displayed(ctx, place);
    const path = pathOf(place);
    const row = rowOf(target);
    const pick = target.closest<HTMLElement>("[data-tm-pick]")?.dataset.tmPick;
    if (pick) return add(place, pick);
    if (target.closest("[data-tm-add]")) {
      if (!hasRoom(ctx, place)) return;
      picking = picking?.place === place ? null : { place, q: "" };
      return redraw(scoped(place, picking ? "[data-tm-q]" : "[data-tm-add]"));
    }
    if (target.closest("[data-tm-sep]")) {
      const at = focused?.place === place ? focused.index + 1 : list.length;
      return void changeLevel(place, [...list.slice(0, at), SEPARATOR, ...list.slice(at)], rowSelector(place, at));
    }
    if (target.closest("[data-tm-reset]")) {
      if (picking?.place === place) picking = null;
      delete paths[place];
      return void change(place, undefined, scoped(place, "[data-tm-reset]"));
    }
    if (target.closest("[data-tm-parent]") && path.length) {
      paths[place] = path.slice(0, -1);
      picking = null;
      return redraw(rowSelector(place, path.at(-1)!));
    }
    if (row !== null && target.closest("[data-tm-enter]") && typeof list[row] === "object") {
      paths[place] = [...path, row];
      picking = null;
      return redraw(scoped(place, "[data-tm-parent]"));
    }
    const creating = target.closest("[data-tm-group]");
    if (creating || target.closest("[data-tm-rename]")) {
      const item = row === null ? undefined : list[row];
      if (!creating && (!item || typeof item === "string" || row === null)) return;
      const label = typeof item === "object" && !creating ? item.label : "";
      void ask(creating ? "グループの名前" : "グループの名前を変える", label).then(name => {
        if (!name || !el.isConnected || displayed(ctx, place) !== list) return;
        const at = creating ? list.length : row!;
        const group = { label: name, items: creating || typeof item !== "object" ? [] : item.items };
        const next = creating ? [...list, group] : list.map((old, i) => i === at ? group : old);
        void changeLevel(place, next, rowSelector(place, at));
      });
      return;
    }
    if (row !== null && target.closest("[data-tm-rm]") && list[row] !== "toolbar.title") {
      const next = typeof list[row] === "object" ? dissolveMenuGroup(list, row) : list.filter((_, i) => i !== row);
      void changeLevel(place, next, next.length ? rowSelector(place, Math.min(row, next.length - 1)) : scoped(place, "[data-tm-add]"));
    }
  });

  el.addEventListener("input", (e) => {
    const target = e.target as HTMLInputElement;
    const place = placeOf(target);
    if (!place || !target.matches("[data-tm-q]") || !picking) return;
    picking.q = target.value;
    const ul = target.parentElement?.querySelector("ul");
    if (ul) ul.innerHTML = candidatesHtml(ctx, place, target.value);
  });

  el.addEventListener("keydown", (e) => {
    const target = e.target as HTMLElement;
    const place = placeOf(target);
    if (!place || e.isComposing) return;
    if (target.matches("[data-tm-q]")) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        picking = null;
        redraw(scoped(place, "[data-tm-add]"));
      } else if (e.key === "Enter") {
        e.preventDefault();
        const first = candidates(ctx, place, (target as HTMLInputElement).value)[0];
        if (first) add(place, first.id);
      }
      return;
    }
    const i = rowOf(target);
    if (i === null || !target.matches("[data-tm-row]")) return;
    if (!e.altKey && e.key === "Enter") {
      const enter = target.querySelector<HTMLElement>("[data-tm-enter]");
      if (enter) { e.preventDefault(); enter.click(); }
      return;
    }
    if (!e.altKey || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    const path = pathOf(place), list = displayed(ctx, place);
    if (e.key === "ArrowUp") transfer(place, i, path, i - 1);
    if (e.key === "ArrowDown") transfer(place, i, path, i + 2);
    if (e.key === "ArrowLeft" && path.length) transfer(place, i, path.slice(0, -1), path.at(-1)! + 1);
    if (e.key === "ArrowRight" && place !== "toolbar") {
      const neighbor = [i - 1, i + 1].find(at => typeof list[at] === "object");
      if (neighbor !== undefined) {
        const group = list[neighbor];
        if (typeof group === "object") transfer(place, i, [...path, neighbor], group.items.length);
      }
    }
  });

  el.addEventListener("mousedown", (down) => {
    const target = down.target as HTMLElement;
    const place = placeOf(target);
    const id = pickOf(target, down.button);
    // Candidate rows use mousedown: an overlaid title bar can deliver mouseup first (docs/adr/0202).
    if (place && id) return add(place, id);
    const from = rowOf(target);
    if (down.button !== 0 || !place || from === null || target.closest("button")) return;
    const list = displayed(ctx, place);
    const path = pathOf(place);
    const ul = target.closest<HTMLElement>(".tmrows")!;
    const rows = [...ul.querySelectorAll<HTMLElement>("[data-tm-row]")];
    const parent = ul.parentElement?.querySelector<HTMLElement>("[data-tm-parent]");
    let drop: { slot: number; group?: number; parent?: boolean } | undefined;
    const mark = () => {
      rows.forEach((row, k) => {
        row.classList.toggle("drop-before", drop?.slot === k && drop.group === undefined && !drop.parent && k !== from && k !== from + 1);
        row.classList.toggle("tm-drop-target", drop?.group === k);
      });
      parent?.classList.toggle("tm-drop-target", !!drop?.parent);
      ul.classList.toggle("drop-end", drop?.slot === rows.length && !drop.parent && from !== rows.length - 1);
    };
    const move = (e: MouseEvent) => {
      if (!drop && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 4) return;
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      if (parent && hit && parent.contains(hit)) drop = { parent: true, slot: path.at(-1)! + 1 };
      else {
        const on = hit ? rowOf(hit) : null;
        const rect = on === null ? undefined : rows[on]?.getBoundingClientRect();
        const group = on === null ? undefined : list[on];
        if (on !== null && on !== from && rect && typeof group === "object" && hit && ul.contains(hit)
          && e.clientY >= rect.top + rect.height / 4 && e.clientY <= rect.bottom - rect.height / 4)
          drop = { group: on, slot: group.items.length };
        else {
          const at = rows.findIndex(row => {
            const rect = row.getBoundingClientRect();
            return e.clientY < rect.top + rect.height / 2;
          });
          drop = { slot: at < 0 ? rows.length : at };
        }
      }
      mark();
    };
    const up = () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      const destination = drop;
      drop = undefined;
      mark();
      if (!destination || displayed(ctx, place) !== list) return;
      const targetPath = destination.parent ? path.slice(0, -1)
        : destination.group === undefined ? path : [...path, destination.group];
      transfer(place, from, targetPath, destination.slot);
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  });
};

export const mountToolbarSettings = (ctx: Ctx) => {
  ctx.settings.push({
    id: SECTION,
    label: "ツールバーとメニュー",
    group: "オプション",
    render: (c) => {
      picking = null;
      for (const [place] of LISTS) delete paths[place];
      return renderSection(c);
    },
    mount: mountSection,
  });
};
