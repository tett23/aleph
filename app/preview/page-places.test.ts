// Where each page is, and which pages have a frame, without the DOM (docs/adr/0351).
import assert from "node:assert/strict";
import test from "node:test";
import { framedPages, middlePlace, pagePlaces, pagesAround, pagesAt, rangeIndices, scrollTopOf, spacers, type PagePlaces, type PlacesInput } from "./page-places.ts";
import { gap, RELEASE } from "./page-loader.ts";
import type { PageFit } from "./page-fit.ts";

const A5 = { width: 148 / 25.4, height: 210 / 25.4 };
const fit = (over: Partial<PageFit> = {}): PageFit => ({ mode: "auto", zoom: 1, ratio: 1, ...over });
const book = (count: number, over: Partial<PlacesInput> = {}): PagePlaces =>
  pagePlaces({ count, width: 960, fit: fit(), paper: A5, sizes: null, facing: null, ...over });
const same = (count: number) => Array.from({ length: count }, () => ({ width: 921, height: 1307 }));
/** Every third page is wider, and every fifth is lower. */
const mixed = (count: number) => Array.from({ length: count }, (_, i) => ({ width: i % 3 === 1 ? 921 : 650, height: i % 5 === 2 ? 700 : 1307 }));

/** Every arrangement the pages can have: the slots, the sizes, the mode, the zoom and the screen. */
const arrangements = (count: number): { name: string; places: PagePlaces; facing: boolean }[] =>
  ([null, "left", "right"] as const).flatMap((facing) => [null, same(count), mixed(count)].flatMap((sizes, kind) =>
    (["exact", "auto", "fixed"] as const).flatMap((mode) => ([[1, 1], [1.37, 1.25], [0.83, 1.5], [1, 2]] as const).map(([zoom, ratio]) => ({
      name: `${facing ?? "single"}, sizes ${kind}, ${mode}, zoom ${zoom}, ratio ${ratio}`,
      facing: facing !== null,
      places: book(count, { facing, sizes, fit: fit({ mode, zoom, ratio }) }),
    })))));

/** The scroll position whose view starts in the middle of a page. */
const middle = (places: PagePlaces, page: number) => {
  const row = places.rows[places.rowOf[page]];
  return row.top + row.height / 2;
};

test("ADR 0351 I1, I2: a book of one page has one frame and no space", () => {
  const places = book(1);
  const framed = framedPages(places, pagesAt(places, 0, 600)!);
  assert.deepEqual(framed, { first: 0, last: 0 });
  assert.deepEqual(spacers(places, framed), { before: 0, after: 0 });
});

test("ADR 0351 I1, I2: at the top, a book of 11 pages has every frame and no space; one of 12 has 11 and the space of a page", () => {
  const eleven = book(11);
  const all = framedPages(eleven, pagesAt(eleven, 0, 600)!);
  assert.deepEqual(all, { first: 0, last: 10 });
  assert.deepEqual(spacers(eleven, all), { before: 0, after: 0 });
  const twelve = book(12);
  const framed = framedPages(twelve, pagesAt(twelve, 0, 600)!);
  assert.deepEqual(framed, { first: 0, last: 10 });
  assert.deepEqual(spacers(twelve, framed), { before: 0, after: twelve.rows[11].height + 26 });
});

test("ADR 0351 I1: page 300 of 606 alone in view has the frames of pages 290 to 310", () => {
  const places = book(606);
  const shown = pagesAt(places, middle(places, 299), 100)!;
  assert.deepEqual(shown, { first: 299, last: 299 });
  assert.deepEqual(framedPages(places, shown), { first: 289, last: 309 });
});

