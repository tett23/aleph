import type { EpubAction, EpubContents, EpubSnapshot } from "../api.ts";
import { stubEditor } from "../editor/stub.ts";
import type { Editor } from "../editor/types.ts";
import { internalError, withCause } from "../messages.ts";

type EpubCommands = {
  open: (path: string) => Promise<EpubSnapshot>;
  update: (session: string, action: EpubAction) => Promise<EpubSnapshot>;
  close: (session: string) => Promise<void>;
};

export const epubLinkAction = (trusted: boolean, href: string | null): EpubAction | null => {
  if (!trusted || !href || /[\u0000-\u001f\u007f\\]/.test(href)) return null;
  const target = href.trim();
  return target && !/^(?:\/|[a-z][a-z\d+.-]*:)/i.test(target) ? { kind: "follow", href } : null;
};

const chapterFrame = (html: string, elementId: string | null, follow: (action: EpubAction) => void) => {
  const frame = document.createElement("iframe");
  if (!frame.sandbox?.supports("allow-same-origin")) throw new Error(internalError("error[A11008]: EPUB の本文を隔離する iframe を作れません"));
  // Same origin lets the parent handle links. The child cannot run JavaScript.
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.title = "EPUB の本文";
  frame.onload = () => {
    const doc = frame.contentDocument;
    if (!doc || doc.URL !== "about:srcdoc") return;
    doc.addEventListener("click", (event) => {
      const link = (event.target as Element | null)?.closest?.("a, area");
      if (!link) return;
      event.preventDefault();
      const action = epubLinkAction(event.isTrusted, link.getAttribute("data-megillah-href"));
      if (action) follow(action);
    });
    doc.addEventListener("auxclick", (event) => {
      if ((event.target as Element | null)?.closest?.("a, area")) event.preventDefault();
    });
    if (elementId !== null) doc.getElementById(elementId)?.scrollIntoView();
  };
  frame.srcdoc = html;
  return frame;
};

const button = (label: string, act: () => void) => {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn";
  b.textContent = label;
  b.onclick = act;
  return b;
};

const outline = (entries: EpubContents[], choose: (index: number) => void): HTMLOListElement => {
  const list = document.createElement("ol");
  for (const entry of entries) {
    const item = document.createElement("li");
    const index = entry.index;
    if (index === null) {
      const text = document.createElement("span");
      text.textContent = entry.label;
      item.append(text);
    } else {
      item.append(button(entry.label, () => choose(index)));
    }
    if (entry.children.length) item.append(outline(entry.children, choose));
    list.append(item);
  }
  return list;
};

