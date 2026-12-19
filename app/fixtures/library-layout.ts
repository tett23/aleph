// The layout of the library (docs/adr/0318 I1-I7, ADR 0161 I3), in a WKWebView:
// 3-pane layout, unified toolbar heights, empty state, management popover with dismissOnOutside,
// transient drag overlay, and <= 660px responsive stacking.
import type { LibraryCatalog, LibraryEntry } from "../library-view-model.ts";
import { initialLibraryViewState, mountLibraryView } from "../library-view.ts";

const root = document.querySelector<HTMLElement>("#library")!;
const output = document.querySelector<HTMLOutputElement>("output")!;
const checks: string[] = [];
const native = window as typeof window & {webkit?: {messageHandlers: Record<string, {postMessage: (value: string) => void}>}};
function check(name: string, pass: boolean, detail?: unknown) {
  if (!pass) throw new Error(`${name} ${JSON.stringify(detail) ?? ""}`);
  checks.push(name);
}
const report = (result: object) => {
  const json = JSON.stringify(result);
  output.textContent = json;
  native.webkit?.messageHandlers.report.postMessage(json);
};
const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
async function until<T>(inspect: () => T | undefined | null | false): Promise<T> {
  for (let tries = 0; tries < 200; tries++) {
    const value = inspect();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 15));
  }
  throw new Error("Timed out awaiting the library");
}

const shared = "/Users/writer/Library/Aleph 共有ライブラリ";
const items: LibraryEntry[] = Array.from({length: 80}, (_, i) => ({
  kind: "emet", name: `関数${i}.emet`, path: `${shared}/functions/関数${i}.emet`, relative: `functions/関数${i}.emet`,
  workspace: null, project: null, shared: true, declaration: null, copyable: true, disabled: false,
}));
const catalogFontEntry = {
  id: "catalog:noto",
  family: "Noto Serif",
  style: "Regular",
  version: "2.001",
  origin: "catalog" as const,
  source: "https://example.org/noto",
  license_kind: "OFL-1.1",
};
const catalogFonts = Array.from({length: 50}, (_, i) =>
  i === 0 ? catalogFontEntry : {...catalogFontEntry, id: `catalog:f${i}`, family: `Font ${i}`});
let currentCatalog: LibraryCatalog = {items, templates: [], errors: [], projects: [], workspaces: ["/w"], shared};
const asked: string[] = [];
let callback = 0;
Object.assign(window, {
  __TAURI_INTERNALS__: {
    metadata: {currentWindow: {label: "main"}, currentWebview: {windowLabel: "main", label: "main"}},
    transformCallback: () => ++callback,
    unregisterCallback: () => {},
    convertFileSrc: (path: string) => path,
    invoke: async (command: string) => {
      asked.push(command);
      if (command === "library_inventory") return currentCatalog;
      if (command.includes("approval")) return [];
      if (command === "library_ktav_specimen_cache_size") return 2048;
      if (command === "library_ktav_clear_specimen_cache") return 0;
      if (command === "library_ktav_search") return {fonts: catalogFonts, catalog_available: true};
      if (command === "library_ktav_font_memo") return "";
      if (command === "library_ktav_specimen") return {path: "/specimens/noto.ttf", face: 0};
      if (command === "library_ktav_inspect") return {axes: [], gsub: null, gpos: null};
      if (command === "plugin:event|listen") return callback;
      return null;
    },
  },
  __TAURI_EVENT_PLUGIN_INTERNALS__: {unregisterListener: () => {}},
});

/** Whether `el` is on screen inside the library and takes a click at its middle. */
const reachable = (el: HTMLElement, container: HTMLElement = root) => {
  const box = el.getBoundingClientRect();
  const area = container.getBoundingClientRect();
  const x = (box.left + box.right) / 2, y = (box.top + box.bottom) / 2;
  const hit = container.ownerDocument.elementFromPoint(x, y);
  return box.width > 0 && box.height > 0 && box.top >= area.top - 1 && box.bottom <= area.bottom + 1
    && box.left >= area.left - 1 && box.right <= area.right + 1 && !!hit && (hit === el || el.contains(hit));
};
/** The outer heights of the visible selects, single-line inputs, and buttons in `group`. */
const heights = (group: Element) => [...group.querySelectorAll<HTMLElement>("select, .select-trigger, input, button")]
  .filter(el => !(el instanceof HTMLInputElement && ["checkbox", "radio", "hidden"].includes(el.type)))
  .filter(el => el.getClientRects().length > 0)
  .map(el => Math.round(el.getBoundingClientRect().height * 2) / 2);
