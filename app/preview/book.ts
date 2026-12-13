// The physical layout and gutter guide of the page preview (ADR 0271).

export type Binding = "left" | "right";
export type BookSettings = {
  mode: "single" | "facing";
  binding: Binding | null;
  gutter: boolean;
  gutterWidth: number | null;
};

export const newBookSettings = (): BookSettings => ({ mode: "single", binding: null, gutter: false, gutterWidth: null });

/** The physical slot of the page at the zero-based index; traversal always follows the input order. */
export const pagePlacement = (index: number, binding: Binding): { row: number; side: Binding } => ({
  row: Math.floor((index + 1) / 2) + 1,
  side: index % 2 === (binding === "left" ? 0 : 1) ? "right" : "left",
});

export const readGutterWidth = (value: string): number | null => {
  const decimal = /^\d*\.?\d+$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isFinite(decimal) && decimal > 0 ? decimal : null;
};

/** A visual guide scaled from the physical width; it does not inspect the page contents. */
export const gutterBand = (index: number, binding: Binding, width: number | null, trimWidth: number) =>
  width && trimWidth > 0 ? {
    edge: pagePlacement(index, binding).side === "left" ? "right" : "left",
    percent: Math.min(100, width / trimWidth * 100),
  } : null;

export const bookView = (settings: BookSettings, projectBinding: Binding | null) => {
  const binding = settings.binding ?? projectBinding;
  const facing = settings.mode === "facing" && binding !== null;
  const guide = settings.gutter && binding !== null && settings.gutterWidth !== null;
  const status = settings.gutter
    ? "未検査（要素の配置データがありません）"
      + (!binding ? "。綴じ方向を選んでください。" : settings.gutterWidth === null ? "。ノドの幅を指定してください。" : "")
    : "";
  return { binding, facing, guide, trim: facing || guide, status };
};

export type BookView = ReturnType<typeof bookView>;

export const bookControls = (settings: BookSettings, projectBinding: Binding | null, issue = "") => {
  const view = bookView(settings, projectBinding);
  const binding = view.binding;
  const option = (value: Binding, title: string) => '<option value="' + value + '"' + (binding === value ? " selected" : "") + ">" + title + "</option>";
  return '<span class="book-controls" aria-label="ページの表示">'
    + '<button type="button" data-book-mode="single" aria-pressed="' + (settings.mode === "single") + '">単ページ</button>'
    + '<button type="button" data-book-mode="facing" aria-pressed="' + (settings.mode === "facing") + '">見開き</button>'
    + (settings.mode === "facing" || settings.gutter ? '<select data-book-binding aria-label="綴じ方向">'
      + (binding === null ? '<option value="" selected disabled>綴じ方向</option>' : "")
      + option("left", "左綴じ") + option("right", "右綴じ") + '</select>' : "")
    + '<button type="button" data-book-gutter aria-pressed="' + settings.gutter + '">ノドの警告</button>'
    + (settings.gutter ? '<label class="book-width"><input type="number" aria-label="ノドの幅（mm）" placeholder="幅" min="0" step="any" data-book-width value="'
      + (settings.gutterWidth ?? "") + '"> mm</label>' : "")
    + '<small class="book-status" role="status">' + (issue || view.status) + '</small></span>';
};

export const bookClick = (target: Element, settings: BookSettings): boolean => {
  const mode = target.closest<HTMLElement>("[data-book-mode]")?.dataset.bookMode;
  if (mode === "single" || mode === "facing") {
    settings.mode = mode;
    return true;
  }
  if (!target.closest("[data-book-gutter]")) return false;
  settings.gutter = !settings.gutter;
  return true;
};

export const bookChange = (target: HTMLElement, settings: BookSettings): boolean => {
  if (target.hasAttribute("data-book-binding")) {
    const value = (target as HTMLSelectElement).value;
    if (value !== "left" && value !== "right") return false;
    settings.binding = value;
    return true;
  }
  if (!target.hasAttribute("data-book-width")) return false;
  settings.gutterWidth = readGutterWidth((target as HTMLInputElement).value);
  return true;
};
