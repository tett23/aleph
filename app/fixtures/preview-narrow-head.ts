// Checks ADR 0283 I1, I2, I3 and I4 and ADR 0321 I1, I2 and I3 in WKWebView via scripts/check-diff-hover-webkit.sh.
import { mountSelectMenus } from "../ui/select-menu.ts";
import { bookControls, newBookSettings, type BookSettings } from "../preview/book.ts";
import { previewCopyButton } from "../preview/copy.ts";
import { zoomControls } from "../preview/render.ts";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const results: string[] = [];
const run = (name: string, test: () => void) => {
  test();
  results.push(name);
};

const frame = () => new Promise((resolve) => setTimeout(resolve, 30));

const textLineCount = (el: Element): number => {
  const range = document.createRange();
  range.selectNodeContents(el);
  const tops = new Set<number>();
  for (const r of range.getClientRects()) {
    if (r.width > 0 && r.height > 0) tops.add(Math.round(r.top));
  }
  return tops.size;
};

const overlaps = (a: DOMRect, b: DOMRect) =>
  a.width > 0.5 && b.width > 0.5 && a.height > 0.5 && b.height > 0.5 &&
  a.right > b.left + 0.5 && b.right > a.left + 0.5 &&
  a.bottom > b.top + 0.5 && b.bottom > a.top + 0.5;

const within = (inner: DOMRect, outer: DOMRect) =>
  inner.top >= outer.top - 0.5 &&
  inner.bottom <= outer.bottom + 0.5 &&
  inner.left >= outer.left - 0.5 &&
  inner.right <= outer.right + 0.5;

const checkHeadLayout = (head: HTMLElement, body: HTMLElement, label: string) => {
  const headRect = head.getBoundingClientRect();
  const bodyRect = body.getBoundingClientRect();
  check(headRect.bottom <= bodyRect.top + 0.5, `${label}: phead (${headRect.bottom}) overlaps pbody (${bodyRect.top})`);

  const children = [...head.children].filter((el): el is HTMLElement => el instanceof HTMLElement && !el.classList.contains("sp"));
  const rects = children.map((el) => ({ el, rect: el.getBoundingClientRect() })).filter((x) => x.rect.width > 0 && x.rect.height > 0);
  for (const { el, rect } of rects) {
    check(within(rect, headRect), `${label}: child ${el.className || el.tagName} overflows phead`);
  }
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      check(!overlaps(rects[i].rect, rects[j].rect), `${label}: ${rects[i].el.className || rects[i].el.tagName} overlaps ${rects[j].el.className || rects[j].el.tagName}`);
    }
  }
};

const checkNoWrap = (el: HTMLElement, label: string) => {
  const style = getComputedStyle(el);
  check(style.whiteSpace === "nowrap", `${label}: white-space is ${style.whiteSpace}, expected nowrap`);
  const lines = textLineCount(el);
  check(lines <= 1, `${label}: wrapped into ${lines} lines`);
  const rect = el.getBoundingClientRect();
  check(rect.height <= 32, `${label}: height ${rect.height}px exceeds single line`);
};

const stage = document.querySelector<HTMLElement>("#stage")!;

// The two-row head of the pages preview in the editor's right pane, as app/preview/mount.ts draws it (docs/adr/0321).
const stackedPagesRows = (book: BookSettings) => `<div class="phead-row phead-primary">
    <span class="seg"><span data-preview-mode="plain">本文</span><span data-preview-mode="pages" class="on">ページ</span></span>
    <small data-preview-status>更新できませんでした</small>
    <span class="sp"></span>
    <span class="iconbtn" data-act="build" title="組みなおす">⟳</span>
    <span class="iconbtn" data-win="pages" title="別のウィンドウに出す">↗</span>
  </div><div class="phead-row phead-secondary">${bookControls(book, "right", "", { allow3d: true })}<span class="sp"></span>${
    book.mode === "book3d" ? "" : zoomControls(1)
  }<button type="button" class="btn small" data-act="ink" aria-pressed="false" title="ポインタの下の版ごとのインキ量を出す"${
    book.mode === "book3d" ? " disabled" : ""
  }>インキ量</button><button type="button" class="btn small" data-act="proof" title="版と印刷条件を選んで確かめる">分版</button></div>`;

const stackedPagesBox = (width: number, book: BookSettings) => {
  const box = document.createElement("div");
  box.className = "case-box";
  box.style.width = `${width}px`;
  box.innerHTML = `<div class="editor-area"><div class="phead phead-stacked">${stackedPagesRows(book)}</div><div class="pbody"></div></div>`;
  return box;
};

