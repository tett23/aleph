import { mountKtavCatalog, type KtavFontEntry } from "../library-ktav.ts";

const root = document.querySelector<HTMLElement>(".ktav-font-pane")!;
const output = document.querySelector<HTMLOutputElement>("output")!;
const checks: string[] = [];
const actual = (window as typeof window & {catalogFixtureImage?: {font: string; pgm: string}}).catalogFixtureImage;
const native = window as typeof window & {webkit?: {
  messageHandlers: Record<string, {postMessage: (value: string) => void}>;
}};
function check(name: string, pass: boolean, detail = "") {
  if (!pass) throw new Error(detail ? `${name} (${detail})` : name);
  checks.push(name);
}
const report = (result: object) => {
  const json = JSON.stringify(result);
  output.textContent = json;
  native.webkit?.messageHandlers.report.postMessage(json);
};
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until<T>(inspect: () => T | undefined | false): Promise<T> {
  for (let tries = 0; tries < 200; tries++) {
    const value = inspect();
    if (value) return value;
    await wait(15);
  }
  throw new Error("Timed out awaiting catalog fixture state");
}

const find = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector);
const click = (selector: string) => find<HTMLButtonElement>(selector)!.click();
const sample = () => find<HTMLTextAreaElement>("[data-ktav-sample]")!;
const preview = () => find<HTMLElement>("[data-ktav-preview]")!;
const pixels = (width: number, gray: number) => btoa(`P5\n${width} 1\n255\n${String.fromCharCode(gray).repeat(width)}`);
type Render = {path: string; face: number; text: string; ppem: number};
const calls: Render[] = [];
let finishOld: ((result: string[]) => void) | undefined;
Object.assign(window, {__TAURI_INTERNALS__: {
  invoke: (command: string, args: Render) => {
    if (command !== "render_font_specimen") throw new Error(command);
    calls.push(args);
    if (actual && calls.length === 1) return Promise.resolve([actual.pgm]);
    if (args.text === "遅い" && args.face !== 4 && !finishOld) return new Promise(resolve => { finishOld = resolve; });
    return Promise.resolve(args.text.split("\n").map((line, i) => line ? pixels(1500, i ? 128 : 0) : null));
  },
}});

const files = [
  {id: "andika", family: "Andika", style: "Regular", version: "7.000", origin: "catalog" as const, path: actual?.font ?? "/specimens/Andika-Regular.ttf", face: 0},
  {id: "next", family: "Next", style: "Regular", version: "2", origin: "catalog" as const, path: "/specimens/Next.ttc", face: 3},
];
async function run() {
  const catalog = mountKtavCatalog(root, "catalog", {
    search: async () => ({fonts: files, catalog_available: true}),
    update: async () => "1",
    add: async () => ({font: ""}),
    specimen: async id => files.find(font => font.id === id)!,
    inspect: async () => ({axes: [], gsub: null, gpos: null}),
  });
  await until(() => find("[data-ktav-font='0']"));
  click("[data-ktav-font='0']");
  click("[data-ktav-specimen]");
  await until(() => preview()?.querySelector("canvas"));
  const edit = (text: string, inputType = "insertText") => {
    sample().value = text;
    sample().dispatchEvent(new InputEvent("input", {bubbles: true, inputType}));
  };
  check("ADR 0164 A1: the visible label names a multiline editor", sample().labels?.[0].textContent?.trim() === "見本文字列");
  check("ADR 0164 A1: Andika path and face reach Sofel", calls[0].path === files[0].path && calls[0].face === 0);
  if (actual) {
    const canvas = preview().querySelector("canvas")!;
    const rgba = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
    check("ADR 0164 A1: Canvas paints ink from the bundled Sofel P5",
      rgba.some((value, index) => index % 4 === 3 && value > 0));
  }
  edit("AV\n\n仮名", "insertFromPaste");
  await until(() => preview().childElementCount === 3 && preview().querySelectorAll("canvas").length === 2);
  const rows = preview().querySelectorAll(".sofel-specimen-row");
  check("ADR 0164 I1: text including a blank line reaches Sofel verbatim", calls.at(-1)?.text === "AV\n\n仮名"
    && rows.length === 3 && !rows[1].firstElementChild);
  const opacity = (row: Element) => row.querySelector("canvas")!.getContext("2d")!.getImageData(0, 0, 1, 1).data[3];
  check("ADR 0164 I1: Sofel pixels keep their line order", opacity(rows[0]) === 255 && opacity(rows[2]) === 127);

  for (const dark of [false, true]) {
    document.body.classList.toggle("theme-dark", dark);
    if (native.webkit?.messageHandlers.tab) {
      find("[data-ktav-add]")!.focus();
      native.webkit.messageHandlers.tab.postMessage("");
      await until(() => document.activeElement === sample());
    } else {
      sample().focus();
    }
    const detail = find("[data-ktav-detail]")!.getBoundingClientRect();
    const inputBox = sample().getBoundingClientRect();
    const previewBox = preview().getBoundingClientRect();
    const inputStyle = getComputedStyle(sample());
    const previewStyle = getComputedStyle(preview());
    check("ADR 0164 I2: both frames fit the narrow detail", inputBox.left > detail.left && inputBox.right < detail.right
      && previewBox.left > detail.left && previewBox.right < detail.right);
    check("ADR 0164 A2: theme and focus outline", inputStyle.backgroundColor === (dark ? "rgb(30, 30, 30)" : "rgb(255, 255, 255)")
      && inputStyle.outlineStyle === "solid" && inputStyle.outlineWidth === "2px",
      `${inputStyle.backgroundColor}, ${inputStyle.outlineStyle}, ${inputStyle.outlineWidth}, focus=${document.activeElement === sample()}, visible=${sample().matches(":focus-visible")}`);
    check("ADR 0164 A2: padded, separate input and preview", Number.parseFloat(inputStyle.paddingTop) >= 8
      && Number.parseFloat(inputStyle.lineHeight) >= 1.5 * Number.parseFloat(inputStyle.fontSize)
      && Number.parseFloat(previewStyle.paddingTop) >= 8 && previewBox.top - inputBox.bottom >= 8);
    preview().scrollLeft = preview().scrollWidth;
    check("ADR 0164 I2: the long line scrolls inside its preview", preview().scrollLeft > 0
      && root.scrollWidth === root.clientWidth && preview().tabIndex === 0);
    check("ADR 0164 A2: ink follows the Canvas theme", getComputedStyle(rows[0].querySelector("canvas")!).filter === (dark ? "invert(1)" : "none"));
  }

  const count = calls.length;
  edit("");
  check("ADR 0164 I1: an empty edit clears immediately", !preview().querySelector("canvas") && calls.length === count);
  edit("遅い");
  await until(() => finishOld);
  click("[data-ktav-font='1']");
  check("ADR 0164 I1: switching selection removes the old specimen", !preview());
  click("[data-ktav-specimen]");
  await until(() => sample());
  await until(() => preview().querySelector("canvas"));
  check("ADR 0166 I4: opening the detail draws the first specimen without waiting",
    calls.at(-1)?.path === files[1].path && calls.at(-1)?.text === sample().value);
  const beforeComposition = calls.length;
  const firstDrawing = preview().querySelector("canvas");
  sample().dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}));
  sample().value = "かくて";
  sample().dispatchEvent(new InputEvent("input", {bubbles: true, inputType: "insertCompositionText", isComposing: true}));
  await wait(1300);
  check("ADR 0166 I2: composing text is not drawn and the previous specimen stays",
    calls.length === beforeComposition && preview().querySelector("canvas") === firstDrawing);
  sample().value = "確定\n";
  sample().dispatchEvent(new CompositionEvent("compositionend", {bubbles: true}));
  await wait(500);
  check("ADR 0166 I1: the committed text waits", calls.length === beforeComposition
    && preview().querySelector("canvas") === firstDrawing);
  await until(() => calls.at(-1)?.text === "確定\n");
  finishOld!([pixels(10, 0)]);
  await wait(30);
  check("ADR 0164 I1: only the current edition paints", calls.at(-1)?.path === files[1].path
    && calls.at(-1)?.face === 3 && calls.at(-1)?.text === "確定\n"
    && preview().querySelector("canvas")?.width === 1500 && preview().querySelectorAll("canvas").length === 1);
  catalog.destroy();

  const importedFiles = [...files, {...files[1], id: "other-face", style: "Wide", face: 4}]
    .map(font => ({...font, origin: "import" as const}));
  const imports = mountKtavCatalog(root, "local", {
    search: async () => ({fonts: importedFiles, catalog_available: true}),
    update: async () => { throw new Error("Unexpected catalog update"); },
    add: async () => { throw new Error("Unexpected catalog addition"); },
    specimen: async id => {
      if (id === "andika") throw new Error("取り込み済みのファイルがありません");
      return importedFiles.find(font => font.id === id)!;
    },
    inspect: async () => ({axes: [], gsub: null, gpos: null}),
  });
  await until(() => find("[data-ktav-font='0']"));
  check("ADR 0180 I1: an unselected import has no preview", !preview());
  click("[data-ktav-font='0']");
  await until(() => find("[data-ktav-detail]")?.textContent?.includes("取り込み済みのファイルがありません"));
  check("ADR 0180 I3: a missing import displays its error without a specimen", !preview());
  click("[data-ktav-font='1']");
  await until(() => preview()?.querySelector("canvas"));
  check("ADR 0180 I1, A2: the selected face renders and clears the previous error",
    !find("[data-ktav-detail]")?.textContent?.includes("取り込み済みのファイルがありません")
    && calls.at(-1)?.path === files[1].path && calls.at(-1)?.face === 3
    && calls.at(-1)?.text === sample().value && sample().value.length > 0);
  check("ADR 0180 I2: an import does not offer a download", !find("[data-ktav-specimen]"));
  finishOld = undefined;
  edit("遅い");
  const oldImport = await until(() => finishOld);
  click("[data-ktav-font='2']");
  await until(() => preview()?.querySelector("canvas"));
  oldImport([pixels(10, 0)]);
  await wait(30);
  check("ADR 0180 I1, A2: switching faces in the same file keeps text and rejects the old drawing",
    sample().value === "遅い" && calls.at(-1)?.path === files[1].path && calls.at(-1)?.face === 4
    && preview().querySelector("canvas")?.width === 1500);
  edit("AV\n仮名");
  await until(() => preview().querySelectorAll("canvas").length === 2);
  check("ADR 0180 I1: custom text renders with the selected face",
    calls.at(-1)?.text === "AV\n仮名" && calls.at(-1)?.face === 4);
  edit("");
  check("ADR 0180 I1: clearing text clears the rendering", !preview().querySelector("canvas"));
  imports.destroy();
  await searchScopes();
}

