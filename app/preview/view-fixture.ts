// What the tests of the pages' redraws share (docs/adr/0349): the modules read with Vite, stand-ins for the
// elements, the observers and the windows' events, and a shem that notes each drawing and whose images have
// the size the paper has at the dpi.
import { createServer, type ViteDevServer } from "vite";
import type { PagePreviewOutput } from "../api.ts";
import { markRegion, quietWindow } from "../waiting-fixture.ts";

type Style = Record<string, string> & { setProperty: (name: string, value: string) => void };
export type FakeNode = {
  clientWidth: number; clientHeight: number; className: string; innerHTML: string; textContent: string; isConnected: boolean;
  dataset: Record<string, string>; children: FakeNode[]; childNodes: FakeNode[]; style: Style;
  classList: { contains: (name: string) => boolean };
  onclick: ((e: unknown) => void) | null; onchange: ((e: unknown) => void) | null;
  querySelector: (selector: string) => FakeNode | null;
  querySelectorAll: (selector: string) => FakeNode[];
  /** The siblings put after it. */
  next: FakeNode[];
};

/** The folder where the stand-in for Rust places a preview (docs/adr/0377). */
export const previewDir = (project: string, output: PagePreviewOutput): string => {
  const folder = output.kind === "named-pdf" ? `pdf-outputs/${output.name}` : output.kind;
  return `/cache/page-preview${project}/${folder}/build/${folder}`;
};

/** What is read of the mark over a region (docs/adr/0354): its words and seconds, and where it is; null when there is none. */
export const markOf = (body: FakeNode): { text: string; at: "top" | "middle"; writes: number } | null => {
  const over = body.next.filter((one) => one.className.split(" ").includes("wait-over"));
  if (over.length > 1) throw new Error("a region has two marks");
  const region = over[0] as (FakeNode & { mark: ReturnType<typeof markRegion> }) | undefined;
  const text = region?.mark.seen();
  return text ? { text, at: region!.classList.contains("empty") ? "middle" : "top", writes: region!.mark.writes } : null;
};

