// Checks ADR 0208 I7 in WebKit: an SVG `<a>` with only `xlink:href`, drawn the way a
// Mermaid diagram is (innerHTML), is caught by guardLinks: its default is stopped and
// its href goes through linkAction. Run with scripts/check-diff-hover-webkit.sh
// app/fixtures/svg-link.html; the result goes to the report handler and to #result.
import { guardLinks } from "../links.ts";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const asked: string[] = [];
const opened: string[] = [];
guardLinks(async (url) => void opened.push(url), async (title) => {
  asked.push(title);
  return false;
});

const host = document.querySelector<HTMLElement>("#host")!;
host.innerHTML = `<div class="pview"><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="200" height="60">
  <a id="out" xlink:href="https://e.example/"><text x="10" y="20">out</text></a>
  <a id="jump" xlink:href="#goal"><text x="10" y="40">jump</text></a>
  <a id="none" xlink:href="javascript:alert(1)"><text x="10" y="55">none</text></a>
</svg><p id="goal">goal</p></div>`;

const text = (id: string) => host.querySelector(`#${id} text`)!;
const click = (el: Element, type = "click", button = 0) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button }));
const checks: string[] = [];
const run = (name: string, test: () => void) => {
  test();
  checks.push(name);
};
const report = (result: Record<string, unknown>) => {
  document.querySelector("#result")!.textContent = JSON.stringify(result, null, 1);
  (window as unknown as { webkit?: { messageHandlers: { report: { postMessage: (m: string) => void } } } }).webkit?.messageHandlers.report.postMessage(JSON.stringify(result));
};

try {
  run("the SVG links carry only the XLink href", () => {
    const a = host.querySelector("#out")!;
    check(a.namespaceURI === "http://www.w3.org/2000/svg", "an SVG a");
    check(a.getAttribute("href") === null, "no href without a namespace");
    check(a.getAttributeNS("http://www.w3.org/1999/xlink", "href") === "https://e.example/", "the XLink href");
    // ADR 0208 指摘 5
    check(text("out").closest("a[href]") === null, "a[href] alone does not find it");
  });
  run("ADR 0208 I7: an external xlink:href is stopped and goes through linkAction to the browser question", () => {
    check(!click(text("out")), "default stopped");
    check(asked.length === 1 && asked[0].includes("https://e.example/"), `asked ${JSON.stringify(asked)}`);
    check(opened.length === 0, "nothing opened without a yes");
  });
  run("ADR 0208 I7: a # xlink:href is stopped and jumps inside", () => {
    check(!click(text("jump")), "default stopped");
    check(asked.length === 1, "no question for a jump");
  });
  run("ADR 0208 I7: a javascript: xlink:href is stopped and does nothing", () => {
    check(!click(text("none")), "default stopped");
    check(asked.length === 1 && opened.length === 0, "nothing asked or opened");
  });
  run("ADR 0208 I7: auxclick on an SVG link is stopped", () => {
    check(!click(text("out"), "auxclick", 1), "auxclick default stopped");
  });
  report({ ok: true, checks });
} catch (error) {
  report({ ok: false, checks, error: String(error) });
}
