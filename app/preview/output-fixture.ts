// What the tests of the output preview share (docs/adr/0343): the modules read with Vite, stand-ins
// for the preview's elements, and the commands, whose answers the test gives in the order it wants.
import { createServer } from "vite";
import { markRegion, quietWindow } from "../waiting-fixture.ts";

type Handler = ((e: { target: unknown }) => void) | null;

export type FakeElement = {
  innerHTML: string;
  textContent: string;
  className: string;
  hidden: boolean;
  dataset: Record<string, string>;
  children: FakeElement[];
  onclick: Handler;
  onchange: Handler;
  querySelector: (selector: string) => FakeElement | null;
  querySelectorAll: (selector: string) => FakeElement[];
  /** What is seen of its mark, or of the mark over it (docs/adr/0354). */
  mark: () => string | null;
};

const camel = (name: string) => name.replace(/-(.)/g, (_, c: string) => c.toUpperCase());

/** An element whose parts are found by the class or the attribute written in its HTML. */
export const fakeElement = (): FakeElement => {
  let html = "";
  let parts = new Map<string, FakeElement>();
  const region = markRegion();
  let over: FakeElement | null = null;
  const node = {
    mark: (): string | null => (over ? over.mark() : region.seen()),
    after(added: FakeElement) { over = added; },
    setAttribute() {},
    remove() {},
    textContent: "",
    className: "",
    hidden: false,
    children: [] as FakeElement[],
    dataset: {} as Record<string, string>,
    style: {},
    onclick: null as Handler,
    onchange: null as Handler,
    classList: {
      add() {},
      remove() {},
      toggle(name: string, on: boolean) {
        const rest = node.className.split(" ").filter((c) => c && c !== name);
        node.className = [...rest, ...(on ? [name] : [])].join(" ");
      },
    },
    addEventListener() {},
    getContext: () => null,
    getAttribute: () => null,
    removeAttribute() {},
    /** The images in the HTML and in the children, or the parts with a `data-` attribute, one for each value. */
    querySelectorAll(selector: string): FakeElement[] {
      const name = selector === "img" ? "data-src" : selector.slice(1, -1);
      const own = [...html.matchAll(new RegExp(`${name}="([^"]*)"`, "g"))].map(([found, value]) => {
        const part = parts.get(found) ?? fakeElement();
        part.dataset[camel(name.slice("data-".length))] = value;
        parts.set(found, part);
        return part;
      });
      return [...own, ...node.children.flatMap((child) => child.querySelectorAll(selector))];
    },
    append(...nodes: FakeElement[]) {
      node.children.push(...nodes);
    },
    replaceChildren(...nodes: FakeElement[]) {
      html = "";
      node.children = nodes;
    },
    get childNodes() {
      return node.children;
    },
    get innerHTML() {
      return html;
    },
    set innerHTML(value: string) {
      html = value;
      region.innerHTML = value;
      parts = new Map();
      node.children = [];
    },
    querySelector(selector: string): FakeElement | null {
      if (selector === "[data-wait-seconds]") return region.querySelector(selector) as unknown as FakeElement;
      if (!html.includes(selector.replace(/^[.[]|\]$/g, ""))) return null;
      const part = parts.get(selector) ?? fakeElement();
      parts.set(selector, part);
      return part;
    },
  };
  return node;
};

/** A click on the element that has the attribute `data-<name>` with this value. */
export const clickOn = (name: string, value = "") => {
  const key = camel(name);
  return { target: { closest: (selector: string) => (selector === `[data-${name}]` ? { dataset: { [key]: value } } : null) } };
};

/** The choice of a format in the head's menu. */
export const chooseFormat = (value: string) => ({
  target: Object.assign(new EventTarget(), { dataset: { pubFormat: "" }, value }),
});

/** Lets every promise that has its answer go on. */
export const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((next) => setImmediate(next));
};

type Args = Record<string, string>;
type Waiting = { name: string; of: string; ok: (value: unknown) => void; no: (reason: unknown) => void };

const TARGETS = ["pdf", "pdf-screen", "epub", "markdown"].map((name) => ({ name }));
const OK = { code: 0, stdout: "", stderr: "" };

/**
 * `build` (of a project), `pages` (shem, of a project), `read` (of a path) and, for the projects in
 * `slowTargets`, `targets` wait for `answer` or `refuse`, as does `image` (of a path in an output).
 * The other commands answer at once. `texts` has the text of a path; its Markdown is `![](path)` or one text.
 */
export const outputFixture = async () => {
  let waiting: Waiting[] = [];
  const slowTargets = new Set<string>();
  const texts = new Map<string, string>();
  const wait = (name: string, of: string) => new Promise((ok, no) => waiting.push({ name, of, ok, no }));
  const list = { ...OK, stdout: JSON.stringify({ version: 1, targets: TARGETS }) };
  const commands: Record<string, (a: Args) => unknown> = {
    tool: (a) => (a.name === "shem" ? wait("pages", a.cwd) : slowTargets.has(a.cwd) ? wait("targets", a.cwd) : list),
    tool_info: () => ({ version: "golem test" }),
    build_output_preview: (a) => wait("build", a.project),
    output_artifact_digest: () => ({ sha256: "aa", resources: [] }),
    pdf_inspect: () => ({ declaredStandards: [] }),
    temp_dir: () => "/pages",
    list_dir: () => ["/pages/1.png"],
    read_bytes: (a) => (a.path.startsWith("/cache/") ? wait("image", a.path) : new ArrayBuffer(4)),
    read_text: (a) => wait("read", a.path),
    parse_markdown: ({ text }) => {
      const src = /^!\[\]\((.*)\)$/.exec(text)?.[1];
      return [{ t: "para", lines: [{ c: [src ? { t: "image", src, alt: "" } : { t: "text", v: text }], hard: false }] }];
    },
  };
  const stubs = {
    window: quietWindow(),
    document: { createElement: fakeElement, addEventListener() {}, querySelector: () => null, body: fakeElement(), fonts: { ready: Promise.resolve() } },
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
  for (const [key, value] of Object.entries(stubs)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const server = await createServer({
    configFile: false,
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, watch: null },
    appType: "custom",
    logLevel: "error",
  });
  /** The oldest call that waits. */
  const take = (name: string, of: string): Waiting => {
    const found = waiting.find((w) => w.name === name && w.of === of);
    if (!found) throw new Error(`${name} of ${of} is not waiting`);
    waiting = waiting.filter((w) => w !== found);
    return found;
  };
  const answers: Record<string, (of: string) => unknown> = {
    targets: () => list,
    build: (project) => ({ ...OK, dir: `/cache${project}`, files: ["book.pdf", "book.md"] }),
    pages: () => OK,
    read: (path) => texts.get(path) ?? `text of ${path}`,
    image: () => new ArrayBuffer(4),
  };
  return {
    load: (path: string) => server.ssrLoadModule(path),
    slowTargets,
    texts,
    waits: (name: string, of: string) => waiting.filter((w) => w.name === name && w.of === of).length,
    answer: async (name: string, of: string) => {
      take(name, of).ok(answers[name](of));
      await settle();
    },
    refuse: async (name: string, of: string, reason: string) => {
      take(name, of).no(reason);
      await settle();
    },
    close: async () => {
      await server.close();
      for (const [key, descriptor] of before) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    },
  };
};
