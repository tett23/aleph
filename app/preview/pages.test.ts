import { test } from "node:test";
import assert from "node:assert/strict";
import {
  autoDpi, createPagesSlots, detailDpi, drawnInches, lengthInches, pageHeightInches, pageInches, pageRoom, pagesFolder, pdfBuildArgs, pdfOutputDir, pixelExact, renderArgs,
  type DpiInput, type PagesPlace,
} from "./pages.ts";

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-3, `${a} ≈ ${b}`);

test("lengths in Golem's units", () => {
  near(lengthInches("25.4mm")!, 1);
  near(lengthInches("72pt")!, 1);
  near(lengthInches("4Q")!, 1 / 25.4);
  near(lengthInches("4H")!, 1 / 25.4);
  near(lengthInches("5.5in")!, 5.5);
  assert.equal(lengthInches("3zw"), null);
});

test("the page width: a named size, plus the bleed on both sides", () => {
  near(pageInches('[page]\nsize = "A6"\nbleed = "3mm"\n\n[page.grid]\ncharacters = 38\n'), 111 / 25.4);
  near(pageInches('[page]\nsize = "A5"\n'), 148 / 25.4);
  near(pageInches('[page]\nsize = "四六判"\n'), 127 / 25.4);
  near(pageInches('[page]\nsize = "mass-market"\n'), 4.25);
});

test("the page width: a size written as dimensions", () => {
  near(pageInches('[page]\nsize = { width = "5.5in", height = "8.5in" }\n'), 5.5);
  near(pageInches('[page]\nsize = { height = "210mm", width = "148mm" }\nbleed = "0mm"\n'), 148 / 25.4);
});

test("the page width: the sum of the panels of a size", () => {
  const jacket = 'size = { panels = ["80mm", "127mm", "19mm", "127mm", "80mm"], height = "188mm" }';
  near(pageInches(`[page]\n${jacket}\nbleed = "3mm"\n`), 439 / 25.4);
  near(pageHeightInches(`[page]\n${jacket}\nbleed = "3mm"\n`), 194 / 25.4);
  near(pageInches('[page]\nsize = { height = "8in", panels = [ "1in", \'72pt\', "4Q" ] } # a slip\n'), 2 + 1 / 25.4);
  near(pageInches('[page]\nsize = { panels = ["5in"], height = "8in" }\n'), 5);
  // a line for each panel
  const long = '[page]\nsize = { height = "8in", panels = [\n  "1in", # the flap, "9in" before\n  "2in",\n] }\nbleed = "1in"\n';
  near(pageInches(long), 5);
  near(pageHeightInches(long), 10);
  for (const none of ['[]', '["80mm", "wide"]', '["80mm", 127]', '"80mm"'])
    near(pageInches(`[page]\nsize = { panels = ${none}, height = "188mm" }\n`), 148 / 25.4);
});

test("without a size, A5 is assumed; a size outside [page] is not read", () => {
  near(pageInches(""), 148 / 25.4);
  near(pageInches('[headings.1]\nsize = "A6"\n'), 148 / 25.4);
});

test("ADR 0187 I2: the page height for the frame, a named size or dimensions, plus the bleed", () => {
  near(pageHeightInches('[page]\nsize = "A6"\nbleed = "3mm"\n'), 154 / 25.4);
  near(pageHeightInches('[page]\nsize = "菊判"\n'), 220 / 25.4);
  near(pageHeightInches('[page]\nsize = "mass-market"\n'), 6.875);
  near(pageHeightInches('[page]\nsize = { width = "5.5in", height = "8.5in" }\n'), 8.5);
  near(pageHeightInches('[page]\nsize = { height = "210mm", width = "148mm" }\n'), 210 / 25.4);
  near(pageHeightInches(""), 210 / 25.4);
});

const A5 = 148 / 25.4;
const SLIDE = 320 / 25.4;
/** What shem draws across a page: the size times the dpi, rounded up. */
const drawn = (inches: number, dpi: number) => Math.ceil(inches * dpi - 1e-9);

