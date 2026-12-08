import type { EditorRenderer } from "../../config.ts";
import { canVertical } from "../../toolbar.ts";
import { item } from "../../ui/item.ts";

export const canvasTrialLaunch = (development: boolean, launchFlag: string | undefined): boolean =>
  development && launchFlag === "1";

export const canvasEnabled = (available: boolean, trialLauncher: boolean, preference: EditorRenderer | null): boolean =>
  available && (preference === null ? trialLauncher : preference === "canvas");

export const useCanvasTrial = (enabled: boolean, kind: string, sharedScroller: boolean): boolean =>
  enabled && !sharedScroller && (canVertical(kind) || kind === "emet");

/** The settings item that switches the editor's renderer (docs/adr/0133, docs/adr/0139). */
export const rendererItem = (canvas: boolean) => item("エディタの描画方式", "本文と Emet の単独タブに適用します。切り替えると取り消し履歴が区切られます。",
  `<select class="field" data-editor-renderer aria-label="エディタの描画方式"><option value="legacy"${canvas ? "" : " selected"}>通常</option><option value="canvas"${canvas ? " selected" : ""}>Canvas</option></select>`);