async function searchScopes() {
  const catalogFont: KtavFontEntry = {id: "catalog:same", family: "Same", style: "Regular", origin: "catalog"};
  const importedFont: KtavFontEntry = {id: "import-same:0", family: "Same", style: "Regular", origin: "import"};
  const systemFont: KtavFontEntry = {id: "system:same", family: "Same", style: "Regular", version: "2", origin: "system"};
  type Result = {fonts: KtavFontEntry[]; catalog_available: boolean};
  const searches: {query: string; source: string; resolve: (value: Result) => void; reject: (error: Error) => void}[] = [];
  const view = mountKtavCatalog(root, "catalog", {
    search: (query, source) => new Promise((resolve, reject) => { searches.push({query, source, resolve, reject}); }),
    update: async () => { throw new Error("Unexpected catalog update"); },
    add: async () => ({font: "/library/Same.ttf"}),
    specimen: async id => ({path: "/specimens/" + id, face: id === importedFont.id ? 1 : 2}),
    inspect: async () => ({axes: [], gsub: null, gpos: null}),
  });
  const choose = (source: string) => {
    scope.value = source;
    scope.dispatchEvent(new Event("change", {bubbles: true}));
  };
  const scope = find<HTMLSelectElement>("[data-ktav-source]")!;
  const query = find<HTMLInputElement>("input[type=search]")!;
  const detail = find("[data-ktav-detail]")!;
  const status = find("[data-ktav-status]")!;
  check("ADR 0181 A1: catalog is the initial search scope", scope?.value === "catalog" && searches[0]?.source === "catalog");
  check("ADR 0181 A1: the scope, search field and button have the same height",
    scope.getBoundingClientRect().height === query.getBoundingClientRect().height &&
    scope.getBoundingClientRect().height === find("button[type=submit]")?.getBoundingClientRect().height);
  searches[0].resolve({fonts: [catalogFont], catalog_available: true});
  await until(() => find("[data-ktav-font='0']"));
  click("[data-ktav-font='0']");
  query.value = "Same";
  choose("all");
  check("ADR 0181 I1, A1: changing scopes preserves the query and immediately clears the old result",
    query.value === "Same" && searches[1]?.query === "Same" && searches[1]?.source === "all"
    && !find("[data-ktav-font]") && !detail.querySelector("h3"));
  choose("import");
  await until(() => searches[2]);
  searches[2].resolve({fonts: [importedFont], catalog_available: false});
  await until(() => find("[data-ktav-font='0']"));
  searches[1].resolve({fonts: [catalogFont, importedFont, systemFont], catalog_available: true});
  await wait(30);
  check("ADR 0181 I1: stale success cannot replace current results",
    !find("[data-ktav-font='1']") && find("[data-ktav-font='0']")?.textContent?.includes("取り込み済み") === true
    && find<HTMLButtonElement>("[data-ktav-update]")?.hidden === true);
  choose("system");
  choose("all");
  await until(() => searches[4]);
  searches[4].resolve({fonts: [catalogFont, importedFont, systemFont], catalog_available: true});
  await until(() => find("[data-ktav-font='2']"));
  searches[3].reject(new Error("Old search failed"));
  await wait(30);
  check("ADR 0181 I1: stale error does not overwrite the current results",
    !status.textContent?.includes("Old search failed") && find<HTMLButtonElement>("[data-ktav-update]")?.hidden === false);
  check("ADR 0181 I2, A1: same-name results display their separate origins",
    ["カタログ", "取り込み済み", "システムフォント"].every((origin, i) =>
      find(`[data-ktav-font='${i}']`)?.textContent?.includes(origin)));
  click("[data-ktav-font='0']");
  click("[data-ktav-specimen]");
  await until(() => preview()?.querySelector("canvas"));
  check("ADR 0181 I2, A2: the catalog row loads its own specimen", calls.at(-1)?.path === "/specimens/" + catalogFont.id);
  click("[data-ktav-font='1']");
  await until(() => preview()?.querySelector("canvas"));
  check("ADR 0181 I2, A2: the imported row loads its own specimen",
    calls.at(-1)?.path === "/specimens/" + importedFont.id && !find("[data-ktav-add]"));
  click("[data-ktav-font='2']");
  check("ADR 0181 I2, ADR 0306 I1: system rows show metadata and the add button, without the catalog specimen",
    detail.textContent?.includes("2") === true && !!find("[data-ktav-add]") && !find("[data-ktav-specimen]") && !preview());
  choose("local");
  await until(() => searches[5]);
  searches[5].reject(new Error("Current search failed"));
  await until(() => status.textContent?.includes("Current search failed"));
  check("ADR 0181 I1: only the current scope's failure is shown",
    !find("[data-ktav-font]") && !detail.querySelector("h3") && !status.textContent?.includes("Old search failed"));
  choose("all");
  await until(() => searches[6]);
  searches[6].resolve({fonts: [importedFont, systemFont], catalog_available: false});
  await until(() => find("[data-ktav-font='1']"));
  check("ADR 0181 I3: all fonts shows available origins without a catalog",
    find("[data-ktav-font='0']")?.textContent?.includes("取り込み済み") === true
    && find("[data-ktav-font='1']")?.textContent?.includes("システムフォント") === true
    && !find("[data-ktav-font='2']"));
  view.destroy();
  await searchLimit(systemFont);
  await acquisition();
}

