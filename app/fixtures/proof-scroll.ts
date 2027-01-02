// 「分版」 in WebKit (docs/adr/0379): a book of 606 pages scrolls in one column, only the pages that come to
// rest in view are separated, and the preview gets back what was in the middle. The Worker is a fake that
// records the pages and answers with one color for each, so the pixels tell the page and the plate shown.
import { api } from "../api.ts";
import type { PagePlace } from "../preview/page-places.ts";
import { showProof, type ProofTarget } from "../preview/proof/view.ts";
import type { FromWorker, SeparatedPage, ToWorker } from "../preview/proof/proof-worker.ts";

const host = document.querySelector<HTMLElement>("#host")!;
const output = document.querySelector<HTMLOutputElement>("output")!;
const native = window as typeof window & { webkit?: { messageHandlers: Record<string, { postMessage: (value: string) => void }> } };
const checks: string[] = [];
const check = (name: string, pass: boolean, detail?: unknown) => {
  if (!pass) throw new Error(`${name} ${JSON.stringify(detail) ?? ""}`);
  checks.push(name);
};
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const until = async (name: string, done: () => boolean) => {
  for (let i = 0; i < 200; i++) {
    if (done()) return;
    await wait(20);
  }
  throw new Error(`never: ${name}; ${host.querySelector(".proof-side")?.textContent?.slice(0, 200)}`);
};

const WIDTH = 60, HEIGHT = 84;
/** Every page has a spot; its place among the plates differs between odd and even pages. */
const namesOf = (page: number) => ["c", "m", "y", "k", ...(page % 2 ? ["gold", "op"] : ["op", "gold"])];
const separated = (page: number): SeparatedPage => ({
  manifest: {
    width: WIDTH, height: HEIGHT, page, dpi: 144, pdfSha256: "a", profileSha256: "b",
    plates: namesOf(page).map((hex, i) => ({ hex, label: hex, detail: hex, process: i < 4 })),
  },
  planes: namesOf(page).map(() => new Uint16Array(WIDTH * HEIGHT).fill(page)),
  approx: null, supportsPaperColor: true, hasMediaWhite: true,
});

const asked: number[] = [];
let holding = false;
const held: (() => void)[] = [];
const fakeWorker = function (this: Record<string, unknown>) {
  let page = 0;
  this.terminate = () => {};
  this.postMessage = (msg: ToWorker) => {
    if (msg.type === "open") return;
    if (msg.type === "separate") asked.push(page = msg.input.page);
    const rgba = new Uint8Array(WIDTH * HEIGHT * 4).fill(255);
    // red: the page; green: which plates show
    if (msg.type === "confirm") for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = page % 256;
      rgba[i + 1] = msg.proof.visible.reduce((all, on, at) => all + (on ? 1 << at : 0), 0);
    }
    const data: FromWorker = msg.type === "separate" ? { type: "separated", id: msg.id, page: separated(page) }
      : { type: "confirmed", id: msg.id, generation: msg.proof.generation, frame: { rgba, png: Uint8Array.of(1) } };
    const answer = () => (this.onmessage as (e: { data: FromWorker }) => void)({ data });
    if (holding) held.push(answer);
    else setTimeout(answer, 1);
  };
};
(window as unknown as { Worker: unknown }).Worker = fakeWorker;

const png = await new Promise<Blob>((done) => Object.assign(document.createElement("canvas"), { width: WIDTH, height: HEIGHT }).toBlob((b) => done(b!)));
Object.assign(api, {
  proofWasm: async () => new ArrayBuffer(1),
  proofStop: async () => {},
  proofStopUrl: (key: string) => key,
  readBytes: async () => png.arrayBuffer(),
  readText: async () => { throw new Error("no plates.json"); },
});

// the module is inline here, so the Worker's own URL has no base
window.URL = new Proxy(URL, {
  construct: (target, args: [string, string?]) => (URL.canParse(...args) ? new target(...args) : new target("file:///worker.js")),
});
// a page of a file URL has no digests; one PDF needs no more than one key
if (!crypto.subtle) Object.defineProperty(crypto, "subtle", { value: { digest: async () => new ArrayBuffer(32) } });

