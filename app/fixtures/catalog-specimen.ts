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
    if (command === "inspect_font_specimen") return Promise.resolve({axes: []});
    if (command !== "render_font_specimen") throw new Error(command);
    calls.push(args);
    if (actual && calls.length === 1) return Promise.resolve([actual.pgm]);
    if (args.text === "遅い" && args.path === files[0].path) {
      return new Promise(resolve => { finishOld = resolve; });
    }
    return Promise.resolve(args.text.split("\n").map((line, i) => line ? pixels(1500, i ? 128 : 0) : null));
  },
}});

const files = [
  {id: "andika", family: "Andika", style: "Regular", version: "7.000", path: actual?.font ?? "/specimens/Andika-Regular.ttf", face: 0},
  {id: "next", family: "Next", style: "Regular", version: "2", path: "/specimens/Next.ttc", face: 3},
];
async function run() {
  const cached = new Set<string>();
  const catalog = mountKtavCatalog(root, "catalog", {
    search: async () => ({fonts: files, catalog_available: true}),
    update: async () => "1",
    add: async () => ({font: ""}),
    specimen: async id => {
      cached.add(id);
      return files.find(font => font.id === id)!;
    },
    row: async id => cached.has(id) ? {state: "cached", image: pixels(100, 0)} : {},
  });
  await until(() => find("[data-ktav-font='0']"));
  click("[data-ktav-font='0']");
  click("[data-ktav-specimen]");
  await until(() => preview()?.querySelector("canvas"));
  const cachedRow = () => find("[data-ktav-font='0']");
  await until(() => cachedRow()?.querySelector("canvas"));
  check("A new download immediately refreshes its family drawing and status",
    cachedRow()?.querySelector("[data-ktav-row-status]")?.getAttribute("aria-label") === "見本取得済み");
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
  const beforeComposition = calls.length;
  sample().dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}));
  edit("かくてい", "insertCompositionText");
  await wait(1050);
  check("Composition does not send intermediate text to Sofel", calls.length === beforeComposition);
  sample().value = "確定\n";
  sample().dispatchEvent(new CompositionEvent("compositionend", {bubbles: true, data: "確定"}));
  await wait(100);
  check("The previous Canvas stays visible while the confirmed sample is waiting",
    calls.length === beforeComposition && Boolean(preview().querySelector("canvas")));
  await until(() => preview().getAttribute("aria-label") === "確定\n");
  finishOld!([pixels(10, 0)]);
  await wait(30);
  check("ADR 0164 I1: only the current edition paints", calls.at(-1)?.path === files[1].path
    && calls.at(-1)?.face === 3 && calls.at(-1)?.text === "確定\n"
    && preview().querySelector("canvas")?.width === 1500 && preview().querySelectorAll("canvas").length === 1);
  catalog.destroy();
}

run().then(() => report({ok: true, checks}), error => report({ok: false, checks, error: String(error)}));
