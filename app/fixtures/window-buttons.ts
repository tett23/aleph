// Checks ADR 0188 I1 and I2 in a browser: open window-buttons.html from the Vite dev server, or run
// `scripts/check-diff-hover-webkit.sh app/fixtures/window-buttons.html` for a macOS WKWebView.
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