const mountCases = () => {
  const book = newBookSettings();
  book.mode = "facing";
  book.gutter = true;
  book.gutterWidth = 18;

  // Case 1: 300px two-row page preview header in the editor's right pane
  const case1 = stackedPagesBox(300, book);

  // Case 2: 280px preview window header (pages), a flat head
  const case2 = document.createElement("div");
  case2.className = "case-box";
  case2.style.width = "280px";
  case2.innerHTML = `<div class="pwin"><div class="phead">
    <span>ページ</span>
    <small data-preview-status>更新できませんでした</small>
    <span class="sp"></span>
    ${bookControls(book, "right", "")}
    ${zoomControls(1)}
  </div><div class="pbody"></div></div>`;

  // Case 3: 300px two-row plain preview header with the sheet name and the copy button
  const case3 = document.createElement("div");
  case3.className = "case-box";
  case3.style.width = "300px";
  case3.innerHTML = `<div class="editor-area"><div class="phead phead-stacked"><div class="phead-row phead-primary">
    <span class="pname">とても長い第三章のタイトルで狭いペイン幅からはみ出すはずの名前</span>
    <small data-preview-status>更新できませんでした</small>
    <span class="sp"></span>
    ${previewCopyButton}
    <span class="iconbtn" data-win="plain" title="別のウィンドウに出す">↗</span>
  </div></div><div class="pbody"></div></div>`;

  // Case 4: 290px right sidebar style panel
  const case4 = document.createElement("div");
  case4.className = "case-box";
  case4.style.width = "290px";
  case4.innerHTML = `<div class="right-sidebar"><div class="rbody stylepanel"><div class="sec">
    <h5>文字サイズ・行送り・トラッキング</h5>
    <table class="style-keys">
      <tr><th></th><th>指定値</th><th>継承元</th><th>解決値</th><th></th></tr>
      <tr><td>文字サイズ</td><td><input data-key="font-size" value="10pt" placeholder="未指定"></td><td>body：9pt</td><td class="muted">Golem はこの値を返しません</td><td><span class="btn" data-reset-key="font-size">既定に戻す</span></td></tr>
    </table>
  </div></div></div>`;

  // Case 5: 1200px two-row page preview header
  const case5 = stackedPagesBox(1200, book);

  stage.replaceChildren(case1, case2, case3, case4, case5);
  mountSelectMenus(stage);
  return { case1, case2, case3, case4, case5 };
};

const rowsOf = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>(".phead-row")];

const rowHeights = (box: HTMLElement) => [
  box.querySelector<HTMLElement>(".phead")!.getBoundingClientRect().height,
  ...rowsOf(box).map((row) => row.getBoundingClientRect().height),
];

// The children of a row do not overlap, and each lies inside the row's height.
const checkRow = (row: HTMLElement, label: string) => {
  const rowRect = row.getBoundingClientRect();
  const rects = [...row.children]
    .filter((el): el is HTMLElement => el instanceof HTMLElement && !el.classList.contains("sp"))
    .map((el) => ({ el, rect: el.getBoundingClientRect() }))
    .filter((x) => x.rect.width > 0 && x.rect.height > 0);
  for (const { el, rect } of rects) {
    check(rect.top >= rowRect.top - 0.5 && rect.bottom <= rowRect.bottom + 0.5, `${label}: ${el.className || el.tagName} leaves the row vertically (${rect.top}-${rect.bottom} in ${rowRect.top}-${rowRect.bottom})`);
  }
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      check(!overlaps(rects[i].rect, rects[j].rect), `${label}: ${rects[i].el.className || rects[i].el.tagName} overlaps ${rects[j].el.className || rects[j].el.tagName}`);
    }
  }
};

