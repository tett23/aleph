// Checks ADR 0061 A1 in WebKit: in the preview of the conversion, both panes and every control
// are inside the dialog, so that the result can be read and saved. Run with
// scripts/check-diff-hover-webkit.sh app/fixtures/mdconvert-layout.html; the result goes to
// the report handler and to #result.
import { buildPreviewHtml, showPreviewDialog, type ConversionPreview } from "../mdconvert.ts";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const lines = (n: number, text: string) => Array.from({ length: n }, (_, i) => `${i + 1} ${text}`).join("\n");
const long = "長い行も枠の中で折り返す。".repeat(20);
const short: ConversionPreview = {
  source: "/w/first.md", destination: "/w/first.gm", project: null, format: "gfm",
  overwrite: false, revision: "r", sourceText: "# 見出し", existingGm: null, gm: "# 見出し", diagnostics: [], rawStderr: "",
};
const diagnostic = (line: number): ConversionPreview["diagnostics"][number] => ({
  severity: "warning", code: "G10100", line, column: 1, outputLine: line, isPreamble: line === 1, isUnsupported: line !== 1,
  message: long, snippet: long,
});
const full: ConversionPreview = {
  ...short, project: "/w", overwrite: true, sourceText: lines(300, long), gm: lines(300, long),
  existingGm: lines(300, `前の${long}`), diagnostics: Array.from({ length: 40 }, (_, i) => diagnostic(i + 1)),
};
const latex: ConversionPreview = {
  ...full, source: "/w/01.tex", destination: "/w/01.gm", format: "latex", styleUnsaved: true,
  style: {
    status: "append", toml: `\n[paragraph-styles.thm]\n${"# 設定\n".repeat(40)}`,
    added: Array.from({ length: 20 }, (_, i) => ({ environment: `thm${i}`, style: `thm${i}`, example: "定理 1.1", numbered: true, shares: i ? "定理" : null })),
  },
};
const blocked: ConversionPreview = { ...latex, style: { ...latex.style, status: "blocked", reason: "style.toml を TOML として読めません（UTF-8 として不正なバイト列があります）" } as ConversionPreview["style"] };

const checks: string[] = [];
const report = (result: Record<string, unknown>) => {
  document.querySelector("#result")!.textContent = JSON.stringify(result, null, 1);
  (window as unknown as { webkit?: { messageHandlers: { report: { postMessage: (m: string) => void } } } }).webkit?.messageHandlers.report.postMessage(JSON.stringify(result));
};

// A frame of its own gives the dialog a window of the size: its width and height are in vw and vh.
const open = async (preview: ConversionPreview, width: number, height: number) => {
  const frame = document.createElement("iframe");
  frame.style.cssText = `position:absolute;left:0;top:0;border:0;width:${width}px;height:${height}px`;
  document.body.append(frame);
  const doc = frame.contentDocument!;
  await Promise.all([...document.querySelectorAll("link[rel=stylesheet], style")].map((from) => new Promise<void>((resolve) => {
    const style = doc.importNode(from, true) as HTMLElement;
    if (from instanceof HTMLLinkElement) {
      (style as HTMLLinkElement).href = from.href;
      style.addEventListener("load", () => resolve());
      style.addEventListener("error", () => resolve());
    } else resolve();
    doc.head.append(style);
  })));
  doc.body.innerHTML = buildPreviewHtml(preview);
  return { frame, doc };
};

try {
  for (const [name, preview] of [["short", short], ["full", full], ["latex", latex], ["blocked", blocked]] as const) {
    for (const [width, height] of [[900, 600], [1440, 900], [1920, 1080]]) {
      const { frame, doc } = await open(preview, width, height);
      const box = doc.querySelector(".mdconv-dialog")!.getBoundingClientRect();
      check(box.width > 0 && box.width <= width && box.height <= height, `the dialog is in the window: ${JSON.stringify(box)}`);
      const parts = [...doc.querySelectorAll(".mtitle, .mdconv-code, .mdconv-diags, .mdconv-style-body, .mdconv-diff pre, .mdconv-opt, .btn")];
      check(parts.length === ({ short: 5, full: 9, latex: 11, blocked: 11 }[name]), `the parts of the dialog: ${parts.length}`);
      for (const part of parts) {
        const r = part.getBoundingClientRect();
        check(
          r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom && r.width > 0 && r.height >= 12,
          `${name} ${width}x${height}: ${part.className || part.tagName} ${JSON.stringify(r)} is not in ${JSON.stringify(box)}`,
        );
      }
      const [before, after] = [...doc.querySelectorAll(".mdconv-code")].map((x) => x.getBoundingClientRect());
      check(before.right <= after.left && before.top === after.top && Math.abs(before.width - after.width) < 2, `${name} ${width}x${height}: the panes are side by side`);
      check(after.height >= 100, `${name} ${width}x${height}: the result has room to be read, ${after.height}`);
      frame.remove();
    }
  }
  checks.push("ADR 0061 A1: the result of the conversion, the options and the save button are inside the dialog");
  for (const marked of [true, false]) {
    const choice = showPreviewDialog(latex);
    const mark = document.querySelector<HTMLInputElement>("[data-style]")!;
    const note = document.querySelector<HTMLElement>("[data-style-off]")!;
    check(mark.checked && !note.checkVisibility(), "the mark is on at first, without the note");
    if (!marked) mark.click();
    check(note.checkVisibility() === !marked, `the note shows while the mark is off: ${marked}`);
    document.querySelector<HTMLElement>("[data-ok]")!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
    check((await choice)?.appendStyle === marked, `the choice follows the mark: ${marked}`);
  }
  checks.push("ADR 0369 I4: the settings are added only while the mark is on, and a note tells what is missing without it");
  report({ ok: true, checks });
} catch (error) {
  report({ ok: false, checks, error: String(error) });
}