/** A read-only shelf within the normal tab, with the same chapter document as Megillah. */
export const mountEpubReader = (
  el: HTMLElement,
  path: () => string,
  commands: EpubCommands,
  onShown: (path: string, sha256: string) => void,
): Editor => {
  let generation = 0;
  let current: EpubSnapshot | null = null;
  let updating = false;
  const pane = document.createElement("div");
  pane.className = "pbody file-preview epub-reader";
  const tools = document.createElement("div");
  tools.className = "epub-tools";
  const message = document.createElement("p");
  message.className = "epub-status";
  message.setAttribute("role", "status");
  const split = document.createElement("div");
  split.className = "epub-split";
  const toc = document.createElement("nav");
  toc.className = "epub-toc";
  toc.setAttribute("aria-label", "EPUB の目次");
  const content = document.createElement("div");
  content.className = "epub-content";
  const details = document.createElement("details");
  details.className = "epub-details";
  const summary = document.createElement("summary");
  summary.textContent = "EPUB の検査結果";
  const inspection = document.createElement("div");
  details.append(summary, inspection);
  split.append(toc, content);
  pane.append(tools, message, split, details);
  el.append(pane);

  const back = button("戻る", () => void update({ kind: "back" }));
  const previous = button("前の章", () => void update({ kind: "step", direction: -1 }));
  const next = button("次の章", () => void update({ kind: "step", direction: 1 }));
  const fontSize = document.createElement("input");
  fontSize.type = "number";
  fontSize.min = "10";
  fontSize.max = "48";
  fontSize.step = "1";
  fontSize.className = "field num";
  const fontLabel = document.createElement("label");
  fontLabel.append("文字サイズ ", fontSize);
  const vertical = document.createElement("input");
  vertical.type = "checkbox";
  const verticalLabel = document.createElement("label");
  verticalLabel.append(vertical, " 縦組み");
  const number = document.createElement("span");
  number.setAttribute("aria-live", "polite");
  const settings = () => {
    if (fontSize.validity.valid && Number.isInteger(fontSize.valueAsNumber)) {
      void update({ kind: "settings", fontSize: fontSize.valueAsNumber, vertical: vertical.checked });
    }
  };
  fontSize.onchange = settings;
  vertical.onchange = settings;
  tools.append(back, previous, next, number, fontLabel, verticalLabel);

  const controls = () => {
    const ready = current !== null && !updating;
    back.disabled = !ready || !current?.canBack;
    previous.disabled = !ready || (current?.chapterIndex ?? 0) === 0;
    next.disabled = !ready || current!.chapterIndex + 1 >= current!.chapterCount;
    fontSize.disabled = !ready;
    vertical.disabled = !ready;
    for (const item of toc.querySelectorAll("button")) item.disabled = !ready;
  };

  const display = (view: EpubSnapshot) => {
    const frame = chapterFrame(view.chapterHtml, view.elementId, (action) => {
      if (frame.isConnected && content.firstChild === frame) void update(action);
    });
    toc.replaceChildren(outline(view.contents, (index) => void update({ kind: "contents", index })));
    const hash = document.createElement("code");
    hash.textContent = view.sha256;
    const diagnostics = document.createElement("ul");
    for (const diagnostic of view.diagnostics) {
      const item = document.createElement("li");
      item.textContent = diagnostic;
      diagnostics.append(item);
    }
    inspection.replaceChildren("SHA-256 ", hash, diagnostics);
    number.textContent = [view.chapterIndex + 1, view.chapterCount].join(" / ");
    vertical.checked = view.vertical;
    fontSize.value = String(view.fontSize);
    message.textContent = "";
    content.replaceChildren(frame);
    details.hidden = false;
  };

  const close = (session: string) => void commands.close(session).catch(() => {});

  async function load() {
    const version = ++generation;
    if (current) close(current.session);
    current = null;
    updating = false;
    details.hidden = true;
    number.textContent = "";
    message.textContent = "EPUB を読み込んでいます…";
    content.replaceChildren();
    toc.replaceChildren();
    controls();

    const file = path();
    let loaded: EpubSnapshot | undefined;
    try {
      loaded = await commands.open(file);
      if (version === generation && file !== path()) {
        close(loaded.session);
        void load();
        return;
      }
      if (version !== generation) {
        close(loaded.session);
        return;
      }
      display(loaded);
      current = loaded;
      onShown(file, loaded.sha256);
    } catch (error) {
      if (loaded) close(loaded.session);
      if (version === generation) message.textContent = withCause("error[A11006]: EPUB を開けませんでした。括弧の中の理由を確かめてから、ファイルツリーでもう一度開いてください", error);
    } finally {
      if (version === generation) controls();
    }
  }

  async function update(action: EpubAction) {
    if (!current || updating) return;
    const version = generation;
    updating = true;
    controls();
    try {
      const next = await commands.update(current.session, action);
      if (version !== generation) return;
      display(next);
      current = next;
    } catch (error) {
      if (version === generation) {
        fontSize.value = String(current!.fontSize);
        vertical.checked = current!.vertical;
        message.textContent = withCause("error[A11007]: EPUB の表示を変えられませんでした。括弧の中の理由を確かめてから、もう一度操作してください", error);
      }
    } finally {
      if (version === generation) {
        updating = false;
        controls();
      }
    }
  }

  void load();
  return stubEditor(
    () => {
      generation++;
      if (current) close(current.session);
      current = null;
      pane.remove();
    },
    undefined,
    () => void load(),
  );
};
