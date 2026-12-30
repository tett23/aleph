// What the tests of the runs share (docs/adr/0350): the modules read with Vite, and stand-ins for
// the commands. golem's check and lint answer at once; preflight waits for the test's answer.
import { createServer, type Plugin } from "vite";
import type { Ctx } from "../ctx.ts";
import type { Doc, State } from "../store.ts";

type Args = { name: string; path: string; cwd: string; args: string[]; from: string; to: string };
type Out = { code: number; stdout: string; stderr: string };
type Replaced = { path: string; replaced: number; skipped: number };
type Click = (e: { target: unknown }) => void;

/** Lets every promise that has its answer go on. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((next) => setImmediate(next));
};

type Element = EventTarget & {
  innerHTML: string;
  value: string;
  dataset: Record<string, string>;
  onclick: Click | null;
  onchange: ((e: { target: unknown }) => void) | null;
  querySelector: (selector: string) => Element;
  click: (name: string, value?: string) => void;
};

/** An element that keeps its HTML, its listeners, and one part for each selector. */
const element = (): Element => {
  const parts = new Map<string, Element>();
  const node: Element = Object.assign(new EventTarget(), {
    innerHTML: "",
    value: "",
    dataset: {} as Record<string, string>,
    onclick: null as Click | null,
    onchange: null as Element["onchange"],
    contains: () => false,
    focus() {},
    getAttribute: () => null,
    querySelector: (selector: string) => {
      const part = parts.get(selector) ?? element();
      parts.set(selector, part);
      return part;
    },
    querySelectorAll: (selector: string) => (selector === "[data-rep]" ? [Object.assign(node.querySelector(selector), { dataset: { rep: "all" } })] : []),
    /** A click on the element that has `data-<name>` with this value. */
    click: (name: string, value = "") => node.onclick?.({ target: { closest: () => ({ dataset: { [name]: value } }) } }),
  });
  return node;
};

/** The replace asks nothing. */
const yes: Plugin = {
  name: "diag-fixture",
  enforce: "pre",
  resolveId: (source, importer) => (importer?.endsWith("/app/searchpanel.ts") && source === "./ui/dom.ts" ? "virtual:yes" : undefined),
  load: (id) => (id === "virtual:yes" ? "export const confirmDialog = async () => true;" : undefined),
};

