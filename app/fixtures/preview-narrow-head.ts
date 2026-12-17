// Checks ADR 0283 I1, I2, I3 and I4 in WKWebView via scripts/check-diff-hover-webkit.sh.
import { mountSelectMenus } from "../ui/select-menu.ts";
import { bookControls, newBookSettings } from "../preview/book.ts";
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

const mountCases = () => {
  const book = newBookSettings();
  book.mode = "facing";
  book.gutter = true;
  book.gutterWidth = 18;

  // Case 1: 300px split page preview header
  const case1 = document.createElement("div");
  case1.className = "case-box";
  case1.style.width = "300px";
  case1.innerHTML = `<div class="editor-area"><div class="phead">
    <span class="pname">とても長い第三章のタイトルで狭いペイン幅からはみ出すはずの名前</span>
    <span class="seg"><span data-preview-mode="plain">本文</span><span data-preview-mode="pages" class="on">ページ</span></span>
    <small data-preview-status>更新できませんでした</small>
    <span class="sp"></span>
    ${bookControls(book, "right", "")}
    ${zoomControls(1)}
    <button type="button" class="btn small" data-act="proof" title="版と印刷条件を選んで確かめる">分版</button>
    <span class="iconbtn" data-act="build" title="組みなおす">⟳</span>
    <span class="iconbtn" data-win="pages" title="別のウィンドウに出す">↗</span>
  </div><div class="pbody"></div></div>`;

  // Case 2: 280px preview window header (pages)
  const case2 = document.createElement("div");
  case2.className = "case-box";
  case2.style.width = "280px";
  case2.innerHTML = `<div class="pwin"><div class="phead">
    <span>ページ</span>
    <small data-preview-status>更新しています…</small>
    <span class="sp"></span>
    ${bookControls(book, "right", "")}
    ${zoomControls(1)}
  </div><div class="pbody"></div></div>`;

  // Case 3: 300px split plain preview header with copy button
  const case3 = document.createElement("div");
  case3.className = "case-box";
  case3.style.width = "300px";
  case3.innerHTML = `<div class="editor-area"><div class="phead">
    <span class="pname">とても長い第三章のタイトルで狭いペイン幅からはみ出すはずの名前</span>
    <span class="seg"><span data-preview-mode="plain" class="on">本文</span><span data-preview-mode="pages">ページ</span></span>
    <small data-preview-status>組んでいます…</small>
    <span class="sp"></span>
    ${previewCopyButton}
    <span class="iconbtn" data-win="plain" title="別のウィンドウに出す">↗</span>
  </div><div class="pbody"></div></div>`;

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

  stage.replaceChildren(case1, case2, case3, case4);
  mountSelectMenus(stage);
  return { case1, case2, case3, case4 };
};

const main = async () => {
  results.length = 0;
  const { case1, case2, case3, case4 } = mountCases();
  await frame();

  run("ADR 0283 I1: preview headers expand to wrap controls without overlapping children or pbody", () => {
    for (const [label, box] of [["case1", case1], ["case2", case2], ["case3", case3]] as const) {
      const head = box.querySelector<HTMLElement>(".phead")!;
      const body = box.querySelector<HTMLElement>(".pbody")!;
      checkHeadLayout(head, body, label);
    }
    const head1 = case1.querySelector<HTMLElement>(".phead")!;
    check(head1.getBoundingClientRect().height > 34, `case1 phead height ${head1.getBoundingClientRect().height}px should wrap`);
  });

  run("ADR 0283 I2: preview header text buttons and short labels stay on one line", () => {
    const targets1 = [
      ...case1.querySelectorAll<HTMLElement>(".seg span, .book-controls button:not(.select-trigger), .book-controls .select-label, [data-preview-status], [data-act='proof']"),
    ];
    for (const el of targets1) checkNoWrap(el, `case1 ${el.textContent?.trim()}`);

    const targets2 = [
      ...case2.querySelectorAll<HTMLElement>(".phead > span:first-child, .book-controls button:not(.select-trigger), .book-controls .select-label, [data-preview-status]"),
    ];
    for (const el of targets2) checkNoWrap(el, `case2 ${el.textContent?.trim()}`);

    const targets3 = [
      ...case3.querySelectorAll<HTMLElement>(".seg span, .copy-text, [data-preview-status]"),
    ];
    for (const el of targets3) checkNoWrap(el, `case3 ${el.textContent?.trim()}`);
  });

  run("ADR 0283 I3: sheet name (.pname) stays single-line with ellipsis and does not overlap siblings", () => {
    for (const [label, box] of [["case1", case1], ["case3", case3]] as const) {
      const pname = box.querySelector<HTMLElement>(".pname")!;
      const head = box.querySelector<HTMLElement>(".phead")!;
      const style = getComputedStyle(pname);
      check(style.whiteSpace === "nowrap", `${label} .pname white-space is ${style.whiteSpace}`);
      check(style.textOverflow === "ellipsis", `${label} .pname text-overflow is ${style.textOverflow}`);
      check(style.overflowX === "hidden", `${label} .pname overflow-x is ${style.overflowX}`);
      check(textLineCount(pname) <= 1, `${label} .pname wrapped`);
      const pRect = pname.getBoundingClientRect();
      const hRect = head.getBoundingClientRect();
      check(pRect.right <= hRect.right + 0.5, `${label} .pname overflows phead`);
      const next = pname.nextElementSibling as HTMLElement | null;
      if (next) check(!overlaps(pRect, next.getBoundingClientRect()), `${label} .pname overlaps next sibling`);
    }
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