test("ADR 0349 I1, I2: the automatic dpi is rounded down, so the image fits the page's room", () => {
  const cases: [string, DpiInput, number, number][] = [
    ["A5", { width: 960, ratio: 1, zoom: 1, inches: A5 }, 158, 921],
    ["A5 at twice the pixels", { width: 960, ratio: 2, zoom: 1, inches: A5 }, 317, 1848],
    ["A5 at one and a half", { width: 960, ratio: 1.5, zoom: 1, inches: A5 }, 237, 1381],
    ["A5 zoomed out", { width: 960, ratio: 1, zoom: 0.5, inches: A5 }, 79, 461],
    ["A5 side by side", { width: 960, ratio: 1, zoom: 1, inches: A5, facing: true }, 78, 455],
    ["exactly the room", { width: 461, ratio: 1, zoom: 1, inches: 4.25 }, 100, 425],
    ["one pixel less", { width: 460, ratio: 1, zoom: 1, inches: 4.25 }, 99, 421],
    ["a slide at half", { width: 960, ratio: 1, zoom: 0.5, inches: SLIDE }, 36, 454],
  ];
  for (const [name, input, dpi, pixels] of cases) {
    assert.equal(autoDpi(input), dpi, name);
    assert.equal(drawn(input.inches, dpi), pixels, name);
    assert.ok(pixels <= pageRoom(input), name);
    assert.ok(pixelExact(input, dpi), name);
    assert.ok(!pixelExact(input, dpi + 1) && !pixelExact(input, dpi - 1), name);
  }
});

test("ADR 0349 I2: an image is never wider than its room, and narrower by less than the page's inches", () => {
  for (const inches of [A5, 154 / 25.4, 105 / 25.4, SLIDE, 4.25, 8.27])
    for (let width = 200; width <= 1800; width += 7)
      for (const ratio of [1, 1.25, 1.5, 2])
        for (const zoom of [0.3, 0.8, 1, 1.25, 4])
          for (const facing of [false, true]) {
            const input = { width, ratio, zoom, inches, facing };
            const dpi = autoDpi(input);
            assert.ok(Number.isInteger(dpi) && dpi >= 36 && dpi <= 1200);
            if (!pixelExact(input, dpi)) {
              assert.ok(dpi === 36 || dpi === 1200, JSON.stringify(input));
              continue;
            }
            const spare = pageRoom(input) - drawn(inches, dpi);
            assert.ok(spare >= 0 && spare < inches, `${JSON.stringify(input)}: ${spare}`);
          }
});

test("ADR 0349 I3: the dpi stops at 36 and 1200, where the image is scaled", () => {
  const small = { width: 960, ratio: 1, zoom: 0.49, inches: SLIDE };
  assert.equal(autoDpi(small), 36);
  assert.equal(pixelExact(small, 36), false);
  const large = { width: 1500, ratio: 2, zoom: 4, inches: 105 / 25.4 };
  assert.equal(autoDpi(large), 1200);
  assert.equal(pixelExact(large, 1200), false);
});

test("ADR 0349 I3: a width that is not known counts as 500 px", () => {
  assert.equal(autoDpi({ width: 0, ratio: 1, zoom: 1, inches: A5 }), 79);
});

test("ADR 0349 I3: a dpi fixed in the settings stays whatever the width, the zoom and the screen", () => {
  for (const width of [0, 300, 960]) for (const zoom of [0.3, 1, 4]) for (const ratio of [1, 2]) {
    const input = { width, ratio, zoom, inches: A5, fixed: 600 };
    assert.equal(autoDpi(input), 600);
    assert.equal(pixelExact(input, 600), false);
  }
});

// docs/adr/0349: the page's width is made sure of from the images
test("the images drawn correct a page width that is wrong by two pixels or more", () => {
  const size = (width: number) => ({ width, height: 1000 });
  assert.equal(drawnInches(8.27, [size(918)], 111), 8.27);
  assert.equal(drawnInches(8.27, [size(919)], 111), 8.27);
  assert.equal(drawnInches(8.27, [size(647)], 111), 647 / 111);
  assert.equal(drawnInches(8.27, [size(647), size(918), size(647)], 111), 8.27);
  assert.equal(drawnInches(A5, [size(921), size(1307)], 158), 1307 / 158);
  assert.equal(drawnInches(A5, null, 158), A5);
});