test("ADR 0351 I1: the pages with a frame are those less than 10 pages from the view, and the other page of their rows", () => {
  for (const { name, places, facing } of arrangements(60)) {
    for (let page = 0; page < 60; page++) {
      const shown = pagesAt(places, middle(places, page), 30)!;
      const framed = framedPages(places, shown);
      const rows = new Set(places.rowOf.filter((_, k) => gap(k, shown) < RELEASE));
      places.rowOf.forEach((row, i) =>
        assert.equal(i >= framed.first && i <= framed.last, rows.has(row), `${name}: page ${i + 1} with page ${page + 1} in view`));
      if (!facing) assert.ok(framed.last - framed.first < 21, name);
    }
  }
});

test("ADR 0351 I1: every page with a part in the view is in the range, by its height alone", () => {
  const places = book(40, { sizes: mixed(40), fit: fit({ zoom: 4 }) });
  for (let y = 0; y < places.total; y += 377) {
    const { first, last } = pagesAt(places, y, 800)!;
    places.rows.forEach(({ top, height }, i) => {
      if (top < y + 800 && top + height > y) assert.ok(i >= first && i <= last, `page ${i + 1} at ${y}`);
    });
  }
});

test("ADR 0351 I1: a pane without a height has no range; past the ends and between two pages, the nearest page stands", () => {
  const places = book(5);
  assert.equal(pagesAt(places, 0, 0), null);
  assert.equal(pagesAt(book(0, { sizes: [] }), 0, 600), null);
  assert.deepEqual(pagesAt(places, -300, 100), { first: 0, last: 0 });
  assert.deepEqual(pagesAt(places, places.total + 500, 100), { first: 4, last: 4 });
  const { top, height } = places.rows[1];
  assert.deepEqual(pagesAt(places, top + height + 3, 10), { first: 2, last: 2 });
});

test("ADR 0187 I3, ADR 0351 I1: the pages in view at the top of a pane, before anything is shown", () => {
  const at = (height: number, zoom: number, count = 300) => pagesAt(book(count, { width: 500, fit: fit({ zoom }) }), 0, height);
  // a 464 px wide frame of an A5 page is 658 px tall; 26 px between pages
  assert.deepEqual(at(600, 1), { first: 0, last: 0 });
  assert.deepEqual(at(800, 1), { first: 0, last: 1 });
  assert.deepEqual(at(800, 0.3), { first: 0, last: 3 });
  assert.deepEqual(at(800, 0.3, 2), { first: 0, last: 1 });
});

test("ADR 0351 I2: the spaces and the rows between them add up to the whole, whatever the range", () => {
  for (const { name, places } of arrangements(61)) {
    const sum = (rows: { height: number }[]) => rows.reduce((all, { height }) => all + height + 26, 0);
    for (let page = 0; page < 61; page++) {
      const framed = framedPages(places, { first: page, last: page });
      const { before, after } = spacers(places, framed);
      const [from, to] = [places.rowOf[framed.first], places.rowOf[framed.last]];
      assert.equal(before, sum(places.rows.slice(0, from)), `${name}: before page ${framed.first + 1}`);
      assert.equal(after, sum(places.rows.slice(to + 1)), `${name}: after page ${framed.last + 1}`);
      assert.equal(18 + before + sum(places.rows.slice(from, to + 1)) + after + 18, places.total, name);
      assert.equal(18 + before, places.rows[from].top, name);
    }
  }
});

test("ADR 0351 I2: the frames keep WebKit's steps of 1/64 px, so 606 of them do not drift", () => {
  for (const { name, places } of arrangements(606)) {
    for (const { width, height } of places.frames) assert.ok(Number.isInteger(width * 64) && Number.isInteger(height * 64), `${name}: ${width} x ${height}`);
  }
  const { frames } = book(606, { sizes: same(606), fit: fit({ mode: "exact", ratio: 1.5 }) });
  assert.deepEqual([frames[0].width, frames[0].height], [614, Math.floor((1307 / 1.5) * 64) / 64]);
});

