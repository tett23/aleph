import { normalize } from "../config.ts";
import type { Ctx } from "../ctx.ts";
import { mountDragOut } from "../dragout.ts";
import { showIdentityRequired } from "../git-settings.ts";
import type { GitIdentity } from "../git-ipc.ts";
import { createStore, initialState } from "../store.ts";
import { mountTree } from "../ui/tree.ts";
import "../style.css";

const ws = "/workspace";
const projects = ["星", "月"].map((name) => ({
  name, path: ws + "/" + name, dir: true,
  children: [{ name: "manifest.toml", path: ws + "/" + name + "/manifest.toml", dir: false }],
}));
const reads: string[] = [];
const writes: string[] = [];
Object.assign(window, { __TAURI_INTERNALS__: { invoke: async (command: string, args: { cwd: string; operation: { kind: string } }) => {
  if (command === "list_tree") return projects;
  if (command === "read_text") return "";
  // ADR 0116: the tree asks Rust for the chapters of each manifest.toml, which are empty here.
  if (command === "manifest_settings") return { chapters: [], separators: [], fallback: "blank-line", pdfOutputs: [] };
  if (command === "git_operation" && args.operation.kind === "identity") {
    reads.push(args.cwd);
    return {
      repository: { root: args.cwd, gitDir: args.cwd + "/.git", linked: false, branch: "main", hasHead: false, conflicted: false },
      target: args.cwd + "/.git/config", exists: true,
      local: { name: null, email: null }, inherited: { name: null, email: null },
      effective: { name: null, email: null }, missing: ["name", "email"],
    } satisfies GitIdentity;
  }
  writes.push(command);
  throw new Error("Unexpected fixture command " + command);
} } });
const selected = ws + "/星/a.gm";
const store = createStore({ ...initialState(), workspaces: [ws], workspace: ws });
store.dispatch({ type: "open", docs: [{ path: selected, kind: "gm", workspace: ws, project: projects[0].path, text: "", saved: "", grid: { chars: 40, lines: 20, vertical: false } }] });
const ctx = {
  store, config: normalize({}), sidebar: {}, titles: new Map(), decor: [], onRename: [], settings: [], projects: [], commands: [],
} as unknown as Ctx;
mountTree(ctx);
mountDragOut(ctx);
await ctx.sidebar.files!.render(document.getElementById("tree")!, ctx);

// ADR 0105 A2 with native AppKit mouse and key events: run `scripts/check-fixtures-webkit.sh`
// or `scripts/check-git-project-settings-webkit.sh`. The result goes to the report handler and to #result.
type Channel = { postMessage(data: string): void };
const probe = window as Window & { webkit?: { messageHandlers: { report: Channel; mouse?: Channel; key?: Channel } }; resumeProbe?: () => void };
const native = (name: "mouse" | "key", message: object) => new Promise<void>((resolve) => {
  const channel = probe.webkit?.messageHandlers[name];
  if (!channel) throw new Error("run in the WKWebView probe of scripts/check-git-project-settings-webkit.sh");
  probe.resumeProbe = resolve;
  channel.postMessage(JSON.stringify(message));
});
const mouse = (type: "down" | "drag" | "up", x: number, y: number) => native("mouse", { type, x, y });
const key = (name: "Escape" | "Enter" | "Tab", shift = false) => native("key", { key: name, shift });
const settle = async (what: string, ready: () => boolean) => {
  for (let attempts = 0; attempts < 50; attempts++) {
    if (ready()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("fixture did not settle: " + what);
};
const checks: string[] = [];
const check = (name: string, condition: boolean, debug?: unknown) => {
  if (!condition) throw new Error(`${name} ${JSON.stringify(debug) ?? ""}`);
  checks.push(name);
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const active = (selector: string) => document.activeElement?.matches(selector) === true;
const tree = () => ({ focus: store.get().open[store.get().focus]?.path, selection: store.get().selected, expanded: store.get().expanded });

const run = async () => {
  const before = tree();
  check("ADR 0105 A2: the sheet of the first project is focused before the button is used", before.focus === selected, before);
  const button = document.querySelectorAll<HTMLButtonElement>("button[data-project-git]")[1];
  check("ADR 0105 A2: the second project's button names its project",
    button.getAttribute("aria-label") === "月の Git 設定を開く" && button.title === "Git 設定を開く");
  const box = button.getBoundingClientRect();
  const x = box.left + 6;
  const y = box.top + 6;
  await mouse("down", x, y);
  await mouse("drag", x + 30, y);
  check("ADR 0105 A2: moving the pressed button does not start a tree drag", !document.querySelector(".tree-drag-preview"));
  await mouse("drag", x, y);
  await mouse("up", x, y);
  await settle("the name field takes focus", () => active("input[data-identity=name]"));
  check("ADR 0105 A2: the mouse opens the project settings of that project only",
    document.querySelector("[role=dialog]")?.getAttribute("aria-label") === "プロジェクト設定" &&
    !document.querySelector("[data-global-identity]") && same(reads, [projects[1].path]), reads);
  (document.activeElement as HTMLInputElement).value = "unsaved";
  await key("Escape");
  check("ADR 0105 A2: Escape closes the settings and returns focus to the button", document.activeElement === button);
  await key("Enter");
  await settle("the name field takes focus again", () => active("input[data-identity=name]"));
  check("ADR 0105 A2: Enter opens the settings again without the unsaved value",
    same(reads, [projects[1].path, projects[1].path]) && (document.activeElement as HTMLInputElement).value === "", reads);
  await key("Escape");
  showIdentityRequired(ctx, projects[1].path, projects[1].path, ["email"]);
  check("ADR 0105 A2: the identity question focuses its cancel button first", active("[data-cancel]"));
  await key("Tab");
  check("ADR 0105 A2: Tab moves to the global choice", active("[data-global]"));
  await key("Tab");
  check("ADR 0105 A2: Tab moves to the local choice", active("[data-local]"));
  await key("Tab", true);
  check("ADR 0105 A2: Shift-Tab moves back to the global choice", active("[data-global]"));
  await key("Escape");
  check("ADR 0105 A2: Escape returns focus to the button", document.activeElement === button);
  check("ADR 0105 A2: the tree keeps its focus, selection and expansion", same(tree(), before), tree());
  check("ADR 0105 A2: nothing is written", writes.length === 0, writes);
};
const report = (result: object) => {
  const json = JSON.stringify(result);
  document.getElementById("result")!.textContent = json;
  probe.webkit?.messageHandlers.report.postMessage(json);
};
run().then(() => report({ ok: true, checks }), (error) => report({ ok: false, checks, error: String(error) }));
