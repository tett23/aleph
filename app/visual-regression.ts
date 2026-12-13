export type Verdict = "unchanged" | "changed" | "added" | "removed" | "uncompared";
export type Image = { readonly path: string; readonly width: number; readonly height: number };
export type Page = {
  readonly input: string; readonly page: number; readonly verdict: Verdict; readonly ciVerdict: Verdict | null;
  readonly beforeHash: string | null; readonly afterHash: string | null;
  readonly before: Image | null; readonly after: Image | null; readonly diff: Image | null;
  readonly region: readonly [number, number, number, number] | null;
};
export type Comparison = {
  readonly id: number;
  readonly source: "report" | "pdf";
  readonly beforeName: string; readonly afterName: string;
  readonly beforeHash: string | null; readonly afterHash: string | null;
  readonly condition: {
    readonly shemVersion: string | null;
    readonly pageBox: string | null;
    readonly dpi: number | null;
    readonly comparisonDpi: number | null;
    readonly color: string | null;
  };
  readonly note: string | null;
  readonly reportedPageCount: number | null;
  readonly pages: readonly Page[];
};
export type Filter = "all" | Verdict;
export type View = {
  index: number; zoom: number; swapped: boolean; mode: "side" | "overlay" | "diff"; opacity: number;
  filter: Filter; highlight: boolean;
};

export const pageVerdict = (page: Page): Verdict => page.ciVerdict ?? page.verdict;

export const imagesUncompared = (page: Page): boolean =>
  page.verdict === "uncompared" || (page.ciVerdict !== null && (!page.before || !page.after));

export const initialView = (comparison: Comparison): View => {
  const firstChange = comparison.pages.findIndex((page) => pageVerdict(page) === "changed");
  return { index: Math.max(firstChange, 0), zoom: 1, swapped: false, mode: "side", opacity: 0.5, filter: "all", highlight: false };
};

export const matches = (page: Page, filter: Filter) =>
  filter === "all" || (filter === "uncompared" ? imagesUncompared(page) : pageVerdict(page) === filter);

export const changePage = (comparison: Comparison, index: number, direction: -1 | 1, filter: Filter) => {
  for (let next = index + direction; next >= 0 && next < comparison.pages.length; next += direction) {
    const page = comparison.pages[next];
    const verdict = pageVerdict(page);
    if (matches(page, filter) && (verdict === "changed" || verdict === "added" || verdict === "removed")) return next;
  }
  return index;
};

export const imageExtent = (page: Page, zoom: number) => ({
  width: Math.ceil(zoom * Math.max(page.before?.width ?? 0, page.after?.width ?? 0, page.diff?.width ?? 0)),
  height: Math.ceil(zoom * Math.max(page.before?.height ?? 0, page.after?.height ?? 0, page.diff?.height ?? 0)),
});

export const regionPosition = (page: Page, zoom: number): [number, number] | null =>
  page.region ? [page.region[0] * zoom, page.region[1] * zoom] : null;