// docs/adr/0349: 分版 and the 3D book are never coarser than a single page at 100 %
test("what shows the PDF itself gets at least the dpi of a single page at 100 %", () => {
  const input = { width: 960, ratio: 1, zoom: 0.5, inches: A5, facing: true };
  assert.equal(detailDpi(input, 39), 158);
  assert.equal(detailDpi({ ...input, zoom: 4 }, 634), 634);
  assert.equal(detailDpi({ ...input, fixed: 72 }, 72), 72);
});

test("ADR 0203 I1: shem render gets a whole dpi and paths that never read as options", () => {
  assert.deepEqual(renderArgs("a.pdf", "/tmp/out", 150.5), ["render", "--dpi", "151", "./a.pdf", "/tmp/out"]);
  assert.deepEqual(renderArgs("/w/a.pdf", "out", 144), ["render", "--dpi", "144", "/w/a.pdf", "./out"]);
  assert.deepEqual(renderArgs("a.pdf", "out", 36.4), ["render", "--dpi", "36", "./a.pdf", "./out"]);
  assert.deepEqual(renderArgs("a.pdf", "out", 72, "media", 4), ["render", "--dpi", "72", "--pages", "1-4", "./a.pdf", "./out"]);
});

test("ADR 0287 I2: pdfOutputDir and pdfBuildArgs isolate pdf:<name> under build/pdf-outputs/<name>", () => {
  assert.equal(pdfOutputDir("/p", "pdf"), "/p/build/pdf");
  assert.equal(pdfOutputDir("/p", "pdf:bunko"), "/p/build/pdf-outputs/bunko");
  assert.equal(pdfOutputDir("/p", "pdf", "galley"), "/p/build/galley");
  assert.deepEqual(pdfBuildArgs("pdf"), ["build", "--target", "pdf", "--format", "json"]);
  assert.deepEqual(pdfBuildArgs("pdf:bunko"), ["build", "--target", "pdf:bunko", "--format", "json"]);
  assert.deepEqual(pdfBuildArgs("pdf", "galley"), ["build", "--galley", "--format", "json"]);
});

test("ADR 0353 I7: each kind, PDF output and number draws into a folder of its own", () => {
  // "pdf:an" and "pdf:c0" are alike to a hash that multiplies by 31
  const targets = ["pdf", "pdf:a", "pdf:an", "pdf:c0", "pdf:bunko", "pdf:pdf"] as const;
  const places: PagesPlace[] = [0, 1].flatMap((slot) => [
    ...targets.map((target) => ({ mode: "final" as const, target, slot })),
    { mode: "galley" as const, target: "pdf" as const, slot },
  ]);
  const names = ["/w/one", "/w/two"].flatMap((project) => places.map((place) => pagesFolder(project, place)));
  assert.equal(new Set(names).size, names.length);
  // Rust takes only a plain name
  for (const name of names) assert.match(name, /^[a-z0-9-]+$/);
  assert.equal(pagesFolder("/w/one", places[0]), names[0]);
});

test("ADR 0353 I7: the numbers of each kind and PDF output take turns on their own", () => {
  const slots = createPagesSlots();
  const at = (mode: "final" | "galley", target: "pdf" | "pdf:a") => slots.next("/w", mode, target);
  assert.equal(at("final", "pdf"), 0);
  // a drawing that was stopped is not kept, so its folder is drawn into again
  assert.equal(at("final", "pdf"), 0);
  slots.keep("/w", { mode: "final", target: "pdf", slot: 0 });
  assert.deepEqual([at("final", "pdf"), at("galley", "pdf"), at("final", "pdf:a")], [1, 0, 0]);
  slots.keep("/w", { mode: "final", target: "pdf:a", slot: 0 });
  slots.keep("/w", { mode: "final", target: "pdf", slot: 1 });
  assert.deepEqual([at("final", "pdf"), at("final", "pdf:a")], [0, 1]);
});
