import { mountKtavCatalog } from "../library-ktav.ts";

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
  for (let tries = 0; tries < 120; tries++) {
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
    if (args.text === "遅い") return new Promise(resolve => { finishOld = resolve; });
    return Promise.resolve(args.text.split("\n").map((line, i) => line ? pixels(1500, i ? 128 : 0) : null));
  },
}});

const files = [
  {id: "andika", family: "Andika", style: "Regular", version: "7.000", path: actual?.font ?? "/specimens/Andika-Regular.ttf", face: 0},
  {id: "next", family: "LongFamilyNameWithNoBreakPoints".repeat(3), style: "Regular", path: "/specimens/Next.ttc", face: 3},
  {id: "source-serif", family: "Source Serif 4", style: "Regular", version: "4.005R", source: "Adobe", license_kind: "OFL-1.1", path: "/specimens/SourceSerif4-Regular.otf", face: 0},
];
async function run() {
  let rejectDownload: ((reason: string) => void) | undefined;
  let revealed: string | undefined;
  const catalog = mountKtavCatalog(root, "catalog", {
    search: async () => ({fonts: files, catalog_available: true}),
    update: async () => "1",
    add: async id => ({font: files.find(font => font.id === id)!.path}),
    specimen: async id => id === "source-serif" ? new Promise((_, reject) => { rejectDownload = reject; })
      : files.find(font => font.id === id)!,
    reveal: path => { revealed = path; },
  });
  await until(() => find("[data-ktav-font='0']"));
  root.style.width = "840px";
  click("[data-ktav-font='2']");
  const header = () => find("section[data-ktav-detail] > header");
  const box = (element: Element) => element.getBoundingClientRect();
  const add = () => find("[data-ktav-add]")!;
  const download = () => find<HTMLButtonElement>("[data-ktav-specimen]")!;
  check("ADR 0174 I1: catalog actions live in the detail header", Boolean(
    header()?.contains(add()) && header()?.contains(download())));
  const title = box(header()!.querySelector("h3")!);
  const actionsRow = box(add());
  const metadata = [...header()!.querySelectorAll("li")];
  check("ADR 0174 A1: family and actions share a row above horizontal metadata",
    title.right <= actionsRow.left && title.bottom > actionsRow.top && title.top < actionsRow.bottom
    && metadata.map(item => item.textContent).join("|") === "Regular|4.005R|Adobe|ライセンス OFL-1.1"
    && metadata.every((item, i) => box(item).top >= actionsRow.bottom
      && box(item).top === box(metadata[0]).top && (!i || box(item).left > box(metadata[i - 1]).left)));
  click("[data-ktav-specimen]");
  check("ADR 0174 I1: loading keeps its disabled action in the header",
    header()!.contains(download()) && download().disabled
    && header()!.nextElementSibling?.textContent?.includes("見本を取得しています") === true);
  rejectDownload!("見本の取得に失敗");
  await until(() => !download().disabled && header()!.nextElementSibling?.textContent?.includes("見本の取得に失敗"));
  check("ADR 0174 I1: a failed download can be retried from the header", header()!.contains(download()));
  click("[data-ktav-add]");
  await until(() => find("[data-ktav-reveal]"));
  click("[data-ktav-reveal]");
  check("ADR 0174 I1: Finder action is grouped with the other actions",
    header()!.contains(find("[data-ktav-reveal]")) && revealed === files[2].path);
  root.style.width = "230px";
  click("[data-ktav-font='1']");
  const narrow = box(header()!);
  check("ADR 0174 I3: wide title and all actions wrap within the narrow detail",
    [...header()!.querySelectorAll("h3, button, li")].every(item => box(item).left >= narrow.left && box(item).right <= narrow.right));
  check("ADR 0174 I1: absent metadata leaves no empty items",
    [...header()!.querySelectorAll("li")].map(item => item.textContent).join("|") === "Regular|ライセンス 未確認");
  root.style.width = "840px";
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

  const height = () => box(sample()).height;
  const sampleStyle = getComputedStyle(sample());
  const line = Number.parseFloat(sampleStyle.lineHeight);
  const minHeight = line * 2 + [sampleStyle.paddingTop, sampleStyle.paddingBottom, sampleStyle.borderTopWidth, sampleStyle.borderBottomWidth]
    .reduce((sum, size) => sum + Number.parseFloat(size), 0);
  const near = (left: number, right: number) => Math.abs(left - right) < 1.1;
  edit("");
  check("ADR 0174 I2: the empty minimum fits exactly two lines with no resize handle",
    near(height(), minHeight) && sampleStyle.resize === "none", `height=${height()}, expected=${minHeight}`);
  edit("一行");
  check("ADR 0174 I2: one line stays at the two-line minimum", near(height(), minHeight));
  edit("一行\n二行", "insertFromPaste");
  check("ADR 0174 I2: exactly two lines fit the minimum", near(height(), minHeight));
  edit("一行\n二行\n三行", "insertFromPaste");
  check("ADR 0174 A2: pasted newlines increase the input height", near(height(), minHeight + line));
  edit("一行", "deleteContentBackward");
  check("ADR 0174 I2: deleting lines returns to the minimum", near(height(), minHeight));
  edit("横幅を狭くすると折り返す見本文字列です。".repeat(3));
  check("ADR 0174 I2: a wide field fits the text in two lines", near(height(), minHeight));
  root.style.width = "230px";
  await until(() => height() > minHeight + line);
  check("ADR 0174 I2: narrowing the field grows it for wrapped lines",
    height() > minHeight + line && sample().scrollHeight <= sample().clientHeight + 1);
  root.style.width = "840px";
  await until(() => near(height(), minHeight));
  check("ADR 0174 I2: widening the field shrinks it again", near(height(), minHeight));
  root.style.removeProperty("width");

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
      await until(() => sample().matches(":focus"));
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
      `${inputStyle.backgroundColor}, ${inputStyle.outlineStyle}, ${inputStyle.outlineWidth}, window=${document.hasFocus()}, focus=${sample().matches(":focus")}, visible=${sample().matches(":focus-visible")}`);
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
  edit("確定\n", "insertCompositionText");
  await until(() => preview().querySelector("canvas"));
  finishOld!([pixels(10, 0)]);
  await wait(30);
  check("ADR 0164 I1: only the current edition paints", calls.at(-1)?.path === files[1].path
    && calls.at(-1)?.face === 3 && calls.at(-1)?.text === "確定\n"
    && preview().querySelector("canvas")?.width === 1500 && preview().querySelectorAll("canvas").length === 1);
  catalog.destroy();
}

run().then(() => report({ok: true, checks}), error => report({ok: false, checks, error: String(error)}));