const main = async () => {
  results.length = 0;
  const { case1, case2, case3, case4, case5 } = mountCases();
  await frame();

  await (async () => {
    const name = "ADR 0321 I1: the two rows keep their heights when the page view switches at 300px";
    const settings = (mode: BookSettings["mode"], gutter: boolean) => {
      const book = newBookSettings();
      book.mode = mode;
      book.gutter = gutter;
      book.gutterWidth = 18;
      return book;
    };
    const box = case1;
    const head = box.querySelector<HTMLElement>(".phead")!;
    const heights: [string, number[]][] = [];
    for (const [label, book] of [
      ["single", settings("single", false)],
      ["facing", settings("facing", false)],
      ["book3d", settings("book3d", false)],
      ["single with the gutter warning", settings("single", true)],
      ["facing with the gutter warning", settings("facing", true)],
    ] as const) {
      head.innerHTML = stackedPagesRows(book);
      mountSelectMenus(head);
      await frame();
      check(rowsOf(box).length === 2, `${label}: ${rowsOf(box).length} rows, expected 2`);
      heights.push([label, rowHeights(box)]);
    }
    const [first, base] = heights[0];
    for (const [label, h] of heights) {
      check(h.every((v, i) => Math.abs(v - base[i]) <= 0.5), `${label} heights ${h.join("/")} differ from ${first} ${base.join("/")}`);
    }
    results.push(name);
  })();

  run("ADR 0321 I2: the children of each row do not overlap and the last control is reached by scrolling the row", () => {
    for (const row of rowsOf(case1)) checkRow(row, "case1");
    const secondary = case1.querySelector<HTMLElement>(".phead-secondary")!;
    check(getComputedStyle(secondary).flexWrap === "nowrap", "case1 secondary row wraps");
    check(secondary.scrollWidth > secondary.clientWidth, `case1 secondary row does not scroll (${secondary.scrollWidth} <= ${secondary.clientWidth})`);
    const width = secondary.querySelector<HTMLElement>("[data-book-width]")!;
    check(width, "case1 has no gutter width input");
    secondary.scrollLeft = secondary.scrollWidth;
    const last = secondary.lastElementChild as HTMLElement;
    const rowRect = secondary.getBoundingClientRect();
    check(within(last.getBoundingClientRect(), rowRect), "case1 the last control of the secondary row is out of reach after scrolling");
    secondary.scrollLeft = 0;
    for (const row of rowsOf(case5)) {
      checkRow(row, "case5");
      check(row.scrollWidth <= row.clientWidth + 0.5, `case5 ${row.className} scrolls at 1200px (${row.scrollWidth} > ${row.clientWidth})`);
    }
  });

  run("ADR 0283 I1, ADR 0321 I3: the flat head of the preview window wraps without overlapping children or pbody", () => {
    const head = case2.querySelector<HTMLElement>(".phead")!;
    const body = case2.querySelector<HTMLElement>(".pbody")!;
    checkHeadLayout(head, body, "case2");
    for (const el of case2.querySelectorAll<HTMLElement>(".book-controls > *")) {
      check(within(el.getBoundingClientRect(), head.getBoundingClientRect()), `case2 ${el.className || el.tagName} overflows phead`);
    }
    check(head.getBoundingClientRect().height > 34, `case2 phead height ${head.getBoundingClientRect().height}px should wrap`);
  });

  run("ADR 0283 I2: preview header text buttons and short labels stay on one line", () => {
    const targets1 = [
      ...case1.querySelectorAll<HTMLElement>(".seg span, .book-controls button:not(.select-trigger), .book-controls .select-label, [data-preview-status], [data-act='ink'], [data-act='proof']"),
    ];
    for (const el of targets1) checkNoWrap(el, `case1 ${el.textContent?.trim()}`);

    const targets2 = [
      ...case2.querySelectorAll<HTMLElement>(".phead > span:first-child, .book-controls button:not(.select-trigger), .book-controls .select-label, [data-preview-status]"),
    ];
    for (const el of targets2) checkNoWrap(el, `case2 ${el.textContent?.trim()}`);

    const targets3 = [
      ...case3.querySelectorAll<HTMLElement>(".copy-text, [data-preview-status]"),
    ];
    for (const el of targets3) checkNoWrap(el, `case3 ${el.textContent?.trim()}`);
  });

  run("ADR 0283 I3: sheet name (.pname) stays single-line with ellipsis and does not overlap siblings", () => {
    const pname = case3.querySelector<HTMLElement>(".pname")!;
    const head = case3.querySelector<HTMLElement>(".phead")!;
    const style = getComputedStyle(pname);
    check(style.whiteSpace === "nowrap", `case3 .pname white-space is ${style.whiteSpace}`);
    check(style.textOverflow === "ellipsis", `case3 .pname text-overflow is ${style.textOverflow}`);
    check(style.overflowX === "hidden", `case3 .pname overflow-x is ${style.overflowX}`);
    check(textLineCount(pname) <= 1, "case3 .pname wrapped");
    const pRect = pname.getBoundingClientRect();
    const hRect = head.getBoundingClientRect();
    check(pRect.right <= hRect.right + 0.5, "case3 .pname overflows phead");
    const next = pname.nextElementSibling as HTMLElement | null;
    if (next) check(!overlaps(pRect, next.getBoundingClientRect()), "case3 .pname overlaps next sibling");
  });

  run("ADR 0283 I4: stylepanel .style-keys headers and reset button stay on one line at 290px", () => {
    const sidebar = case4.querySelector<HTMLElement>(".right-sidebar")!;
    const sec = case4.querySelector<HTMLElement>(".sec")!;
    const sRect = sidebar.getBoundingClientRect();
    const secRect = sec.getBoundingClientRect();
    check(secRect.right <= sRect.right + 0.5, `stylepanel .sec (${secRect.right}) overflows right-sidebar (${sRect.right})`);
    const items = case4.querySelectorAll<HTMLElement>(".style-keys th, .style-keys .btn");
    for (const el of items) {
      if (el.textContent?.trim()) checkNoWrap(el, `style-keys ${el.textContent.trim()}`);
    }
  });
};

const report = (ok: boolean, error?: unknown) => {
  const result = { ok, results: [...results], ...(error ? { error: String(error) } : {}) };
  document.querySelector("#result")!.textContent = JSON.stringify(result, null, 1);
  (window as unknown as { webkit?: { messageHandlers: { report: { postMessage(s: string): void } } } })
    .webkit?.messageHandlers.report.postMessage(JSON.stringify(result));
};

main().then(() => report(true), (error) => report(false, error));