const COUNT = 606;
const places: PagePlace[] = [];
const open = async (place: PagePlace, over: Partial<ProofTarget> = {}) => {
  asked.length = 0;
  showProof(host, {
    pdf: "/book/book.pdf", dpi: 144, images: Array.from({ length: COUNT }, (_, i) => `${i}.png`),
    sizes: Array.from({ length: COUNT }, () => ({ width: WIDTH, height: HEIGHT })), paper: { width: 5, height: 7 }, place, zoom: 1, ...over,
  }, (left) => places.push(left));
  await until("the pages", () => !!host.querySelector(".proof-page"));
};
const stage = () => host.querySelector<HTMLElement>(".proof-stage")!;
const frame = (page: number) => host.querySelector<HTMLElement>(`.proof-page[data-page="${page}"]`);
const drawn = (page: number) => frame(page)?.dataset.state === "drawn";
const pixel = (page: number) => [...frame(page)!.querySelector("canvas")!.getContext("2d")!.getImageData(5, 5, 1, 1).data.slice(0, 2)];
const button = (act: string) => host.querySelector<HTMLButtonElement>(`[data-act="${act}"]`)!;
const quiet = async () => {
  let before = -1;
  while (before !== asked.length) {
    before = asked.length;
    await wait(250);
  }
};

await open({ page: 40, down: 0.5 });
await until("page 41", () => drawn(40));
await quiet();
check("ADR 0379 I4: the separations start at the page that the preview had in the middle", asked[0] === 40, asked);
check("ADR 0379 I1: of 606 pages, those in view and two on each side have a frame", host.querySelectorAll(".proof-page").length <= 7, host.querySelectorAll(".proof-page").length);
check("ADR 0379 A1: the page number field is gone, and the way back is there", !host.querySelector("[data-act=page]") && !!button("close"));
const { left, width } = frame(40)!.getBoundingClientRect();
const box = stage().getBoundingClientRect();
check("ADR 0379 A1: the page fits the width of the stage", left >= box.left && left + width <= box.right && width > box.width * 0.8 && stage().scrollWidth <= stage().clientWidth, [left, width, box]);

const pageTop = () => frame(40)!.offsetTop;
const step = frame(41)!.offsetTop - pageTop();
button("close").click();
check("ADR 0379 I4: without a scroll, the preview is not moved", places.length === 0, places);

await open({ page: 40, down: 0.5 });
await until("page 41 again", () => drawn(40));
host.querySelectorAll<HTMLElement>("[data-solo]")[5].click();
await until("gold alone on page 41", () => pixel(40)[1] === 1 << namesOf(40).indexOf("gold"));
stage().scrollTop += step;
await until("page 42", () => drawn(41) && /42/.test(host.querySelector(".proof-side")!.textContent!));
await quiet();
check("ADR 0379 I3: the spot shown alone stays alone on the next page, where it is at another place",
  pixel(41)[0] === 41 && pixel(41)[1] === 1 << namesOf(41).indexOf("gold"), pixel(41));

asked.length = 0;
for (let i = 0; i < 40; i++) {
  stage().scrollTop += step * 5;
  await wait(10);
}
await until("page 242", () => drawn(241));
await quiet();
check("ADR 0379 I1, I2: the pages passed without a stop are not separated", asked.every((page) => page >= 239 && page <= 243), asked);

// the seconds of a page that takes long are on the page, not in place of it
holding = true;
stage().scrollTop += step * 10;
await until("the wait", () => /分版しています…（\d+ 秒）/.test(frame(251)?.querySelector(".proof-note")?.textContent ?? ""));
check("ADR 0379 I5: a page that is not separated yet cannot be saved, and the plates stay usable",
  button("save").disabled && !button("all").disabled && !host.querySelector<HTMLInputElement>("[data-plate]")!.disabled);
holding = false;
held.splice(0).forEach((answer) => answer());
await until("page 252", () => drawn(251));
button("close").click();
check("ADR 0379 I4: after a scroll, the preview gets the page that was in the middle", places.length === 1 && places[0].page === 251 && places[0].down > 0.3 && places[0].down < 0.7, places);

const json = JSON.stringify({ ok: true, checks });
output.textContent = json;
native.webkit?.messageHandlers.report.postMessage(json);
