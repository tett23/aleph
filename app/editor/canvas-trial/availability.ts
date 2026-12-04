import { canVertical } from "../../toolbar.ts";

export const useCanvasTrial = (enabled: boolean, kind: string, sharedScroller: boolean): boolean =>
  enabled && !sharedScroller && (canVertical(kind) || kind === "emet");
