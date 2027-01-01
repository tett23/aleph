import { esc } from "./esc.ts";
import { mountSelectMenus, selectMenuHtml, type SelectTriggerElement } from "./ui/select-menu.ts";
import { changePage, imageExtent, imagesUncompared, initialView, matches, pageVerdict, regionPosition, type Comparison, type Filter, type Image, type Page, type Verdict, type View } from "./visual-regression.ts";
import "./visual-regression.css";

const labels: Record<Verdict, string> = {
  unchanged: "同じ", changed: "変更", added: "追加", removed: "削除", uncompared: "未比較",
};
const missing = "記録なし";
const display = (value: string | null) => value ?? missing;
const dpi = (value: number | null) => value === null ? missing : `${value} dpi`;
const tally = (pages: readonly Page[]) =>
  (["changed", "added", "removed", "uncompared"] as const)
    .map(verdict => `${labels[verdict]} ${pages.filter(page => matches(page, verdict)).length}`).join("　");

const markup = (result: Comparison) => {
  const { condition } = result;
  const source = result.source === "report" ? "CI レポートの記録" : "PDF の比較条件";
  return `<div class="visual-info">
    <p>${esc(tally(result.pages))}${result.reportedPageCount === null ? "" : `　CI の報告 ${result.reportedPageCount} ページ`}</p>
    <p>${source}　shem ${esc(display(condition.shemVersion))} · ページ範囲 ${esc(display(condition.pageBox))} · 判定 ${dpi(condition.comparisonDpi)} · 確認画像 ${dpi(condition.dpi)} · 色 ${esc(display(condition.color))}</p>
    <details><summary>入力 PDF の SHA-256</summary>
      <dl><dt>基準　${esc(result.beforeName)}</dt><dd><code>${esc(display(result.beforeHash))}</code></dd>
      <dt>比較先　${esc(result.afterName)}</dt><dd><code>${esc(display(result.afterHash))}</code></dd></dl></details>
    ${result.note ? `<p class="muted">${esc(result.note)}</p>` : ""}
  </div>
  <div class="visual-controls">
    <label>ページ ${selectMenuHtml({
      ariaLabel: "ページの絞り込み",
      attrs: "data-filter",
      options: [
        { value: "all", label: "すべて" },
        ...Object.entries(labels).map(([value, label]) => ({ value, label })),
      ],
    })}</label>
    <label>表示 ${selectMenuHtml({
      ariaLabel: "表示方法",
      attrs: "data-mode",
      options: [
        { value: "side", label: "左右比較" },
        { value: "overlay", label: "重ね合わせ" },
        { value: "diff", label: "差分だけ" },
      ],
    })}</label>
    <label>倍率 <input type="range" min="25" max="400" step="5" value="100" data-zoom> <output data-scale>100%</output></label>
    <label data-opacity-control hidden>上の画像の不透明度 <input type="range" min="0" max="100" value="50" data-opacity></label>
    <label data-highlight-control hidden><input type="checkbox" data-highlight> 差分を強調</label>
    <button type="button" class="btn" data-swap title="S">左右を入れ替え</button>
    <button type="button" class="btn" data-prev title="[">前の変更</button>
    <button type="button" class="btn" data-next title="]">次の変更</button>
    <button type="button" class="btn" data-region title="G">変更領域へ</button>
  </div>
  <div class="visual-content">
    <nav aria-label="比較したページ" class="visual-pages" data-pages></nav>
    <div class="visual-comparison"><p data-page-info role="status"></p><div class="visual-image-panes" data-panes></div></div>
  </div>`;
};

