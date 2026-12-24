import { api } from "../api.ts";
import { markdownHook, prepareMarkdown, preparePlain, previewPane } from "../preview/render.ts";
import type { PreviewTarget } from "../preview/update.ts";
import { startPreviewWindow } from "../preview/window.ts";
import { mountPreview, type PlainNotice } from "../preview/mount.ts";
import type { Ctx } from "../ctx.ts";
import { createStore } from "../store.ts";

const pane = document.querySelector<HTMLElement>(".pbody")!;
const result = document.querySelector<HTMLElement>("#result")!;
const paths = ["/w/one/chapter.gm", '/w/two"/chapter.gm', "/w/three/chapter.gm"];
const paragraphs = "<p>章を読み進めるための長い本文です。" + "章の本文。".repeat(70) + "</p>";
const sections = paths.map((path, i) => ({ path, title: "chapter", html: `<h1>第${i + 1}章</h1>${paragraphs.repeat(4)}` }));
const checks: { name: string; actual: number; expected: number }[] = [];
const expectPosition = (name: string, actual: number, expected: number) => {
  checks.push({ name, actual, expected });
  if (Math.abs(actual - expected) > 1) throw Error(name);
};

let generation = 0;
let failure: unknown;
const updates = previewPane(pane, (error) => { failure = error; });
const target = (focusPath: string, vertical: boolean): PreviewTarget =>
  ({ workspace: "/w", project: "/w", paths, mode: "plain", vertical, focusPath });
const render = (next: PreviewTarget) => updates.request(next, ++generation, () => preparePlain(pane, sections, next.vertical));
const expectStart = (name: string, index: number, vertical: boolean, frame = pane) => {
  const section = frame.querySelector(".plain-stack")!.children[index] as HTMLElement;
  if (section.dataset.previewPath !== paths[index]) throw Error("The section did not keep its full path");
  const content = section.getBoundingClientRect();
  const view = frame.getBoundingClientRect();
  if (vertical) expectPosition(name, content.right, view.left + frame.clientLeft + frame.clientWidth);
  else expectPosition(name, content.top, view.top + frame.clientTop);
};

