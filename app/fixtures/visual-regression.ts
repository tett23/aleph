import { mountVisualComparison } from "../visual-regression-view.ts";
import type { Comparison } from "../visual-regression.ts";

const host = document.querySelector<HTMLElement>("#comparison")!;
const out = document.querySelector<HTMLElement>("#result")!;
const result: Comparison = {
  reportedPageCount: 2, id: 1, source: "report", beforeName: "基準", afterName: "比較先", beforeHash: null, afterHash: null, note: null,
  condition: { shemVersion: null, pageBox: null, dpi: null, comparisonDpi: null, color: null },
  pages: [
    { input: "冊子", page: 3, verdict: "changed", ciVerdict: "changed", beforeHash: null, afterHash: "a".repeat(64),
      before: { path: "before", width: 650, height: 900 }, after: { path: "after", width: 720, height: 700 },
      diff: { path: "diff", width: 720, height: 900 }, region: [252, 335, 252, 335] },
    { input: "別冊", page: 4, verdict: "added", ciVerdict: "added", beforeHash: null, afterHash: null,
      before: null, after: { path: "after", width: 720, height: 700 }, diff: null, region: null },
  ],
};
const read = (path: string) => new Promise<ArrayBuffer>((resolve, reject) => {
  const canvas = document.createElement("canvas");
  const image = path === "before" ? result.pages[0].before! : path === "after" ? result.pages[0].after! : result.pages[0].diff!;
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (path !== "before") {
    ctx.fillStyle = path === "after" ? "#000000" : "#aa0000";
    ctx.fillRect(252, 335, 1, 1);
  }
  canvas.toBlob(blob => {
    if (!blob) { reject(new Error("Could not create fixture PNG")); return; }
    void blob.arrayBuffer().then(resolve, reject);
  }, "image/png");
});
const query = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
const key = (k: string) => host.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
const cases: string[] = [];
const check = (label: string, truth: boolean) => {
  if (!truth) throw new Error(label);
  cases.push(label);
};
try {
  const dispose = mountVisualComparison(host, result, read);
  const active = () => query<HTMLElement>('[data-page][aria-current="true"]').textContent;
  const headings = () => [...host.querySelectorAll(".visual-image-panel h3")].map(el => el.textContent).join(",");
  const [first, second] = [...host.querySelectorAll<HTMLElement>(".visual-scroll")];
  const images = [...host.querySelectorAll<HTMLImageElement>(".visual-sheet img")];
  await Promise.all(images.map(img => new Promise<void>((resolve, reject) => {
    if (img.complete && img.naturalWidth) resolve();
    else {
      img.addEventListener("load", () => resolve(), { once: true });
      img.addEventListener("error", () => reject(new Error("The cached PNG did not decode")), { once: true });
    }
  })));
  check("ADR 0253 A1: both read-only images decode through their Blob URLs",
    images.length === 2 && images.every(img => img.src.startsWith("blob:") && img.naturalWidth > 0));
  check("ADR 0253 A1: the first changed page is selected", active()?.includes("3 · 変更") === true);
  check("ADR 0253 A1: different trim sizes share the top-left and retain their dimensions",
    query<HTMLImageElement>(".visual-image-panel:first-child img").width === 650
    && query<HTMLImageElement>(".visual-image-panel:last-child img").width === 720);
  key("g");
  check("ADR 0253 A1: the changed pixel and both scroll positions are aligned", first.scrollLeft === 252 && first.scrollTop === 335
    && second.scrollLeft === first.scrollLeft && second.scrollTop === first.scrollTop);
  const zoom = query<HTMLInputElement>("[data-zoom]");
  zoom.value = "200";
  zoom.dispatchEvent(new Event("input"));
  const magnified = query<HTMLElement>(".visual-scroll");
  check("ADR 0253 I1: zoom preserves the source point and the CI verdict", magnified.scrollLeft === 504
    && magnified.scrollTop === 670 && query("[data-page-info]").textContent?.includes("CI の判定 変更") === true
    && query("[data-page-info]").textContent?.includes("a".repeat(64)) === true);
  key("s");
  check("ADR 0253 I1: swapping the sides preserves the source point", headings() === "比較先,基準" && query(".visual-scroll").scrollTop === 670);
  const mode = query<HTMLSelectElement>("[data-mode]");
  mode.value = "overlay";
  mode.dispatchEvent(new Event("change"));
  check("ADR 0253 I1: overlay has both images in one view", host.querySelectorAll(".visual-scroll").length === 1
    && host.querySelectorAll(".visual-sheet img").length === 2);
  mode.value = "diff";
  mode.dispatchEvent(new Event("change"));
  check("ADR 0253 I1: difference view shows the retained CI verdict", host.querySelectorAll(".visual-sheet img").length === 1
    && query("[data-page-info]").textContent?.includes("CI の判定 変更") === true);
  key("]");
  check("ADR 0253 A1: next and previous change use the page list", active()?.includes("4 · 追加") === true);
  check("ADR 0261 I2: an added CI page with one image also shows that the images were not compared",
    query("[data-page-info]").textContent?.includes("CI の判定 追加　画像は未比較") === true);
  key("[");
  check("ADR 0253 A1: keyboard returns to the changed page", active()?.includes("3 · 変更") === true);
  dispose();
  const firstPage = result.pages[0];
  const report: Comparison = {
    ...result, pages: [{ ...firstPage, before: null, diff: null, verdict: "uncompared" }],
  };
  const closeReport = mountVisualComparison(host, report, read);
  check("ADR 0261 I1: legacy report fields explicitly state that conditions and PDF hashes were not recorded",
    host.querySelector(".visual-info")?.textContent?.match(/記録なし/g)?.length === 7);
  check("ADR 0261 I1: the selected report page identifies its 72 dpi PPM hash",
    query("[data-page-info]").textContent?.includes("PPM、72 dpi") === true
    && query("[data-page-info]").textContent?.includes("a".repeat(64)) === true);
  check("ADR 0261 I2, A1: a changed CI page with just one image keeps both statuses",
    active()?.includes("変更") === true && query("[data-page-info]").textContent?.includes("CI の判定 変更") === true
    && query("[data-page-info]").textContent?.includes("画像は未比較") === true);
  closeReport();
  const pdf: Comparison = {
    ...report, source: "pdf", beforeHash: "b".repeat(64), afterHash: "c".repeat(64), reportedPageCount: null,
    condition: { shemVersion: "1.2.3", pageBox: "media", dpi: 150, comparisonDpi: 150, color: "RGB" },
    pages: [{ ...firstPage, ciVerdict: null, afterHash: null }],
  };
  const closePdf = mountVisualComparison(host, pdf, read);
  const inputInfo = () => query(".visual-info").textContent ?? "";
  check("ADR 0261 I1: a fresh PDF comparison shows its own tool, conditions, and PDF hashes",
    inputInfo().includes("1.2.3") && inputInfo().includes("150 dpi") && inputInfo().includes("RGB")
    && inputInfo().includes("b".repeat(64)) && inputInfo().includes("c".repeat(64)));
  closePdf();
  const reopened = mountVisualComparison(host, report, read);
  check("ADR 0261 I1: reopening a report does not inherit metadata from a fresh PDF comparison",
    inputInfo().includes("記録なし") && !inputInfo().includes("1.2.3") && !inputInfo().includes("b".repeat(64)));
  reopened();
  out.textContent = JSON.stringify({ ok: true, cases });
} catch (error) {
  out.textContent = JSON.stringify({ ok: false, error: String(error), cases });
}
const bridge = (window as typeof window & { webkit?: { messageHandlers: { report: { postMessage(message: string): void } } } }).webkit;
bridge?.messageHandlers.report.postMessage(out.textContent ?? "");
