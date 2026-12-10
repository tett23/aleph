// Checks of docs/adr/0236 I10 in WKWebView: a drop on the Canvas editor goes after the line `at`
// finds, or, out of the text, after the last line (from the tree) or the caret's line (a file);
// run with sh scripts/check-diff-hover-webkit.sh app/fixtures/canvas-drop.html
// (build the engine first with sh scripts/build-canvas.sh).
import { createCanvasTrial } from "../editor/canvas-trial/host.ts";
import { sheetWindowCtx } from "../editor/sheet-ctx.ts";
import { normalize } from "../config.ts";
import { dropLine, imageTargetAt, insertTreeImage } from "../imagedrag.ts";
import type { Ctx } from "../ctx.ts";
import type { Doc } from "../store.ts";

type Bridge = { report: { postMessage: (message: string) => void } };
const bridge = (window as typeof window & { webkit?: { messageHandlers: Bridge } }).webkit?.messageHandlers;
const result = document.querySelector("#result")!;
const cases: string[] = [];
const check = (name: string, pass: boolean, debug?: unknown) => {
  if (!pass) throw new Error(`${name} ${JSON.stringify(debug) ?? ""}`);
  cases.push(name);
};
const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
const frames = async (n = 4) => { for (let i = 0; i < n; i++) await frame(); };
const until = async (ready: () => boolean) => { for (let i = 0; i < 200 && !ready(); i++) await frame(); };

try {
  const path = "/w/project/chapter.gm";
  const original = "一行目\n二行目\n三行目";
  const doc = { path, kind: "gm", text: original, saved: original, project: "/w/project", workspace: "/w" } as Doc;
  const base = sheetWindowCtx(normalize({}), () => false);
  const toasts: string[] = [];
  const ctx: Ctx = {
    ...base,
    store: { ...base.store, get: () => ({ ...base.store.get(), panes: [{ tabs: [{ open: [doc] }], active: 0 }] }) } as Ctx["store"],
    projects: ["/w/project"],
    toast: (message: string) => void toasts.push(message),
  } as Ctx;
  const host = document.querySelector<HTMLElement>("#host")!;
  const editor = createCanvasTrial(host, doc, ctx, 30);
  ctx.editors.set(path, editor);
  const canvas = host.querySelector("canvas")!;
  await until(() => canvas.width > 0 && !!editor.lineEndBar(1));
  await frames();

  // I10: a drop on the second line goes after it, as one change that one undo takes back
  const second = editor.lineEndBar(2)!;
  const box = canvas.getBoundingClientRect();
  const x = box.left + 40, y = second.top - 4;
  const target = imageTargetAt(ctx, canvas, x, y);
  check("ADR 0236 I10: the place under the pointer is the line `at` finds", !!target && "line" in target && target.line === 2, target);
  await insertTreeImage(ctx, "/w/project/images/a.png", path, 2);
  const inserted = editor.text();
  check("ADR 0236 I10: the figure goes after the line", inserted.startsWith("一行目\n二行目\n\n@figure images/a.png") && inserted.endsWith("三行目"), inserted);
  editor.commands.command("editor.undo");
  check("ADR 0236 I10: one undo takes the figure back", editor.text() === original, editor.text());

  // I10: out of the text, the last line for a drag from the tree, the caret's line for a dropped file
  editor.goto(1, 1);
  await frames();
  const outside = { x: box.right + 50, y: box.bottom + 50 };
  check("ADR 0236 I10: out of the text, `at` finds no place", editor.at(outside.x, outside.y) === null);
  check("ADR 0236 I10: a drag from the tree out of the text goes after the last line", dropLine(editor, outside.x, outside.y, "end") === 3);
  check("ADR 0236 I10: a file dropped out of the text goes after the caret's line", dropLine(editor, outside.x, outside.y, "caret") === 1);

  editor.destroy();
  result.textContent = JSON.stringify({ ok: true, cases });
  bridge?.report.postMessage(result.textContent);
} catch (error) {
  result.textContent = JSON.stringify({ ok: false, error: String(error), cases });
  bridge?.report.postMessage(result.textContent);
}
