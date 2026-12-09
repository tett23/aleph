// Checks ADR 0188 I1 and I2 and ADR 0221 I1 to I4: run `scripts/check-fixtures-webkit.sh` for a macOS WKWebView, or
// open window-buttons.html from the Vite dev server.
// The result is written to #result and to window.windowButtonsResult.
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
const results: string[] = [];
const run = (name: string, test: () => void) => {
  test();
  results.push(name);
};
const root = document.documentElement;
const sidebar = document.querySelector<HTMLElement>(".sidebar")!;
const toolbar = document.querySelector<HTMLElement>(".toolbar")!;
const ribbon = document.querySelector<HTMLElement>(".ribbon")!;
const firstButton = () => toolbar.querySelector<HTMLElement>(".iconbtn")!.getBoundingClientRect();
const px = (value: string) => parseFloat(value);
const end = () => px(getComputedStyle(root).getPropertyValue("--window-buttons-end"));
const bottom = () => px(getComputedStyle(root).getPropertyValue("--window-buttons-bottom"));
const center = document.querySelector<HTMLElement>(".center")!;
const band = () => getComputedStyle(ribbon, "::after");
// a color variable resolved to the computed rgb() through a probe element
const color = (variable: string) => {
  const probe = document.createElement("div");
  probe.style.background = `var(${variable})`;
  ribbon.parentElement!.append(probe);
  const value = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return value;
};
// the band's rectangle in the viewport, from the ribbon's padding box and the pseudo-element's offsets
const bandRect = () => {
  const r = ribbon.getBoundingClientRect();
  const s = getComputedStyle(ribbon);
  const paddingLeft = r.left + px(s.borderLeftWidth);
  const paddingRight = r.right - px(s.borderRightWidth);
  const b = band();
  const top = r.top + px(s.borderTopWidth) + px(b.top);
  return { left: paddingLeft + px(b.left), right: paddingRight - px(b.right), top, bottom: top + px(b.height) };
};
const bandShown = () => band().content !== "none" && band().display !== "none";