async function searchLimit(font: KtavFontEntry) {
  const answers: ((value: {fonts: KtavFontEntry[]; catalog_available: boolean}) => void)[] = [];
  const view = mountKtavCatalog(root, "catalog", {
    search: () => new Promise(resolve => { answers.push(resolve); }),
    searchLimitMs: 200,
    update: async () => "1",
    add: async () => ({font: ""}),
    specimen: async id => ({path: "/specimens/" + id, face: 0}),
    inspect: async () => ({axes: [], gsub: null, gpos: null}),
  });
  const status = () => find<HTMLElement>("[data-ktav-status]")?.textContent ?? "";
  await until(() => find("[data-ktav-retry]"));
  check("ADR 0327 I1: a search without an answer stops at the limit and offers a retry",
    status().startsWith("error[A07189]: 検索が 0.2 秒で終わりませんでした。") && !status().includes("検索しています"), status());
  click("[data-ktav-retry]");
  check("ADR 0327 I1: the retry searches again and removes its button",
    answers.length === 2 && status() === "検索しています…" && !find("[data-ktav-retry]"), status());
  answers[0]({fonts: [font, font], catalog_available: true});
  await wait(30);
  check("ADR 0327 I1: the late answer of the stopped search does not fill the list", !find("[data-ktav-font]"));
  answers[1]({fonts: [font], catalog_available: true});
  await until(() => find("[data-ktav-font='0']"));
  check("ADR 0327 I1: the retried search lists its answer", !find("[data-ktav-font='1']") && status() === "", status());
  view.destroy();
}

