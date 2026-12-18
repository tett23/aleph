// sh scripts/check-diff-hover-webkit.sh app/fixtures/drill-context-menu.html
import { normalize } from "../config.ts";
import type { Ctx } from "../ctx.ts";
import { createStore } from "../store.ts";
import { mountToolbarSettings } from "../toolbar-settings.ts";
import { drillMenu } from "../ui/dom.ts";
import { drillGroup } from "../ui/drill-menu-model.ts";
import { userSection } from "../ui/user-menus.ts";

const cases: string[] = [];
const check = (name: string, condition: boolean) => {
  if (!condition) throw new Error(name);
  cases.push(name);
};
const origin = document.querySelector<HTMLElement>("#origin")!;
const outside = document.querySelector<HTMLElement>("#outside")!;
const panels = () => [...document.querySelectorAll<HTMLElement>(".menu[role=menu]")];
const panel = (index = panels().length - 1) => panels()[index];
const row = (name: string, target: HTMLElement = panel()!) =>
  [...target.querySelectorAll<HTMLElement>("[role=menuitem]")]
    .find(element => element.firstElementChild?.textContent === name)!;
const key = (name: string, node: Element = document.activeElement!, altKey = false) =>
  node.dispatchEvent(new KeyboardEvent("keydown", { key: name, altKey, cancelable: true, bubbles: true }));
const press = (node: Element) => node.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true, cancelable: true }));
const click = (node: Element) => {
  press(node);
  node.dispatchEvent(new MouseEvent("click", { button: 0, detail: 1, bubbles: true, cancelable: true }));
};
const hover = (node: Element, clientX = 0, clientY = 0) =>
  node.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, cancelable: true, clientX, clientY }));
const active = () => document.activeElement?.firstElementChild?.textContent;
const flush = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const action = (id: string, run: () => void, disabled = false) => ({ id, label: id, disabled, run });
const allPanelsFit = () => panels().length > 0 && panels().every(p => {
  const rect = p.getBoundingClientRect();
  return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
});