/** An element that knows its class, its children and the page figures written in its HTML. */
export const fakeNode = (): FakeNode => {
  let html = "";
  let figures: FakeNode[] = [];
  let parent: { children: FakeNode[] } | null = null;
  const taking = (added: FakeNode[]) => added.map((one) => ((one as unknown as { into: (to: unknown) => void }).into(node), one));
  const parts = new Map<string, FakeNode>();
  const mark = markRegion();
  const names = () => node.className.split(" ").filter(Boolean);
  const part = (name: string) => {
    if (!parts.has(name)) parts.set(name, fakeNode());
    return parts.get(name)!;
  };
  const node = {
    mark, next: [] as FakeNode[],
    clientWidth: 0, clientHeight: 0, className: "", isConnected: true, hidden: false, textContent: "", title: "",
    scrollLeft: 0, scrollTop: 0, scrollWidth: 0, scrollHeight: 0, clientTop: 0, clientLeft: 0,
    dataset: {} as Record<string, string>,
    children: [] as FakeNode[],
    get childNodes() { return node.children; },
    get firstElementChild(): unknown { return node.children[0] ?? (html ? node : null); },
    style: { setProperty(name: string, value: string) { node.style[name] = value; } } as Style,
    classList: {
      add: (...added: string[]) => { node.className = [...new Set([...names(), ...added])].join(" "); },
      remove: (...gone: string[]) => { node.className = names().filter((name) => !gone.includes(name)).join(" "); },
      toggle: (name: string, on = !names().includes(name)) => (on ? node.classList.add(name) : node.classList.remove(name)),
      contains: (name: string) => names().includes(name),
    },
    onclick: null, onchange: null,
    get innerHTML() { return html; },
    set innerHTML(value: string) {
      html = value;
      mark.innerHTML = value;
      node.children = [];
      figures = [...value.matchAll(/<figure[^>]*data-page="(\d+)"/g)].map(([, page]) => Object.assign(fakeNode(), { dataset: { page } }));
    },
    querySelector: (selector: string): FakeNode | null => {
      if (selector === "[data-wait-seconds]") return mark.querySelector(selector) as unknown as FakeNode;
      if (selector === "img" || selector.startsWith("[data-preview-status]") || selector === "[data-sheet-status]" || selector === ".gutter-band" || selector === ".fold-guides" || selector === ".phead" || selector === ".pbody") return part(selector);
      const child = (name: string) => node.children.find((one) => one.className.split(" ").includes(name)) ?? null;
      if (/\.toasts-head$/.test(selector)) return child("toasts-head");
      if (/\.pages$/.test(selector)) return child("pages");
      if (/\.pview$/.test(selector)) return child("pview");
      return null;
    },
    querySelectorAll: (selector: string): FakeNode[] =>
      selector.includes("figure") ? [...figures, ...node.children.flatMap((one) => one.querySelectorAll(selector))] : [],
    after: (...added: FakeNode[]) => { node.next.push(...added); },
    into: (to: { children: FakeNode[] } | null) => {
      if (parent) parent.children = parent.children.filter((one) => one !== (node as unknown as FakeNode));
      parent = to;
    },
    append: (...added: FakeNode[]) => { node.children.push(...taking(added)); },
    prepend: (...added: FakeNode[]) => { node.children.unshift(...taking(added)); },
    insertBefore: (added: FakeNode, before: FakeNode | null) => {
      taking([added]);
      const at = before ? node.children.indexOf(before) : -1;
      node.children.splice(at < 0 ? node.children.length : at, 0, added);
    },
    replaceChildren: (...added: FakeNode[]) => { node.children = [...taking(added)]; },
    /** Of a template: its one element, with its class and its `data-id`. */
    get content() {
      const [, attributes, inner] = /^<\w+([^>]*)>([\s\S]*)<\/\w+>$/.exec(html)!;
      const one = fakeNode();
      one.className = /class="([^"]*)"/.exec(attributes)?.[1] ?? "";
      const id = /data-id="([^"]*)"/.exec(attributes)?.[1];
      if (id) one.dataset.id = id;
      one.innerHTML = inner;
      return { firstElementChild: one };
    },
    addEventListener() {}, removeEventListener() {}, setAttribute() {}, removeAttribute() {}, insertAdjacentHTML() {}, remove: () => node.into(null), focus() {}, setSelectionRange() {},
    getAttribute: () => null,
    decode: async () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
  };
  return node as unknown as FakeNode;
};

/** A click's target inside the element with the attribute `name` of the value `value`. */
export const clickOn = (name: string, value: string) => {
  const camel = name.replace(/-(.)/g, (_, c: string) => c.toUpperCase());
  const target = { closest: (selector: string) => (selector === `[data-${name}]` || selector === `[data-${name}=${value}]` ? { dataset: { [camel]: value } } : null) };
  return { target };
};

export type Drawn = { dpi: number; box: "media" | "trim"; pdf: string; dir: string; firstPages?: number };
type Args = { project: string; output: PagePreviewOutput; name: string; args: string[]; path: string; paths: string[]; event: string; handler: number; payload: unknown };
type Paper = { media: [number, number]; trim: [number, number] };

const A5: [number, number] = [148 / 25.4, 210 / 25.4];
export const wait = (ms: number) => new Promise((next) => setTimeout(next, ms));
/** Longer than the wait before a redraw (300 ms) and the drawing after it. */
export const settled = () => wait(420);

