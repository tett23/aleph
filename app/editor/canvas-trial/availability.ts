import type { EditorRenderer } from "../../config.ts";
import { canVertical } from "../../toolbar.ts";

export const canvasTrialLaunch = (development: boolean, launchFlag: string | undefined): boolean =>
  development && launchFlag === "1";

export const canvasEnabled = (available: boolean, trialLauncher: boolean, preference: EditorRenderer | null): boolean =>
  available && (preference === null ? trialLauncher : preference === "canvas");

export const useCanvasTrial = (enabled: boolean, kind: string, sharedScroller: boolean): boolean =>
  enabled && !sharedScroller && (canVertical(kind) || kind === "emet");
