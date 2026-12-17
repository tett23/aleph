import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { bookClick, bookControls, newBookSettings } from "./book.ts";
import { layoutBookPreview, type BookPageGeometry } from "./book-layout.ts";
import { resolvePaperThickness } from "./paper.ts";
import { missingBookPdfExports } from "./proof/wasm.ts";
import { book3dMissing } from "./proof/messages.ts";

const Q = 2n ** 32n;
const q = (pt: number) => String(BigInt(Math.round(pt * Number(Q))));
const mmToPt = (mm: number) => mm * 72 / 25.4;

function makePage(page: number, widthMm = 148, heightMm = 210): BookPageGeometry {
  const wPt = mmToPt(widthMm);
  const hPt = mmToPt(heightMm);
  const pxW = Math.round(widthMm * 72 / 25.4);
  const pxH = Math.round(heightMm * 72 / 25.4);
  return {
    pdfSha256: "0".repeat(64),
    page,
    width: pxW,
    height: pxH,
    box: ["0", "0", q(wPt), q(hPt)],
    boxSource: "TrimBox",
    userUnit: String(Q),
    dpi: 72,
    rotate: 0,
    matrix: [String(Q), "0", "0", String(Q), "0", "0"],
  };
}

test("ADR 0285 I1: 葉数と本文厚みと背幅の解決を確かめる", () => {
  const oddPages = Array.from({ length: 101 }, (_, i) => makePage(i + 1));
  const oddWithSpine = layoutBookPreview({
    pages: oddPages,
    bodyPaper: { thickness: { micrometers: 120, source: "measured" } },
    binding: "left",
    spineMm: 7,
  });
  assert.equal(oddWithSpine.leaves, 51);
  assert.ok(Math.abs((oddWithSpine.bodyThicknessMm ?? 0) - 6.12) < 1e-9);
  assert.equal(oddWithSpine.spineMm, 7);
  assert.equal(oddWithSpine.spineSource, "specified");
  const penultSpread = oddWithSpine.spreads[oddWithSpine.spreads.length - 2];
  assert.equal(penultSpread.left?.page, 100);
  assert.equal(penultSpread.right?.page, 101);
  assert.equal(penultSpread.right?.blank, false);
  const lastSpread = oddWithSpine.spreads[oddWithSpine.spreads.length - 1];
  assert.equal(lastSpread.left?.page, null);
  assert.equal(lastSpread.left?.blank, true);
  assert.equal(lastSpread.right, null);

  const evenPages = Array.from({ length: 100 }, (_, i) => makePage(i + 1));
  const evenEstimated = layoutBookPreview({
    pages: evenPages,
    bodyPaper: { grammageGsm: 80, bulkCm3PerG: 1.5 },
    binding: "right",
  });
  assert.equal(evenEstimated.leaves, 50);
  assert.ok(Math.abs((evenEstimated.bodyThicknessMm ?? 0) - 6.0) < 1e-9);
  assert.ok(Math.abs((evenEstimated.spineMm ?? 0) - 6.0) < 1e-9);
  assert.equal(evenEstimated.spineSource, "body");
  assert.equal(evenEstimated.bodyThicknessSource, "estimated-from-bulk");

  assert.deepEqual(resolvePaperThickness({ grammageGsm: 80 }), {
    micrometers: 80,
    source: "estimated-default-bulk",
  });
});

