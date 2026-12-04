import { esc } from "../esc.ts";
import { h } from "../icons.ts";
import { rel } from "../path.ts";
import type { SymbolLocation } from "./symbol-menu-model.ts";

export const chooseSymbolLocation = (title: string, root: string, locations: SymbolLocation[]) =>
  new Promise<SymbolLocation | undefined>(resolve => {
    const dialog = h(`<dialog class="dialog small lsp-locations" aria-labelledby="lsp-location-title">
      <div class="mtitle" id="lsp-location-title">${esc(title)}</div>
      <div class="lsp-location-list">${locations.map(({ path, position }, i) =>
        `<button class="btn" data-location="${i}">${esc(rel(root, path))}:${position.line + 1}:${position.character + 1}</button>`).join("")}</div>
      <div class="mbuttons"><button class="btn" data-cancel>閉じる</button></div>
    </dialog>`) as HTMLDialogElement;
    let selected: SymbolLocation | undefined;
    dialog.addEventListener("click", event => {
      const target = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
      if (!target) return;
      if (target.dataset.location !== undefined) selected = locations[Number(target.dataset.location)];
      dialog.close();
    });
    dialog.addEventListener("close", () => { dialog.remove(); resolve(selected); }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });
