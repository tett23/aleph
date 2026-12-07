// Check in WebKit that the page preview reads only the pages near the view, keeps
// the frames' size and the scroll position, and swaps only when the pages in
// view are decoded (Aleph ADR 0187 I1, I2, I3).
import { api } from "../api.ts";
import { gap, RELEASE } from "../preview/page-loader.ts";
import { PAGE_FAILED, preparePages } from "../preview/render.ts";

const pane = document.querySelector<HTMLElement>("main")!;
const result = document.querySelector<HTMLElement>("#result")!;
const size = { inches: 1, height: 1.4 };
const COUNT = 300;

const png = async (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const paint = canvas.getContext("2d")!;
  paint.fillStyle = "#888";
  paint.fillRect(0, 0, width, height);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((value) => value ? resolve(value) : reject(Error("Could not encode PNG")));
  });
  return blob.arrayBuffer();
};

const tauri = { transformCallback: () => 1, invoke: async () => 1 };
if (!("__TAURI_INTERNALS__" in window)) Object.defineProperty(window, "__TAURI_INTERNALS__", { value: tauri });

type Channel = { postMessage(data: string): void };
const bridge = (window as Window & { webkit?: { messageHandlers: { report: Channel } } }).webkit?.messageHandlers;

const settle = async () => {
  for (let i = 0; i < 2; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
  await new Promise((resolve) => setTimeout(resolve, 20));
};
const figures = () => [...pane.querySelectorAll<HTMLElement>("figure.page")];
const inView = () => {
  const frame = pane.getBoundingClientRect();
  return figures().flatMap((f, i) => {
    const r = f.getBoundingClientRect();
    return r.bottom >= frame.top && r.top <= frame.bottom ? [i] : [];
  });
};
const holding = () => figures().flatMap((f, i) => f.querySelector("img")?.getAttribute("src")?.startsWith("blob:") ? [i] : []);
const heights = () => figures().map((f) => f.getBoundingClientRect().height);
const problems: string[] = [];
const expect = (ok: boolean, message: string) => { if (!ok) problems.push(message); };

try {
  const image = await png(100, 140);
  const failing = new Set<string>();
  api.readBytes = async (path) => {
    if (failing.has(path)) throw new Error(`cannot read ${path}`);
    return image;
  };
  const paths = (version: string) => Array.from({ length: COUNT }, (_, i) => `/rendered/${version}/${i + 1}.png`);

  // the first version, swapped in with the pages in view decoded
  const first = await preparePages(pane, paths("a"), () => 1, size);
  await first.mount();
  const atSwap = inView();
  expect(atSwap.length > 0, "ADR 0187 I3: no page in view after the swap");
  for (const i of atSwap) {
    const img = figures()[i].querySelector("img")!;
    expect(img.complete && img.naturalWidth === 100, `ADR 0187 I3: page ${i + 1} in view was not decoded at the swap`);
  }
  await settle();
  const sized = heights();
  expect(sized.every((h) => h > 0 && Math.abs(h - sized[0]) < 0.5), "ADR 0187 I2: the frames do not share the page's size before their images");
  expect(holding().length <= atSwap.length + 2, `ADR 0187 I1: the top of a ${COUNT}-page manuscript held ${holding().length} pages`);

  // scroll to the end: far pages are given back; frames and the scroll position stay
  const end = pane.scrollHeight - pane.clientHeight;
  const stops = [...Array.from({ length: Math.ceil(end / 2400) }, (_, k) => k * 2400), end];
  for (const y of stops) {
    pane.scrollTop = y;
    await settle();
    expect(Math.abs(pane.scrollTop - y) < 1, `ADR 0187 I2: the scroll position moved from ${y} to ${pane.scrollTop}`);
    const view = inView();
    const shown = { first: Math.min(...view), last: Math.max(...view) };
    for (const i of holding()) expect(gap(i, shown) < RELEASE, `ADR 0187 I1: page ${i + 1} held ${gap(i, shown)} pages from the view at ${y}`);
    expect(heights().every((h, i) => Math.abs(h - sized[i]) < 0.5), `ADR 0187 I2: a frame changed its size at ${y}`);
  }
  expect(!holding().includes(0), "ADR 0187 I1: the first page was not given back at the end");

  // back to the top; a page out of view fails after the swap
  pane.scrollTop = 0;
  await settle();
  const second = paths("b");
  failing.add(second[4]);
  const next = await preparePages(pane, second, () => 1, size);
  await next.mount();
  first.dispose();
  pane.scrollTop = 0;
  await settle();
  pane.scrollTop = figures()[4].offsetTop - 18;
  await settle();
  expect(figures()[4].querySelector(".page-failed")?.textContent === PAGE_FAILED, "ADR 0187 I3: the failed page does not say so");
  expect(holding().includes(5) && holding().includes(3), "ADR 0187 I3: the pages around the failed one are not shown");

  // a page in view fails: nothing is swapped
  pane.scrollTop = 0;
  await settle();
  const before = pane.querySelector(".pview");
  const third = paths("c");
  failing.add(third[0]);
  const refused = await preparePages(pane, third, () => 1, size).then(() => false, () => true);
  expect(refused, "ADR 0187 I3: a page in view that failed did not stop the swap");
  expect(pane.querySelector(".pview") === before, "ADR 0187 I3: the shown pages were replaced after a failure");
  next.dispose();
  result.textContent = JSON.stringify({ ok: problems.length === 0, problems });
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, error: String(error), problems });
}
bridge?.report.postMessage(result.textContent);