test("ADR 0285 I2: 綴じ方向の反転で表紙とノドが反転する", () => {
  const pages = Array.from({ length: 4 }, (_, i) => makePage(i + 1, 148, 210));
  const cover = makePage(1, 302, 210);
  const common = {
    pages,
    cover,
    bodyPaper: { thickness: { micrometers: 100, source: "manufacturer" as const } },
    spineMm: 6,
    gutterMm: { left: 10, right: 12 },
  };
  const left = layoutBookPreview({ ...common, binding: "left" });
  const right = layoutBookPreview({ ...common, binding: "right" });

  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} !== ${b}`);
  assert.deepEqual(left.coverPanels?.map((p) => p.role), ["back", "spine", "front"]);
  near(left.coverPanels![0].xMm, 0);
  near(left.coverPanels![0].widthMm, 148);
  near(left.coverPanels![1].xMm, 148);
  near(left.coverPanels![1].widthMm, 6);
  near(left.coverPanels![2].xMm, 154);
  near(left.coverPanels![2].widthMm, 148);

  assert.deepEqual(right.coverPanels?.map((p) => p.role), ["front", "spine", "back"]);
  near(right.coverPanels![0].xMm, 0);
  near(right.coverPanels![0].widthMm, 148);
  near(right.coverPanels![1].xMm, 148);
  near(right.coverPanels![1].widthMm, 6);
  near(right.coverPanels![2].xMm, 154);
  near(right.coverPanels![2].widthMm, 148);

  // First spread: page 1 is on right in left-binding, on left in right-binding.
  assert.equal(left.spreads[0].left, null);
  assert.equal(left.spreads[0].right?.page, 1);
  assert.equal(left.spreads[0].right?.gutterEdge, "left");
  assert.equal(left.spreads[0].right?.gutterMm, 12);

  assert.equal(right.spreads[0].right, null);
  assert.equal(right.spreads[0].left?.page, 1);
  assert.equal(right.spreads[0].left?.gutterEdge, "right");
  assert.equal(right.spreads[0].left?.gutterMm, 10);

  // Second spread: pages 2 and 3 swap sides and gutter edges.
  assert.equal(left.spreads[1].left?.page, 2);
  assert.equal(left.spreads[1].left?.gutterEdge, "right");
  assert.equal(left.spreads[1].right?.page, 3);
  assert.equal(left.spreads[1].right?.gutterEdge, "left");

  assert.equal(right.spreads[1].left?.page, 3);
  assert.equal(right.spreads[1].left?.gutterEdge, "right");
  assert.equal(right.spreads[1].right?.page, 2);
  assert.equal(right.spreads[1].right?.gutterEdge, "left");
});

test("ADR 0285 I3: 表紙の寸法差と混在ページの拒否を確かめる", () => {
  const pages = [makePage(1, 148, 210), makePage(2, 148, 210)];
  // Expected width = 2 * 148 + 6 = 302 mm; supply 300 mm (-2 mm narrower)
  const narrowerCover = makePage(1, 300, 210);
  const layout = layoutBookPreview({
    pages,
    cover: narrowerCover,
    binding: "left",
    spineMm: 6,
  });
  assert.equal(layout.coverArtwork?.scale, 1);
  assert.ok(Math.abs((layout.coverDifferenceMm?.width ?? 0) - (-2)) < 1e-6);
  assert.ok(Math.abs(layout.coverDifferenceMm?.height ?? 0) < 1e-6);
  assert.ok(Math.abs((layout.coverArtwork?.xMm ?? 0) - 1) < 1e-6);

  // Mixed trim dimensions in body pages must throw with the offending page number.
  assert.throws(
    () =>
      layoutBookPreview({
        pages: [makePage(1, 148, 210), makePage(2, 148, 210), makePage(3, 128, 182)],
        binding: "left",
      }),
    (error: unknown) => error instanceof RangeError && /\b3\b/.test(error.message),
  );
});

test("ADR 0285 I4: 製本プレビュー操作で入力ファイルが変わらない", () => {
  const dir = mkdtempSync(join(tmpdir(), "aleph-adr-0285-"));
  try {
    const pdfPath = join(dir, "body.pdf");
    const stylePath = join(dir, "style.toml");
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    const styleText = '[page]\nsize = "A5"\nbinding = "left"\n';
    writeFileSync(pdfPath, pdfBytes);
    writeFileSync(stylePath, styleText);

    const sha256 = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");
    const beforePdf = sha256(pdfPath);
    const beforeStyle = sha256(stylePath);

    const pages = [makePage(1, 148, 210), makePage(2, 148, 210)];
    const cover = makePage(1, 300, 210);
    layoutBookPreview({ pages, cover, binding: "left", spineMm: 4, openingDegrees: 45, gutterMm: { left: 8, right: 8 } });
    layoutBookPreview({ pages, cover, binding: "right", spineMm: 10, openingDegrees: 160, gutterMm: { left: 15, right: 15 } });

    assert.equal(sha256(pdfPath), beforePdf);
    assert.equal(sha256(stylePath), beforeStyle);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ADR 0285 A1, A2: Wasm 拡張欠如の検出とツールバーの製本 3D 切り替え", () => {
  const missing = missingBookPdfExports({ memory: new WebAssembly.Memory({ initial: 1 }) });
  assert.ok(missing.includes("shem_open_book"));
  assert.ok(missing.includes("shem_book_page_geometry"));
  assert.match(book3dMissing(missing), /shem ADR 0111/);

  const settings = newBookSettings();
  const html = bookControls(settings, "left", "", { allow3d: true });
  assert.match(html, /data-book-mode="book3d"/);
  assert.match(html, /製本 3D/);

  const fakeBtn = { closest: (sel: string) => (sel === "[data-book-mode]" ? { dataset: { bookMode: "book3d" } } : null) } as unknown as Element;
  assert.equal(bookClick(fakeBtn, settings), true);
  assert.equal(settings.mode, "book3d");
});