async function acquisition() {
  const ok: KtavFontEntry = {id: "catalog:ok", family: "Drawn", style: "Regular", origin: "catalog", drawable: true, acquired: ["specimen"]};
  const plain: KtavFontEntry = {id: "catalog:plain", family: "Plain", style: "Regular", origin: "catalog"};
  const broken: KtavFontEntry = {id: "import-x:0", family: "Broken", style: "Regular", origin: "import", available: false};
  let fonts = [ok, plain, broken];
  const asked: string[] = [];
  const view = mountKtavCatalog(root, "catalog", {
    search: async () => ({fonts, catalog_available: true}),
    update: async () => "1",
    add: async () => ({font: ""}),
    specimen: async () => ({path: "/s.ttf", face: 0}),
    inspect: async () => ({axes: [], gsub: null, gpos: null}),
    familyName: async id => { asked.push(id); return pixels(40, 0); },
  });
  await until(() => find("[data-ktav-font='2']") && find(".ktav-family-drawn canvas"));
  check("ADR 0167 I1: only the drawable row asks Sofel and keeps its name as text",
    asked.join() === "catalog:ok" && find("[data-ktav-font='0']")!.textContent!.includes("Drawn")
    && !find("[data-ktav-font='1'] canvas"));
  check("ADR 0167 I3: the specimen icon is labelled",
    find("[data-ktav-font='0'] [role=img]")?.getAttribute("aria-label") === "見本取得済み");
  click("[data-ktav-font='2']");
  const unavailable = find<HTMLButtonElement>("[data-ktav-font='2']")!;
  check("ADR 0167 I2: an unavailable row is grey, disabled and not selected",
    unavailable.disabled && unavailable.getAttribute("aria-pressed") === "false"
    && getComputedStyle(unavailable).cursor === "not-allowed" && !find("[data-ktav-detail] h3"));
  click("[data-ktav-font='1']");
  check("ADR 0167 I2: an available row is selected", find("[data-ktav-detail] h3")?.textContent === "Plain");
  fonts = [ok, {...plain, available: false}, broken];
  view.refresh();
  await until(() => find<HTMLButtonElement>("[data-ktav-font='1']")?.disabled);
  check("ADR 0167 I2: a selected row that became unavailable closes the detail", !find("[data-ktav-detail] h3"));
  view.destroy();
  await typeLayout();
}