export const mountVisualComparison = (element: HTMLElement, result: Comparison, read: (path: string) => Promise<ArrayBuffer>) => {
  element.innerHTML = markup(result);
  mountSelectMenus(element);
  const query = <T extends HTMLElement>(selector: string) => element.querySelector<T>(selector)!;
  const pages = query("[data-pages]");
  const panes = query("[data-panes]");
  const toolbar = {
    previous: query<HTMLButtonElement>("[data-prev]"), next: query<HTMLButtonElement>("[data-next]"),
    region: query<HTMLButtonElement>("[data-region]"), page: query("[data-page-info]"),
    opacity: query("[data-opacity-control]"), highlight: query("[data-highlight-control]"),
  };
  let view = initialView(result);
  let disposed = false;
  const urls = new Map<string, Promise<string>>();
  const lifecycle = new AbortController();
  const { signal } = lifecycle;

  const paintImage = (image: Image, target: HTMLImageElement) => {
    let cached = urls.get(image.path);
    if (!cached) {
      cached = read(image.path).then(bytes => {
        if (disposed) return "";
        return URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
      });
      urls.set(image.path, cached);
    }
    void cached.then(url => {
      if (url && target.isConnected) target.src = url;
    }).catch(() => { if (target.isConnected) target.alt = "error[A15015]: 画像を読み込めませんでした。タブを開きなおしてください"; });
  };
  const observer = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting || !(target instanceof HTMLImageElement)) continue;
      observer.unobserve(target);
      const asset = thumbnails.get(target);
      if (asset) paintImage(asset, target);
    }
  }, { root: pages });
  const thumbnails = new WeakMap<HTMLImageElement, Image>();
  const drawList = () => {
    const was = document.activeElement as HTMLElement | null;
    observer.disconnect();
    const groups = new Map<string, { page: Page; index: number }[]>();
    result.pages.forEach((page, index) => {
      if (!matches(page, view.filter)) return;
      const group = groups.get(page.input) ?? [];
      group.push({ page, index });
      groups.set(page.input, group);
    });
    const fragment = document.createDocumentFragment();
    for (const [input, group] of groups) {
      const heading = document.createElement("h3");
      heading.textContent = input;
      const counts = document.createElement("p");
      counts.className = "visual-input-counts muted";
      counts.textContent = tally(result.pages.filter(page => page.input === input));
      fragment.append(heading, counts);
      for (const { page, index } of group) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "visual-page";
        button.dataset.page = String(index);
        button.textContent = `${page.page} · ${labels[pageVerdict(page)]}`;
        button.setAttribute("aria-current", String(view.index === index));
        const image = page.diff ?? page.after ?? page.before;
        if (image) {
          const thumbnail = document.createElement("img");
          thumbnail.alt = "";
          thumbnails.set(thumbnail, image);
          button.prepend(thumbnail);
        }
        fragment.append(button);
      }
    }
    pages.replaceChildren(fragment);
    if (!groups.size) pages.textContent = "該当するページはありません";
    for (const thumbnail of pages.querySelectorAll("img")) observer.observe(thumbnail);
    if (was?.dataset.page !== undefined) pages.querySelector<HTMLElement>(`[data-page="${view.index}"]`)?.focus({ preventScroll: true });
  };

  const previousOrNext = (direction: -1 | 1) => changePage(result, view.index, direction, view.filter);

  const scrolls = () => [...panes.querySelectorAll<HTMLElement>(".visual-scroll")];
  const at = (): [number, number] => {
    const [first] = scrolls();
    return first ? [first.scrollLeft / view.zoom, first.scrollTop / view.zoom] : [0, 0];
  };
  const sync = (x: number, y: number) => {
    for (const scroller of scrolls()) {
      if (scroller.scrollLeft !== x || scroller.scrollTop !== y) scroller.scrollTo(x, y);
    }
  };
  const panel = (label: string, page: Page, layers: (Image | null)[]) => {
    const panel = document.createElement("section");
    panel.className = "visual-image-panel";
    const title = document.createElement("h3");
    title.textContent = label;
    const scroller = document.createElement("div");
    scroller.className = "visual-scroll";
    scroller.tabIndex = 0;
    scroller.setAttribute("aria-label", label);
    scroller.onscroll = () => sync(scroller.scrollLeft, scroller.scrollTop);
    const canvas = document.createElement("div");
    canvas.className = "visual-sheet";
    const { width, height } = imageExtent(page, view.zoom);
    if (width && height) {
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }
    if (layers.some(layer => layer)) {
      layers.forEach((asset, index) => {
        if (!asset) return;
        const image = document.createElement("img");
        image.width = Math.ceil(asset.width * view.zoom);
        image.height = Math.ceil(asset.height * view.zoom);
        image.alt = label;
        if (view.mode === "overlay" && index === 1 && layers[0]) image.style.opacity = String(view.opacity);
        if (view.mode === "diff" && view.highlight) image.className = "visual-emphasis";
        canvas.append(image);
        paintImage(asset, image);
      });
    } else {
      canvas.textContent = "画像なし";
    }
    scroller.append(canvas);
    panel.append(title, scroller);
    return panel;
  };

  const drawPage = ([x, y]: [number, number] = at()) => {
    const page = result.pages[view.index];
    toolbar.opacity.hidden = view.mode !== "overlay";
    toolbar.highlight.hidden = view.mode !== "diff";
    toolbar.previous.disabled = previousOrNext(-1) === view.index;
    toolbar.next.disabled = previousOrNext(1) === view.index;
    toolbar.region.disabled = !page?.region;
    if (!page) {
      toolbar.page.textContent = "表示できるページがありません";
      panes.replaceChildren();
      return;
    }
    const parts = [`${page.input}　${page.page} ページ`];
    if (result.source === "report") {
      parts.push(`CI の判定 ${page.ciVerdict ? labels[page.ciVerdict] : missing}`);
      if (imagesUncompared(page)) parts.push("画像は未比較");
      if (page.afterHash) parts.push(`比較先の参照画像の SHA-256（PPM、72 dpi）${page.afterHash}`);
    } else parts.push(labels[page.verdict]);
    toolbar.page.textContent = parts.join("　");
    const [left, right] = view.swapped ? [page.after, page.before] : [page.before, page.after];
    const [leftName, rightName] = view.swapped ? [result.afterName, result.beforeName] : [result.beforeName, result.afterName];
    panes.classList.toggle("visual-paired", view.mode === "side");
    if (view.mode === "side") panes.replaceChildren(panel(leftName, page, [left]), panel(rightName, page, [right]));
    if (view.mode === "overlay") panes.replaceChildren(panel(`${leftName} ＋ ${rightName}`, page, [left, right]));
    if (view.mode === "diff") panes.replaceChildren(panel("基準から比較先への差分", page, [page.diff]));
    sync(x * view.zoom, y * view.zoom);
  };
  const update = (change: Partial<View>) => {
    const location = at();
    view = { ...view, ...change };
    drawPage(location);
  };
  const select = (index: number) => {
    view.index = index;
    for (const row of pages.querySelectorAll<HTMLButtonElement>("[data-page]")) row.setAttribute("aria-current", String(Number(row.dataset.page) === index));
    pages.querySelector<HTMLElement>(`[data-page="${index}"]`)?.scrollIntoView({ block: "nearest" });
    drawPage([0, 0]);
  };
  const jump = () => {
    const page = result.pages[view.index];
    const region = page && regionPosition(page, view.zoom);
    if (region) sync(...region);
  };
  const step = (direction: -1 | 1) => {
    const index = previousOrNext(direction);
    if (index !== view.index) select(index);
  };
  pages.onclick = event => {
    const button = (event.target as Element).closest<HTMLButtonElement>("[data-page]");
    if (button) select(Number(button.dataset.page));
  };
  const mode = query<SelectTriggerElement>("[data-mode]");
  mode.onchange = () => update({ mode: mode.value as View["mode"] });
  const filter = query<SelectTriggerElement>("[data-filter]");
  filter.onchange = () => {
    view.filter = filter.value as Filter;
    const page = result.pages[view.index];
    if (!page || !matches(page, view.filter)) view.index = result.pages.findIndex(page => matches(page, view.filter));
    drawList();
    drawPage([0, 0]);
  };
  const zoom = query<HTMLInputElement>("[data-zoom]");
  zoom.oninput = () => {
    query("[data-scale]").textContent = `${zoom.value}%`;
    update({ zoom: Number(zoom.value) / 100 });
  };
  const opacity = query<HTMLInputElement>("[data-opacity]");
  opacity.oninput = () => update({ opacity: Number(opacity.value) / 100 });
  const highlight = query<HTMLInputElement>("[data-highlight]");
  highlight.onchange = () => update({ highlight: highlight.checked });
  query("[data-swap]").onclick = () => update({ swapped: !view.swapped });
  toolbar.previous.onclick = () => step(-1);
  toolbar.next.onclick = () => step(1);
  toolbar.region.onclick = jump;
  element.addEventListener("keydown", event => {
    if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey || (event.target instanceof Element && event.target.closest("input,select"))) return;
    if (event.key === "[") step(-1);
    else if (event.key === "]") step(1);
    else if (event.key.toLowerCase() === "g") jump();
    else if (event.key.toLowerCase() === "s") update({ swapped: !view.swapped });
    else return;
    event.preventDefault();
    event.stopPropagation();
  }, { signal });
  drawList();
  drawPage();
  return () => {
    disposed = true;
    lifecycle.abort();
    observer.disconnect();
    for (const url of urls.values()) void url.then(value => { if (value) URL.revokeObjectURL(value); }).catch(() => {});
  };
};
