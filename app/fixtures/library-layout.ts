// The layout of the library (docs/adr/0161 I2, I3), in a WKWebView: the header keeps the shared
// folder's buttons on screen while the list scrolls, and the selects and single-line inputs of one
// group have the same height.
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
const catalog: LibraryCatalog = {items, templates: [], errors: [], projects: [], workspaces: ["/w"], shared};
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
      if (command === "library_inventory") return catalog;
      if (command.includes("approval")) return [];
      if (command === "library_ktav_specimen_cache_size") return 0;
      if (command === "plugin:event|listen") return callback;
      return null;
    },
  },
  __TAURI_EVENT_PLUGIN_INTERNALS__: {unregisterListener: () => {}},
});

/** Whether `el` is on screen inside the library and takes a click at its middle. */
const reachable = (el: HTMLElement) => {
  const box = el.getBoundingClientRect();
  const area = root.getBoundingClientRect();
  const x = (box.left + box.right) / 2, y = (box.top + box.bottom) / 2;
  const hit = document.elementFromPoint(x, y);
  return box.width > 0 && box.height > 0 && box.top >= area.top && box.bottom <= area.bottom
    && box.left >= area.left && box.right <= area.right && !!hit && (hit === el || el.contains(hit));
};
/** The outer heights of the visible selects and single-line inputs in `group`. */
const heights = (group: Element) => [...group.querySelectorAll<HTMLElement>("select, .select-trigger, input")]
  .filter(el => !(el instanceof HTMLInputElement && ["checkbox", "radio", "hidden"].includes(el.type)))
  .filter(el => el.getClientRects().length > 0)
  .map(el => Math.round(el.getBoundingClientRect().height * 2) / 2);
const same = (values: number[]) => values.length > 1 && values.every(value => value === values[0]);

async function run() {
  const view = mountLibraryView(root, {initial: initialLibraryViewState()});
  const list = await until(() => root.querySelector<HTMLElement>(".resource-library-catalog")?.querySelectorAll(".resource-library-row").length! > 40
    && root.querySelector<HTMLElement>(".resource-library-catalog"));
  const pick = root.querySelector<HTMLButtonElement>("[data-act=pick-library]")!;
  const make = root.querySelector<HTMLButtonElement>("[data-act=make-library]")!;
  check("the list overflows its pane", list.scrollHeight > list.clientHeight + 100, [list.scrollHeight, list.clientHeight]);
  check("ADR 0161 I2: before scrolling, the header's folder buttons are on screen", reachable(pick) && reachable(make));
  list.scrollTop = list.scrollHeight;
  await frame();
  await frame();
  check("the list scrolled to its end", list.scrollTop > 0 && list.scrollTop + list.clientHeight >= list.scrollHeight - 1);
  check("ADR 0161 I2: after scrolling the list to its end, the header's folder buttons are on screen and take the click",
    reachable(pick) && reachable(make), [pick.getBoundingClientRect().toJSON(), root.getBoundingClientRect().toJSON()]);
  pick.click();
  await until(() => asked.includes("choose_library"));
  check("ADR 0161 I2: 選ぶ… after scrolling asks for the shared folder", asked.includes("choose_library"));
  await until(() => !pick.disabled);

  // The library's own header: the scope select and the search field
  const filters = root.querySelector(".resource-library-filters")!;
  check("ADR 0161 I3: the scope select and the search field have the same height", same(heights(filters)), heights(filters));

  // The fonts' 合成フォント pane: its rows and the header above them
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
  check("ADR 0161 I2: after scrolling the compose pane, the header's folder buttons are on screen and take the click",
    pane.scrollTop > 0 && reachable(pick) && reachable(make));
  view.destroy();
  report({ok: true, checks: [...new Set(checks)]});
}

run().catch(error => report({ok: false, error: String(error), checks}));