async function typeLayout() {
  const face = (id: string, style: string): KtavFontEntry & {path: string} =>
    ({id, family: "Fam", style, version: "1", origin: "catalog", path: `/specimens/${id}.ttf`, source: "https://example.org"});
  const fonts = [face("regular", "Regular"), face("bold", "Bold")];
  const view = mountKtavCatalog(root, "catalog", {
    search: async () => ({fonts, catalog_available: true}),
    update: async () => "1",
    add: async () => ({font: ""}),
    specimen: async id => ({path: `/specimens/${id}.ttf`, face: 0}),
    inspect: async () => ({axes: [], gsub: null, gpos: null}),
  });
  await until(() => find("[data-ktav-font='1']"));
  click("[data-ktav-font='0']");
  click("[data-ktav-specimen]");
  await until(() => preview()?.querySelector("canvas"));
  const detail = find("[data-ktav-detail]")!;
  const folded = detail.querySelector<HTMLDetailsElement>("details.ktav-type-controls")!;
  const before = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  const info = [...detail.querySelectorAll("h4")].find(heading => heading.textContent === "フォント情報")!;
  check("ADR 0169 I3: text, style and drawing come before the closed fold, and the info after it",
    !folded.open && folded.getBoundingClientRect().height > 0
    && before(sample(), find("[data-ktav-style]")!) && before(find("[data-ktav-style]")!, preview())
    && before(preview(), folded) && before(folded, info) && info.parentElement!.textContent!.includes("https://example.org"));
  const style = find<HTMLButtonElement>("[data-ktav-style]")!;
  style.click();
  const options = [...document.querySelectorAll<HTMLElement>(".select-menu [role='option']")];
  const option = (label: string) => options.find(item => item.querySelector(".select-option-label")?.textContent === label)!;
  check("ADR 0198 I5: a style without a real face cannot be chosen",
    option("Italic").getAttribute("aria-disabled") === "true"
    && option("Bold Italic").getAttribute("aria-disabled") === "true"
    && option("Bold").getAttribute("aria-disabled") !== "true"
    && option("Regular").getAttribute("aria-selected") === "true");
  sample().value = "AV";
  sample().dispatchEvent(new InputEvent("input", {bubbles: true}));
  option("Bold").dispatchEvent(new MouseEvent("mouseup", {bubbles: true, button: 0}));
  await until(() => calls.at(-1)?.path === "/specimens/bold.ttf");
  check("ADR 0169 I2: choosing Bold draws the Bold face with the same text",
    calls.at(-1)?.text === "AV" && find("[data-ktav-font='1']")?.getAttribute("aria-pressed") === "true"
    && find("[data-ktav-style] .select-label")?.textContent === "Bold");
  view.destroy();
  await detailHead();
  await fontScroll("narrow");
  if (native.webkit?.messageHandlers.resize) {
    native.webkit.messageHandlers.resize.postMessage("1000");
    await until(() => window.innerWidth === 1000);
    await fontScroll("wide");
  }
}

const px = (value: string) => Number.parseFloat(value) || 0;
const box = (element: Element) => element.getBoundingClientRect();
const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
// ADR 0234: the detail column is set to an exact width; the list column gets none.
const detailWidth = async (width: number) => {
  find<HTMLElement>(".ktav-font-layout")!.style.gridTemplateColumns = `0px ${width}px`;
  await frames();
  await wait(30);
};

function head() {
  const header = find(".ktav-detail-head")!;
  const style = getComputedStyle(header);
  const outer = box(header);
  return {
    left: outer.left + px(style.paddingLeft) + px(style.borderLeftWidth),
    right: outer.right - px(style.paddingRight) - px(style.borderRightWidth),
    name: header.querySelector("h3")!,
    face: header.querySelector("p")!,
    buttons: [...header.querySelectorAll("button")],
  };
}
const describeHead = () => {
  const {left, right, name, face, buttons} = head();
  const edges = (element: Element) => { const r = box(element); return `${r.left}-${r.right}x${r.top}-${r.bottom}`; };
  return `inner ${left}-${right}, name ${edges(name)}, face ${edges(face)}, buttons ${buttons.map(edges).join(" ")}`;
};
// I1: every button overlaps the name vertically, to its right, and the last one ends at the inner right.
const besideName = () => {
  const {right, name, buttons} = head();
  const named = box(name);
  return buttons.length > 0
    && buttons.every(button => box(button).top < named.bottom && box(button).bottom > named.top && box(button).left >= named.left)
    && Math.abs(Math.max(...buttons.map(button => box(button).right)) - right) <= 1;
};
// I2: the face row is below the name and the buttons, and none of them leaves the head.
const faceBelow = () => {
  const {left, right, name, face, buttons} = head();
  return name.scrollWidth <= name.clientWidth && [name, ...buttons].map(box).every(part =>
    box(face).top >= part.bottom - 0.5 && part.left >= left - 0.5 && part.right <= right + 0.5);
};

function wrappedLines(text: string) {
  const field = sample();
  const style = getComputedStyle(field);
  const mirror = document.createElement("div");
  for (const property of ["fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "lineHeight",
    "whiteSpace", "overflowWrap", "wordBreak", "tabSize"] as const) mirror.style[property] = style[property];
  mirror.style.width = `${field.clientWidth - px(style.paddingLeft) - px(style.paddingRight)}px`;
  mirror.style.position = "absolute";
  mirror.style.visibility = "hidden";
  mirror.textContent = text;
  document.body.append(mirror);
  const lines = Math.round(mirror.getBoundingClientRect().height / px(style.lineHeight));
  mirror.remove();
  return lines;
}

