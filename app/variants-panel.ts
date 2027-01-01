// The panel of variant characters (docs/adr/0192): the command edit.findVariants
// and the editors' context menu open it for the selected character; the
// candidates are drawn by Sofel in the specimen font, and a press replaces the
// character.
import { invoke } from "@tauri-apps/api/core";
import { withCause } from "./messages.ts";
import { addCommands } from "./commands.ts";
import type { Ctx } from "./ctx.ts";
import { esc } from "./esc.ts";
import { decodeSpecimenLine } from "./font-specimen-canvas.ts";
import { h } from "./icons.ts";
import { focused } from "./store.ts";
import { toast, type MenuItem } from "./ui/dom.ts";
import { notify, notifyError } from "./ui/notices.ts";
import { candidateText, panelModel, startVariants, type Candidate, type OneCharacter, type PanelItem } from "./variants.ts";

type Found = { font: string | null; candidates: Candidate[] };

const SIZE = 40;

const drawSpecimens = async (font: string, items: PanelItem[], cells: HTMLElement[]) => {
  const ppem = Math.min(128, Math.max(1, Math.round(SIZE * (window.devicePixelRatio || 1))));
  const lines = await invoke<(string | null)[]>("render_variant_specimens", { font, text: items.map(i => i.text).join("\n"), ppem });
  lines.forEach((encoded, i) => {
    const cell = cells[i];
    if (!encoded || !cell) return;
    const line = decodeSpecimenLine(encoded);
    const canvas = document.createElement("canvas");
    canvas.width = line.width;
    canvas.height = line.height;
    canvas.style.width = `${line.width * SIZE / ppem}px`;
    canvas.style.height = `${line.height * SIZE / ppem}px`;
    canvas.setAttribute("aria-hidden", "true");
    const context = canvas.getContext("2d");
    if (!context) return;
    const pixels = context.createImageData(line.width, line.height);
    for (let p = 0; p < line.gray.length; p++) pixels.data[p * 4 + 3] = 255 - line.gray[p];
    context.putImageData(pixels, 0, 0);
    cell.replaceChildren(canvas);
  });
};

const openPanel = (one: OneCharacter, found: Found, pick: (candidate: Candidate) => void) => {
  const model = panelModel(one, found.candidates);
  const body = "message" in model
    ? `<div class="mmsg">${esc(model.message)}</div>`
    : `<div class="variants-grid">${model.items.map((item, i) => `<button type="button" class="variant${item.faint ? " faint" : ""}" data-i="${i}" title="${esc(item.label)}">
        <span class="variant-glyph">${found.font ? "" : esc(item.text)}</span><span class="variant-code">${esc(item.label)}</span>${item.note ? `<span class="variant-note">${esc(item.note)}</span>` : ""}</button>`).join("")}</div>`;
  const dim = h(`<div class="dim"><div class="dialog variants-panel" role="dialog" aria-label="異体字"><div class="mtitle">「${esc(one.base)}」の異体字</div>${body}
    <div class="mbuttons"><span class="btn" data-x>閉じる</span></div></div></div>`);
  const close = () => { dim.remove(); document.removeEventListener("keydown", onKey, true); };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); close(); } };
  document.addEventListener("keydown", onKey, true);
  dim.addEventListener("click", e => {
    const t = e.target as HTMLElement;
    if (t === dim || t.closest("[data-x]")) return close();
    const i = t.closest<HTMLElement>("[data-i]")?.dataset.i;
    if (i === undefined || !("items" in model)) return;
    close();
    pick(model.items[Number(i)].candidate);
  });
  document.body.append(dim);
  if (found.font && "items" in model) {
    const cells = [...dim.querySelectorAll<HTMLElement>(".variant-glyph")];
    void drawSpecimens(found.font, model.items, cells).catch(error => {
      // the characters as text, in the screen's font, when Sofel cannot draw them
      model.items.forEach((item, i) => { if (cells[i] && !cells[i].firstChild) cells[i].textContent = item.text; });
      notifyError(withCause("error[A12068]: 異体字の見本を描けなかったため、候補を画面のフォントで表示しています。括弧の中の理由を確かめて、その文の次の一手に従ってください", error));
    });
  }
};

/** Opens the panel for the focused editor's selection (I4: only for one character). */
export const findVariants = async (ctx: Ctx) => {
  const doc = focused(ctx.store.get());
  const selection = doc && ctx.editors.get(doc.path)?.selection?.();
  if (!doc || !selection) return;
  const start = startVariants(selection.text);
  if ("message" in start) {
    toast(start.message);
    return;
  }
  let found: Found;
  try {
    found = await invoke<Found>("find_variants", { project: doc.project ?? null, base: start.one.base });
  } catch (error) {
    notifyError(String(error));
    return;
  }
  openPanel(start.one, found, candidate => {
    // only the selected character changes (I1), while the text and the selection stay as they were
    if (!selection.replace(candidateText(start.one, candidate))) {
      void notify({ message: "error[A12069]: 本文が変わったので、異体字を差し込めませんでした。字を選びなおしてから、もう一度「異体字を探す」を選んでください", level: "error", sticky: true });
    }
  });
};

/** The context menu's item of the editors. */
export const variantsMenuItem = (ctx: Ctx): MenuItem => ({ id: "editor:variants", label: "異体字を探す", run: () => void findVariants(ctx) });

export const mountVariants = (ctx: Ctx) => {
  addCommands(ctx.commands, {
    id: "edit.findVariants",
    label: "異体字を探す",
    when: (s) => {
      const doc = focused(s);
      return !!doc && !!ctx.editors.get(doc.path)?.selection;
    },
    run: (c) => findVariants(c),
  });
};
