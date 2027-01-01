// The physical layout and gutter guide of the page preview (ADR 0271, ADR 0285).

import { esc } from "../esc.ts";
import { selectMenuHtml, type SelectOption, type SelectTriggerElement } from "../ui/select-menu.ts";

export type Binding = "left" | "right";
export type BookMode = "single" | "facing" | "book3d";
export type BookSettings = {
  mode: BookMode;
  binding: Binding | null;
  gutter: boolean;
  gutterWidth: number | null;
};

export const newBookSettings = (): BookSettings => ({ mode: "single", binding: null, gutter: false, gutterWidth: null });

/**
 * The physical slot of the page at the zero-based index; traversal always follows the input order.
 * `evenStart`: the first of the pages is an even one of the book, as a sheet's may be (docs/adr/0361).
 */
export const pagePlacement = (index: number, binding: Binding, evenStart = false): { row: number; side: Binding } => ({
  row: Math.floor((index + (evenStart ? 0 : 1)) / 2) + 1,
  side: index % 2 === (binding === "left" ? 0 : 1) !== evenStart ? "right" : "left",
});

export const readGutterWidth = (value: string): number | null => {
  const decimal = /^\d*\.?\d+$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isFinite(decimal) && decimal > 0 ? decimal : null;
};

/** A visual guide scaled from the physical width; it does not inspect the page contents. */
export const gutterBand = (index: number, binding: Binding, width: number | null, trimWidth: number, evenStart = false) =>
  width && trimWidth > 0 ? {
    edge: pagePlacement(index, binding, evenStart).side === "left" ? "right" : "left",
    percent: Math.min(100, width / trimWidth * 100),
  } : null;

/** The pages in their trim could not be drawn, which the spread and the gutter need. */
export const TRIM_FAILED = "error[A03052]: 仕上がりの紙面を描けなかったため、見開きとノドの警告を出せません。「単ページ」に切り替えるか、PDF を作りなおしてから、もう一度選んでください";

export const bookView = (settings: BookSettings, projectBinding: Binding | null) => {
  const binding = settings.binding ?? projectBinding;
  const book3d = settings.mode === "book3d";
  const facing = !book3d && settings.mode === "facing" && binding !== null;
  const guide = !book3d && settings.gutter && binding !== null && settings.gutterWidth !== null;
  const status = !book3d && settings.gutter
    ? "未検査（要素の配置データがありません）"
      + (!binding ? "。綴じ方向を選んでください。" : settings.gutterWidth === null ? "。ノドの幅を指定してください。" : "")
    : "";
  return { binding, facing, guide, book3d, trim: facing || guide, status };
};

export type BookView = ReturnType<typeof bookView>;

export const bookControls = (
  settings: BookSettings,
  projectBinding: Binding | null,
  issue = "",
  options?: { allow3d?: boolean; /** why the 3D book cannot be chosen now */ refused3d?: string | null },
) => {
  const view = bookView(settings, projectBinding);
  const binding = view.binding;
  const option = (value: Binding, title: string): SelectOption => ({ value, label: title, selected: binding === value });
  const is3d = settings.mode === "book3d" && !!options?.allow3d;
  const bindingOptions: SelectOption[] = [
    ...(binding === null ? [{ value: "", label: "綴じ方向", disabled: true, selected: true }] : []),
    option("left", "左綴じ"),
    option("right", "右綴じ"),
  ];
  return '<span class="book-controls" aria-label="ページの表示">'
    + '<button type="button" data-book-mode="single" aria-pressed="' + (settings.mode === "single") + '">単ページ</button>'
    + '<button type="button" data-book-mode="facing" aria-pressed="' + (settings.mode === "facing") + '">見開き</button>'
    + (options?.allow3d ? '<button type="button" data-book-mode="book3d" aria-pressed="' + (settings.mode === "book3d") + '"' + (options.refused3d ? ` title="${esc(options.refused3d)}" disabled` : "") + '>製本 3D</button>' : "")
    + (!is3d ? '<button type="button" data-book-gutter aria-pressed="' + settings.gutter + '">ノドの警告</button>' : "")
    + (!is3d && (settings.mode === "facing" || settings.gutter) ? selectMenuHtml({
      attrs: "data-book-binding",
      ariaLabel: "綴じ方向",
      value: binding ?? "",
      options: bindingOptions,
    }) : "")
    + (!is3d && settings.gutter ? '<label class="book-width"><input type="number" aria-label="ノドの幅（mm）" placeholder="幅" min="0" step="any" data-book-width value="'
      + (settings.gutterWidth ?? "") + '"> mm</label>' : "")
    + '<small class="book-status" role="status">' + (issue || view.status) + '</small></span>';
};

export const bookClick = (target: Element, settings: BookSettings): boolean => {
  const mode = target.closest<HTMLElement>("[data-book-mode]")?.dataset.bookMode;
  if (mode === "single" || mode === "facing" || mode === "book3d") {
    settings.mode = mode;
    return true;
  }
  if (!target.closest("[data-book-gutter]")) return false;
  settings.gutter = !settings.gutter;
  return true;
};

export const bookChange = (target: HTMLElement, settings: BookSettings): boolean => {
  if (target.hasAttribute("data-book-binding")) {
    const value = (target as SelectTriggerElement).value;
    if (value !== "left" && value !== "right") return false;
    settings.binding = value;
    return true;
  }
  if (!target.hasAttribute("data-book-width")) return false;
  settings.gutterWidth = readGutterWidth((target as HTMLInputElement).value);
  return true;
};
