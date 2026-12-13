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
const panel = () => document.querySelector<HTMLElement>(".menu[role=menu]")!;
const row = (name: string) => [...panel().querySelectorAll<HTMLElement>("[role=menuitem]")]
  .find(element => element.firstElementChild?.textContent === name)!;
const key = (name: string, node: Element = document.activeElement!, altKey = false) =>
  node.dispatchEvent(new KeyboardEvent("keydown", { key: name, altKey, cancelable: true, bubbles: true }));
const press = (node: Element) => node.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true, cancelable: true }));
const click = (node: Element) => {
  press(node);
  node.dispatchEvent(new MouseEvent("click", { button: 0, detail: 1, bubbles: true, cancelable: true }));
};
const active = () => document.activeElement?.firstElementChild?.textContent;
const flush = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
const action = (id: string, run: () => void, disabled = false) => ({ id, label: id, disabled, run });

try {
  let runs = 0;
  const run = () => { runs++; };
  const nested = drillGroup("nested", "Nested", [action("Disabled", run, true), action("Run", run)]);
  const outer = drillGroup("outer", "Outer", [
    ...Array.from({ length: 75 }, (_, i) => action(`Child ${i}`, run)), nested,
  ]);
  for (const x of [0, innerWidth]) for (const y of [0, innerHeight]) {
    origin.focus();
    drillMenu(origin, [outer], { x, y }, { name: "Test menu" });
    const fits = () => {
      const rect = panel().getBoundingClientRect();
      return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
    };
    key("ArrowLeft");
    check("ADR 0257 I2: left at the first level keeps the menu inside the viewport", fits() && active() === "Outer");
    click(row("Outer"));
    check("ADR 0257 I2: pointer entry focuses the first child and keeps the same panel in the viewport",
      fits() && active() === "Child 0" && panel().getAttribute("aria-label")?.includes("Outer") === true);
    panel().scrollTop = 720;
    const scroll = panel().scrollTop;
    row("Nested").focus({ preventScroll: true });
    key("ArrowRight");
    check("ADR 0257 I2: right opens a group and skips a disabled child", fits() && active() === "Run");
    key("ArrowRight");
    key("ArrowUp");
    check("ADR 0257 I2: up reaches the back row without running the action", active() === "‹ 戻る" && runs === 0);
    key("ArrowLeft");
    check("ADR 0257 I2: left restores the parent row, scroll offset and sticky back control",
      active() === "Nested" && panel().scrollTop === scroll &&
      row("‹ 戻る").getBoundingClientRect().top >= panel().getBoundingClientRect().top);
    key("ArrowLeft");
    key("Escape");
    check("ADR 0257 I2: Escape returns focus to the origin", !panel() && document.activeElement === origin);
  }

  let valid = true;
  const symbols = drillGroup("symbols", "Symbols", []);
  const edits = drillGroup("actions", "Actions", []);
  const group = drillGroup("writer", "Writer", [action("Writer command", run)]);
  const fixed = () => [action("Immediate", run), symbols, edits, group];
  const first = drillMenu(origin, fixed(), true, { name: "Async menu", current: () => valid });
  press(row("Immediate"));
  first.update(edits, [action("Edit", run)]);
  row("Immediate").dispatchEvent(new MouseEvent("click", { button: 0, detail: 1, bubbles: true }));
  check("ADR 0257 I2: a response between press and release cannot run a refreshed row", runs === 0);
  click(row("Writer"));
  const before = document.activeElement;
  first.update(symbols, [action("Definition", run)]);
  check("ADR 0257 I3: another group's response keeps the visible level and focused element", before === document.activeElement);
  key("ArrowLeft");
  const order = () => [...panel().querySelectorAll('[role=menuitem]')].map(element => element.firstElementChild?.textContent).join(",");
  const expected = order();
  first.close();
  symbols.children = [];
  edits.children = [];
  const second = drillMenu(origin, fixed(), true, { name: "Async menu", current: () => valid });
  second.update(symbols, [action("Definition", run)]);
  second.update(edits, [action("Edit", run)]);
  first.update(symbols, []);
  check("ADR 0257 I3: the reverse arrival order gives the same rows and ignores a closed session", order() === expected);
  valid = false;
  second.update(symbols, []);
  check("ADR 0257 I3: a stale target closes without applying its result", !panel());

  for (const name of ["本文のメニュー", "ファイルツリーのメニュー", "タブのメニュー"]) {
    const root = () => drillMenu(origin, [outer], true, { name });
    root();
    click(row("Outer"));
    click(row("Nested"));
    click(row("Run"));
    const once = runs;
    root();
    key("ArrowRight");
    row("Nested").focus();
    key("Enter");
    key("Enter");
    check("ADR 0257 A1: the mouse and keyboard each run one command", runs === once + 1 && !panel());
  }
  {
    const root = drillMenu(origin, [outer], true, { name: "Outside test" });
    let reached = false;
    outside.addEventListener("pointerdown", () => { reached = true; }, { once: true });
    const accepted = press(outside);
    check("ADR 0257 I2: pressing outside closes and passes the press through", !root.open() && accepted && reached);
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
