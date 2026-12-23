// A preview's target and the lifetime of a replacement (docs/adr/0097).
export type PreviewTarget = {
  workspace: string;
  project: string;
  paths: readonly string[];
  mode: "plain" | "pages" | "figure" | "none";
  vertical: boolean;
  focusPath?: string | null;
};

export const previewKey = (target: PreviewTarget): string =>
  JSON.stringify([target.workspace, target.project, target.paths, target.mode, target.vertical]);

type Position = { x: number; y: number };

// the sheet the text and the pages follow (docs/adr/0238)
export const followedPath = (target: PreviewTarget): string | null =>
  (target.mode === "plain" || target.mode === "pages") && target.focusPath && target.paths.includes(target.focusPath) ? target.focusPath : null;

export const positionOf = (left: number, top: number, fromRight: boolean): Position =>
  ({ x: Math.max(0, fromRight ? -left : left), y: Math.max(0, top) });

export const limitPosition = (at: Position, max: Position): Position =>
  ({ x: Math.min(at.x, max.x), y: Math.min(at.y, max.y) });

type Prepared = {
  mount: () => void | Promise<unknown>;
  /** Asked once mounted: the place that the new content is to show, over the place read and the sheet's start (docs/adr/0245). */
  place?: () => Position | null;
  dispose: () => void;
};

type PreviewPort = {
  read: (target: PreviewTarget) => Position;
  write: (at: Position, target: PreviewTarget) => Position;
  max: () => Position;
  failed: (error: unknown, empty: boolean) => void;
  start?: (path: string, target: PreviewTarget) => Position | null;
  anchor?: (target: PreviewTarget) => (() => Position | null) | null;
};

export const createPreviewUpdates = (port: PreviewPort) => {
  let latest = 0;
  let current = "";
  let epoch = 0;
  let display: { key: string | null; target: PreviewTarget; generation: number; content: Prepared } | null = null;
  let closed = false;
  let focus: string | null = null;
  type Watch = { target: PreviewTarget; actual: Position };
  let restoring: (Watch & { moved: boolean }) | null = null;
  let following: Watch | null = null;

  const changedPosition = ({ target, actual }: Watch) => {
    const now = port.read(target);
    // An automatic clamp as layout shrinks and our own scroll event both
    // report the expected position, so neither cancels a pending scroll.
    const expected = limitPosition(actual, port.max());
    return Math.abs(now.x - expected.x) > 0.5 || Math.abs(now.y - expected.y) > 0.5;
  };
  const scrolled = () => {
    if (restoring && changedPosition(restoring)) restoring.moved = true;
    if (following && changedPosition(following)) following = null;
  };
  const watch = (target: PreviewTarget): Watch => ({ target, actual: port.read(target) });
  const followStart = (target: PreviewTarget): Position | null => {
    if (!following || !focus) return null;
    following = null;
    return port.start?.(focus, target) ?? null;
  };
  const select = (target: PreviewTarget, generation: number) => {
    if (closed || generation < latest) return false;
    const key = previewKey(target);
    const path = followedPath(target);
    if (generation === latest && (key !== current || path !== focus)) return false;
    if (generation > latest) {
      restoring = null;
      if (current !== key || path !== focus) following = path ? watch(display?.target ?? target) : null;
      if (display && current !== key) display.key = null;
    }
    latest = generation;
    current = key;
    focus = path;
    return true;
  };
  const followDisplayed = (target: PreviewTarget, generation: number) => {
    if (!display || display.generation !== latest || restoring || display.key !== previewKey(target) || !select(target, generation)) return false;
    display.generation = generation;
    const start = followStart(target);
    if (start) port.write(start, target);
    return true;
  };
  const request = async (target: PreviewTarget, generation: number, load: () => Promise<Prepared>) => {
    if (!select(target, generation)) return;
    const key = previewKey(target);
    const started = epoch;
    const valid = () => !closed && started === epoch && latest === generation && current === key;
    let next: Prepared;
    try {
      next = await load();
    } catch (error) {
      if (valid()) port.failed(error, !display);
      return;
    }
    if (!valid()) return next.dispose();
    scrolled();
    const at = display?.key === key ? port.read(target) : { x: 0, y: 0 };
    const anchor = display?.key === key ? port.anchor?.(target) : null;
    const previous = display?.content;
    const ready = next.mount();
    display = { key, target, generation, content: next };
    previous?.dispose();
    const place = next.place?.() ?? null;
    if (place) following = null;
    const destination = place ?? anchor?.() ?? at;
    const monitor = { target, actual: port.write(destination, target), moved: false };
    restoring = monitor;
    if (following) following = monitor;
    await ready;
    if (valid() && restoring === monitor) {
      scrolled();
      restoring = null;
      if (monitor.moved) following = null;
      else port.write(followStart(target) ?? destination, target);
    }
  };
  return {
    request, select, followDisplayed, scrolled,
    moved: () => {
      if (restoring) restoring.moved = true;
      following = null;
    },
    pause: () => {
      epoch++;
      restoring = null;
      if (following) focus = null;
      following = null;
    },
    reset: () => {
      epoch++;
      current = "";
      restoring = null;
      following = null;
      focus = null;
      display?.content.dispose();
      display = null;
    },
    close: () => {
      closed = true;
      restoring = null;
      following = null;
      display?.content.dispose();
      display = null;
    },
  };
};

/** Accept a new display target from its sender, and its result at most once. */
export const createPreviewFeed = (matches: (target: PreviewTarget) => boolean) => {
  let latest = 0;
  let key = "";
  let finished = false;
  return (target: PreviewTarget, generation: number, ready: boolean) => {
    if (!matches(target) || generation < latest) return false;
    const next = JSON.stringify([previewKey(target), followedPath(target)]);
    if (generation === latest && (next !== key || finished || !ready)) return false;
    latest = generation;
    key = next;
    finished = ready;
    return true;
  };
};