const same = (values: number[]) => values.length > 1 && values.every(value => value === values[0]);

async function run() {
  const view = mountLibraryView(root, {initial: initialLibraryViewState()});
  const list = await until(() => root.querySelector<HTMLElement>(".resource-library-catalog")?.querySelectorAll(".resource-library-row").length! > 40
    && root.querySelector<HTMLElement>(".resource-library-catalog"));
  const sidebar = root.querySelector<HTMLElement>(".resource-library-sidebar")!;
  const main = root.querySelector<HTMLElement>(".resource-library-main")!;
  const detail = root.querySelector<HTMLElement>(".resource-library-detail")!;
  const toolbar = root.querySelector<HTMLElement>("[data-library-toolbar]")!;
  const note = root.querySelector<HTMLElement>("[data-library-note]")!;
  const manageBtn = root.querySelector<HTMLButtonElement>("[data-act=toggle-manage]")!;
  const managePopover = root.querySelector<HTMLElement>("[data-library-manage-popover]")!;
  const pick = managePopover.querySelector<HTMLButtonElement>("[data-act=pick-library]")!;
  const make = managePopover.querySelector<HTMLButtonElement>("[data-act=make-library]")!;

  // I1: 3-pane horizontal layout without legacy header strips
  const sBox = sidebar.getBoundingClientRect();
  const mBox = main.getBoundingClientRect();
  const cBox = list.getBoundingClientRect();
  const dBox = detail.getBoundingClientRect();
  check("ADR 0318 I1: 3-pane layout places sidebar, catalog, and detail side by side without legacy strips",
    sBox.width >= 170 && sBox.width <= 210 && sBox.right <= mBox.left + 1 && cBox.right <= dBox.left + 1
    && !root.querySelector(".resource-library-kinds") && !root.querySelector(".ktav-font-nav"),
    {sBox: sBox.toJSON(), mBox: mBox.toJSON(), cBox: cBox.toJSON(), dBox: dBox.toJSON()});

  // I2: no permanent dropzone, empty status bar height 0, T3 controls inside closed popover
  check("ADR 0318 I2: no permanent dropzone, empty status height 0, and T3 controls hidden in popover",
    !root.querySelector("[data-library-drop]") && Boolean(note.hidden) && note.getBoundingClientRect().height === 0 && Boolean(managePopover.hidden));

  // I3 / ADR 0161 I3: unified toolbar heights >= 24px
  const toolbarHeights = heights(toolbar);
  check("ADR 0318 I3, ADR 0161 I3: unified toolbar controls share the same height >= 24px",
    same(toolbarHeights) && toolbarHeights.every(h => h >= 24), toolbarHeights);

  // I5: scrolling list keeps manage button reachable; popover opens/dismisses via dismissOnOutside
  check("the list overflows its pane", list.scrollHeight > list.clientHeight + 100, [list.scrollHeight, list.clientHeight]);
  list.scrollTop = list.scrollHeight;
  await frame();
  await frame();
  check("the list scrolled to its end", list.scrollTop > 0 && list.scrollTop + list.clientHeight >= list.scrollHeight - 1);
  check("ADR 0318 I5: after scrolling the list, the manage button stays reachable", reachable(manageBtn));

  manageBtn.click();
  await frame();
  check("ADR 0318 I5: clicking manage opens popover with aria-expanded=true and folder buttons reachable",
    !managePopover.hidden && manageBtn.getAttribute("aria-expanded") === "true"
    && reachable(pick, document.body) && reachable(make, document.body));

  // Outside primary pointerdown dismisses
  list.dispatchEvent(new MouseEvent("pointerdown", {bubbles: true, button: 0}));
  await frame();
  check("ADR 0318 I5: outside press closes manage popover and resets aria-expanded",
    managePopover.hidden && manageBtn.getAttribute("aria-expanded") === "false");

  // Non-composing Escape dismisses and restores focus
  manageBtn.click();
  await frame();
  window.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}));
  await frame();
  check("ADR 0318 I5: Escape closes manage popover and restores focus to manage button",
    managePopover.hidden && manageBtn.getAttribute("aria-expanded") === "false" && document.activeElement === manageBtn);

  // window.blur dismisses
  manageBtn.click();
  await frame();
  window.dispatchEvent(new Event("blur"));
  await frame();
  check("ADR 0318 I5: window blur closes manage popover",
    managePopover.hidden && manageBtn.getAttribute("aria-expanded") === "false");

  // Folder action inside popover
  manageBtn.click();
  await frame();
  pick.click();
  await until(() => asked.includes("choose_library"));
  check("ADR 0318 I2, I5: picking shared folder from manage popover triggers choose_library", asked.includes("choose_library"));
  await until(() => !pick.disabled);

  // Plugin menu button
  root.querySelector<HTMLButtonElement>('[data-kind="plugin"]')!.click();
  await frame();
  const pluginMenuBtn = root.querySelector<HTMLButtonElement>('[data-act="plugin-menu"]')!;
  check("ADR 0318 I3: plugin category shows single add-plugin menu button", !pluginMenuBtn.hidden);
  pluginMenuBtn.click();
  await frame();
  const pluginMenu = root.querySelector<HTMLElement>(".resource-library-plugin-menu");
  check("ADR 0318 I3: plugin menu offers Aleph and Golem actions",
    !!pluginMenu && pluginMenu.querySelectorAll('[role="menuitem"]').length === 2 && pluginMenuBtn.getAttribute("aria-expanded") === "true");
  window.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}));
  await frame();
  check("ADR 0318 I3: Escape closes plugin menu and restores focus",
    !root.querySelector(".resource-library-plugin-menu") && document.activeElement === pluginMenuBtn);

  // I7: transient drag overlay
  const overlay = root.querySelector<HTMLElement>("[data-library-drop-overlay]")!;
  root.dispatchEvent(new DragEvent("dragenter", {bubbles: true}));
  await frame();
  const oBox = overlay.getBoundingClientRect();
  check("ADR 0318 I7: dragenter shows uniform drop overlay over library area",
    !overlay.hidden && oBox.width >= root.clientWidth - 2 && oBox.height >= root.clientHeight - 2, oBox.toJSON());
  root.dispatchEvent(new DragEvent("dragleave", {bubbles: true}));
  await frame();
  check("ADR 0318 I7: dragleave hides drop overlay immediately", Boolean(overlay.hidden));
  root.dispatchEvent(new DragEvent("dragenter", {bubbles: true}));
  root.dispatchEvent(new DragEvent("drop", {bubbles: true}));
  await frame();
  check("ADR 0318 I7: drop hides drop overlay immediately", Boolean(overlay.hidden));
  root.querySelector<HTMLButtonElement>('[data-kind="template"]')!.click();
  await frame();
  root.dispatchEvent(new DragEvent("dragenter", {bubbles: true}));
  await frame();
  check("ADR 0318 I7: template category does not show drop overlay", Boolean(overlay.hidden));

  // I3, I6: Font catalog inside 3-pane layout has no duplicate .ktav-search and orders detail sections per I6
  view.restore({...initialLibraryViewState(), kind: "font", fontMode: "catalog"});
  const fontRow = await until(() => root.querySelector<HTMLButtonElement>('[data-ktav-font="0"]'));
  check("ADR 0318 I3: font catalog uses single top toolbar with no duplicate .ktav-search",
    !root.querySelector(".ktav-search") && !root.querySelector<HTMLElement>("[data-ktav-source]")!.hidden
    && !root.querySelector<HTMLElement>("[data-ktav-update]")!.hidden);
  fontRow.click();
  const fontDetail = await until(() => root.querySelector<HTMLElement>("[data-ktav-detail] .ktav-detail-head")
    && root.querySelector<HTMLElement>("[data-ktav-detail]")!);
  const before = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  const dHead = fontDetail.querySelector(".ktav-detail-head")!;
  const dMeta = fontDetail.querySelector(".ktav-detail-meta")!;
  const dSpecimen = fontDetail.querySelector("#ktav-specimen-heading")!;
  const dTypes = fontDetail.querySelector<HTMLDetailsElement>("details.ktav-type-controls")!;
  const dPaths = fontDetail.querySelector<HTMLDetailsElement>("details.ktav-detail-paths")!;
  const dMemo = fontDetail.querySelector("[data-ktav-memo]")!;
  const fontResults = root.querySelector<HTMLElement>(".ktav-font-results")!;
  fontResults.scrollTop = fontResults.scrollHeight;
  await frame();
  check("ADR 0318 I6: font detail orders head, metadata, specimen, folded details, and memo, with independent scroll",
    before(dHead, dSpecimen) && dHead.contains(dMeta) && before(dSpecimen, dTypes) && before(dTypes, dPaths)
    && before(dPaths, dMemo) && !dTypes.open && !dPaths.open && fontResults.scrollTop > 0 && fontDetail.scrollTop === 0);

  // Compose pane: ADR 0161 I3 control heights and I5 manage button stays reachable
  view.restore({...initialLibraryViewState(), kind: "font", fontMode: "compose"});
  const pane = await until(() => root.querySelector<HTMLElement>("[data-ktav-pane]:not([hidden]) [data-ktav-compose]")
    && root.querySelector<HTMLElement>("[data-ktav-pane]")!);
  root.querySelector<HTMLButtonElement>("[data-add-special]")!.click();
  root.querySelector<HTMLButtonElement>("[data-add-special]")!.click();
  await frame();
  const groups = [...pane.querySelectorAll(".ktav-compose-row, .ktav-compose-font, .ktav-compose-adjustments, .ktav-compose-special-controls")]
    .filter(group => heights(group).length > 1);
  check("the compose pane has groups of fields", groups.length >= 3, groups.length);
  for (const group of groups) {
    check(`ADR 0161 I3: the selects and single-line inputs of a ${group.className} have the same height`, same(heights(group)), heights(group));
  }
  check("the compose pane overflows", pane.scrollHeight > pane.clientHeight, [pane.scrollHeight, pane.clientHeight]);
  pane.scrollTop = pane.scrollHeight;
  await frame();
  await frame();
  check("ADR 0318 I5: after scrolling the compose pane, the manage button stays reachable",
    pane.scrollTop > 0 && reachable(manageBtn));
  view.destroy();

  // I4: missing shared library empty state
  currentCatalog = {items: [], templates: [], errors: [], projects: [], workspaces: ["/w"], shared: null};
  const missingView = mountLibraryView(root, {initial: {...initialLibraryViewState(), kind: "font", fontMode: "local"}});
  const empty = await until(() => !root.querySelector<HTMLElement>("[data-library-empty]")?.hidden
    && root.querySelector<HTMLElement>("[data-library-empty]"));
  const emptyPick = empty.querySelector<HTMLButtonElement>("[data-act=pick-library]")!;
  const emptyMake = empty.querySelector<HTMLButtonElement>("[data-act=make-library]")!;
  check("ADR 0318 I4: missing shared library shows empty state with pick and make buttons directly in main pane",
    reachable(emptyPick) && reachable(emptyMake));
  missingView.destroy();

  // I1: <= 660px responsive layout inside a 600px iframe
  currentCatalog = {items, templates: [], errors: [], projects: [], workspaces: ["/w"], shared};
  const iframe = document.createElement("iframe");
  iframe.style.cssText = "position:fixed;left:0;top:0;width:600px;height:520px;border:0;";
  document.body.append(iframe);
  const idoc = iframe.contentDocument!;
  idoc.open();
  idoc.write("<!doctype html><html lang='ja'><head></head><body><div id='narrow' style='height:100%;display:flex;flex-direction:column;'></div></body></html>");
  idoc.close();
  for (const style of document.querySelectorAll("style")) {
    idoc.head.append(style.cloneNode(true));
  }
  const narrowRoot = idoc.querySelector<HTMLElement>("#narrow")!;
  const narrowView = mountLibraryView(narrowRoot, {initial: initialLibraryViewState()});
  await until(() => narrowRoot.querySelectorAll(".resource-library-row").length > 10);
  await frame();
  const nSidebar = narrowRoot.querySelector<HTMLElement>(".resource-library-sidebar")!.getBoundingClientRect();
  const nMain = narrowRoot.querySelector<HTMLElement>(".resource-library-main")!.getBoundingClientRect();
  const nCatalog = narrowRoot.querySelector<HTMLElement>(".resource-library-catalog")!.getBoundingClientRect();
  const nDetail = narrowRoot.querySelector<HTMLElement>(".resource-library-detail")!.getBoundingClientRect();
  check("ADR 0318 I1: narrow viewport <= 660px stacks sidebar above main and catalog above detail without overflow",
    nSidebar.bottom <= nMain.top + 1 && nCatalog.bottom <= nDetail.top + 1 && idoc.documentElement.scrollWidth <= 600,
    {nSidebar: nSidebar.toJSON(), nMain: nMain.toJSON(), nCatalog: nCatalog.toJSON(), nDetail: nDetail.toJSON(), scrollWidth: idoc.documentElement.scrollWidth});
  narrowView.destroy();
  iframe.remove();

  report({ok: true, checks: [...new Set(checks)]});
}

run().catch(error => report({ok: false, error: String(error), checks}));
