// What the tests of the output preview share (docs/adr/0343): the modules read with Vite, stand-ins
// for the preview's elements, and the commands, whose answers the test gives in the order it wants.
import { createServer } from "vite";

type Handler = ((e: { target: unknown }) => void) | null;

export type FakeElement = {
  innerHTML: string;
  textContent: string;
  children: FakeElement[];
  onclick: Handler;
  onchange: Handler;
  querySelector: (selector: string) => FakeElement | null;
};

/** An element whose parts are found by the class or the attribute written in its HTML. */
export const fakeElement = (): FakeElement => {
  let html = "";
  let parts = new Map<string, FakeElement>();
  const node = {
    textContent: "",
    className: "",
    children: [] as FakeElement[],
    dataset: {},
    style: {},
    onclick: null as Handler,
    onchange: null as Handler,
    classList: { add() {}, remove() {} },
    addEventListener() {},
    getContext: () => null,
    querySelectorAll: () => [],
    append(...nodes: FakeElement[]) {
      node.children.push(...nodes);
    },
    get innerHTML() {
      return html;
    },
    set innerHTML(value: string) {
      html = value;
      parts = new Map();
      node.children = [];
    },
    querySelector(selector: string): FakeElement | null {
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
  const key = name.replace(/-(.)/g, (_, c: string) => c.toUpperCase());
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
 * `slowTargets`, `targets` wait for `answer` or `refuse`. The other commands answer at once.
 */
export const outputFixture = async () => {
  let waiting: Waiting[] = [];
  const slowTargets = new Set<string>();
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
    read_bytes: () => new ArrayBuffer(4),
    read_text: (a) => wait("read", a.path),
  };
  const stubs = {
    window: globalThis,
    document: { createElement: fakeElement, addEventListener() {}, querySelector: () => null, body: fakeElement() },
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
    read: (path) => `text of ${path}`,
  };
  return {
    load: (path: string) => server.ssrLoadModule(path),
    slowTargets,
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