const checkWindow = async () => {
  const image = document.createElement("canvas");
  image.width = image.height = 1;
  const png = await (await fetch(image.toDataURL())).arrayBuffer();
  const readPaths: string[] = [];
  api.readBytes = async (path) => {
    readPaths.push(path);
    return png;
  };
  const callbacks = new Map<number, (event: { payload: PlainNotice }) => void>();
  const listeners = new Map<string, number>();
  let sent: (notice: PlainNotice) => void = () => {};
  Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {
    metadata: { currentWindow: { label: "preview" }, currentWebview: { windowLabel: "preview", label: "preview" } },
    transformCallback: (handler: (event: { payload: PlainNotice }) => void) => {
      const id = callbacks.size + 1;
      callbacks.set(id, handler);
      return id;
    },
    invoke: async (command: string, args: { event: string; handler: number; payload: PlainNotice }) => {
      if (command === "config_load") return "{}";
      if (command === "plugin:window|get_all_windows") return ["tab-preview"];
      if (command === "plugin:event|emit" && args.event === "aleph:plain") sent(args.payload);
      if (command === "plugin:event|listen") {
        listeners.set(args.event, args.handler);
        return args.handler;
      }
    },
  } });
  await startPreviewWindow("plain", "/w", "/w");
  const frame = document.querySelector<HTMLElement>("#app .pbody")!;
  const receive = callbacks.get(listeners.get("aleph:plain")!)!;
  const notify = async (payload: PlainNotice) => {
    receive({ payload });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await document.fonts.ready;
  };
  await notify({ target: target(paths[1], true), generation: 1, sections });
  expectStart("ADR 0238 I1: separate window starts on the selected chapter", 1, true, frame);
  const laidOut = frame.firstElementChild;
  await notify({ target: target(paths[2], true), generation: 2, sections });
  await notify({ target: target(paths[0], true), generation: 1, sections });
  expectStart("ADR 0238 I3: separate window follows the latest chapter", 2, true, frame);
  if (frame.firstElementChild !== laidOut) throw Error("Focus alone replaced the rendered chapters");
  const note = "/w/notes.md";
  const markdown = { ...target(note, false), paths: [note] };
  await notify({ target: markdown, generation: 3 });
  const painted = new Promise<void>((resolve) => {
    const observer = new MutationObserver(() => {
      if (!frame.querySelector(".pview.md")) return;
      observer.disconnect();
      resolve();
    });
    observer.observe(frame, { childList: true });
  });
  await notify({ target: markdown, generation: 3, markdownHtml: '<p>Markdown</p><script>throw Error("unexpected")</script>' +
    '<img data-src="/w/open.png" alt="OK"><img data-src="/outside/secret.png" alt="Denied">' });
  await painted;
  const content = frame.querySelector<HTMLElement>(".pview.md");
  if (content?.dataset.previewPath !== note || content.querySelector("p")?.textContent !== "Markdown" || content.querySelector("script"))
    throw Error("Invalid Markdown window content");
  const loaded = content.querySelector("img");
  if (readPaths.join() !== "/w/open.png" || !loaded?.src.startsWith("blob:") || loaded.naturalWidth !== 1)
    throw Error("The separate window must read and decode only the image inside its workspace");
  expectPosition("ADR 0238 I1: Markdown in a separate window starts at the top", frame.scrollTop, 0);
  const store = createStore();
  mountPreview({ store, view: {}, kindViews: {}, settings: [], commands: [], editorPlugins: [] } as unknown as Ctx);
  const sendContent = () => new Promise<PlainNotice>((resolve) => {
    sent = (notice) => { if (notice.markdownHtml !== undefined) resolve(notice); };
  });
  const first = sendContent();
  store.dispatch({ type: "open", docs: [{
    kind: "md", path: note, workspace: "/w", project: null, text: "Saved text", saved: "Saved text",
    grid: { chars: 40, lines: 16, vertical: false },
  }] });
  const original = await first;
  const edited = sendContent();
  store.dispatch({ type: "edit", path: note, text: "Unsaved text" });
  const updated = await edited;
  if (original.target.focusPath !== note || !updated.markdownHtml?.includes("<h1>Unsaved text</h1>"))
    throw Error("The separate window did not receive the current Markdown buffer");
};

try {
  for (const vertical of [false, true]) {
    const direction = vertical ? "vertical" : "horizontal";
    await render(target(paths[1], vertical));
    expectStart(`ADR 0238 I1: ${direction} first display starts at the second same-name chapter`, 1, vertical);
    const next = target(paths[2], vertical);
    if (!updates.followDisplayed(next, ++generation)) throw Error("The chapters could not be reused");
    expectStart(`ADR 0238 I1: ${direction} following moves to the third chapter`, 2, vertical);
    if (vertical) pane.scrollLeft += 120;
    else pane.scrollTop -= 120;
    const position = vertical ? pane.scrollLeft : pane.scrollTop;
    await render(next);
    expectPosition(`ADR 0238 I2: ${direction} same chapter redraw preserves position`, vertical ? pane.scrollLeft : pane.scrollTop, position);
  }
  const path = "/w/notes.md";
  markdownHook.expand = async (src) => `<h1>${src}</h1>${paragraphs.repeat(4)}`;
  await updates.request({ ...target(path, false), paths: [path] }, ++generation,
    () => prepareMarkdown(pane, "Markdown", false, path));
  if (pane.querySelector<HTMLElement>(".pview.md")?.dataset.previewPath !== path) throw Error("Markdown did not mount");
  expectPosition("ADR 0238 I1: Markdown starts at the top", pane.scrollTop, 0);
  if (failure) throw failure;
  await checkWindow();
  result.textContent = JSON.stringify({ ok: true, checks });
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, error: String(error), checks });
} finally {
  updates.close();
  markdownHook.expand = null;
}
const probe = window as Window & { webkit?: { messageHandlers: { report: { postMessage(data: string): void } } } };
probe.webkit?.messageHandlers.report.postMessage(result.textContent);