export const startViews = async () => {
  const drawn: Drawn[] = [];
  const tempDirs: string[] = [];
  /** The paper of each PDF in inches, one for each page; A5 when not written. */
  const papers = new Map<string, Paper[]>();
  const directories = new Map<string, Drawn>();
  const observers: { seen: Set<unknown>; changed: () => void }[] = [];
  const media = new Set<() => void>();
  const callbacks = new Map<number, (e: unknown) => void>();
  const listeners = new Map<string, number[]>();
  const state = {
    label: "main", held: null as Promise<void> | null,
    firstError: false, fullError: false, fullHeld: null as Promise<void> | null, tempDirs, reads: [] as string[],
    /** Golem's answer, when a test gives its own; null for a run that was stopped. */
    golem: null as (() => Promise<{ code: number; stdout: string; stderr: string } | null>) | null,
    /** What the reading of the images waits for. */
    images: null as Promise<void> | null,
    finishing: null as { path: string; text: string } | null, sizes: true,
    /** shem's answer to the drawing of a cover, when a test gives its own (docs/adr/0367). */
    cover: null as { code: number; stdout: string; stderr: string } | null, sent: [] as { event: string; payload: unknown }[],
  };
  const sizesOf = (dir: string): [number, number][] => {
    const { pdf, dpi, box } = directories.get(dir)!;
    return (papers.get(pdf) ?? [{ media: A5, trim: A5 }]).map((paper) => paper[box].map((inches) => Math.ceil(inches * dpi - 1e-9)) as [number, number]);
  };
  const sizeOf = (path: string) => sizesOf(path.slice(0, path.lastIndexOf("/")))[Number(/page-(\d+)/.exec(path)?.[1] ?? 1) - 1];
  const commands: Record<string, (a: Args) => unknown> = {
    tool: async ({ name, args }) => {
      if (name !== "shem") return state.golem ? state.golem() : { code: 0, stdout: "", stderr: "[]" };
      const firstPages = args.includes("--pages") ? Number(args[args.indexOf("--pages") + 1].split("-")[1]) : undefined;
      const at: Drawn = { dpi: Number(args[args.indexOf("--dpi") + 1]), box: args.includes("trim") ? "trim" : "media", pdf: args.at(-2)!, dir: args.at(-1)!.replace(/\/[^/]*\.png$/, ""), firstPages };
      drawn.push(at);
      if (state.cover && args[0] === "cover-preview") return state.cover;
      await state.held;
      if (!firstPages) await state.fullHeld;
      if (firstPages ? state.firstError || (papers.get(at.pdf)?.length ?? 1) < firstPages : state.fullError) return { code: 1, stdout: "", stderr: "render failed" };
      directories.set(at.dir, at);
      return { code: 0, stdout: "", stderr: "" };
    },
    build_page_preview: async ({ project, output }) => {
      const out = state.golem ? await state.golem() : { code: 0, stdout: "", stderr: "[]" };
      return out && { ...(out as object), dir: previewDir(project, output), files: [] };
    },
    page_preview_dir: ({ project, output }) => previewDir(project, output),
    tool_info: () => ({ version: "golem test" }),
    read_text: ({ path }) => { if (path === state.finishing?.path) return state.finishing.text; if (path.endsWith("finishing.json") || path.endsWith("map.json") || path.endsWith("pages.json")) throw new Error("not found"); return ""; },
    manifest_settings: () => ({ chapters: ["a.gm"], pdfOutputs: [] }),
    config_load: () => "{}",
    list_tree: () => [],
    exists: () => true,
    // nothing is stopped in these tests (docs/adr/0353)
    new_stop: () => 1,
    tool_stoppable: (a) => commands.tool(a),
    stop_tool: () => {},
    temp_dir: (a) => { tempDirs.push(a.name); directories.delete("/t/" + a.name); return "/t/" + a.name; },
    list_dir: ({ path }) => (directories.has(path) ? sizesOf(path).slice(0, directories.get(path)?.firstPages).map((_, i) => `${path}/page-${i + 1}.png`) : [`${path}/book.pdf`]),
    png_sizes: ({ paths }) => { if (!state.sizes) return paths.map(() => null); return paths.map(sizeOf); },
    read_bytes: async ({ path }) => {
      state.reads.push(path);
      if (path.endsWith(".png")) await state.images;
      const bytes = new ArrayBuffer(24);
      if (path.endsWith(".png")) sizeOf(path).forEach((n, i) => new DataView(bytes).setUint32(16 + 4 * i, n));
      return bytes;
    },
    "plugin:event|listen": ({ event, handler }) => { listeners.set(event, [...(listeners.get(event) ?? []), handler]); return handler; },
    "plugin:event|emit": ({ event, payload }) => {
      // as between windows, the payload arrives later and as a copy
      const copy = JSON.stringify(payload);
      state.sent.push({ event, payload: JSON.parse(copy) });
      for (const id of listeners.get(event) ?? []) setTimeout(() => callbacks.get(id)?.({ event, id, payload: JSON.parse(copy) }));
    },
  };
  const stand = () => {
    const Observer = function (this: unknown, changed: () => void) {
      const one = { seen: new Set<unknown>(), changed };
      observers.push(one);
      return { observe: (el: unknown) => { one.seen.add(el); }, unobserve: (el: unknown) => { one.seen.delete(el); }, disconnect: () => one.seen.clear() };
    } as unknown as { new (changed: () => void): object };
    const Silent = function () { return { observe() {}, disconnect() {} }; } as unknown as { new (): object };
    const app = fakeNode();
    const stubs = {
      window: quietWindow(), HTMLButtonElement: function () {}, HTMLElement: function () {}, devicePixelRatio: 1, innerWidth: 1000,
      ResizeObserver: Observer, MutationObserver: Silent, IntersectionObserver: Silent,
      addEventListener() {}, removeEventListener() {},
      matchMedia: () => ({
        matches: false,
        addEventListener: (_: string, f: () => void) => { media.add(f); },
        removeEventListener: (_: string, f: () => void) => { media.delete(f); },
      }),
      localStorage: { getItem: () => null, setItem() {} },
      document: Object.assign(fakeNode(), {
        fonts: { ready: Promise.resolve() }, createElement: fakeNode, documentElement: fakeNode(), body: fakeNode(),
        getElementById: () => app, querySelector: () => null,
      }),
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
      __TAURI_INTERNALS__: {
        transformCallback: (f: (e: unknown) => void) => { callbacks.set(callbacks.size + 1, f); return callbacks.size; },
        metadata: { get currentWindow() { return { label: state.label }; }, get currentWebview() { return { label: state.label, windowLabel: state.label }; } },
        invoke: async (name: string, args: Args) => {
          if (commands[name]) return commands[name](args);
          if (name.startsWith("plugin:")) return 0;
          throw new Error(`no command ${name}`);
        },
      },
    };
    for (const [key, value] of Object.entries(stubs)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  };
  stand();
  const server: ViteDevServer = await createServer({
    configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false, watch: null }, appType: "custom", logLevel: "error",
  });

  let books = 0;
  return {
    drawn, papers, state,
    /** The answers of Rust, by the command's name; a test may put its own. */
    commands,
    close: () => server.close(),
    load: (path: string) => server.ssrLoadModule(path),
    /** Gives an element a width and tells its observers. */
    resize: (el: FakeNode, width: number) => {
      el.clientWidth = width;
      observers.filter((one) => one.seen.has(el)).forEach((one) => one.changed());
    },
    /** Moves the windows to a screen of another ratio. */
    screen: (ratio: number) => {
      (globalThis as { devicePixelRatio: number }).devicePixelRatio = ratio;
      [...media].forEach((f) => f());
    },
    /** The page preview tab of a new A5 book, `width` wide, once it is drawn. */
    openBook: async (width: number, options: { dpi?: number; paper?: Paper[]; style?: string; /** put over what the preview is given */ ctx?: object; /** the file opened, a.gm when absent */ first?: string; /** what is remembered of the window */ kept?: Record<string, unknown> } = {}) => {
      const project = `/book${++books}`;
      if (options.paper) papers.set(`${previewDir(project, { kind: "pdf", sourceMap: true })}/book.pdf`, options.paper);
      const body = Object.assign(fakeNode(), { clientWidth: width });
      const head = fakeNode();
      (globalThis as unknown as { document: { querySelector: (s: string) => unknown } }).document.querySelector =
        (selector) => (selector === ".preview-tab .pbody" ? body : null);
      const doc = { path: `${project}/${options.first ?? "a.gm"}`, project, kind: (options.first ?? "a.gm").split(".").at(-1)!, workspace: "/", text: "", saved: "" };
      const sheet = { id: 1, open: [doc], focus: 0, plot: null };
      const preview = { id: 2, open: [], focus: 0, plot: null, preview: true };
      const s = { open: [doc], focus: 0, pane: 0, followed: 1, workspace: "/", previewMode: "pages", composeMode: "final", vertical: {}, panes: [{ active: 0, tabs: [sheet] }, { active: 0, tabs: [preview] }] };
      type Mode = { type: string; mode: string };
      const heard = new Set<(now: typeof s, prev: typeof s, action: Mode) => void>();
      const base: Record<string | symbol, unknown> = {
        config: { dpi: options.dpi ?? 0, golemPath: "" }, view: {}, kindViews: {}, settings: [], commands: [], status: [], statusActions: {}, titles: new Map(),
        // the mode is the only thing these tests dispatch; as in the app, what follows from it is up to the subscribers
        store: {
          get: () => s, subscribe: (f: (now: typeof s, prev: typeof s, action: Mode) => void) => { heard.add(f); },
          dispatch: (action: Mode) => {
            if (action.type !== "composeMode" || action.mode === s.composeMode) return;
            const prev = { ...s };
            s.composeMode = action.mode;
            heard.forEach((f) => f(s, prev, action));
          },
        },
        toast() {}, notify() {}, ...options.ctx,
        refresh: (what: string[] = ["previewTab"]) => {
          if (what.includes("previewTab")) (base.view as { previewTab: (...a: unknown[]) => void }).previewTab(head, body, ctx);
        },
      };
      const ctx = new Proxy(base, {
        get: (t, k) => (k in t || typeof k === "symbol" || !/^editor|Extensions$|Views$|Menu/.test(k) ? t[k] : (t[k] = [])),
      }) as Record<string, unknown> & { refresh: (what?: string[]) => void; config: { dpi: number } };
      const { mountPreview } = await server.ssrLoadModule("/app/preview/mount.ts");
      const { setUiState } = await server.ssrLoadModule("/app/uistate.ts");
      const kept = new Map<string, unknown>(Object.entries(options.kept ?? {}));
      setUiState({ get: (key: string, none: unknown) => kept.get(key) ?? none, set: (key: string, value: unknown) => kept.set(key, value) });
      // one main window at a time answers the windows
      listeners.delete("aleph:pages-want");
      listeners.delete("aleph:plain-want");
      mountPreview(ctx);
      const style = commands.read_text;
      commands.read_text = (a) => (a.path === `${project}/style.toml` ? options.style ?? '[page]\nsize = "A5"\n' : style(a));
      drawn.length = 0;
      ctx.refresh();
      await settled();
      /** Another change of the store, as the app would tell it: `next` is put over the state. */
      const tell = (action: object, next: object = {}) => {
        const prev = { ...s, panes: structuredClone(s.panes) };
        Object.assign(s, next);
        heard.forEach((f) => f(s, prev, action as Mode));
        ctx.refresh();
      };
      return { project, body, head, ctx, kept, tell, click: (name: string, value: string) => head.onclick!(clickOn(name, value)), pages: () => body.querySelector(".pview.pages") };
    },
    /** The pages or the text window of a project, once it has asked for its pages. */
    openWindow: async (project: string, width: number, view: "pages" | "plain" = "pages") => {
      const label = `${view}-${project.slice(1)}`;
      const app = fakeNode();
      const body = Object.assign(app.querySelector(".pbody")!, { clientWidth: width });
      (globalThis as unknown as { document: { getElementById: () => unknown } }).document.getElementById = () => app;
      state.label = label;
      const { startPreviewWindow } = await server.ssrLoadModule("/app/preview/window.ts");
      await startPreviewWindow(view, project, "/");
      state.label = "main";
      await settled();
      return { label, body, head: app.querySelector(".phead")!, pages: () => body.querySelector(".pview.pages") };
    },
  };
};
export type Views = Awaited<ReturnType<typeof startViews>>;