// I3: max(lines, 2) times the line height, with the padding and the border.
function fitsLines(name: string, lines: number) {
  const style = getComputedStyle(sample());
  const expected = Math.max(lines, 2) * px(style.lineHeight) + px(style.paddingTop) + px(style.paddingBottom)
    + px(style.borderTopWidth) + px(style.borderBottomWidth);
  const height = box(sample()).height;
  check(name, Math.abs(height - expected) <= 1, `height ${height}, expected ${expected}`);
}

async function sampleField(where: string) {
  const edit = async (text: string, inputType = "insertText") => {
    sample().value = text;
    sample().dispatchEvent(new InputEvent("input", {bubbles: true, inputType}));
    await frames();
  };
  await detailWidth(320);
  fitsLines(`ADR 0234 I3: the default one-line text has the height of two lines (${where})`, 2);
  await edit("", "deleteContentBackward");
  fitsLines(`ADR 0234 I3: an empty text has the height of two lines (${where})`, 2);
  check(`ADR 0234 I4: an empty field cannot be resized (${where})`, getComputedStyle(sample()).resize === "none",
    getComputedStyle(sample()).resize);
  await edit("AV");
  fitsLines(`ADR 0234 I3: a one-line text has the height of two lines (${where})`, 2);
  await edit("AV\n仮名");
  fitsLines(`ADR 0234 I3: exactly two lines have the height of two lines (${where})`, 2);
  await edit("AV\n仮名\nAV", "insertLineBreak");
  fitsLines(`ADR 0234 I3: a line break to three lines grows to three lines (${where})`, 3);
  check(`ADR 0234 I4: a three-line field cannot be resized (${where})`, getComputedStyle(sample()).resize === "none",
    getComputedStyle(sample()).resize);
  await edit("AV\n仮名", "deleteContentBackward");
  fitsLines(`ADR 0234 I3: deleting one of three lines returns to two lines (${where})`, 2);
  let long = "";
  while (wrappedLines(long) < 3) long += (long ? " " : "") + "specimen";
  long += " wrap it";
  check(`ADR 0234 I3: the long line wraps to three lines at 320 px (${where})`, wrappedLines(long) === 3, String(wrappedLines(long)));
  await edit(long, "insertFromPaste");
  fitsLines(`ADR 0234 I3: a long line wrapped to three lines at 320 px has three lines (${where})`, 3);
  await detailWidth(600);
  check(`ADR 0234 I3: the long line fits two lines at 600 px (${where})`, wrappedLines(long) === 2, String(wrappedLines(long)));
  fitsLines(`ADR 0234 I3: widening the detail returns the long line to two lines (${where})`, 2);
}

async function detailHead() {
  const plain: KtavFontEntry = {id: "head-plain", family: "Fam", style: "Regular", version: "1", origin: "catalog"};
  const long: KtavFontEntry = {id: "head-long", family: "Extraordinarily Long Family Name For A Narrow Detail",
    style: "Regular", version: "1", origin: "catalog"};
  const view = mountKtavCatalog(root, "catalog", {
    search: async () => ({fonts: [plain, long], catalog_available: true}),
    update: async () => "1",
    add: async () => ({font: "/library/Fam.ttf"}),
    specimen: async id => ({path: `/specimens/${id}.ttf`, face: 0}),
    inspect: async () => ({axes: [], gsub: null, gpos: null}),
    reveal: () => {},
  });
  await until(() => find("[data-ktav-font='1']"));
  await detailWidth(480);
  click("[data-ktav-font='0']");
  await until(() => find(".ktav-detail-head [data-ktav-add]"));
  check("ADR 0234 I1: one button sits beside the family name in a wide detail", besideName(), describeHead());
  check("ADR 0234 I2: the face row is under the name and one button in a wide detail", faceBelow(), describeHead());
  click("[data-ktav-add]");
  await until(() => find("[data-ktav-reveal]") && sample());
  check("ADR 0234 I1: two buttons sit beside the family name in a wide detail",
    head().buttons.length === 2 && besideName(), describeHead());
  check("ADR 0234 I2: the face row is under the name and two buttons in a wide detail", faceBelow(), describeHead());
  await sampleField("検索");
  await detailWidth(210);
  check("ADR 0234 I2: two buttons wrap inside the head of a 210 px detail", faceBelow(), describeHead());
  click("[data-ktav-font='1']");
  await until(() => find("[data-ktav-detail] h3")?.textContent === long.family);
  check("ADR 0234 I2: a long family name puts the button on the next line inside a 210 px detail",
    head().buttons.length === 1 && box(head().buttons[0]).top >= box(head().name).bottom - 0.5 && faceBelow(), describeHead());
  view.destroy();

  const imported: KtavFontEntry = {id: "head-import", family: "Imported", style: "Regular", origin: "import"};
  const imports = mountKtavCatalog(root, "local", {
    search: async () => ({fonts: [imported], catalog_available: true}),
    update: async () => { throw new Error("Unexpected catalog update"); },
    add: async () => { throw new Error("Unexpected catalog addition"); },
    specimen: async () => ({path: "/specimens/import.ttf", face: 0}),
    inspect: async () => ({axes: [], gsub: null, gpos: null}),
  });
  await until(() => find("[data-ktav-font='0']"));
  await detailWidth(320);
  click("[data-ktav-font='0']");
  await until(() => sample());
  check("ADR 0234 I2: a font without buttons has the face row under the name",
    head().buttons.length === 0 && faceBelow(), describeHead());
  await sampleField("取り込み");
  imports.destroy();
}