test("ADR 0351 I2: a page takes its size from its image as ADR 0349 says, and its paper when the dpi is fixed", () => {
  const sizes = [{ width: 600, height: 900 }, { width: 900, height: 600 }];
  const of = (mode: PageFit["mode"], over: Partial<PlacesInput> = {}) => book(2, { sizes, fit: fit({ mode }), ...over }).frames;
  assert.deepEqual(of("exact"), [{ left: 180, width: 600, height: 900 }, { left: 30, width: 900, height: 600 }]);
  assert.deepEqual(of("auto"), [{ left: 172, width: 616, height: 924 }, { left: 18, width: 924, height: 616 }]);
  assert.deepEqual(of("fixed", { paper: { width: 2, height: 1 } }), [{ left: 18, width: 924, height: 462 }, { left: 18, width: 924, height: 462 }]);
});

test("ADR 0351 I2: side by side, both pages lie toward the gutter and the higher one sets the row", () => {
  const sizes = [{ width: 400, height: 600 }, { width: 400, height: 500 }, { width: 300, height: 700 }];
  const { rows, rowOf, frames, total } = book(3, { sizes, facing: "left", fit: fit({ mode: "exact" }) });
  assert.deepEqual(rowOf, [0, 1, 1]);
  assert.deepEqual(rows, [{ top: 18, height: 600 }, { top: 644, height: 700 }]);
  // each column has 460 px: 18 to 478, and 482 to 942
  assert.deepEqual(frames.map(({ left }) => left), [482, 78, 482]);
  assert.equal(total, 644 + 700 + 26 + 18);
  assert.deepEqual(book(3, { sizes, facing: "right", fit: fit({ mode: "exact" }) }).frames.map(({ left }) => left), [78, 482, 178]);
});

test("ADR 0351 I6: the place of a page without a frame is the sum of the pages before it", () => {
  const places = book(606, { sizes: mixed(606) });
  assert.equal(places.rows[399].top, 18 + places.frames.slice(0, 399).reduce((all, { height }) => all + height + 26, 0));
  assert.deepEqual(rangeIndices({ first: 3, last: 5 }), [3, 4, 5]);
});

test("ADR 0379 I4: the place in the middle is found again at another size, at the start, inside and at the end", () => {
  const wide = book(40, { sizes: mixed(40) });
  const narrow = book(40, { sizes: mixed(40), width: 660, fit: fit({ zoom: 1.5 }) });
  for (const [page, down] of [[0, 0.5], [17, 0], [17, 0.25], [18, 0.99], [39, 0.5]] as const) {
    const there = scrollTopOf(narrow, middlePlace(wide, scrollTopOf(wide, { page, down }, 600), 600)!, 500);
    const back = middlePlace(narrow, there, 500)!;
    assert.equal(back.page, page);
    assert.ok(Math.abs(back.down - down) < 1e-6, `${page}, ${down}: ${back.down}`);
  }
});

test("ADR 0379 I4: above the first page, between two pages and below the last, the place is in a page", () => {
  const places = book(3);
  assert.deepEqual(middlePlace(places, 0, 10), { page: 0, down: 0 });
  assert.deepEqual(middlePlace(places, places.rows[1].top - 10 - 300, 600), { page: 1, down: 0 });
  assert.deepEqual(middlePlace(places, places.total, 600), { page: 2, down: 1 });
  assert.equal(middlePlace(places, 0, 0), null, "a hidden pane has no place");
  assert.equal(scrollTopOf(places, { page: 0, down: 0 }, 600), 0);
});

test("ADR 0379 I1: a frame is made for the pages in view and two on each side, as far as there are", () => {
  assert.deepEqual(pagesAround({ first: 0, last: 0 }, 2, 1), { first: 0, last: 0 });
  assert.deepEqual(pagesAround({ first: 0, last: 1 }, 2, 606), { first: 0, last: 3 });
  assert.deepEqual(pagesAround({ first: 300, last: 301 }, 2, 606), { first: 298, last: 303 });
  assert.deepEqual(pagesAround({ first: 605, last: 605 }, 2, 606), { first: 603, last: 605 });
});