const main = () => {
  results.length = 0;
  sidebar.classList.add("hidden");
  run("ADR 0188 I1: with the sidebar closed, the toolbar's first button starts right of --window-buttons-end", () => {
    check(end() > 0, "--window-buttons-end is set");
    check(firstButton().left > end(), `first button ${firstButton().left} > ${end()}`);
    check(px(getComputedStyle(ribbon).paddingTop) === bottom() + 8, "the ribbon's top is --window-buttons-bottom + 8px");
  });
  run("ADR 0188 I1: the toolbar follows a wider --window-buttons-end", () => {
    root.style.setProperty("--window-buttons-end", "120px");
    check(firstButton().left > 120, `first button ${firstButton().left} > 120`);
    root.style.removeProperty("--window-buttons-end");
  });
  run("ADR 0188 I2: in fullscreen, the toolbar's left padding and the ribbon's top are 10px", () => {
    root.classList.add("fullscreen");
    check(getComputedStyle(toolbar).paddingLeft === "10px", `toolbar ${getComputedStyle(toolbar).paddingLeft}`);
    check(getComputedStyle(ribbon).paddingTop === "10px", `ribbon ${getComputedStyle(ribbon).paddingTop}`);
    root.classList.remove("fullscreen");
  });
  run("ADR 0221 I1: outside fullscreen, the band covers the ribbon's right border from the top to --window-buttons-bottom + 4px", () => {
    sidebar.classList.add("hidden");
    const r = ribbon.getBoundingClientRect();
    check(px(getComputedStyle(ribbon).borderRightWidth) === 1, "the ribbon keeps its 1px right border");
    check(bandShown(), `the band is drawn (content ${band().content}, display ${band().display})`);
    const b = bandRect();
    check(b.top <= 0, `the band starts at the window's top (${b.top})`);
    check(b.bottom === bottom() + 4, `the band ends at --window-buttons-bottom + 4px (${b.bottom})`);
    check(b.left <= r.left && b.right >= r.right, `the band spans the ribbon with its border (${b.left}-${b.right} over ${r.left}-${r.right})`);
    check(document.elementsFromPoint(r.right - 0.5, bottom())[0] === ribbon, "nothing but the ribbon is drawn over the border in the band");
    check(band().pointerEvents === "none", "the band leaves the clicks and the drag region to the ribbon");
  });
  run("ADR 0221 I2: with the sidebar closed, the band has the center's background", () => {
    sidebar.classList.add("hidden");
    check(band().backgroundColor === getComputedStyle(center).backgroundColor, `band ${band().backgroundColor} = center ${getComputedStyle(center).backgroundColor}`);
    check(band().backgroundColor === color("--bg"), "the band is --bg");
  });
  run("ADR 0221 I2: with the sidebar open, the band has the sidebar's background", () => {
    sidebar.classList.remove("hidden");
    check(bandShown(), "the band is drawn with the sidebar open");
    check(band().backgroundColor === getComputedStyle(sidebar).backgroundColor, `band ${band().backgroundColor} = sidebar ${getComputedStyle(sidebar).backgroundColor}`);
    check(band().backgroundColor === color("--lib"), "the band is --lib");
  });
  run("ADR 0221 I2: in the dark theme, the band follows the dark --bg and --lib", () => {
    document.body.classList.add("theme-dark");
    try {
      sidebar.classList.add("hidden");
      check(band().backgroundColor === getComputedStyle(center).backgroundColor, `band ${band().backgroundColor} = dark center ${getComputedStyle(center).backgroundColor}`);
      check(band().backgroundColor !== "rgb(255, 255, 255)", "the dark band is not the light --bg");
      sidebar.classList.remove("hidden");
      check(band().backgroundColor === getComputedStyle(sidebar).backgroundColor, `band ${band().backgroundColor} = dark sidebar ${getComputedStyle(sidebar).backgroundColor}`);
    } finally {
      document.body.classList.remove("theme-dark");
    }
  });
  run("ADR 0221 I3: below the band, the ribbon is --bg-2 with its right border", () => {
    sidebar.classList.add("hidden");
    check(getComputedStyle(ribbon).backgroundColor === color("--bg-2"), `ribbon ${getComputedStyle(ribbon).backgroundColor}`);
    check(getComputedStyle(ribbon).borderRightColor === color("--border"), `border ${getComputedStyle(ribbon).borderRightColor}`);
    check(bandRect().bottom < bottom() + 5, "the point 1px below the band is not covered");
  });
  run("ADR 0221 I1, I3: the band follows a lower --window-buttons-bottom", () => {
    root.style.setProperty("--window-buttons-bottom", "40px");
    try {
      check(bandRect().bottom === 44, `the band ends at 44px (${bandRect().bottom})`);
    } finally {
      root.style.removeProperty("--window-buttons-bottom");
    }
  });
  run("ADR 0221 I4: in fullscreen, the ribbon is --bg-2 with its border from the top", () => {
    root.classList.add("fullscreen");
    try {
      for (const hidden of [true, false]) {
        sidebar.classList.toggle("hidden", hidden);
        check(!bandShown(), `no band in fullscreen (sidebar hidden: ${hidden})`);
      }
      check(getComputedStyle(ribbon).backgroundColor === color("--bg-2"), "the ribbon is --bg-2");
      check(px(getComputedStyle(ribbon).borderRightWidth) === 1, "the ribbon has its right border");
    } finally {
      root.classList.remove("fullscreen");
    }
  });
  // ADR 0188
  run("with the sidebar open, the toolbar keeps its 10px padding", () => {
    sidebar.classList.remove("hidden");
    check(getComputedStyle(toolbar).paddingLeft === "10px", `toolbar ${getComputedStyle(toolbar).paddingLeft}`);
  });
};

const report = (ok: boolean, error?: unknown) => {
  const result = { ok, results: [...results], ...(error ? { error: String(error) } : {}) };
  document.querySelector("#result")!.textContent = JSON.stringify(result, null, 1);
  (window as unknown as { windowButtonsResult: unknown }).windowButtonsResult = result;
  (window as unknown as { webkit?: { messageHandlers: { report: { postMessage(s: string): void } } } })
    .webkit?.messageHandlers.report.postMessage(JSON.stringify(result));
};
try {
  main();
  report(true);
} catch (error) {
  report(false, error);
}

export {};
