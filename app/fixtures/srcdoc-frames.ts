// Checks ADR 0208 I10 in WebKit: under a CSP with frame-src 'none', the three srcdoc
// frames (a plugin, golem's error, a diff) are still drawn, while a blob: frame is refused.
// Run with scripts/check-diff-hover-webkit.sh app/fixtures/srcdoc-frames.html; the result
// goes to the report handler and to #result.
import type { EpubAction, EpubSnapshot } from "../api.ts";
import { mountEpubReader } from "../preview/epub.ts";
import { diffFrameHtml, mountDiffFrame } from "../difftab/frame.ts";
import { spawnPlugin } from "../plugins/sandbox.ts";
import { errorFrameHtml, mountIsolatedError } from "../preview/error-frame.ts";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
const within = <T>(ms: number, what: string, p: Promise<T>) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${what}: timed out`)), ms))]);
const loaded = (frame: HTMLIFrameElement) => new Promise<void>((resolve) => frame.addEventListener("load", () => resolve(), { once: true }));
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Every frame-src refusal the page reports. */
const refused: string[] = [];
document.addEventListener("securitypolicyviolation", (e) => {
  if ((e.effectiveDirective || e.violatedDirective).startsWith("frame-src")) refused.push(e.blockedURI || "(none)");
});

const checks: string[] = [];
const run = async (name: string, test: () => Promise<void>) => {
  await test();
  checks.push(name);
};

const main = async () => {
  await run("frame-src 'none' is in force: a blob: frame is refused", async () => {
    const frame = document.createElement("iframe");
    frame.src = URL.createObjectURL(new Blob(["<p>blob</p>"], { type: "text/html" }));
    document.body.append(frame);
    await pause(500);
    check(refused.some((u) => u.startsWith("blob")), `refusals ${JSON.stringify(refused)}`);
    frame.remove();
  });
  const before = refused.length;

  await run("ADR 0208 I10: a plugin's frame starts and its plugin runs", async () => {
    const got: unknown[] = [];
    let ready: () => void;
    const isReady = new Promise<void>((resolve) => (ready = resolve));
    const source = `export const activate = (api) => { api.toast("drawn"); };`;
    const plugin = await spawnPlugin(source, (message) => {
      got.push(message);
      if ((message as { type?: string })?.type === "ready") ready();
    });
    await within(5000, `plugin ${JSON.stringify(got)}`, isReady);
    check(got.some((m) => (m as { type?: string; text?: string }).type === "toast" && (m as { text?: string }).text === "drawn"), "the plugin's toast");
    plugin.close();
  });

  await run("ADR 0376 I1: a plugin that exports nothing fails in its frame with a code", async () => {
    let failed: (error: unknown) => void;
    const reason = new Promise<unknown>((resolve) => (failed = resolve));
    const plugin = await spawnPlugin("export const other = 1;", (message) => {
      if ((message as { type?: string })?.type === "failed") failed((message as { error?: string }).error);
    });
    const said = await within(5000, "failed plugin", reason);
    plugin.close();
    check(said === "error[A08055]: activate を書き出していません", String(said));
  });

  await run("ADR 0208 I10: golem's error frame loads", async () => {
    const pane = document.querySelector<HTMLElement>("#error")!;
    const close = mountIsolatedError(pane, "組めませんでした", "golem の誤り");
    const frame = pane.querySelector("iframe")!;
    await within(5000, "error frame", loaded(frame));
    close();
  });

  await run("ADR 0208 I10: the diff frame loads", async () => {
    const body = document.querySelector<HTMLElement>("#diff")!;
    const close = mountDiffFrame(body, `<div class="dline">差分</div>`, () => {});
    const frame = body.querySelector("iframe")!;
    await within(5000, "diff frame", loaded(frame));
    close();
  });

  await run("ADR 0208 I10: the error and diff documents draw in srcdoc frames whose content can be read", async () => {
    const twins = document.querySelector<HTMLElement>("#twins")!;
    const error = document.createElement("iframe");
    error.setAttribute("sandbox", "allow-same-origin");
    error.srcdoc = errorFrameHtml("組めませんでした", "golem の誤り");
    const diff = document.createElement("iframe");
    diff.setAttribute("sandbox", "allow-scripts allow-same-origin");
    diff.srcdoc = diffFrameHtml(`<div class="dline">差分</div>`);
    const done = Promise.all([loaded(error), loaded(diff)]);
    twins.append(error, diff);
    await within(5000, "twin frames", done);
    check(error.contentDocument?.querySelector("p")?.textContent === "golem の誤り", "the error text is drawn");
    check(diff.contentDocument?.querySelector(".dline")?.textContent === "差分", "the diff is drawn");
    // The diff's script runs: given the port, it forwards a key.
    const channel = new MessageChannel();
    const key = new Promise<unknown>((resolve) => (channel.port1.onmessage = ({ data }) => resolve(data)));
    diff.contentWindow!.postMessage({ type: "init" }, "*", [channel.port2]);
    await pause(100);
    diff.contentDocument!.body.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", bubbles: true }));
    const data = await within(5000, "diff script", key);
    check((data as { type?: string; key?: string }).type === "app-key" && (data as { key?: string }).key === "j", `diff script ${JSON.stringify(data)}`);
  });

  await run("ADR 0249 I2: an EPUB chapter displays in a script-disabled srcdoc", async () => {
    const host = document.createElement("section");
    document.body.append(host);
    const actions: EpubAction[] = [];
    const closed: string[] = [];
    let shown = "";
    const sha256 = "a".repeat(64);
    const snapshot: EpubSnapshot = {
      session: "reader", sha256,
      chapterIndex: 0, chapterCount: 2, canBack: false,
      vertical: false, fontSize: 18, elementId: null, diagnostics: [],
      contents: [{ label: "目次", index: null, children: [{ label: "注を読む", index: 0, children: [] }] }],
      chapterHtml: "<!doctype html><main><a href='#' data-megillah-href='notes.xhtml#note'>注</a><script>document.documentElement.dataset.ran='yes'</script></main>",
    };
    const frameReady = () => within(6000, "reader frame", new Promise<HTMLIFrameElement>((resolve) => {
      const timer = setInterval(() => {
        const frame = host.querySelector("iframe");
        if (frame?.contentDocument?.querySelector("main")) {
          clearInterval(timer);
          resolve(frame);
        }
      }, 30);
    }));
    const reader = mountEpubReader(host, () => "sample.epub", {
      open: async () => snapshot,
      update: async (session, action) => {
        check(session === snapshot.session, "updates use the opened session");
        actions.push(action);
        return { ...snapshot, chapterIndex: 1, canBack: true, elementId: "note", chapterHtml: "<!doctype html><main id='note'>参照先</main>" };
      },
      close: async (session) => { closed.push(session); },
    }, (_path, hash) => { shown = hash; });
    const first = await frameReady();
    check(first.getAttribute("sandbox") === "allow-same-origin", "the display frame has no script permission");
    check(first.contentDocument!.querySelector("main")?.textContent?.startsWith("注"), "the chapter rendered");
    check(!first.contentDocument!.documentElement.dataset.ran, "the book's script did not run");
    first.contentDocument!.querySelector("a")!.click();
    check(!actions.length, "a synthetic click cannot invoke a command");

    host.querySelector<HTMLButtonElement>("nav button")!.click();
    await pause(150);
    const second = await frameReady();
    check(second !== first && second.contentDocument!.querySelector("main")?.id === "note", "the selected note replaced the first chapter");
    check(actions.at(-1)?.kind === "contents", "a trusted host control uses an indexed TOC action");
    check(shown === sha256, "the shown EPUB retains its source hash");
    reader.destroy();
    check(closed.length === 1 && closed[0] === snapshot.session, "closing the view releases its EPUB session");
    host.remove();
  });

  await run("ADR 0208 I10: no srcdoc frame was refused by frame-src", async () => {
    await pause(200);
    check(refused.length === before, `refusals ${JSON.stringify(refused.slice(before))}`);
  });
};

const report = (result: Record<string, unknown>) => {
  document.querySelector("#result")!.textContent = JSON.stringify(result, null, 1);
  (window as unknown as { webkit?: { messageHandlers: { report: { postMessage: (m: string) => void } } } }).webkit?.messageHandlers.report.postMessage(JSON.stringify(result));
};
main().then(() => report({ ok: true, checks }), (error) => report({ ok: false, checks, error: String(error) }));