export const diagFixture = async () => {
  const runs: { project: string; kind: string }[] = [];
  let waiting: { project: string; ok: (out: Out) => void }[] = [];
  const files = new Map<string, string>([["/lib/fonts/ja.otf", "font"]]);
  let replaced: Replaced[] = [];
  let shownProjects: string[] = [];
  /** What golem's check and lint find in each project. */
  const found = new Map<string, unknown[]>();
  const commands: Record<string, (a: Args) => unknown> = {
    tool: ({ cwd, args: [kind] }) => {
      runs.push({ project: cwd, kind });
      return kind === "preflight" ? new Promise((ok) => waiting.push({ project: cwd, ok })) : { code: 0, stdout: "", stderr: JSON.stringify(found.get(cwd) ?? []) };
    },
    read_text: ({ path }) => files.get(path) ?? Promise.reject(new Error(`no file ${path}`)),
    exists: ({ path }) => files.has(path),
    list_dir: ({ path }) => [...files.keys()].filter((f) => f.startsWith(path + "/")),
    copy_file: ({ from, to }) => void files.set(to, files.get(from) ?? ""),
    // the folders of the projects mounted last, for the tree read again after a replace or a copy
    list_tree: () => shownProjects.map((path) => ({ path, name: path.slice(1), dir: true, children: [{ path: `${path}/manifest.toml`, name: "manifest.toml", dir: false, children: [] }] })),
    manifest_settings: () => ({ chapters: [], separators: [], fallback: "blank-line", pdfOutputs: [] }),
    git_operation: () => true,
    search_files: () => ({ hits: replaced.map(({ path }) => ({ path, line: 1, column: 0, text: "x", start: 0, end: 1 })), truncated: false }),
    replace_preview: () => replaced.map(() => "y"),
    replace_text: () => ({ text: "", replaced: 0, skipped: 0 }),
    replace_files: () => replaced,
  };
  const stubs = {
    window: globalThis,
    document: { createElement: element, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], body: element() },
    HTMLButtonElement: EventTarget,
    __TAURI_INTERNALS__: {
      invoke: async (name: string, args: Args) => {
        if (!commands[name]) throw new Error(`no command ${name}`);
        return commands[name](args);
      },
      metadata: { currentWindow: { label: "main" } },
    },
  };
  const before = Object.keys(stubs).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(stubs)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const server = await createServer({
    configFile: false,
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, watch: null },
    appType: "custom",
    logLevel: "error",
    plugins: [yes],
  });
  const load = <M>(path: string) => server.ssrLoadModule(path) as Promise<M>;
  const { createStore, initialState } = await load<typeof import("../store.ts")>("/app/store.ts");
  const diag = await load<typeof import("./mount.ts")>("/app/diag/mount.ts");
  const { fontsFor } = await load<typeof import("../libpanel.ts")>("/app/libpanel.ts");
  const { mountBottomPanel } = await load<typeof import("../problemsmount.ts")>("/app/problemsmount.ts");
  const { buildLogs } = await load<typeof import("../projectbuildmount.ts")>("/app/projectbuildmount.ts");
  const { createUiState, setUiState } = await load<typeof import("../uistate.ts")>("/app/uistate.ts");
  const { mountStylePanel } = await load<typeof import("../stylepanel.ts")>("/app/stylepanel.ts");
  const { mountSearch } = await load<typeof import("../searchpanel.ts")>("/app/searchpanel.ts");

  /** A fresh store and the diagnostics on it; the results stay with their projects, so each test names its own. */
  const mount = (projects: string[]) => {
    shownProjects = projects;
    const store = createStore({ ...initialState(), workspace: "/", workspaces: ["/"] });
    let refreshed = 0;
    let panels = 0;
    const ctx = {
      store, projects, status: [], statusActions: { problems: () => void panels++ }, sidebar: {}, rightSidebar: {},
      commands: [], editors: new Map(), view: {}, config: { libraryDir: "/lib" },
      refresh: (parts: string[]) => void (parts.includes("status") && refreshed++),
      toast() {}, notify() {}, save: async () => {}, open: async () => {},
    } as unknown as Ctx;
    diag.mountDiagnostics(ctx);
    mountSearch(ctx);
    mountStylePanel(ctx);
    setUiState(createUiState({ showBottomPanel: true }, () => {}));
    const pressed = ctx.statusActions.problems; // panels() counts the presses, so the bottom panel's own action stays out
    mountBottomPanel(ctx);
    ctx.statusActions.problems = pressed;
    const render = (panel: "diagnostics" | "search") => {
      const el = element();
      void ctx.sidebar[panel]!.render(el as unknown as HTMLElement, ctx);
      return el;
    };
    return {
      open: (path: string, project: string | null) => {
        const doc: Doc = { path, kind: path.split(".").pop()!, text: "", saved: "", project, workspace: "/", grid: { chars: 40, lines: 16, vertical: false } };
        store.dispatch({ type: "open", docs: [doc], newTab: true });
      },
      edit: (path: string, text: string) => store.dispatch({ type: "edit", path, text }),
      save: (path: string, text: string) => store.dispatch({ type: "saved", path, text }),
      /** Shows the project's first sheet. */
      focus: (project: string) => {
        const index = store.get().panes[0].tabs.findIndex((t) => t.open.some((d) => d.project === project));
        store.dispatch({ type: "selectTab", pane: 0, index });
      },
      press: () => ctx.statusActions["diag-preflight"](ctx),
      panels: () => panels,
      refreshed: () => refreshed,
      status: () => {
        const html = ctx.status.map((f) => f(store.get() as State, ctx)).join("");
        const [, cls, text] = /<span class="([^"]*)" data-status="diag-preflight"[^>]*>([^<]*)</.exec(html)!;
        return { text, cls: cls.trim().replace(/ +/g, " ") };
      },
      drawPanel: () => render("diagnostics"),
      /** An editor on the sheet whose own diagnostics are these. */
      editor: (path: string, diagnostics: object[]) => void ctx.editors.set(path, { diagnostics: () => diagnostics } as never),
      state: () => store.get(),
      dispatch: store.dispatch,
      /** The HTML of the bottom panel, drawn for the state now. */
      bottomPanel: () => {
        const el = Object.assign(element(), { style: {}, querySelector: () => null });
        ctx.view.bottomPanel!(el as unknown as HTMLElement, ctx);
        return el.innerHTML;
      },
      /** The 「プレビュー」 button, or a press in a pane, as app/editor/panes.ts takes it. */
      showPreview: () => store.dispatch({ type: "showPreview", mode: "pages" }),
      selectPane: (pane: number) => store.dispatch({ type: "selectPane", pane }),
      /** The right sidebar's 「スタイル」, drawn for the state now. */
      stylePanel: async () => {
        const el = element();
        void ctx.rightSidebar.style!.render(el as unknown as HTMLElement, ctx);
        await settle();
        return el;
      },
      /** すべて置換, over files that are not open. */
      replace: async (answers: Replaced[]) => {
        replaced = answers;
        const el = render("search");
        const input = el.querySelector("[data-q]");
        input.value = "x";
        input.dispatchEvent(new Event("input"));
        el.querySelector("[data-rep]").dispatchEvent(new Event("click"));
        await settle();
      },
      /** The copy a person asks for: from a row of `source`, or from the right sidebar without one. */
      copyFonts: (project: string, source?: string) => void fontsFor(ctx, project, false, true, { recheck: true, ...(source ? { rerunSource: source } : {}) }),
    };
  };
  return {
    diag,
    mount,
    settle,
    runs: (project: string) => runs.filter((r) => r.project === project).map((r) => r.kind),
    /** Ends the project's preflight with these diagnostics, or with a text that is not JSON and code 1. */
    answer: async (project: string, items: unknown[] | string) => {
      const run = waiting.find((w) => w.project === project);
      if (!run) throw new Error(`no preflight of ${project} is waiting`);
      waiting = waiting.filter((w) => w !== run);
      run.ok(typeof items === "string" ? { code: 1, stdout: "", stderr: items } : { code: 0, stdout: "", stderr: JSON.stringify(items) });
      await settle();
    },
    /** What golem's check and lint find in the project from now on. */
    finds: (project: string, items: unknown[]) => void found.set(project, items),
    /** A build of the project that ended. */
    built: (project: string) => buildLogs.run(project, ["build"], async () => ({ code: 0, stdout: "", stderr: "" })),
    /** The project's style.toml names a font that only the library has. */
    missing: (project: string) => void files.set(`${project}/style.toml`, 'main = "fonts/ja.otf"\n'),
    close: async () => {
      await server.close();
      for (const [key, descriptor] of before) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    },
  };
};
