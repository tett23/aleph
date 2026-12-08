// The text of a .gm without commands and expressions, as the preview's HTML,
// for when Golem's HTML is not there yet (docs/adr/0010).
import { esc } from "../esc.ts";
import { gmBlocks } from "../gm.ts";

export const plainHtml = (src: string) =>
  gmBlocks(src)
    .map((b) =>
      b.kind === "h"
        ? `<h${Math.min(6, b.level)}>${esc(b.text)}</h${Math.min(6, b.level)}>`
        : b.kind === "p"
          ? `<p>${esc(b.text)}</p>`
          : `<div class="plain-break">改ページ</div>`,
    )
    .join("");
