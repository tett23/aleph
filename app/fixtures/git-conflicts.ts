// Checks ADR 0366 A1, A2 and A4 in WebKit with the real parts: the list of the Git panel, the notice
// and the question are laid out inside their boxes and can be pressed. Run with
// scripts/check-diff-hover-webkit.sh app/fixtures/git-conflicts.html; the result goes to
// the report handler and to #result.
import { choiceQuestion, conflictsHtml, marksNotice } from "../git-conflicts.ts";
import type { GitUnsettled } from "../git-ipc.ts";
import { choiceDialog } from "../ui/dom.ts";
import { notify } from "../ui/notices.ts";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const checks: string[] = [];
const report = (result: Record<string, unknown>) => {
  document.querySelector("#result")!.textContent = JSON.stringify(result, null, 1);
  (window as unknown as { webkit?: { messageHandlers: { report: { postMessage: (m: string) => void } } } }).webkit?.messageHandlers.report.postMessage(JSON.stringify(result));
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const within = (inner: DOMRect, outer: DOMRect) =>
  inner.left >= outer.left - 0.5 && inner.right <= outer.right + 0.5 && inner.top >= outer.top - 0.5 && inner.bottom <= outer.bottom + 0.5;
const press = (el: Element) => el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));

const long = "とても長い名前の章".repeat(6) + "a".repeat(80);
const marked: GitUnsettled = { kind: "marks", path: `chapters/${long}.gm`, places: [{ start: 12, end: 18 }, { start: 1030, end: 1034 }, { start: 2000, end: 2100 }] };
const choices: GitUnsettled[] = [
  { kind: "choice", path: "images/cover.png", reason: "binary" },
  { kind: "choice", path: `${long}.gm`, reason: "oneSide" },
  ...Array.from({ length: 80 }, (_, i): GitUnsettled => ({ kind: "choice", path: `data/${i}.csv`, reason: "notMerged" })),
];

try {
  for (const width of [220, 320]) {
    const panel = document.createElement("div");
    panel.style.width = `${width}px`;
    panel.innerHTML = `<div class="git"><div class="sec">${conflictsHtml([marked, ...choices.slice(0, 3)])}<textarea class="soft commitmsg"></textarea><div class="row"><button type="button" class="btn pri" data-a="commit">コミット</button></div></div></div>`;
    document.body.append(panel);
    const list = panel.querySelector(".conflicts")!;
    const box = list.getBoundingClientRect();
    check(within(box, panel.getBoundingClientRect()), `${width}: the list is in the panel: ${JSON.stringify(box)}`);
    check(getComputedStyle(list).listStyleType === "none" && parseFloat(getComputedStyle(list).borderLeftWidth) > 1, "the list has styles of its own");
    const parts = [...list.querySelectorAll(".path, .place, .why")];
    check(parts.length === 10, `the parts of the list: ${parts.length}`);
    for (const part of parts) check(within(part.getBoundingClientRect(), box), `${width}: ${part.textContent} is not in the list`);
    for (const place of list.querySelectorAll(".place")) check(place.getBoundingClientRect().height >= 24, "a place can be pressed");
    check(box.bottom <= panel.querySelector("[data-a=commit]")!.getBoundingClientRect().top, "the list is above the button");
    panel.remove();
  }
  checks.push("ADR 0366 A1: the list of the panel is above the button and inside a narrow panel");

  let opened = 0;
  notify({ message: marksNotice([marked])!.message, level: "error", sticky: true, actions: [{ label: "直す場所を開く", run: () => void opened++ }] });
  await settle();
  const toast = document.querySelector(".toasts .nt")!;
  const open = [...toast.querySelectorAll("button, .btn, [data-act]")].find((el) => el.textContent === "直す場所を開く")!;
  check(open && within(open.getBoundingClientRect(), toast.getBoundingClientRect()), "the button is in the notice");
  press(open);
  check(opened === 1, `the button of the notice ran ${opened} times`);
  checks.push("ADR 0366 A2: the button of the notice is shown and runs");

  for (const [list, pressed, wanted] of [[choices.slice(0, 1), "[data-i]", 0], [choices, "[data-x]", null]] as const) {
    const { title, message, option } = choiceQuestion(list);
    const answer = choiceDialog(title, message, [option], { escape: true });
    const dialog = document.querySelector(".dialog.choice")!;
    const box = dialog.getBoundingClientRect();
    check(within(box, new DOMRect(0, 0, innerWidth, innerHeight)), `the dialog is in the window: ${JSON.stringify(box)}`);
    for (const part of dialog.querySelectorAll(".mtitle, .mmsg, .btn")) {
      check(within(part.getBoundingClientRect(), box), `${part.className} is not in the dialog`);
    }
    const heading = dialog.querySelector(".mtitle")!;
    // the WebKit of macOS 15 cuts the height of each line to whole pixels
    const [height, line] = [heading.getBoundingClientRect().height, Math.floor(parseFloat(getComputedStyle(heading).lineHeight))];
    check(height >= 2 * line, `the two sentences are on their own lines: ${height} for lines of ${line}`);
    press(dialog.querySelector(pressed)!);
    check((await answer) === wanted, `${pressed} answers ${wanted}`);
    check(!document.querySelector(".dialog.choice"), "the dialog is closed");
  }
  checks.push("ADR 0366 A4: the question stays in the window with many files, and its buttons answer");
  report({ ok: true, checks });
} catch (error) {
  report({ ok: false, checks, error: String(error) });
}