try {
  let runs = 0;
  const run = () => { runs++; };
  const nested = drillGroup("nested", "Nested", [action("Disabled", run, true), action("Run", run)]);
  const outer = drillGroup("outer", "Outer", [
    ...Array.from({ length: 75 }, (_, i) => action(`Child ${i}`, run)), nested,
  ]);
  const sibling = drillGroup("sibling", "Sibling", [action("Sibling item", run)]);

  for (const x of [0, innerWidth]) for (const y of [0, innerHeight]) {
    origin.focus();
    drillMenu(origin, [outer, sibling], { x, y }, { name: "Test menu" });
    key("ArrowLeft");
    check("ADR 0300 I2: left at the root panel does nothing and keeps the menu open",
      allPanelsFit() && panels().length === 1 && active() === "Outer");
    check("ADR 0300 I4: group rows have aria-haspopup=menu and aria-expanded=false before opening",
      row("Outer", panel(0)).getAttribute("aria-haspopup") === "menu"
      && row("Outer", panel(0)).getAttribute("aria-expanded") === "false");
    check("ADR 0300 I4: all enabled menuitem targets are at least 24 CSS px tall",
      [...panel(0).querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')]
        .every(el => el.getBoundingClientRect().height >= 24));

    click(row("Outer", panel(0)));
    check("ADR 0300 I1: opening a group creates a separate submenu panel inside the viewport",
      allPanelsFit() && panels().length === 2 && active() === "Child 0"
      && !panel(0).querySelector(".drill-back")
      && row("Outer", panel(0)).getAttribute("aria-expanded") === "true"
      && parseInt(getComputedStyle(panel(1)).zIndex, 10) > parseInt(getComputedStyle(panel(0)).zIndex, 10));
    if (x === innerWidth) {
      const anchorRect = row("Outer", panel(0)).getBoundingClientRect();
      const childRect = panel(1).getBoundingClientRect();
      check("ADR 0300 I1: submenu flips to the left when opened near the right edge",
        childRect.right <= anchorRect.left + 2);
    }

    row("Nested", panel(1)).focus({ preventScroll: true });
    key("ArrowRight");
    check("ADR 0300 I2: ArrowRight opens nested submenu and skips disabled child",
      allPanelsFit() && panels().length === 3 && active() === "Run" && runs === 0);
    key("ArrowRight");
    check("ADR 0300 I2: ArrowRight on a leaf item does not execute it", runs === 0 && panels().length === 3);

    key("ArrowLeft");
    check("ADR 0300 I2: ArrowLeft closes the deepest submenu and restores focus to its parent row",
      panels().length === 2 && active() === "Nested"
      && row("Nested", panel(1)).getAttribute("aria-expanded") === "false");

    key("Escape");
    check("ADR 0300 I2: Escape closes all panels and restores focus to origin",
      panels().length === 0 && document.activeElement === origin);
  }

  // Hover intent delay (150ms), sibling switch, and staying open when entering submenu
  origin.focus();
  drillMenu(origin, [outer, sibling, action("Leaf", run)], true, { name: "Hover menu" });
  hover(row("Outer", panel(0)));
  check("ADR 0300 I3: hovering a group does not open immediately before 150ms intent delay",
    panels().length === 1);
  await wait(190);
  check("ADR 0300 I3: hovering a group opens its submenu after 150ms intent delay",
    panels().length === 2 && row("Outer", panel(0)).getAttribute("aria-expanded") === "true");

  // Moving pointer into open submenu keeps it open
  hover(row("Child 0", panel(1)));
  await wait(190);
  check("ADR 0300 I3: moving into the open submenu keeps it open",
    panels().length === 2 && row("Outer", panel(0)).getAttribute("aria-expanded") === "true");

  // Moving hover to sibling group closes old submenu and opens new one
  hover(row("Sibling", panel(0)));
  await wait(190);
  check("ADR 0300 I3: hovering a sibling group closes the old submenu and opens the new one",
    panels().length === 2 && row("Outer", panel(0)).getAttribute("aria-expanded") === "false"
    && row("Sibling", panel(0)).getAttribute("aria-expanded") === "true"
    && !!row("Sibling item", panel(1)));

  // Moving hover to a leaf item closes open submenu after grace delay
  hover(row("Leaf", panel(0)));
  await wait(190);
  check("ADR 0300 I3: hovering a leaf item closes the open submenu",
    panels().length === 1 && row("Sibling", panel(0)).getAttribute("aria-expanded") === "false");
  key("Escape");

  // Async updates preserve open submenu hierarchy and focus
  let valid = true;
  const symbols = drillGroup("symbols", "Symbols", []);
  const edits = drillGroup("actions", "Actions", []);
  const group = drillGroup("writer", "Writer", [action("Writer command", run)]);
  const fixed = () => [action("Immediate", run), symbols, edits, group];
  const first = drillMenu(origin, fixed(), true, { name: "Async menu", current: () => valid });
  press(row("Immediate", panel(0)));
  first.update(edits, [action("Edit", run)]);
  row("Immediate", panel(0)).dispatchEvent(new MouseEvent("click", { button: 0, detail: 1, bubbles: true }));
  check("ADR 0300 I2: a response between press and release cannot run a refreshed row", runs === 0);
  click(row("Writer", panel(0)));
  const before = document.activeElement;
  first.update(symbols, [action("Definition", run)]);
  check("ADR 0300 I3: another group's response keeps the open submenu and focused element",
    panels().length === 2 && before === document.activeElement
    && row("Writer", panel(0)).getAttribute("aria-expanded") === "true");
  key("ArrowLeft");
  const order = () => [...panel(0).querySelectorAll("[role=menuitem]")]
    .map(element => element.firstElementChild?.textContent).join(",");
  const expected = order();
  first.close();
  symbols.children = [];
  edits.children = [];
  const second = drillMenu(origin, fixed(), true, { name: "Async menu", current: () => valid });
  second.update(symbols, [action("Definition", run)]);
  second.update(edits, [action("Edit", run)]);
  first.update(symbols, []);
  check("ADR 0300 I3: the reverse arrival order gives the same rows and ignores a closed session", order() === expected);
  valid = false;
  second.update(symbols, []);
  check("ADR 0300 I3: a stale target closes without applying its result", panels().length === 0);

  for (const name of ["本文のメニュー", "ファイルツリーのメニュー", "タブのメニュー", "診断の印のメニュー"]) {
    const root = () => drillMenu(origin, [outer], true, { name });
    root();
    click(row("Outer", panel(0)));
    click(row("Nested", panel(1)));
    click(row("Run", panel(2)));
    const once = runs;
    root();
    key("ArrowRight");
    row("Nested", panel(1)).focus();
    key("Enter");
    key("Enter");
    check("ADR 0300 A1: mouse and keyboard each run one command across menu types",
      runs === once + 1 && panels().length === 0);
  }
  {
    const root = drillMenu(origin, [outer], true, { name: "Outside test" });
    click(row("Outer", panel(0)));
    let reached = false;
    outside.addEventListener("pointerdown", () => { reached = true; }, { once: true });
    const accepted = press(outside);
    check("ADR 0300 I1: pressing outside closes all panels and passes the press through",
      !root.open() && panels().length === 0 && accepted && reached);
  }

  const settings = document.querySelector<HTMLElement>("#settings")!;
  const ctx = {
    config: normalize({}),
    settings: [],
    commands: [{ id: "file.fixture", label: "Fixture command", when: () => true, run }],
    store: createStore(),
    async saveConfig() {},
    refresh() {},
  } as unknown as Ctx;
  mountToolbarSettings(ctx);
  const section = ctx.settings[0];
  const draw = async () => {
    const holder = document.createElement("div");
    settings.replaceChildren(holder);
    holder.innerHTML = await section.render!(ctx);
    section.mount!(holder, ctx);
  };
  const control = (what: string) => settings.querySelector<HTMLElement>(`[data-tm-place="tabs"] ${what}`)!;
  await draw();
  control("[data-tm-add]").click();
  (control("[data-tm-pick]")).click();
  await flush();
  control("[data-tm-group]").click();
  const input = document.querySelector<HTMLInputElement>(".dim input")!;
  input.value = "Fixture group";
  key("Enter", input);
  await flush();
  // Pointer movement inside the center of the group row drops the command into it.
  const command = control('[data-tm-row="0"]');
  const target = control('[data-tm-row="1"]');
  target.scrollIntoView({ block: "center" });
  const destination = target.getBoundingClientRect();
  const x = destination.left + 40;
  const y = (destination.top + destination.bottom) / 2;
  command.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, clientX: x, clientY: y - 20 }));
  document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: x, clientY: y }));
  document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: x, clientY: y }));
  await flush();
  const saved = JSON.stringify(ctx.config);
  ctx.config = normalize(JSON.parse(saved));
  await draw();
  const stored = ctx.config.contextMenus.tabs;
  check("ADR 0257 A2: a group and its dragged command survive a settings restart",
    JSON.stringify(stored) === JSON.stringify([{ label: "Fixture group", items: ["file.fixture"] }]));
  const once = runs;
  drillMenu(origin, userSection(ctx, "tabs"), true, { name: "タブのメニュー" });
  key("ArrowRight");
  key("Enter");
  check("ADR 0257 A2: the restored command runs from the menu", runs === once + 1);
  control("[data-tm-enter]").click();
  key("ArrowLeft", control("[data-tm-row]"), true);
  await flush();
  check("ADR 0257 A2: keyboard navigation moves a child back to the parent",
    JSON.stringify(ctx.config.contextMenus.tabs) === JSON.stringify([{ label: "Fixture group", items: [] }, "file.fixture"]));
  key("ArrowRight", control('[data-tm-row="1"]'), true);
  await flush();
  control("[data-tm-parent]").click();
  control("[data-tm-rm]").click();
  await flush();
  check("ADR 0257 A2: dissolving the repopulated group restores its child in place",
    JSON.stringify(ctx.config.contextMenus.tabs) === JSON.stringify(["file.fixture"]));
  report({ ok: true, cases });
} catch (error) {
  report({ ok: false, error: String(error), cases });
}

function report(result: unknown) {
  const payload = JSON.stringify(result);
  document.querySelector("#result")!.textContent = payload;
  const bridge = (window as typeof window & { webkit?: { messageHandlers: { report: { postMessage(text: string): void } } } }).webkit;
  bridge?.messageHandlers.report.postMessage(payload);
}