async function fontScroll(width: string) {
  const library = root.parentElement!;
  library.style.height = "460px";
  const fonts = Array.from({length: 60}, (_, i): KtavFontEntry =>
    ({id: `scroll-${i}`, family: `Scroll ${i}`, style: "Regular", version: "1", origin: "catalog"}));
  for (const mode of ["catalog", "local"] as const) {
    const view = mountKtavCatalog(root, mode, {
      search: async () => ({fonts, catalog_available: true}),
      update: async () => "1",
      add: async () => ({font: ""}),
      specimen: async id => ({path: `/specimens/${id}.ttf`, face: 0}),
      inspect: async () => ({axes: [], gsub: null, gpos: null}),
    });
    await until(() => find("[data-ktav-font='59']"));
    click("[data-ktav-font='50']");
    await until(() => find("[data-ktav-detail] h3"));
    const results = find(".ktav-font-results")!;
    const detail = find(".ktav-font-detail")!;
    const top = (box: HTMLElement) => box.getBoundingClientRect().top - root.getBoundingClientRect().top;
    const inside = (box: HTMLElement) => {
      const outer = root.getBoundingClientRect();
      const inner = box.getBoundingClientRect();
      return inner.top >= outer.top - 0.5 && inner.bottom <= outer.bottom + 0.5
        && inner.left >= outer.left - 0.5 && inner.right <= outer.right + 0.5;
    };
    const where = `${width} ${mode}`;
    const both = () => inside(results) && inside(detail);
    check(`ADR 0215 I2: the list and the detail fit the pane (${where})`, both(),
      `pane ${root.clientHeight}, list ${results.getBoundingClientRect().height}, detail ${detail.getBoundingClientRect().height}`);
    const detailBefore = [detail.scrollTop, top(detail)];
    results.scrollTop = results.scrollHeight;
    check(`ADR 0215 I1, I2, A1: scrolling the list leaves the detail in place (${where})`,
      results.scrollTop > 0 && detail.scrollTop === detailBefore[0] && top(detail) === detailBefore[1] && both(),
      `list ${results.scrollTop}, detail ${detail.scrollTop}/${top(detail)} was ${detailBefore.join("/")}`);
    const filler = document.createElement("div");
    filler.style.height = "2000px";
    detail.append(filler);
    const listBefore = [results.scrollTop, top(results)];
    detail.scrollTop = detail.scrollHeight;
    check(`ADR 0215 I2, I3: scrolling the detail leaves the list in place (${where})`,
      detail.scrollTop > 0 && results.scrollTop === listBefore[0] && top(results) === listBefore[1] && both(),
      `detail ${detail.scrollTop}, list ${results.scrollTop}/${top(results)} was ${listBefore.join("/")}`);
    view.destroy();
  }
  library.style.height = "";
}

run().then(() => report({ok: true, checks}), error => report({ok: false, checks, error: String(error)}));
